// SPDX-License-Identifier: Apache-2.0
import { areaConvexPieces, pointInPolygon, segmentSpansInOutline, type Vec2 } from "@permitzip/bim-kernel";
import { z } from "zod";

/**
 * Concealed spaces the model doesn't draw, as the engineer states them: a
 * soffit, a stair's stringers and the space under it, a chimney, a chase, and the line two dwelling
 * units are separated at. Each belongs to one item of IRC 2021 R302.11, and
 * what is stated is measured against the framing that is in the model.
 *
 * This file is what is stored and the plain geometry, in mm. The places it
 * makes are in fire-blocking-from-model.ts.
 */

const FT = 304.8;
const IN = 25.4;
const source = z.string().trim().min(3).max(160);
const ident = z.string().trim().min(1).max(200);
const name = z.string().regex(/^[\w-]{1,40}$/, "is letters, digits, - and _, 40 at most");
const point = z.tuple([z.number().finite(), z.number().finite()]);
const outline = z.array(point).min(3).max(24);
/** Above the level's floor. */
const above = z.number().min(-20 * FT).max(100 * FT);

const soffit = z.strictObject({
  kind: z.literal("soffit"), id: name, level: ident, what: z.enum(["soffit", "dropped_ceiling", "cove"]), outline,
  /** Its underside, and its top where that is lower than the framing over it. */
  underMm: above, topMm: above.optional(), source,
});
const stringers = z.strictObject({
  kind: z.literal("stringers"), stair: ident, count: z.number().int().min(2).max(8), size: z.enum(["2x8", "2x10", "2x12"]),
  /** open: nothing is fixed under the stringers, so the spaces between them are not concealed. */
  underside: z.enum(["closed", "open"]), source,
});
/** Under a stair (R302.7): protection of the enclosed side, not a fire-resistance rating. */
const underStair = z.strictObject({
  kind: z.literal("under_stair"), stair: ident,
  /** open: nothing encloses it. sealed: enclosed, with no door or access panel. accessed: enclosed, with one. */
  space: z.enum(["open", "sealed", "accessed"]),
  /** What is fixed on the enclosed side, and where. */
  board: z.strictObject({ gypsumIn: z.number().positive().max(2), covers: z.array(z.enum(["walls", "underside", "soffits"])).min(1).max(3) }).optional(),
  source,
});
const chimney = z.strictObject({
  kind: z.literal("chimney"), id: name, level: ident, build: z.enum(["masonry", "factory_built"]), outline, topMm: above.optional(),
  /** Masonry (R1003.18): in the building or in its outside wall, or wholly outside it. */
  stands: z.enum(["interior", "outside"]),
  /** A listed chimney, or a masonry one lined with a listed system (R1003.18 exception 1): the clearance is its listing's. */
  listing: z.strictObject({ text: z.string().trim().min(3).max(160), clearanceIn: z.number().min(0).max(36), source }).optional(),
  /** What closes the space round it at floors and ceilings (R1003.19). */
  closure: z.strictObject({
    material: z.string().trim().min(3).max(120), noncombustible: z.literal(true), fastened: z.literal(true),
    support: z.enum(["self_supporting", "metal_strips", "listed_part"]), source,
  }).optional(),
  source,
});
const chase = z.strictObject({
  kind: z.literal("chase"), id: name, level: ident, outline, topMm: above.optional(),
  /** A shaft the project gives a fire-resistance rating. */
  rating: z.strictObject({ text: z.string().trim().min(2).max(120), source }).optional(), source,
});
const separation = z.strictObject({ kind: z.literal("unit_separation"), from: point, to: point, source });

export const concealedSpace = z.discriminatedUnion("kind", [soffit, stringers, underStair, chimney, chase, separation]);
export type ConcealedSpace = z.infer<typeof concealedSpace>;
export type StatedSoffit = z.infer<typeof soffit>;
export type StatedStringers = z.infer<typeof stringers>;
export type StatedChimney = z.infer<typeof chimney>;
export type StatedChase = z.infer<typeof chase>;

/** Two stated spaces that would answer for the same place, or null. */
export function repeatedSpace(spaces: readonly ConcealedSpace[]): string | null {
  const seen = new Set<string>();
  for (const s of spaces) {
    const k = s.kind === "stringers" ? `stair ${s.stair}` : s.kind === "under_stair" ? `the space under stair ${s.stair}` : s.kind === "unit_separation" ? "unit_separation" : `${s.kind} ${s.id}`;
    if (seen.has(k)) return k;
    seen.add(k);
  }
  return null;
}

/** R302.7: 1/2 in. gypsum board on every surface of the enclosed side. What is short, or null when it is all there. */
export const UNDER_STAIR_GYPSUM_IN = 0.5;
export function underStairShort(board: z.infer<typeof underStair>["board"]): string | null {
  if (!board) return "no board is stated";
  const bare = (["walls", "underside", "soffits"] as const).filter((c) => !board.covers.includes(c));
  const said = [...(board.gypsumIn < UNDER_STAIR_GYPSUM_IN - 1e-9 ? [`its ${board.gypsumIn} in. gypsum board is thinner than 1/2 in.`] : []), ...(bare.length ? [`the ${bare.join(" and ")} ${bare.length === 1 && bare[0] === "underside" ? "is" : "are"} not stated as covered`] : [])];
  return said.length ? said.join(", and ") : null;
}

export const ringOf = (points: readonly (readonly [number, number])[]): Vec2[] => points.map(([x, y]) => ({ x, y }));
export const ringArea = (r: readonly Vec2[]): number => Math.abs(r.reduce((s, a, i) => { const b = r[(i + 1) % r.length] ?? a; return s + (a.x * b.y - b.x * a.y) / 2; }, 0));

/** The hole in a floor that a shape passes through whole, or null when no one hole holds it. */
export const holeRound = (holes: readonly (readonly Vec2[])[], shape: readonly Vec2[]): readonly Vec2[] | null => holes.find((h) => shape.every((p) => pointInPolygon(p, h, 1))) ?? null;

const toEdge = (p: Vec2, a: Vec2, b: Vec2): number => {
  const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y));
};
/** Plan distance between two outlines: 0 where they touch, cross or one holds the other. */
export function outlineGap(a: readonly Vec2[], b: readonly Vec2[]): number {
  const [a0, b0] = [a[0], b[0]];
  if (!a0 || !b0) return Infinity;
  if (pointInPolygon(a0, b) || pointInPolygon(b0, a)) return 0;
  // Edges that cross with no corner inside: a member running through.
  for (const [ring, other] of [[a, b], [b, a]] as const) for (const [i, p] of ring.entries()) if (segmentSpansInOutline(other, p, ring[(i + 1) % ring.length] ?? p).some(([s, e]) => e - s > 0.01)) return 0;
  let least = Infinity;
  for (const [ring, other] of [[a, b], [b, a]] as const) for (const p of ring) for (const [i, q] of other.entries()) least = Math.min(least, toEdge(p, q, other[(i + 1) % other.length] ?? q));
  return least;
}

/**
 * How far combustible framing stands from a chimney. Masonry: 2 in. inside the
 * building or in its outside wall, 1 in. wholly outside (R1003.18). A listing
 * gives its own. A factory-built chimney has no clearance but its listing's
 * (R1005.1), so with none stated there is nothing to measure against.
 */
export function chimneyClearance(c: Pick<StatedChimney, "build" | "stands" | "listing">): { readonly mm: number; readonly section: string } | null {
  if (c.listing) return { mm: c.listing.clearanceIn * IN, section: c.build === "masonry" ? "R1003.18 exception 1" : "R1005.1" };
  if (c.build === "factory_built") return null;
  return { mm: (c.stands === "outside" ? 1 : 2) * IN, section: "R1003.18" };
}

/** The blocks between a stair's stringers at the top and bottom of each run: evenly spaced stringers, the outer two at the stair's edges. */
export function stringerBlocks(widthMm: number, count: number, runs: number, stringerMm = 1.5 * IN): { readonly count: number; readonly lengthMm: number } | null {
  const lengthMm = (widthMm - count * stringerMm) / (count - 1);
  return lengthMm > 0 ? { count: (count - 1) * 2 * runs, lengthMm } : null;
}

export interface CorniceCrossing { readonly at: Vec2; /** From the roof's edge to the outer face of the wall under it, along the line; null when no listed wall stands under it. */ readonly overhangMm: number | null }
/** Where the units' line leaves the roof, each a cornice to block (R302.11 item 6). */
export function corniceCrossings(roof: readonly Vec2[], from: Vec2, to: Vec2, walls: readonly { readonly a: Vec2; readonly b: Vec2; readonly half: number }[]): CorniceCrossing[] {
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  if (len < 1) return [];
  const d = { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
  // Each listed wall the line crosses: how far along, and how much of the line is in its thickness on either side.
  const met = walls.flatMap(({ a, b, half }) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const w = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    const x = d.x * w.y - d.y * w.x;
    if (Math.abs(x) < 0.05) return [];
    const u = ((a.x - from.x) * d.y - (a.y - from.y) * d.x) / x;
    return u < -half || u > l + half ? [] : [{ s: ((a.x - from.x) * w.y - (a.y - from.y) * w.x) / x, half: half / Math.abs(x) }];
  });
  return segmentSpansInOutline(roof, from, to).flatMap(([s0, s1]) => ([[s0, 1], [s1, -1]] as const).flatMap(([s, way]) => {
    // An end inside the roof is where the statement stops, not a cornice.
    if (s < 1 || s > len - 1) return [];
    const inward = met.map((m) => (m.s - s) * way - m.half).filter((v) => v > -1 && v < s1 - s0);
    return [{ at: { x: from.x + d.x * s, y: from.y + d.y * s }, overhangMm: inward.length ? Math.max(0, Math.min(...inward)) : null }];
  }));
}

/** Whether two outlines share any plan area. */
export const overlaps = (a: readonly Vec2[], b: readonly Vec2[]): boolean => (areaConvexPieces(a, [])?.length ?? 0) > 0 && outlineGap(a, b) === 0;
