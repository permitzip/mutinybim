// SPDX-License-Identifier: Apache-2.0
import type { ExpectedJob } from "./frame-checks";
import type { Vec3 } from "./frame-joints";
import { jobParts } from "./frame-parts";
import { contourOf } from "./section-contour";
import type { MemberSectionMm } from "./section-profile";

/**
 * The steel of every piece as it has to be, from the model and the stated designs alone: one section, pushed along the
 * piece. What a finished file holds is measured against it.
 */
export type Flat = readonly [number, number];
export interface Steel {
  readonly id: string; readonly start: Vec3; readonly x: Vec3; readonly u: Vec3; readonly v: Vec3; readonly length: number;
  /** Its contour as rolled, and with every curve drawn as the sharp corner it rounds. A round tube has no corner. */
  readonly rings: readonly (readonly Flat[])[]; readonly corners: readonly Flat[]; readonly radius: number | null;
  readonly section: MemberSectionMm | null;
}
const along = (p: Vec3, way: Vec3, by: number): Vec3 => [p[0] + way[0] * by, p[1] + way[1] * by, p[2] + way[2] * by], dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], flat = (ring: readonly { readonly x: number; readonly y: number }[]): readonly Flat[] => ring.map((p) => [p.x, p.y]);

function rolled(s: MemberSectionMm): Pick<Steel, "rings" | "corners" | "radius" | "section"> {
  const real = contourOf(s.sizes), sharp = contourOf({ ...s.sizes, root: 0, toe: 0, outside: 0, inside: 0 }), round = s.sizes.kind === "CHS";
  return { rings: [flat(real.outline), ...(real.hole ? [flat(real.hole)] : [])], corners: round ? [] : [...flat(sharp.outline), ...flat(sharp.hole ?? [])], radius: round ? s.sizes.depth / 2 : null, section: s };
}
export function jobSteel(e: ExpectedJob): ReadonlyMap<string, Steel> {
  const members = e.members.map(({ member: m, piece, startCut }): Steel => ({ id: m.id, start: along(m.origin, m.axes.x, startCut), ...m.axes, length: piece.lengthMm, ...rolled(m.section) }));
  const parts = jobParts(e).map((p): Steel => {
    const w = p.piece.heightMm / 2, t = p.piece.thicknessMm / 2, box: readonly Flat[] = [[-w, -t], [w, -t], [w, t], [-w, t]];
    return { id: p.id, start: along(p.at, p.axes.x, -p.piece.lengthMm / 2), ...p.axes, length: p.piece.lengthMm, ...(p.section ? rolled(p.section) : { rings: [box], corners: box, radius: null, section: null }) };
  });
  return new Map([...members, ...parts].map((s) => [s.id, s]));
}
/** A point of the model in a piece's own numbers: along it, across it and up through it. */
export const inPiece = (s: Steel, p: Vec3): Vec3 => { const d: Vec3 = [p[0] - s.start[0], p[1] - s.start[1], p[2] - s.start[2]]; return [dot(d, s.x), dot(d, s.u), dot(d, s.v)]; };
export const wayInPiece = (s: Steel, d: Vec3): Vec3 => [dot(d, s.x), dot(d, s.u), dot(d, s.v)];
export const cornersIn = (s: Steel): readonly Vec3[] => s.corners.flatMap(([a, b]): Vec3[] => { const p = along(along(s.start, s.u, a), s.v, b); return [p, along(p, s.x, s.length)]; });

/** Where a line square to the piece goes through its steel, as distances along the line from `p`, one pair for each wall. */
export function walls(s: Steel, p: Vec3, way: Vec3): readonly (readonly [number, number])[] {
  const [, a, b] = inPiece(s, p), [, da, db] = wayInPiece(s, way), cuts: number[] = [];
  for (const ring of s.rings) for (const [i, q] of ring.entries()) {
    const r = ring[(i + 1) % ring.length] ?? q, side = ([x, y]: Flat) => (x - a) * db - (y - b) * da, m = side(q), n = side(r);
    if (m < 0 !== n < 0) { const k = m / (m - n); cuts.push((q[0] + (r[0] - q[0]) * k - a) * da + (q[1] + (r[1] - q[1]) * k - b) * db); }
  }
  cuts.sort((x, y) => x - y);
  return cuts.flatMap((from, i) => { const to = cuts[i + 1]; return i % 2 || to === undefined ? [] : [[from, to] as const]; });
}
/** How far a point is from the surface of a piece, inside it or outside. */
export function fromSurface(s: Steel, p: Vec3): number {
  const [t, a, b] = inPiece(s, p);
  let near = Infinity, inside = false;
  for (const ring of s.rings) for (const [i, q] of ring.entries()) {
    const r = ring[(i + 1) % ring.length] ?? q, x = r[0] - q[0], y = r[1] - q[1], k = Math.max(0, Math.min(1, ((a - q[0]) * x + (b - q[1]) * y) / (x * x + y * y || 1)));
    near = Math.min(near, Math.hypot(a - q[0] - x * k, b - q[1] - y * k));
    if (q[1] > b !== r[1] > b && a < q[0] + ((b - q[1]) * x) / y) inside = !inside;
  }
  const past = Math.max(-t, t - s.length);
  return inside || near < 1e-6 ? (past >= 0 ? past : Math.min(near, -past)) : past > 0 ? Math.hypot(near, past) : near;
}
