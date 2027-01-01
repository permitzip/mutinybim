/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { unsupportedCharacters } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, runPackCalc } from "@permitzip/bim-pack";
import { convert } from "@permitzip/bim-units";
import {
  STEEL_PROPERTY_BY_KEY,
  STRUCTURAL_PACK,
  W_COLUMN_EXAMPLE,
  W_COLUMN_REFERENCES,
  W_COLUMN_SHEET,
  W_COLUMN_SHEET_ID,
  W_COLUMN_STRENGTH_CALC,
  W_COLUMN_STRENGTH_CALC_ID,
  W_COLUMN_STRENGTH_CALC_VERSION,
  recordSteelPropertyVerification,
  steelCatalogueToLookupTable,
  wColumnInputsFromOptions,
  wColumnSheetOptions,
  wColumnSheetSpec,
  type SteelCatalogueFile,
  type SteelPropertyKey,
  type WColumnStrengthResult,
} from "../src";

const SET = PackSet.create([STRUCTURAL_PACK]);

const W14X90 = {
  designation: "W14X90",
  source: "AISC 16th Ed., Table 1-1 (test fixture)",
  a_in2: 26.5,
  d_in: 14.0,
  bf_in: 14.5,
  tf_in: 0.71,
  tw_in: 0.44,
  bf_2tf: 10.2,
  h_tw: 25.9,
  ix_in4: 999,
  iy_in4: 362,
  rx_in: 6.14,
  ry_in: 3.7,
  sx_in3: 143,
  sy_in3: 49.9,
  zx_in3: 157,
  zy_in3: 75.6,
  j_in4: 4.06,
  cw_in6: 16000,
  rts_in: 4.11,
  ho_in: 13.3,
};

function runCalc(inputs: unknown) {
  return runPackCalc(SET, { calc: W_COLUMN_STRENGTH_CALC_ID, inputs });
}

function mustRun(inputs: unknown): { readonly detail: WColumnStrengthResult; readonly run: Extract<ReturnType<typeof runCalc>, { ok: true }>["run"] } {
  const res = runCalc(inputs);
  if (!res.ok) throw new Error(res.reason);
  return { detail: res.run.detail as WColumnStrengthResult, run: res.run };
}

function metricSourceValue(key: SteelPropertyKey, value: number): string {
  const property = STEEL_PROPERTY_BY_KEY.get(key);
  if (!property) throw new Error(`Unknown property ${key}`);
  if (property.metric) {
    const converted = convert(value, property.unit as never, property.metric.unit as never);
    return Number((converted / property.metric.scale).toPrecision(3)).toString();
  }
  return Number((convert(value, "plf", "N/m") / 9.80665).toPrecision(3)).toString();
}

function makeCatalogueTable(designation: string, properties: Partial<Record<SteelPropertyKey, number>>) {
  const values = Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, String(v)]));
  const metricValues = Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, metricSourceValue(k as SteelPropertyKey, v as number)]));
  let file: SteelCatalogueFile = {
    format: "mutinybim.steel-shapes",
    version: 3,
    source: { publication: "Synthetic column test catalogue", release: "test-only", consistentWith: "synthetic unit test" },
    shapes: [{
      type: "W",
      manual: designation,
      edi: designation,
      metricManual: `${designation}-METRIC`,
      metricEdi: `${designation}-METRIC`,
      specialNote: "F",
      values,
      metricValues,
      propertyVerification: {},
      legacyPropertyVerification: {},
    }],
  };
  for (const key of Object.keys(values) as SteelPropertyKey[]) {
    file = recordSteelPropertyVerification(file, designation, key, {
      method: "independent_calculation",
      reference: "Unit test fixture",
      location: `${designation} ${key}`,
      checkedBy: "Unit test",
      checkedAt: "2026-01-01T00:00:00.000Z",
    });
  }
  return steelCatalogueToLookupTable(file);
}

describe("struct.w_column_strength registration and hand-worked reference cases", () => {
  it("registers on CALC_POINT and CALC_SHEET_POINT with pinned reference cases", () => {
    expect(W_COLUMN_STRENGTH_CALC.info).toMatchObject({
      id: W_COLUMN_STRENGTH_CALC_ID,
      version: W_COLUMN_STRENGTH_CALC_VERSION,
      domain: "struct",
      needsModel: false,
    });
    expect(W_COLUMN_REFERENCES.length).toBeGreaterThanOrEqual(4);
    for (const ref of W_COLUMN_REFERENCES) {
      expect(ref.version).toBe(W_COLUMN_STRENGTH_CALC_VERSION);
      expect(ref.calc).toBe(W_COLUMN_STRENGTH_CALC_ID);
    }
    expect(W_COLUMN_SHEET.id).toBe(W_COLUMN_SHEET_ID);
  });

  it("runs the built-in example cleanly", () => {
    const { detail } = mustRun(W_COLUMN_EXAMPLE);
    expect(detail.passes).toBe(true);
    expect(detail.interactionEquation).toBe("H1-1a");
    expect(detail.pcKip).toBeCloseTo(1025.63, 1);
  });

  it.each(W_COLUMN_REFERENCES.map((c) => [c.label, c] as const))("reference case: %s", (_label, ref) => {
    const { run } = mustRun(ref.inputs);
    for (const [key, expected] of Object.entries(ref.expect)) {
      const actual = run.values.find((v) => v.key === key);
      expect(actual).toBeDefined();
      if (typeof expected.value === "number") {
        expect(typeof actual?.value).toBe("number");
        const tol = "tol" in expected ? expected.tol : 0;
        expect(Math.abs((actual!.value as number) - expected.value)).toBeLessThanOrEqual(tol);
        expect(actual?.unit).toBe(expected.unit);
      } else {
        expect(actual?.value).toBe(expected.value);
      }
    }
  });
});

describe("AISC 360-22 Chapter E & H1-1 mechanics", () => {
  it("switches from inelastic (Eq. E3-2) to elastic (Eq. E3-3) across Fy/Fe = 2.25", () => {
    const inelastic = mustRun({ design_basis: "LRFD", section: W14X90, fy_ksi: 50, lx_ft: 14, ly_ft: 14, pr_kip: 500 }).detail;
    const elastic = mustRun({ design_basis: "LRFD", section: W14X90, fy_ksi: 50, lx_ft: 40, ly_ft: 40, pr_kip: 200 }).detail;
    expect(inelastic.fyOverFe).toBeLessThanOrEqual(2.25);
    expect(inelastic.bucklingRegime).toBe("inelastic");
    expect(elastic.fyOverFe).toBeGreaterThan(2.25);
    expect(elastic.bucklingRegime).toBe("elastic");
    expect(elastic.fcrKsi).toBeCloseTo(0.877 * elastic.feKsi, 6);
  });

  it("identifies strong_axis_x, weak_axis_y, and torsional_z governing buckling modes", () => {
    // Weak-axis braced closely -> strong axis governs
    const strong = mustRun({ design_basis: "LRFD", section: W14X90, fy_ksi: 50, lx_ft: 30, ly_ft: 8, lz_ft: 8, pr_kip: 500 }).detail;
    expect(strong.governingBucklingMode).toBe("strong_axis_x");
    expect(strong.feKsi).toBeCloseTo(strong.feXKsi, 6);

    // Equal unbraced lengths -> weak axis governs
    const weak = mustRun({ design_basis: "LRFD", section: W14X90, fy_ksi: 50, lx_ft: 14, ly_ft: 14, lz_ft: 14, pr_kip: 500 }).detail;
    expect(weak.governingBucklingMode).toBe("weak_axis_y");

    // Long torsional unbraced length with braced flexural axes -> torsional_z governs (Eq. E4-2)
    const torsional = mustRun({ design_basis: "LRFD", section: W14X90, fy_ksi: 50, lx_ft: 8, ly_ft: 8, lz_ft: 35, pr_kip: 500 }).detail;
    expect(torsional.governingBucklingMode).toBe("torsional_z");
    expect(torsional.feKsi).toBeCloseTo(torsional.feZKsi, 6);
  });

  it("reduces effective area Ae per Section E7 for slender flange and slender web elements", () => {
    // Slender flange: bf/(2tf) = 20 > lambda_rf = 13.49
    const slenderFlangeSec = {
      ...W14X90,
      designation: "CUSTOM-SLENDER-F",
      bf_in: 20,
      tf_in: 0.5,
      bf_2tf: 20,
    };
    const { detail, run } = mustRun({ design_basis: "LRFD", section: slenderFlangeSec, fy_ksi: 50, lx_ft: 10, ly_ft: 10, pr_kip: 500 });
    expect(detail.localStability.flangeClass).toBe("slender");
    expect(detail.localStability.slenderApplied).toBe(true);
    expect(detail.localStability.aeIn2).toBeLessThan(detail.localStability.agIn2);
    expect(detail.localStability.felFlangeKsi).not.toBeNull();
    expect(detail.pnKip).toBeCloseTo(detail.fcrKsi * detail.localStability.aeIn2, 6);
    expect(run.issues.some((i) => i.message.includes("Section E7"))).toBe(true);
  });

  it("switches between Eq. H1-1a (Pr/Pc >= 0.2) and Eq. H1-1b (Pr/Pc < 0.2) in both LRFD and ASD", () => {
    const lrfdHigh = mustRun({ design_basis: "LRFD", section: W14X90, lx_ft: 14, ly_ft: 14, pr_kip: 400, mux_kip_ft: 200, muy_kip_ft: 50 }).detail;
    expect(lrfdHigh.axialRatio).toBeGreaterThanOrEqual(0.2);
    expect(lrfdHigh.interactionEquation).toBe("H1-1a");

    const lrfdLow = mustRun({ design_basis: "LRFD", section: W14X90, lx_ft: 14, ly_ft: 14, pr_kip: 150, mux_kip_ft: 200, muy_kip_ft: 50 }).detail;
    expect(lrfdLow.axialRatio).toBeLessThan(0.2);
    expect(lrfdLow.interactionEquation).toBe("H1-1b");

    const asdFail = mustRun({ design_basis: "ASD", section: W14X90, lx_ft: 14, ly_ft: 14, pr_kip: 400, mux_kip_ft: 250, muy_kip_ft: 80 }).detail;
    expect(asdFail.interactionEquation).toBe("H1-1a");
    expect(asdFail.interactionDcr).toBeGreaterThan(1.0);
    expect(asdFail.passes).toBe(false);
  });

  it("emits an AISC E2 User Note warning when max Lc/r > 200", () => {
    const { detail, run } = mustRun({ design_basis: "LRFD", section: W14X90, fy_ksi: 50, lx_ft: 14, ly_ft: 65, pr_kip: 50 });
    expect(detail.lcRy).toBeGreaterThan(200);
    expect(detail.slendernessOver200).toBe(true);
    expect(run.issues.some((i) => i.severity === "warning" && i.message.includes("exceeds 200"))).toBe(true);
  });

  it("resolves W-shapes from an explicit property-verified SteelCatalogue lookup table", () => {
    const cat = makeCatalogueTable("W14X90-SYNTH", {
      A: 26.5, d: 14.0, bf: 14.5, tf: 0.71, tw: 0.44, bf_2tf: 10.2, h_tw: 25.9,
      Ix: 999, Iy: 362, rx: 6.14, ry: 3.7, Sx: 143, Sy: 49.9, Zx: 157, Zy: 75.6, J: 4.06, Cw: 16000, rts: 4.11, ho: 13.3,
    });
    const { detail } = mustRun({
      design_basis: "LRFD",
      designation: "W14X90-SYNTH",
      catalogue: cat,
      fy_ksi: 50,
      lx_ft: 14,
      ly_ft: 14,
      pr_kip: 400,
      mux_kip_ft: 200,
      muy_kip_ft: 50,
    });
    expect(detail.designation).toBe("W14X90-SYNTH");
    expect(detail.pcKip).toBeCloseTo(1025.63, 1);
    expect(detail.interactionDcr).toBeCloseTo(0.8627, 3);
  });

  it("fails closed on unknown designations, missing section/catalogue, or invalid geometry", () => {
    const cat = makeCatalogueTable("W14X90-SYNTH", {
      A: 26.5, d: 14.0, bf: 14.5, tf: 0.71, tw: 0.44, bf_2tf: 10.2, h_tw: 25.9,
      Ix: 999, Iy: 362, rx: 6.14, ry: 3.7, J: 4.06, Cw: 16000,
    });
    expect(runCalc({ design_basis: "LRFD", designation: "W99X999", catalogue: cat, lx_ft: 14, ly_ft: 14, pr_kip: 100 }).ok).toBe(false);
    expect(runCalc({ design_basis: "LRFD", lx_ft: 14, ly_ft: 14, pr_kip: 100 }).ok).toBe(false);
    expect(runCalc({ design_basis: "LRFD", section: { ...W14X90, a_in2: -5 }, lx_ft: 14, ly_ft: 14, pr_kip: 100 }).ok).toBe(false);
    expect(runCalc({ design_basis: "LRFD", section: { ...W14X90, tf_in: 8.0 }, lx_ft: 14, ly_ft: 14, pr_kip: 100 }).ok).toBe(false);
    expect(runCalc({ design_basis: "LRFD", section: { ...W14X90, zx_in3: 100 }, lx_ft: 14, ly_ft: 14, pr_kip: 100, mux_kip_ft: 50 }).ok).toBe(false);
  });
});

describe("live calculation sheet block (W_COLUMN_SHEET)", () => {
  it("builds, evaluates and renders with zero unsupported font characters and matches CALC_POINT", () => {
    const options = wColumnSheetOptions({
      mark: "C-1",
      design_basis: "LRFD",
      section: W14X90,
      fy_ksi: 50,
      e_ksi: 29000,
      lx_ft: 14,
      ly_ft: 14,
      pr_kip: 400,
      mux_kip_ft: 200,
      muy_kip_ft: 50,
    });
    const decoded = wColumnInputsFromOptions(options);
    expect("inputs" in decoded).toBe(true);

    const spec = wColumnSheetSpec({ options });
    expect("refused" in spec).toBe(false);
    if ("refused" in spec) throw new Error(spec.refused);

    const evaluated = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
    if ("refused" in evaluated) throw new Error(evaluated.refused);
    expect(evaluated.values.pc).toBeCloseTo(1025.63, 1);
    expect(evaluated.values.interaction_dcr).toBeCloseTo(0.8628, 3);

    const rendered = renderCalcSheet(spec, evaluated);
    expect(rendered.text.length).toBeGreaterThan(200);
    expect(rendered.text).toContain("W14X90");
    expect(rendered.text).toContain("H1-1a");
    expect(unsupportedCharacters(rendered.text)).toEqual([]);
  });

  it("refuses unknown sheet block options fail-closed", () => {
    const bad = wColumnInputsFromOptions({ section_json: JSON.stringify(W14X90), lx_ft: 14, ly_ft: 14, pr_kip: 100, bogusOption: 42 });
    expect("refused" in bad).toBe(true);
    if ("refused" in bad) expect(bad.refused).toContain("bogusOption");
  });
});

it("uses the built-up flange limit for a deep welded column and refuses inconsistent radii", () => {
  const section = { designation: "I-41", a_in2: 23, d_in: 41, h_in: 40,
    bf_in: 13, tf_in: 0.5, tw_in: 0.25, ix_in4: 6664.42, iy_in4: 183.135,
    j_in4: 1.292, cw_in6: 75075 };
  const inputs = { design_basis: "LRFD", fy_ksi: 50, lx_ft: 6, ly_ft: 6, pr_kip: 600 };
  const welded = mustRun({ ...inputs, section: { ...section, fabrication: "built_up" } }).detail;
  expect(welded.localStability.lambdaRf).toBeCloseTo(0.64 * Math.sqrt(0.35 * 29000 / 50));
  expect(welded.localStability.flangeClass).toBe("slender");
  expect(welded.pcKip).toBeCloseTo(579, -1);
  expect(mustRun({ ...inputs, section }).detail.pcKip).toBeCloseTo(welded.pcKip);
  expect(mustRun({ ...inputs, section: { ...section, fabrication: "rolled" } }).detail.pcKip).toBeGreaterThan(welded.pcKip);
  expect(runCalc({ ...inputs, section: { ...section, ry_in: 30 } }).ok).toBe(false);
});

it("uses the same verified project catalogue in the moment joint calculation", () => {
  const props = { A: 26.5, d: 14, bf: 14.5, tw: 0.44, tf: 0.71, kdes: 1.31,
    Ix: 999, Sx: 143, Zx: 157 };
  const input = { beam_section: "W14X90", column_section: "W14X90", story_height_ft: 14, mu_kip_ft: 100 };
  const check = (kdes: boolean) => runPackCalc(SET, { calc: "struct.steel_moment_connection", inputs: {
    ...input, catalogue: makeCatalogueTable("W14X90", kdes ? props : { A: 26.5, d: 14 }),
  }});
  expect(check(true).ok).toBe(true);
  expect(check(false).ok).toBe(false);
});
