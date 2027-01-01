// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `struct.retaining_wall_cantilever` (ACI 318-19 / ASCE 7-22 / IBC §1807.2.3 /
 * Rankine earth pressure): unit tests, hand-worked reference case verification,
 * fail-closed validation, caller-supplied Ka / EFP overrides, passive opt-in,
 * tapered stem geometry, cracked-base bearing, and live `CALC_SHEET_POINT`
 * rendering parity.
 */
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, runPackCalc } from "@permitzip/bim-pack";
import {
  RETAINING_WALL_CANTILEVER_CALC,
  RETAINING_WALL_CANTILEVER_CALC_ID,
  RETAINING_WALL_CANTILEVER_EXAMPLE,
  RETAINING_WALL_CANTILEVER_REFERENCES,
  RETAINING_WALL_CANTILEVER_SHEET,
  STRUCTURAL_PACK,
  rankineKa,
  rankineKp,
  retainingWallCantileverInputsFromOptions,
  retainingWallCantileverSheetOptions,
  retainingWallCantileverSheetSpec,
} from "../src";

const SET = PackSet.create([STRUCTURAL_PACK]);

function run(inputs: Record<string, unknown>) {
  const r = runPackCalc(SET, { calc: RETAINING_WALL_CANTILEVER_CALC_ID, inputs });
  if (!r.ok) throw new Error(r.reason);
  return r.run;
}

function refused(inputs: Record<string, unknown>): string {
  const r = runPackCalc(SET, { calc: RETAINING_WALL_CANTILEVER_CALC_ID, inputs });
  if (r.ok) throw new Error("Expected calc input refusal");
  return r.reason;
}

const val = (out: ReturnType<typeof run>, key: string) => out.values.find((v) => v.key === key)?.value;

describe("struct.retaining_wall_cantilever", () => {
  it("registers metadata, version 1.0.0, and 4 hand-worked reference cases", () => {
    expect(RETAINING_WALL_CANTILEVER_CALC.info).toMatchObject({
      id: "struct.retaining_wall_cantilever",
      version: "1.0.0",
      domain: "struct",
      codeFamily: null,
      needsModel: false,
    });
    expect(RETAINING_WALL_CANTILEVER_REFERENCES).toHaveLength(4);
    expect(RETAINING_WALL_CANTILEVER_REFERENCES.some((c) => c.edge)).toBe(true);
  });

  it("computes exact Rankine Ka (level and sloped) and Kp", () => {
    expect(rankineKa(30, 0)).toBeCloseTo(1 / 3, 10);
    expect(rankineKp(30)).toBeCloseTo(3, 10);
    // Sloped backfill beta = 15 deg, phi = 32 deg.
    expect(rankineKa(32, 15)).toBeCloseTo(0.3405, 4);
    expect(rankineKp(32)).toBeCloseTo(3.2546, 4);
  });

  it("withholds a pass on the otherwise stable wall without flexural steel", () => {
    const out = run({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, heel_bar_size: undefined, heel_bar_spacing_in: undefined });
    expect(val(out, "passes")).toBe(false);
  });

  it("Case 1 (example): 10 ft level-backfill cantilever wall passes all stability and ACI 318-19 checks", () => {
    const out = run(RETAINING_WALL_CANTILEVER_EXAMPLE);
    expect(out.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(val(out, "passes")).toBe(true);
    expect(val(out, "base_width_ft")).toBe(8);
    expect(val(out, "ka")).toBeCloseTo(0.3333, 4);
    expect(val(out, "kp")).toBeNull();
    expect(val(out, "passive_force_klf")).toBe(0);
    expect(val(out, "fs_overturning")).toBeCloseTo(4.323, 2);
    expect(val(out, "fs_sliding")).toBeCloseTo(1.654, 2);
    expect(val(out, "bearing_distribution")).toBe("trapezoidal");
    expect(val(out, "q_max_psf")).toBeCloseTo(1227, 0);
    expect(val(out, "stem_mu_kip_ft")).toBeCloseTo(10.67, 2);
    expect(val(out, "stem_phi_mn_kip_ft")).toBeCloseTo(35.55, 1);
    // Independent trapezoidal pressure diagrams. 1.4D + 1.6H governs toe, 0.9D + 1.6H heel.
    expect(val(out, "toe_mu_kip_ft")).toBeCloseTo((1899.766 - 280) * 2.5 ** 2 / 2000 + (1075.234 - 1899.766) * 2.5 ** 3 / 48000, 2);
    expect(val(out, "heel_mu_kip_ft")).toBeCloseTo((1260 - 171.328) * 4.5 ** 2 / 2000 + (171.328 - 1741.172) * 4.5 ** 3 / 48000, 2);
    const bd = 12 * 9.625;
    expect(val(out, "stem_phi_vc_klf")).toBeCloseTo(0.75 * 8 * Math.cbrt(0.88 / bd) * Math.sqrt(4000) * bd / 1000, 2);
    for (const v of out.values) expect(v.cite.length).toBeGreaterThan(0);
  });

  it("Case 2: 12 ft wall with 250 psf surcharge and narrow base fails overturning & sliding (surcharge excluded from stabilizing weight)", () => {
    const out = run(RETAINING_WALL_CANTILEVER_REFERENCES[1]!.inputs as Record<string, unknown>);
    expect(val(out, "passes")).toBe(false);
    expect(val(out, "fs_overturning")).toBeCloseTo(1.012, 3);
    expect(val(out, "fs_sliding")).toBeCloseTo(0.694, 3);
    expect(val(out, "pq_horizontal_klf")).toBeCloseTo(1.125, 3);
    expect(val(out, "vertical_load_klf")).toBeCloseTo(7.358, 3);
    expect(val(out, "bearing_vertical_klf")).toBeCloseTo(8.108, 3); // 250 psf over the 3 ft heel.
    expect(out.issues.some((i) => i.severity === "error" && i.message.includes("Overturning stability fails"))).toBe(true);
    expect(out.issues.some((i) => i.severity === "error" && i.message.includes("Sliding stability fails"))).toBe(true);
    // Omitting bars reports null phi_mn and a Not checked warning.
    expect(val(out, "stem_phi_mn_kip_ft")).toBeNull();
    expect(val(out, "stem_phi_vc_klf")).toBeNull();
    expect(out.issues.some((i) => i.severity === "warning" && i.message.startsWith("Not checked:"))).toBe(true);
  });

  it("Case 3: 14 ft tapered wall with 15 deg backfill slope, shear key and opt-in passive resistance passes", () => {
    const baseInputs = RETAINING_WALL_CANTILEVER_REFERENCES[2]!.inputs as Record<string, unknown>;
    const out = run(baseInputs);
    expect(val(out, "passes")).toBe(true);
    expect(val(out, "base_width_ft")).toBe(11);
    expect(val(out, "total_height_ft")).toBeCloseTo(17.408, 2);
    expect(val(out, "kp")).toBeCloseTo(3.2546, 3);
    expect(val(out, "passive_force_klf")).toBeCloseTo(2.849, 2);
    expect(Number(val(out, "key_thrust_klf"))).toBeGreaterThan(0);
    // Verify turning off passive resistance lowers FS_SL (never silently relied on).
    const noPassive = run({ ...baseInputs, include_passive_resistance: false });
    expect(val(noPassive, "passive_force_klf")).toBe(0);
    expect(Number(val(noPassive, "fs_sliding"))).toBeLessThan(Number(val(out, "fs_sliding")));
  });

  it("Case 4 (edge): wall passing OT & SL with e > B/6 triggers cracked-base triangular toe bearing and uplift warning", () => {
    const out = run(RETAINING_WALL_CANTILEVER_REFERENCES[3]!.inputs as Record<string, unknown>);
    expect(val(out, "fs_overturning")).toBeGreaterThanOrEqual(1.5);
    expect(val(out, "fs_sliding")).toBeGreaterThanOrEqual(1.5);
    expect(val(out, "bearing_distribution")).toBe("triangular_cracked");
    expect(val(out, "q_toe_psf")).toBeCloseTo(3491, 0);
    expect(val(out, "q_heel_psf")).toBe(0);
    expect(val(out, "q_max_psf")).toBeCloseTo(3491, 0);
    expect(val(out, "passes")).toBe(false);
    expect(out.issues.some((i) => i.severity === "warning" && i.message.includes("outside the middle third"))).toBe(true);
    expect(out.issues.some((i) => i.severity === "error" && i.message.includes("Soil bearing pressure"))).toBe(true);
  });

  it("supports caller-supplied sourced ka_override and equivalent_fluid_pressure_pcf", () => {
    const withKa = run({
      ...RETAINING_WALL_CANTILEVER_EXAMPLE,
      ka_override: { value: 0.35, source: "Geotech report Section 4.2" },
    });
    expect(val(withKa, "ka")).toBe(0.35);
    expect(withKa.values.find((v) => v.key === "ka")?.cite[0]?.text).toContain("Geotech report Section 4.2");

    const withEfp = run({
      ...RETAINING_WALL_CANTILEVER_EXAMPLE,
      equivalent_fluid_pressure_pcf: { value: 42, source: "Geotech report Table 3 (42 pcf EFP)" },
    });
    expect(val(withEfp, "ka")).toBeCloseTo(42 / 120, 4);
    expect(withEfp.values.find((v) => v.key === "ka")?.cite[0]?.text).toContain("Geotech report Table 3");
  });

  it("detects under-reinforced stem flexure failure using strain-based phi", () => {
    const out = run({
      ...RETAINING_WALL_CANTILEVER_EXAMPLE,
      stem_height_ft: 14,
      toe_length_ft: 3,
      heel_length_ft: 7,
      stem_bar_size: "#4",
      stem_bar_spacing_in: 12,
    });
    expect(val(out, "passes")).toBe(false);
    expect(out.issues.some((i) => i.severity === "error" && i.message.includes("Stem base flexure fails"))).toBe(true);
  });

  it("fails closed on invalid geometry, soil, slope, shear key, override conflicts, and insufficient cover depth", () => {
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, stem_height_ft: 0 })).toContain("stem_height_ft");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, soil_unit_weight_pcf: -10 })).toContain("soil_unit_weight_pcf");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, soil_friction_deg: 0 })).toContain("soil_friction_deg");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, soil_friction_deg: 55 })).toContain("soil_friction_deg");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, backfill_slope_deg: 30 })).toContain("backfill_slope_deg");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, stem_top_thickness_in: 16, stem_bottom_thickness_in: 12 })).toContain("stem_bottom_thickness_in");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, surcharge_psf: -50 })).toContain("surcharge_psf");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, shear_key_depth_in: 12, shear_key_width_in: 0 })).toContain("shear_key_width_in");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, stem_top_thickness_in: 2, stem_bottom_thickness_in: 12, stem_cover_in: 2 })).toContain("stem_top_thickness_in");
    expect(refused({ ...RETAINING_WALL_CANTILEVER_EXAMPLE, stem_bar_size: "#6", stem_bar_spacing_in: undefined })).toContain("stem_bar_spacing_in");
    expect(
      refused({
        ...RETAINING_WALL_CANTILEVER_EXAMPLE,
        ka_override: { value: 0.35, source: "Geotech report" },
        equivalent_fluid_pressure_pcf: { value: 42, source: "Geotech report" },
      }),
    ).toContain("equivalent_fluid_pressure_pcf");
  });

  it("renders a live CALC_SHEET_POINT block matching the calc solver with zero pipe-splitting issues", () => {
    expect(RETAINING_WALL_CANTILEVER_SHEET.id).toBe(RETAINING_WALL_CANTILEVER_CALC_ID);
    const options = retainingWallCantileverSheetOptions(RETAINING_WALL_CANTILEVER_EXAMPLE);
    const spec = retainingWallCantileverSheetSpec({ options });
    if ("refused" in spec) throw new Error(spec.refused);

    const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
    if ("refused" in ev) throw new Error(ev.refused);
    const rendered = renderCalcSheet(spec, ev);

    expect(ev.missing).toEqual([]);
    expect(ev.values.fs_overturning).toBeCloseTo(4.323, 2);
    expect(ev.values.fs_sliding).toBeCloseTo(1.654, 2);
    expect(rendered.text).toContain("Global external stability");
    expect(rendered.text).toContain("ACI 318-19 structural concrete checks");
    expect(rendered.text).toContain("1,227 psf");
    expect(rendered.text).toContain("PASS");
    // Verify no malformed extra pipes in rendered rows: every header/row in a section has matching column count.
    const lines = rendered.text.split("\n");
    const stabilityHeaderIdx = lines.findIndex((l) => l.startsWith("Check | "));
    expect(stabilityHeaderIdx).toBeGreaterThan(-1);
    const headerCols = lines[stabilityHeaderIdx]!.split(" | ").length;
    for (let k = 1; k <= 4; k++) {
      expect(lines[stabilityHeaderIdx + k]!.split(" | ").length).toBe(headerCols);
    }

    // Unknown options are refused fail-closed.
    const bad = retainingWallCantileverInputsFromOptions({ ...options, bogus_option: 123 });
    expect("refused" in bad && bad.refused).toContain("bogus_option");
  });
});
