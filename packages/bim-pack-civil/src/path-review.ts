// SPDX-License-Identifier: Apache-2.0
import { areaConvexPieces, clipPolygonToConvex, convexIntersectionArea, planRings, pointSegmentDistanceMm, segmentsCross, signedPolygonArea, type BimElement, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import type { PackReadDef } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { GRADING_SURFACE_KIND, decodeGradingRecord, gradingSurfaceQuery } from "./surfaces";

/**
 * A network of walks against the ground and the paving (#219): where the walks join, end or cross, how steep the surface
 * is along and across each straight length, where there is no surface or no paving under one, and how much paving there is.
 *
 * Every triangle of the surface under a walk is read, so no steep spot is stepped over. Limits are the caller's, with a
 * source. This is no accessibility finding: landings, ramps, handrails, surface finish and curb ramps aren't read.
 */

/** Less overlap than this between two shapes is rounding, mm². */
const SLIVER_MM2 = 100;
const LISTED = 200;

export interface PathInput { readonly id: string; readonly line: readonly Vec2[]; readonly widthMm: number }
export interface PathLimits { readonly runningPct?: number; readonly crossPct?: number; readonly widthMm?: number; readonly source: string }
export interface PathReviewInput {
  readonly surfaceId: string;
  readonly paths: readonly PathInput[];
  /** Slabs that pave the walks. Left out: paving isn't checked. */
  readonly pavingIds?: readonly string[];
  readonly limits?: PathLimits;
}

export interface PathSlope { readonly pct: number; readonly at: Vec2 }
export type PathProblem = "too_steep_along" | "too_steep_across" | "too_narrow" | "no_surface" | "not_paved";
export interface PathLeg {
  readonly path: string;
  /** Counted from the path's first point. */
  readonly leg: number;
  readonly lengthMm: number;
  /** The steepest found anywhere across the leg's width. Null with no surface under it. */
  readonly running: PathSlope | null;
  readonly cross: PathSlope | null;
  readonly noSurfaceMm2: number;
  /** Null when no paving was named. */
  readonly notPavedMm2: number | null;
  /** `unknown`: nothing found over a limit, and part of the leg has no surface to measure. `no_limits`: none were given. */
  readonly status: "within_limits" | "over_a_limit" | "unknown" | "no_limits";
  readonly problems: readonly PathProblem[];
}
export interface PathEnd { readonly path: string; readonly end: "start" | "finish"; readonly at: Vec2; /** Paths whose width this end falls in. Empty: a loose end. */ readonly joins: readonly string[] }
export interface PathPaving { readonly id: string; readonly areaMm2: number; readonly thicknessMm: number; readonly volumeMm3: number }
export interface PathReview {
  readonly surfaceId: string;
  readonly limits: PathLimits | null;
  readonly legs: readonly PathLeg[];
  readonly ends: readonly PathEnd[];
  /** Two walks whose lines cross where neither ends. Nothing here grades or paves the crossing. */
  readonly crossings: readonly { readonly paths: readonly [string, string]; readonly at: Vec2 }[];
  /** Walks that can be reached from one another, by their joins and crossings. More than one group: the network is in parts. */
  readonly groups: readonly (readonly string[])[];
  readonly paving: readonly PathPaving[];
  /** Pairs of paving slabs that lie over one another in plan. Their quantities count that area twice. */
  readonly pavingOverlaps: readonly { readonly ids: readonly [string, string]; readonly areaMm2: number }[];
  readonly note: string;
}

export const PATH_REVIEW_NOTE =
  "Slopes are of the surface named, read from every triangle under each straight length, square to it. The wedge outside a bend isn't read. Landings, ramps, rails, curb ramps, surface finish and drainage aren't checked, so this isn't an accessibility finding.";

const area = (ring: readonly Vec2[]): number => Math.abs(signedPolygonArea(ring));
const round = (v: number, places = 0): number => Math.round(v * 10 ** places) / 10 ** places;
const point = (p: Vec2): Vec2 => ({ x: round(p.x), y: round(p.y) });
const boxOf = (ring: readonly Vec2[]) => {
  const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};
const middle = (ring: readonly Vec2[]): Vec2 => ({ x: ring.reduce((s, p) => s + p.x, 0) / ring.length, y: ring.reduce((s, p) => s + p.y, 0) / ring.length });

interface Leg { readonly a: Vec2; readonly b: Vec2; readonly length: number; readonly u: Vec2; readonly ring: readonly Vec2[] }
function legsOf(path: PathInput): readonly Leg[] {
  const half = path.widthMm / 2;
  return path.line.slice(1).map((b, i) => {
    const a = path.line[i] ?? b;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }, n = { x: -u.y * half, y: u.x * half };
    return { a, b, length, u, ring: [{ x: a.x - n.x, y: a.y - n.y }, { x: b.x - n.x, y: b.y - n.y }, { x: b.x + n.x, y: b.y + n.y }, { x: a.x + n.x, y: a.y + n.y }] };
  });
}

const steepest = (now: PathSlope | null, slope: number, at: Vec2): PathSlope => {
  const pct = Math.abs(slope) * 100;
  return now && now.pct >= pct ? now : { pct, at };
};
const shown = (s: PathSlope | null): PathSlope | null => s && { pct: round(s.pct, 2), at: point(s.at) };

function crossingAt(a: Leg, b: Leg): Vec2 {
  const t = ((b.a.x - a.a.x) * b.u.y - (b.a.y - a.a.y) * b.u.x) / (a.u.x * b.u.y - a.u.y * b.u.x);
  return { x: a.a.x + a.u.x * t, y: a.a.y + a.u.y * t };
}

interface Paved { readonly el: PathPaving; readonly pieces: readonly (readonly Vec2[])[] }
function pavingOf(model: ModelState, id: string): Paved | string {
  const slab: BimElement | undefined = model.elements[id];
  if (slab?.kind !== "slab") return `"${id}" isn't a slab in this model, so it can't pave a walk.`;
  const rings = planRings(slab);
  const pieces = rings ? areaConvexPieces(rings.outline, rings.holes) : [];
  if (!pieces.length) return `The outline or openings of "${id}" can't be read. Fix them first.`;
  const areaMm2 = pieces.reduce((sum, p) => sum + area(p), 0);
  return { el: { id, areaMm2: round(areaMm2), thicknessMm: slab.thickness, volumeMm3: round(areaMm2 * slab.thickness) }, pieces };
}

export function reviewPaths(model: ModelState, input: PathReviewInput): PathReview | { readonly refused: string } {
  const surface = model.elements[input.surfaceId];
  if (!surface || String(surface.kind) !== GRADING_SURFACE_KIND) return { refused: `"${input.surfaceId}" isn't a grading surface in this model.` };
  const decoded = decodeGradingRecord(surface);
  if (!decoded.ok) return { refused: decoded.reason };
  const terrain = gradingSurfaceQuery(surface);
  if (!terrain) return { refused: `"${input.surfaceId}" has no triangles.` };
  if (new Set(input.paths.map((p) => p.id)).size !== input.paths.length) return { refused: "Two paths have the same id. Give each its own." };
  const paths = input.paths.map((path) => ({ path, legs: legsOf(path) }));
  for (const { path, legs } of paths) if (!legs.length || legs.some((l) => l.length < 1)) return { refused: `Path "${path.id}" needs two or more points, each in a different place.` };
  const paved: Paved[] = [];
  for (const id of new Set(input.pavingIds ?? [])) {
    const found = pavingOf(model, id);
    if (typeof found === "string") return { refused: found };
    paved.push(found);
  }
  const { limits } = input;
  const cover = paved.flatMap((p) => p.pieces);

  const rows = paths.flatMap(({ path, legs }) => legs.map((leg, i): PathLeg => {
    let running: PathSlope | null = null, cross: PathSlope | null = null, found = 0;
    for (const face of terrain.facesIn(boxOf(leg.ring))) {
      const under = clipPolygonToConvex([{ x: face.ax, y: face.ay }, { x: face.bx, y: face.by }, { x: face.cx, y: face.cy }], leg.ring);
      const plan = under.length < 3 ? 0 : area(under);
      found += plan;
      if (plan <= SLIVER_MM2) continue;
      const at = middle(under);
      running = steepest(running, face.riseX * leg.u.x + face.riseY * leg.u.y, at);
      cross = steepest(cross, face.riseY * leg.u.x - face.riseX * leg.u.y, at);
    }
    const gap = area(leg.ring) - found;
    const noSurfaceMm2 = gap <= SLIVER_MM2 ? 0 : round(gap);
    const bare = input.pavingIds ? areaConvexPieces(leg.ring, cover.filter((c) => convexIntersectionArea(c, leg.ring) > 0)).reduce((sum, p) => sum + area(p), 0) : null;
    const notPavedMm2 = bare === null ? null : bare <= SLIVER_MM2 ? 0 : round(bare);
    const over: PathProblem[] = [];
    // A limit met exactly passes, whatever the arithmetic leaves behind.
    if (limits?.runningPct !== undefined && running && running.pct > limits.runningPct + 1e-6) over.push("too_steep_along");
    if (limits?.crossPct !== undefined && cross && cross.pct > limits.crossPct + 1e-6) over.push("too_steep_across");
    if (limits?.widthMm !== undefined && path.widthMm < limits.widthMm - 1e-6) over.push("too_narrow");
    const slopes = limits?.runningPct !== undefined || limits?.crossPct !== undefined;
    return {
      path: path.id, leg: i + 1, lengthMm: round(leg.length), running: shown(running), cross: shown(cross), noSurfaceMm2, notPavedMm2,
      status: !limits ? "no_limits" : over.length ? "over_a_limit" : slopes && noSurfaceMm2 ? "unknown" : "within_limits",
      problems: [...over, ...(noSurfaceMm2 ? ["no_surface" as const] : []), ...(notPavedMm2 ? ["not_paved" as const] : [])],
    };
  }));

  const links: [string, string][] = [];
  const ends = paths.flatMap(({ path, legs }) => (["start", "finish"] as const).flatMap((end): PathEnd[] => {
    const at = end === "start" ? legs[0]?.a : legs[legs.length - 1]?.b;
    if (!at) return [];
    const joins = paths.filter((o) => o.path.id !== path.id && o.legs.some((l) => pointSegmentDistanceMm(at, l.a, l.b) <= o.path.widthMm / 2)).map((o) => o.path.id);
    links.push(...joins.map((id): [string, string] => [path.id, id]));
    return [{ path: path.id, end, at: point(at), joins }];
  }));
  const crossings = paths.flatMap((one, i) => paths.slice(i + 1).flatMap((two) => {
    const at = one.legs.flatMap((a) => two.legs.filter((b) => segmentsCross(a.a, a.b, b.a, b.b)).map((b) => crossingAt(a, b)));
    // An end that runs a little past the other walk's middle is a join, already listed.
    const own = at.filter((p) => !ends.some((e) => (e.path === one.path.id ? e.joins.includes(two.path.id) : e.path === two.path.id && e.joins.includes(one.path.id)) && Math.hypot(e.at.x - p.x, e.at.y - p.y) <= Math.max(one.path.widthMm, two.path.widthMm)));
    if (own.length) links.push([one.path.id, two.path.id]);
    return own.map((p) => ({ paths: [one.path.id, two.path.id] as const, at: point(p) }));
  }));
  const group = new Map(paths.map(({ path }) => [path.id, path.id]));
  for (const [a, b] of links) {
    const from = group.get(a), to = group.get(b);
    if (from !== undefined && to !== undefined && from !== to) for (const [id, g] of group) if (g === from) group.set(id, to);
  }
  const groups = [...new Set(group.values())].map((g) => [...group].filter(([, own]) => own === g).map(([id]) => id));
  const pavingOverlaps = paved.flatMap((a, i) => paved.slice(i + 1).flatMap((b) => {
    const mm2 = a.pieces.reduce((sum, p) => sum + b.pieces.reduce((s, q) => s + convexIntersectionArea(p, q), 0), 0);
    return mm2 > SLIVER_MM2 ? [{ ids: [a.el.id, b.el.id] as const, areaMm2: round(mm2) }] : [];
  }));
  return { surfaceId: input.surfaceId, limits: limits ?? null, legs: rows, ends, crossings, groups, paving: paved.map((p) => p.el), pavingOverlaps, note: PATH_REVIEW_NOTE };
}

const mm = z.number().finite();
const id = z.string().min(1).max(200);
const inputSchema = z.strictObject({
  surfaceId: id,
  paths: z.array(z.strictObject({ id, line: z.array(z.strictObject({ x: mm, y: mm })).min(2).max(500), widthMm: mm.positive() })).min(1).max(LISTED),
  pavingIds: z.array(id).max(1000).optional(),
  limits: z.strictObject({ runningPct: mm.nonnegative().optional(), crossPct: mm.nonnegative().optional(), widthMm: mm.nonnegative().optional(), source: z.string().trim().min(1).max(400) }).optional(),
});

export const CIVIL_PATH_REVIEW_READ: PackReadDef = {
  id: "civil.path_review",
  label: "A network of walks against a surface and its paving: joins, loose ends, slope along and across, missing surface or paving, and quantities",
  run(model, input, scope) {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) return { refused: parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") };
    const lacking = scope?.complete ? [] : ["slab", GRADING_SURFACE_KIND].filter((kind) => !scope?.holdsAll(kind));
    if (lacking.length > 0) return { refused: `To review walks, include ${lacking.join(", ")} in the script's reads.` };
    return reviewPaths(model, parsed.data);
  },
};
