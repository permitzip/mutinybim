// SPDX-License-Identifier: Apache-2.0
import { tracePreparedFrame, type PreparedFrames } from "./frames";
import { buildTraceScene, toneMap, type TraceScene } from "./path-tracer";
import {
  digestOf, fromBase64url, joined, mostParts, partRow, partRows, refusalText, REMOTE_HEADERS, REMOTE_LIMITS, REMOTE_PROTOCOL,
  RemoteBodyError, requestText, sceneMemory, secretKey, sign, base64url, unpackFrames, writeRecord, type RecordKind, type RemotePart,
} from "./remote-protocol";

// What a server checks in its settings before it asks one.
export { REMOTE_PARALLEL, remoteUrlIssue } from "./remote-address";

/**
 * A render worker: `(Request) => Response`, for any platform with the web's
 * own APIs (`remote-protocol.ts` says what crosses). It reads a prepared
 * render, traces its part and streams the rows back. It reads no model, keeps
 * nothing and calls nobody.
 *
 * One at a time: a second render in the same memory and on the same thread
 * would only make both slower or end them both, so it is told to come back.
 * It doesn't time the render. Cloudflare's clock stands still while a Worker
 * computes, so the server that asked keeps the time and hangs up when it ends.
 */
export interface RemoteWorkerOptions {
  /** The secret shared with the server. At least 32 characters. */
  readonly secret: string | undefined;
  /** The secret before it, while one is replaced by the next. */
  readonly previousSecret?: string;
  /** This build's commit. A request from another one is refused. */
  readonly build?: string;
  /** The most memory (bytes) a scene may take here. A larger one is refused before it is unpacked. Default: no limit of this worker's own. */
  readonly maxSceneBytes?: number;
}

const MIN_SECRET_CHARS = 32;
const MAX_CLOCK_SKEW_MS = 120_000;
/**
 * A render nobody has read from for this long has lost its server, whether or not the platform said so. Its turn goes to the next, and its scene is let go then.
 * The platform's own buffers read too: a part whose rows fit in them is traced to its end first.
 */
const LOST_MS = 30_000;
/** About a quarter second of tracing between chances to notice that the server hung up. */
const SAMPLES_PER_RECORD = 80_000;

/** A request turned down, and what the server should know. */
class Refusal extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** The render being made: when its server was last heard from, and how to end it. */
interface Turn {
  readonly render: string;
  readonly part: number;
  heardAt: number;
  stop(): void;
}

const number = (n: number) => n.toLocaleString("en-US");
/** Lets the platform do other work: answer another request, or hear that this one's server is gone. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const AGAIN = "Nothing was rendered. Render again; if it keeps failing, ask the server's operator to check the render worker.";
const GONE = "The render worker had stopped hearing from this server.";
const OUT_OF_MEMORY = "The render worker ran out of memory for this view. Hide what the picture doesn't need in the view, or ask the server's operator to run the render worker where there is more memory.";
const outOfMemory = (err: unknown) => err instanceof Error && err.name === "RangeError" && /alloc|memory|length/i.test(err.message);

/** `given` may be asked at each request instead, for a platform that changes settings and keeps what is running. */
export function remoteWorker(given: RemoteWorkerOptions | (() => RemoteWorkerOptions)): (request: Request) => Promise<Response> {
  let turn: Turn | undefined;

  /** The key a request was signed with. */
  async function signer(secrets: readonly (string | undefined)[], request: Request, part: RemotePart, signature: string): Promise<CryptoKey> {
    const bytes = fromBase64url(signature);
    const time = request.headers.get(REMOTE_HEADERS.time) ?? "";
    const signed = requestText(part, time, request.headers.get(REMOTE_HEADERS.body) ?? "", request.headers.get(REMOTE_HEADERS.build) ?? "", request.headers.get(REMOTE_HEADERS.render) ?? "");
    for (const secret of secrets) {
      if (!bytes || !secret || secret.length < MIN_SECRET_CHARS) continue;
      const key = await secretKey(secret);
      if (await crypto.subtle.verify("HMAC", key, bytes, signed)) return key;
    }
    throw new Refusal(401, "unauthorized", "The request isn't signed with this render worker's secret.");
  }

  async function scene(request: Request, packed: Uint8Array<ArrayBuffer>, maxSceneBytes = Infinity): Promise<PreparedFrames> {
    if ((await digestOf(packed)) !== request.headers.get(REMOTE_HEADERS.body)) throw new Refusal(400, "damaged", `The scene arrived damaged. ${AGAIN}`);
    try {
      const unzipped = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
      return await unpackFrames(unzipped, (head) => {
        if (head.triangles > REMOTE_LIMITS.triangles) throw new Refusal(413, "too_large", `The view has ${number(head.triangles)} triangles and a render takes at most ${number(REMOTE_LIMITS.triangles)}. Render a smaller view. Nothing was rendered.`);
        const needed = sceneMemory(head, packed.length);
        if (needed > maxSceneBytes) {
          throw new Refusal(413, "too_large", `The view, with ${number(head.triangles)} triangles and its finishes, takes about ${Math.ceil(needed / 1048576)} MB of memory to trace, and this server's render worker has ${Math.floor(maxSceneBytes / 1048576)} MB for it. Nothing was rendered. Hide what the picture doesn't need in the view, or ask the server's operator to run the render worker where there is more memory.`);
        }
      });
    } catch (err) {
      if (err instanceof Refusal) throw err;
      if (outOfMemory(err)) throw new Refusal(413, "too_large", `${OUT_OF_MEMORY} Nothing was rendered.`);
      throw new Refusal(400, "damaged", `${err instanceof RemoteBodyError ? err.message : "The scene can't be unzipped."} ${AGAIN}`);
    }
  }

  return async (request) => {
    const options = typeof given === "function" ? given() : given;
    const previous = options.previousSecret?.trim() || undefined;
    if (request.method === "GET" || request.method === "HEAD") return Response.json({ ok: true, service: "mutinybim-render-worker", protocol: REMOTE_PROTOCOL });
    const signature = request.headers.get(REMOTE_HEADERS.signature) ?? "";
    let key: CryptoKey | undefined;
    let mine: Turn | undefined;
    const free = () => { if (turn === mine) turn = undefined; };
    try {
      if (request.method !== "POST") throw new Refusal(405, "method", "Send a render with POST.");
      if (!options.secret || options.secret.length < MIN_SECRET_CHARS) throw new Refusal(500, "setup", `This render worker has no shared secret of at least ${MIN_SECRET_CHARS} characters.`);
      const part = partOf(new URL(request.url).searchParams);
      key = await signer([options.secret, previous], request, part, signature);
      if (!isPart(part)) throw new Refusal(400, "part", `The request doesn't say which part of the render to trace. ${AGAIN}`);
      if (previous && previous.length < MIN_SECRET_CHARS) throw new Refusal(500, "setup", `The render worker's previous secret is shorter than ${MIN_SECRET_CHARS} characters. Nothing was rendered. Ask the server's operator to set it again, or to remove it.`);
      if (!(Math.abs(Date.now() - Number(request.headers.get(REMOTE_HEADERS.time))) <= MAX_CLOCK_SKEW_MS)) {
        throw new Refusal(401, "stale", "The render worker refused this server's request: their two clocks are more than two minutes apart, or it took that long to arrive. Nothing was rendered. Ask the server's operator to check both clocks.");
      }
      const theirs = request.headers.get(REMOTE_HEADERS.build) ?? "";
      if (options.build && theirs && theirs !== options.build) throw new Refusal(409, "build", `The render worker runs build ${options.build.slice(0, 12)} and this server runs ${theirs.slice(0, 12)}. Nothing was rendered.`);
      const render = request.headers.get(REMOTE_HEADERS.render) ?? "";
      if (turn && Date.now() - turn.heardAt < LOST_MS) {
        if (turn.render !== render) throw new Refusal(503, "busy", "The render worker is making another render.");
        // Asked twice for one part, it never heard that its first answer was cut off.
        throw turn.part === part.part ? new Refusal(503, "same_part", "The render worker is still making this part.") : new Refusal(503, "same_render", "The render worker is making another part of this render.");
      }
      turn?.stop();
      const own: Turn = { render, part: part.part, heardAt: Date.now(), stop: () => {} };
      turn = mine = own;
      // Some platforms end the request's or the answer's stream when the server hangs up, some only say so here.
      request.signal.addEventListener("abort", () => own.stop(), { once: true });
      const stillHeard = () => {
        if (turn !== own || request.signal.aborted) throw new Refusal(408, "stalled", GONE);
      };
      stillHeard();
      const packed = await bodyOf(request, own);
      // What it sent may have been cut short, which would look like damage.
      stillHeard();
      const job = await scene(request, packed, options.maxSceneBytes);
      stillHeard();
      if (part.parts > mostParts(job) || part.from >= partRows(job.frames.length, job.height, part)) throw new Refusal(400, "part", `The request asks for a part this render doesn't have. ${AGAIN}`);
      const answer = rows(job, part, key, signature, options.build ?? "", own, free);
      return new Response(answer, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
    } catch (err) {
      free();
      const refusal = err instanceof Refusal ? err : new Refusal(500, "failed", `The render worker failed: ${err instanceof Error ? err.message : String(err)} ${AGAIN}`);
      // Some platforms cut the connection, and the refusal with it, when a body is left unread.
      await discard(request, key !== undefined);
      const body = JSON.stringify({ code: refusal.code, message: refusal.message });
      return new Response(body, {
        status: refusal.status,
        headers: {
          "content-type": "application/json", "cache-control": "no-store",
          ...(refusal.status === 503 ? { "retry-after": "1" } : {}),
          ...(key ? { [REMOTE_HEADERS.signature]: base64url(await sign(key, refusalText(signature, refusal.status, body))) } : {}),
        },
      });
    }
  };
}

/** As it was sent, possible or not: the signature is checked first. */
function partOf(query: URLSearchParams): RemotePart {
  const sent = (name: string) => Number(query.get(name) ?? NaN);
  return { part: sent("part"), parts: sent("parts"), from: sent("from") };
}

const isPart = ({ part, parts, from }: RemotePart) => [part, parts, from].every((n) => Number.isSafeInteger(n) && n >= 0) && parts <= REMOTE_LIMITS.parts && part < parts;

async function bodyOf(request: Request, turn: Turn): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = request.body?.getReader();
  turn.stop = () => { reader?.cancel().catch(() => {}); };
  for (;;) {
    const next = reader && (await heard(reader));
    if (next === "silence") throw new Refusal(408, "stalled", GONE);
    if (!next || next.done) return joined(chunks);
    turn.heardAt = Date.now();
    bytes += next.value.length;
    if (bytes > REMOTE_LIMITS.packedBytes) {
      reader?.releaseLock();
      throw new Refusal(413, "too_large", `The scene is over the ${REMOTE_LIMITS.packedBytes / 1048576} MB a render worker reads. Hide what the picture doesn't need in the view. Nothing was rendered.`);
    }
    chunks.push(next.value);
  }
}

/** What comes next, or that nothing did for `waitMs`, after which the body is given up. */
async function heard(reader: ReadableStreamDefaultReader<Uint8Array>, waitMs = LOST_MS): Promise<Awaited<ReturnType<typeof reader.read>> | "silence"> {
  let silent = false;
  const timer = setTimeout(() => {
    silent = true;
    reader.cancel().catch(() => {});
  }, waitMs);
  try {
    const next = await reader.read();
    return silent ? "silence" : next;
  } finally {
    clearTimeout(timer);
  }
}

/** Read what is left of a body, holding none of it. A server that is `known` may take its time, if it keeps sending. */
async function discard(request: Request, known: boolean): Promise<void> {
  const until = known ? Infinity : Date.now() + LOST_MS;
  try {
    if (request.signal.aborted) return await request.body?.cancel();
    const reader = request.body?.getReader();
    request.signal.addEventListener("abort", () => void reader?.cancel().catch(() => {}), { once: true });
    let bytes = 0;
    while (reader && bytes <= REMOTE_LIMITS.packedBytes && Date.now() < until) {
      const next = await heard(reader, Math.min(LOST_MS, until - Date.now()));
      if (next === "silence" || next.done) return;
      bytes += next.value.length;
    }
    await reader?.cancel();
  } catch {
    // Already read, or the server hung up.
  }
}

/** The part's rows as records, traced only as fast as they are read. `free` runs once, however it ends. */
function rows(job: PreparedFrames, part: RemotePart, key: CryptoKey, signature: string, build: string, turn: Turn, free: () => void): ReadableStream<Uint8Array> {
  const total = partRows(job.frames.length, job.height, part);
  const atOnce = Math.max(1, Math.floor(SAMPLES_PER_RECORD / (job.width * job.samples)));
  let next = part.from;
  let place = 0;
  let scene: TraceScene | undefined;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    scene = undefined;
    free();
  };
  const trace = (): Uint8Array => {
    scene ??= buildTraceScene(job.mesh);
    const { frame, row } = partRow(job.frames.length, job.height, part, next);
    const step = job.frames.length === 1 ? part.parts : 1;
    const count = Math.min(atOnce, Math.ceil((job.height - row) / step));
    const spec = job.frames[frame];
    if (!spec) throw new Error(`there is no frame ${frame + 1}.`);
    const traced = tracePreparedFrame(scene, job, spec, frame, { start: row, step, count });
    next += count;
    return toneMap(traced, spec.lighting.exposure);
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      turn.stop = () => {
        if (ended) return;
        end();
        controller.error(new Error("The render's server is gone."));
      };
    },
    async pull(controller) {
      turn.heardAt = Date.now();
      const send = async (kind: RecordKind, data?: Uint8Array) => {
        const record = await writeRecord(key, signature, place, kind, data);
        place += 1;
        if (!ended) controller.enqueue(record);
      };
      try {
        if (place === 0) return await send("started", new TextEncoder().encode(build));
        await breathe();
        if (ended) return;
        turn.heardAt = Date.now();
        const traced = trace();
        // Before anything else is heard: while it traced, nobody could be.
        turn.heardAt = Date.now();
        await send("rows", traced);
        if (next < total) return;
      } catch (err) {
        await send("failed", new TextEncoder().encode(outOfMemory(err) ? OUT_OF_MEMORY : err instanceof Error ? err.message : String(err)));
      }
      const closing = !ended;
      end();
      if (closing) controller.close();
    },
    cancel: end,
  }, { highWaterMark: 1 });
}
