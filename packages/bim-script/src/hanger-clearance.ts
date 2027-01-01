// SPDX-License-Identifier: Apache-2.0
import { activeClassRegistry, executeCommand, partBaseMm, supportRods, type Command, type ModelState, type PartInstance, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { aabbOverlap, bodiesNear, boxConvex, growAabb, measurePair, type Aabb, type Convex, type NearbyBody } from "@permitzip/bim-lint";

/**
 * Whether a hanger's rods stand clear of what is modeled round them, and the nearest place along the run where they do.
 * A rod's own support isn't in its way: a slab it hangs from, or a beam it ends under. One that goes up into a joist or
 * a beam is. Nothing is cut, and what the clear spot can carry isn't judged.
 */

/** The search takes steps this long. */
export const CLEAR_STEP_MM = 5;
/** The farthest it may look either way: about a joist bay or five. */
export const CLEAR_REACH_MM = 3048;
/** A rod's end may press this far into what it bears on: rounding, not a hole. */
const CONTACT_MM = 2;
/** Slabs are what rods hang from, and a ceiling is hung below them with the rods through it. A run or a level has no part in it. */
const PASSED: ReadonlySet<string> = new Set(["slab", "ceiling"]);

type P = { readonly x: number; readonly y: number; readonly z: number };

/** The rods as upright boxes in world mm, each `gapMm` larger all round in plan. */
export function rodBoxes(definition: PartTypeDefinition, values: PartInstance["values"], base: P, rotationDeg: number, gapMm: number): readonly Aabb[] {
  const a = (rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return supportRods(definition, values).map((rod) => {
    const x = base.x + rod.x * c - rod.y * s, y = base.y + rod.x * s + rod.y * c, r = rod.radius + gapMm;
    return { min: { x: x - r, y: y - r, z: base.z + rod.bottom }, max: { x: x + r, y: y + r, z: base.z + rod.top - CONTACT_MM } };
  });
}

interface Obstacle { readonly body: NearbyBody; readonly pieces: readonly { readonly box: Aabb; readonly shape: Convex }[] }
export interface Obstacles {
  readonly near: readonly Obstacle[];
  /** What stands there and can't be measured, by name. */
  readonly unread: readonly string[];
}

const boxOf = (shape: Convex): Aabb => {
  const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const p of shape.points) {
    min.x = Math.min(min.x, p.x); min.y = Math.min(min.y, p.y); min.z = Math.min(min.z, p.z);
    max.x = Math.max(max.x, p.x); max.y = Math.max(max.y, p.y); max.z = Math.max(max.z, p.z);
  }
  return { min, max };
};

/** Every body the rods could meet within `box`, read once. The run they carry isn't one. */
export function obstaclesIn(model: ModelState, box: Aabb, runId: string): Obstacles {
  const { bodies, unread } = bodiesNear(model, box, new Set([runId]));
  const passed = (id: string) => PASSED.has(model.elements[id]?.kind ?? "");
  /** Floor framing is named by its id alone, so its class says what it is. */
  const named = (b: NearbyBody): NearbyBody => {
    const el = model.elements[b.id];
    const classId = el && "classId" in el && typeof el.classId === "string" ? el.classId : "";
    const label = classId && b.name === b.id ? activeClassRegistry().getClass(classId)?.label : undefined;
    return label ? { ...b, name: `${label} (${b.id})` } : b;
  };
  return {
    near: bodies.filter((b) => !passed(b.id)).map(named).map((body) => ({ body, pieces: body.pieces.map((shape) => ({ box: boxOf(shape), shape })).filter((p) => aabbOverlap(p.box, box)) })),
    unread: unread.filter((u) => !passed(u.id)).map((u) => u.name),
  };
}

/** The names of what the rods go through. */
export function metBy(rods: readonly Aabb[], { near }: Obstacles): readonly string[] {
  return near.filter(({ pieces }) => rods.some((rod) => pieces.some((p) => aabbOverlap(p.box, rod) && measurePair([boxConvex(rod)], [p.shape], 0).kind === "overlap"))).map(({ body }) => body.name);
}

/** The requested station, then the nearest ones either way within `reachMm` that are still on the run. */
export function stationsNear(requestedMm: number, reachMm: number, totalMm: number): readonly number[] {
  const stations = [requestedMm];
  for (let by = CLEAR_STEP_MM; by <= reachMm + 1e-6; by += CLEAR_STEP_MM) for (const at of [requestedMm + by, requestedMm - by]) if (at > 0 && at < totalMm) stations.push(at);
  return stations;
}

/** The model with the hanger placed as `command` says, for reading only. */
export function withHanger(model: ModelState, command: Command, partId: string): { readonly model: ModelState; readonly part: PartInstance; readonly base: P } | { readonly refused: string } {
  const placed = executeCommand(model, command);
  if (!placed.ok) return { refused: placed.error.message };
  const part = placed.model.elements[partId];
  if (part?.kind !== "part") return { refused: "it wasn't placed" };
  return { model: placed.model, part, base: { ...part.position, z: partBaseMm(placed.model, part) } };
}

/** The space the rods can sweep: `reachMm` along the run each way, from their lowest start to `upMm` above it. */
export const sweptBox = (rods: readonly Aabb[], reachMm: number, upMm: number): Aabb => {
  const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const r of rods) {
    min.x = Math.min(min.x, r.min.x); min.y = Math.min(min.y, r.min.y); min.z = Math.min(min.z, r.min.z);
    max.x = Math.max(max.x, r.max.x); max.y = Math.max(max.y, r.max.y); max.z = Math.max(max.z, r.max.z);
  }
  const wide = growAabb({ min, max }, reachMm);
  return { min: { ...wide.min, z: min.z - reachMm * 0.11 }, max: { ...wide.max, z: Math.max(max.z, min.z + upMm) + reachMm * 0.11 } };
};
