/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-529: the S-528 pad footing study under an HSS8X8X1/2 column.
 * The workflow is the W's (model reader, Auto Design, in-place apply, stored
 * calc record, calc sheet); the plate uses DG1's HSS cantilevers and the
 * design wall is 0.93 × the nominal wall. Synthetic data.
 */
import { buildSheetSceneFor, sceneToSvg, sheetProof, unsupportedCharacters, type ModelState } from "@permitzip/bim-kernel";
import { padAssemblySheetSpec, padCalcRecordFor, padStaleOf, readAnchorAssembly } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed";
import { PAD_DESIGN_FOOTING, PAD_HSS_COLUMN, PAD_HSS_FOOTING, PAD_HSS_SHEET } from "../src/seed/showcase-pad-footing";

const model: ModelState = createShowcaseDemoModel("showcase-s529");

it("designs and applies a pad under the HSS column in place", () => {
  const ftg = model.elements[PAD_HSS_FOOTING] as unknown as { size: { x: number }; supports: string[]; values: Record<string, unknown> };
  expect(ftg.supports).toEqual([PAD_HSS_COLUMN]);
  expect(ftg.size.x).toBeGreaterThan(5 * 304.8);
  expect(ftg.values["mark"]).toBe("F529");
  expect(ftg.values["struct.pad_design_status"]).toBe("UNVERIFIED");
  const a = readAnchorAssembly(model.elements[String(ftg.values["struct.pad_design_anchor_assembly"])]!);
  expect(a?.columnId).toBe(PAD_HSS_COLUMN);
  expect(a?.rods?.length).toBe(4);
});

it("stores a current record that used the HSS plate method", () => {
  const record = padCalcRecordFor(model, PAD_HSS_FOOTING);
  expect(record?.status).toBe("UNVERIFIED");
  expect(record?.input).toMatchObject({ design_id: "F529-PAD", column: { section: "HSS8X8X1/2" } });
  const plate = record?.checks.find((c) => c.key === "plate_thickness");
  expect(plate?.methods).toEqual(["dg1_thickness_hss"]);
  expect(padStaleOf((id) => model.elements[id], PAD_HSS_FOOTING).stale).toBe(false);
});

it("prints S-529 with the HSS wording and no sheet findings beyond the W sheet's", () => {
  const page = sceneToSvg(buildSheetSceneFor(model, PAD_HSS_SHEET, { projectName: "Showcase" }));
  expect(page).toContain("PAD FOOTING F529");
  expect(page).toContain("Rods clear the column walls");
  expect(page).toContain("lambda.n' not used for a tube");
  expect(page).toContain("HSS8X8X1/2");
  const findings = sheetProof(model, PAD_HSS_SHEET, { projectName: "Showcase" }).findings.filter((f) => f.kind === "unit_leak" && f.source === "generated");
  expect(findings).toEqual([]);
});

it("prints every check row of S-528 and S-529 in characters the sheet font has", () => {
  for (const footing of [PAD_DESIGN_FOOTING, PAD_HSS_FOOTING]) {
    const spec = padAssemblySheetSpec(model, { subjectId: footing, options: {} });
    if ("refused" in spec) throw new Error(spec.refused);
    const text = (spec.sections ?? []).flatMap((sec) => sec.rows.flat()).join(" ");
    expect(unsupportedCharacters(text)).toEqual([]);
  }
});
