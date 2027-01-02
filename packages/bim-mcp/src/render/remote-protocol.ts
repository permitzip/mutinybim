// SPDX-License-Identifier: Apache-2.0
import * as z from "zod/mini";
import type { PreparedFrames, RenderFrameSpec } from "./frames";
import type { TraceMesh } from "./path-tracer";

/**
 * What a server and a render worker say to each other. A render worker traces
 * a part of a prepared render in one request and keeps nothing afterwards, so
 * it runs on any platform that answers HTTP. Nothing here imports Node.
 *
 *   POST <worker's address>?part=0&parts=4&from=0
 *
 * The body is the prepared render, gzipped and the same for every part: a
 * length, a JSON head, then the head's arrays as raw little-endian numbers.
 * The answer is a stream of records: one when the work is accepted, then the
 * part's rows in order as 8-bit sRGB, or one that says why they can't be made.
 * The server counts the rows. An answer that ends before the last was cut off,
 * whatever its status, and it asks again `from` the first row it is missing.
 *
 * Both sides sign with HMAC-SHA-384 under a secret they share and never send.
 */
export const REMOTE_PROTOCOL = "mutinybim-frames/1";

export const REMOTE_HEADERS = {
  time: "x-mutinybim-time",
  body: "x-mutinybim-body-sha384",
  build: "x-mutinybim-build",
  /** One random name for all of a render's requests, so a worker can tell its server that the render it is busy with is this one. */
  render: "x-mutinybim-render",
  signature: "x-mutinybim-signature",
} as const;

/** The most of each thing a worker reads, whatever it runs on. A test keeps these level with what a render may ask. */
export const REMOTE_LIMITS = { triangles: 3_000_000, side: 2560, samples: 256, bounces: 6, frames: 360, parts: 64, packedBytes: 64 * 1024 * 1024, headBytes: 16 * 1024 * 1024 } as const;

// ---------------------------------------------------------------- who does what

/** One of the `parts` a render is split into, starting after the `from` rows its server already has. */
export interface RemotePart {
  readonly part: number;
  readonly parts: number;
  readonly from: number;
}

export interface PartRow {
  readonly frame: number;
  readonly row: number;
}

/** A still is split by rows, each part taking every `parts`th one. A flythrough is split by whole frames, so each can be encoded and let go once it is in. */
const byRows = (frames: number) => frames === 1;

/** How many parts a render can be split into. */
export const mostParts = (job: Pick<PreparedFrames, "height"> & { readonly frames: { readonly length: number } }): number => (byRows(job.frames.length) ? job.height : job.frames.length);

/** How many rows a part traces. */
export function partRows(frames: number, height: number, { part, parts }: Omit<RemotePart, "from">): number {
  const mine = (n: number) => Math.max(0, Math.ceil((n - part) / parts));
  return byRows(frames) ? mine(height) : mine(frames) * height;
}

/** Where a part's `n`th row belongs. */
export function partRow(frames: number, height: number, { part, parts }: Omit<RemotePart, "from">, n: number): PartRow {
  return byRows(frames) ? { frame: 0, row: part + n * parts } : { frame: part + Math.floor(n / height) * parts, row: n % height };
}

// ---------------------------------------------------------------- the scene

// JSON writes -0 as 0. A ray along an axis can tell them apart, and the pixels must not depend on where they were traced.
const number = z.union([z.number(), z.pipe(z.literal("-0"), z.transform(() => -0))]);
const keepNegativeZero = (_key: string, value: unknown) => (Object.is(value, -0) ? "-0" : value);
const triple = z.tuple([number, number, number]);

// Strict: a field this side doesn't know is one it would leave out of the picture.
const spec: z.ZodMiniType<RenderFrameSpec> = z.strictObject({
  camera: z.strictObject({
    eye: triple, target: triple, fovDeg: number, projection: z.enum(["perspective", "orthographic"]), orthoHeightMm: number,
    cropBox: z.exactOptional(z.strictObject({ center: triple, halfSize: triple, rotationDeg: number })),
  }),
  lighting: z.strictObject({
    sunDirection: triple, sunIrradiance: triple, sunAngularRadius: number, skyZenith: triple, skyHorizon: triple, ground: triple, exposure: number,
    emitterDimmer: z.exactOptional(number),
  }),
});

const whole = (min: number, max: number) => z.int().check(z.minimum(min), z.maximum(max));
const count = (max: number) => whole(0, max);
const side = whole(1, REMOTE_LIMITS.side);
const MAX_MATERIALS = 1_000_000;
const headSchema = z.strictObject({
  protocol: z.literal(REMOTE_PROTOCOL),
  width: side, height: side,
  samples: whole(1, REMOTE_LIMITS.samples), bounces: count(REMOTE_LIMITS.bounces),
  frames: z.array(spec).check(z.minLength(1), z.maxLength(REMOTE_LIMITS.frames)),
  // More than a render's own limit, so one over it is refused in words and not as damage.
  triangles: count(100_000_000), vertices: count(300_000_000), materials: count(MAX_MATERIALS),
  wideMaterials: z.boolean(), optics: z.boolean(), emission: z.boolean(),
  /** Triangles that light the scene, which tracing keeps a list of. */
  glowing: count(100_000_000),
  /** Each finish tile's side, in texels: one tile can serve many materials. */
  tiles: z.array(whole(1, 4096).check(z.refine((n) => (n & (n - 1)) === 0))).check(z.maxLength(1024)),
  scans: z.exactOptional(z.array(z.nullable(z.strictObject({ tile: count(1023), matrix: z.tuple([number, number, number, number, number, number]), average: triple }))).check(z.maxLength(MAX_MATERIALS))),
  wholeDiagonalMm: z.exactOptional(number),
});
export type RemoteHead = z.infer<typeof headSchema>;

type Numbers = Float32Array | Uint32Array | Uint16Array;
const bytesOf = (a: Numbers) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
/** Arrays start on 4 bytes, so an odd count of 16-bit materials is followed by two empty bytes. */
const padding = (bytes: number) => (4 - (bytes % 4)) % 4;

/** The arrays cross as they lie in memory. The other way round, every number would be another one and the picture wrong. */
function checkByteOrder(): void {
  if (new Uint8Array(Uint16Array.of(1).buffer)[0] !== 1) throw new RemoteBodyError("This computer's processor is big-endian, and a render worker and its server both need a little-endian one.");
}

/** The prepared render's bytes, before gzip, in pieces that are views of its own arrays. */
export function packFrames(job: PreparedFrames): readonly Uint8Array[] {
  checkByteOrder();
  const { mesh } = job;
  const tiles = [...new Set((mesh.scans ?? []).flatMap((scan) => (scan ? [scan.tile] : [])))];
  const head: z.input<typeof headSchema> = {
    protocol: REMOTE_PROTOCOL,
    width: job.width, height: job.height, samples: job.samples, bounces: job.bounces,
    frames: job.frames.map(({ camera, lighting }) => ({ camera, lighting })) as z.input<typeof headSchema>["frames"],
    triangles: mesh.indices.length / 3, vertices: mesh.positions.length / 3, materials: mesh.materials.length / 6,
    wideMaterials: mesh.triMaterials instanceof Uint32Array, optics: !!mesh.optics, emission: !!mesh.emission, glowing: glowingTriangles(mesh),
    tiles: tiles.map((tile) => tile.side),
    ...(mesh.scans ? { scans: mesh.scans.map((scan) => (scan ? { tile: tiles.indexOf(scan.tile), matrix: [...scan.matrix], average: [...scan.average] } : null)) } : {}),
    ...(mesh.wholeDiagonalMm !== undefined ? { wholeDiagonalMm: mesh.wholeDiagonalMm } : {}),
  };
  const json = new TextEncoder().encode(JSON.stringify(head, keepNegativeZero));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, json.length, true);
  // Shared memory keeps one slot even for no triangles at all.
  const triMaterials = mesh.triMaterials.subarray(0, mesh.indices.length / 3);
  const arrays: Numbers[] = [mesh.positions, mesh.normals, mesh.indices, triMaterials, mesh.materials, ...(mesh.optics ? [mesh.optics] : []), ...(mesh.emission ? [mesh.emission] : []), ...tiles.map((tile) => tile.rgb)];
  return [size, json, ...arrays.flatMap((a) => [bytesOf(a), new Uint8Array(padding(a.byteLength))])];
}

function glowingTriangles({ emission, triMaterials, indices }: TraceMesh): number {
  let n = 0;
  if (emission) for (let i = 0; i < indices.length / 3; i += 1) {
    const at = (triMaterials[i] ?? 0) * 3;
    if (emission[at] || emission[at + 1] || emission[at + 2]) n += 1;
  }
  return n;
}

/** About the most memory (bytes) this scene takes: its arrays beside the `packed` bytes they are read from, which may be held twice, or beside what `buildTraceScene` adds per triangle once those are let go. */
export function sceneMemory(head: RemoteHead, packed = 0): number {
  const BUILD_BYTES_PER_TRIANGLE = 140;
  // Its words in the head, and what they are read into.
  const BYTES_PER_PLACED_FINISH = 1024;
  // The list of them and what it is made from, then a tree over it of one size at most.
  const lights = head.glowing > 0 ? head.glowing * 48 + 160 * 1024 : 0;
  return head.triangles * (head.wideMaterials ? 16 : 14) + Math.max(head.triangles * BUILD_BYTES_PER_TRIANGLE + lights, packed * 2) + head.vertices * 24 + head.materials * 44 + (head.scans?.filter((scan) => scan !== null).length ?? 0) * BYTES_PER_PLACED_FINISH + head.tiles.reduce((sum, n) => sum + n * n * 12, 0);
}

/** A body that isn't a prepared render this side can read. */
export class RemoteBodyError extends Error {}

/**
 * Read a prepared render from its unzipped bytes as they arrive. `check` sees
 * the head first and throws to refuse it, before any of its arrays is made.
 */
export async function unpackFrames(stream: ReadableStream<Uint8Array>, check: (head: RemoteHead) => void): Promise<PreparedFrames> {
  checkByteOrder();
  const reader = stream.getReader();
  let held: Uint8Array = new Uint8Array(0);
  /** Fill `into`, or say the body ended early. */
  const fill = async (into: Uint8Array) => {
    for (let at = 0; at < into.length;) {
      if (held.length === 0) {
        const { done, value } = await reader.read();
        if (done) throw new RemoteBodyError("The scene ended early.");
        held = value;
        continue;
      }
      const take = Math.min(held.length, into.length - at);
      into.set(held.subarray(0, take), at);
      held = held.subarray(take);
      at += take;
    }
  };
  try {
    const size = new Uint8Array(4);
    await fill(size);
    const headBytes = new DataView(size.buffer).getUint32(0, true);
    if (headBytes > REMOTE_LIMITS.headBytes) throw new RemoteBodyError("The scene's description is too long.");
    const json = new Uint8Array(headBytes);
    await fill(json);
    const parsed = headSchema.safeParse(jsonOf(new TextDecoder().decode(json)));
    if (!parsed.success) throw new RemoteBodyError(`The scene isn't one this render worker reads: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "head"}: ${i.message}`).join("; ")}.`);
    const head = parsed.data;
    if (head.scans && head.scans.length !== head.materials) throw new RemoteBodyError("The scene doesn't say which finish each material has.");
    check(head);
    const read = async <T extends Numbers>(array: T): Promise<T> => {
      await fill(bytesOf(array));
      await fill(new Uint8Array(padding(array.byteLength)));
      return array;
    };
    const positions = await read(new Float32Array(head.vertices * 3));
    const normals = await read(new Float32Array(head.vertices * 3));
    const indices = await read(new Uint32Array(head.triangles * 3));
    const triMaterials = await read(head.wideMaterials ? new Uint32Array(head.triangles) : new Uint16Array(head.triangles));
    const materials = await read(new Float32Array(head.materials * 6));
    const optics = head.optics ? await read(new Float32Array(head.materials * 2)) : undefined;
    const emission = head.emission ? await read(new Float32Array(head.materials * 3)) : undefined;
    const tiles: { side: number; rgb: Float32Array }[] = [];
    for (const n of head.tiles) tiles.push({ side: n, rgb: await read(new Float32Array(n * n * 3)) });
    if (held.length > 0 || !(await reader.read()).done) throw new RemoteBodyError("The scene is longer than it says.");
    const scans = head.scans?.map((scan) => {
      if (!scan) return null;
      const tile = tiles[scan.tile];
      if (!tile) throw new RemoteBodyError("The scene names a finish it doesn't carry.");
      return { tile, matrix: scan.matrix, average: scan.average };
    });
    const mesh: TraceMesh = {
      positions, normals, indices, triMaterials, materials,
      ...(optics ? { optics } : {}), ...(emission ? { emission } : {}), ...(scans ? { scans } : {}),
      ...(head.wholeDiagonalMm !== undefined ? { wholeDiagonalMm: head.wholeDiagonalMm } : {}),
    };
    return { mesh, frames: head.frames, width: head.width, height: head.height, samples: head.samples, bounces: head.bounces };
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** Nothing when it isn't JSON. */
export function jsonOf(words: string): unknown {
  try {
    return JSON.parse(words);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------- signing

const text = new TextEncoder();

export function joined(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Nothing when it isn't base64url. */
export function fromBase64url(words: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(words.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The shared secret as a key for Web Crypto, which every runtime here has. */
export const secretKey = (secret: string): Promise<CryptoKey> => crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-384" }, false, ["sign", "verify"]);

export const digestOf = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> => base64url(new Uint8Array(await crypto.subtle.digest("SHA-384", bytes)));

/** What a request signs. It starts with the protocol, so a request to another machine never passes for one under the same secret. */
export const requestText = (part: RemotePart, time: string, bodyDigest: string, build: string, render: string): Uint8Array<ArrayBuffer> =>
  text.encode([REMOTE_PROTOCOL, "request", part.part, part.parts, part.from, time, bodyDigest, build, render].join("\n"));

/** What a refusal signs: the request it answers, its status and its words. */
export const refusalText = (requestSignature: string, status: number, body: string): Uint8Array<ArrayBuffer> =>
  text.encode([REMOTE_PROTOCOL, "refusal", requestSignature, status, body].join("\n"));

export const sign = async (key: CryptoKey, bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes));

// ---------------------------------------------------------------- the answer's records

/** Accepted: the scene is read and its rows follow, traced by the build named. Rows, in the part's order. Or why they can't be, in words. */
export type RecordKind = "started" | "rows" | "failed";
const KINDS: readonly RecordKind[] = ["started", "rows", "failed"];
const MAC_BYTES = 48;
const HEAD_BYTES = 5;
const MAX_RECORD_BYTES = 32 * 1024 * 1024;

export interface RemoteRecord {
  readonly kind: RecordKind;
  readonly data: Uint8Array;
}

/** A record's place is signed with it, so one can't be dropped, repeated, moved or taken from another answer. */
const recordText = (requestSignature: string, place: number, record: Uint8Array) => joined([text.encode(`${REMOTE_PROTOCOL}\nrecord\n${requestSignature}\n${place}\n`), record]);

/** One record as it is sent: its kind, its length, its bytes and its signature. */
export async function writeRecord(key: CryptoKey, requestSignature: string, place: number, kind: RecordKind, data: Uint8Array = new Uint8Array(0)): Promise<Uint8Array<ArrayBuffer>> {
  const head = new Uint8Array(HEAD_BYTES);
  head[0] = KINDS.indexOf(kind);
  new DataView(head.buffer).setUint32(1, data.length, true);
  const record = joined([head, data]);
  return joined([record, await sign(key, recordText(requestSignature, place, record))]);
}

/** The records of an answer as they arrive. Throws on one that isn't the worker's; ends where the bytes end. */
export async function* readRecords(key: CryptoKey, requestSignature: string, chunks: AsyncIterable<Uint8Array>): AsyncGenerator<RemoteRecord> {
  let held: Uint8Array[] = [];
  let bytes = 0;
  let place = 0;
  let wanted = HEAD_BYTES;
  for await (const chunk of chunks) {
    held.push(chunk);
    bytes += chunk.length;
    while (bytes >= wanted) {
      const all = joined(held);
      const length = new DataView(all.buffer).getUint32(1, true);
      if (length > MAX_RECORD_BYTES) throw new Error("its answer can't be read");
      const end = HEAD_BYTES + length + MAC_BYTES;
      held = [all];
      if (bytes < end) {
        wanted = end;
        break;
      }
      const record = all.slice(0, HEAD_BYTES + length);
      const kind = KINDS[record[0] ?? -1];
      if (!kind || !(await crypto.subtle.verify("HMAC", key, all.slice(HEAD_BYTES + length, end), recordText(requestSignature, place, record)))) throw new Error("its answer isn't signed with the shared secret");
      place += 1;
      held = [all.subarray(end)];
      bytes -= end;
      wanted = HEAD_BYTES;
      yield { kind, data: record.subarray(HEAD_BYTES) };
    }
  }
}
