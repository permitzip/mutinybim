/**
 * @jest-environment node
 *
 * A prepared render's frames, traced by something other than this machine's
 * threads. The tracing source runs where there is no Node at all and gives
 * the pixels a render job's threads give. A host's own frame runner gets
 * triangles, cameras and light, never the model, and its file, words and
 * refusals come back as the default runner's do.
 */
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { build } from "esbuild";
import type { ScriptExportRequest } from "@permitzip/bim-script";
import { encodePng } from "../src/render/encode";
import { framesFile, meanLuma, type FrameRunner, type RenderFramesJob } from "../src/render/frame-runner";
import { tracePreparedFrame, type PreparedFrames } from "../src/render/frames";
import { RenderJobError, renderPresentation } from "../src/render/job";
import { buildTraceScene, toneMap } from "../src/render/path-tracer";
import { threadFrames } from "../src/render/thread-frames";
import { modeledPartModel } from "../testing/modeled-part";
import { decodePng, readZip } from "../testing/render-files";

const RENDER_DIR = resolve(__dirname, "../src/render");
const model = modeledPartModel();
const still: ScriptExportRequest = { target: "still", scope: { kind: "model" }, label: "Tank", render: { kind: "still", width: 48, height: 32, samples: 2, bounces: 1 } };
const flythrough: ScriptExportRequest = {
  target: "flythrough", scope: { kind: "model" }, label: "Around the tank",
  render: {
    kind: "flythrough", width: 32, height: 24, samples: 1, bounces: 1, fps: 2,
    path: { id: "around", name: "Around", fps: 30, loop: false, keyframes: [
      { timeSec: 0, eyeMm: { x: -6000, y: -6000, z: 4000 }, targetMm: { x: 0, y: 0, z: 1000 }, fovDeg: 45 },
      { timeSec: 1, eyeMm: { x: 6000, y: -6000, z: 4000 }, targetMm: { x: 0, y: 0, z: 1000 }, fovDeg: 45 },
    ] },
  },
};

/** Traces here and now, on no thread of its own, and keeps what it was given. */
function inlineRunner(): FrameRunner & { readonly jobs: RenderFramesJob[] } {
  const jobs: RenderFramesJob[] = [];
  return {
    jobs,
    sharedMemory: false,
    async run(job) {
      jobs.push(job);
      const scene = buildTraceScene(job.mesh);
      const frames = job.frames.map((spec, f) => toneMap(tracePreparedFrame(scene, job, spec, f), spec.lighting.exposure));
      return {
        bytes: framesFile(job, frames.map((rgb) => encodePng(rgb, job.width, job.height, job.output === "png" ? job.pngText : {}))),
        meanLuma: frames.reduce((sum, rgb) => sum + meanLuma(rgb), 0) / frames.length,
        buildMs: 1, traceMs: 2, threads: 1,
      };
    },
  };
}

it("trace in a runtime with no Node, to the pixels a render job's threads make", async () => {
  const bundle = await build({
    stdin: { contents: 'export { tracePreparedFrame } from "./frames"; export { buildTraceScene, toneMap } from "./path-tracer";', resolveDir: RENDER_DIR, loader: "ts" },
    bundle: true, write: false, format: "iife", globalName: "portable", platform: "neutral", target: "es2022", metafile: true,
  });
  // `platform: "neutral"` fails the build on an import it can't resolve; an external one would still show here.
  expect(Object.values(bundle.metafile.outputs).flatMap((o) => o.imports)).toEqual([]);

  const runner = inlineRunner();
  await renderPresentation(model, flythrough, { frames: runner });
  const [job] = runner.jobs;
  if (!job) throw new Error("the runner was never asked");

  // A bare context: the language, and no process, Buffer, require, fetch or timers.
  const trace = runInContext(`${bundle.outputFiles[0]?.text ?? ""}
    (job) => {
      const scene = portable.buildTraceScene(job.mesh);
      return job.frames.map((spec, f) => portable.toneMap(portable.tracePreparedFrame(scene, job, spec, f), spec.lighting.exposure));
    }`, createContext({})) as (job: PreparedFrames) => Uint8Array[];
  const elsewhere = trace(job).map((rgb) => Buffer.from(rgb));

  const made = readZip((await threadFrames(2).run(job, { timeoutMs: 60_000 })).bytes);
  const here = [...made].filter(([name]) => name.endsWith(".png")).map(([, png]) => Buffer.from(decodePng(png).rgb));
  expect(here).toHaveLength(3);
  expect(elsewhere.map((rgb, f) => rgb.equals(here[f] ?? Buffer.alloc(0)))).toEqual([true, true, true]);
}, 60_000);

it.each([["still", still], ["flythrough", flythrough]])("make the same %s, described the same, on a host's own runner, which never sees the model", async (_kind, request) => {
  const runner = inlineRunner();
  const own = await renderPresentation(model, request, { frames: runner });
  // Not a number of threads: one, and never a picture with rows left out.
  const threads = await renderPresentation(model, request, { threads: NaN });
  expect(Buffer.from(own.bytes).equals(Buffer.from(threads.bytes))).toBe(true);
  expect([own.summary, own.warnings, own.counts, own.mime]).toEqual([threads.summary, threads.warnings, threads.counts, threads.mime]);
  expect((own.metadata as { render: object }).render).toMatchObject({ threads: 1, build_ms: 1, trace_ms: 2 });
  const [job] = runner.jobs;
  expect(Object.keys(job ?? {}).sort()).toEqual(["bounces", "extras", "frames", "height", "mesh", "output", "pngText", "samples", "width"].filter((k) => k !== "extras" || request === flythrough));
}, 60_000);

it("pass a runner the time, the stop signal and the progress it was asked with, and keep its refusal's words", async () => {
  const stop = new AbortController();
  const progress: number[] = [];
  const closed = new RenderJobError("The studio's render farm is closed tonight. Nothing was rendered.");
  const run: FrameRunner["run"] = async (_job, limit) => {
    expect(limit).toMatchObject({ timeoutMs: 5_000, deadlineAt: 1234, signal: stop.signal });
    limit.onProgress?.(0.5);
    throw closed;
  };
  await expect(renderPresentation(model, still, { frames: { sharedMemory: false, run }, timeoutMs: 5_000, deadlineAt: 1234, signal: stop.signal, onProgress: (f) => progress.push(f) })).rejects.toBe(closed);
  expect(progress).toEqual([0, 0.5]);
});

it("end with the error a caller's own progress report throws, and leave the process running", async () => {
  const broken = (fraction: number) => { if (fraction > 0) throw new Error("the caller's own"); };
  await expect(renderPresentation(model, still, { threads: 1, onProgress: broken })).rejects.toThrow("the caller's own");
});
