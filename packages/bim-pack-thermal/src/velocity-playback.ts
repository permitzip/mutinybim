// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  analysisInputDigest, asElementId, canonicalJson, fineLengthText, isLiveElement, paperTextWidth, unitSystemOf, viewModelLevel,
  type ModelState, type Vec2, type ViewElement, type ViewGraphicsRow,
} from "@permitzip/bim-kernel";

const id = z.string().trim().min(1).max(160);
const label = z.string().trim().min(1).max(32).regex(/^[^\r\n]+$/);
const coord = z.number().min(-1e9).max(1e9);
const size = z.int().positive().max(24);
const step = z.number().positive().max(1e6);
const component = z.number().min(-1e4).max(1e4);
const vector = z.tuple([component, component, component]).nullable();
const grid = z.strictObject({
  x0Mm: coord, y0Mm: coord, dxMm: step, dyMm: step, nx: size, ny: size,
  zMm: z.array(coord).min(1).max(8).refine(zs => zs.every((z, i) => !i || z > (zs[i - 1] ?? z)), "Use increasing absolute elevations."),
});
// Cell boundaries in project millimetres, independent of the sparser arrow grid.
// Keep the mask fixed so time interpolation never crosses a solid boundary.
const axis = z.array(coord).min(2).max(129).refine(xs =>
  xs.every((x,i) => !i || x - (xs[i-1] ?? x) >= 0.01), "Give increasing cell boundaries in mm.");
const temperatures = z.strictObject({
  runId: label, edgesMm: z.tuple([axis,axis,axis]),
  frames: z.array(z.strictObject({
    seconds: z.number().nonnegative().max(1e6),
    temperaturesK: z.array(z.number().min(260).max(340).nullable()).min(1).max(16384),
  })).min(2).max(60),
}).refine(({edgesMm,frames}) => {
  const cells = edgesMm.reduce((n,a) => n*(a.length-1),1);
  const first = frames[0]?.temperaturesK;
  return cells*frames.length <= 32768 && first?.some(t => t !== null) &&
    frames.every(f => f.temperaturesK.length === cells &&
      f.temperaturesK.every((t,i) => (t === null) === (first[i] === null)));
}, "Use one temperature or null per cell, a fixed air mask and at most 32768 samples.");
export type AirflowTemperatures = z.input<typeof temperatures>;
export const airflowTemperatureKeys = Object.freeze(Object.keys(temperatures.shape));

const data = z.strictObject({
  spaceId: id, solver: label, runId: label, ranAt: z.iso.datetime(), unit: z.literal("m/s"), grid,
  printLayer: z.int().nonnegative(), printFrame: z.int().nonnegative(),
  frames: z.array(z.strictObject({
    seconds: z.number().nonnegative().max(1e6), vectors: z.array(vector).min(1).max(512),
  })).min(2).max(60),
});
type Data = z.infer<typeof data>;
function valid(s: Data) {
  const count = s.grid.nx * s.grid.ny * s.grid.zMm.length;
  return count * s.frames.length <= 4096 && s.printLayer < s.grid.zMm.length && s.printFrame < s.frames.length &&
    s.frames.every((f, i) => f.vectors.length === count && f.vectors.some(v => v !== null) &&
      (!i || f.seconds > (s.frames[i - 1]?.seconds ?? f.seconds)));
}
const invalid = "Give increasing times, one XYZ vector or null per cell (X fastest, then Y, then Z), at most 4096 samples and valid zero-based print indices.";
const input = data.extend({ watchedIds: z.array(id).max(254).optional(), replacesRunId: label.optional() }).refine(valid, invalid);
const stored = data.extend({
  temperatureCloud: temperatures.optional(),
  watchedIds: z.array(id).max(256), inputDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
}).refine(valid, invalid).refine(s => {
  const c = s.temperatureCloud;
  if (!c) return true;
  if (c.runId !== s.runId || c.frames.length !== s.frames.length ||
      !c.frames.every((f,i) => f.seconds === s.frames[i]?.seconds)) return false;
  const { nx, ny, dxMm, dyMm, x0Mm, y0Mm, zMm } = s.grid;
  const [x,y,z] = c.edgesMm;
  const inside = (a: number[], v: number) => v >= (a[0] ?? Infinity) && v <= (a.at(-1) ?? -Infinity);
  return s.frames.every(f => f.vectors.every((v,i) => !v || (inside(x,x0Mm + (i%nx)*dxMm) &&
    inside(y,y0Mm + (Math.floor(i/nx)%ny)*dyMm) && inside(z,zMm[Math.floor(i/(nx*ny))] ?? NaN))));
}, "Match the saved airflow run, times and spatial extent.");
export const velocityPlaybackKeys = Object.freeze(Object.keys(input.shape));
export type VelocityPlaybackInput = z.input<typeof input>;
export type VelocityPlayback = z.infer<typeof stored>;

declare module "@permitzip/bim-kernel" {
  interface ViewGraphicsHints {
    readonly velocityPlayback?: VelocityPlayback;
  }
}

function floor(model: ModelState, view: ViewElement, s: Data & { temperatureCloud?: AirflowTemperatures }) {
  const space = model.elements[s.spaceId];
  const level = viewModelLevel(model, view.props?.level, view.props?.levelElevationMm);
  if (!level || space?.kind !== "space" || !isLiveElement(space) || level.id !== space.levelId) return null;
  const within = (z: number) => z >= level.elevationMm && z <= level.elevationMm + (space.ceilingHeightMm ?? Infinity);
  return s.grid.zMm.every(within) && (!s.temperatureCloud || s.temperatureCloud.edgesMm[2].every(within)) ? level : null;
}

export function velocityPlaybackCommand(model: ModelState, viewId: string, spec: VelocityPlaybackInput, cloud?: AirflowTemperatures) {
  const result = input.safeParse(spec);
  if (!result.success) throw Error(result.error.issues[0]?.message ?? invalid);
  const { replacesRunId, watchedIds: watch, ...s } = result.data;
  const view = model.elements[viewId];
  if (view?.kind !== "view" || !isLiveElement(view) || view.viewType !== "floor_plan" || view.props?.velocitySlice) {
    throw Error("Choose a dedicated floor plan without a speed or tracer slice.");
  }
  const level = floor(model, view, s);
  if (!level) throw Error("Check the plan level, space and absolute Z elevations against its floor and known ceiling.");
  const old = view.props?.velocityPlayback;
  if (old?.runId !== replacesRunId || (old && (old.runId === s.runId || Date.parse(old.ranAt) >= Date.parse(s.ranAt) ||
      old.spaceId !== s.spaceId || canonicalJson(old.grid) !== canonicalJson(s.grid)))) {
    throw Error("Refresh with the displayed replacesRunId, a new runId, a later time and the same space and grid.");
  }
  const watchedIds = [...new Set([s.spaceId, level.id, ...(watch ?? old?.watchedIds ?? [])])].sort();
  if (watchedIds.some(k => k === viewId || !isLiveElement(model.elements[k]))) throw Error("Watch existing inputs only, excluding the playback plan.");
  const velocityPlayback = { ...s, watchedIds, inputDigest: analysisInputDigest(model, { watchedIds }) };
  if (cloud) return pairTemperatures(model,view,velocityPlayback,cloud);
  return { type: "set_view_properties" as const, viewId: asElementId(viewId), props: { velocityPlayback } };
}

/** Decode once per immutable view hint. Recheck model freshness before showing any samples. */
const cache = new WeakMap<object, VelocityPlayback>();
export function readVelocityPlayback(model: ModelState, view: ViewElement) {
  const raw = view.props?.velocityPlayback;
  if (!raw || typeof raw !== "object" || view.props?.velocitySlice) return "Use a dedicated plan for velocity playback.";
  const s = cache.get(raw) ?? stored.safeParse(raw).data;
  if (!s) return "Invalid velocity playback. Import a new run.";
  cache.set(raw, s);
  if (!floor(model, view, s) || analysisInputDigest(model, s) !== s.inputDigest) return "Velocity playback is out of date. Import a new run.";
  return s;
}

/** Attach once. A later velocity import creates a fresh run without this volume. */
export function airflowTemperatureCommand(model: ModelState, viewId: string, spec: AirflowTemperatures) {
  const view = model.elements[viewId];
  if (view?.kind !== "view" || !isLiveElement(view) || view.viewType !== "floor_plan") {
    throw Error("Choose a live airflow plan.");
  }
  const s = readVelocityPlayback(model,view);
  if (typeof s === "string") throw Error(s);
  if (s.temperatureCloud) throw Error("Import a new airflow run before replacing its temperature cloud.");
  return pairTemperatures(model,view,s,spec);
}

function pairTemperatures(model: ModelState, view: ViewElement, s: VelocityPlayback, spec: AirflowTemperatures) {
  const result = stored.safeParse({...s, temperatureCloud:spec});
  if (!result.success || !result.data.temperatureCloud) {
    throw Error(result.error?.issues[0]?.message ?? "Give the temperature cloud for this run.");
  }
  if (!floor(model,view,result.data)) throw Error("Keep temperature cells between the floor and ceiling.");
  return { type:"set_view_properties" as const, viewId:view.id, props:{velocityPlayback:result.data} };
}

/** Project a validated, current playback into the existing volume renderer's SI coordinates. */
export function airflowTemperatureSeries(s: VelocityPlayback) {
  const c = s.temperatureCloud;
  if (!c) return undefined;
  const originM = c.edgesMm.map(a => (a[0] ?? 0)/1000);
  const widths = c.edgesMm.map(a => a.slice(1).map((v,i) => (v-(a[i] ?? v))/1000));
  const activeCells = c.frames[0]?.temperaturesK.flatMap((t,i) => t === null ? [] : [i]) ?? [];
  let lowK = Infinity, highK = -Infinity;
  const frames = c.frames.map(f => {
    const temperaturesK = f.temperaturesK.filter(t => t !== null);
    for (const t of temperaturesK) {
      lowK = Math.min(lowK,t);
      highK = Math.max(highK,t);
    }
    return {endS:f.seconds,temperaturesK};
  });
  const probeK = (frame: number, xMm: number, yMm: number, zMm: number) => {
    const cell = (edges: number[], mm: number) => {
      const j = edges.findIndex(v => v > mm);
      return j === -1 && mm === edges.at(-1) ? edges.length-2 : j-1;
    };
    const [x,y,z] = c.edgesMm;
    const i = cell(x,xMm), j = cell(y,yMm), k = cell(z,zMm);
    if (i < 0 || j < 0 || k < 0) return null;
    return c.frames[frame]?.temperaturesK[i+(x.length-1)*(j+(y.length-1)*k)] ?? null;
  };
  return {originM,widths,activeCells,frames,lowK,highK,probeK};
}

/** Same model-space glyphs for the read-only player and printed frame. No interpolation. */
export function velocityGlyphs(s: VelocityPlayback, frame: number, layer: number) {
  const { nx, ny, x0Mm, y0Mm, dxMm, dyMm } = s.grid;
  const stride = nx * ny;
  const sizeMm = Math.min(dxMm, dyMm);
  const samples = s.frames[frame]?.vectors.slice(stride * layer, stride * (layer + 1)) ?? [];
  return samples.flatMap((v, i) => {
    if (!v) return [];
    const [vx, vy, vz] = v;
    const x = x0Mm + (i % nx) * dxMm, y = y0Mm + Math.floor(i / nx) * dyMm;
    const speed = Math.hypot(...v);
    const horizontal = Math.hypot(vx, vy);
    const a = horizontal ? vx / horizontal : 1, b = horizontal ? vy / horizontal : 0;
    const point = (along: number, normal: number): Vec2 => ({
      x: x + sizeMm * (along * a - normal * b), y: y + sizeMm * (along * b + normal * a),
    });
    const points = horizontal
      ? [point(0.41, 0), point(-0.29, 0.21), point(-0.15, 0), point(-0.29, -0.21)]
      : [point(0.13, 0), point(0, 0.13), point(-0.13, 0), point(0, -0.13)];
    return [{ points, x, y, v, speed, cell: stride*layer+i, color: vz > 0 ? "#1565ad" : vz < 0 ? "#bb4618" : "#454953",
      grey: vz > 0 ? 0.25 : vz < 0 ? 0.6 : 0.4 }];
  });
}

export const VELOCITY_PLAYBACK_GRAPHICS: ViewGraphicsRow = {
  id: "mechanical.velocity_playback", hintsKey: "velocityPlayback", label: "Sampled velocity playback", order: 43,
  hintsSchema: stored, hintsRefusal: (_, type) => type === "floor_plan" ? null : "Use a floor plan.",
  draw(ctx, raw) {
    if (!raw) return;
    const { min, max } = ctx.window;
    const note = (text: string, line = 0) => {
      if (paperTextWidth(text, 2.4) + 4 <= max.x - min.x && max.y - min.y > 6 + line * 4) {
        ctx.prims.push({ kind: "text", text, at: { x: min.x + 2, y: max.y - 2 - line * 4 }, size: 2.4, anchor: "start", mask: true });
      }
    };
    const s = readVelocityPlayback(ctx.model, ctx.view);
    if (typeof s === "string") return note(s);
    if (max.x - min.x < 175 || max.y - min.y < 50) return note("Enlarge velocity plan");
    const items = velocityGlyphs(s, s.printFrame, s.printLayer);
    if (!items.length) return note("All cells masked at the selected elevation and time.");
    let count = 0;
    for (const item of items) {
      const points = item.points.map(ctx.toPaper);
      if (points.some(p => p.x < min.x || p.x > max.x || p.y < min.y || p.y > max.y - 18)) continue;
      ctx.prims.push({ kind: "fill", points, color: item.color, grey: item.grey });
      count++;
    }
    if (!count) return note("No samples visible. Check the crop and print layer.");
    const z = fineLengthText(s.grid.zMm[s.printLayer] ?? 0, unitSystemOf(ctx.model));
    note(`Velocity at ${s.frames[s.printFrame]?.seconds} s   /   Z = ${z} absolute   /   ${count} of ${items.length} visible`, 3);
    note("Arrows show horizontal direction only. Diamond = no horizontal flow.", 2);
    note("Blue = upward, orange = downward, grey = level. Play samples in Thermal Loads.", 1);
    note(`${s.solver}   /   ${s.runId}   /   ${s.ranAt.slice(0, 10)}`);
  },
};
