/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/** Showcase P-168 (#448): leaders that end above their nozzles, each joined by a drop on its last leg. */
import { buildSheetSceneFor, commandSchema, executeCommand, lengthLabelText, sheetProof, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { NOZZLE_ELEVATION_SHOWCASE, NOZZLE_ELEVATION_SHOWCASE_SHEET, showcaseNozzleElevationRows } from "../src/seed/showcase-nozzle-elevation";

const model: ModelState = createShowcaseDemoModel("showcase-p168");

it("reads each leader's height, bends and join back from the model", () => {
  const rows = showcaseNozzleElevationRows(model);
  const inches = (mm: number) => `${Math.round((mm / 25.4) * 10) / 10}"`;
  expect(rows.map(({ leader, nozzle, ...rest }) => ({ ...rest, leader: inches(leader.mm), nozzle: inches(nozzle.mm) }))).toEqual([
    { mark: "DN-4", leader: '46.7"', nozzle: '11.8"', bends: "2 at 90°", joined: "Yes" },
    { mark: "DN-5", leader: '34.9"', nozzle: '11.8"', bends: "2 at 45°", joined: "Yes" },
  ]);
  const ours = (id: string) => NOZZLE_ELEVATION_SHOWCASE.some((n) => id.startsWith(n.id));
  expect(validateModel(model).filter((i) => i.elementIds.some(ours))).toEqual([]);
});

it("prints the recorded heights in the current model units after switching to metric", () => {
  const metric = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
  if (!metric.ok) throw new Error(metric.error.message);
  const rows = showcaseNozzleElevationRows(model);
  expect(rows.map((r) => lengthLabelText(r.nozzle, "metric"))).toEqual(["300 mm", "300 mm"]);
  for (const m of [model, metric.model]) {
    const sheet = buildSheetSceneFor(m, NOZZLE_ELEVATION_SHOWCASE_SHEET, { projectName: "Showcase" });
    expect(sheet.titleBlockFits?.some((fit) => fit.field === "sheet_title")).not.toBe(true);
    const proof = sheetProof(m, NOZZLE_ELEVATION_SHOWCASE_SHEET, { projectName: "Showcase" });
    expect(proof.findings.filter((f) => f.kind === "unit_leak" || f.kind === "viewport_overhang")).toEqual([]);
  }
});
