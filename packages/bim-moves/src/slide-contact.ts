import type { Convex, P3 } from "@permitzip/bim-lint";
import type { Rise } from "./rigid-move";

const { abs, min, max, hypot } = Math;
const INF = Number.POSITIVE_INFINITY;

/** The gap (mm) that rounding alone can open between two faces in one plane. Turning a part
 * moves each corner by a few units in the last place, so solids that touch can come out this
 * far apart. It grows with the site coordinates and stays under a nanometre at 100 km. */
export function slideRoundoff(solids: Iterable<Convex>, stroke: number): number {
  let size = abs(stroke);
  for (const s of solids) for (const p of s.points) size = max(size, abs(p.x), abs(p.y), abs(p.z));
  return 16 * Number.EPSILON * size;
}

/** Closed distance interval (mm from the start) in which translating a solid touches
 * another convex solid. Fixed orientation only: the projection on each separating
 * axis moves linearly. Intersect those intervals, including contact at either end.
 * A gap no wider than `slideRoundoff` counts as touching. All projections must touch
 * at the same travel distance, even when one drifts by less than that allowance.
 * `offMm` widens that allowance: then only a null answer proves anything.
 * The caller supplies valid convex solids and a unit translation direction. */
export function slideContactInterval(a: Convex, b: Convex, d: P3, stroke: number, offMm = 0): [number, number] | null {
  return slideContactBounds(a, b, d, stroke, offMm)?.span ?? null;
}

/** After an inexact turn, require overlap on every axis even when both bodies drift apart by the
 * rounding bound. The widened interval still limits how far we can prove clear. Compute both
 * intervals together so they use the same axes and a common travel distance. */
export function slideContactBounds(a: Convex, b: Convex, d: P3, stroke: number, offMm: number, heightOffMm?: number):
  { span: [number, number] | null; possible: [number, number] } | null {
  let lo = 0, hi = stroke;
  // The same interval with the rounding allowance. Only its absence proves the solids stay apart.
  let from = 0, to = stroke;
  const ap = a.points, bp = b.points;
  // Shift the common origin before projection (models can have large site coordinates).
  const origin = ap[0];
  if (!origin || !bp[0]) throw new RangeError("Slide contact requires two nonempty convex solids");
  const ox = origin.x, oy = origin.y, oz = origin.z;
  const rounding = slideRoundoff([a, b], stroke);
  const dx = d.x, dy = d.y, dz = d.z;
  const on = (nx: number, ny: number, nz: number): boolean => {
    const l = hypot(nx, ny, nz);
    if (l === 0) return true;
    const ax = nx / l, ay = ny / l, az = nz / l;
    // min and max as before (not <): NaN and −0 fold exactly as they always have.
    let amin = INF, amax = -INF;
    for (const p of ap) {
      const val = (p.x - ox) * ax + (p.y - oy) * ay + (p.z - oz) * az;
      amin = min(amin, val); amax = max(amax, val);
    }
    let bmin = INF, bmax = -INF;
    for (const p of bp) {
      const val = (p.x - ox) * ax + (p.y - oy) * ay + (p.z - oz) * az;
      bmin = min(bmin, val); bmax = max(bmax, val);
    }
    const v = dx * ax + dy * ay + dz * az;
    // An upright turn can shift a part sideways without changing its height. Do not hide a
    // genuine overlap with a high support behind the much larger horizontal error.
    const slack = rounding + (heightOffMm === undefined ? offMm : min(offMm, hypot(ax, ay) * offMm + abs(az) * heightOffMm));
    if (v === 0) {
      if (heightOffMm !== undefined && (amax - slack < bmin || bmax - slack < amin)) hi = -INF;
      return amax + slack >= bmin && bmax + slack >= amin;
    }
    // Measure along the direction of motion. Widen before division so even a tiny
    // nonzero speed can bound the contact interval without subtracting infinities.
    const speed = abs(v);
    const enter = v > 0 ? bmin - amax : amin - bmax;
    const leave = v > 0 ? bmax - amin : amax - bmin;
    const early = (enter - slack) / speed, late = (leave + slack) / speed;
    if (heightOffMm !== undefined) {
      lo = max(lo, (enter + slack) / speed);
      hi = min(hi, (leave - slack) / speed);
    } else {
      const widen = speed * stroke <= slack || slack / speed > 1e-6;
      lo = max(lo, widen ? early : enter / speed);
      hi = min(hi, widen ? late : leave / speed);
    }
    from = max(from, early);
    to = min(to, late);
    return from <= to;
  };
  for (const n of a.normals) if (!on(n.x, n.y, n.z)) return null;
  for (const n of b.normals) if (!on(n.x, n.y, n.z)) return null;
  for (const u of a.edges) {
    for (const v of b.edges) {
      if (!on(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x)) return null;
    }
  }
  return { span: lo <= hi ? [lo, hi] : heightOffMm === undefined ? [from, to] : null, possible: [from, to] };
}

/** The sum with one rounding, at the end (Shewchuk's growing expansion). Nothing small is lost beside something large that cancels. */
function exactSum(values: readonly number[]): number {
  let parts: number[] = [];
  for (let x of values) {
    const next: number[] = [];
    for (const y of parts) {
      const sum = x + y, of = sum - x, lost = (x - (sum - of)) + (y - of);
      if (lost) next.push(lost);
      x = sum;
    }
    parts = [...next, x];
  }
  return parts.reduce((sum, part) => sum + part, 0);
}

/** A part left tipped takes its height from where it stands in plan. With more doubt than this (mm) from that, no touch is shown. */
const PLAN_DOUBT_MM = 1e-9;
/** Heights (mm) before any move: the lowest or highest point that meets, the size that bounds their rounding, any more
 * doubt from how they were given, and any from plan. */
export interface Level { readonly atMm: number; readonly sizeMm: number; readonly offMm: number; readonly planOffMm: number; readonly rises: readonly Rise[] }
/** Whether what is at `low` has come all the way down to `top`. The gap is added up from the heights the model has and from
 * each length moved, so nothing small is lost in a tall lift. It may be no wider than those numbers can round to, however far
 * out in plan, or high up in between, the two were. The same length up and down again adds no doubt. */
export function gapShut(low: Level, top: Level): boolean {
  const left: Rise[] = [];
  for (const rise of [...low.rises, ...top.rises.map(r => ({ ...r, mm: -r.mm }))]) {
    const undone = left.findIndex(r => r.mm === -rise.mm && r.offMm === rise.offMm);
    if (undone < 0) left.push(rise); else left.splice(undone, 1);
  }
  const planOff = left.reduce((sum, r) => sum + r.planOffMm, low.planOffMm + top.planOffMm);
  if (planOff > PLAN_DOUBT_MM) return false;
  const allowed = 16 * Number.EPSILON * max(low.sizeMm, top.sizeMm) + left.reduce((sum, r) => sum + r.offMm, planOff + low.offMm + top.offMm);
  return exactSum([low.atMm, -top.atMm, ...left.map(r => r.mm)]) <= allowed;
}

/** Whether `a`, slid `stroke` along `d`, is shown to have come down on `b`. Call it only for a slide that touches nothing until
 * its last moment, and only once `gapShut` says the heights leave no gap. In plan, the lowest of `a` and the top of `b` must
 * overlap by more than rounding, and `offMm`, can hide. Edge to edge shows nothing. */
export function landsOn(a: Convex, b: Convex, d: P3, stroke: number, offMm: number): boolean {
  let size = abs(stroke);
  for (const { points } of [a, b]) for (const p of points) {
    const o = points[0] ?? p;
    size = max(size, abs(p.z), abs(p.x - o.x), abs(p.y - o.y));
  }
  const level = 16 * Number.EPSILON * size;
  const end = a.points.map(p => ({ x: p.x + stroke*d.x, y: p.y + stroke*d.y, z: p.z + stroke*d.z }));
  const low = min(...end.map(p => p.z)), top = max(...b.points.map(p => p.z));
  const foot = end.filter(p => p.z <= low + level), seat = b.points.filter(p => p.z >= top - level);
  const slack = slideRoundoff([{ ...a, points: end }, b], 0) + offMm;
  let lines = 0;
  for (const ring of [foot, seat]) for (const [i, p] of ring.entries()) for (const q of ring.slice(i + 1)) {
    const nx = p.y - q.y, ny = q.x - p.x, l = hypot(nx, ny);
    if (l <= slack) continue;
    lines += 1;
    const along = (r: P3) => ((r.x - p.x) * nx + (r.y - p.y) * ny) / l;
    const f = foot.map(along), s = seat.map(along);
    if (!(min(max(...f) - min(...s), max(...s) - min(...f)) > slack)) return false;
  }
  return lines > 0;
}
