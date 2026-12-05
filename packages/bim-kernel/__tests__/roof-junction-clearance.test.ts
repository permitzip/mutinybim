// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { measureRoofJunctionClearance, SURFACE_FACE_POINT, type Vec2, type Wall } from "../src";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "../src/packs";
import { element, twoLevels } from "./a13a-fixtures";

const rectangle = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
];

function makeModel(outline = rectangle(-1000, -500, 8000, 1000), values = {}, offsetMm = 0,
                   path = { start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }) {
  const m = twoLevels();
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "roof", levelId: "L2", placement: { kind: "area", outline }, values });
  m.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
    placement: { kind: "line", ...path }, size: { thicknessMm: 200 },
    topSurface: { to: "roof", elementId: "roof", offsetMm } });
  const wall = element(m.head, "wall"), roof = element(m.head, "roof");
  if (wall.kind !== "wall") throw new Error("Expected a wall");
  return { elements: m.head.elements, wall, roof };
}

function fixture(...args: Parameters<typeof makeModel>) {
  const { elements, wall, roof } = makeModel(...args);
  return (saved: Partial<Wall> = {}) => measureRoofJunctionClearance(elements, { ...wall, ...saved }, roof);
}

describe("wall-to-roof clearance", () => {
  it("reports signed deviations from the saved offset", () => {
    const measure = fixture(undefined, {}, -150);
    expect(measure().low).toMatchObject({ stationMm: 0, wallTopMm: 3850, deltaMm: 0 });
    expect(measure({ height: 3750 }).high).toMatchObject({ stationMm: 0, wallTopMm: 3750, deltaMm: 100 });
    expect(measure({ height: 4000 }).low).toMatchObject({ stationMm: 0, wallTopMm: 4000, deltaMm: -150 });
  });

  it("finds the gable ridge at a station other than the wall midpoint", () => {
    const measure = fixture(undefined, {
      "architecture.roof_form": "gable", "architecture.slope_direction_deg": 0, "architecture.slope_rise": 0.5,
    });
    const { low, high } = measure({ height: 4000, bodyProfile: undefined });
    expect(low?.stationMm).toBe(0);
    expect(low?.deltaMm).toBeCloseTo(500);
    expect(high?.stationMm).toBeCloseTo(3500);
    expect(high?.deltaMm).toBeCloseTo(2250);
  });

  it("keeps an across-strip ridge on a rotated wall in either station direction", () => {
    const rotate = ({ x, y }: Vec2): Vec2 => ({ x: 10_000 + 0.6 * x - 0.8 * y, y: -20_000 + 0.8 * x + 0.6 * y });
    const outline = rectangle(-1000, -500, 8000, 1000).map(rotate);
    const values = { "architecture.roof_form": "gable", "architecture.slope_direction_deg": Math.atan2(4, 3) * 180 / Math.PI,
      "architecture.slope_rise": 0.5 };
    const a = rotate({ x: 0, y: 0 }), b = rotate({ x: 6000, y: 0 });
    const ridge = rotate({ x: 3500, y: 0 });
    for (const [start, end, station] of [[a, b, 3500], [b, a, 2500]] as const) {
      const { high } = fixture(outline, values, 0, { start, end })({ height: 4000, bodyProfile: undefined });
      expect(high?.stationMm).toBeCloseTo(station, 4);
      expect(high?.point.x).toBeCloseTo(ridge.x, 4);
      expect(high?.point.y).toBeCloseTo(ridge.y, 4);
      expect(high?.deltaMm).toBeCloseTo(2250, 4);
    }
  });

  it.each([-1, 1])("keeps the first covered point at wall side %i on an almost across-strip edge", (side) => {
    const outline = [{ x: 1500 + 0.01 * side, y: -1000 }, { x: 8000, y: -1000 }, { x: 8000, y: 1000 },
      { x: 1500 - 0.01 * side, y: 1000 }];
    const { high } = fixture(outline)({ height: 3900 });
    expect(high?.stationMm).toBeCloseTo(1499.999, 6);
    expect(high?.point.y).toBeCloseTo(100 * side, 5);
    expect(high?.deltaMm).toBeCloseTo(100);
  });

  it("keeps both limits at a repeated station in the stored wall profile", () => {
    const measure = fixture();
    const { low, high } = measure({ bodyProfile: [
      { atMm: 0, baseMm: 0, topMm: 4000 }, { atMm: 2500, baseMm: 0, topMm: 4100 },
      { atMm: 2500, baseMm: 0, topMm: 3800 }, { atMm: 6000, baseMm: 0, topMm: 4000 },
    ] });
    expect(low).toMatchObject({ stationMm: 2500, wallTopMm: 4100, deltaMm: -100 });
    expect(high).toMatchObject({ stationMm: 2500, wallTopMm: 3800, deltaMm: 200 });
  });

  it("prefers the binding axis, then the physically covered side when the axis is outside", () => {
    const slope = { "architecture.slope_direction_deg": 90, "architecture.slope_rise": 0.25 };
    const covered = fixture(undefined, slope)();
    expect(covered.low).toMatchObject({ point: { x: 0, y: 0 }, offAxis: false, deltaMm: 0 });
    expect(covered.high).toMatchObject({ point: { x: 0, y: 0 }, offAxis: false, deltaMm: 0 });

    const side = fixture(rectangle(-1000, 75, 8000, 1000), slope)({ height: 3900, bodyProfile: undefined });
    expect(side.high?.point).toEqual({ x: 0, y: 75 });
    expect(side.high?.offAxis).toBe(true);
    expect(side.high?.deltaMm).toBeCloseTo(100);
    expect(fixture(rectangle(-1000, 101, 8000, 1000), slope)()).toEqual({ low: null, high: null });
  });

  it("clips the native gable facets to a concave authored outline", () => {
    const notch = [
      { x: -1000, y: -500 }, { x: 3000, y: -500 }, { x: 3000, y: 400 }, { x: 4000, y: 400 },
      { x: 4000, y: -500 }, { x: 8000, y: -500 }, { x: 8000, y: 1000 }, { x: -1000, y: 1000 },
    ];
    const measure = fixture(notch, {
      "architecture.roof_form": "gable", "architecture.slope_direction_deg": 0, "architecture.slope_rise": 0.5,
    });
    const { high } = measure({ height: 4000, bodyProfile: undefined });
    expect(high?.stationMm).toBeCloseTo(3000);
    expect(high?.deltaMm).toBeCloseTo(2000);
  });

  it("ignores out-of-strip vertices without dropping parity at the interval midpoint", () => {
    const { elements, roof, wall } = makeModel();
    // The upper boundary includes a vertex at station 3000, the sole interval's sample.
    let outline = [{ x: -1000, y: -1000 }, { x: 7000, y: -1000 },
      ...Array.from({ length: 321 }, (_, i) => ({ x: 7000 - 25 * i, y: 1000 + (i % 2) * 10 }))];
    const faceAt = jest.fn(() => ({ top: 4200, underside: 4000 }));
    const planarFacets = jest.fn(() => [outline]);
    const pack = definePack({ id: "architecture", name: "Roof surface fixture", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
      contribute(SURFACE_FACE_POINT, [{ kind: roof.kind, role: "roof", label: "Roof", footprint: () => outline, planarFacets, faceAt }]),
    ]);
    const measure = () => measureRoofJunctionClearance(elements, wall, roof);
    withPackSet(PackSet.create([pack]), () => {
      expect(measure().high).toMatchObject({ stationMm: 0, deltaMm: 0 });
      expect(faceAt).toHaveBeenCalledTimes(2);

      // An outline whose bounding box misses the strip does not even request facets.
      outline = rectangle(-1000, 100.0000005, 8000, 1000);
      expect(measure()).toEqual({ low: null, high: null });
      expect(planarFacets).toHaveBeenCalledTimes(1);
      expect(faceAt).toHaveBeenCalledTimes(2);
    });
  });

  // Square hip roofs whose two ridge ends round a step apart (0.1 + 6000) or swapped (4 ft + 24 ft).
  it.each([[0.1, 6000], [1219.2, 7315.2]])("measures clearance for a wall parallel to the eave of a square hip roof at x %s", (x0, size) => {
    const values = { "architecture.roof_form": "hip", "architecture.slope_direction_deg": 0, "architecture.slope_rise": 0.5 };
    const path = { start: { x: x0 + 500, y: 100 }, end: { x: x0 + size - 500, y: 100 } };
    const { elements, wall, roof } = makeModel(rectangle(x0, 0, x0 + size, size), values, 0, path);
    expect(measureRoofJunctionClearance(elements, wall, roof)).toMatchObject({ low: { deltaMm: 0 }, high: { deltaMm: 0 } });
    const lowered = measureRoofJunctionClearance(elements, { ...wall, height: wall.height - 300, bodyProfile: undefined }, roof);
    expect(lowered.low?.deltaMm).toBeCloseTo(300);
    expect(lowered.high?.deltaMm).toBeCloseTo(300);
  });

  it("leaves a self-crossing authored roof with nonzero shoelace area unmeasured", () => {
    const bowTie = [{ x: -1000, y: -1000 }, { x: 7000, y: 1000 }, { x: -1000, y: 1000 }, { x: 5000, y: -1000 }];
    expect(fixture(bowTie)()).toEqual({ low: null, high: null });
  });
});
