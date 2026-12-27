// SPDX-License-Identifier: Apache-2.0
import { activeClassRegistry, elementClass, isAnalyticalStandIn } from "@permitzip/bim-kernel";
import type { BimElement } from "@permitzip/bim-kernel/types";
import { aabbOfPoints, aabbOverlap, elementTypeValue, growAabb, partApproximation, piecesBetween, piecesTouch, type BodyRecord, type Convex, type MemberFrame, type RuleContext } from "@permitzip/bim-pack/runtime";
import { ANCHOR_ASSEMBLY_CLASS } from "./anchorage";
import { FRAMING_PART_CLASS_ID } from "./catalog";
import { sameStructureAs, SEPARATION_GROUP_KEY } from "./support-chain";

/**
 * Following a steel beam's end through the framing parts it meets: a clip to the next member, a gusset or a frame's web
 * to the ground.
 *
 * Only contact counts, measured between the solids at each step, so small gaps never add up. What isn't known to touch
 * isn't followed: a part drawn from boxes round its features or a mesh, a phase or a separate structure it doesn't
 * share, or a wall, whose solid also holds the framing it encloses. Contact says nothing about bolts, welds, strength
 * or restraint.
 */

/** Two solids this close touch, mm. Coordinates saved to the millimetre need some room; the thinnest cold-formed sheet (about 1.4 mm) must not fit in it. */
const PART_CONTACT_MM = 1;
/** A part no longer than this on any side joins the members it touches, mm. A longer one (a rafter, a bridging line) must itself stand on something. */
const CLIP_LONGEST_MM = 24 * 25.4;
/** A part at least this tall whose foot is on its own level stands there as a column does, mm. No clip or splice plate is. */
const POST_SHORTEST_MM = 4 * 12 * 25.4;

/** Rounding in a stored coordinate, mm: a foot exactly at the seat gap still counts. */
const ROUNDING_MM = 0.05;

const GROUND_CLASSES = new Set(["struct.footing", "struct.pedestal", ANCHOR_ASSEMBLY_CLASS]);

/** A clip, a gusset, or a piece of a supplier's frame that somebody classed as framing. */
function isFramingPart(ctx: RuleContext, id: string): boolean {
  const el = ctx.model.elements[id];
  return el?.kind === "part" && elementClass(ctx.model.elements, el) === FRAMING_PART_CLASS_ID;
}

/** A framing part's own solid, or null when only an outline round it is known. */
function solidOf(ctx: RuleContext, id: string): BodyRecord | null {
  const body = ctx.body(id);
  return body && partApproximation(body.pieces()) === undefined ? body : null;
}

const layersMeet = (a: BodyRecord, b: BodyRecord) => a.layer === null || b.layer === null || a.layer === b.layer;

export interface EndMember {
  readonly id: string;
  readonly frame: MemberFrame;
  readonly pieces: readonly Convex[];
}

/** The last `zoneMm` of a member, as its real section. */
export const endPieces = (m: Pick<EndMember, "frame" | "pieces">, end: "start" | "end", zoneMm: number) => {
  const [lo, hi] = m.frame.ranges[0];
  const zone = Math.min(zoneMm, (hi - lo) / 2);
  return piecesBetween(m.frame, 0, m.pieces, end === "start" ? [lo, lo + zone] : [hi - zone, hi]);
};

export interface PartSupportQuery {
  readonly beam: EndMember;
  readonly end: "start" | "end";
  /** How much of a member's length counts as its end, mm. */
  readonly endZoneMm: number;
  /** A framing part this far above its footing or slab still stands on it (grout, a leveling nut), mm. */
  readonly seatGapMm: number;
  /** The framing parts near the beam. */
  readonly parts: readonly BodyRecord[];
  /** Another member's solid, when it can support this beam; null for a wall, a slab, or anything in another structure or phase. */
  readonly member: (id: string) => (EndMember & { readonly kind: "beam" | "column" }) | null;
  /** Whether a beam's end is said to be free: the tip of a cantilever can carry what is clipped to it. */
  readonly freeTip: (id: string, end: "start" | "end") => boolean;
}

/** What a beam's end meets through a framing part: the next member, or the part itself where that stands on the ground or a column. */
export interface PartSupport {
  readonly partId: string;
  readonly supportId: string;
}

/** Every support this end reaches through a part it touches, in name order. Empty when the parts it touches hold on to nothing else. */
export function supportsThroughParts(ctx: RuleContext, q: PartSupportQuery): readonly PartSupport[] {
  if (!q.parts.length) return [];
  const mine = endPieces(q.beam, q.end, q.endZoneMm);
  const reach = growAabb(aabbOfPoints(mine.flatMap((p) => p.points)), PART_CONTACT_MM);
  const found: PartSupport[] = [];
  for (const near of q.parts) {
    const partId = near.elementId;
    if (!partId || !aabbOverlap(reach, near.box) || !isFramingPart(ctx, partId) || !sameStructureAs(ctx.model, q.beam.id, partId)) continue;
    const part = solidOf(ctx, partId);
    if (!part || !piecesTouch(mine, part.pieces(), PART_CONTACT_MM)) continue;
    found.push(...heldBy(ctx, q, partId, part).map((supportId) => ({ partId, supportId })));
    if (stands(ctx, q, partId)) found.push({ partId, supportId: partId });
  }
  return found.sort((a, b) => (a.partId === b.partId ? 0 : a.partId < b.partId ? -1 : 1));
}

/** The members a clip joins the beam to: a column, or a beam it touches away from that beam's own ends. Two ends on one loose clip hold nothing up. */
function heldBy(ctx: RuleContext, q: PartSupportQuery, partId: string, part: BodyRecord): string[] {
  const { min, max } = part.box;
  if (Math.max(max.x - min.x, max.y - min.y, max.z - min.z) > CLIP_LONGEST_MM) return [];
  const held = new Set<string>();
  for (const near of ctx.obstaclesNear(growAabb(part.box, PART_CONTACT_MM))) {
    const id = near.elementId;
    if (!id || id === q.beam.id || held.has(id) || !layersMeet(part, near) || !sameStructureAs(ctx.model, partId, id)) continue;
    const m = q.member(id);
    if (!m || !piecesTouch(part.pieces(), m.pieces, PART_CONTACT_MM)) continue;
    const atEnd = m.kind === "beam" && (["start", "end"] as const).some((end) => !q.freeTip(id, end) && piecesTouch(part.pieces(), endPieces(m, end, q.endZoneMm), PART_CONTACT_MM));
    if (!atEnd) held.add(id);
  }
  return [...held].sort();
}

/**
 * Whether a part belongs to a frame that stands: from part to touching part, one of them is on a native column, a
 * footing or a floor, or rises from its own level as a post. Each group of touching parts is walked once per check run
 * for the members that share the beam's phases and structure.
 */
function stands(ctx: RuleContext, q: PartSupportQuery, partId: string): boolean {
  const el = ctx.model.elements[q.beam.id];
  const group = JSON.stringify([el?.phaseCreated, el?.phaseDemolished, separationOf(ctx, q.beam.id), q.seatGapMm]);
  const known = ctx.once(`struct.standing_parts:${group}`, () => new Map<string, boolean>());
  const answer = known.get(partId);
  if (answer !== undefined) return answer;
  const seen = new Set([partId]);
  const queue = [partId];
  let standing = false;
  for (let id = queue.pop(); id !== undefined && !standing; id = queue.pop()) {
    const part = solidOf(ctx, id);
    if (!part) continue;
    standing = onItsLevel(ctx, id, part, q.seatGapMm);
    for (const near of standing ? [] : ctx.obstaclesNear(growAabb(part.box, Math.max(PART_CONTACT_MM, q.seatGapMm)))) {
      const other = near.elementId;
      if (!other || other === q.beam.id || seen.has(other) || !layersMeet(part, near) || !sameStructureAs(ctx.model, id, other) || !sameStructureAs(ctx.model, q.beam.id, other)) continue;
      if (isFramingPart(ctx, other)) {
        const next = solidOf(ctx, other);
        if (!next || !piecesTouch(part.pieces(), next.pieces(), PART_CONTACT_MM)) continue;
        if (known.get(other) === true) { standing = true; break; }
        seen.add(other);
        queue.push(other);
      } else if (carriesFrame(ctx, ctx.model.elements[other], part, near, q.seatGapMm)) { standing = true; break; }
    }
  }
  // A walk that ends on nothing has seen the whole group; one that finds a footing answers for every part on the way.
  for (const id of seen) known.set(id, standing);
  return standing;
}

const separationOf = (ctx: RuleContext, id: string): string => {
  const el = ctx.model.elements[id];
  const value = el ? elementTypeValue(ctx.model.elements, el, SEPARATION_GROUP_KEY) : undefined;
  return typeof value === "string" ? value.trim() : "";
};

/** What a frame stands on: a native column it touches, or a footing, pedestal, base plate or floor under its foot. */
function carriesFrame(ctx: RuleContext, el: BimElement | undefined, part: BodyRecord, body: BodyRecord, seatGapMm: number): boolean {
  if (!el || isAnalyticalStandIn(el)) return false;
  if (el.kind === "column") return piecesTouch(part.pieces(), body.pieces(), PART_CONTACT_MM);
  if (el.kind === "slab") return part.box.min.z >= body.box.max.z - seatGapMm - ROUNDING_MM && piecesTouch(part.pieces(), body.pieces(), seatGapMm + ROUNDING_MM);
  if (el.kind !== "component") return false;
  const cls = elementClass(ctx.model.elements, el);
  return cls !== null && activeClassRegistry().ancestors(cls).some((id) => GROUND_CLASSES.has(id)) && piecesTouch(part.pieces(), body.pieces(), seatGapMm + ROUNDING_MM);
}

/** A tall part whose foot is on its own level, as a native column stands with nothing drawn under it. */
function onItsLevel(ctx: RuleContext, id: string, part: BodyRecord, seatGapMm: number): boolean {
  const el = ctx.model.elements[id];
  const level = el?.kind === "part" ? ctx.model.elements[el.levelId] : undefined;
  const { min, max } = part.box;
  return level?.kind === "level" && max.z - min.z >= POST_SHORTEST_MM && Math.abs(min.z - level.elevationMm) <= seatGapMm + ROUNDING_MM;
}
