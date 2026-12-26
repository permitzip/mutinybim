import type { Vec2 } from "../types";

/**
 * Caps of upright prisms with openings: a floor slab with a stair hole, a
 * ceiling round an atrium. The holes are bridged into the outline, then the
 * one ring is ear-clipped, so every triangle corner is a corner of the
 * outline or of a hole. The mesh export, printed 3D views, mesh files
 * and the 3D view's cut walls all fill their faces here, so they agree. In mm.
 */

/** Signed area, positive counter-clockwise. */
export function signedArea2(points: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i] as Vec2;
    const b = points[(i + 1) % points.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

const cross2 = (o: Vec2, a: Vec2, b: Vec2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Drop repeated points and a closing point equal to the first. */
export function cleanRing2(points: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-6) out.push(p);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && first && last && Math.hypot(first.x - last.x, first.y - last.y) <= 1e-6) out.pop();
  return out;
}

/** Corners this close (mm) are one place: a floor turned off the grid leaves corners that should line up a rounding error apart. */
const NEAR_MM = 1e-6;

function inTriangle2(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  return cross2(a, b, p) >= -1e-9 && cross2(b, c, p) >= -1e-9 && cross2(c, a, p) >= -1e-9;
}

/** `inTriangle2`, or within `NEAR_MM` of it. */
function nearTriangle2(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const inside = (u: Vec2, v: Vec2) => cross2(u, v, p) >= -NEAR_MM * Math.hypot(v.x - u.x, v.y - u.y);
  return inside(a, b) && inside(b, c) && inside(c, a);
}

const near2 = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= NEAR_MM && Math.abs(a.y - b.y) <= NEAR_MM;

/** Whether an edge stops the straight cut from `p` to `q`: crosses it, or has a corner on it. */
function blocksCut(p: Vec2, q: Vec2, a: Vec2, b: Vec2): boolean {
  // Most edges are nowhere near the cut, and a face with many holes asks about a great many.
  if (Math.max(a.x, b.x) < Math.min(p.x, q.x) - NEAR_MM || Math.min(a.x, b.x) > Math.max(p.x, q.x) + NEAR_MM) return false;
  if (Math.max(a.y, b.y) < Math.min(p.y, q.y) - NEAR_MM || Math.min(a.y, b.y) > Math.max(p.y, q.y) + NEAR_MM) return false;
  const pa = cross2(p, q, a), pb = cross2(p, q, b);
  // Twice the area to a corner is its distance from the cut times the cut's length.
  const slack = NEAR_MM * Math.hypot(q.x - p.x, q.y - p.y);
  const on = (c: Vec2, side: number) => Math.abs(side) <= slack && !near2(c, p) && !near2(c, q) && (c.x - p.x) * (c.x - q.x) + (c.y - p.y) * (c.y - q.y) < 0;
  if (on(a, pa) || on(b, pb)) return true;
  return pa * pb < 0 && cross2(a, b, p) * cross2(a, b, q) < 0;
}

/**
 * An outline and its holes, wound either way, as one counter-clockwise ring, cut open from each hole to the nearest
 * corner it can see. Holes are taken from the left, so what lies left of each is already in the ring and one corner of
 * it is always in sight. A corner where two cuts meet is in the ring twice, and only the copy facing the hole will do.
 * A hole that no corner can see (it lies outside, or over another) is left out.
 */
export function mergeHolesIntoRing(outerRaw: readonly Vec2[], holesRaw: readonly (readonly Vec2[])[]): Vec2[] {
  let ring = cleanRing2(outerRaw);
  if (ring.length < 3) return [];
  if (signedArea2(ring) < 0) ring.reverse();
  const left = holesRaw
    .map(cleanRing2)
    .filter((hole) => hole.length >= 3)
    .map((hole) => {
      if (signedArea2(hole) > 0) hole.reverse();
      const first = hole.reduce((best, p, i) => (p.x < (hole[best] as Vec2).x ? i : best), 0);
      return [...hole.slice(first), ...hole.slice(0, first)];
    })
    .sort((a, b) => (a[0] as Vec2).x - (b[0] as Vec2).x);
  for (const [n, hole] of left.entries()) {
    const from = hole[0] as Vec2;
    const stops = (to: Vec2, r: readonly Vec2[]) => r.some((a, i) => blocksCut(from, to, a, r[(i + 1) % r.length] as Vec2));
    const facing = (i: number): boolean => {
      const before = ring[(i + ring.length - 1) % ring.length] as Vec2, at = ring[i] as Vec2, after = ring[(i + 1) % ring.length] as Vec2;
      const leaving = cross2(at, after, from) >= 0, arriving = cross2(before, at, from) >= 0;
      return cross2(before, at, after) > 0 ? leaving && arriving : leaving || arriving;
    };
    // Nearest first. The first one tried is nearly always in sight, so the rest are never put in order.
    const tried = new Set<number>();
    const nearest = (): number | undefined => {
      let best: number | undefined;
      let least = Infinity;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i] as Vec2;
        if (p.x > from.x || from.x - p.x >= least || tried.has(i)) continue;
        const far = Math.hypot(p.x - from.x, p.y - from.y);
        if (far >= least) continue;
        best = i;
        least = far;
      }
      return best;
    };
    // The cut runs left, so of the holes still to come only those that start level with this one can be in its way.
    const level = left.slice(n).filter((h) => (h[0] as Vec2).x <= from.x + NEAR_MM);
    const inSight = (p: Vec2) => !stops(p, ring) && !level.some((h) => stops(p, h));
    let at = nearest();
    while (at !== undefined && !(facing(at) && inSight(ring[at] as Vec2))) {
      tried.add(at);
      at = nearest();
    }
    if (at === undefined) continue;
    ring = [...ring.slice(0, at + 1), ...hole, from, ...ring.slice(at)];
  }
  return ring;
}

/** Above this many corners a face looks points up by x. */
const MANY_CORNERS = 64;

/**
 * Triangles of a ring (one from `mergeHolesIntoRing` included) as index triples into it, counter-clockwise; ear
 * clipping, falling back to a fan. A triangle cut a rounding error past a corner in line with it leaves a ring that
 * crosses itself, so if they don't add up to the ring they are cut again with such corners in the way.
 */
export function triangulatePolygon2(points: readonly Vec2[]): number[] {
  const exact = clipEars(points, inTriangle2);
  const ring = Math.abs(signedArea2(points));
  const off = (triangles: readonly number[]) => Math.abs(areaOf(points, triangles) - ring) > 1e-6 * ring;
  if (!off(exact)) return exact;
  const near = clipEars(points, nearTriangle2);
  return off(near) ? exact : near;
}

/** The area triangles cover, counting twice what two of them do. */
function areaOf(points: readonly Vec2[], triangles: readonly number[]): number {
  let twice = 0;
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    twice += Math.abs(cross2(points[triangles[t] as number] as Vec2, points[triangles[t + 1] as number] as Vec2, points[triangles[t + 2] as number] as Vec2));
  }
  return twice / 2;
}

/**
 * One pass of ear clipping. `inEar` says whether a point is in a triangle's way. It always cuts the first corner it
 * can. A corner it can't cut stays that way until a neighbour or the point in its way goes, so it isn't looked at
 * again before then: a wall with dozens of round holes has thousands of corners, and looking at them all for every
 * triangle took most of the time.
 */
function clipEars(points: readonly Vec2[], inEar: typeof inTriangle2): number[] {
  const n = points.length;
  if (n < 3) return [];
  // Corners go by their place in the counter-clockwise ring from here on.
  const ccw = signedArea2(points) >= 0;
  const index = (i: number): number => (ccw ? i : n - 1 - i);
  const ring = ccw ? points : [...points].reverse();
  const at = (i: number): Vec2 => ring[i] as Vec2;
  const before: number[] = [];
  const after: number[] = [];
  const gone: boolean[] = [];
  /** Not yet looked at since something round it changed. */
  const open: boolean[] = [];
  const order: number[] = [];
  for (let i = 0; i < n; i++) {
    before.push(i === 0 ? n - 1 : i - 1);
    after.push(i === n - 1 ? 0 : i + 1);
    gone.push(false);
    open.push(true);
    order.push(i);
  }
  /** The corners each point is in the way of. */
  const waiting = new Map<number, number[]>();
  // Only points level with a triangle can be in it. With many, look them up by x; a few are quicker to go through.
  const sorted = n > MANY_CORNERS;
  if (sorted) order.sort((a, b) => at(a).x - at(b).x);
  const near = (p: Vec2, q: Vec2): boolean => Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9;
  /** A point in the way of cutting triangle `abc`, or -1. */
  const inTheWay = (a: Vec2, b: Vec2, c: Vec2): number => {
    const maxX = Math.max(a.x, b.x, c.x) + 1e-3, minX = Math.min(a.x, b.x, c.x) - 1e-3;
    const minY = Math.min(a.y, b.y, c.y) - 1e-3, maxY = Math.max(a.y, b.y, c.y) + 1e-3;
    let k = 0;
    for (let hi = sorted ? n : 0; k < hi; ) {
      const mid = (k + hi) >> 1;
      if (at(order[mid] as number).x < minX) k = mid + 1;
      else hi = mid;
    }
    for (; k < n; k++) {
      const j = order[k] as number;
      const q = at(j);
      if (q.x > maxX) {
        if (sorted) break;
        continue;
      }
      if (q.x < minX || q.y < minY || q.y > maxY || gone[j] || near(q, a) || near(q, b) || near(q, c)) continue;
      if (inEar(q, a, b, c)) return j;
    }
    return -1;
  };

  const out: number[] = [];
  let count = n;
  let i = 0;
  while (count > 3 && i < n) {
    if (gone[i] || !open[i]) {
      i++;
      continue;
    }
    open[i] = false;
    const ia = before[i] as number, ic = after[i] as number;
    const a = at(ia), b = at(i), c = at(ic);
    if (cross2(a, b, c) <= 1e-9) continue;
    const blocker = inTheWay(a, b, c);
    if (blocker >= 0) {
      const held = waiting.get(blocker);
      if (held) held.push(i);
      else waiting.set(blocker, [i]);
      continue;
    }
    out.push(index(ia), index(i), index(ic));
    after[ia] = ic;
    before[ic] = ia;
    gone[i] = true;
    count--;
    // Back to the first corner this could have freed.
    open[ia] = open[ic] = true;
    let first = Math.min(i, ia, ic);
    for (const k of waiting.get(i) ?? []) {
      open[k] = true;
      if (k < first) first = k;
    }
    i = first;
  }
  const rest: number[] = [];
  for (let k = 0; k < n; k++) if (!gone[k]) rest.push(index(k));
  for (let k = 1; k + 1 < rest.length; k++) out.push(rest[0] as number, rest[k] as number, rest[k + 1] as number);
  return out;
}

/** A face with holes as triangles: index triples into `points`, counter-clockwise. */
export interface CoveredFace {
  readonly points: readonly Vec2[];
  readonly triangles: readonly number[];
}

/** Triangles over an outline less its holes; null when they don't cover it exactly. */
export function coverFace(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[]): CoveredFace | null {
  const points = mergeHolesIntoRing(outline, holes);
  const triangles = triangulatePolygon2(points);
  const area = holes.reduce((sum, h) => sum - Math.abs(signedArea2(h)), Math.abs(signedArea2(outline)));
  return triangles.length > 0 && Math.abs(areaOf(points, triangles) - area) <= 1e-6 * area ? { points, triangles } : null;
}
