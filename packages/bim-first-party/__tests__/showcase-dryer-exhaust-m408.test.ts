// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { sheetProof } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { DRYER_EXHAUST_NOTE, DRYER_EXHAUST_SHEET, showcaseDryerExhaustResults } from "../src/seed/showcase-dryer-exhaust";

describe("Showcase M-408 dryer exhaust", () => {
  const model = createShowcaseDemoModel();

  it("fits one example length and not the other, from the same duct", () => {
    // Hand: riser 5 - 0.5, over 10 - 1, to the cap's collar 4 - 5/12 - 0.5, sleeve 8/12 = 17.25 ft straight.
    const straightFt = expect.closeTo(17.25, 2);
    expect(showcaseDryerExhaustResults(model)).toMatchObject([
      { status: "within_limit", straightFt, developedFt: expect.closeTo(25.25, 2), allowableFt: 40 },
      { status: "over_limit", straightFt, developedFt: expect.closeTo(21.25, 2), allowableFt: 20 },
    ]);
  });

  it("says the rules are examples and overlaps nothing", () => {
    const note = JSON.stringify(model.elements[DRYER_EXHAUST_NOTE]);
    expect(note).toContain("ARE EXAMPLE INPUTS");
    expect(note).toContain("21.25 FT, 20 FT ALLOWED. OVER THE LIMIT.");
    expect(sheetProof(model, DRYER_EXHAUST_SHEET).findings).toEqual([]);
  });
});
