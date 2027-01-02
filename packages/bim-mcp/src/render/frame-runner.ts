// SPDX-License-Identifier: Apache-2.0
import { storedZip } from "@permitzip/bim-kernel/stored-zip";
import type { PreparedFrames } from "./frames";

/** A prepared render with the file to make of its frames: one PNG, or a ZIP of `frame-0001.png`… plus `extras`. */
export interface RenderFramesJob extends PreparedFrames {
  readonly output: "png" | "zip";
  readonly pngText: Readonly<Record<string, string>>;
  readonly extras?: readonly { readonly name: string; readonly text: string }[];
}

/** The file a runner made, and how the work went. */
export interface RenderedFrames {
  readonly bytes: Uint8Array;
  /** Mean Rec. 709 luma over every frame, 0 to 255. */
  readonly meanLuma: number;
  /** Until tracing began or, from a runner elsewhere, its first rows came in, ms. */
  readonly buildMs: number;
  /** From then until the file was made, ms. */
  readonly traceMs: number;
  /** Threads that traced, or parts a runner elsewhere was asked for side by side. */
  readonly threads: number;
  /** Processor time every thread spent tracing, summed, ms; absent where it can't be told. */
  readonly traceCpuMs?: number;
}

export interface FrameRunLimit {
  /** The wall-clock limit a refusal names, ms. */
  readonly timeoutMs: number;
  /** When the run must be over (epoch ms), if sooner. */
  readonly deadlineAt?: number;
  /** This machine's threads the caller allows, for a runner that may use them. */
  readonly threads?: number;
  /** How far the trace is, 0 to 1. */
  readonly onProgress?: (fraction: number) => void;
  /** Stops the run: nothing is returned, in the abort reason's words if it is a `RenderJobError`. */
  readonly signal?: AbortSignal;
}

/**
 * Where a prepared render is traced. `renderPresentation` prepares the scene
 * and describes the file the same way whichever runner it is given; the
 * default (`thread-frames.ts`) is threads on this machine. A runner refuses,
 * fails or stops with a `RenderJobError`. An error that `onProgress` throws is
 * the caller's own, and ends the run as it is.
 */
export interface FrameRunner {
  /** Ask for the mesh on shared memory, for threads that trace one copy of it. */
  readonly sharedMemory: boolean;
  run(job: RenderFramesJob, limit: FrameRunLimit): Promise<RenderedFrames>;
}

/** Mean Rec. 709 luma of 8-bit sRGB pixels, 0–255. */
export function meanLuma(rgb: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < rgb.length; i += 3) sum += 0.2126 * (rgb[i] ?? NaN) + 0.7152 * (rgb[i + 1] ?? NaN) + 0.0722 * (rgb[i + 2] ?? NaN);
  return rgb.length > 0 ? sum / (rgb.length / 3) : 0;
}

/** The job's file from its frames' PNGs, in order. */
export function framesFile(job: Pick<RenderFramesJob, "output" | "extras">, pngs: readonly Uint8Array[]): Uint8Array {
  if (job.output === "png") {
    const [png] = pngs;
    if (!png) throw new Error("A still has no frame to draw.");
    return png;
  }
  const pad = Math.max(4, String(pngs.length).length);
  return storedZip([
    ...pngs.map((data, i) => ({ name: `frame-${String(i + 1).padStart(pad, "0")}.png`, data })),
    ...(job.extras ?? []).map((e) => ({ name: e.name, data: new TextEncoder().encode(e.text) })),
  ]);
}
