// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { furnitureList, parseFurnitureLines } from "@permitzip/bim-pack-architecture";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { FURNITURE_LIST_OPTIONS, FURNITURE_LIST_SHOWCASE_SHEET as SHEET } from "../src/seed/showcase-furniture-list";

describe("Showcase A-1156 furniture list", () => {
  const model = createShowcaseDemoModel();

  it("finds the missing chair and the cabinet with no mark", () => {
    const read = furnitureList(model, { ids: FURNITURE_LIST_OPTIONS.ids.split(", "), expected: parseFurnitureLines(FURNITURE_LIST_OPTIONS.expected) ?? [] });
    if ("refused" in read) throw new Error(read.refused);
    expect(read.quantity).toBe(6);
    expect(read.problems.map((p) => p.problem).filter((p) => p !== "in_no_room")).toEqual(["no_mark", "counts_differ", "counts_differ"]);
  });

  it.each(["imperial", "metric"] as const)("prints in %s with nothing overlapping", (units) => {
    const switched = showcaseInUnits(model, units);
    expect(sceneToSvg(buildSheetSceneFor(switched, SHEET, { projectName: "Showcase" }))).toContain("The list has 4 of C-1");
    expect(sheetProof(switched, SHEET).findings).toEqual([]);
  });
});
