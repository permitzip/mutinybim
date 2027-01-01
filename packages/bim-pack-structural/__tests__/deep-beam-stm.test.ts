// SPDX-License-Identifier: Apache-2.0
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel/types";
import {
  DEEP_BEAM_STM_CALC,
  DEEP_BEAM_STM_CALC_ID,
  DEEP_BEAM_STM_CALC_VERSION,
  DEEP_BEAM_STM_EXAMPLE,
  DEEP_BEAM_STM_REFERENCES,
  DEEP_BEAM_STM_SHEET,
  DEEP_BEAM_STM_SHEET_ID,
  deepBeamStmInputSchema,
  deepBeamStmInputsFromOptions,
  deepBeamStmSheetOptions,
  deepBeamStmSheetSpec,
  evaluateDeepBeamStm,
  runDeepBeamStm,
} from "../src";

const EMPTY_MODEL: ModelState = {
  modelId: "deep-beam-stm-test",
  revision: 0 as Revision,
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

describe("struct.deep_beam_stm (ACI 318-19 Chapter 23 & §9.9)", () => {
  it("pins calc id, version, and 4 hand-worked reference cases with strictly alphabetic value keys", () => {
    expect(DEEP_BEAM_STM_CALC_ID).toBe("struct.deep_beam_stm");
    expect(DEEP_BEAM_STM_CALC_VERSION).toBe("1.0.0");
    expect(DEEP_BEAM_STM_CALC.info.id).toBe("struct.deep_beam_stm");
    expect(DEEP_BEAM_STM_CALC.info.version).toBe("1.0.0");
    expect(DEEP_BEAM_STM_REFERENCES).toHaveLength(4);
    expect(DEEP_BEAM_STM_REFERENCES.filter((r) => r.edge === true)).toHaveLength(1);

    const parsed = deepBeamStmInputSchema.parse(DEEP_BEAM_STM_EXAMPLE);
    const out = runDeepBeamStm(parsed);
    expect(out.detail.status).toBe("PASS");
    expect(out.detail.overallPass).toBe(true);
    for (const v of out.values) {
      expect(v.key).toMatch(/^[a-z_]+$/);
      expect(v.cite.length).toBeGreaterThan(0);
    }
  });

  it.each(DEEP_BEAM_STM_REFERENCES.map((c) => [c.label, c] as const))(
    "reference case matches hand calculation: %s",
    (_label, ref) => {
      const parsed = deepBeamStmInputSchema.parse(ref.inputs);
      const out = runDeepBeamStm(parsed);
      const byKey = new Map(out.values.map((v) => [v.key, v]));
      for (const [key, expected] of Object.entries(ref.expect)) {
        const actual = byKey.get(key);
        expect(actual).toBeDefined();
        if (typeof expected.value === "number" && "tol" in expected) {
          expect(typeof actual?.value).toBe("number");
          expect(Math.abs((actual?.value as number) - expected.value)).toBeLessThanOrEqual(expected.tol);
          if (expected.unit !== undefined) expect(actual?.unit).toBe(expected.unit);
        } else {
          expect(actual?.value).toBe(expected.value);
        }
      }
    },
  );

  it("evaluates Case 1 (commercial transfer girder 24x72 in) with exact ACI 318-19 values", () => {
    const parsed = deepBeamStmInputSchema.parse(DEEP_BEAM_STM_REFERENCES[0]!.inputs);
    const res = evaluateDeepBeamStm(parsed);
    expect(res.status).toBe("PASS");
    expect(res.overallPass).toBe(true);
    expect(res.isDeepBeam).toBe(true);
    expect(res.effectiveDepthIn).toBeCloseTo(66, 4);
    expect(res.leverArmIn).toBeCloseTo(60, 4);
    expect(res.strutAngleDeg).toBeCloseTo(45, 3);
    expect(res.strutAngleOk).toBe(true);
    expect(res.maxShearCapacityKips).toBeCloseTo(840.04, 1);
    expect(res.shearCapDc).toBeCloseTo(0.3571, 3);
    expect(res.diagonalStrutForceKips).toBeCloseTo(424.26, 1);
    expect(res.tensionTieForceKips).toBeCloseTo(300.0, 2);
    expect(res.betaS).toBe(0.75);
    expect(res.crackControlOk).toBe(true);
    expect(res.cccNode.governingDc).toBeCloseTo(0.3268, 3);
    expect(res.cctNode.governingDc).toBeCloseTo(0.4085, 3);
    expect(res.diagonalStrutCapacityKips).toBeCloseTo(973.69, 1);
    expect(res.diagonalStrutDc).toBeCloseTo(0.4357, 3);
    expect(res.requiredTieAreaIn2).toBeCloseTo(6.667, 2);
    expect(res.tensionTieDc).toBeCloseTo(0.5556, 3);
    expect(res.anchorageAvailableIn).toBeCloseTo(37.0, 2);
    expect(res.hookDevelopmentIn).toBeCloseTo(34.50, 2);
    expect(res.hooksRequired).toBe(true);
    expect(res.hookAnchorageOk).toBe(true);
    expect(res.anchorageMode).toBe("hooks_required_ok");
  });

  it("solves top CCC node height ws from horizontal equilibrium when top_node_height_in is omitted", () => {
    const { top_node_height_in: _omit, ...withoutWs } = DEEP_BEAM_STM_EXAMPLE;
    const parsed = deepBeamStmInputSchema.parse(withoutWs);
    const res = evaluateDeepBeamStm(parsed);
    expect(res.topNodeHeightSource).toBe("equilibrium");
    expect(res.equilibriumAchievable).toBe(true);
    expect(res.cccNode.backCapacityKips).toBeCloseTo(res.topStrutForceKips, 2);
    expect(res.cccNode.backDc).toBeCloseTo(1.0, 4);
    expect(res.status).toBe("PASS");
  });

  it("fails Case 2 on shallow strut angle (< 25 deg), overstressed CCT support bearing, and bottom tie", () => {
    const parsed = deepBeamStmInputSchema.parse(DEEP_BEAM_STM_REFERENCES[1]!.inputs);
    const out = runDeepBeamStm(parsed);
    expect(out.detail.status).toBe("FAIL");
    expect(out.detail.strutAngleDeg).toBeLessThan(25);
    expect(out.detail.strutAngleOk).toBe(false);
    expect(out.detail.cctNode.bearingDc).toBeGreaterThan(1);
    expect(out.detail.cctNode.ok).toBe(false);
    expect(out.detail.tensionTieOk).toBe(false);
    expect(out.detail.failedChecks).toEqual(expect.arrayContaining(["strut_angle", "cct_node", "tension_tie"]));
  });

  it("demonstrates beta_s drop from 0.75 to 0.40 when §23.5 crack-control grid is omitted (Case 3)", () => {
    const noGrid = deepBeamStmInputSchema.parse(DEEP_BEAM_STM_REFERENCES[2]!.inputs);
    const resFail = evaluateDeepBeamStm(noGrid);
    expect(resFail.crackControlOk).toBe(false);
    expect(resFail.betaS).toBeCloseTo(0.4, 4);
    expect(resFail.diagonalStrutOk).toBe(false);
    expect(resFail.diagonalStrutDc).toBeCloseTo(1.454, 2);
    expect(resFail.status).toBe("FAIL");

    const withGrid = deepBeamStmInputSchema.parse({
      ...(DEEP_BEAM_STM_REFERENCES[2]!.inputs as Record<string, unknown>),
      support_overhang_in: 32,
      vertical_bar_size: "#5",
      vertical_legs: 2,
      vertical_spacing_in: 10,
      horizontal_bar_size: "#5",
      horizontal_legs: 2,
      horizontal_spacing_in: 10,
    });
    const resPass = evaluateDeepBeamStm(withGrid);
    expect(resPass.crackControlOk).toBe(true);
    expect(resPass.betaS).toBeCloseTo(0.75, 4);
    expect(resPass.diagonalStrutOk).toBe(true);
    expect(resPass.diagonalStrutDc).toBeCloseTo(0.775, 2);
    expect(resPass.status).toBe("PASS");
  });

  it("fails Case 4 (edge) when Vu exceeds ACI 318-19 §9.9.2.1 maximum shear cap", () => {
    const parsed = deepBeamStmInputSchema.parse(DEEP_BEAM_STM_REFERENCES[3]!.inputs);
    const res = evaluateDeepBeamStm(parsed);
    expect(res.shearCapOk).toBe(false);
    expect(res.shearCapDc).toBeCloseTo(1.171, 2);
    expect(res.status).toBe("FAIL");
    expect(res.failedChecks).toContain("shear_cap");
  });

  it("supports twin symmetric loads, asymmetric single point loads, self-weight, and auto-suggested tie steel", () => {
    const twin = evaluateDeepBeamStm(
      deepBeamStmInputSchema.parse({
        width_in: 20,
        depth_in: 60,
        center_span_in: 180,
        shear_span_in: 54,
        load_configuration: "twin_symmetric",
        load_bearing_length_in: 18,
        support_bearing_length_in: 18,
        tie_centroid_from_bottom_in: 5,
        top_node_height_in: 10,
        fc_psi: 5000,
        factored_point_load_kips: 250,
        support_overhang_in: 24,
        include_self_weight: true,
        vertical_bar_size: "#5",
        vertical_spacing_in: 10,
        horizontal_bar_size: "#5",
        horizontal_spacing_in: 10,
      }),
    );
    expect(twin.selfWeightShearKips).toBeGreaterThan(0);
    expect(twin.designShearKips).toBeCloseTo(250 + twin.selfWeightShearKips, 2);
    expect(twin.effectiveLoadBearingLengthIn).toBe(18);
    expect(twin.tieSteelBasis).toBe("auto_suggested");
    expect(twin.tensionTieOk).toBe(true);
    expect(twin.status).toBe("PASS");

    const asym = evaluateDeepBeamStm(
      deepBeamStmInputSchema.parse({
        width_in: 24,
        depth_in: 72,
        left_shear_span_in: 48,
        right_shear_span_in: 96,
        load_configuration: "single_point",
        load_bearing_length_in: 24,
        support_bearing_length_in: 18,
        tie_centroid_from_bottom_in: 6,
        top_node_height_in: 12,
        fc_psi: 5000,
        factored_point_load_kips: 600,
        vertical_bar_size: "#5",
        vertical_spacing_in: 10,
        horizontal_bar_size: "#5",
        horizontal_spacing_in: 10,
        provided_tie_area_in2: 12,
      }),
    );
    expect(asym.governingEnd).toBe("left");
    expect(asym.leftReactionKips).toBeCloseTo(400, 2);
    expect(asym.rightReactionKips).toBeCloseTo(200, 2);
    expect(asym.governingShearSpanIn).toBe(48);
    expect(asym.effectiveLoadBearingLengthIn).toBeCloseTo(16, 2);
  });

  it("fails an otherwise adequate beam when neither straight nor hooked bars develop", () => {
    const out = runDeepBeamStm(deepBeamStmInputSchema.parse({
      ...DEEP_BEAM_STM_EXAMPLE, support_overhang_in: 0, support_bearing_length_in: 14, clear_span_in: 106,
    }));
    expect(out.detail.anchorageAvailableIn).toBeCloseTo(11);
    expect(out.detail.hookDevelopmentIn).toBeCloseTo(34.501);
    expect(out.detail.checks.tie_anchorage).toBeCloseTo(34.501 / 11);
    expect(out.detail.failedChecks).toEqual(["tie_anchorage"]);
    expect(out.detail.governingCheck).toBe("tie_anchorage");
    expect(out.detail.status).toBe("FAIL");
    expect(out.issues).toContainEqual(expect.objectContaining({ severity: "error", message: expect.stringMatching(/anchorage FAIL/) }));
  });

  it("distinguishes side cover from end cover and retains explicit hook dimensions on the sheet", () => {
    const inputs = { ...DEEP_BEAM_STM_EXAMPLE, support_overhang_in: 6 };
    const run = (d: object) => evaluateDeepBeamStm(deepBeamStmInputSchema.parse({ ...inputs, ...d }));
    expect(run({})).toMatchObject({ status: "FAIL", hookPsiR: 1.6, hookPsiO: 1.25 });
    expect(run({ hook_spacing_in: 7 })).toMatchObject({ hookPsiR: 1, hookPsiO: 1.25 });
    expect(run({ hook_side_cover_in: 7 })).toMatchObject({ hookPsiR: 1.6, hookPsiO: 1 });
    const options = deepBeamStmSheetOptions({ ...inputs, hook_spacing_in: 7, hook_side_cover_in: 7 });
    if ("refused" in options) throw new Error(options.refused);
    const read = deepBeamStmInputsFromOptions(options.options);
    if ("refused" in read) throw new Error(read.refused);
    const result = run(read.inputs);
    expect(result.hookDevelopmentIn).toBeCloseTo(17.25, 2);
    expect(result.status).toBe("PASS");
  });

  it.each([[45, 180], [180, 45]])("checks both load paths with spans %i and %i in", (a, b) => {
    const r = evaluateDeepBeamStm(deepBeamStmInputSchema.parse({
      ...DEEP_BEAM_STM_EXAMPLE, left_shear_span_in: a, right_shear_span_in: b, center_span_in: 225,
      clear_span_in: 207, shear_span_in: undefined, factored_point_load_kips: 450,
    }));
    const short = a < b ? r.sides.left : r.sides.right;
    const long = a < b ? r.sides.right : r.sides.left;
    expect(short.strutAngleDeg).toBeCloseTo(53.13);
    expect(long.strutAngleDeg).toBeCloseTo(18.435);
    expect(r.strutAngleDeg).toBe(long.strutAngleDeg);
    expect(short.cctNode.bearingDc).toBeCloseTo(360 / (0.75 * 0.85 * 0.8 * 5 * 24 * 18));
    expect(long.cctNode.bearingDc).toBeCloseTo(short.cctNode.bearingDc / 4);
    expect(long.effectiveLoadBearingLengthIn).toBeCloseTo(4.8);
    expect(long.cccNode.strutWidthIn).toBeCloseTo((12 * 3 + 4.8) / Math.sqrt(10));
    expect(r.diagonalStrutDc).toBe(Math.max(short.diagonalStrutDc, long.diagonalStrutDc));
    expect(r.failedChecks).toContain("strut_angle");
    expect(r.status).toBe("FAIL");
  });

  it("rejects invalid geometry and unknown sheet block options", () => {
    expect(() =>
      deepBeamStmInputSchema.parse({
        width_in: 24,
        depth_in: 72,
        load_bearing_length_in: 24,
        support_bearing_length_in: 18,
        tie_centroid_from_bottom_in: 6,
        fc_psi: 5000,
        factored_point_load_kips: 600,
      }),
    ).toThrow(/shear_span_in/);

    const bad = deepBeamStmInputsFromOptions({ width_in: 24, bogus_option: 123 });
    expect("refused" in bad).toBe(true);
  });

  it("builds, evaluates, and renders a pipe-free live calculation sheet block via CALC_SHEET_POINT", () => {
    const built = deepBeamStmSheetOptions(DEEP_BEAM_STM_EXAMPLE);
    if ("refused" in built) throw new Error(built.refused);
    const spec = DEEP_BEAM_STM_SHEET.build(EMPTY_MODEL, { options: built.options });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.template).toBe(DEEP_BEAM_STM_SHEET_ID);

    for (const sec of spec.sections ?? []) {
      for (const header of sec.headers) {
        expect(header).not.toContain("|");
        expect(header).not.toContain("\n");
      }
      for (const row of sec.rows) {
        for (const cell of row) {
          expect(cell).not.toContain("|");
          expect(cell).not.toContain("\n");
        }
      }
    }

    const directSpec = deepBeamStmSheetSpec({ options: built.options });
    if ("refused" in directSpec) throw new Error(directSpec.refused);
    const evaluated = evaluateCalcSheet({ elements: {} }, directSpec, { tables: { table: () => null }, limits: {} });
    if ("refused" in evaluated) throw new Error(evaluated.refused);
    expect(evaluated.values.shear_cap_ratio).toBeCloseTo(0.357, 2);
    expect(evaluated.values.strut_ratio).toBeCloseTo(0.436, 2);
    expect(evaluated.values.tie_ratio).toBeCloseTo(0.556, 2);

    const rendered = renderCalcSheet(directSpec, evaluated);
    expect(rendered.text).toContain("ACI 318-19");
    expect(rendered.text).toContain("PASS");
    expect(rendered.text).not.toMatch(/\{[a-z_]+\}/);
  });
});
