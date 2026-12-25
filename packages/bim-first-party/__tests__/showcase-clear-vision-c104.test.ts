// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { reviewClearVision } from "@permitzip/bim-pack-civil";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SHOWCASE_CLEAR_VISION } from "../src/seed/showcase-clear-vision";

describe("Showcase C-104 clear-vision triangle", () => {
  it("finds the oak at the south-west lot corner, reads every body, and prints it", () => {
    const model = createShowcaseDemoModel();
    const review = reviewClearVision(model, SHOWCASE_CLEAR_VISION);
    if ("refused" in review) throw new Error(review.refused);
    expect(review.findings.map((f) => [f.mark, f.status, f.from])).toEqual([["QR-6", "may_intrude", "plant_size"]]);
    expect(review).toMatchObject({ unassessed: [], unread: [] });
    const note = JSON.stringify(model.elements["note-c104-clear-vision"]);
    expect(note).toContain("QR-6 may intrude, 2'-6\\\" to 8'-0\\\" above grade.");
    expect(note).toContain("Sample values, not a rule.");
  });
});
