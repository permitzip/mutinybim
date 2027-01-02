// SPDX-License-Identifier: Apache-2.0
import { pointInOutline } from "../geometry";
import { planHostHoles } from "../hosting/voids";
import type { PhaseStanding } from "../organization/standing";
import { areaConvexPieces } from "../placement/area-pieces";
import { SNAP_MM } from "../placement/outline-union";
import { inspectPlanRings } from "../placement/plan-rings";
import { flatSlabTopOffsetMm, slabIsSloped } from "../placement/slab-top";
import { outlineAreaMm2 } from "../spaces/space-geometry";
import { elementsOfKind, isLiveElement } from "../store";
import { slabMaterialProblem } from "../surfaces/floor-junction-clearance";
import type { ModelState, Slab, Vec2 } from "../types";
import { segmentOutlineDistance } from "./path-of-travel";
import type { PlanObstacle } from "./plan-obstacles";

/** A hole in the floor this wide or wider is walked round, mm. A narrower one is not counted. Cuts that meet are one hole. */
export const FLOOR_HOLE_MM = 300;
/** A floor whose top is within this of the level holds someone walking on the level up, mm. */
const STEP_MM = 50;

interface Cut { readonly ring: readonly Vec2[]; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** Whether two cuts overlap or touch. */
function meet(a: Cut, b: Cut): boolean {
  if (a.x0 > b.x1 + SNAP_MM || b.x0 > a.x1 + SNAP_MM || a.y0 > b.y1 + SNAP_MM || b.y0 > a.y1 + SNAP_MM) return false;
  // One wholly inside the other has no edges that meet.
  const inner = b.ring[0];
  if (inner && pointInOutline(inner, a.ring)) return true;
  return a.ring.some((p, i) => segmentOutlineDistance(p, a.ring[(i + 1) % a.ring.length] ?? p, b.ring) <= SNAP_MM);
}

/** A slab's cuts that open a hole `FLOOR_HOLE_MM` wide, alone or with the cuts they meet. */
function openCuts(rings: readonly (readonly Vec2[])[]): (readonly Vec2[])[] {
  // Sorted along x, so a cut is compared only with those whose spans it can still reach.
  const cuts = rings.filter((ring) => outlineAreaMm2(ring) > 0).map((ring): Cut => {
    const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
    return { ring, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }).sort((a, b) => a.x0 - b.x0);
  let groups: Cut[][] = [];
  const done: Cut[][] = [];
  for (const cut of cuts) {
    const joined: Cut[] = [cut], apart: Cut[][] = [];
    for (const group of groups) {
      if (group.every((c) => c.x1 + SNAP_MM < cut.x0)) done.push(group);
      else if (group.some((c) => meet(c, cut))) joined.push(...group);
      else apart.push(group);
    }
    groups = [...apart, joined];
  }
  const span = (low: readonly number[], high: readonly number[]): number => Math.max(...high) - Math.min(...low);
  return [...done, ...groups].flatMap((group) =>
    Math.min(span(group.map((c) => c.x0), group.map((c) => c.x1)), span(group.map((c) => c.y0), group.map((c) => c.y1))) < FLOOR_HOLE_MM ? [] : group.map((c) => c.ring));
}

export interface FloorHoles {
  /** The holes as convex pieces, each under its slab's id. */
  readonly holes: readonly PlanObstacle[];
  /** Slabs with a hole that couldn't be read. */
  readonly unread: readonly string[];
}

/**
 * The holes in a level's floors that no other floor there covers.
 * `planObstaclesInBand` reads what stands on a floor, not where the floor is missing: a check that says a way or a
 * place to stand is clear reads both. `topMm` is how high above the level the check looks: a hole in a slab wholly
 * above that is overhead. With `standing`, only the floors and cuts that stand in that phase. Reads the level's slabs,
 * not the whole model.
 */
export function floorHolesOnLevel(model: ModelState, levelId: string, topMm: number, standing?: PhaseStanding): FloorHoles {
  const floors = elementsOfKind(model.elements, "slab").flatMap((slab) => {
    if (!isLiveElement(slab) || slab.placement?.kind !== "area" || slab.placement.levelId !== levelId || standing?.of(slab) === "absent") return [];
    return [{ slab, outline: slab.placement.outline, cuts: planHostHoles(model.elements, slab, standing ?? null) }];
  });
  const overhead = (slab: Slab): boolean => !slabIsSloped(slab) && flatSlabTopOffsetMm(slab) - slab.thickness >= topMm;
  const unread = floors.flatMap(({ slab }) => inspectPlanRings(slab)?.problem && !overhead(slab) ? [slab.id] : []).sort();
  if (!floors.some((f) => f.cuts.length)) return { holes: [], unread };
  // A shared level ID does not put two slabs at the same height. Count only
  // flat support at the walking plane, and decompose it once per level.
  const supports = floors.flatMap(({ slab, outline, cuts }) => {
    if (slabIsSloped(slab) || Math.abs(flatSlabTopOffsetMm(slab)) > STEP_MM) return [];
    if (slabMaterialProblem(model.elements, slab)) return [];
    return [{ id: slab.id, pieces: areaConvexPieces(outline, cuts) }];
  });
  const holes = floors.flatMap(({ slab, cuts }) => {
    if (overhead(slab)) return [];
    return openCuts(cuts).flatMap((ring): PlanObstacle[] => {
      // Only the floor another slab really holds up closes the opening. What it leaves open stays an obstacle.
      const supported = supports.flatMap((s) => s.id === slab.id ? [] : s.pieces);
      // Keep the exposed pieces of a qualifying opening, even narrow strips
      // between supports. Decompose a concave opening even without a cover.
      return areaConvexPieces(ring, supported).map((outline): PlanObstacle => ({ id: slab.id, outline, grade: "exact" }));
    });
  });
  return { holes, unread };
}
