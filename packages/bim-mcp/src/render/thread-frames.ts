// SPDX-License-Identifier: Apache-2.0
import { availableParallelism } from "node:os";
import type { FrameRunLimit, FrameRunner, RenderedFrames } from "./frame-runner";
import { startRenderThread } from "./thread";
import type { RenderJobAnswer, RenderJobData, RenderJobProgress } from "./worker";
import { RenderJobError, ranPastWords } from "./words";

/**
 * The default frame runner: a worker thread on this machine with its own heap
 * limit, which starts helper threads that share its scene (`worker.ts`). A job
 * that runs past its time, or that nobody waits for any more, is stopped.
 */

/** Under this share of the processor time its threads asked, a render says the server was busy or throttled. */
const CPU_STARVED_SHARE = 0.5;
/** Only a render that traced at least this long (ms) says so: a short one's share is mostly start-up. */
export const CPU_STARVED_MIN_MS = 5_000;

/** Words for a render that got `share` (0 to 1) of the processor time its threads asked, or "" when it got enough. */
export function cpuStarvedWords(share: number, threads: number): string {
  if (!(share >= 0) || share >= CPU_STARVED_SHARE) return "";
  const percent = Math.max(1, Math.round(share * 100));
  return `The server gave this render ${percent}% of the processor time its ${threads} thread${threads === 1 ? "" : "s"} asked: the machine was busy with other work or its CPU is throttled, so the render ran about ${Math.max(2, Math.round(1 / Math.max(share, 0.01)))} times slower than this server can trace. The picture and its settings are not the cause. Render again when the server is less busy, or render smaller.`;
}

function defaultThreads(): number {
  return Math.max(1, Math.min(4, availableParallelism() - 1));
}

/** Words for a trace stopped by its caller's signal. */
export function stoppedError(signal: AbortSignal | undefined): RenderJobError {
  return signal?.reason instanceof RenderJobError ? signal.reason : new RenderJobError("The render was stopped before it finished. Nothing was saved.");
}

/** Trace on `asked` threads of this machine, 1 to 16 (default: up to 4, leaving one processor free; 1 if it isn't a number). */
export function threadFrames(asked = defaultThreads()): FrameRunner {
  const threads = Math.max(1, Math.min(16, Math.floor(asked) || 1));
  return { sharedMemory: threads > 1, run: (job, limit) => runThread({ ...job, role: "job", threads }, limit) };
}

/** Run the job's thread, stopping it at its limit (`timeoutMs`, or sooner at `deadlineAt`) or when `signal` aborts. */
function runThread(data: RenderJobData, limit: FrameRunLimit): Promise<RenderedFrames> {
  const { timeoutMs, onProgress, signal } = limit;
  const ranPast = (starved: string) => new RenderJobError(`${ranPastWords(timeoutMs, data.frames.length > 1)}${starved ? ` ${starved}` : ""}`);
  if (signal?.aborted) return Promise.reject(stoppedError(signal));
  // A caller that already spent part of the limit (waiting for a render machine) passes when it ends.
  const waitMs = Math.min(timeoutMs, limit.deadlineAt === undefined ? Infinity : limit.deadlineAt - Date.now());
  if (!(waitMs > 0)) return Promise.reject(ranPast(""));
  return new Promise((resolve, reject) => {
    const worker = startRenderThread(data, { resourceLimits: { maxOldGenerationSizeMb: 512 } });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
      void worker.terminate();
    };
    // The job thread's own processor time against the wall clock, as its last progress said.
    let lastCpu: { readonly cpuMs: number; readonly wallMs: number } | undefined;
    const timer = setTimeout(() => finish(() => {
      const starved = lastCpu && lastCpu.wallMs >= CPU_STARVED_MIN_MS ? cpuStarvedWords(lastCpu.cpuMs / lastCpu.wallMs, data.threads) : "";
      reject(ranPast(starved));
    }), waitMs);
    const onAbort = () => finish(() => reject(stoppedError(signal)));
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.on("message", (answer: RenderJobAnswer | RenderJobProgress) => {
      if ("progress" in answer) {
        if (answer.cpuMs !== undefined && answer.wallMs !== undefined) lastCpu = { cpuMs: answer.cpuMs, wallMs: answer.wallMs };
        try {
          if (!settled) onProgress?.(answer.progress);
        } catch (err) {
          // Thrown from here it would end the whole process.
          finish(() => reject(err));
        }
        return;
      }
      finish(() => (answer.ok ? resolve(answer) : reject(new RenderJobError(`The render failed: ${answer.message} Nothing was saved.`))));
    });
    worker.on("error", (err) => finish(() => reject(new RenderJobError(/memory/i.test(err.message) ? "The render ran out of memory and was stopped. Nothing was saved. Render a smaller view or a smaller size." : `The render failed: ${err.message} Nothing was saved.`))));
    worker.on("exit", (code) => finish(() => reject(new RenderJobError(`The render stopped early (exit ${code}). Nothing was saved.`))));
  });
}
