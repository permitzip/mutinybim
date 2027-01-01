/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { buildSheetSceneFor, renderFieldBlock, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { SHEAR_TAB_SHOWCASE_BLOCK, SHEAR_TAB_SHOWCASE_SHEET } from "../src/seed/showcase-shear-tab";

let model: ModelState;
beforeAll(() => {
  model = createShowcaseDemoModel("showcase-shear-tab");
}, 300_000);

describe("S-706 shear tab bolt bearing", () => {
  it("fails the thin tab on bearing, with eccentricity applied", () => {
    const item = model.elements[SHEAR_TAB_SHOWCASE_BLOCK];
    if (item?.kind !== "drawing_item" || item.shape !== "field_block" || !item.block) throw new Error("Missing the S-706 block.");
    const text = renderFieldBlock(model, item.block).text;
    // 0.75 x 1.388 x 19.03 = 19.81 kip, below Vu = 25.
    expect(text).toContain("19.81");
    expect(text).toContain("GOVERNS (FAIL)");
  });

  it("fits the sheet", () => {
    expect(model.elements[SHEAR_TAB_SHOWCASE_SHEET]).toMatchObject({ kind: "sheet", number: "S-706" });
    expect(sheetProof(model, SHEAR_TAB_SHOWCASE_SHEET).findings).toEqual([]);
    expect(sceneToSvg(buildSheetSceneFor(model, SHEAR_TAB_SHOWCASE_SHEET, { projectName: "Showcase" }))).toContain("SHEAR TAB CHECK");
  });
});
