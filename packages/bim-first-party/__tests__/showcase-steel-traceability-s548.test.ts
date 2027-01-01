/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-548: the S-545 beam followed into its fabrication files and back. The tables are generated, so each ID on
 * them is looked for in a 3D model file made separately from the job the model keeps.
 */
import { buildSheetSceneFor, sheetProof } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { fabricationJobs, framePackage } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { showcaseSteelTraceRecords, STEEL_TRACE_JOB_NAME, STEEL_TRACE_SHEET } from "../src/seed/showcase-steel-traceability";

const model = createShowcaseDemoModel("showcase-s548");
const scene = buildSheetSceneFor(model, STEEL_TRACE_SHEET, { projectName: "Showcase" }), words = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));

describe("Showcase S-548: source to fabrication", () => {
  it("shows the drawings the thicker end plate changed, and keeps the others at their revision", () => {
    const { record } = showcaseSteelTraceRecords(model), last = new Map(record.sheets.map((s) => [s.number, s.rev]));
    expect(record.revisions.map((r) => r.revision)).toEqual(["A", "B"]);
    // The beam is cut shorter and its plates are thicker. Each column's drawing shows neither.
    expect([...last.values()].filter((rev) => rev === "B").length).toBeGreaterThan(0);
    expect([...last.values()].filter((rev) => rev === "A").length).toBeGreaterThan(0);
  });

  it("prints only Mutiny IDs that the 3D model file of the kept job has", () => {
    const job = fabricationJobs(model).jobs.find((j) => j.job === STEEL_TRACE_JOB_NAME);
    const made = withModelStatePacks(model, () => framePackage(model, { ...job?.request, output: "complete_job" }));
    if ("problems" in made) throw new Error(made.problems.join("\n"));
    const data = made.files.find((f) => f.name.endsWith(".ifc"))?.data, ifc = typeof data === "string" ? data : Buffer.from(data ?? []).toString("utf8");
    const ids = [...new Set(words.filter((w) => /^s545-[a-z0-9-]+([:/][a-z0-9./:-]+)?$/.test(w)))];
    expect(ids.length).toBeGreaterThan(8);
    expect(ids.filter((id) => !ifc.includes(`'${id}'`))).toEqual([]);
    expect(words).toEqual(expect.arrayContaining(["s545-beam", "IFCBEAM", "IFCPLATE", "IFCMECHANICALFASTENER", "IFCFASTENER", "IFCELEMENTASSEMBLY", "End plate 5/8 in"]));
  });

  it("prints on one sheet with nothing over anything else", () => {
    const proof = sheetProof(model, STEEL_TRACE_SHEET, { projectName: "Showcase" });
    expect(proof.counts).toMatchObject({ unit_leak: 0, viewport_overlap: 0, viewport_overhang: 0 });
  });
});
