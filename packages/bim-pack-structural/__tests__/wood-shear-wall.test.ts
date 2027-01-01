// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `struct.wood_shear_wall` (ANSI/AWC SDPWS-2021 Ch. 4, #76) through the real
 * registry (`runPackCalc`) with the first-party set in force, plus its live
 * calculation sheet block (`CALC_SHEET_POINT`).
 *
 * Covers:
 * - §4.1.4 ASD (wind / 2.0, seismic / 2.8) and LRFD (wind x 0.80, seismic x 0.50)
 * - Table 4.3A Footnote on framing specific gravity C_G = min(1, 1 - (0.50 - G))
 * - Table 4.3A Footnote 10 (10d common nail with inside hold-down 0.92 factor)
 * - §4.3.5.4.1 double-sided identical blocked sheathing (2*v_n, 2*G_a) & notes
 * - Table 4.3.5.3 unblocked C_ub and §4.3.4.3 unblocked deflection (v / C_ub)
 * - Table 4.3.3 fail-closed aspect ratio limits (3.5:1 blocked, 2.0:1 unblocked)
 * - §4.3.3.2 (1.25 - 0.125 h/b) standalone vs §4.3.5.5.1 Exception 1 (2b/h) multi-segment
 * - §4.3.2 Eq. 4.3-1 three-term deflection & first-principles cantilevered couple proof
 * - Overturning, dead-load counter-moment (0.6D ASD / 0.9D LRFD), hold-down,
 *   compression chord, sill anchor bolts, and Not checked warnings
 * - Live sheet block evaluation, pipe sanitization, chunked segments_json, and strict option refusal.
 */
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import {
  WOOD_SHEAR_WALL_CALC,
  WOOD_SHEAR_WALL_INPUTS_NOTE,
  WOOD_SHEAR_WALL_REFERENCES,
  woodShearWallInputsFromOptions,
  woodShearWallSheetOptions,
  woodShearWallSheetSpec,
  type WoodShearWallInput,
  type WoodShearWallResult,
} from "../src";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const SRC = "synthetic SDPWS-2021 test basis";
const s = (value: number) => ({ value, source: SRC });

type Run = Extract<ReturnType<typeof runPackCalc>, { ok: true }>["run"];
function run(inputs: unknown): Run {
  const r = runPackCalc(SET, { calc: "struct.wood_shear_wall", inputs });
  if (!r.ok) throw new Error(r.reason);
  return r.run;
}
function refused(inputs: unknown): string {
  const r = runPackCalc(SET, { calc: "struct.wood_shear_wall", inputs });
  if (r.ok) throw new Error("struct.wood_shear_wall ran on inputs it should refuse");
  return r.reason;
}
const val = (r: Run, key: string) => r.values.find((v) => v.key === key)?.value;
const unit = (r: Run, key: string) => r.values.find((v) => v.key === key)?.unit;

function sheet(values: WoodShearWallInput): string {
  const spec = woodShearWallSheetSpec({ options: woodShearWallSheetOptions(values) });
  if ("refused" in spec) throw new Error(spec.refused);
  const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
  if ("refused" in ev) throw new Error(ev.refused);
  return renderCalcSheet(spec, ev).text;
}

const BASE_SEISMIC_ASD = {
  basis: "ASD" as const,
  load_type: "seismic" as const,
  panel_grade: "structural_i" as const,
  panel_thickness_in: 0.46875,
  nail_size: "8d_common" as const,
  edge_nail_spacing_in: 4,
  field_nail_spacing_in: 12,
  stud_spacing_in: 16,
  blocked: true,
  sheathing_sides: 1 as const,
  specific_gravity: s(0.5),
  nominal_unit_shear_plf: s(1205),
  apparent_shear_stiffness_kips_in: s(22),
  v_demand_kip: 2.8,
  sds: { value: 1, source: "Illustrative site spectrum" },
  cd: { value: 6.5, source: "Illustrative wood system" },
  drift_shear_kip: { value: 4, source: "Illustrative strength-level seismic shear" },
  hold_down_capacity_kip: s(4.5),
  anchor_bolt_capacity_kip: s(1.2),
  chord_area_in2: 16.5,
  chord_e_psi: 1_600_000,
  delta_a_in: 0.08,
  allowable_drift_ratio: s(0.02),
  segments: [{ id: "SW-1", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 }],
};

describe("struct.wood_shear_wall (AWC SDPWS-2021 Ch. 4)", () => {
  it("requires the spectrum for gravity credit and separate strength shear for amplified ASD drift", () => {
    expect(refused({ ...BASE_SEISMIC_ASD, sds: undefined })).toMatch(/sds/);
    expect(refused({ ...BASE_SEISMIC_ASD, drift_shear_kip: undefined })).toMatch(/drift_shear/);
    expect(val(run({ ...BASE_SEISMIC_ASD, hold_down_capacity_kip: undefined }), "passes")).toBe(false);
  });

  it("hand-checks seismic ASD single-sided 15/32 in Structural I 8d@4 in DF-L PASS", () => {
    const r = run(BASE_SEISMIC_ASD);
    expect([val(r, "cg_factor"), unit(r, "cg_factor")]).toEqual([1, "ratio"]);
    expect([val(r, "design_factor"), unit(r, "design_factor")]).toEqual([0.3571, "ratio"]);
    expect([val(r, "base_design_capacity_plf"), unit(r, "base_design_capacity_plf")]).toEqual([430.36, "plf"]);
    expect(val(r, "seg_1_unit_shear_plf")).toBe(350);
    expect(val(r, "seg_1_shear_utilization")).toBeCloseTo(350 / (1205 / 2.8), 3);
    expect(val(r, "seg_1_overturning_moment_kip_ft")).toBe(28);
    expect(val(r, "seg_1_resisting_moment_kip_ft")).toBe(5.89);
    expect(val(r, "seg_1_hold_down_tension_kip")).toBeCloseTo((28 - 5.888) / 7.5, 3);
    expect(val(r, "seg_1_chord_compression_kip")).toBeCloseTo(28 / 7.5 + 1.14 * 1.6, 3);
    expect(val(r, "seg_1_anchor_spacing_in")).toBeCloseTo((12 * 1200) / 350, 2);
    expect(val(r, "seg_1_anchor_count")).toBe(3);
    expect(val(r, "passes")).toBe(true);
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(r.issues.some((i) => i.message === WOOD_SHEAR_WALL_INPUTS_NOTE)).toBe(true);
    expect(JSON.stringify(r).toLowerCase()).not.toContain("licensed");
  });

  it("verifies Eq. 4.3-1 flexural term 8*v*h^3/(E*A*b) against first-principles cantilever couple V*h^3/(3*E*I)", () => {
    const r = run(BASE_SEISMIC_ASD);
    const detail = r.detail as WoodShearWallResult;
    const seg = detail.segments[0];
    if (!seg || seg.deflectionBendIn === null) throw new Error("Expected deflection");

    // First-principles cantilevered flange couple in consistent inches & pounds:
    const vPlf = 500;
    const bIn = 8 * 12;
    const hIn = 10 * 12;
    const Vlb = vPlf * 8;
    const A = 16.5;
    const E = 1_600_000;
    const I = (A * bIn * bIn) / 2;
    const cantileverIn = (Vlb * hIn ** 3) / (3 * E * I);
    expect(seg.deflectionBendIn).toBeCloseTo(cantileverIn, 12);
    expect(seg.deflectionShearIn).toBeCloseTo((500 * 10) / (1000 * 22), 12);
    expect(seg.deflectionAnchIn).toBeCloseTo((10 * 0.08) / 8, 12);
    expect(seg.deflectionTotalIn).toBeCloseTo(cantileverIn + (500 * 10) / 22000 + 0.1, 12);
  });

  it("verifies all four SDPWS-2021 §4.1.4 design factors and specific gravity C_G adjustment", () => {
    const cap = (basis: "ASD" | "LRFD", load_type: "seismic" | "wind", gVal: number) => {
      const r = run({
        ...BASE_SEISMIC_ASD,
        basis,
        load_type,
        cd: load_type === "seismic" ? s(6.5) : undefined,
        nominal_unit_shear_plf: s(1000),
        specific_gravity: s(gVal),
      });
      return (r.detail as WoodShearWallResult).baseDesignCapacityPlf;
    };
    expect(cap("ASD", "wind", 0.5)).toBeCloseTo(500, 9);
    expect(cap("ASD", "seismic", 0.5)).toBeCloseTo(1000 / 2.8, 9);
    expect(cap("LRFD", "wind", 0.5)).toBeCloseTo(800, 9);
    expect(cap("LRFD", "seismic", 0.5)).toBeCloseTo(500, 9);
    // Denser framing G > 0.50 caps C_G at 1.0; Hem-Fir G = 0.43 -> 0.93; SPF G = 0.42 -> 0.92.
    expect(cap("ASD", "wind", 0.55)).toBeCloseTo(500, 9);
    expect(cap("ASD", "wind", 0.43)).toBeCloseTo(465, 9);
    expect(cap("ASD", "wind", 0.42)).toBeCloseTo(460, 9);
  });

  it("applies §4.3.3.2 (1.25 - 0.125 h/b) to standalone slender walls and 2b/h to multi-segment lines", () => {
    const standalone = run({
      ...BASE_SEISMIC_ASD,
      nominal_unit_shear_plf: s(1000),
      v_demand_kip: 1.0,
      segments: [{ id: "SW-S", length_ft: 4, height_ft: 12 }], // h/b = 3.0
    });
    const stDetail = standalone.detail as WoodShearWallResult;
    // 1.25 - 0.125 * 3.0 = 0.875
    expect(stDetail.aspectRatioMethod).toBe("sdpws_4_3_3_2");
    expect(stDetail.segments[0]?.aspectFactor).toBeCloseTo(0.875, 9);

    const explicit2bh = run({
      ...BASE_SEISMIC_ASD,
      nominal_unit_shear_plf: s(1000),
      v_demand_kip: 1.0,
      aspect_ratio_method: "two_b_over_h",
      segments: [{ id: "SW-S", length_ft: 4, height_ft: 12 }],
    });
    expect((explicit2bh.detail as WoodShearWallResult).segments[0]?.aspectFactor).toBeCloseTo(2 / 3, 9);

    // Multi-segment line rejects sdpws_4_3_3_2 when a segment has h/b > 2.0.
    expect(
      refused({
        ...BASE_SEISMIC_ASD,
        aspect_ratio_method: "sdpws_4_3_3_2",
        segments: [
          { id: "SW-1", length_ft: 4, height_ft: 12 },
          { id: "SW-2", length_ft: 8, height_ft: 12 },
        ],
      }),
    ).toMatch(/4\.3\.5\.5\.1/);
  });

  it("withholds a 10d pass until the hold-down face is known on both the result and the sheet", () => {
    // At 350 plf the outside face passes (1000/2.8), the inside face fails (920/2.8).
    const input = { ...BASE_SEISMIC_ASD, nail_size: "10d_common" as const, nominal_unit_shear_plf: s(1000) };
    const outside = { ...input, hold_down_face: "outside" as const };
    const inside = { ...input, hold_down_face: "inside" as const };
    expect(val(run(outside), "passes")).toBe(true);
    expect(val(run(inside), "passes")).toBe(false);
    const omitted = run(input);
    expect(val(omitted, "base_design_capacity_plf")).toBe(357.14);
    expect(val(omitted, "passes")).toBe(false);
    expect(val(omitted, "shear_passes")).toBe(false);
    expect((omitted.detail as WoodShearWallResult).segments[0]!.shearPass).toBe(false);
    expect(omitted.steps.find((step) => step.label.startsWith("Segment SW-1"))?.detail).toContain(" OPEN)");
    expect(omitted.issues.some((issue) => issue.message.includes("unit shear v ="))).toBe(false);
    expect(val(run(outside), "shear_passes")).toBe(true);
    const overloaded = { ...input, nominal_unit_shear_plf: s(970) };
    expect(run(overloaded).issues.some((issue) => issue.message.includes("unit shear v ="))).toBe(true);
    expect(sheet(input)).toContain("INCOMPLETE (state the hold-down face for 10d common nails)");
    expect(sheet(overloaded)).toContain("FAIL (unit shear exceeded)");
    expect(sheet(outside)).toContain("PASS (ASD seismic");
    expect(sheet(inside)).toContain("FAIL (unit shear exceeded)");
  });

  it("applies 0.92 factor for 10d common nails with inside hold-down and warns if hold_down_face omitted", () => {
    const inside = run({ ...BASE_SEISMIC_ASD, nail_size: "10d_common", hold_down_face: "inside", nominal_unit_shear_plf: s(1000) });
    expect((inside.detail as WoodShearWallResult).tenDFactor).toBe(0.92);
    expect((inside.detail as WoodShearWallResult).adjustedNominalPlf).toBeCloseTo(920, 9);

    const omitted = run({ ...BASE_SEISMIC_ASD, nail_size: "10d_common", nominal_unit_shear_plf: s(1000) });
    expect((omitted.detail as WoodShearWallResult).tenDFactor).toBe(1);
    expect(omitted.issues.some((i) => i.severity === "warning" && i.message.includes("Footnote 10"))).toBe(true);
  });

  it("distinguishes aspect failure from an actual shear overload on the sheet", () => {
    const slender = { id: "SW-S", length_ft: 2.5, height_ft: 10 };
    const rejected = { ...BASE_SEISMIC_ASD, segments: [slender] };
    expect(val(run(rejected), "max_shear_utilization")).toBeNull();
    expect(sheet(rejected)).toContain("FAIL (aspect ratio > Table 4.3.3 limit)");
    // The 8 ft segment takes all 2.8 kip. Only 970 / 2.8 plf is less than 350 plf.
    const mixed = { ...BASE_SEISMIC_ASD, segments: [slender, ...BASE_SEISMIC_ASD.segments] };
    expect(sheet(mixed)).not.toContain("unit shear exceeded");
    const overloaded = { ...mixed, nominal_unit_shear_plf: s(970) };
    expect(val(run(overloaded), "max_shear_utilization")).toBeNull();
    expect(sheet(overloaded)).toContain("FAIL (aspect ratio > Table 4.3.3 limit; unit shear exceeded)");
  });

  it("fails closed when aspect ratio exceeds Table 4.3.3 limits (3.5 blocked, 2.0 unblocked)", () => {
    const blockedOver = run({
      ...BASE_SEISMIC_ASD,
      blocked: true,
      segments: [{ id: "SW-1", length_ft: 2.5, height_ft: 10 }], // h/b = 4.0 > 3.5
    });
    expect(val(blockedOver, "aspect_ratio_passes")).toBe(false);
    expect(val(blockedOver, "shear_passes")).toBe(false);
    expect(val(blockedOver, "passes")).toBe(false);
    expect(val(blockedOver, "seg_1_design_capacity_plf")).toBeNull();
    expect(blockedOver.issues.some((i) => i.severity === "error" && i.message.includes("Table 4.3.3"))).toBe(true);

    const unblockedOver = run({
      ...BASE_SEISMIC_ASD,
      blocked: false,
      edge_nail_spacing_in: 6,
      segments: [{ id: "SW-U", length_ft: 4, height_ft: 10 }], // h/b = 2.5 > 2.0
    });
    expect(val(unblockedOver, "aspect_ratio_passes")).toBe(false);
    expect(val(unblockedOver, "passes")).toBe(false);
  });

  it("emits double-sided joint stagger and 3x edge framing notes, plus Not checked warnings when optional inputs omitted", () => {
    const dbl = run({
      ...BASE_SEISMIC_ASD,
      basis: "LRFD",
      load_type: "wind", cd: undefined,
      sheathing_sides: 2,
      edge_nail_spacing_in: 3,
      nominal_unit_shear_plf: s(1370),
      apparent_shear_stiffness_kips_in: undefined,
      hold_down_capacity_kip: undefined,
      anchor_bolt_capacity_kip: undefined,
      chord_area_in2: undefined,
      chord_e_psi: undefined,
      delta_a_in: undefined,
      allowable_drift_ratio: undefined,
      segments: [{ id: "SW-1", length_ft: 10, height_ft: 10 }],
    });
    expect(dbl.issues.some((i) => i.message.includes("Footnote 6"))).toBe(true);
    expect(dbl.issues.some((i) => i.message.includes("4.3.7.1(5)"))).toBe(true);
    expect(dbl.issues.filter((i) => i.severity === "warning" && i.message.startsWith("Not checked:")).length).toBeGreaterThanOrEqual(4);
    expect(val(dbl, "hold_down_passes")).toBeNull();
    expect(val(dbl, "drift_passes")).toBeNull();
    expect(val(dbl, "passes")).toBe(false);
  });

  it("refuses invalid assemblies (double-sided unblocked, unblocked edge != 6 in, wind with C_d, duplicate ids, unknown keys)", () => {
    expect(refused({ ...BASE_SEISMIC_ASD, blocked: false, edge_nail_spacing_in: 6, sheathing_sides: 2 })).toMatch(/unblocked/i);
    expect(refused({ ...BASE_SEISMIC_ASD, blocked: false, edge_nail_spacing_in: 4 })).toMatch(/6 in/);
    expect(refused({ ...BASE_SEISMIC_ASD, load_type: "wind", cd: s(6.5) })).toMatch(/seismic/);
    expect(refused({ ...BASE_SEISMIC_ASD, cd: undefined, ie: s(1.0) })).toMatch(/cd/);
    expect(
      refused({
        ...BASE_SEISMIC_ASD,
        segments: [
          { id: "SW-1", length_ft: 8, height_ft: 10 },
          { id: "sw-1", length_ft: 8, height_ft: 10 },
        ],
      }),
    ).toMatch(/Duplicate/);
    expect(refused({ ...BASE_SEISMIC_ASD, bogus_key: 1 })).toMatch(/Unrecognized/);
  });

  it("pins all 5 reference cases to v1.0.1", () => {
    expect(WOOD_SHEAR_WALL_CALC.info.version).toBe("1.0.1");
    expect(WOOD_SHEAR_WALL_REFERENCES.length).toBe(5);
    for (const ref of WOOD_SHEAR_WALL_REFERENCES) {
      expect(ref.version).toBe("1.0.1");
    }
  });

  it("builds, evaluates, sanitizes pipes, and chunks long segments_json for live CALC_SHEET_POINT blocks", () => {
    const opts = woodShearWallSheetOptions(
      {
        ...BASE_SEISMIC_ASD,
        segments: [
          { id: "SW-1 | Grid A", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 },
          { id: "SW-2", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 },
          { id: "SW-3", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 },
          { id: "SW-4", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 },
          { id: "SW-5", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 },
        ],
      },
      "North | Wall",
    );
    // 5 segments JSON exceeds CALC_OPTION_LENGTH (400), so it chunks into segments_json_0, segments_json_1, ...
    expect(opts.segments_json).toBeUndefined();
    expect(typeof opts.segments_json_0).toBe("string");

    const spec = woodShearWallSheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).not.toContain("|");
    expect(spec.sections?.[0]?.rows[0]?.[0]).toBe("SW-1 / Grid A");

    const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
    if ("refused" in ev) throw new Error(ev.refused);
    const rendered = renderCalcSheet(spec, ev).text;
    expect(rendered).toContain("PASS");
    expect(rendered).toContain("SDPWS-2021");

    // Unknown or conflicting sheet options are refused.
    expect(woodShearWallInputsFromOptions({ ...opts, bogus: 1 })).toEqual({ refused: expect.stringContaining("bogus") });
    expect(woodShearWallInputsFromOptions({ ...opts, segments_json: "[]" })).toEqual({ refused: expect.stringContaining("not both") });
  });
});
