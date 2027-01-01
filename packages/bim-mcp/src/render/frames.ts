// SPDX-License-Identifier: Apache-2.0
import { traceFrame, type TraceCamera, type TraceLighting, type TraceMesh, type TraceRows, type TraceScene } from "./path-tracer";

/**
 * A prepared render and the tracing of its frames, apart from what runs them.
 * Nothing here knows of threads, processes, files or the model, and nothing
 * imports Node, so the same source traces a frame in a render job's threads
 * (`worker.ts`) and in any other JavaScript runtime. What a runner adds is
 * where the work happens, how it is stopped and how its rows come back.
 */

export interface RenderFrameSpec {
  readonly camera: TraceCamera;
  readonly lighting: TraceLighting;
}

/** What a render traces: triangles, cameras and light, with the picture's size and quality. Nothing of the model. */
export interface PreparedFrames {
  readonly mesh: TraceMesh;
  readonly frames: readonly RenderFrameSpec[];
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  readonly bounces: number;
}

/**
 * Trace one frame, or a share of its rows, of a prepared render. The frame's
 * number seeds its noise, so every runner on the same JavaScript runtime gets
 * the same pixels, however the rows are shared out. Runtimes differ in the last
 * digit of `Math.sin` and the like, which changes a few pixels' noise.
 */
export function tracePreparedFrame(scene: TraceScene, job: Omit<PreparedFrames, "mesh" | "frames">, spec: RenderFrameSpec, frame: number, rows: TraceRows = {}): Float32Array {
  return traceFrame(scene, spec.camera, spec.lighting, { width: job.width, height: job.height, samples: job.samples, bounces: job.bounces, seed: frame + 1 }, rows);
}
