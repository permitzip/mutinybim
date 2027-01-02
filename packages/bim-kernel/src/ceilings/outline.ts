import { areaRingsIssue } from "../placement/area-holes";
import { cleanOutline, outlineFault, SAME_CORNER_MM, type OutlineFault } from "../spaces/space-geometry";
import type { Vec2 } from "../types";

/**
 * The checks a ceiling's outline has to pass, in one place: the ceiling
 * commands refuse an outline that fails them, and the import leaves a product
 * whose outline fails them on the linked model. Each caller puts its own
 * words to the fault.
 */

export interface CheckedOutline<Fault extends string = OutlineFault> {
  /** The outline as a ceiling keeps it: repeated corners and a closing point dropped. */
  readonly outline: Vec2[];
  readonly fault: Fault | null;
}

/** A ceiling's outline as it is kept, and what stops it being one (crosses itself, covers almost nothing). */
export function checkCeilingOutline(points: readonly Vec2[]): CheckedOutline {
  const outline = cleanOutline(points);
  return { outline, fault: outlineFault(outline) };
}

export type HoleFault = OutlineFault | "outside";

/**
 * Check the stored rings as a set, for both commands and IFC. Once the ring
 * index rules out edge contact, one point establishes containment. Testing
 * every corner against the entire ceiling would repeat that work and still
 * miss a hole that crosses a notch between two corners.
 */
export function checkCeilingHoles(around: readonly Vec2[], cuts: readonly (readonly Vec2[])[]): {
  readonly holes: Vec2[][];
  readonly fault: HoleFault | null;
  readonly problem: string | null;
} {
  const holes: Vec2[][] = [];
  for (const cut of cuts) {
    const hole = cleanOutline(cut);
    // A cutout can be much smaller than the ceiling's minimum area.
    const fault = outlineFault(hole, SAME_CORNER_MM ** 2);
    if (fault) return { holes: [], fault, problem: null };
    holes.push(hole);
  }
  const issue = areaRingsIssue(around, holes);
  if (issue?.kind === "outside") return { holes: [], fault: "outside", problem: null };
  if (issue) return { holes: [], fault: null, problem: issue.message };
  return { holes, fault: null, problem: null };
}
