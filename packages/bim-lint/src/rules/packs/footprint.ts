import { previewRoomFromWalls, type BimElement, type ElementId } from "@permitzip/bim-kernel";
import { growAabb, measurePair, type PairMeasure } from "../../geometry/convex";
import type { BodyRecord, Surface } from "../../index-state";
import type { RuleContext } from "../registry";

/**
 * Whether a part stands in the building's footprint, and when it does not,
 * whether a wall holds it up. The placement rules (outside-building,
 * floating-equipment) and the clash rules read the same answer, so a facade
 * part bolted to a wall is never "outside the building" by one rule and
 * "touching the wall" by another.
 */

const MM_PER_IN = 25.4;

/**
 * Linked slabs that are the site, not the building: an architect models the
 * grass, parking and sidewalk around a building as floor slabs, and those
 * reach far past its walls. The index has only the element name to tell them
 * by (IFC exports them as IfcSlab with no site predefined type).
 */
const SITE_SLAB_NAME = /\b(sidewalks?|parking|paving|pavement|grass|lawn|landscap\w*|hardscape|topo\w*|driveway|asphalt|gravel)\b/i;

export function isSiteSlabName(name: string): boolean {
  return SITE_SLAB_NAME.test(name);
}

export function isSiteSurface(s: Surface): boolean {
  return s.linked !== null && s.kind === "slab" && isSiteSlabName(s.name);
}

/** Surfaces this far below a part's base still count as "its level" (a diffuser hung 9 ft above its floor). */
const BAND_BELOW_MM = 6000;
const BAND_ABOVE_MM = 300;

/** The height a part on this surface stands at: a slab's or roof's top, a room's or space's floor. */
export function standsOn(s: Surface): number {
  return s.kind === "space" || s.kind === "room" ? s.bottom : s.top;
}

function inBand(s: Surface, bottom: number): boolean {
  return s.bottom <= bottom + BAND_ABOVE_MM && standsOn(s) >= bottom - BAND_BELOW_MM;
}

/**
 * The building's surfaces near a part's level within 200 ft in plan: what
 * its footprint is compared with. None: nothing to compare with, and the
 * placement rules stay quiet rather than guess.
 */
export function surfacesInBand(ctx: RuleContext, cx: number, cy: number, bottom: number): Surface[] {
  const reach = 60_960;
  const box = { min: { x: cx - reach, y: cy - reach, z: bottom - BAND_BELOW_MM }, max: { x: cx + reach, y: cy + reach, z: bottom + BAND_ABOVE_MM } };
  return ctx.surfacesNear(box).filter((s) => inBand(s, bottom) && !isSiteSurface(s));
}

/** Over (or under) no slab, roof, space or room of the building at this plan point, on any level; the site's slabs are not the building. */
export function outsideFootprint(ctx: RuleContext, x: number, y: number): boolean {
  return !ctx.surfacesAt(x, y).some((s) => !isSiteSurface(s));
}

/** A wall body: one of our walls, or a linked model's (when linked models are read). */
function isWallBody(ctx: RuleContext, b: BodyRecord): boolean {
  if (b.elementId !== null) return ctx.model.elements[b.elementId]?.kind === "wall";
  return b.linkedKind === "wall" && ctx.config.include_linked;
}

/** Touching or overlapping within `tolerance_in`: the solids meet. */
function meets(m: PairMeasure, tolMm: number): boolean {
  return m.kind === "overlap" || m.gapMm <= tolMm;
}

/**
 * A part placed free (no host) whose centre is outside the footprint, with
 * the building's floors near its level to tell (as outside-building reads it). Only
 * such a part can bear on the outside face of a wall: a hosted part is its
 * host's (`onWallFace`, `hostFinding`), and one inside the footprint stands
 * on the building's floors.
 */
function freeOutside(ctx: RuleContext, part: BimElement, body: BodyRecord): boolean {
  if (part.kind !== "part" || part.host) return false;
  const cx = (body.box.min.x + body.box.max.x) / 2;
  const cy = (body.box.min.y + body.box.max.y) / 2;
  return surfacesInBand(ctx, cx, cy, body.box.min.z).length > 0 && outsideFootprint(ctx, cx, cy);
}

/**
 * The wall that bears a free part outside the footprint: one of our walls,
 * or a linked model's, whose solid the part's solid touches or overlaps
 * within `tolerance_in` (default 1/2 in.). Our wall is its prism along its
 * centreline, its thickness across and its base to its top, turned as the
 * wall is (a facade a fraction of a degree off the grid is measured on its
 * face, not on its axis-aligned box); a linked wall is its plan hull (or
 * mesh) from its bottom to its top. The part's centre is outside the
 * footprint, so the face it bears on is the wall's outside face. A part
 * only near a wall, farther off than the tolerance, is borne by none.
 */
export function bearsOnWall(ctx: RuleContext, part: BimElement): BodyRecord | null {
  const body = ctx.body(part.id);
  if (!body) return null;
  const tol = ctx.config.tolerance_in * MM_PER_IN;
  let pieces: ReturnType<BodyRecord["pieces"]> | null = null;
  for (const other of ctx.bodiesNear(growAabb(body.box, tol))) {
    if (other.key === body.key || !isWallBody(ctx, other)) continue;
    // Two heights both assumed from different level names can't be compared.
    if (body.layer !== null && other.layer !== null && body.layer !== other.layer) continue;
    if (other.elementId !== null && !ctx.coexists(part.id, other.elementId)) continue;
    pieces ??= body.pieces();
    if (meets(measurePair(pieces, other.pieces(), tol + 1), tol)) return other;
  }
  return null;
}

/**
 * For the clash rules: a free part outside the footprint that touches this
 * wall's outside face (or stands into it no deeper than `tolerance_in`)
 * bears on it, as a part mounted on the face does: no clash. Deeper into
 * the wall, it is still a hard clash.
 */
export function bearsOnThisWall(ctx: RuleContext, part: BimElement, wall: BodyRecord, m: PairMeasure): boolean {
  const tol = ctx.config.tolerance_in * MM_PER_IN;
  if (!isWallBody(ctx, wall) || !(m.kind === "gap" ? m.gapMm <= tol : m.depthMm <= tol)) return false;
  const body = ctx.body(part.id);
  return body !== undefined && freeOutside(ctx, part, body);
}

// ------------------------------------------------------------------ walls as the building's envelope

/**
 * Where the walls on a part's level put it, when the only surfaces near it are
 * traced rooms and spaces (no slab or roof to give the building a footprint).
 * A corridor nobody has traced as a room is not proof that a device in it is
 * outside the building, nor is a gap in the walls proof that it is inside.
 *
 *   - `inside`: closed walls enclose it, and a modeled room shares one of those
 *     walls: it is a space of that building the rooms don't cover yet.
 *   - `unconfirmed`: it stands within the extent of the modeled rooms, but the
 *     walls leave a gap near it (`gap`), or close round it away from every
 *     modeled room (`unattached`). Neither says inside or outside.
 *   - `outside`: no walls close round it and it is past the modeled rooms, or
 *     the walls that close round it are past them too (a walled yard).
 *
 * Only our own walls on the part's own level are read, through the same room
 * trace as "Room from walls". Disconnected pieces of wall enclose nothing.
 */
export type WallContainment = { readonly kind: "inside" } | { readonly kind: "outside" } | { readonly kind: "unconfirmed"; readonly why: "gap" | "unattached" };

type P2 = { readonly x: number; readonly y: number };

function convexHull(points: readonly P2[]): P2[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o: P2, a: P2, b: P2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const build = (list: readonly P2[]): P2[] => {
    const out: P2[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2] as P2, out[out.length - 1] as P2, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...build(pts), ...build([...pts].reverse())];
}

function inConvex(hull: readonly P2[], x: number, y: number): boolean {
  if (hull.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i] as P2;
    const b = hull[(i + 1) % hull.length] as P2;
    const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (c === 0) continue;
    const s = c > 0 ? 1 : -1;
    if (sign !== 0 && s !== sign) return false;
    sign = s;
  }
  return true;
}

function distToSegment(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-9)));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

/** Never more than this past the thickest bounding wall: a room's corner across a wall from the traced region. */
const ACROSS_WALL_SLACK_MM = 150;

type WallEl = Extract<BimElement, { readonly kind: "wall" }>;

/** The gap's wall, and every wall of the level that meets it end to end, reach a modeled room: the loose end belongs to the building. */
function wallsJoinedToRoom(ctx: RuleContext, levelId: string, levelName: string, start: string, rooms: readonly Surface[]): boolean {
  // A wall is on a level by its partition's level: the level's name or its id.
  const walls = Object.values(ctx.model.elements).filter((e): e is WallEl => e.kind === "wall" && (e.partition?.level === levelName || e.partition?.level === levelId));
  if (walls.length > 2000) return false;
  const meets = (a: WallEl, b: WallEl): boolean => {
    const slack = Math.max(a.thickness, b.thickness) + ACROSS_WALL_SLACK_MM;
    return [a.start, a.end].some((p) => distToSegment(p, b.start, b.end) <= slack) || [b.start, b.end].some((p) => distToSegment(p, a.start, a.end) <= slack);
  };
  const touchesRoom = (w: WallEl): boolean => rooms.some((r) => r.outline.some((v) => distToSegment(v, w.start, w.end) <= w.thickness + ACROSS_WALL_SLACK_MM));
  const first = walls.find((w) => w.id === start);
  if (!first) return false;
  const seen = new Set<string>([first.id]);
  const queue: WallEl[] = [first];
  while (queue.length > 0) {
    const w = queue.shift() as WallEl;
    if (touchesRoom(w)) return true;
    for (const o of walls) {
      if (seen.has(o.id) || !meets(w, o)) continue;
      seen.add(o.id);
      queue.push(o);
    }
  }
  return false;
}

export function containmentByWalls(ctx: RuleContext, part: BimElement, x: number, y: number, rooms: readonly Surface[]): WallContainment {
  const hull = convexHull(rooms.flatMap((r) => r.outline));
  const withinRooms = inConvex(hull, x, y);
  const level = ctx.model.elements[part.kind === "part" ? part.levelId : ""];
  if (level?.kind !== "level") return { kind: "outside" };
  const traced = previewRoomFromWalls(ctx.model.elements, level.id as ElementId, { x, y });
  if (!traced.ok) {
    // The walls leave a gap near it. That is unconfirmed when the wall with the loose end is part of the modeled
    // building (a modeled room stands against it) or the device is within the rooms' extent; else it is outside.
    const attached = traced.gap !== undefined && wallsJoinedToRoom(ctx, level.id, level.name, traced.gap.elementId, rooms);
    return traced.gap && (withinRooms || attached) ? { kind: "unconfirmed", why: "gap" } : { kind: "outside" };
  }
  const thickest = Math.max(0, ...traced.boundary.map((b) => {
    const w = ctx.model.elements[b.elementId];
    return w?.kind === "wall" ? w.thickness : 300;
  }));
  const reach = thickest + ACROSS_WALL_SLACK_MM;
  const shared = rooms.some((r) => r.outline.some((v) => traced.boundary.some((b) => distToSegment(v, b.start, b.end) <= reach)));
  if (shared) return { kind: "inside" };
  return withinRooms ? { kind: "unconfirmed", why: "unattached" } : { kind: "outside" };
}
