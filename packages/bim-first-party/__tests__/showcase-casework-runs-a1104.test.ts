// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { caseworkRuns } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SHOWCASE_CASEWORK_IDS } from "../src/seed/showcase-casework-runs";

describe("Showcase A-1104 casework runs", () => {
  it("joins the south wall's three cabinets, stops at the gap, keeps the upper apart, and prints it", () => {
    const model = createShowcaseDemoModel();
    const r = caseworkRuns(model.elements, { elementIds: SHOWCASE_CASEWORK_IDS });
    // Turned to face north, so the run goes from east to west.
    expect(r.runs.map((x) => [x.elementIds, x.lengthMm])).toEqual([
      [["a1104-base"], 1829], [["a1104-upper"], 1829], [["a1104-run-3", "a1104-run-2", "a1104-run-1"], 1828.8], [["a1104-run-4"], 609.6],
    ]);
    expect(r.gaps).toMatchObject([{ after: "a1104-run-4", before: "a1104-run-3" }]);
    expect(Math.abs((r.gaps[0]?.gapMm ?? 0) - 76.2)).toBeLessThanOrEqual(0.5);
    expect(r).toMatchObject({ joints: [], notMeasured: [] });
    const note = JSON.stringify(model.elements["note-a1104-casework-runs"]);
    expect(note).toContain("SOUTH WALL: 3 CABINETS MAKE ONE 6'-0\\\" RUN.");
    expect(note).toContain("IN 3 RUNS");
  });
});
