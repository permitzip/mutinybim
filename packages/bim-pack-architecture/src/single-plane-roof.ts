// SPDX-License-Identifier: Apache-2.0
import { isLiveElement, kindRowOf, tiltedZ, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { convexBoundary, type PlanarPlate } from "@permitzip/bim-lint";
import { asRoof, roofPlane, type RoofRecord } from "./kinds";

/** Authored convex roof before cuts. Callers check for hosted voids and class overrides. */
export function singlePlaneRoof(elements: ModelState["elements"], el: BimElement): (PlanarPlate & { roof: RoofRecord }) | null {
  const roof = asRoof(el);
  if (!roof || !kindRowOf(el.kind)?.solid || !(roof.thicknessMm > 0) || roof.form === "gable" || roof.form === "hip") return null;
  // The tolerant renderer ignores unrecognised fields. A verifier must not flatten them.
  if ((roof.form === "shed" && !roof.slope?.rise) || (roof.form === "flat" && roof.slope?.rise)
    || ("form" in el && el.form !== undefined && !roof.form)
    || ("slope" in el && el.slope !== undefined && !roof.slope)
    || ("baseOffsetMm" in el && el.baseOffsetMm !== undefined && !Number.isFinite(el.baseOffsetMm))) return null;
  const level = elements[roof.levelId];
  const outline = roof.outline.length <= 64 && convexBoundary(roof.outline);
  if (!isLiveElement(level) || level.kind !== "level" || !Number.isFinite(level.elevationMm) || !outline) return null;
  const plane = roofPlane(roof);
  const tilt = plane ? { at: plane.low, rise: plane.rise } : undefined;
  const z0 = level.elevationMm + roof.baseOffsetMm;
  const z1 = z0 + roof.thicknessMm;
  if (!outline.every(p => Number.isFinite(tiltedZ(z0, tilt, p)) && Number.isFinite(tiltedZ(z1, tilt, p)))) return null;
  return { roof, outline, z0, z1, tilt };
}
