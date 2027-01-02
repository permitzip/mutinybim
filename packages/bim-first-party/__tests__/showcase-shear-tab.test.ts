/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { buildSheetSceneFor, renderFieldBlock, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { SHEAR_TAB_SHOWCASE_BLOCK, SHEAR_TAB_SHOWCASE_SHEET } from "../src/seed/showcase-shear-tab";

let model: ModelState;
beforeAll(() => {
  model = createShowcaseDemoModel("showcase-shear-tab");
}, 300_000);

describe("S-706 six-bolt shear tab", () => {
  it("fails on bolt shear with e = a", () => {
    const item = model.elements[SHEAR_TAB_SHOWCASE_BLOCK];
    if (item?.kind !== "drawing_item" || item.shape !== "field_block" || !item.block) throw new Error("Missing the S-706 block.");
    const text = renderFieldBlock(model, item.block).text;
    // C(e = 3) x 0.75 x 54 x 0.4418 = 89.2 kip, below Vu = 92.
    expect(text).toMatch(/89\.[12]/);
    expect(text).toContain("at e = 3 in");
    expect(text).toContain("GOVERNS (FAIL)");
  });

  it("fits the sheet", () => {
    expect(model.elements[SHEAR_TAB_SHOWCASE_SHEET]).toMatchObject({ kind: "sheet", number: "S-706" });
    expect(sheetProof(model, SHEAR_TAB_SHOWCASE_SHEET).findings).toEqual([]);
    expect(sceneToSvg(buildSheetSceneFor(model, SHEAR_TAB_SHOWCASE_SHEET, { projectName: "Showcase" }))).toContain("SHEAR TAB CHECK");
  });
});
