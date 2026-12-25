// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { reviewPlantSpread } from "@permitzip/bim-pack-civil";
import { createShowcaseDemoModel } from "../src/seed/showcase";

const FT = 304.8;

describe("Showcase C-104 mature spread", () => {
  const model = createShowcaseDemoModel();

  it("finds the buffer's overlapping spreads and the oaks over the parcel line, and prints the counts", () => {
    const review = reviewPlantSpread(model);
    if ("refused" in review) throw new Error(review.refused);
    // QR-1 and TO-1 stand 18 ft apart with radii 12.5 and 5 ft: clear. TO-1 and QR-2 are 16 ft apart: 1.5 ft over.
    const pair = (a: string, b: string) => review.overlaps.find((p) => p.a === a && p.b === b);
    expect(pair("plant-ev-1", "plant-tr-3")).toBeUndefined();
    expect(Math.abs((pair("plant-ev-1", "plant-tr-4")?.overlapMm ?? 0) - 1.5 * FT)).toBeLessThanOrEqual(1.5);
    // QR-5 stands 6 ft inside the west line (side 4) with a 12.5 ft radius.
    const crossing = review.boundary.crossings.find((c) => c.plantId === "plant-tr-7");
    expect(crossing).toMatchObject({ parcelId: "civil-parcel-1", standsInside: true, sides: [4] });
    expect(Math.abs((crossing?.beyondMm ?? 0) - 6.5 * FT)).toBeLessThanOrEqual(1.5);
    // The shrub masses stand for several plants each.
    expect(review.unassessed.filter((p) => p.reason === "several_plants").map((p) => p.plantId)).toEqual(expect.arrayContaining(["plant-sh-1", "plant-sh-2", "plant-sh-3"]));
    const note = JSON.stringify(model.elements["note-c104-plant-spread"]);
    expect(note).toContain(`${review.overlaps.length} pairs overlap`);
    expect(note).toContain("5 not assessed: one symbol");
    expect(note).toContain(`${review.boundary.crossings.length} reach over the parcel line`);
  });
});
