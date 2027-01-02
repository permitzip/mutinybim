// SPDX-License-Identifier: Apache-2.0
import { clipPolygonToConvex, clipSegmentToPolygon, pointInPolygon, signedPolygonArea } from "../drawing/polygon-clip";
import { levelOf } from "../fields/providers/level-room";
import { pointSegmentDistanceMm } from "../geometry";
import { isReadonlyArray } from "../is-readonly-array";
import { floorHolesOnLevel } from "../circulation/floor-holes";
import { linkedDoubts, linkedTravel, type LinkedTravelReads } from "../circulation/linked-travel";
import { measureRouteOfTravel, pointOutlineDistance, segmentOutlineDistance } from "../circulation/path-of-travel";
import { planObstaclesInBand, type PlanObstacle } from "../circulation/plan-obstacles";
import { partFootprint, resolveDim } from "../parts";
import { resolvePartModel } from "../part-model/resolve";
import { isPlaced } from "../placement/types";
import { elementsOfKind } from "../store";
import type { ModelState, PartInstance, Vec2 } from "../types";

/** One declared way out for the equipment: a door, the plan path to it, and how its leaf swings. */
export interface TechnicalRoomRemoval {
  /** A live door in a wall on the equipment's level. */
  readonly doorId: string;
  /** Plan points in mm, from inside the equipment's footprint to the door's face on the region's side. 2 to 64 points. */
  readonly path: readonly Vec2[];
  /** The jamb that holds the hinges: the one toward the host wall's start or toward its end. */
  readonly hinge: "start" | "end";
  /** The side of the host wall the leaf opens to, looking from the wall's start to its end. */
  readonly swingsTo: "left" | "right";
}

/** What is never checked on a way out, said on every removal row. */
export const REMOVAL_NOT_CHECKED = [
  "door height",
  "turning space at corners",
  "floor capacity",
  "lifting points",
  "walls and other things that are not parts, below 50 mm or above 2 m from the floor",
  "disconnecting the services joined to the equipment",
] as const;

export type RemovalStatus = "clear" | "blocked" | "not_checked";

export interface TechnicalRoomRemovalCheck {
  readonly doorId: string;
  readonly doorWidthMm: number;
  /** The equipment's narrow side in plan, the width it is carried by. Null without a measurable footprint. */
  readonly equipmentWidthMm: number | null;
  /** The door's face on the region's side, where the path must end. Null when neither face is in the region. */
  readonly doorFace: readonly [Vec2, Vec2] | null;
  /** The declared leaf sweep: a quarter circle as wide as the door, drawn about the hinge. */
  readonly swing: readonly Vec2[];
  readonly status: RemovalStatus;
  /** Null: not measurable (see `reasons`). */
  readonly startsAtEquipment: boolean | null;
  readonly pathInRegion: boolean | null;
  readonly reachesDoor: boolean | null;
  readonly doorWideEnough: boolean | null;
  /**
   * What comes within half the equipment's width of the path: parts at any height, and walls, columns, furniture, casework
   * and services standing between 50 mm and 2 m above the floor, as the routes people walk are checked.
   */
  readonly blockedBy: readonly string[] | "not_checked";
  /** Floors with a hole 300 mm wide or wider on the way, that no other floor there covers. */
  readonly floorHoles: readonly string[];
  /** Linked bodies on the way. An opening in one can't be seen from here, so the way isn't clear until a person sets it aside. */
  readonly linkedNear: readonly string[];
  /** Linked models that weren't read, or not all of them. While any is listed, no way is called clear. */
  readonly linkedUnread: readonly string[];
  /** What the declared leaf sweeps over: the equipment's named clearances, and parts (the equipment included). */
  readonly swingSweeps: { readonly clearances: readonly string[]; readonly parts: readonly string[] | "not_checked" };
  readonly reasons: readonly string[];
  readonly notChecked: readonly string[];
}

const EPS_MM = 0.001;
/** The path ends on the door's face within this distance. */
const FACE_TOL_MM = 1;
/** A sweep that only touches something along an edge covers no area: it does not count. */
const OVERLAP_MM2 = 1;
const ARC_STEPS = 8;
const readable = (p: Vec2) => Number.isFinite(p.x) && Number.isFinite(p.y);
const add = (a: Vec2, b: Vec2, k = 1): Vec2 => ({ x: a.x + b.x * k, y: a.y + b.y * k });

/** Missing imported features can leave plausible partial bounds. Check availability
 * before using the same plan envelope for equipment, obstructions and leaf sweeps. */
export function roomPartFootprint(model: ModelState, part: PartInstance): readonly Vec2[] | null {
  const type = model.elements[part.typeId];
  if (!isPlaced(part) || type?.kind !== "part_type" || ("deleted" in type && type.deleted) ||
      !readable(part.position) || !Number.isFinite(part.rotationDeg)) return null;
  const def = type.definition;
  if (def.model) {
    const resolved = resolvePartModel(def.model, (dim) => resolveDim(def, part.values, dim));
    if (resolved.issues.length || resolved.unloaded?.length) return null;
  }
  const poly = partFootprint(type, part);
  return poly.every(readable) && Math.abs(signedPolygonArea(poly)) > 1e-6 ? poly : null;
}

/** Refuse a malformed declaration before anything is measured. */
export function checkRemovalSpec(model: ModelState, removal: TechnicalRoomRemoval, levelId: string): void {
  const door = model.elements[removal.doorId];
  const host = door?.kind === "opening" ? model.elements[door.hostId] : undefined;
  if (!door || ("deleted" in door && door.deleted) || door.kind !== "opening" || door.openingType !== "door" ||
      !host || ("deleted" in host && host.deleted) || host.kind !== "wall" || levelOf(model.elements, host)?.id !== levelId) {
    throw new Error("Choose a live door in a wall on the equipment's level for each way out.");
  }
  if (!isReadonlyArray(removal.path) || removal.path.length < 2 || removal.path.length > 64 || ![...removal.path].every((p) => p && readable(p))) {
    throw new Error("Declare each way out as 2 to 64 plan points from the equipment to the door.");
  }
  if (removal.hinge !== "start" && removal.hinge !== "end") throw new Error("Say which jamb holds the door's hinges: \"start\" or \"end\".");
  if (removal.swingsTo !== "left" && removal.swingsTo !== "right") throw new Error("Say which side the door's leaf opens to: \"left\" or \"right\".");
}

/** The heights something that isn't a part must be clear of, above the floor: the band the routes people walk are checked in. */
const AISLE_BAND_MM = { bottomMm: 50, topMm: 2000 } as const;

/** What stands on the level besides its parts, without what the equipment comes away from: services joined to it, and a pad wholly under it. */
function standingBesideParts(model: ModelState, equipment: PartInstance, footprint: readonly Vec2[]) {
  const read = planObstaclesInBand(model, equipment.levelId, AISLE_BAND_MM);
  const joined = new Set(Object.values(equipment.links ?? {}).map((port) => port.elementId as string));
  const bodies = read.obstacles.filter((o) => model.elements[o.id]?.kind !== "part" && !joined.has(o.id));
  const centre = footprint.reduce((sum, p) => add(sum, p, 1 / footprint.length), { x: 0, y: 0 });
  const under = new Set(bodies.filter((o) => pointOutlineDistance(centre, o.outline) === 0).map((o) => o.id));
  // Above the level's floor, as the band is: a pad under the equipment raises its base.
  const baseMm = equipment.offsetMm;
  if (under.size && baseMm > AISLE_BAND_MM.bottomMm && baseMm < AISLE_BAND_MM.topMm) {
    for (const o of planObstaclesInBand(model, equipment.levelId, { bottomMm: baseMm + 1, topMm: AISLE_BAND_MM.topMm }).obstacles) under.delete(o.id);
  } else under.clear();
  const floor = floorHolesOnLevel(model, equipment.levelId, AISLE_BAND_MM.topMm);
  return {
    bodies: bodies.filter((o) => !under.has(o.id)), holes: floor.holes,
    unread: [...new Set([...read.unread.filter((id) => model.elements[id]?.kind !== "part"), ...floor.unread])].sort(),
  };
}

/** The narrowest plan width of a convex footprint: the side the equipment is carried by. */
function narrowSide(poly: readonly Vec2[]): number {
  let best = Number.POSITIVE_INFINITY;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length] ?? a;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < EPS_MM) return;
    const n = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
    const across = poly.map((p) => (p.x - a.x) * n.x + (p.y - a.y) * n.y);
    best = Math.min(best, Math.max(...across) - Math.min(...across));
  });
  return best;
}

function polylineInside(outline: readonly Vec2[], path: readonly Vec2[]): boolean {
  if (!path.every((p) => pointInPolygon(p, outline, EPS_MM))) return false;
  return path.slice(1).every((b, i) => {
    const a = path[i] ?? b;
    const measured = clipSegmentToPolygon(a, b, outline).reduce((sum, [p, q]) => sum + Math.hypot(q.x - p.x, q.y - p.y), 0);
    return Math.hypot(b.x - a.x, b.y - a.y) - measured <= EPS_MM;
  });
}

function overlaps(poly: readonly Vec2[], convexCcw: readonly Vec2[]): boolean {
  return poly.length >= 3 && Math.abs(signedPolygonArea(clipPolygonToConvex(poly, convexCcw))) > OVERLAP_MM2;
}

/** The leaf's sweep, drawn just outside the true arc so a chord never cuts a corner off it. */
function leafSweep(hinge: Vec2, closed: Vec2, open: Vec2, widthMm: number): Vec2[] {
  const start = Math.atan2(closed.y, closed.x);
  let turn = Math.atan2(open.y, open.x) - start;
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn < -Math.PI) turn += 2 * Math.PI;
  const step = turn / ARC_STEPS;
  const out = Math.abs(widthMm / Math.cos(step / 2));
  const arc = Array.from({ length: ARC_STEPS }, (_, k) => {
    const angle = start + step * (k + 0.5);
    return add(hinge, { x: Math.cos(angle), y: Math.sin(angle) }, out);
  });
  const ring = [hinge, add(hinge, closed, widthMm), ...arc, add(hinge, open, widthMm)];
  return signedPolygonArea(ring) < 0 ? ring.reverse() : ring;
}

/**
 * Check one declared way out against one region. Plan geometry only: a path in the region, ending on the door,
 * a door at least as wide as the equipment's narrow side, what stands in an aisle that wide along the path, and
 * what the declared leaf sweeps. `partsRead` is false when the script could not read every part: the aisle and the
 * parts the leaf sweeps are then "not_checked", never clear. `bodiesRead` is false when it could not read everything
 * else: what was found still blocks the way, and nothing found is "not_checked".
 */
export function checkRemoval(model: ModelState, removal: TechnicalRoomRemoval, args: {
  readonly equipment: PartInstance;
  readonly footprint: readonly Vec2[] | null;
  readonly outline: readonly Vec2[] | null;
  readonly clearances: readonly { readonly id: string; readonly envelope: readonly Vec2[] | null }[];
  readonly partsRead: boolean;
  readonly bodiesRead: boolean;
  readonly links: LinkedTravelReads;
}): TechnicalRoomRemovalCheck {
  const door = model.elements[removal.doorId];
  const wall = door?.kind === "opening" ? model.elements[door.hostId] : undefined;
  if (door?.kind !== "opening" || wall?.kind !== "wall") throw new Error("Choose a live door in a wall on the equipment's level for each way out.");
  const { equipment, footprint, outline, clearances, partsRead, bodiesRead } = args;
  const links = linkedTravel(model, args.links);
  if ("refused" in links) throw new Error(links.refused);
  const reasons: string[] = [];
  const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  const along = length > EPS_MM ? { x: (wall.end.x - wall.start.x) / length, y: (wall.end.y - wall.start.y) / length } : { x: 1, y: 0 };
  const left = { x: -along.y, y: along.x };
  const centre = add(wall.start, along, door.offset);
  const faceAt = (side: 1 | -1): readonly [Vec2, Vec2] => {
    const mid = add(centre, left, (side * wall.thickness) / 2);
    return [add(mid, along, -door.width / 2), add(mid, along, door.width / 2)];
  };
  const end = removal.path[removal.path.length - 1] ?? centre;
  const mid = (face: readonly [Vec2, Vec2]) => ({ x: (face[0].x + face[1].x) / 2, y: (face[0].y + face[1].y) / 2 });
  const faces = outline ? ([1, -1] as const).map(faceAt).filter((face) => pointInPolygon(mid(face), outline, FACE_TOL_MM)) : [];
  const doorFace = faces.sort((a, b) => pointSegmentDistanceMm(end, ...a) - pointSegmentDistanceMm(end, ...b))[0] ?? null;

  const width = footprint ? narrowSide(footprint) : null;
  if (!footprint) reasons.push("The equipment has no measurable plan footprint, so its width and the aisle are not measured.");
  if (!outline) reasons.push("The plan region is not measured.");
  else if (!doorFace) reasons.push("Neither face of the door lies on this region's outline.");
  const startsAtEquipment = footprint ? pointInPolygon(removal.path[0] ?? end, footprint, EPS_MM) : null;
  const pathInRegion = outline ? polylineInside(outline, removal.path) : null;
  const reachesDoor = outline ? doorFace !== null && pointSegmentDistanceMm(end, ...doorFace) <= FACE_TOL_MM : null;
  const doorWideEnough = width === null ? null : door.width + EPS_MM >= width;

  // Planned parts only carry placeholders. Read each physical footprint once
  // for both checks and treat an unread placement as incomplete evidence.
  const others: { id: string; poly: readonly Vec2[] }[] = [];
  let complete = partsRead;
  if (partsRead) for (const part of elementsOfKind(model.elements, "part")) {
    if (part.id === equipment.id || !isPlaced(part) || ("deleted" in part && part.deleted) || part.levelId !== equipment.levelId) continue;
    const poly = roomPartFootprint(model, part);
    if (poly) others.push({ id: part.id, poly });
    else {
      complete = false;
      reasons.push(`The footprint of part ${part.id} was not readable.`);
    }
  }
  const beside = footprint ? standingBesideParts(model, equipment, footprint) : null;
  const metBy = (obstacles: readonly PlanObstacle[]) => width === null ? []
    : measureRouteOfTravel({ obstacles, route: removal.path, widthMm: width }).blockedBy;
  const met = metBy(beside?.bodies ?? []);
  const solid = [...new Set(met.filter((b) => b.grade === "exact").map((b) => b.id))];
  const larger = [...new Set(met.filter((b) => b.grade === "outer").map((b) => b.id))].filter((id) => !solid.includes(id) && !links.aside.has(id)).sort();
  const floorHoles = [...new Set(metBy(beside?.holes ?? []).map((b) => b.id))].sort();
  const unread = (beside?.unread ?? []).filter((id) => !links.aside.has(id));
  const linkedNear = width === null ? [] : links.near(equipment.levelId, removal.path, width / 2, AISLE_BAND_MM);
  if (larger.length) reasons.push(`Only an outline larger than its body was read for ${larger.join(", ")}, and it reaches the way out. Check there by hand.`);
  if (unread.length) reasons.push(`What ${unread.slice(0, 3).join(", ")}${unread.length > 3 ? ` and ${unread.length - 3} more` : ""} takes up on the level was not readable. Look at each and set it aside if it is out of the way.`);
  if (!bodiesRead) reasons.push("Not everything on the level was read, so walls, columns and floor holes on the way may be missing.");
  const doubts = linkedDoubts(linkedNear, links.unread);
  if (doubts.length) reasons.push(`The way out isn't known to be clear of linked models: ${doubts.join("; ")}.`);
  const openWay = bodiesRead && !larger.length && !unread.length && !doubts.length;
  const blockedBy = !complete || width === null ? "not_checked" as const
    : [...new Set([...solid, ...others.filter(({ poly }) => removal.path.some((a, i) => {
      const b = removal.path[i + 1];
      return b !== undefined && segmentOutlineDistance(a, b, poly) < width / 2 - EPS_MM;
    })).map((part) => part.id)])].sort();
  if (!complete) reasons.push("Not every part was read, so the aisle and the parts the leaf sweeps are not checked.");

  const hingeEnd = removal.hinge === "start" ? -1 : 1;
  const swingSide = removal.swingsTo === "left" ? 1 : -1;
  const swingFace = faceAt(swingSide);
  const hinge = hingeEnd < 0 ? swingFace[0] : swingFace[1];
  const swing = leafSweep(hinge, { x: -hingeEnd * along.x, y: -hingeEnd * along.y }, { x: swingSide * left.x, y: swingSide * left.y }, door.width);
  const swingSweeps = {
    clearances: clearances.filter(({ envelope }) => envelope && overlaps(envelope, swing)).map(({ id }) => id),
    parts: !complete || !footprint ? "not_checked" as const : [{ id: equipment.id, poly: footprint }, ...others]
      .filter(({ poly }) => overlaps(poly, swing)).map((part) => part.id).sort(),
  };

  const checks = [startsAtEquipment, pathInRegion, reachesDoor, doorWideEnough, floorHoles.length === 0 && solid.length === 0];
  const status: RemovalStatus = checks.includes(false) || (Array.isArray(blockedBy) && blockedBy.length > 0) ? "blocked"
    : checks.includes(null) || blockedBy === "not_checked" || !openWay ? "not_checked" : "clear";
  return {
    doorId: door.id, doorWidthMm: door.width, equipmentWidthMm: width, doorFace, swing, status,
    startsAtEquipment, pathInRegion, reachesDoor, doorWideEnough, blockedBy, floorHoles, linkedNear, linkedUnread: links.unread, swingSweeps, reasons,
    notChecked: [...REMOVAL_NOT_CHECKED],
  };
}
