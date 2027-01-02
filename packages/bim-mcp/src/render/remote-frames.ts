// SPDX-License-Identifier: Apache-2.0
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { createSecureContext } from "node:tls";
import { createGzip } from "node:zlib";
import { addAbortSignal, Readable } from "node:stream";
import { z } from "zod";
import { buildWait } from "../machine/build-wait";
import { reasonOf, secretIssue, sleep } from "../machine/signing";
import { encodePngAside } from "./encode";
import { framesFile, meanLuma, type FrameRunLimit, type FrameRunner, type RenderedFrames, type RenderFramesJob } from "./frame-runner";
import { renderPresentation, type PresentationRenderer } from "./job";
import { REMOTE_PARALLEL, remoteUrlIssue } from "./remote-address";
import { base64url, digestOf, fromBase64url, joined, jsonOf, mostParts, packFrames, partRow, partRows, readRecords, refusalText, REMOTE_HEADERS, REMOTE_LIMITS, requestText, secretKey, sign, type RemotePart } from "./remote-protocol";
import { stoppedError, threadFrames } from "./thread-frames";
import { RenderJobError, ranPastWords } from "./words";

/**
 * A frame runner that has render workers trace (`remote-worker.ts`), wherever
 * they run. This server prepares the scene, sends it once per part, puts the
 * rows together and writes the PNGs. On the same JavaScript runtime the file is
 * the one its own threads would make; another rounds a sine or a square root of
 * a sum its own way, and a few pixels' noise differs. The workers get
 * triangles, cameras and light, never the model.
 *
 * This side keeps the time, asks again for what a worker that stopped or was
 * busy left out, and hangs up when the render is stopped.
 */
export interface RemoteFramesOptions {
  /** The render worker's address. https, or http where `remoteUrlIssue` allows it. */
  readonly url: string;
  /** The secret it shares with this server. At least 32 characters. */
  readonly secret: string;
  /** This build's commit; a worker on another build refuses the render. */
  readonly build?: string;
  /** Requests one render makes at once, 1 to 64 (default 4). One is right for a worker with one processor. */
  readonly parallel?: number;
  /** When the worker can't be reached: "refuse" (default) says so in words; "local" traces on this machine. */
  readonly fallback?: "refuse" | "local";
  /** How long to keep asking while a worker gives no answer, as one that is starting does (default 60 s). */
  readonly wakeMs?: number;
  /** How long an open request may be silent before it counts as lost (default 45 s, so that it is asked again before `wakeMs` is over). */
  readonly quietMs?: number;
  /** A line for the operator's log; never given model data. */
  readonly log?: (line: string) => void;
}

/** TLS 1.3 with a hybrid post-quantum key exchange and AES-256, or no connection (docs/CRYPTOGRAPHY.md). */
const TLS = { minVersion: "TLSv1.3", ecdhCurve: "SecP384r1MLKEM1024:X25519MLKEM768", ciphers: "TLS_AES_256_GCM_SHA384" } as const;

/** A worker that never answered, or stopped answering. */
class Unreachable extends RenderJobError {}

type Heard =
  | { readonly kind: "done" }
  /** With another render, or with another part of this one. */
  | { readonly kind: "busy"; readonly other: boolean }
  | { readonly kind: "build"; readonly message: string }
  /** It can be asked again. */
  | { readonly kind: "lost"; readonly reason: string; readonly hopeless?: boolean; /** After it took the part, which it may still be making. */ readonly dropped?: boolean };

const refusalSchema = z.looseObject({ code: z.string(), message: z.string() });

/** Presentation renders whose frames render workers trace. */
export function remoteRenderer(options: RemoteFramesOptions): PresentationRenderer {
  const frames = remoteFrames(options);
  return (model, request, given = {}) => renderPresentation(model, request, { ...given, frames });
}

export function remoteFrames(options: RemoteFramesOptions): FrameRunner {
  const base = new URL(options.url);
  const issue = secretIssue(options.secret, "The render worker's secret") ?? (remoteUrlIssue(base) ? `The render worker's address ${remoteUrlIssue(base)}` : null);
  if (issue) throw new Error(issue);
  const parallel = options.parallel ?? REMOTE_PARALLEL.default;
  if (!Number.isInteger(parallel) || parallel < 1 || parallel > REMOTE_PARALLEL.max) throw new Error(`A render asks a render worker for 1 to ${REMOTE_PARALLEL.max} parts at once, not ${parallel}.`);
  const wakeMs = options.wakeMs ?? 60_000;
  const log = options.log ?? (() => {});
  let compared = true;
  const builds = buildWait({ machine: `render worker at ${base.host}`, waitMs: wakeMs, log });

  async function trace(job: RenderFramesJob, limit: FrameRunLimit, startedAt: number, endsAt: number): Promise<RenderedFrames> {
    const { width, height } = job;
    const frameCount = job.frames.length;
    const parts = Math.min(mostParts(job), parallel);
    const totalRows = frameCount * height;
    let rowsIn = 0;
    let firstRowsAt: number | undefined;
    /** Whether a worker said it is busy with another render. */
    let busy = false;
    /** When any part last heard from a worker. */
    let heardAt = Date.now();
    /** Parts a worker took whose answer was then lost, and no rows of theirs since. */
    const orphans = new Set<number>();
    /** When answers began to be lost. Any rows end that. A worker that answers without them does too, but not while a part is orphaned: it may not be the worker that had the part. */
    let lostFrom: number | undefined;
    const answered = () => {
      heardAt = Date.now();
      if (orphans.size === 0) lostFrom = undefined;
    };
    /** The build of the worker that took a part. */
    let worker: string | undefined;

    // One signal ends every request: the render's own, its time, or the first part that can't be made.
    const stop = new AbortController();
    const onAbort = () => stop.abort(stoppedError(limit.signal));
    if (limit.signal?.aborted) onAbort();
    limit.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => stop.abort(new RenderJobError(worker !== undefined
      ? ranPastWords(limit.timeoutMs, job.output === "zip")
      : `Nothing of this render had come back from the render worker (${base.host}) when its ${Number((limit.timeoutMs / 1000).toFixed(1))} s ran out. Nothing was saved. ${busy
        ? "It was busy with other renders: render again in a few minutes."
        : "Hide what the picture doesn't need in the view, so there is less to send, or ask the server's operator to check the render worker and the connection to it."}`)), Math.max(0, endsAt - startedAt));

    const open = new Map<number, { readonly rgb: Uint8Array; left: number }>();
    const files: Promise<Uint8Array>[] = [];
    const lumas: number[] = [];
    /** How many rows came in, and when the frames they finished are written. */
    const take = (part: RemotePart, data: Uint8Array): { readonly count: number; readonly written: Promise<unknown> } => {
      const finished: Promise<unknown>[] = [];
      // More may have arrived before the stop did.
      stop.signal.throwIfAborted();
      const count = data.length / (width * 3);
      if (!Number.isInteger(count) || count < 1 || part.from + count > partRows(frameCount, height, part)) throw new Error("its answer can't be read");
      for (let i = 0; i < count; i += 1) {
        const { frame, row } = partRow(frameCount, height, part, part.from + i);
        const held = open.get(frame) ?? { rgb: new Uint8Array(width * height * 3), left: height };
        open.set(frame, held);
        held.rgb.set(data.subarray(i * width * 3, (i + 1) * width * 3), row * width * 3);
        held.left -= 1;
        if (held.left > 0) continue;
        open.delete(frame);
        lumas[frame] = meanLuma(held.rgb);
        const file = encodePngAside(held.rgb, width, height, job.output === "png" ? job.pngText : {});
        // Ends the render now, not once every other frame is traced.
        finished.push(file.catch((err: unknown) => stop.abort(new RenderJobError(`The render failed: ${err instanceof Error ? err.message : String(err)} Nothing was saved.`))));
        files[frame] = file;
      }
      rowsIn += count;
      firstRowsAt ??= Date.now();
      try {
        limit.onProgress?.(rowsIn / totalRows);
      } catch (err) {
        // The caller's own error ends the render. Taken for the worker's, it would ask for these rows again.
        stop.abort(err);
      }
      return { count, written: Promise.all(finished) };
    };
    const stopped = new Promise<never>((_resolve, reject) => stop.signal.addEventListener("abort", () => reject(stop.signal.reason as Error), { once: true }));
    stopped.catch(() => {});

    try {
      stop.signal.throwIfAborted();
      if (base.protocol === "https:") checkHybridTls(log);
      const key = await secretKey(options.secret);
      const packed = packFrames(job);
      if ((packed[1]?.length ?? 0) > REMOTE_LIMITS.headBytes) throw new RenderJobError("The view has more finishes with a position of their own than a render worker reads. Nothing was rendered. Render a smaller view, or give surfaces that look alike one finish.");
      const body = await gzipped(packed, stop.signal);
      if (body.length > REMOTE_LIMITS.packedBytes) throw new RenderJobError(`The view packs to ${Math.ceil(body.length / 1048576)} MB and a render worker reads at most ${REMOTE_LIMITS.packedBytes / 1048576} MB. Nothing was rendered. Hide what the picture doesn't need in the view.`);
      const bodyDigest = await digestOf(body);
      const render = crypto.randomUUID();

      /** Ask for a part's rows from `part.from` on. `got` hears of each batch as it lands. */
      const ask = async (part: RemotePart, got: (rows: number) => void): Promise<Heard> => {
        stop.signal.throwIfAborted();
        const time = String(Date.now());
        const signature = base64url(await sign(key, requestText(part, time, bodyDigest, options.build ?? "", render)));
        let dropped = false;
        try {
          const answer = await post(base, part, body, {
            [REMOTE_HEADERS.time]: time, [REMOTE_HEADERS.body]: bodyDigest, [REMOTE_HEADERS.signature]: signature, [REMOTE_HEADERS.render]: render,
            ...(options.build ? { [REMOTE_HEADERS.build]: options.build } : {}),
          }, stop.signal, options.quietMs ?? 45_000);
          if (answer.statusCode !== 200) return await refused(key, signature, answer);
          let at = part.from;
          for await (const { kind, data } of readRecords(key, signature, answer)) {
            if (kind === "started") {
              dropped = true;
              answered();
              const theirs = new TextDecoder().decode(data);
              const known = !!(theirs && options.build);
              builds.matched(known);
              if (compared && !known) {
                log(`render worker at ${base.host}: its build isn't compared with this server's, because MUTINYBIM_BUILD isn't set ${theirs ? "here" : options.build ? "there" : "here or there"}. Two builds may trace a view differently.`);
              }
              compared = known;
              // Two builds may trace the same view differently, and this picture would be part one and part the other.
              if (worker !== undefined && worker !== theirs) {
                throw new RenderJobError(worker && theirs
                  ? "The render worker was replaced by another build while it rendered. Nothing was saved. Render again in a minute."
                  : "Two render workers took this render and only one says which build it is. Nothing was saved. Render again in a minute; if it keeps failing, ask the server's operator to deploy one build of the render worker.");
              }
              worker = theirs;
            }
            else if (kind === "rows") {
              const { count, written } = take({ ...part, from: at }, data);
              at += count;
              got(count);
              // Rows can come in faster than frames are compressed, and each frame that waits is held whole.
              await Promise.race([written, stopped]);
              if (at === partRows(frameCount, height, part)) return { kind: "done" };
            } else throw new RenderJobError(`The render failed: ${new TextDecoder().decode(data)} Nothing was saved.`);
          }
          return { kind: "lost", reason: "its answer was cut off", dropped };
        } catch (err) {
          stop.signal.throwIfAborted();
          if (err instanceof RenderJobError) throw err;
          const reason = (err as { code?: string }).code ?? reasonOf(err);
          // Asking again won't change its certificate or what its platform can encrypt with.
          if (/^(EPROTO|ERR_SSL|ERR_TLS|UNABLE_TO)|CERT/.test(reason)) return { kind: "lost", reason: `no trusted TLS 1.3 connection with AES-256 and a post-quantum key exchange could be made (${reason})`, hopeless: true };
          return { kind: "lost", reason, dropped };
        }
      };

      const tracePart = async (part: number): Promise<void> => {
        let from = 0;
        for (let tries = 1; ; tries += 1) {
          const askedAt = Date.now();
          const heard = await ask({ part, parts, from }, (count) => {
            from += count;
            heardAt = Date.now();
            lostFrom = undefined;
            orphans.delete(part);
            tries = 0;
          });
          if (heard.kind === "done") return;
          let wait = Math.min(2_000, 200 * tries);
          if (heard.kind === "busy") {
            // It answers, so it is there: wait for it as long as the render may take. Whether it gets on with this render, the part it makes will hear.
            if (heard.other) {
              busy = true;
              answered();
            }
            // Each time it is asked, the whole scene crosses again.
            wait = Math.min(5_000, 400 * tries);
          } else if (heard.kind === "build") {
            compared = true;
            // From when one of this build last answered, as a release may begin while this renders, or from when any render first met the other.
            const left = builds.refused(heard.message, heardAt);
            if (left <= 0) throw new RenderJobError(builds.words(heard.message, "render"));
            wait = Math.min(wait, left);
          } else {
            if (heard.dropped) orphans.add(part);
            // The silence before it counts, for half the wait at most: one lost answer never ends a render.
            lostFrom ??= Math.max(askedAt, heardAt, Date.now() - wakeMs / 2);
            if (heard.hopeless || Date.now() - lostFrom >= wakeMs) {
              log(`render worker at ${base.host} ${rowsIn > 0 ? "lost mid-render" : "unreachable"} (${heard.reason})`);
              throw new Unreachable(rowsIn > 0 || worker !== undefined
                ? `The render worker (${base.host}) stopped answering while it rendered: ${heard.reason}. Nothing was saved. Render again in a minute.`
                : `The render worker (${base.host}) can't be reached: ${heard.reason}. Nothing was saved. Render again in a minute; if it keeps failing, ask the server's operator to check the render worker.`);
            }
          }
          // Not all at once: the parts would meet at a busy worker again.
          stop.signal.throwIfAborted();
          await sleep(wait * (0.5 + Math.random()), stop.signal);
        }
      };

      heardAt = Date.now();
      await Promise.all(Array.from({ length: parts }, (_, part) => tracePart(part)));
      const bytes = framesFile(job, await Promise.all(files));
      const now = Date.now();
      // The last rows may have been in hand already when the render was stopped or its time ran out.
      stop.signal.throwIfAborted();
      if (now >= endsAt) throw new RenderJobError(ranPastWords(limit.timeoutMs, job.output === "zip"));
      return { bytes, meanLuma: lumas.reduce((sum, n) => sum + n, 0) / frameCount, buildMs: (firstRowsAt ?? now) - startedAt, traceMs: now - (firstRowsAt ?? now), threads: parts };
    } catch (err) {
      // The first failure is the one that is told; aborting only ends the other parts.
      stop.abort(err);
      if (err instanceof Unreachable && options.fallback === "local" && rowsIn === 0) {
        log(`rendering on this machine instead (MUTINYBIM_WEB_RENDER_FALLBACK=local)`);
        return threadFrames(limit.threads).run(job, { ...limit, deadlineAt: endsAt });
      }
      throw err;
    } finally {
      clearTimeout(timer);
      limit.signal?.removeEventListener("abort", onAbort);
    }
  }

  return {
    // Only for this machine's own threads, if it comes to that.
    sharedMemory: options.fallback === "local",
    async run(job, limit) {
      const startedAt = Date.now();
      const endsAt = Math.min(startedAt + limit.timeoutMs, limit.deadlineAt ?? Infinity);
      if (endsAt <= startedAt) throw new RenderJobError(ranPastWords(limit.timeoutMs, job.output === "zip"));
      return trace(job, limit, startedAt, endsAt);
    },
  };
}

/** Node 22 before 22.20, Node 23 and Node 24 before 24.5 have no post-quantum key exchange. */
function checkHybridTls(log: (line: string) => void): void {
  try {
    createSecureContext(TLS);
  } catch {
    log(`this server's Node (${process.version}) can't make the encrypted connection a render worker needs`);
    throw new Unreachable(`This server's Node (${process.version}) can't make the encrypted connection a render worker needs. Nothing was rendered. Ask the server's operator to run Node 22.20 or later in version 22, or Node 24.5 or later.`);
  }
}

/** What an answer other than 200 means: try again, or an error in words. */
async function refused(key: CryptoKey, signature: string, answer: IncomingMessage): Promise<Heard> {
  const status = answer.statusCode ?? 0;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of answer as AsyncIterable<Uint8Array>) {
    bytes += chunk.length;
    if (bytes > 65_536) break;
    chunks.push(chunk);
  }
  const words = new TextDecoder().decode(joined(chunks));
  const header = answer.headers[REMOTE_HEADERS.signature];
  const given = typeof header === "string" ? fromBase64url(header) : null;
  const parsed = refusalSchema.safeParse(jsonOf(words));
  const { code, message } = parsed.success ? parsed.data : { code: "", message: "" };
  if (given && parsed.success && (await crypto.subtle.verify("HMAC", key, given, refusalText(signature, status, words)))) {
    if (code === "busy" || code === "same_render") return { kind: "busy", other: code === "busy" };
    if (code === "same_part") return { kind: "lost", reason: "it is still making a part whose answer was cut off", dropped: true };
    if (code === "stalled") return { kind: "lost", reason: "it stopped receiving the scene" };
    if (code === "build") return { kind: "build", message };
    throw new RenderJobError(message);
  }
  // Nothing below is signed: a worker with another secret, or the platform in front of it. Its words aren't repeated.
  const ask = (what: string) => new RenderJobError(`The render worker ${what} Nothing was rendered. Ask the server's operator to check it.`);
  if (code === "unauthorized") throw ask("refused this server's request, most likely because the two don't share the same secret.");
  if (code === "setup") throw ask("says it has no usable shared secret set.");
  if (status === 413) throw new RenderJobError("The view is too large for the platform this server's render worker runs on. Nothing was rendered. Hide what the picture doesn't need in the view, or ask the server's operator for a render worker that takes larger requests.");
  if (status >= 300 && status < 500 && status !== 408 && status !== 425 && status !== 429) throw ask(`isn't at its address, or its platform turns this server away (HTTP ${status}).`);
  return { kind: "lost", reason: `it answered HTTP ${status} without the render worker's signature` };
}

/** Ends with the signal, in its reason's words. */
async function gzipped(pieces: readonly Uint8Array[], signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  try {
    for await (const chunk of addAbortSignal(signal, Readable.from(pieces.filter((p) => p.length > 0)).pipe(createGzip({ level: 3 })))) chunks.push(chunk as Uint8Array);
  } catch (err) {
    signal.throwIfAborted();
    throw err;
  }
  return joined(chunks);
}

/** A piece at a time, as the worker reads it. Given whole, every part's copy would be encrypted at once and held. */
function* pieces(body: Uint8Array): Generator<Uint8Array> {
  for (let at = 0; at < body.length; at += 65_536) yield body.subarray(at, at + 65_536);
}

async function post(base: URL, part: RemotePart, body: Uint8Array, headers: Readonly<Record<string, string>>, signal: AbortSignal, quietMs: number): Promise<IncomingMessage> {
  const url = new URL(base);
  for (const [name, value] of Object.entries(part)) url.searchParams.set(name, String(value));
  // `timeout` counts while it connects too; `req.setTimeout` would only begin after.
  const options = { method: "POST", signal, agent: false, timeout: quietMs, headers: { ...headers, "content-type": "application/octet-stream", "content-length": String(body.length) } } as const;
  const req = url.protocol === "https:" ? httpsRequest(url, { ...options, ...TLS }) : httpRequest(url, options);
  return new Promise((resolve, reject) => {
    let answer: IncomingMessage | undefined;
    req.on("timeout", () => (answer ?? req).destroy(new Error(`no word from it for ${Math.round(quietMs / 1000)} s`)));
    req.on("response", (given) => resolve(answer = given));
    // An error after the answer has begun reaches the reader of the answer.
    req.on("error", reject);
    // Node ends a request answered with another protocol without either.
    req.on("close", () => reject(new Error("it closed the connection without an answer")));
    Readable.from(pieces(body)).pipe(req);
  });
}
