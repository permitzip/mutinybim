// SPDX-License-Identifier: Apache-2.0
import type { CalcReferenceCase } from "@permitzip/bim-pack/runtime";
import { ASCE7_SNOW_LOADS_CALC_ID, ASCE7_SNOW_LOADS_CALC_VERSION } from "./asce7-snow-loads-id";

const SRC = "Synthetic value for a hand-worked reference case";
const s = (value: number) => ({ value, source: SRC });

/**
 * struct.asce7_snow_loads, worked by hand from ASCE/SEI 7-22 Chapter 7:
 *   - §7.3 Eq. 7.3-1 flat roof snow load (reliability-targeted p_g, no I_s)
 *   - §7.3.3 & Table 7.3-4 low-slope minimum snow load p_m
 *   - §7.4 Eq. 7.4-1 & Fig. 7.4-1 roof slope factor C_s and p_s
 *   - §7.6.1 Eq. 7.6-1 unbalanced gable loads and winter wind parameter W_2
 *   - §7.7.1, §7.7.2 & §7.8 leeward/windward step & parapet drifts
 *   - §7.10 rain-on-snow surcharge (+8 psf strength-level)
 *
 * All inputs are synthetic, not from any real project.
 */
export const ASCE7_SNOW_LOADS_REFERENCES: readonly CalcReferenceCase[] = [
  {
    calc: ASCE7_SNOW_LOADS_CALC_ID,
    version: ASCE7_SNOW_LOADS_CALC_VERSION,
    label: "Flat heated Risk Category II roof with leeward + windward step drift (pass)",
    inputs: {
      mark: "Low Roof B",
      pg_psf: s(40),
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
      winter_wind_parameter_w2: s(0.55),
      provided_capacity_psf: s(120),
    },
    expect: {
      pf: { value: 28, unit: "psf", tol: 0.01 },
      pm: { value: 30, unit: "psf", tol: 0.01 },
      cs: { value: 1, unit: null, tol: 0.001 },
      ps: { value: 28, unit: "psf", tol: 0.01 },
      rain_surcharge: { value: 0, unit: "psf", tol: 0.01 },
      uniform_gov: { value: 30, unit: "psf", tol: 0.01 },
      gamma: { value: 19.2, unit: "lb/ft3", tol: 0.01 },
      hb: { value: 1.458, unit: "ft", tol: 0.005 },
      hc: { value: 4.542, unit: "ft", tol: 0.005 },
      hd_lee: { value: 4.041, unit: "ft", tol: 0.005 },
      hd_wind: { value: 2.535, unit: "ft", tol: 0.005 },
      hd: { value: 4.041, unit: "ft", tol: 0.005 },
      pd: { value: 77.59, unit: "psf", tol: 0.02 },
      wd: { value: 16.16, unit: "ft", tol: 0.02 },
      drift_peak: { value: 105.59, unit: "psf", tol: 0.02 },
      governing_psf: { value: 105.59, unit: "psf", tol: 0.02 },
      utilization: { value: 0.88, unit: null, tol: 0.005 },
    },
    source: {
      kind: "hand",
      steps: [
        "Table 7.3-1 (Terrain C, partially exposed): Ce = 1.0; Table 7.3-2 (heated): Ct = 1.0",
        "Eq. 7.3-1 (no Is in ASCE 7-22): pf = 0.7 × 1.0 × 1.0 × 40 = 28.00 psf; Fig. 7.4-1 (0°): Cs = 1.0 → ps = 28.00 psf",
        "§7.3.3 & Table 7.3-4 (RC II cap 30 psf, slope <= 15°): pm = min(40, 30) = 30.00 psf; §7.10 rain-on-snow not triggered (pg = 40 > 30)",
        "Eq. 7.7-1: gamma = min(0.13 × 40 + 14, 30) = 19.20 pcf; hb = 28.00 / 19.20 = 1.458 ft; hc = 6.0 - 1.458 = 4.542 ft (hc/hb = 3.11 >= 0.2)",
        "Eq. 7.6-1 leeward (lu = 100 ft, W2 = 0.55): hd_lee = 1.5 × sqrt(40^0.74 × 100^0.70 × 0.55^1.7 / 19.2) = 4.041 ft",
        "§7.7.2 windward (ll = 60 ft): hd_wind = 0.75 × 1.5 × sqrt(40^0.74 × 60^0.70 × 0.55^1.7 / 19.2) = 2.535 ft",
        "Governing hd = min(max(4.041, 2.535), 4.542) = 4.041 ft; wd = 4 × 4.041 = 16.16 ft; pd = 4.041 × 19.20 = 77.59 psf",
        "Peak total snow load = ps + pd = 28.00 + 77.59 = 105.59 psf; utilization = 105.59 / 120 = 0.880 (pass)",
      ],
    },
  },
  {
    calc: ASCE7_SNOW_LOADS_CALC_ID,
    version: ASCE7_SNOW_LOADS_CALC_VERSION,
    label: "Low-snow shed roof with ASCE 7-22 §7.10 rain-on-snow surcharge (+8 psf)",
    inputs: {
      pg_psf: s(20),
      risk_category: "II",
      terrain_category: "B",
      roof_exposure: "fully_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      roof_geometry: "shed",
      roof_slope_deg: 1.0,
      eave_to_ridge_ft: 80,
      surface_type: "all_other",
    },
    expect: {
      pf: { value: 12.6, unit: "psf", tol: 0.01 },
      pm: { value: 20, unit: "psf", tol: 0.01 },
      cs: { value: 1, unit: null, tol: 0.001 },
      ps: { value: 12.6, unit: "psf", tol: 0.01 },
      rain_surcharge: { value: 8, unit: "psf", tol: 0.01 },
      uniform_gov: { value: 20.6, unit: "psf", tol: 0.01 },
      gamma: { value: 16.6, unit: "lb/ft3", tol: 0.01 },
      hb: { value: 0.759, unit: "ft", tol: 0.005 },
      governing_psf: { value: 20.6, unit: "psf", tol: 0.01 },
    },
    source: {
      kind: "hand",
      steps: [
        "Table 7.3-1 (Terrain B, fully exposed): Ce = 0.9; Table 7.3-2 (heated): Ct = 1.0",
        "Eq. 7.3-1: pf = 0.7 × 0.9 × 1.0 × 20 = 12.60 psf; Fig. 7.4-1 (1.0°): Cs = 1.0 → ps = 12.60 psf",
        "§7.3.3 & Table 7.3-4 (RC II cap 30 psf, slope 1.0° <= 15°): pm = min(20, 30) = 20.00 psf",
        "§7.10 rain-on-snow: 0 < pg = 20 <= 30 and slope 1.0° < W/50 = 80/50 = 1.6° → +8.00 psf strength-level surcharge → ps + 8 = 20.60 psf",
        "Uniform governing = max(20.60, 20.00) = 20.60 psf (balanced_plus_rain_on_snow); gamma = 16.60 pcf; hb = 12.60 / 16.60 = 0.759 ft",
      ],
    },
  },
  {
    calc: ASCE7_SNOW_LOADS_CALC_ID,
    version: ASCE7_SNOW_LOADS_CALC_VERSION,
    label: "Steep slippery warm 6:12 gable roof with §7.6.1 unbalanced leeward drift (W = 30 ft)",
    inputs: {
      pg_psf: s(60),
      risk_category: "III",
      terrain_category: "D",
      roof_exposure: "fully_exposed",
      thermal_condition: "heated",
      heated_ct: { value: 1, source: "Illustrative heated roof, ASCE 7-22 §7.3.2" },
      roof_geometry: "gable",
      roof_pitch_in_per_ft: 6,
      surface_type: "unobstructed_slippery",
      warm_slippery_qualified: true,
      eave_to_ridge_ft: 30,
      winter_wind_parameter_w2: s(0.45),
      provided_capacity_psf: s(75),
    },
    expect: {
      pf: { value: 33.6, unit: "psf", tol: 0.01 },
      cs: { value: 0.6682, unit: null, tol: 0.001 },
      ps: { value: 22.45, unit: "psf", tol: 0.02 },
      gamma: { value: 21.8, unit: "lb/ft3", tol: 0.01 },
      hb: { value: 1.03, unit: "ft", tol: 0.005 },
      gable_windward: { value: 6.74, unit: "psf", tol: 0.02 },
      gable_leeward: { value: 60.03, unit: "psf", tol: 0.03 },
      gable_width: { value: 9.19, unit: "ft", tol: 0.02 },
      governing_psf: { value: 60.03, unit: "psf", tol: 0.03 },
      utilization: { value: 0.8, unit: null, tol: 0.005 },
    },
    source: {
      kind: "hand",
      steps: [
        "Table 7.3-1 (Terrain D, fully exposed): Ce = 0.8; Table 7.3-2 (heated): Ct = 1.0",
        "Eq. 7.3-1: pf = 0.7 × 0.8 × 1.0 × 60 = 33.60 psf; pitch 6/12 → slope = atan(0.5) = 26.565° (> 15°, so pm N/A)",
        "Fig. 7.4-1a (warm unobstructed slippery, §7.4.1 qualified): Cs = 1 - (26.565 - 5) / 65 = 0.6682 → ps = 22.45 psf",
        "Eq. 7.7-1: gamma = 0.13 × 60 + 14 = 21.80 pcf; hb = 22.45 / 21.80 = 1.030 ft",
        "§7.6.1 gable (2.38° <= 26.57° <= 30.26°, W = 30 ft > 20 ft, S = 12/6 = 2): windward = 0.3 × 22.45 = 6.74 psf",
        "Eq. 7.6-1: hd_gable = 1.5 × sqrt(60^0.74 × 30^0.70 × 0.45^1.7 / 21.8) = 2.438 ft; surcharge = 2.438 × 21.80 / sqrt(2) = 37.58 psf",
        "Leeward peak = 22.45 + 37.58 = 60.03 psf over width (8/3) × 2.438 × sqrt(2) = 9.19 ft; utilization = 60.03 / 75 = 0.800 (pass)",
      ],
    },
  },
  {
    calc: ASCE7_SNOW_LOADS_CALC_ID,
    version: ASCE7_SNOW_LOADS_CALC_VERSION,
    label: "Unheated Risk Category IV parapet windward drift clipped by clear height (fail)",
    inputs: {
      pg_psf: s(140),
      risk_category: "IV",
      terrain_category: "B",
      roof_exposure: "sheltered",
      thermal_condition: "unheated",
      roof_geometry: "flat",
      roof_slope_deg: 0,
      step_height_ft: 7.0,
      lower_roof_fetch_ft: 180,
      winter_wind_parameter_w2: s(0.65),
      provided_capacity_psf: s(140),
    },
    expect: {
      pf: { value: 141.12, unit: "psf", tol: 0.01 },
      pm: { value: 40, unit: "psf", tol: 0.01 },
      cs: { value: 1, unit: null, tol: 0.001 },
      ps: { value: 141.12, unit: "psf", tol: 0.01 },
      gamma: { value: 30, unit: "lb/ft3", tol: 0.01 },
      hb: { value: 4.704, unit: "ft", tol: 0.005 },
      hc: { value: 2.296, unit: "ft", tol: 0.005 },
      hd_wind: { value: 5.457, unit: "ft", tol: 0.005 },
      hd: { value: 2.296, unit: "ft", tol: 0.005 },
      pd: { value: 68.88, unit: "psf", tol: 0.02 },
      wd: { value: 18.37, unit: "ft", tol: 0.02 },
      drift_peak: { value: 210, unit: "psf", tol: 0.02 },
      governing_psf: { value: 210, unit: "psf", tol: 0.02 },
      utilization: { value: 1.5, unit: null, tol: 0.005 },
    },
    source: {
      kind: "hand",
      steps: [
        "Table 7.3-1 (Terrain B, sheltered): Ce = 1.2; Table 7.3-2 (unheated): Ct = 1.2",
        "Eq. 7.3-1: pf = 0.7 × 1.2 × 1.2 × 140 = 141.12 psf; Cs = 1.0 → ps = 141.12 psf; Table 7.3-4 (RC IV): pm = min(140, 40) = 40.00 psf",
        "Eq. 7.7-1: gamma = min(0.13 × 140 + 14, 30) = min(32.2, 30) = 30.00 pcf (capped); hb = 141.12 / 30 = 4.704 ft",
        "Clear height: hc = 7.0 - 4.704 = 2.296 ft (hc/hb = 0.488 >= 0.2, drift applies)",
        "§7.8 / §7.7.2 parapet windward (ll = 180 ft, W2 = 0.65): hd_wind_raw = 0.75 × 1.5 × sqrt(140^0.74 × 180^0.70 × 0.65^1.7 / 30) = 5.457 ft",
        "Clipped to hc: hd = min(5.457, 2.296) = 2.296 ft; width wd = min(4 × 5.457² / 2.296, 8 × 2.296) = min(51.88, 18.37) = 18.37 ft",
        "pd = 2.296 × 30 = 68.88 psf; peak = 141.12 + 68.88 = 210.00 psf; utilization = 210.00 / 140 = 1.500 (fail)",
      ],
    },
  },
];
