// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { DEFAULT_SETTINGS, floorHolesOnLevel, measureRouteOfTravel, type ModelState, type Vec2 } from "../src";

const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** A 1 m square slab with these cuts, and whether a 300 mm wide route straight across its middle is clear. */
function across(...holes: Vec2[][]) {
  const outline = rect(0, 0, 1000, 1000), base = { version: 0, authoredRev: {} };
  const model = {
    modelId: "floor-holes", revision: 0, connections: [], settings: DEFAULT_SETTINGS,
    elements: {
      L1: { ...base, id: "L1", kind: "level", name: "Ground", elevationMm: 0 },
      slab: { ...base, id: "slab", kind: "slab", levelId: "L1", outline, thickness: 200, placement: { kind: "area", levelId: "L1", outline, holes } },
    },
  } as unknown as ModelState;
  return measureRouteOfTravel({ obstacles: floorHolesOnLevel(model, "L1", 2000).holes, route: [{ x: 100, y: 500 }, { x: 900, y: 500 }], widthMm: 300 }).status;
}

describe("floorHolesOnLevel", () => {
  it("gives small cuts that overlap, touch or chain the answer of the one hole they make", () => {
    expect(across(rect(300, 300, 600, 700))).toBe("blocked");
    expect(across(rect(300, 300, 599, 700), rect(301, 300, 600, 700))).toBe("blocked");
    expect(across(rect(301, 300, 600, 700), rect(300, 300, 599, 700))).toBe("blocked");
    expect(across(rect(300, 300, 450, 700), rect(450, 300, 600, 700))).toBe("blocked");
    // The one in the middle comes last, and joins the other two.
    expect(across(rect(300, 300, 400, 700), rect(500, 300, 600, 700), rect(390, 300, 510, 700))).toBe("blocked");
  });

  it("counts a small cut that meets a wide one, and one that lies inside another", () => {
    // Only the 100 mm notch reaches the route.
    expect(across(rect(300, 0, 700, 330), rect(450, 330, 550, 600))).toBe("blocked");
    expect(across(rect(300, 300, 700, 700), rect(450, 450, 550, 550))).toBe("blocked");
  });

  it("still passes cuts under 300 mm with floor between them, and ones that make less than 300 mm together", () => {
    expect(across(rect(300, 300, 449, 700), rect(451, 300, 600, 700))).toBe("clear");
    expect(across(rect(301, 300, 450, 700), rect(450, 300, 600, 700))).toBe("clear");
    expect(across(rect(300, 300, 599, 700), rect(310, 400, 500, 600))).toBe("clear");
  });
});
