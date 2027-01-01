// SPDX-License-Identifier: Apache-2.0
import { withUpgradePolicy } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";
import { framePackage } from "../src/fabrication/frame-package";
import { frameSolids, type FabricationSolids } from "../src/fabrication/frame-solids";
import { DELETE_FABRICATION_JOB, DELETE_FABRICATION_JOB_COMMAND, fabricationJobs, saveFabricationJob, SAVE_FABRICATION_JOB_COMMAND } from "../src/fabrication/job-record";
import { SAVE_FABRICATION_ISSUE_COMMAND } from "../src/fabrication/issue-record";
import { BUILDING_JOB, GRIDS, steelFrame } from "./steel-frame-kit";

type Result = ReturnType<PackCommandDef["execute"]>;
const did = (r: Result): ModelState => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.model; };
const send = (def: PackCommandDef, m: ModelState, command: Parameters<PackCommandDef["execute"]>[1]): Result => withUpgradePolicy(() => true, () => def.execute(m, command, {}));
const save = (m: ModelState, job: string, request: Parameters<typeof saveFabricationJob>[1] = BUILDING_JOB): Result => send(SAVE_FABRICATION_JOB_COMMAND, m, saveFabricationJob(job, request));
const shown = (m: ModelState): FabricationSolids => { const [job] = fabricationJobs(m).jobs; const s = job ? frameSolids(m, job.request, { keptAs: job.job }) : { problems: ["no job"] }; if ("problems" in s) throw new Error(s.problems.join("\n")); return s; };
const plain = steelFrame({ more: GRIDS });

it("keeps a job by name, changes it, and takes it away", () => {
  const one = did(save(plain, "Frame 1", { ...BUILDING_JOB, output: "complete_job", issue: { revision: "A" } })), kept = fabricationJobs(one);
  expect(kept.damaged).toEqual([]);
  expect(kept.jobs.map((j) => j.job)).toEqual(["Frame 1"]);
  expect(Object.keys(kept.jobs[0]?.request ?? {})).not.toEqual(expect.arrayContaining(["output"]));
  const two = did(save(one, "Frame 1", { ...BUILDING_JOB, joints: [] }));
  expect(fabricationJobs(two).jobs).toHaveLength(1);
  expect(fabricationJobs(two).jobs[0]?.request.joints).toEqual([]);
  const gone = did(send(DELETE_FABRICATION_JOB_COMMAND, two, { type: DELETE_FABRICATION_JOB, id: kept.jobs[0]?.id }));
  expect(fabricationJobs(gone)).toEqual({ jobs: [], damaged: [] });
});

it("refuses a job that is no request, or is for steel the model does not have", () => {
  expect(save(plain, "Frame 1", { ...BUILDING_JOB, members: ["no-such-beam"] }).ok).toBe(false);
  expect(save(plain, "Frame 1", { ...BUILDING_JOB, joints: [{ beam: "f0", end: "middle", specification: "web" }] }).ok).toBe(false);
  expect(send(SAVE_FABRICATION_JOB_COMMAND, plain, { ...saveFabricationJob("Frame 1", BUILDING_JOB), id: "another" }).ok).toBe(false);
});

it("shows which steel changed since the last issue, and never the old steel as current", () => {
  const issue = { revision: "A", date: "2026-12-31", note: "First issue" };
  const made = framePackage(plain, { ...BUILDING_JOB, issue, keepAs: "Frame 1" });
  if ("problems" in made || !made.report.keep) throw new Error("no issue");
  const given = did(send(SAVE_FABRICATION_ISSUE_COMMAND, did(save(plain, "Frame 1")), made.report.keep));
  expect(shown(given).issue).toEqual({ revision: "A", outdated: [] });
  // The filler f0 becomes a W14X22 in the model. Nothing else is touched.
  const f0 = given.elements["f0"];
  if (f0?.kind !== "beam") throw new Error("no f0");
  const deeper = steelFrame({ more: GRIDS, values: { f0: { "struct.section": "W14X22" } } }).elements["f0"];
  if (!deeper) throw new Error("no f0");
  const edited: ModelState = { ...given, elements: { ...given.elements, f0: { ...deeper, version: f0.version + 1 } } }, now = shown(edited);
  expect(now.issue).toEqual({ revision: "A", outdated: ["f0"] });
  const files = (id: string) => now.solids.find((s) => s.id === id)?.facts.find((g) => g.title === "Drawings")?.rows.find((r) => r.label === "Files")?.value;
  expect(files("f0")).toMatch(/^Changed since revision A/);
  expect(files("f1")).toBe("As given out in revision A");
  expect(now.solids.find((s) => s.id === "f0")?.title).toContain("W14x22");
});
