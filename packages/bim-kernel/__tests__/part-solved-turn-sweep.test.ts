/** @jest-environment node */
import { exampleFoldingLeaves, isPartModel3, partSweep, partTypeIssues, type PartTypeDefinition } from "../src";
import { apply, boxCorners } from "../src/part-model/resolve-2";

const sweep = { param: "fold_q", from: 0, to: 1, steps: 1 } as const;

function sliderCrank(): PartTypeDefinition {
  const def = exampleFoldingLeaves();
  const model = def.model;
  if (!model || !isPartModel3(model)) throw new Error("schema 3");
  return {
    ...def,
    positions: [
      { id: "start", name: "Start", role: "closed", envelopes: [], values: { fold_q: 0 } },
      { id: "travel", name: "Crank travel", role: "travel", envelopes: [], sweep },
    ],
    model: {
      ...model,
      joints: [
        { kind: "revolute", id: "crank", name: "Crank", parent: "ground", child: "first", axis: { at: { x: 0, y: 0, z: 0 }, along: "z" }, value: { formula: "89.8 + 0.4 * fold_q" } },
        { kind: "revolute", id: "hinge", name: "Hinge", parent: "first", child: "second", axis: { at: { x: 1000, y: 0, z: 0 }, along: "z" } },
      ],
      closures: [{
        kind: "on_line", id: "pin", name: "Slider pin",
        point: { body: "second", at: { x: 1000.1, y: 0, z: 0 } },
        line: { body: "ground", at: { x: 0, y: 999.9, z: 0 }, along: "x" },
        solve: { joints: ["hinge"], branch: 1 },
      }],
    },
  };
}

it("qualifies a slider-crank whose sampled box misses the body near dead centre", () => {
  const def = sliderCrank();
  expect(partTypeIssues(def)).toEqual([]);
  const coarse = partSweep(def, {}, sweep);
  if ("refusedAt" in coarse) throw new Error(coarse.why);
  const dense = partSweep(def, {}, { ...sweep, steps: 1000 });
  if ("refusedAt" in dense) throw new Error(dense.why);
  const sampled = coarse.bounds.byBody["second"]!;
  let minY = Infinity;
  for (const state of dense.states) {
    const body = state.bodies.find((b) => b.id === "second")!;
    for (const corner of body.drawnBounds.flatMap(boxCorners)) minY = Math.min(minY, apply(body.transform, corner)[1]);
  }
  // The crank moves only 0.4°, but the short link changes direction at the
  // middle. The second body's extension magnifies the excursion.
  expect(sampled.min[1] - minY).toBeGreaterThan(40);
  expect(coarse.bounds.min[1] - minY).toBeGreaterThan(40);
  expect(coarse.uncertified).toMatch(/Slider pin/);
  expect(coarse.reach?.min[1]).toBeLessThanOrEqual(minY);
});

it("certifies a translated equal-link mechanism through both tangencies", () => {
  const def = sliderCrank();
  const model = def.model;
  if (!model || !isPartModel3(model)) throw new Error("schema 3");
  const mechanism: PartTypeDefinition = {
    ...def,
    model: {
      ...model,
      joints: [
        { kind: "revolute", id: "driver", name: "Driver", parent: "ground", child: "first", axis: { at: { x: -80, y: 1700, z: 123 }, along: "x" }, value: { formula: "-90 + 180 * fold_q" } },
        { kind: "revolute", id: "link", name: "Link", parent: "first", child: "second", axis: { at: { x: 90, y: 1000, z: 123 }, along: "x" } },
      ],
      closures: [{
        kind: "on_line", id: "slider", name: "Slider",
        point: { body: "second", at: { x: 2100, y: 300, z: 123 } },
        line: { body: "ground", at: { x: 2100, y: 0, z: 123 }, along: "y" },
        solve: { joints: ["link"], branch: -1 },
      }],
    },
  };

  // The hinge's ±180° endpoint poses coincide. Its full travel is still 360°.
  expect(partSweep(mechanism, {}, sweep)).toMatchObject({ why: expect.stringMatching(/turns 360° in one step/) });
  const interval = { ...sweep, steps: 4 };
  const result = partSweep(mechanism, {}, interval);
  if ("refusedAt" in result) throw new Error(result.why);
  expect(result.uncertified).toBeUndefined();
  expect(result.states.map((s) => (((s.joints.find((j) => j.id === "link")!.value! % 360) + 540) % 360) - 180)).toEqual([-180, 90, 0, -90, -180]);
  expect(result.bounds.largestTurnDeg).toBe(90);

  const dense = partSweep(mechanism, {}, { ...sweep, steps: 400 });
  if ("refusedAt" in dense) throw new Error(dense.why);
  for (const state of dense.states) {
    for (const body of state.bodies) {
      const box = result.bounds.byBody[body.id]!;
      for (const corner of body.drawnBounds.flatMap(boxCorners)) {
        const point = apply(body.transform, corner);
        expect(point.every((v, i) => v >= box.min[i]! && v <= box.max[i]!)).toBe(true);
      }
    }
  }

});
