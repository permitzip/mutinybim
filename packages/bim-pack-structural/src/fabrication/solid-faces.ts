// SPDX-License-Identifier: Apache-2.0
import type { SectionPoint } from "@permitzip/bim-kernel";
import type { Vec3 } from "./frame-joints";

/**
 * The faces of one piece of steel as it is made: its own section run along its length, with its copes cut out and its
 * holes drilled through. Every face is flat, seen from outside with its corners counterclockwise and its holes the other
 * way, so whoever shows the piece only has to split the faces into triangles.
 */
export interface SolidFace { readonly outer: readonly Vec3[]; readonly holes: readonly (readonly Vec3[])[] }
/** Along the piece, across it and up its depth. */
type Local = readonly [x: number, u: number, v: number];
export interface PieceShape {
  /** Counterclockwise about the middle of its box, across and up. */
  readonly outline: readonly SectionPoint[]; readonly hollow: readonly SectionPoint[] | null; readonly length: number;
  /** Cut out of its top corners. */
  readonly copes: readonly { readonly end: "start" | "end"; readonly length: number; readonly depth: number; readonly radius: number }[];
  readonly holes: readonly { readonly id: string; readonly at: Local; readonly way: "u" | "v"; readonly diameter: number }[];
}
const ROUND = 24, ARC = 6, SAME = 1e-6;
const areaOf = (r: readonly SectionPoint[]): number => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length] ?? p; return s + (p.x * q.y - q.x * p.y) / 2; }, 0);
const facing = (r: readonly SectionPoint[], left: boolean): readonly SectionPoint[] => (areaOf(r) > 0 === left ? r : [...r].reverse());
/** The part of a ring above or below a height. */
function clipped(ring: readonly SectionPoint[], at: number, keep: "below" | "above"): readonly SectionPoint[] {
  const inside = (p: SectionPoint) => (keep === "below" ? p.y <= at + SAME : p.y >= at - SAME);
  const out: SectionPoint[] = [];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length] ?? p, a = inside(p), b = inside(q);
    if (a) out.push(p);
    if (a !== b && Math.abs(q.y - p.y) > SAME) { const t = (at - p.y) / (q.y - p.y), cut = { x: p.x + (q.x - p.x) * t, y: at }; if (Math.hypot(cut.x - (a ? p.x : q.x), cut.y - (a ? p.y : q.y)) > SAME) out.push(cut); }
  });
  return out;
}
/** Where a ring has steel at a height, from left to right. */
function across(ring: readonly SectionPoint[], at: number): readonly (readonly [number, number])[] {
  const xs = ring.flatMap((p, i) => { const q = ring[(i + 1) % ring.length] ?? p; return p.y <= at !== q.y <= at ? [p.x + ((q.x - p.x) * (at - p.y)) / (q.y - p.y)] : []; }).sort((a, b) => a - b);
  return xs.flatMap((x, i) => { const to = xs[i + 1]; return i % 2 || to === undefined ? [] : [[x, to] as const]; });
}

/** The faces in the piece's own axes, and the holes that go through no two flat faces, which are not drawn. */
export function pieceFaces(p: PieceShape): { readonly faces: readonly { readonly outer: readonly Local[]; readonly holes: readonly (readonly Local[])[] }[]; readonly undrawn: readonly string[] } {
  if (p.copes.length && p.hollow) return { faces: [], undrawn: ["a cope in a hollow section"] };
  const outer = facing(p.outline, true), top = Math.max(...outer.map((q) => q.y)), L = p.length, rings = [outer, ...(p.hollow ? [facing(p.hollow, false)] : [])];
  // From an end, how far in the steel starts at a height: 0 below the cope's floor, then up its rounded corner to its back.
  const cuts = new Map(p.copes.map((c) => {
    const floor = top - c.depth, r = Math.min(c.radius, c.length, c.depth), turn = Array.from({ length: ARC + 1 }, (_, i) => { const a = (Math.PI / 2) * (i / ARC); return { in: c.length - r + r * Math.sin(a), at: floor + r - r * Math.cos(a) }; });
    return [c.end, { floor, corner: r > 0 ? turn : [{ in: c.length, at: floor }], back: c.length }] as const;
  }));
  const inward = (end: "start" | "end", v: number): number => {
    const c = cuts.get(end);
    if (!c || v <= c.floor + SAME) return 0;
    for (const [i, k] of c.corner.entries()) { const n = c.corner[i + 1]; if (n && v <= n.at + SAME && n.at > k.at) return k.in + ((n.in - k.in) * (v - k.at)) / (n.at - k.at); }
    return c.back;
  };
  const xAt = (end: "start" | "end", by: number): number => (end === "start" ? by : L - by);
  interface Side { readonly outer: readonly Local[]; readonly normal: readonly [number, number]; readonly a: SectionPoint; readonly b: SectionPoint; readonly holes: Local[][] }
  const sides: Side[] = rings.flatMap((ring) => ring.flatMap((a, i): Side[] => {
    const b = ring[(i + 1) % ring.length] ?? a, long = Math.hypot(b.x - a.x, b.y - a.y);
    if (long < SAME) return [];
    const up = b.y >= a.y, low = Math.min(a.y, b.y), high = Math.max(a.y, b.y), level = high - low < SAME;
    const on = (x: number, v: number): Local => { const t = level ? 0 : (v - a.y) / (b.y - a.y); return [x, a.x + (b.x - a.x) * t, v]; };
    /** The end of this side, from its lowest corner up. */
    const edge = (end: "start" | "end"): readonly Local[] => {
      const c = cuts.get(end), at = [on(xAt(end, inward(end, low)), low)];
      if (c && low <= c.floor + SAME && high > c.floor + SAME) { if (low < c.floor - SAME) at.push(on(xAt(end, 0), c.floor)); }
      for (const k of c && high > c.floor + SAME ? c.corner : []) if (k.at > low - SAME && k.at < high - SAME) at.push(on(xAt(end, k.in), k.at));
      if (c && high > (c.corner.at(-1)?.at ?? c.floor) + SAME) { const last = c.corner.at(-1); if (last && last.at > low && c.corner.length > 1) at.push(on(xAt(end, last.in), last.at)); }
      at.push(on(xAt(end, inward(end, high)), high));
      return at.filter((q, k) => { const w = at[k - 1]; return !w || Math.hypot(q[0] - w[0], q[1] - w[1], q[2] - w[2]) > SAME; });
    };
    const flat = (x: number, q: SectionPoint): Local => [x, q.x, q.y];
    // Looking at the outside with the way round the ring to the right, x runs down.
    const face: readonly Local[] = level ? [flat(xAt("start", inward("start", low)), a), flat(xAt("start", inward("start", low)), b), flat(xAt("end", inward("end", low)), b), flat(xAt("end", inward("end", low)), a)]
      : up ? [...edge("start"), ...[...edge("end")].reverse()] : [...[...edge("start")].reverse(), ...edge("end")];
    return [{ outer: face, normal: [(b.y - a.y) / long, (a.x - b.x) / long], a, b, holes: [] }];
  }));
  const walls: { readonly outer: readonly Local[]; readonly holes: readonly (readonly Local[])[] }[] = [], undrawn: string[] = [];
  for (const h of p.holes) {
    const r = h.diameter / 2, [x, u, v] = h.at, k = h.way === "u" ? 0 : 1, own = k ? v : u, other = k ? u : v;
    const meets = sides.filter((s) => { const q = k ? [s.a.x, s.b.x] as const : [s.a.y, s.b.y] as const; return Math.abs(Math.abs(s.normal[k] ?? 0) - 1) < SAME && Math.min(...q) <= other - r + SAME && Math.max(...q) >= other + r - SAME && x - r >= -SAME && x + r <= L + SAME; }).map((s) => ({ s, at: k ? s.a.y : s.a.x, out: (s.normal[k] ?? 0) > 0 }));
    // The two faces of the one wall the hole's middle is in.
    const pair = meets.filter((m) => m.out).flatMap((far) => { const near = meets.filter((m) => !m.out && m.at < far.at - SAME).sort((a, b) => b.at - a.at)[0]; return near ? [{ near, far, off: Math.abs((near.at + far.at) / 2 - own) }] : []; }).sort((a, b) => a.off - b.off)[0];
    if (!pair) { undrawn.push(h.id); continue; }
    const ring = (at: number): Local[] => Array.from({ length: ROUND }, (_, i): Local => { const a = (2 * Math.PI * i) / ROUND, d = r * Math.sin(a); return k ? [x + r * Math.cos(a), u + d, at] : [x + r * Math.cos(a), at, v + d]; });
    const [n, f] = [ring(pair.near.at), ring(pair.far.at)];
    // The piece's axes are right-handed, so x to u is counterclockwise seen from +v, and x to v clockwise seen from +u.
    const leftFromFar = k === 1;
    pair.far.s.holes.push(leftFromFar ? [...f].reverse() : f); pair.near.s.holes.push(leftFromFar ? n : [...n].reverse());
    n.forEach((a, i) => { const j = (i + 1) % ROUND, b = n[j] ?? a, c = f[j] ?? a, d = f[i] ?? a; walls.push({ outer: leftFromFar ? [a, d, c, b] : [a, b, c, d], holes: [] }); });
  }
  const cap = (x: number, ring: readonly SectionPoint[], forward: boolean, hollow: readonly SectionPoint[] | null) => {
    if (ring.length < 3) return;
    const seen = (r: readonly SectionPoint[]): readonly Local[] => (forward ? r : [...r].reverse()).map((q): Local => [x, q.x, q.y]);
    walls.push({ outer: seen(ring), holes: hollow ? [seen(hollow)] : [] });
  };
  for (const end of ["start", "end"] as const) {
    const c = cuts.get(end), forward = end === "end";
    cap(xAt(end, 0), c ? clipped(outer, c.floor, "below") : outer, forward, rings[1] ?? null);
    if (!c) continue;
    const steps = [{ in: 0, at: c.floor }, ...c.corner];
    for (const [i, one] of steps.entries()) {
      const two = steps[i + 1];
      if (!two || Math.hypot(two.in - one.in, two.at - one.at) < SAME) continue;
      const [from, to] = [across(outer, one.at), across(outer, two.at)];
      from.forEach(([a, b], n) => { const [c1, d1] = to[n] ?? [a, b], face: readonly Local[] = [[xAt(end, one.in), a, one.at], [xAt(end, one.in), b, one.at], [xAt(end, two.in), d1, two.at], [xAt(end, two.in), c1, two.at]]; walls.push({ outer: forward ? face : [...face].reverse(), holes: [] }); });
    }
    cap(xAt(end, c.back), clipped(outer, c.corner.at(-1)?.at ?? c.floor, "above"), forward, null);
  }
  return { faces: [...sides.map((s) => ({ outer: s.outer, holes: s.holes })), ...walls], undrawn };
}

/** A round bar, or a six-sided head or nut, from a point along a direction. */
export function barFaces(at: Vec3, way: Vec3, length: number, diameter: number, corners = 16): readonly SolidFace[] {
  const side: Vec3 = Math.abs(way[2]) < 0.9 ? [way[1], -way[0], 0] : [0, way[2], -way[1]], n = Math.hypot(...side), a: Vec3 = [side[0] / n, side[1] / n, side[2] / n], b: Vec3 = [way[1] * a[2] - way[2] * a[1], way[2] * a[0] - way[0] * a[2], way[0] * a[1] - way[1] * a[0]];
  const ring = (along: number): readonly Vec3[] => Array.from({ length: corners }, (_, i): Vec3 => { const t = (2 * Math.PI * i) / corners, c = (Math.cos(t) * diameter) / 2, s = (Math.sin(t) * diameter) / 2; return [at[0] + way[0] * along + a[0] * c + b[0] * s, at[1] + way[1] * along + a[1] * c + b[1] * s, at[2] + way[2] * along + a[2] * c + b[2] * s]; });
  const [near, far] = [ring(0), ring(length)];
  return [{ outer: [...near].reverse(), holes: [] }, { outer: far, holes: [] }, ...near.map((p, i): SolidFace => { const j = (i + 1) % corners; return { outer: [p, near[j] ?? p, far[j] ?? p, far[i] ?? p], holes: [] }; })];
}
/** One run of a fillet weld: a triangle between the two faces it joins, along its line. */
export function filletFaces(at: Vec3, along: Vec3, side: Vec3, length: number, leg: number): readonly SolidFace[] {
  const up: Vec3 = [along[1] * side[2] - along[2] * side[1], along[2] * side[0] - along[0] * side[2], along[0] * side[1] - along[1] * side[0]];
  const ring = (k: number): readonly [Vec3, Vec3, Vec3] => { const o: Vec3 = [at[0] + along[0] * k, at[1] + along[1] * k, at[2] + along[2] * k], off = (d: Vec3): Vec3 => [o[0] + d[0] * leg, o[1] + d[1] * leg, o[2] + d[2] * leg]; return [o, off(side), off(up)]; };
  const [a, b] = [ring(0), ring(length)];
  return [{ outer: [a[2], a[1], a[0]], holes: [] }, { outer: [...b], holes: [] }, ...([[0, 1], [1, 2], [2, 0]] as const).map(([i, j]): SolidFace => ({ outer: [a[i], a[j], b[j], b[i]], holes: [] }))];
}
/** What the faces hold, from their corners alone. Faces the wrong way round, or a gap between them, give another figure. */
export function facesVolume(faces: readonly SolidFace[]): number {
  let six = 0;
  for (const f of faces) for (const r of [f.outer, ...f.holes]) { const [o] = r; if (!o) continue; for (let i = 1; i + 1 < r.length; i++) { const p = r[i], q = r[i + 1]; if (p && q) six += o[0] * (p[1] * q[2] - p[2] * q[1]) - o[1] * (p[0] * q[2] - p[2] * q[0]) + o[2] * (p[0] * q[1] - p[1] * q[0]); } }
  return six / 6;
}
