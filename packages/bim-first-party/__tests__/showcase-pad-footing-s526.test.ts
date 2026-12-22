/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-526: a pad footing, base plate and four anchor rods designed by
 * struct.pad_footing_assembly and applied the way the editor's dialog does.
 * The footing keeps its id and supports, the calc record is in the model, the
 * sheet's calc block reads it with no input option, and the printed sheet
 * carries the checks' numbers. Synthetic data.
 */
import { buildSheetSceneFor, commandSchema, executeCommand, imperialUnitIn, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { designPadAssembly, padAssemblySheetSpec, padCalcRecordFor, padFootingAssemblyInputSchema, padStaleOf, readAnchorAssembly } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed";
import { PAD_DESIGN_COLUMN, PAD_DESIGN_FOOTING, PAD_DESIGN_INPUT, PAD_DESIGN_SHEET } from "../src/seed/showcase-pad-footing";

const model: ModelState = createShowcaseDemoModel("showcase-s526");

it("applies the design in place: the footing keeps its id and supports, a plate sits on it", () => {
  const ftg = model.elements[PAD_DESIGN_FOOTING] as unknown as { size: { x: number; y: number }; supports: string[]; values: Record<string, unknown> };
  expect(ftg.supports).toEqual([PAD_DESIGN_COLUMN]);
  expect(ftg.size.x).toBeGreaterThan(5 * 304.8);
  expect(ftg.values["mark"]).toBe("F526");
  expect(ftg.values["struct.pad_design_status"]).toBe("UNVERIFIED");
  const anchor = String(ftg.values["struct.pad_design_anchor_assembly"]);
  const a = readAnchorAssembly(model.elements[anchor]!);
  expect(a?.columnId).toBe(PAD_DESIGN_COLUMN);
  expect(a?.supportId).toBe(PAD_DESIGN_FOOTING);
  expect(a?.rods?.length).toBe(4);
});

it("stores the full calc record, current against the model", () => {
  const record = padCalcRecordFor(model, PAD_DESIGN_FOOTING);
  expect(record?.status).toBe("UNVERIFIED");
  expect(record?.input).toMatchObject({ design_id: "F526-PAD", soil: { allowable_bearing: 3000 } });
  expect(record?.checks.length).toBeGreaterThan(20);
  expect(padStaleOf((id) => model.elements[id], PAD_DESIGN_FOOTING).stale).toBe(false);
});

it("prints the calc sheet from the record with its numbers, and the sheet is clear", () => {
  const spec = padAssemblySheetSpec(model, { subjectId: PAD_DESIGN_FOOTING, options: {} });
  if ("refused" in spec) throw new Error(spec.refused);
  expect(spec.title).toContain("UNVERIFIED");
  expect(spec.title).not.toContain("STALE");
  const page = sceneToSvg(buildSheetSceneFor(model, PAD_DESIGN_SHEET, { projectName: "Showcase" }));
  expect(page).toContain("PAD FOOTING F526");
  expect(page).toContain("Two-way (punching) shear");
  expect(page).toMatch(/Vu [0-9.]+ kip vs phi Vc [0-9.]+ kip/);
  expect(page).toMatch(/kip/);
  expect(sheetProof(model, PAD_DESIGN_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

describe("check wording follows the model's unit system", () => {
  const metric = (() => {
    const r = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
    if (!r.ok) throw new Error(r.error.message);
    return r.model;
  })();

  it("every check has SI wording with no US unit in it, and its coefficients unchanged", () => {
    const detail = designPadAssembly(padFootingAssemblyInputSchema.parse(PAD_DESIGN_INPUT));
    for (const c of detail.checks) expect([c.key, imperialUnitIn(c.wordsMetric)]).toEqual([c.key, null]);
    const byKey = new Map(detail.checks.map((c) => [c.key, c]));
    // US wording is the equation as written: a 7/8 in. plate against the 0.820 in. DG1 thickness.
    expect(byKey.get("plate_thickness")?.words).toMatch(/X = 0\.214, λ = 0\.490, .* = 0\.820 in\. vs 0\.875 in\.$/);
    // SI wording converts the lengths and keeps X and λ (dimensionless) as they are.
    expect(byKey.get("plate_thickness")?.wordsMetric).toMatch(/^m = 85\.8 mm, n = 58\.8 mm, X = 0\.214, λ = 0\.490, λn' = 27\.4 mm; .* = 20\.8 mm vs 22\.2 mm$/);
    expect(byKey.get("shear_friction:U1")?.wordsMetric).toContain("0.65 × 0.40 × 747.3 kN = 194.3 kN");
    expect(byKey.get("footing.flexure_y")?.wordsMetric).toBe("Mu 168.7 kN·m vs φMn 234.4 kN·m");
    expect(byKey.get("plate_hole")?.wordsMetric).toBe("hole 33.3 mm vs 33.3 mm for a 19.1 mm rod (plate washer 50.8 mm × 6.4 mm)");
  });

  it("the imperial sheet prints US units and the metric sheet prints SI, with no unit leak", () => {
    const spec = padAssemblySheetSpec(metric, { subjectId: PAD_DESIGN_FOOTING, options: {} });
    if ("refused" in spec) throw new Error(spec.refused);
    const page = sceneToSvg(buildSheetSceneFor(metric, PAD_DESIGN_SHEET, { projectName: "Showcase" }));
    expect(page).toMatch(/Vu [0-9.,  ]+ kN vs phi Vc [0-9.,  ]+ kN/);
    const leaks = sheetProof(metric, PAD_DESIGN_SHEET, { projectName: "Showcase" }).findings.filter((f) => f.kind === "unit_leak" && f.source === "generated");
    expect(leaks.map((f) => f.message)).toEqual([]);
    const imperialPage = sceneToSvg(buildSheetSceneFor(model, PAD_DESIGN_SHEET, { projectName: "Showcase" }));
    expect(imperialPage).toContain("vs 0.875 in.");
  });
});
