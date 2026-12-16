import { loftConvex, p3, penetration, type Convex, type P3 } from "./convex";

/**
 * A member's oriented box and how far along it another solid engages it.
 *
 * Trade-neutral geometry for joints between linear members (a beam on a
 * column, a lintel on a wall, a culvert in a headwall): the rule that reads
 * it decides which engagements are joints and how long a seat must be.
 *
 * - `memberFrame` fits an oriented box to a body's convex pieces: axis 0
 *   along the member, axis 1 across it (horizontal), axis 2 the third
 *   (up for a horizontal or sloped member).
 * - `frameBox` is the box over part of those ranges (one end, a thin probe
 *   under the bottom face), as a convex piece the separating-axis test reads.
 * - `engagedInterval` is the range of stations along one axis where that box
 *   overlaps another body by more than a depth, found by bisection on the
 *   separating-axis test: a box that grows never overlaps less, so the first
 *   and last engaged stations are monotone to search.
 *
 * Millimetres, world frame (plan x/y, z above project zero).
 */

export type Axis = 0 | 1 | 2;
export type Ranges = readonly [readonly [number, number], readonly [number, number], readonly [number, number]];

export interface MemberFrame {
  readonly origin: P3;
  /** Unit axes: along, across (horizontal), and their cross product. */
  readonly axes: readonly [P3, P3, P3];
  /** The body's extent on each axis, mm from the origin. */
  readonly ranges: Ranges;
}

const dot = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * The oriented box round `pieces` with axis 0 along `along`. For a member that
 * runs (nearly) plumb, `across` gives axis 1 (a column's rotation); else axis 1
 * is the horizontal perpendicular. Null for an empty body or a zero direction.
 */
export function memberFrame(pieces: readonly Convex[], along: P3, across?: P3): MemberFrame | null {
  const l = Math.hypot(along.x, along.y, along.z);
  if (!(l > 1e-9) || pieces.length === 0) return null;
  const a0 = p3(along.x / l, along.y / l, along.z / l);
  const h = Math.hypot(a0.x, a0.y);
  let a1: P3;
  if (h > 1e-6) a1 = p3(-a0.y / h, a0.x / h, 0);
  else {
    const c = across ?? p3(1, 0, 0);
    const cl = Math.hypot(c.x, c.y);
    a1 = cl > 1e-9 ? p3(c.x / cl, c.y / cl, 0) : p3(1, 0, 0);
  }
  const a2 = p3(a0.y * a1.z - a0.z * a1.y, a0.z * a1.x - a0.x * a1.z, a0.x * a1.y - a0.y * a1.x);
  const axes = [a0, a1, a2] as const;
  const origin = pieces[0]!.points[0]!;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const piece of pieces) {
    for (const q of piece.points) {
      const d = p3(q.x - origin.x, q.y - origin.y, q.z - origin.z);
      for (let k = 0; k < 3; k++) {
        const s = dot(d, axes[k]!);
        if (s < lo[k]!) lo[k] = s;
        if (s > hi[k]!) hi[k] = s;
      }
    }
  }
  if (!Number.isFinite(lo[0]!)) return null;
  return { origin, axes, ranges: [[lo[0]!, hi[0]!], [lo[1]!, hi[1]!], [lo[2]!, hi[2]!]] };
}

/** A world point from stations on the frame's three axes. */
export function framePoint(f: MemberFrame, s0: number, s1: number, s2: number): P3 {
  const [a0, a1, a2] = f.axes;
  return p3(
    f.origin.x + a0.x * s0 + a1.x * s1 + a2.x * s2,
    f.origin.y + a0.y * s0 + a1.y * s1 + a2.y * s2,
    f.origin.z + a0.z * s0 + a1.z * s1 + a2.z * s2,
  );
}

/** Stations of a world point on the frame's three axes. */
export function frameStations(f: MemberFrame, q: P3): readonly [number, number, number] {
  const d = p3(q.x - f.origin.x, q.y - f.origin.y, q.z - f.origin.z);
  return [dot(d, f.axes[0]), dot(d, f.axes[1]), dot(d, f.axes[2])];
}

/** The frame's box over `ranges`, a convex piece. */
export function frameBox(f: MemberFrame, ranges: Ranges): Convex {
  const [[a, b], [c, d], [e, g]] = ranges;
  const ring = (s: number) => [framePoint(f, s, c, e), framePoint(f, s, d, e), framePoint(f, s, d, g), framePoint(f, s, c, g)];
  return loftConvex(ring(a), ring(b));
}

/** The deepest overlap of one piece with any of `others` (positive: overlapping). */
export function deepestOverlap(piece: Convex, others: readonly Convex[]): number {
  let best = -Infinity;
  for (const o of others) {
    const s = penetration(piece, o);
    if (s > best) best = s;
  }
  return best;
}

/** How finely the engaged stations are found, mm. */
const RESOLUTION_MM = 0.1;

/**
 * The stations along `axis` (within `ranges[axis]`) where the box over
 * `ranges` overlaps `others` by more than `depthMm`, or null where it never
 * does. Found to a tenth of a millimetre. The box over `ranges` is the region
 * tested: pass the frame's own ranges for the whole member, or narrow one
 * (a thin probe under the bottom face) to test only that part.
 */
export function engagedInterval(f: MemberFrame, axis: Axis, others: readonly Convex[], ranges: Ranges = f.ranges, depthMm = 0): readonly [number, number] | null {
  const [lo, hi] = ranges[axis];
  if (!(hi - lo > RESOLUTION_MM)) return null;
  const sub = (a: number, b: number): Ranges => ranges.map((r, k) => (k === axis ? [a, b] : r)) as unknown as Ranges;
  const engaged = (a: number, b: number) => deepestOverlap(frameBox(f, sub(a, b)), others) > depthMm;
  if (!engaged(lo, hi)) return null;
  // First station: the shortest box from `lo` that already overlaps.
  let x0 = lo, x1 = hi;
  while (x1 - x0 > RESOLUTION_MM) {
    const m = (x0 + x1) / 2;
    if (engaged(lo, m)) x1 = m;
    else x0 = m;
  }
  const first = x0;
  // Last station: the shortest box ending at `hi` that already overlaps.
  let y0 = first, y1 = hi;
  while (y1 - y0 > RESOLUTION_MM) {
    const m = (y0 + y1) / 2;
    if (engaged(m, hi)) y0 = m;
    else y1 = m;
  }
  return [first, Math.max(first, y1)];
}
