// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { sheetProof } from "@permitzip/bim-kernel";
import { measureIn } from "@permitzip/bim-units";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { COATING_NOTE, COATING_SHEET, showcaseCoating } from "../src/seed/showcase-coating-quantities";

describe("Showcase A-1115 coating quantities", () => {
  const model = createShowcaseDemoModel();
  const q = showcaseCoating(model);

  it("coats the two measured rooms from one container, where rounding each room would buy two", () => {
    const sqft = measureIn(q.area, "ft2");
    expect(sqft).toBeGreaterThan(400);
    expect(measureIn(q.requiredVolume, "gal")).toBeCloseTo((sqft * 2 * 1.1) / 250, 9);
    expect(q.areas).toHaveLength(2);
    expect(q.containers?.count).toBe(1);
  });

  it("prints the figures, says the inputs are examples, and overlaps nothing", () => {
    const note = JSON.stringify(model.elements[COATING_NOTE]);
    expect(note).toContain(`REQUIRED ${measureIn(q.requiredVolume, "gal").toFixed(2)} gal, NOT ROUNDED`);
    expect(note).toContain("EXAMPLE INPUTS, NOT PRODUCT DATA");
    expect(sheetProof(model, COATING_SHEET).findings).toEqual([]);
  });
});
