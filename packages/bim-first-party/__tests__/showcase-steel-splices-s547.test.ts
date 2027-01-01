/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-547: tube columns, a beam in two lengths and a column in two lengths. The sheet is live views of the steel, and the job
 * kept with it joins every end. Counts are worked by hand from the made-up designs.
 */
import { asElementId, buildSheetSceneFor, sheetProof } from "@permitzip/bim-kernel";
import { exportTo } from "@permitzip/bim-kernel/formats";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { fabricationJobs, frameSolids } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { STEEL_SPLICES_GRID_IDS, STEEL_SPLICES_GROUP, STEEL_SPLICES_IDS, STEEL_SPLICES_JOB_NAME, STEEL_SPLICES_SHEET } from "../src/seed/showcase-steel-splices";
import { isShowcaseStudyGroup } from "../src/seed/showcase-takeoff";

const model = createShowcaseDemoModel("showcase-s547"), request = fabricationJobs(model).jobs.find((j) => j.job === STEEL_SPLICES_JOB_NAME)?.request;
const exported = (job: unknown) => withModelStatePacks(model, () => exportTo("struct.steel_frame_fabrication", { model, project: { id: "showcase", name: "Showcase" }, timeStamp: "2026-12-31T00:00:00Z", scope: { kind: "elements", ids: STEEL_SPLICES_IDS.map(asElementId) }, options: { request1: JSON.stringify(job).match(/.{1,200}/g) ?? [] } }));

describe("Showcase S-547: steel splices and tube columns", () => {
  it("keeps its steel and grid lines in a group of their own, and draws no part that stands for a connection", () => {
    const own = Object.values(model.elements).filter((el) => "groupId" in el && el.groupId === STEEL_SPLICES_GROUP);
    expect(own.map((el) => String(el.id)).sort()).toEqual([...STEEL_SPLICES_IDS, ...STEEL_SPLICES_GRID_IDS].sort());
    expect(isShowcaseStudyGroup(STEEL_SPLICES_GROUP)).toBe(true);
    const drawn = Object.values(model.elements).filter((el) => "ownerId" in el && /s547/.test(String(el.ownerId)) && !String(el.id).startsWith("tag-"));
    expect(drawn.map((el) => String(el.id))).toEqual(["note-s547-basis"]);
  });

  it("prints the marks, sections and grades from the model, with nothing over anything else", () => {
    const labels = buildSheetSceneFor(model, STEEL_SPLICES_SHEET, { projectName: "Showcase" }).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    for (const mark of ["SP-G1", "SP-G2", "SP-W1"]) expect(labels.filter((s) => s === mark)).toHaveLength(3);
    for (const mark of ["SP-T00", "SP-T11", "SP-B0", "SP-W1U"]) expect(labels.filter((s) => s === mark)).toHaveLength(2);
    expect(labels).toEqual(expect.arrayContaining(["A500 Gr C", "A992", "W18×35", "W10×33"]));
    expect(labels.filter((s) => s === "HSS8X4X1/4")).toHaveLength(4);
    expect(sheetProof(model, STEEL_SPLICES_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0, viewport_overlap: 0, viewport_overhang: 0 });
  });

  it("keeps a job the 3D view works out whole, with plates on the tubes and both splices", () => {
    const made = withModelStatePacks(model, () => frameSolids(model, request, { keptAs: STEEL_SPLICES_JOB_NAME }));
    if ("problems" in made) throw new Error(made.problems.join("\n"));
    const count = (kind: string) => made.solids.filter((s) => s.kind === kind).length;
    expect([made.complete, made.open, made.withheld]).toEqual([true, [], []]);
    // 14 single plates, 2 flange and 2 web plates at each splice, 6 base plates and 24 washers.
    expect([count("member"), count("plate"), count("anchor rod")]).toEqual([15, 14 + 8 + 30, 24]);
    // 3 at 12 single plates and 4 at 2. The beam splice has 24 in its flanges and 16 in its web, the column splice 24 and 4.
    expect(count("bolt")).toBe(36 + 8 + 40 + 28);
  });

  it("refuses a job that renames a drawn tube without changing the member", () => {
    const changed = { ...(request as object), shapes: { members: { "s547-t00": "HSS6X6X3/8" } } };
    const made = withModelStatePacks(model, () => frameSolids(model, changed, {}));
    if ("problems" in made) throw new Error(made.problems.join("\n"));
    expect(made.complete).toBe(false);
    expect(JSON.stringify(made.withheld)).toContain("HSS8X4X1/4 in the model and HSS6X6X3/8 in the request");
  });

  it("exports the complete job", () => {
    expect(exported({ ...(request as object), output: "complete_job" }).row).toMatchObject({ counts: { bolts: 112, anchor_rods: 24, withheld: 0 } });
  });

  it("leaves out both lengths of a beam whose splice nobody stated", () => {
    const made = withModelStatePacks(model, () => frameSolids(model, { ...(request as object), splices: (request as { readonly splices?: readonly unknown[] } | undefined)?.splices?.slice(1) }, {}));
    if ("problems" in made) throw new Error(made.problems.join("\n"));
    expect(made.complete).toBe(false);
    expect(made.withheld.map((w) => w.id)).toEqual(expect.arrayContaining(["s547-g1", "s547-g2"]));
  });
});
