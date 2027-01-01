/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-546: the frame a steel frame fabrication job reads. The sheet is live views of the model and draws no plate,
 * bolt, weld or provisional mark, and the job finds its 18 joints in the finished Showcase.
 */
import { asElementId, buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { exportTo } from "@permitzip/bim-kernel/formats";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { fabricationJobs, frameSolids } from "@permitzip/bim-pack-structural";
import { STEEL_FRAME_GRID_IDS, STEEL_FRAME_GROUP, STEEL_FRAME_IDS, STEEL_FRAME_SHEET, STEEL_PIECE_IDS } from "../src/seed/showcase-steel-frame-fabrication";
import { isShowcaseStudyGroup } from "../src/seed/showcase-takeoff";
import { BUILDING_JOB } from "../../bim-pack-structural/__tests__/steel-frame-kit";

const model = createShowcaseDemoModel("showcase-s546");

describe("Showcase S-546: the steel a frame fabrication job reads", () => {
  it("adds the 15 members, the eight other pieces and the grid lines, and nothing that stands for a connection", () => {
    const own = Object.values(model.elements).filter((el) => "groupId" in el && el.groupId === STEEL_FRAME_GROUP);
    expect(own.map((el) => String(el.id)).sort()).toEqual([...STEEL_FRAME_IDS, ...STEEL_PIECE_IDS, ...STEEL_FRAME_GRID_IDS].sort());
    // Kept out of the campus schedules, the takeoff and the CAD export.
    expect(isShowcaseStudyGroup(STEEL_FRAME_GROUP)).toBe(true);
    const drawn = Object.values(model.elements).filter((el) => "ownerId" in el && /s546/.test(String(el.ownerId)));
    expect(drawn.map((el) => String(el.id)).sort()).toEqual([...[...STEEL_FRAME_IDS, ...STEEL_PIECE_IDS].map((id) => `tag-${id}`), "note-s546-basis"].sort());
  });

  it("prints the marks, sections and grades from the model", () => {
    const scene = buildSheetSceneFor(model, STEEL_FRAME_SHEET, { projectName: "Showcase" }), labels = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    for (const mark of ["SF-C00", "SF-G1", "SF-B11", "SF-F0"]) expect(labels.filter((s) => s === mark)).toHaveLength(2);
    expect(labels).toEqual(expect.arrayContaining(["W18×35", "W12×26", "W10×33", "A992", `20'-0"`, `16'-0"`]));
    expect(sceneToSvg(scene).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).toContain("THIS SHEET DRAWS NONE");
    expect(sheetProof(model, STEEL_FRAME_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0, viewport_overlap: 0, viewport_overhang: 0 });
  });

  it("exports the whole job, with every joint found and ready", () => {
    const own = (id: string) => `s546-${id}`;
    const job = { ...BUILDING_JOB, output: "complete_job", members: BUILDING_JOB.members.map(own), joints: BUILDING_JOB.joints.map((j) => ({ ...j, beam: own(j.beam) })), bases: BUILDING_JOB.bases.map((b) => ({ ...b, column: own(b.column) })) };
    const made = withModelStatePacks(model, () => exportTo("struct.steel_frame_fabrication", { model, project: { id: "showcase", name: "Showcase" }, timeStamp: "2026-12-30T00:00:00Z", scope: { kind: "elements", ids: job.members.map(asElementId) }, options: { request1: JSON.stringify(job).match(/.{1,200}/g) ?? [] } }));
    expect(made.row).toMatchObject({ fileName: "NOT-FOR-FABRICATION_steel-frame.zip", counts: { drawings: 25, nc1: 11, bolts: 60, anchor_rods: 24, withheld: 0 } });
  });

  it("keeps its own job, which the 3D view works out whole, with every kind of joint", () => {
    const { jobs, damaged } = fabricationJobs(model), job = jobs.find((j) => j.job === "S-546 frame");
    expect([jobs.map((j) => j.job), damaged]).toEqual([["S-546 frame", "S-547 splices and tubes", "S-548 traced beam"], []]);
    const made = withModelStatePacks(model, () => frameSolids(model, job?.request, { keptAs: "S-546 frame" }));
    if ("problems" in made) throw new Error(made.problems.join("\n"));
    const count = (kind: string) => made.solids.filter((s) => s.kind === kind).length;
    expect([made.complete, made.open, made.withheld, made.issue]).toEqual([true, [], [], null]);
    // 2 end plates, 3 plates at each of 2 flange plate joints, 2 + 4 + 4 single plates, 4 pairs of angles, 6 base plates and 24 washers.
    expect([count("member"), count("plate"), count("anchor rod")]).toEqual([15, 2 + 6 + 10 + 8 + 30, 24]);
    // 8 at each end plate, 4 + 12 at each flange plate joint, 4 at each single plate to a flange, 3 at the other 8, and 3 + 6 at each pair of angles.
    expect(count("bolt")).toBe(16 + 32 + 8 + 24 + 36);
  });

  it("exports one drawing and one machine file for each other shape, read from its outline", () => {
    const job = { members: STEEL_PIECE_IDS, plainEnds: STEEL_PIECE_IDS, columnBases: "not_in_this_job", output: "complete_job", fabricator: BUILDING_JOB.fabricator };
    const made = withModelStatePacks(model, () => exportTo("struct.steel_frame_fabrication", { model, project: { id: "showcase", name: "Showcase" }, timeStamp: "2026-12-30T00:00:00Z", scope: { kind: "elements", ids: STEEL_PIECE_IDS.map(asElementId) }, options: { request1: JSON.stringify(job).match(/.{1,200}/g) ?? [] } }));
    expect(made.row).toMatchObject({ counts: { nc1: 8, bolts: 0, withheld: 0 } });
  });
});
