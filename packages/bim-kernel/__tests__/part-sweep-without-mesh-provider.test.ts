/** @jest-environment node */

import { exampleFoldingLeaves, isPartModel3, partGeometryReady, partSweep, resolveDim, setPartMeshProvider } from "../src";
import { apply, boxCorners } from "../src/part-model/resolve-2";
import { resolvePartModel3 } from "../src/part-model/resolve-3";

it("bounds folding-part travel without a registered mesh provider", () => {
  setPartMeshProvider(null);
  expect(partGeometryReady()).toBe(false);

  const def = exampleFoldingLeaves();
  const result = partSweep(def, { leaf_width: 900 }, { param: "fold_q", from: 0, to: 1, steps: 32 });
  if ("refusedAt" in result) throw new Error(result.why);
  expect(result.states).toHaveLength(33);
  expect(result.states.every((state) => state.bodies.length > 0)).toBe(true);
  expect(Object.keys(result.bounds.byBody).sort()).toEqual(["first", "ground", "second"]);
  for (const bounds of Object.values(result.bounds.byBody)) {
    for (let axis = 0; axis < 3; axis++) {
      expect(Number.isFinite(bounds.min[axis])).toBe(true);
      expect(Number.isFinite(bounds.max[axis])).toBe(true);
      expect(bounds.min[axis]!).toBeLessThanOrEqual(bounds.max[axis]!);
    }
  }

  for (const state of result.states) {
    for (const body of state.bodies) {
      const bounds = result.bounds.byBody[body.id];
      expect(bounds).toBeDefined();
      for (const corner of body.drawnBounds.flatMap(boxCorners)) {
        const point = apply(body.transform, corner);
        for (let axis = 0; axis < 3; axis++) {
          expect(point[axis]!).toBeGreaterThanOrEqual(bounds!.min[axis]! - 1e-7);
          expect(point[axis]!).toBeLessThanOrEqual(bounds!.max[axis]! + 1e-7);
        }
      }
    }
  }

  // Resolve positions independently at values between the sweep's samples.
  // Their transformed corners must still fit the sweep envelope.
  const model = def.model;
  if (!model || !isPartModel3(model)) throw new Error("expected schema 3 folding door");
  const resolveAt = (fold_q: number) => resolvePartModel3(model, (dim) => resolveDim(def, { leaf_width: 900, fold_q }, dim));
  const flat = resolveAt(0);
  const folded = resolveAt(1);
  const flatBodies = flat.bodies;
  const foldedBodies = folded.bodies;
  if (!flatBodies?.length || !foldedBodies?.length) throw new Error("the folding door didn't resolve at both endpoints");
  expect(foldedBodies.length).toBe(flatBodies.length);
  const flatSecond = flatBodies.find((body) => body.id === "second");
  const foldedSecond = foldedBodies.find((body) => body.id === "second");
  if (!flatSecond || !foldedSecond) throw new Error("the folding door's second leaf didn't resolve");
  expect(foldedSecond.transform).not.toEqual(flatSecond.transform);

  for (const q of [1 / 64, 17 / 64, 31 / 64, 47 / 64, 63 / 64]) {
    const posed = resolveAt(q);
    const posedBodies = posed.bodies;
    if (!posedBodies?.length) throw new Error(`the folding door didn't resolve at q=${q}`);
    for (const body of posedBodies) {
      const bounds = result.bounds.byBody[body.id]!;
      for (const corner of body.drawnBounds.flatMap(boxCorners)) {
        const point = apply(body.transform, corner);
        for (let axis = 0; axis < 3; axis++) {
          expect(point[axis]!).toBeGreaterThanOrEqual(bounds.min[axis]! - 1e-7);
          expect(point[axis]!).toBeLessThanOrEqual(bounds.max[axis]! + 1e-7);
        }
      }
    }
  }
});
