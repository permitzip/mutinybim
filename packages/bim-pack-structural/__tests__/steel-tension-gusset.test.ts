// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Unit tests for `struct.steel_tension_gusset` (AISC 360-22 Chapters D, E & J
 * + AISC Manual Part 9, LRFD) and its live calculation sheet block.
 */
import { asRevision, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import {
  STEEL_TENSION_GUSSET_CALC,
  STEEL_TENSION_GUSSET_CALC_ID,
  STEEL_TENSION_GUSSET_REFERENCES,
  STEEL_TENSION_GUSSET_SHEET,
  runSteelTensionGusset,
  steelTensionGussetInputSchema,
  steelTensionGussetInputsFromOptions,
  steelTensionGussetSheetOptions,
  steelTensionGussetSheetSpec,
  type SteelTensionGussetInput,
} from "../src";

const BOLTED_PASS: SteelTensionGussetInput = {
  connection_type: "bolted",
  tu_kip: 110,
  ag_in2: 5.72,
  t_brace_in: 0.375,
  x_bar_in: 1.13,
  fy_brace_ksi: 36,
  fu_brace_ksi: 58,
  length_ft: 16,
  r_min_in: 1.23,
  t_gusset_in: 0.5,
  fy_gusset_ksi: 50,
  fu_gusset_ksi: 65,
  d_bolt_in: 0.75,
  bolt_grade: "A325-N",
  n_shear_planes: 2,
  n_rows: 4,
  n_lines: 1,
  s_in: 3.0,
  le_in: 1.5,
  lv_in: 1.5,
};

const WELDED_PASS: SteelTensionGussetInput = {
  connection_type: "welded",
  tu_kip: 300,
  ag_in2: 9.74,
  t_brace_in: 0.465,
  x_bar_in: 1.5,
  fy_brace_ksi: 50,
  fu_brace_ksi: 62,
  t_gusset_in: 0.75,
  fy_gusset_ksi: 50,
  fu_gusset_ksi: 65,
  gusset_max_width_in: 20.0,
  weld_size_in: 0.3125,
  fexx_ksi: 70,
  weld_length_in: 14.0,
  n_weld_lines: 4,
  weld_width_in: 6.0,
  weld_sides: 2,
};

describe("struct.steel_tension_gusset — AISC 360-22 Ch. D, E & J", () => {
  it("runs all four pinned hand-worked reference cases directly through the calc definition", () => {
    expect(STEEL_TENSION_GUSSET_REFERENCES).toHaveLength(4);
    for (const ref of STEEL_TENSION_GUSSET_REFERENCES) {
      expect(ref.calc).toBe(STEEL_TENSION_GUSSET_CALC_ID);
      expect(ref.version).toBe(STEEL_TENSION_GUSSET_CALC.info.version);
      const parsed = steelTensionGussetInputSchema.parse(ref.inputs);
      const out = runSteelTensionGusset(parsed);
      const byKey = new Map(out.values.map((v) => [v.key, v]));
      for (const [key, exp] of Object.entries(ref.expect)) {
        const got = byKey.get(key);
        expect(got).toBeDefined();
        if (typeof exp.value === "number") {
          expect(typeof got?.value).toBe("number");
          const tol = "tol" in exp ? exp.tol : 0;
          expect(Math.abs((got?.value as number) - exp.value)).toBeLessThanOrEqual(tol);
          if ("unit" in exp) expect(got?.unit).toBe(exp.unit);
        } else {
          expect(got?.value).toBe(exp.value);
        }
      }
    }
  });

  it("evaluates Thornton gusset compression yielding (KL/r <= 25, §J4.4(a)) and elastic buckling (Eq. E3-3)", () => {
    // Stocky gusset: t_g = 0.75 in => r_g = 0.2165 in, K = 0.65, L_avg = 6.0 in => KL/r_g = 18.01 <= 25
    const stocky = runSteelTensionGusset(
      steelTensionGussetInputSchema.parse({
        ...BOLTED_PASS,
        t_gusset_in: 0.75,
        pu_comp_kip: 150,
        brace_pn_kip: { value: 60, source: "Illustrative member buckling capacity" },
        whitmore_buckling_length_in: 6.0,
        k_gusset: 0.65,
      }),
    );
    expect(stocky.detail.gussetBucklingRegime).toBe("yielding_j4_4a");
    expect(stocky.detail.gussetKlOverR).toBeCloseTo(18.013, 2);
    expect(stocky.detail.gussetFcrKsi).toBe(50);
    expect(stocky.detail.gussetCompPhiPnKip).toBeCloseTo(stocky.detail.gussetWhitmoreYieldPhiRnKip, 4);
    expect(stocky.detail.checks.find(c => c.id === "brace_compression")).toMatchObject({ phiRnKip: 54, demandKip: 150, passes: false });
    expect(stocky.detail.passes).toBe(false);
    expect(steelTensionGussetInputSchema.safeParse({ ...BOLTED_PASS, pu_comp_kip: 50, k_gusset: 0.65, whitmore_buckling_length_in: 6 }).success).toBe(false);

    // Slender gusset: t_g = 0.375 in => r_g = 0.10825 in, K = 1.2, L_avg = 16.0 in => KL/r_g = 177.36 > 4.71*sqrt(29000/50) = 113.43
    const slender = runSteelTensionGusset(
      steelTensionGussetInputSchema.parse({
        ...BOLTED_PASS,
        t_gusset_in: 0.375,
        pu_comp_kip: 50,
        brace_pn_kip: { value: 60, source: "Illustrative member buckling capacity" },
        whitmore_buckling_length_in: 16.0,
        k_gusset: 1.2,
      }),
    );
    expect(slender.detail.gussetBucklingRegime).toBe("elastic_buckling_e3_3");
    expect(slender.detail.gussetKlOverR).toBeCloseTo(177.36, 1);
    const expectedFe = (Math.PI * Math.PI * 29000) / ((slender.detail.gussetKlOverR ?? 1) ** 2);
    expect(slender.detail.gussetFcrKsi).toBeCloseTo(0.877 * expectedFe, 3);
    expect(slender.detail.passes).toBe(false);
  });

  it("applies AISC 360-22 Table D3.1 Case 4 for welded flat plate (x_bar = 0) and honors sourced u_override", () => {
    const flatBar = runSteelTensionGusset(
      steelTensionGussetInputSchema.parse({
        connection_type: "welded",
        tu_kip: 80,
        ag_in2: 3.0,
        t_brace_in: 0.5,
        x_bar_in: 0,
        fy_brace_ksi: 36,
        fu_brace_ksi: 58,
        t_gusset_in: 0.5,
        fy_gusset_ksi: 36,
        fu_gusset_ksi: 58,
        weld_size_in: 0.25,
        fexx_ksi: 70,
        weld_length_in: 9.0,
        n_weld_lines: 2,
        weld_width_in: 6.0,
      }),
    );
    // U = 3*9^2 / (3*9^2 + 6^2) = 243 / 279 = 0.870968
    expect(flatBar.detail.shearLagBasis).toBe("table_d3_1_case_4");
    expect(flatBar.detail.shearLagU).toBeCloseTo(243 / 279, 5);
    expect(flatBar.detail.gussetWeldShearPlanes).toBe(2);

    const overridden = runSteelTensionGusset(
      steelTensionGussetInputSchema.parse({
        ...BOLTED_PASS,
        u_override: { value: 0.8, source: "AISC 360-22 Table D3.1 Case 8 (4+ fasteners per line)" },
      }),
    );
    expect(overridden.detail.shearLagBasis).toBe("override");
    expect(overridden.detail.shearLagU).toBe(0.8);
  });

  it("supports explicit fnv_ksi, d_hole_in, u_bs = 0.5, gusset_lv_in, and single_edge_plane 2-line brace block shear", () => {
    const custom = runSteelTensionGusset(
      steelTensionGussetInputSchema.parse({
        connection_type: "bolted",
        tu_kip: 95,
        ag_in2: 4.75,
        t_brace_in: 0.5,
        x_bar_in: 1.2,
        fy_brace_ksi: 36,
        fu_brace_ksi: 58,
        u_bs: 0.5,
        brace_block_shear_mode: "single_edge_plane",
        t_gusset_in: 0.5,
        fy_gusset_ksi: 36,
        fu_gusset_ksi: 58,
        gusset_le_in: 2.0,
        d_bolt_in: 1.0,
        d_hole_in: 1.125,
        fnv_ksi: 54,
        n_shear_planes: 1,
        n_rows: 3,
        n_lines: 2,
        s_in: 3.0,
        g_in: 3.0,
        le_in: 1.75,
        lv_in: 1.75,
      }),
    );
    expect(custom.detail.dHoleIn).toBe(1.125);
    expect(custom.detail.dHoleEffIn).toBe(1.1875);
    expect(custom.detail.fnvKsi).toBe(54);
    expect(custom.detail.gussetBlockShearPhiRnKip).not.toBeNull();

    // Single-line gusset block shear when gusset_lv_in is supplied
    const withGussetEdge = runSteelTensionGusset(
      steelTensionGussetInputSchema.parse({
        ...BOLTED_PASS,
        gusset_lv_in: 2.0,
      }),
    );
    expect(withGussetEdge.detail.gussetBlockShearPhiRnKip).not.toBeNull();
  });

  it("emits §D1 warning when L/r > 300 without throwing", () => {
    const highSlender = runSteelTensionGusset(
      steelTensionGussetInputSchema.parse({
        ...BOLTED_PASS,
        length_ft: 32,
        r_min_in: 1.23,
      }),
    );
    expect(highSlender.detail.slendernessRatio).toBeCloseTo(312.2, 1);
    expect(highSlender.detail.slendernessOk).toBe(false);
    expect(highSlender.issues.some((i) => i.severity === "warning" && i.message.includes("300"))).toBe(true);
  });

  it("fails closed on invalid geometry, net area <= 0, missing mode fields, and cross-mode inputs", () => {
    const invalidCases: Array<[string, Record<string, unknown>]> = [
      ["non-positive tu_kip", { ...BOLTED_PASS, tu_kip: 0 }],
      ["Fu < Fy on brace", { ...BOLTED_PASS, fy_brace_ksi: 60, fu_brace_ksi: 50 }],
      ["Fu < Fy on gusset", { ...BOLTED_PASS, fy_gusset_ksi: 70, fu_gusset_ksi: 65 }],
      ["unpaired length_ft", { ...BOLTED_PASS, r_min_in: undefined }],
      ["net area <= 0", { ...BOLTED_PASS, ag_in2: 0.5 }],
      ["le_in <= d_hole/2", { ...BOLTED_PASS, le_in: 0.35 }],
      ["s_in <= d_hole_eff", { ...BOLTED_PASS, s_in: 0.85 }],
      ["x_bar >= l without u_override", { ...BOLTED_PASS, x_bar_in: 9.5 }],
      ["missing g_in for 2 bolt lines", { ...BOLTED_PASS, n_lines: 2 }],
      ["missing both bolt_grade and fnv_ksi", { ...BOLTED_PASS, bolt_grade: undefined }],
      ["both bolt_grade and fnv_ksi", { ...BOLTED_PASS, fnv_ksi: 54 }],
      ["welded field in bolted mode", { ...BOLTED_PASS, weld_size_in: 0.25 }],
      ["bolted field in welded mode", { ...WELDED_PASS, d_bolt_in: 0.75 }],
      ["missing weld_length_in in welded mode", { ...WELDED_PASS, weld_length_in: undefined }],
      ["pu_comp_kip > 0 without k_gusset", { ...BOLTED_PASS, pu_comp_kip: 50, whitmore_buckling_length_in: 12 }],
      ["pu_comp_kip > 0 without buckling length", { ...BOLTED_PASS, pu_comp_kip: 50, k_gusset: 0.65 }],
      ["both whitmore_buckling_length_in and thornton_l1/l2/l3", { ...BOLTED_PASS, pu_comp_kip: 50, k_gusset: 0.65, whitmore_buckling_length_in: 12, thornton_l1_in: 10, thornton_l2_in: 12, thornton_l3_in: 14 }],
      ["partial thornton lengths", { ...BOLTED_PASS, pu_comp_kip: 50, k_gusset: 0.65, thornton_l1_in: 10, thornton_l2_in: 12 }],
      ["single bolt row (l = 0)", { ...BOLTED_PASS, n_rows: 1 }],
    ];
    for (const [label, bad] of invalidCases) {
      const parsed = steelTensionGussetInputSchema.safeParse(bad);
      expect({ label, success: parsed.success }).toEqual({ label, success: false });
    }
  });

  it("builds live calc sheet blocks matching the solver and refuses unknown options", () => {
    const model: ModelState = {
      modelId: "test-tension-gusset",
      revision: asRevision(0),
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    };
    const opts = steelTensionGussetSheetOptions(BOLTED_PASS, "BR-1");
    const spec = STEEL_TENSION_GUSSET_SHEET.build(model, { options: opts });
    expect("refused" in spec).toBe(false);
    if ("refused" in spec) return;

    expect(spec.template).toBe(STEEL_TENSION_GUSSET_CALC_ID);
    expect(spec.title).toContain("BR-1");
    expect(spec.sections?.length).toBe(2);
    // Ensure zero raw pipe characters in printable sheet rows/titles/citations
    const serialized = JSON.stringify(spec);
    expect(serialized).not.toContain("|");

    // Verify full evaluation & rendering through the real calc-sheets engine
    const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
    expect("refused" in ev).toBe(false);
    if (!("refused" in ev)) {
      const rendered = renderCalcSheet(spec, ev);
      expect(rendered.text).toContain("PASS");
      expect(rendered.text).toContain("Brace tensile yielding");
    }

    // Verify exact parity with direct solver
    const direct = runSteelTensionGusset(steelTensionGussetInputSchema.parse(BOLTED_PASS)).detail;
    const dcrInput = spec.inputs.find((row) => row.key === "governing_dcr");
    expect(dcrInput?.bind.from === "typed" ? dcrInput.bind.value : null).toBeCloseTo(direct.governingDcr, 8);

    // Welded sheet block + u_override round-trip
    const weldedOpts = steelTensionGussetSheetOptions({
      ...WELDED_PASS,
      u_override: { value: 0.9, source: "AISC Table D3.1 Case 6" },
    });
    const weldedSpec = steelTensionGussetSheetSpec({ options: weldedOpts });
    expect("refused" in weldedSpec).toBe(false);

    // Unknown option is refused
    const bad = steelTensionGussetInputsFromOptions({ ...opts, unknown_key: 123 });
    expect("refused" in bad).toBe(true);
  });
});
