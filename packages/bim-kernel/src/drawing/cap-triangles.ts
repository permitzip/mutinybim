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

function inTriangle2(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  return cross2(a, b, p) >= -1e-9 && cross2(b, c, p) >= -1e-9 && cross2(c, a, p) >= -1e-9;
}

const same2 = (a: Vec2, b: Vec2): boolean => a.x === b.x && a.y === b.y;

/** Whether an edge stops the straight cut from `p` to `q`: crosses it, or has a corner on it. */
function blocksCut(p: Vec2, q: Vec2, a: Vec2, b: Vec2): boolean {
  // Most edges are nowhere near the cut, and a face with many holes asks about a great many.
  if (Math.max(a.x, b.x) < Math.min(p.x, q.x) || Math.min(a.x, b.x) > Math.max(p.x, q.x) || Math.max(a.y, b.y) < Math.min(p.y, q.y) || Math.min(a.y, b.y) > Math.max(p.y, q.y)) return false;
  const pa = cross2(p, q, a), pb = cross2(p, q, b);
  const on = (c: Vec2, side: number) => side === 0 && !same2(c, p) && !same2(c, q) && (c.x - p.x) * (c.x - q.x) + (c.y - p.y) * (c.y - q.y) < 0;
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
    const at = ring
      .map((p, i) => ({ p, i, far: Math.hypot(p.x - from.x, p.y - from.y) }))
      .filter(({ p, i }) => p.x <= from.x && facing(i))
      .sort((a, b) => a.far - b.far)
      .find(({ p }) => !stops(p, ring) && !left.slice(n).some((r) => stops(p, r)))?.i;
    if (at === undefined) continue;
    ring = [...ring.slice(0, at + 1), ...hole, from, ...ring.slice(at)];
  }
  return ring;
}

/** Triangles of a ring (one from `mergeHolesIntoRing` included) as index triples into it, counter-clockwise; ear clipping, falling back to a fan. */
export function triangulatePolygon2(points: readonly Vec2[]): number[] {
  const n = points.length;
  if (n < 3) return [];
  const ccw = signedArea2(points) >= 0;
  const ring = Array.from({ length: n }, (_, i) => (ccw ? i : n - 1 - i));
  const at = (i: number) => points[ring[i] as number] as Vec2;
  const out: number[] = [];
  let guard = n * n;
  while (ring.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < ring.length; i++) {
      const ia = (i + ring.length - 1) % ring.length;
      const ic = (i + 1) % ring.length;
      const a = at(ia);
      const b = at(i);
      const c = at(ic);
      if (cross2(a, b, c) <= 1e-9) continue;
      let blocked = false;
      for (let j = 0; j < ring.length && !blocked; j++) {
        if (j === ia || j === i || j === ic) continue;
        const q = at(j);
        if ((Math.abs(q.x - a.x) < 1e-9 && Math.abs(q.y - a.y) < 1e-9) || (Math.abs(q.x - b.x) < 1e-9 && Math.abs(q.y - b.y) < 1e-9) || (Math.abs(q.x - c.x) < 1e-9 && Math.abs(q.y - c.y) < 1e-9)) continue;
        blocked = inTriangle2(q, a, b, c);
      }
      if (blocked) continue;
      out.push(ring[ia] as number, ring[i] as number, ring[ic] as number);
      ring.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (ring.length === 3) {
    out.push(ring[0] as number, ring[1] as number, ring[2] as number);
    return out;
  }
  for (let i = 1; i + 1 < ring.length; i++) out.push(ring[0] as number, ring[i] as number, ring[i + 1] as number);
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
  let covered = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    covered += Math.abs(signedArea2([points[triangles[t] as number] as Vec2, points[triangles[t + 1] as number] as Vec2, points[triangles[t + 2] as number] as Vec2]));
  }
  const area = holes.reduce((sum, h) => sum - Math.abs(signedArea2(h)), Math.abs(signedArea2(outline)));
  return triangles.length > 0 && Math.abs(covered - area) <= 1e-6 * area ? { points, triangles } : null;
}
