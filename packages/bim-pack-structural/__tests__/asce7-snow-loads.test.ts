// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Comprehensive unit & engineering verification tests for `struct.asce7_snow_loads`
 * (ASCE/SEI 7-22 Chapter 7 roof snow & drift loads) and its live sheet block.
 */
import {
  ASCE7_22_EXPOSURE_FACTOR,
  ASCE7_22_PM_CAP_PSF,
  ASCE7_22_THERMAL_FACTOR,
  ASCE7_SNOW_LOADS_CALC_ID,
  ASCE7_SNOW_LOADS_REFERENCES,
  asce7SnowLoads,
  asce7SnowLoadsInputSchema,
  asce7SnowLoadsInputsFromOptions,
  asce7SnowLoadsSheetOptions,
  asce7SnowLoadsSheetSpec,
  driftHeightEq761Ft,
  roofSlopeFactorCs,
  runAsce7SnowLoads,
  type Asce7SnowLoadsInput,
} from "../src";

const s = (value: number, source = "Synthetic test basis") => ({ value, source });

const BASE_INPUT: Asce7SnowLoadsInput = {
  mark: "Low Roof B",
  pg_psf: s(40, "ASCE 7-22 Hazard Tool (Risk Category II)"),
  risk_category: "II",
  terrain_category: "C",
  roof_exposure: "partially_exposed",
  thermal_condition: "heated",
  heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
  roof_geometry: "flat",
  roof_slope_deg: 0,
  surface_type: "all_other",
  step_height_ft: 6,
  upper_roof_fetch_ft: 100,
  lower_roof_fetch_ft: 60,
  winter_wind_parameter_w2: s(0.55, "ASCE 7-22 Fig. 7.6-1"),
  provided_capacity_psf: s(120, "Roof framing capacity"),
};

const parseAndRun = (input: Asce7SnowLoadsInput) => runAsce7SnowLoads(asce7SnowLoadsInputSchema.parse(input));

describe("struct.asce7_snow_loads (ASCE 7-22 Chapter 7)", () => {
  it("applies the 20 ft drift fetch minimum and uses the heated roof project factor", () => {
    const drift = (fetch: number) => driftHeightEq761Ft(40, fetch, 0.55, 19.2);
    expect(drift(10)).toBe(drift(20));
    expect(drift(21)).toBeGreaterThan(drift(20));
    expect(asce7SnowLoadsInputSchema.safeParse({ ...BASE_INPUT, heated_ct: undefined }).success).toBe(false);
    const out = parseAndRun({ ...BASE_INPUT, heated_ct: s(1.1) });
    expect(out.detail.pfPsf).toBeCloseTo(30.8);
  });

  it("matches every pinned hand-worked reference case within tolerance", () => {
    expect(ASCE7_SNOW_LOADS_REFERENCES.length).toBeGreaterThanOrEqual(4);
    for (const refCase of ASCE7_SNOW_LOADS_REFERENCES) {
      const out = runAsce7SnowLoads(asce7SnowLoadsInputSchema.parse(refCase.inputs));
      const byKey = new Map(out.values.map((v) => [v.key, v]));
      for (const [key, exp] of Object.entries(refCase.expect)) {
        const got = byKey.get(key);
        expect(got).toBeDefined();
        expect(got!.unit).toBe(exp.unit ?? null);
        if (typeof exp.value === "number") {
          const tol = "tol" in exp && typeof exp.tol === "number" ? exp.tol : 0.01;
          expect(typeof got!.value).toBe("number");
          expect(Math.abs((got!.value as number) - exp.value)).toBeLessThanOrEqual(tol);
        } else {
          expect(got!.value).toBe(exp.value);
        }
      }
    }
  });

  it("verifies all Table 7.3-1 exposure factors and refuses sheltered above treeline / Alaska treeless", () => {
    expect(ASCE7_22_EXPOSURE_FACTOR.B).toEqual({ fully_exposed: 0.9, partially_exposed: 1.0, sheltered: 1.2 });
    expect(ASCE7_22_EXPOSURE_FACTOR.C).toEqual({ fully_exposed: 0.9, partially_exposed: 1.0, sheltered: 1.1 });
    expect(ASCE7_22_EXPOSURE_FACTOR.D).toEqual({ fully_exposed: 0.8, partially_exposed: 0.9, sheltered: 1.0 });
    expect(ASCE7_22_EXPOSURE_FACTOR.above_treeline).toEqual({ fully_exposed: 0.7, partially_exposed: 0.8, sheltered: null });
    expect(ASCE7_22_EXPOSURE_FACTOR.alaska_treeless).toEqual({ fully_exposed: 0.7, partially_exposed: 0.8, sheltered: null });

    expect(
      asce7SnowLoadsInputSchema.safeParse({
        ...BASE_INPUT,
        terrain_category: "above_treeline",
        roof_exposure: "sheltered",
      }).success,
    ).toBe(false);
    expect(
      asce7SnowLoadsInputSchema.safeParse({
        ...BASE_INPUT,
        terrain_category: "alaska_treeless",
        roof_exposure: "sheltered",
      }).success,
    ).toBe(false);
  });

  it("verifies all Table 7.3-2 thermal factors and Table 7.3-4 Risk Category low-slope caps (no Is factor)", () => {
    expect(ASCE7_22_THERMAL_FACTOR).toEqual({
      heated: 1.0,
      just_above_freezing: 1.1,
      unheated: 1.2,
      freezer: 1.3,
      continuously_heated_greenhouse: 0.85,
    });
    expect(ASCE7_22_PM_CAP_PSF).toEqual({ I: 25, II: 30, III: 35, IV: 40 });

    const rc4 = parseAndRun({
      pg_psf: s(50),
      risk_category: "IV",
      terrain_category: "D",
      roof_exposure: "fully_exposed",
      thermal_condition: "continuously_heated_greenhouse",
      roof_geometry: "flat",
      roof_slope_deg: 0,
    });
    // pf = 0.7 * 0.8 * 0.85 * 50 = 23.80 psf (no Is multiplier), while RC IV pm = min(50, 40) = 40 psf governs!
    expect(rc4.detail.pfPsf).toBeCloseTo(23.8, 4);
    expect(rc4.detail.pmPsf).toBe(40);
    expect(rc4.detail.uniformGoverningPsf).toBe(40);
    expect(rc4.detail.governingCase).toBe("minimum_low_slope");
  });

  it("evaluates Fig. 7.4-1 slope factor Cs across all warm and cold curves", () => {
    // Warm (Ct <= 1.0)
    expect(roofSlopeFactorCs(5, 1.0, "unobstructed_slippery", true).cs).toBe(1.0);
    expect(roofSlopeFactorCs(37.5, 1.0, "unobstructed_slippery", true).cs).toBeCloseTo(0.5, 6);
    expect(roofSlopeFactorCs(70, 1.0, "unobstructed_slippery", true).cs).toBe(0.0);
    // Warm unqualified slippery falls back to solid 30°–70° curve
    expect(roofSlopeFactorCs(30, 1.0, "unobstructed_slippery", false).cs).toBe(1.0);
    expect(roofSlopeFactorCs(50, 1.0, "all_other").cs).toBeCloseTo(0.5, 6);
    // Cold Ct = 1.1
    expect(roofSlopeFactorCs(10, 1.1, "unobstructed_slippery").cs).toBe(1.0);
    expect(roofSlopeFactorCs(40, 1.1, "unobstructed_slippery").cs).toBeCloseTo(0.5, 6);
    expect(roofSlopeFactorCs(37.5, 1.1, "all_other").cs).toBe(1.0);
    // Cold Ct >= 1.2
    expect(roofSlopeFactorCs(15, 1.2, "unobstructed_slippery").cs).toBe(1.0);
    expect(roofSlopeFactorCs(45, 1.3, "all_other").cs).toBe(1.0);
    expect(roofSlopeFactorCs(57.5, 1.2, "all_other").cs).toBeCloseTo(0.5, 6);
  });

  it("handles §7.10 rain-on-snow surcharge, zero ground snow, and missing W warning cleanly", () => {
    // Flat roof with pg = 15 <= 30 triggers +8 psf even without eave_to_ridge_ft because 0 < W/50
    const flatLow = parseAndRun({
      pg_psf: s(15),
      risk_category: "II",
      terrain_category: "C",
      roof_exposure: "partially_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      roof_slope_deg: 0,
    });
    expect(flatLow.detail.rainOnSnowApplies).toBe(true);
    expect(flatLow.detail.rainOnSnowPsf).toBe(8);
    expect(flatLow.detail.balancedWithRainPsf).toBeCloseTo(18.5, 4);

    // Sloped low-snow roof without W warns Not checked rather than guessing W
    const missingW = parseAndRun({
      pg_psf: s(15),
      risk_category: "II",
      terrain_category: "C",
      roof_exposure: "partially_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      roof_slope_deg: 2,
    });
    expect(missingW.detail.rainOnSnowChecked).toBe(false);
    expect(missingW.issues.some((i) => i.severity === "warning" && i.message.includes("eave_to_ridge_ft"))).toBe(true);

    // Zero ground snow -> zero snow loads, no rain-on-snow, no NaN/Infinity
    const zero = parseAndRun({
      pg_psf: s(0),
      risk_category: "II",
      terrain_category: "C",
      roof_exposure: "partially_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      step_height_ft: 4,
      upper_roof_fetch_ft: 50,
    });
    expect(zero.detail.pfPsf).toBe(0);
    expect(zero.detail.rainOnSnowApplies).toBe(false);
    expect(zero.detail.stepDrift.applicable).toBe(false);
    expect(zero.detail.governingPsf).toBe(0);
  });

  it("handles narrow gable roofs (W <= 20 ft) and warns when gable W is omitted", () => {
    const narrow = parseAndRun({
      pg_psf: s(45),
      risk_category: "II",
      terrain_category: "C",
      roof_exposure: "partially_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      roof_geometry: "gable",
      roof_pitch_in_per_ft: 4,
      eave_to_ridge_ft: 18,
    });
    expect(narrow.detail.unbalancedGable.mode).toBe("narrow_prismatic");
    expect(narrow.detail.unbalancedGable.windwardPsf).toBe(0);
    expect(narrow.detail.unbalancedGable.leewardPeakPsf).toBe(45);
    expect(narrow.detail.governingCase).toBe("unbalanced_gable_leeward");

    const missingW = parseAndRun({
      pg_psf: s(45),
      risk_category: "II",
      terrain_category: "C",
      roof_exposure: "partially_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      roof_geometry: "gable",
      roof_pitch_in_per_ft: 4,
    });
    expect(missingW.detail.unbalancedGable.checked).toBe(false);
    expect(missingW.issues.some((i) => i.severity === "warning" && i.message.includes("7.6.1"))).toBe(true);
  });

  it("skips drift when hc/hb < 0.2 and warns when W2 is defaulted to 0.70", () => {
    // pf = ps = 0.7 * 1.0 * 1.0 * 40 = 28, gamma = 19.2, hb = 1.458 ft; step_height_ft = 1.7 -> hc = 0.242 -> hc/hb = 0.166 < 0.2
    const skipped = parseAndRun({
      pg_psf: s(40),
      risk_category: "II",
      terrain_category: "C",
      roof_exposure: "partially_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      step_height_ft: 1.7,
      upper_roof_fetch_ft: 100,
    });
    expect(skipped.detail.stepDrift.evaluated).toBe(true);
    expect(skipped.detail.stepDrift.applicable).toBe(false);
    expect(skipped.detail.stepDrift.pdPsf).toBe(0);

    // Omitting W2 on active drift uses conservative 0.70 with explicit Not checked warning
    const defaultW2 = parseAndRun({
      pg_psf: s(40),
      risk_category: "II",
      terrain_category: "C",
      roof_exposure: "partially_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      step_height_ft: 6,
      upper_roof_fetch_ft: 80,
    });
    expect(defaultW2.detail.w2Assumed).toBe(true);
    expect(defaultW2.detail.w2Used).toBe(0.7);
    expect(defaultW2.detail.stepDrift.hdLeeRawFt).toBeCloseTo(driftHeightEq761Ft(40, 80, 0.7, 19.2), 6);
    expect(defaultW2.issues.some((i) => i.severity === "warning" && i.message.includes("W2"))).toBe(true);
  });

  it("refuses malformed inputs (missing source, both slope and pitch, incomplete drift inputs, unknown fields)", () => {
    expect(asce7SnowLoadsInputSchema.safeParse({ ...BASE_INPUT, pg_psf: 40 }).success).toBe(false);
    expect(asce7SnowLoadsInputSchema.safeParse({ ...BASE_INPUT, roof_slope_deg: 10, roof_pitch_in_per_ft: 4 }).success).toBe(false);
    expect(asce7SnowLoadsInputSchema.safeParse({ ...BASE_INPUT, step_height_ft: undefined }).success).toBe(false);
    expect(
      asce7SnowLoadsInputSchema.safeParse({
        ...BASE_INPUT,
        upper_roof_fetch_ft: undefined,
        lower_roof_fetch_ft: undefined,
      }).success,
    ).toBe(false);
    expect(asce7SnowLoadsInputSchema.safeParse({ ...BASE_INPUT, extra_key: 1 }).success).toBe(false);
  });

  it("round-trips live sheet block options cleanly and refuses unknown block options", () => {
    const flat = asce7SnowLoadsSheetOptions(BASE_INPUT);
    if ("refused" in flat) throw new Error(flat.refused);
    const spec = asce7SnowLoadsSheetSpec({ options: flat.options });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.template).toBe(ASCE7_SNOW_LOADS_CALC_ID);
    expect(spec.title).toContain("Low Roof B");
    expect(spec.sections?.length).toBeGreaterThanOrEqual(3);
    expect(spec.result?.label).toContain("105.59 psf");
    expect(spec.result?.label).toContain("PASS");

    const bad = asce7SnowLoadsInputsFromOptions({ ...flat.options, unknown_opt: 123 });
    expect("refused" in bad && bad.refused).toContain("unknown_opt");

    const direct = asce7SnowLoads(asce7SnowLoadsInputSchema.parse(BASE_INPUT));
    expect(direct.status).toBe("pass");
  });
});
