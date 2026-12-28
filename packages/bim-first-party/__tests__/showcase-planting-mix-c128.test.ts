// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { buildSheetSceneFor, draftElements, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { PLANTING_MIX_BED, PLANTING_MIX_SHEET as SHEET } from "../src/seed/showcase-planting-mix";

describe("Showcase C-128 mixed planting bed", () => {
  const model = createShowcaseDemoModel();

  it("plants every place, shared by weight", () => {
    // 4 ft apart, 2 ft in: 2 rows of 7 below the corner and 2 rows of 3 above it are 20.
    const marks = Object.values(model.elements).flatMap((el) => (el.kind === "part" && el.id.startsWith(`${PLANTING_MIX_BED}-mix-`) ? [el.mark] : []));
    expect(marks).toHaveLength(20);
    // 50 / 30 / 20 of 20.
    expect(["MX-1", "MX-2", "MX-3"].map((m) => marks.filter((x) => x === m).length)).toEqual([10, 6, 4]);
  });

  it("keeps the bed schedule tied to its plants when marks change", () => {
    const elements = draftElements(model.elements);
    for (const plant of Object.values(model.elements)) {
      if (plant.kind !== "part") continue;
      if (plant.id.startsWith(`${PLANTING_MIX_BED}-mix-`) && plant.mark === "MX-1") elements[plant.id] = { ...plant, mark: "GR-1" };
      if (plant.id === "plant-tr-1") elements[plant.id] = { ...plant, mark: "MX-99" };
    }
    const page = sceneToSvg(buildSheetSceneFor({ ...model, elements }, SHEET, { projectName: "Showcase" }));
    expect(page).toContain(">10 ea<");
    expect(page).not.toContain("MX-99");
  });

  it("prints with the schedule's counts and nothing overlapping", () => {
    const text = sceneToSvg(buildSheetSceneFor(model, SHEET, { projectName: "Showcase" }));
    for (const count of ["10", "6", "4"]) expect(text).toContain(`>${count} ea<`);
    expect(sheetProof(model, SHEET).findings).toEqual([]);
  });
});
