// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { parseSunPoints, sunHours } from "@permitzip/bim-pack-architecture";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { SUN_HOURS_OPTIONS, SUN_HOURS_SHOWCASE_SHEET as SHEET } from "../src/seed/showcase-sun-hours";

describe("Showcase A-1160 sun hours", () => {
  const model = createShowcaseDemoModel();

  it("finds the north side shaded all day and the south side in the sun", () => {
    const read = sunHours(model, { date: SUN_HOURS_OPTIONS.date, places: parseSunPoints(SUN_HOURS_OPTIONS.points, SUN_HOURS_OPTIONS.levelId) ?? [] });
    if ("refused" in read) throw new Error(read.refused);
    const [north, inside, south] = read.places.map((p) => p.hours);
    expect(read.possibleHours).toBeGreaterThan(9);
    expect(south).toBeGreaterThan(6);
    expect(north).toBeLessThan(south ?? 0);
    expect(inside).toBeLessThan(south ?? 0);
  });

  it.each(["imperial", "metric"] as const)("prints in %s with nothing overlapping", (units) => {
    const switched = showcaseInUnits(model, units);
    expect(sceneToSvg(buildSheetSceneFor(switched, SHEET, { projectName: "Showcase" }))).toContain("B, in the room");
    expect(sheetProof(switched, SHEET).findings).toEqual([]);
  });
});
