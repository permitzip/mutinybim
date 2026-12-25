/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/** Ridge, hip, valley, eave and rake lengths come from the roof's own faces, along the slope. */
import type { BimElement, Vec2 } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK, ROOF_KIND, roofEdgeTakeoff, type RoofEdgeSet } from "../src";

const SET = PackSet.create([ARCHITECTURE_PACK]);
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const roof = (id: string, fields: Record<string, unknown>): BimElement =>
  ({ id, kind: ROOF_KIND, version: 1, authoredRev: {}, partition: { level: "Roof", zone: "*", discipline: "architecture" }, levelId: "ROOF", outline: rect(0, 0, 10_000, 6000), thicknessMm: 250, baseOffsetMm: 0, ...fields }) as unknown as BimElement;
const takeoff = (elements: readonly BimElement[], ids?: readonly string[]) => withPackSet(SET, () => roofEdgeTakeoff(Object.fromEntries(elements.map((e) => [e.id, e])), ids));
function one(fields: Record<string, unknown>): RoofEdgeSet {
  const { roofs, notMeasured } = takeoff([roof("r", fields)]);
  expect(notMeasured).toEqual([]);
  const [set] = roofs;
  if (!set) throw new Error("not measured");
  return set;
}
const count = (set: RoofEdgeSet): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const e of set.edges) out[e.kind ?? e.reason ?? "?"] = (out[e.kind ?? e.reason ?? "?"] ?? 0) + 1;
  return out;
};
const north = { directionDeg: 90, rise: 0.5 };

describe("roof edges", () => {
  it("a gable has one ridge, two eaves and four rakes, the rakes measured up the slope", () => {
    const set = one({ form: "gable", slope: north });
    expect(count(set)).toEqual({ ridge: 1, eave: 2, rake: 4 });
    expect(set.totalsMm.ridge).toBeCloseTo(10_000, 6);
    expect(set.totalsMm.eave).toBeCloseTo(20_000, 6);
    // Each rake runs 3,000 mm in plan and rises 1,500.
    expect(set.totalsMm.rake).toBeCloseTo(4 * Math.hypot(3000, 1500), 6);
    expect(set.unclassifiedMm).toBe(0);
  });

  it("a hip has one ridge, four hips and four eaves; a square one has no ridge", () => {
    const set = one({ form: "hip", slope: north });
    expect(count(set)).toEqual({ ridge: 1, hip: 4, eave: 4 });
    expect(set.totalsMm.ridge).toBeCloseTo(4000, 6);
    expect(set.totalsMm.hip).toBeCloseTo(4 * Math.hypot(3000, 3000, 1500), 6);
    expect(set.totalsMm.eave).toBeCloseTo(32_000, 6);
    expect(count(one({ form: "hip", slope: north, outline: rect(0, 0, 6000, 6000) }))).toEqual({ hip: 4, eave: 4 });
  });

  it("a flat roof has only flat edges, a shed one eave, one high edge and two rakes", () => {
    const flat = one({ form: "flat" });
    expect(count(flat)).toEqual({ flat_edge: 4 });
    expect(flat.totalsMm.flat_edge).toBeCloseTo(32_000, 6);
    expect(count(one({ form: "shed", slope: north }))).toEqual({ eave: 1, high_edge: 1, rake: 2 });
  });

  it("an outside edge at an angle to the slope is left unclassified, at its true length", () => {
    const set = one({ form: "shed", slope: north, outline: [{ x: 0, y: 0 }, { x: 10_000, y: 0 }, { x: 10_000, y: 6000 }, { x: 4000, y: 6000 }] });
    expect(count(set)).toEqual({ eave: 1, high_edge: 1, rake: 1, skew_edge: 1 });
    expect(set.unclassifiedMm).toBeCloseTo(Math.hypot(4000, 6000, 3000), 6);
  });

  it("takes openings out of the edge they cross, and a clear one changes nothing", () => {
    // 1,000 mm of the ridge, and a notch 500 mm along the south eave.
    const set = one({ form: "gable", slope: north, holes: [rect(4000, 2500, 5000, 3500), rect(7000, 0, 7500, 800), rect(1000, 1000, 1500, 1500)] });
    expect(set.edges.find((e) => e.kind === "ridge")).toMatchObject({ lengthMm: 9000, planLengthMm: 9000, openingsMm: 1000 });
    expect(set.totalsMm.eave).toBeCloseTo(19_500, 6);
    expect(count(set)).toEqual({ ridge: 1, eave: 2, rake: 4 });
  });

  it("reads slope-zone boundaries: a valley, a ridge, a change of pitch and one plane", () => {
    const zone = (x0: number, x1: number, directionDeg: number, rise: number) => ({ outline: rect(x0, 0, x1, 6000), directionDeg, rise });
    const pair = (a: ReturnType<typeof zone>, b: ReturnType<typeof zone>) => one({ zones: [a, b] });
    const valley = pair(zone(0, 5000, 180, 0.02), zone(5000, 10_000, 0, 0.02));
    expect(count(valley)).toEqual({ valley: 1, rake: 4, high_edge: 2 });
    expect(valley.totalsMm.valley).toBeCloseTo(6000, 6);
    expect(count(pair(zone(0, 5000, 0, 0.02), zone(5000, 10_000, 180, 0.02)))).toMatchObject({ ridge: 1, eave: 2 });
    expect(count(pair(zone(0, 5000, 180, 0.02), zone(5000, 10_000, 0, 0)))).toMatchObject({ pitch_change: 1, flat_edge: 3 });
    // Each zone starts at the same height, so the longer one ends higher.
    expect(count(pair(zone(0, 4000, 0, 0.02), zone(4000, 10_000, 180, 0.02)))).toMatchObject({ step: 1, eave: 2 });
    expect(count(pair(zone(0, 5000, 0, 0), zone(5000, 10_000, 0, 0)))).toEqual({ flat_edge: 6 });
  });

  it("gives a step the same length whichever face comes first, in plan only", () => {
    // One zone rises along their shared line, the other is flat, and they part along it: 6,708 mm up one face, 6,000 on the other.
    const flat = { outline: rect(0, 0, 5000, 6000), directionDeg: 90, rise: 0 };
    const sloped = { outline: rect(5000, 0, 10_000, 6000), directionDeg: 90, rise: 0.5 };
    const holes = [rect(4500, 1000, 5500, 2000)];
    for (const zones of [[flat, sloped], [sloped, flat]]) {
      const set = one({ zones, holes });
      const steps = set.edges.filter((e) => e.reason === "step");
      expect(steps).toHaveLength(1);
      expect(steps[0]).toMatchObject({ kind: null, lengthMm: null, openingsMm: null });
      expect(steps[0]?.planLengthMm).toBeCloseTo(5000, 6);
      expect(set.stepPlanMm).toBeCloseTo(5000, 6);
      expect(set.unclassifiedMm).toBe(0);
      expect(set.totalsMm.rake).toBeCloseTo(Math.hypot(6000, 3000), 6);
    }
  });

  it("never invents a line between two roofs, but names the roof over the same plan", () => {
    const { roofs } = takeoff([roof("a", { form: "gable", slope: north }), roof("b", { form: "gable", slope: { directionDeg: 0, rise: 0.5 }, outline: rect(3000, -4000, 7000, 3000) }), roof("c", { outline: rect(50_000, 0, 60_000, 6000) })]);
    expect(roofs.map((r) => [r.roofId, r.roofsNearby, r.totalsMm.valley])).toEqual([["a", ["b"], 0], ["b", ["a"], 0], ["c", [], 0]]);
  });

  it("names what it can't measure and why", () => {
    const l = [{ x: 0, y: 0 }, { x: 10_000, y: 0 }, { x: 10_000, y: 3000 }, { x: 4000, y: 3000 }, { x: 4000, y: 6000 }, { x: 0, y: 6000 }];
    const wall = { id: "w", kind: "wall" } as unknown as BimElement;
    const { roofs, notMeasured } = takeoff([roof("ell", { form: "hip", slope: north, outline: l }), roof("no-slope", { form: "gable" }), roof("line", { outline: [{ x: 0, y: 0 }] }), wall], ["w", "gone", "ell", "no-slope", "line"]);
    expect(roofs).toEqual([]);
    expect(notMeasured).toEqual([
      { roofId: "ell", reason: "faces_miss_outline" },
      { roofId: "gone", reason: "not_found" },
      { roofId: "line", reason: "unreadable" },
      { roofId: "no-slope", reason: "no_slope" },
      { roofId: "w", reason: "not_a_roof" },
    ]);
  });
});
