// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import {
  CalcRangeError,
  givenCite,
  notChecked,
  roundTo,
  sourced,
  type CalcCitation,
  type CalcIssueRow,
  type CalcStepRow,
  type CalcValueRow,
} from "./calc-inputs";
import { ASCE7_SNOW_LOADS_CALC_ID, ASCE7_SNOW_LOADS_CALC_VERSION } from "./asce7-snow-loads-id";
import { ASCE7_SNOW_LOADS_REFERENCES } from "./asce7-snow-loads-references";

/**
 * `struct.asce7_snow_loads`: ASCE/SEI 7-22 Chapter 7 Roof Snow & Drift Loads.
 *
 * Key ASCE 7-22 provisions implemented:
 * - Reliability-targeted strength-level ground snow load `p_g` by Risk Category
 *   (ASCE 7-22 §7.2, Fig. 7.2-1 / Hazard Tool) — NO snow importance factor `I_s`.
 *   LRFD uses 1.0 S; ASD uses 0.7 S.
 * - Flat roof snow load `p_f = 0.7 · C_e · C_t · p_g` (§7.3, Eq. 7.3-1).
 * - Exposure factor `C_e` (Table 7.3-1) and Thermal factor `C_t` (Table 7.3-2).
 * - Minimum snow load for low-slope roofs (<= 15°) `p_m = min(p_g, p_m,max)`
 *   (§7.3.3 & Table 7.3-4: 25 / 30 / 35 / 40 psf for Risk Categories I–IV),
 *   evaluated as a separate uniform load case (not combined with drift).
 * - Sloped roof snow load `p_s = C_s · p_f` (§7.4, Eq. 7.4-1 & Fig. 7.4-1a/b/c).
 * - Snow density `gamma = min(0.13 · p_g + 14, 30)` pcf and balanced depth
 *   `h_b = p_s / gamma` (§7.7.1, Eq. 7.7-1).
 * - Rain-on-snow surcharge `+8 psf` strength-level (§7.10) when
 *   `0 < p_g <= p_m,max` and `roof_slope_deg < W / 50`.
 * - Unbalanced gable roof snow loads (§7.6.1 & Eq. 7.6-1) for slopes between
 *   2.38° (0.5/12) and 30.26° (7/12), both narrow (W <= 20 ft) and standard.
 * - Leeward and windward roof step / parapet snow drifts (§7.7 & §7.8) using
 *   ASCE 7-22 winter wind parameter `W_2` in Eq. 7.6-1:
 *     `h_d = 1.5 · sqrt(p_g^0.74 · l_u^0.70 · W_2^1.7 / gamma)`.
 */

export { ASCE7_SNOW_LOADS_CALC_ID, ASCE7_SNOW_LOADS_CALC_VERSION } from "./asce7-snow-loads-id";

const asce = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ASCE/SEI 7",
  edition: "7-22",
  clause,
  detail,
  text: `ASCE 7-22 ${clause}: ${detail}`,
});

export const ASCE7_22_SNOW_EQ = {
  flatRoof: "7.3-1",
  slopedRoof: "7.4-1",
  driftHeight: "7.6-1",
  snowDensity: "7.7-1",
} as const;
const EQ = ASCE7_22_SNOW_EQ;

export const SNOW_FLAT_CITE = asce(`§7.3, Eq. ${EQ.flatRoof}`, "flat roof snow load pf = 0.7·Ce·Ct·pg (reliability-targeted pg by Risk Category; no Is)");
export const SNOW_CE_CITE = asce("§7.3.1, Table 7.3-1", "exposure factor Ce by terrain category and roof exposure");
export const SNOW_CT_CITE = asce("§7.3.2, Table 7.3-2", "thermal factor Ct by structure thermal condition");
export const SNOW_PM_CITE = asce("§7.3.3, Table 7.3-4", "minimum snow load for low-slope roofs pm = min(pg, pm,max) as separate uniform case (25/30/35/40 psf for RC I–IV)");
export const SNOW_SLOPED_CITE = asce(`§7.4, Eq. ${EQ.slopedRoof} & Fig. 7.4-1`, "sloped roof snow load ps = Cs·pf");
export const SNOW_DENSITY_CITE = asce(`§7.7.1, Eq. ${EQ.snowDensity}`, "snow density gamma = min(0.13·pg + 14, 30) pcf and balanced depth hb = ps / gamma");
export const SNOW_RAIN_CITE = asce("§7.10", "rain-on-snow surcharge (+8 psf strength-level) when 0 < pg <= pm,max and slope < W/50");
export const SNOW_UNBALANCED_GABLE_CITE = asce(`§7.6.1, Eq. ${EQ.driftHeight}`, "unbalanced hip/gable roof snow loads for slopes 0.5/12 (2.38°) to 7/12 (30.26°)");
export const SNOW_DRIFT_CITE = asce(`§7.7.1, §7.7.2, §7.8 & Eq. ${EQ.driftHeight}`, "leeward and windward step/parapet drifts hd = 1.5·sqrt(pg^0.74·lu^0.70·W2^1.7/gamma)");
export const SNOW_W2_DEFAULT_CITE = asce("§7.6.1, Fig. 7.6-1", "winter wind parameter W2 omitted; using conservative default W2 = 0.70");

export const ASCE7_SNOW_INPUTS_NOTE =
  "Inputs taken as given: ASCE 7-22 ground snow load pg is reliability-targeted (strength-level) for the stated Risk Category with no separate importance factor Is (LRFD uses 1.0S; ASD uses 0.7S). Obtain pg and site winter wind parameter W2 from ASCE 7-22 Fig. 7.2-1 / Fig. 7.6-1 or the ASCE 7 Hazard Tool, and verify every input and result with an independent hand calculation.";

export const ASCE7_SNOW_SCOPE_NOTE =
  "Covers ASCE 7-22 Ch. 7 flat/sloped balanced loads, low-slope minimum pm, §7.10 rain-on-snow surcharge, §7.6.1 gable unbalanced loads, and §7.7–§7.8 leeward/windward step/parapet drifts. Curved/sawtooth/dome roofs (§7.4.3, §7.6.2–§7.6.4), partial loading (§7.5), sliding snow (§7.9), ponding instability (§7.11), and adjacent-building separation reduction (§7.7.2) are not checked.";

export const SNOW_RISK_CATEGORIES = ["I", "II", "III", "IV"] as const;
export type SnowRiskCategory = (typeof SNOW_RISK_CATEGORIES)[number];

export const SNOW_TERRAIN_CATEGORIES = ["B", "C", "D", "above_treeline", "alaska_treeless"] as const;
export type SnowTerrainCategory = (typeof SNOW_TERRAIN_CATEGORIES)[number];

export const SNOW_ROOF_EXPOSURES = ["fully_exposed", "partially_exposed", "sheltered"] as const;
export type SnowRoofExposure = (typeof SNOW_ROOF_EXPOSURES)[number];

export const SNOW_THERMAL_CONDITIONS = [
  "heated",
  "just_above_freezing",
  "unheated",
  "freezer",
  "continuously_heated_greenhouse",
] as const;
export type SnowThermalCondition = (typeof SNOW_THERMAL_CONDITIONS)[number];

export const SNOW_ROOF_GEOMETRIES = ["flat", "gable", "shed"] as const;
export type SnowRoofGeometry = (typeof SNOW_ROOF_GEOMETRIES)[number];

export const SNOW_SURFACE_TYPES = ["unobstructed_slippery", "all_other"] as const;
export type SnowSurfaceType = (typeof SNOW_SURFACE_TYPES)[number];

export type SnowGoverningCase =
  | "balanced"
  | "minimum_low_slope"
  | "balanced_plus_rain_on_snow"
  | "unbalanced_gable_leeward"
  | "step_drift_peak";

export type SnowCapacityStatus = "pass" | "fail" | "not_checked";

/** ASCE 7-22 Table 7.3-1: Exposure Factor Ce. Null means sheltered does not occur. */
export const ASCE7_22_EXPOSURE_FACTOR: Readonly<Record<SnowTerrainCategory, Readonly<Record<SnowRoofExposure, number | null>>>> = {
  B: { fully_exposed: 0.9, partially_exposed: 1.0, sheltered: 1.2 },
  C: { fully_exposed: 0.9, partially_exposed: 1.0, sheltered: 1.1 },
  D: { fully_exposed: 0.8, partially_exposed: 0.9, sheltered: 1.0 },
  above_treeline: { fully_exposed: 0.7, partially_exposed: 0.8, sheltered: null },
  alaska_treeless: { fully_exposed: 0.7, partially_exposed: 0.8, sheltered: null },
};

/** ASCE 7-22 Table 7.3-2: Thermal Factor Ct. */
export const ASCE7_22_THERMAL_FACTOR: Readonly<Record<SnowThermalCondition, number>> = {
  heated: 1.0,
  just_above_freezing: 1.1,
  unheated: 1.2,
  freezer: 1.3,
  continuously_heated_greenhouse: 0.85,
};

/** ASCE 7-22 Table 7.3-4: Strength-level minimum roof snow load upper cap pm,max (psf) by Risk Category. */
export const ASCE7_22_PM_CAP_PSF: Readonly<Record<SnowRiskCategory, number>> = {
  I: 25,
  II: 30,
  III: 35,
  IV: 40,
};

/** ASCE 7-22 §7.10 strength-level rain-on-snow surcharge (psf). */
export const ASCE7_22_RAIN_ON_SNOW_PSF = 8;

/** Conservative fallback W2 when omitted for drift calculations (emits Not checked warning). */
export const DEFAULT_WINTER_WIND_W2 = 0.7;

export const asce7SnowLoadsInputSchema = z
  .object({
    /** Optional roof or zone mark for sheet block headings (e.g. "Low Roof B"). */
    mark: z.string().trim().min(1).max(80).optional(),
    /** Reliability-targeted strength-level ground snow load pg (psf) for the stated Risk Category (ASCE 7-22 Fig. 7.2-1 / Hazard Tool; no Is). */
    pg_psf: sourced(z.number().finite().min(0).max(500)),
    /** Risk Category matching the mapped reliability-targeted pg (also sets Table 7.3-4 low-slope pm,max cap). */
    risk_category: z.enum(SNOW_RISK_CATEGORIES),
    /** Terrain / Surface Roughness Category (ASCE 7-22 Table 7.3-1). */
    terrain_category: z.enum(SNOW_TERRAIN_CATEGORIES),
    /** Roof exposure condition (ASCE 7-22 Table 7.3-1). */
    roof_exposure: z.enum(SNOW_ROOF_EXPOSURES),
    /** Structure thermal condition (ASCE 7-22 Table 7.3-2). */
    thermal_condition: z.enum(SNOW_THERMAL_CONDITIONS),
    /** Heated roofs require a project Ct for the insulation and ventilation condition (§7.3.2). */
    heated_ct: sourced(z.number().finite().min(1).max(1.2)).optional(),
    /** Roof geometry: flat, gable, or shed (monoslope). Defaults to "flat". */
    roof_geometry: z.enum(SNOW_ROOF_GEOMETRIES).default("flat"),
    /** Roof slope angle in degrees (mutually exclusive with roof_pitch_in_per_ft; defaults to 0°). */
    roof_slope_deg: z.number().finite().min(0).max(89).optional(),
    /** Roof pitch rise in inches per 12 in run (e.g. 4 for 4:12; mutually exclusive with roof_slope_deg). */
    roof_pitch_in_per_ft: z.number().finite().min(0).max(120).optional(),
    /** Roof surface slipperiness for Fig. 7.4-1 slope factor Cs. Defaults to "all_other". */
    surface_type: z.enum(SNOW_SURFACE_TYPES).default("all_other"),
    /** For warm roofs (Ct <= 1.0) with unobstructed slippery surfaces, confirms ASCE 7-22 §7.4.1 ventilation (R >= 20) or unventilated insulation (R >= 30) to use Fig. 7.4-1a dashed curve. Defaults to true when surface_type is unobstructed_slippery. */
    warm_slippery_qualified: z.boolean().optional(),
    /** Horizontal eave-to-ridge distance W (ft), used for §7.10 rain-on-snow slope threshold (W/50) and §7.6.1 unbalanced gable loads. */
    eave_to_ridge_ft: z.number().finite().positive().max(2000).optional(),
    /** For narrow gable roofs (W <= 20 ft, §7.6.1), indicates simply supported prismatic members spanning ridge-to-eave (windward 0, leeward uniform pg). Defaults to true when W <= 20 ft. */
    simple_prismatic_members: z.boolean().optional(),
    /** Site winter wind parameter W2 (ASCE 7-22 Fig. 7.6-1 / Hazard Tool, typically 0.25–0.70). If omitted when drift is evaluated, conservative 0.70 is used with a warning. */
    winter_wind_parameter_w2: sourced(z.number().finite().min(0.1).max(1.0)).optional(),
    /** Vertical height hr (ft) of roof step or parapet above the lower roof surface (§7.7 / §7.8). */
    step_height_ft: z.number().finite().positive().max(200).optional(),
    /** Upwind fetch length lu (ft) of the upper roof for leeward drift (§7.7.1). */
    upper_roof_fetch_ft: z.number().finite().positive().max(2000).optional(),
    /** Upwind fetch length ll (ft) of the lower roof for windward drift against a step or parapet (§7.7.2 / §7.8). */
    lower_roof_fetch_ft: z.number().finite().positive().max(2000).optional(),
    /** Optional strength-level roof snow capacity (psf) to check against governing snow load. */
    provided_capacity_psf: sourced(z.number().finite().positive().max(1000)).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    if ((i.thermal_condition === "heated") !== (i.heated_ct !== undefined)) {
      ctx.addIssue({ code: "custom", path: ["heated_ct"], message:
        "For heated roofs only, give heated_ct with its source for the actual insulation and ventilation condition (§7.3.2)." });
    }
    if (ASCE7_22_EXPOSURE_FACTOR[i.terrain_category][i.roof_exposure] === null) {
      ctx.addIssue({
        code: "custom",
        path: ["roof_exposure"],
        message: `ASCE 7-22 Table 7.3-1: sheltered roofs do not occur in terrain category "${i.terrain_category}". Choose "fully_exposed" or "partially_exposed".`,
      });
    }
    if (i.roof_slope_deg !== undefined && i.roof_pitch_in_per_ft !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["roof_pitch_in_per_ft"],
        message: "Give either roof_slope_deg or roof_pitch_in_per_ft, not both.",
      });
    }
    const hasFetch = i.upper_roof_fetch_ft !== undefined || i.lower_roof_fetch_ft !== undefined;
    if (hasFetch && i.step_height_ft === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["step_height_ft"],
        message: "Give step_height_ft (hr) alongside upper_roof_fetch_ft or lower_roof_fetch_ft to compute clear height hc and snow drift.",
      });
    }
    if (i.step_height_ft !== undefined && !hasFetch) {
      ctx.addIssue({
        code: "custom",
        path: ["upper_roof_fetch_ft"],
        message: "Give upper_roof_fetch_ft (lu) and/or lower_roof_fetch_ft (ll) alongside step_height_ft to compute leeward or windward drift.",
      });
    }
  });

export type Asce7SnowLoadsInput = z.input<typeof asce7SnowLoadsInputSchema>;
export type Asce7SnowLoadsParsed = z.output<typeof asce7SnowLoadsInputSchema>;

/** ASCE 7-22 Fig. 7.4-1 roof slope factor Cs. */
export function roofSlopeFactorCs(
  slopeDeg: number,
  ct: number,
  surfaceType: SnowSurfaceType,
  warmSlipperyQualified = true,
): { readonly cs: number; readonly curve: string } {
  const linear = (startDeg: number, endDeg: number): number => {
    if (slopeDeg <= startDeg) return 1.0;
    if (slopeDeg >= endDeg) return 0.0;
    return (endDeg - slopeDeg) / (endDeg - startDeg);
  };
  const slippery = surfaceType === "unobstructed_slippery";
  if (ct <= 1.0) {
    if (slippery && warmSlipperyQualified) {
      return { cs: linear(5, 70), curve: "Fig. 7.4-1a (warm, unobstructed slippery, 5°–70°)" };
    }
    return { cs: linear(30, 70), curve: "Fig. 7.4-1a (warm, all other surfaces, 30°–70°)" };
  }
  if (ct <= 1.1) {
    if (slippery) {
      return { cs: linear(10, 70), curve: "Fig. 7.4-1b (cold Ct = 1.1, unobstructed slippery, 10°–70°)" };
    }
    return { cs: linear(37.5, 70), curve: "Fig. 7.4-1b (cold Ct = 1.1, all other surfaces, 37.5°–70°)" };
  }
  if (slippery) {
    return { cs: linear(15, 70), curve: "Fig. 7.4-1c (cold Ct >= 1.2, unobstructed slippery, 15°–70°)" };
  }
  return { cs: linear(45, 70), curve: "Fig. 7.4-1c (cold Ct >= 1.2, all other surfaces, 45°–70°)" };
}

/** ASCE 7-22 Eq. 7.6-1 closed-form snow drift height hd (ft). */
export function driftHeightEq761Ft(pgPsf: number, fetchFt: number, w2: number, gammaPcf: number): number {
  if (pgPsf <= 0 || fetchFt <= 0 || w2 <= 0) return 0;
  // The drift equation uses at least 20 ft of fetch even on a shorter roof.
  const val = 1.5 * Math.sqrt((pgPsf ** 0.74 * Math.max(20, fetchFt) ** 0.7 * w2 ** 1.7) / gammaPcf);
  if (!Number.isFinite(val)) throw new CalcRangeError();
  return val;
}

export interface SnowUnbalancedGableResult {
  readonly applicable: boolean;
  readonly checked: boolean;
  readonly mode: "narrow_prismatic" | "standard" | "not_applicable" | "not_checked";
  readonly windwardPsf: number | null;
  readonly leewardSurchargePsf: number | null;
  readonly leewardPeakPsf: number | null;
  readonly surchargeWidthFt: number | null;
  readonly hdGableFt: number | null;
  readonly slopeRatioS: number | null;
}

export interface SnowStepDriftResult {
  readonly evaluated: boolean;
  readonly applicable: boolean;
  readonly skipReason: string | null;
  readonly stepHeightFt: number | null;
  readonly clearHeightHcFt: number | null;
  readonly hcOverHb: number | null;
  readonly hdLeeRawFt: number | null;
  readonly hdWindRawFt: number | null;
  readonly hdLeeClippedFt: number | null;
  readonly hdWindClippedFt: number | null;
  readonly pdLeePsf: number | null;
  readonly pdWindPsf: number | null;
  readonly governingDirection: "leeward" | "windward" | null;
  readonly hdUnclippedFt: number | null;
  readonly hdFt: number | null;
  readonly clippedByHc: boolean;
  readonly pdPsf: number | null;
  readonly wdFt: number | null;
  readonly totalPeakPsf: number | null;
}

export interface Asce7SnowLoadsResult {
  readonly pgPsf: number;
  readonly riskCategory: SnowRiskCategory;
  readonly terrainCategory: SnowTerrainCategory;
  readonly roofExposure: SnowRoofExposure;
  readonly thermalCondition: SnowThermalCondition;
  readonly roofGeometry: SnowRoofGeometry;
  readonly surfaceType: SnowSurfaceType;
  readonly roofSlopeDeg: number;
  readonly roofPitchInPerFt: number;
  readonly ce: number;
  readonly ct: number;
  readonly cs: number;
  readonly csCurve: string;
  readonly pfPsf: number;
  readonly psPsf: number;
  readonly isLowSlope: boolean;
  readonly pmCapPsf: number;
  readonly pmPsf: number | null;
  readonly rainOnSnowChecked: boolean;
  readonly rainOnSnowApplies: boolean;
  readonly rainOnSnowPsf: number;
  readonly balancedWithRainPsf: number;
  readonly uniformGoverningPsf: number;
  readonly gammaPcf: number;
  readonly hbFt: number;
  readonly w2Used: number | null;
  readonly w2Assumed: boolean;
  readonly unbalancedGable: SnowUnbalancedGableResult;
  readonly stepDrift: SnowStepDriftResult;
  readonly governingPsf: number;
  readonly governingCase: SnowGoverningCase;
  readonly providedCapacityPsf: number | null;
  readonly utilization: number | null;
  readonly status: SnowCapacityStatus;
}

/** Pure ASCE 7-22 Chapter 7 roof snow and drift physics on validated inputs. */
export function asce7SnowLoads(i: Asce7SnowLoadsParsed): Asce7SnowLoadsResult {
  const pg = i.pg_psf.value;
  const ce = ASCE7_22_EXPOSURE_FACTOR[i.terrain_category][i.roof_exposure];
  if (ce === null) throw new CalcRangeError();
  const ct = i.thermal_condition === "heated" ? i.heated_ct?.value : ASCE7_22_THERMAL_FACTOR[i.thermal_condition];
  if (ct === undefined) throw new CalcRangeError();

  const roofSlopeDeg =
    i.roof_slope_deg !== undefined
      ? i.roof_slope_deg
      : i.roof_pitch_in_per_ft !== undefined
        ? (Math.atan(i.roof_pitch_in_per_ft / 12) * 180) / Math.PI
        : 0;
  const roofPitchInPerFt =
    i.roof_pitch_in_per_ft !== undefined
      ? i.roof_pitch_in_per_ft
      : Math.tan((roofSlopeDeg * Math.PI) / 180) * 12;

  // Eq. 7.3-1: Flat roof snow load (reliability-targeted pg, no Is).
  const pfPsf = 0.7 * ce * ct * pg;

  // §7.4, Eq. 7.4-1 & Fig. 7.4-1: Sloped roof snow load.
  const warmQualified = i.warm_slippery_qualified ?? true;
  const { cs, curve: csCurve } = roofSlopeFactorCs(roofSlopeDeg, ct, i.surface_type, warmQualified);
  const psPsf = cs * pfPsf;

  // §7.3.3 & Table 7.3-4: Minimum snow load for low-slope roofs (<= 15°).
  const isLowSlope = roofSlopeDeg <= 15;
  const pmCapPsf = ASCE7_22_PM_CAP_PSF[i.risk_category];
  const pmPsf = isLowSlope ? Math.min(pg, pmCapPsf) : null;

  // §7.10: Rain-on-snow surcharge (+8 psf strength-level when 0 < pg <= pm,max and slope < W/50).
  let rainOnSnowChecked = true;
  let rainOnSnowApplies = false;
  if (pg > 0 && pg <= pmCapPsf) {
    if (i.eave_to_ridge_ft !== undefined) {
      rainOnSnowApplies = roofSlopeDeg < i.eave_to_ridge_ft / 50;
    } else if (roofSlopeDeg === 0) {
      // For any positive eave-to-ridge distance W, 0° < W/50 holds unconditionally.
      rainOnSnowApplies = true;
    } else {
      rainOnSnowChecked = false;
    }
  }
  const rainOnSnowPsf = rainOnSnowApplies ? ASCE7_22_RAIN_ON_SNOW_PSF : 0;
  const balancedWithRainPsf = psPsf + rainOnSnowPsf;
  const uniformGoverningPsf = Math.max(balancedWithRainPsf, pmPsf ?? 0);

  // §7.7.1, Eq. 7.7-1: Snow density and balanced snow depth.
  const gammaPcf = Math.min(0.13 * pg + 14, 30);
  const hbFt = gammaPcf > 0 ? psPsf / gammaPcf : 0;

  // Track whether W2 is needed for unbalanced gable drift or step/parapet drift.
  const gableInSlopeRange = i.roof_geometry === "gable" && roofSlopeDeg >= 2.38 && roofSlopeDeg <= 30.26;
  const gableNeedsW2 =
    gableInSlopeRange &&
    i.eave_to_ridge_ft !== undefined &&
    !(i.eave_to_ridge_ft <= 20 && (i.simple_prismatic_members ?? true));
  const stepRequested = i.step_height_ft !== undefined;
  const w2Needed = gableNeedsW2 || stepRequested;
  const w2Assumed = w2Needed && i.winter_wind_parameter_w2 === undefined;
  const w2Used = w2Needed ? (i.winter_wind_parameter_w2?.value ?? DEFAULT_WINTER_WIND_W2) : (i.winter_wind_parameter_w2?.value ?? null);

  // §7.6.1: Unbalanced gable roof snow load.
  let unbalancedGable: SnowUnbalancedGableResult = {
    applicable: false,
    checked: true,
    mode: "not_applicable",
    windwardPsf: null,
    leewardSurchargePsf: null,
    leewardPeakPsf: null,
    surchargeWidthFt: null,
    hdGableFt: null,
    slopeRatioS: null,
  };
  if (gableInSlopeRange) {
    if (i.eave_to_ridge_ft === undefined) {
      unbalancedGable = {
        applicable: true,
        checked: false,
        mode: "not_checked",
        windwardPsf: null,
        leewardSurchargePsf: null,
        leewardPeakPsf: null,
        surchargeWidthFt: null,
        hdGableFt: null,
        slopeRatioS: null,
      };
    } else if (i.eave_to_ridge_ft <= 20 && (i.simple_prismatic_members ?? true)) {
      // Narrow gable roof with simply supported prismatic members (§7.6.1): windward 0, leeward uniform pg (no Is in 7-22).
      unbalancedGable = {
        applicable: true,
        checked: true,
        mode: "narrow_prismatic",
        windwardPsf: 0,
        leewardSurchargePsf: Math.max(0, pg - psPsf),
        leewardPeakPsf: pg,
        surchargeWidthFt: i.eave_to_ridge_ft,
        hdGableFt: null,
        slopeRatioS: 1 / Math.tan((roofSlopeDeg * Math.PI) / 180),
      };
    } else {
      const slopeRatioS = 1 / Math.tan((roofSlopeDeg * Math.PI) / 180);
      const hdGableFt = driftHeightEq761Ft(pg, i.eave_to_ridge_ft, w2Used ?? DEFAULT_WINTER_WIND_W2, gammaPcf);
      const leewardSurchargePsf = (hdGableFt * gammaPcf) / Math.sqrt(slopeRatioS);
      const surchargeWidthFt = Math.min((8 / 3) * hdGableFt * Math.sqrt(slopeRatioS), i.eave_to_ridge_ft);
      const windwardPsf = 0.3 * psPsf;
      const leewardPeakPsf = psPsf + leewardSurchargePsf;
      unbalancedGable = {
        applicable: true,
        checked: true,
        mode: "standard",
        windwardPsf,
        leewardSurchargePsf,
        leewardPeakPsf,
        surchargeWidthFt,
        hdGableFt,
        slopeRatioS,
      };
    }
  }

  // §7.7 & §7.8: Leeward and windward step / parapet snow drift.
  let stepDrift: SnowStepDriftResult = {
    evaluated: false,
    applicable: false,
    skipReason: null,
    stepHeightFt: null,
    clearHeightHcFt: null,
    hcOverHb: null,
    hdLeeRawFt: null,
    hdWindRawFt: null,
    hdLeeClippedFt: null,
    hdWindClippedFt: null,
    pdLeePsf: null,
    pdWindPsf: null,
    governingDirection: null,
    hdUnclippedFt: null,
    hdFt: null,
    clippedByHc: false,
    pdPsf: null,
    wdFt: null,
    totalPeakPsf: null,
  };
  if (i.step_height_ft !== undefined) {
    const hr = i.step_height_ft;
    const hc = hr - hbFt;
    const hcOverHb = hbFt > 0 ? hc / hbFt : null;
    if (pg <= 0 || hbFt <= 0) {
      stepDrift = {
        ...stepDrift,
        evaluated: true,
        applicable: false,
        skipReason: "Balanced snow depth hb is zero (pg = 0 or Cs = 0); no snow drift accumulates.",
        stepHeightFt: hr,
        clearHeightHcFt: hc,
        hcOverHb,
        hdFt: 0,
        pdPsf: 0,
        wdFt: 0,
        totalPeakPsf: psPsf,
      };
    } else if (hc <= 0 || (hcOverHb !== null && hcOverHb < 0.2)) {
      stepDrift = {
        ...stepDrift,
        evaluated: true,
        applicable: false,
        skipReason: `ASCE 7-22 §7.7.1: hc / hb = ${roundTo(hcOverHb ?? 0, 3)} < 0.2 (hc = ${roundTo(hc, 3)} ft, hb = ${roundTo(hbFt, 3)} ft); drift load is not required.`,
        stepHeightFt: hr,
        clearHeightHcFt: hc,
        hcOverHb,
        hdFt: 0,
        pdPsf: 0,
        wdFt: 0,
        totalPeakPsf: psPsf,
      };
    } else {
      const w2 = w2Used ?? DEFAULT_WINTER_WIND_W2;
      const hdLeeRawFt = i.upper_roof_fetch_ft !== undefined ? driftHeightEq761Ft(pg, i.upper_roof_fetch_ft, w2, gammaPcf) : null;
      const hdWindRawFt = i.lower_roof_fetch_ft !== undefined ? 0.75 * driftHeightEq761Ft(pg, i.lower_roof_fetch_ft, w2, gammaPcf) : null;
      const hdLeeClippedFt = hdLeeRawFt !== null ? Math.min(hdLeeRawFt, hc) : null;
      const hdWindClippedFt = hdWindRawFt !== null ? Math.min(hdWindRawFt, hc) : null;
      const pdLeePsf = hdLeeClippedFt !== null ? hdLeeClippedFt * gammaPcf : null;
      const pdWindPsf = hdWindClippedFt !== null ? hdWindClippedFt * gammaPcf : null;

      const leeVal = hdLeeRawFt ?? -1;
      const windVal = hdWindRawFt ?? -1;
      const governingDirection: "leeward" | "windward" = leeVal >= windVal ? "leeward" : "windward";
      const hdUnclippedFt = Math.max(hdLeeRawFt ?? 0, hdWindRawFt ?? 0);
      const clippedByHc = hdUnclippedFt > hc;
      const hdFt = Math.min(hdUnclippedFt, hc);
      const pdPsf = hdFt * gammaPcf;
      const wdFt = clippedByHc ? Math.min((4 * hdUnclippedFt * hdUnclippedFt) / hc, 8 * hc) : 4 * hdFt;
      const totalPeakPsf = psPsf + pdPsf;

      stepDrift = {
        evaluated: true,
        applicable: true,
        skipReason: null,
        stepHeightFt: hr,
        clearHeightHcFt: hc,
        hcOverHb,
        hdLeeRawFt,
        hdWindRawFt,
        hdLeeClippedFt,
        hdWindClippedFt,
        pdLeePsf,
        pdWindPsf,
        governingDirection,
        hdUnclippedFt,
        hdFt,
        clippedByHc,
        pdPsf,
        wdFt,
        totalPeakPsf,
      };
    }
  }

  // Governing envelope across balanced, minimum low-slope, rain-on-snow, unbalanced gable, and step drift.
  let governingPsf = psPsf;
  let governingCase: SnowGoverningCase = "balanced";
  if (rainOnSnowApplies && balancedWithRainPsf > governingPsf) {
    governingPsf = balancedWithRainPsf;
    governingCase = "balanced_plus_rain_on_snow";
  }
  if (pmPsf !== null && pmPsf > governingPsf) {
    governingPsf = pmPsf;
    governingCase = "minimum_low_slope";
  }
  if (unbalancedGable.leewardPeakPsf !== null && unbalancedGable.leewardPeakPsf > governingPsf) {
    governingPsf = unbalancedGable.leewardPeakPsf;
    governingCase = "unbalanced_gable_leeward";
  }
  if (stepDrift.applicable && stepDrift.totalPeakPsf !== null && stepDrift.totalPeakPsf > governingPsf) {
    governingPsf = stepDrift.totalPeakPsf;
    governingCase = "step_drift_peak";
  }

  const providedCapacityPsf = i.provided_capacity_psf?.value ?? null;
  const utilization = providedCapacityPsf !== null ? governingPsf / providedCapacityPsf : null;
  const status: SnowCapacityStatus =
    utilization === null ? "not_checked" : utilization <= 1.0 ? "pass" : "fail";

  if (![pfPsf, psPsf, gammaPcf, hbFt, governingPsf].every(Number.isFinite)) {
    throw new CalcRangeError();
  }

  return {
    pgPsf: pg,
    riskCategory: i.risk_category,
    terrainCategory: i.terrain_category,
    roofExposure: i.roof_exposure,
    thermalCondition: i.thermal_condition,
    roofGeometry: i.roof_geometry,
    surfaceType: i.surface_type,
    roofSlopeDeg,
    roofPitchInPerFt,
    ce,
    ct,
    cs,
    csCurve,
    pfPsf,
    psPsf,
    isLowSlope,
    pmCapPsf,
    pmPsf,
    rainOnSnowChecked,
    rainOnSnowApplies,
    rainOnSnowPsf,
    balancedWithRainPsf,
    uniformGoverningPsf,
    gammaPcf,
    hbFt,
    w2Used,
    w2Assumed,
    unbalancedGable,
    stepDrift,
    governingPsf,
    governingCase,
    providedCapacityPsf,
    utilization,
    status,
  };
}

type Output = CalcOutput<Asce7SnowLoadsResult>;

export function runAsce7SnowLoads(i: Asce7SnowLoadsParsed): Output {
  const r = asce7SnowLoads(i);
  const pgCite = givenCite("pg", i.pg_psf, "design_criteria");
  const w2Cite = i.winter_wind_parameter_w2
    ? givenCite("W2", i.winter_wind_parameter_w2, "design_criteria")
    : SNOW_W2_DEFAULT_CITE;
  const capCite = i.provided_capacity_psf ? givenCite("Capacity", i.provided_capacity_psf, "design_criteria") : null;

  const ctCites = i.heated_ct ? [SNOW_CT_CITE, givenCite("Ct", i.heated_ct, "design_criteria")] : [SNOW_CT_CITE];
  const flatCites = [SNOW_FLAT_CITE, SNOW_CE_CITE, ...ctCites, pgCite];
  const slopedCites = [SNOW_SLOPED_CITE, ...flatCites];
  const densityCites = [SNOW_DENSITY_CITE, pgCite];
  const driftCites = [SNOW_DRIFT_CITE, SNOW_DENSITY_CITE, pgCite, w2Cite];

  const values: CalcValueRow[] = [
    { key: "ce", label: `Exposure factor Ce (Terrain ${r.terrainCategory}, ${r.roofExposure.replace(/_/g, " ")})`, value: r.ce, unit: null, cite: [SNOW_CE_CITE] },
    { key: "ct", label: `Thermal factor Ct (${r.thermalCondition.replace(/_/g, " ")})`, value: r.ct, unit: null, cite: ctCites },
    { key: "pf", label: `Flat roof snow load pf (Eq. ${EQ.flatRoof}, Risk Cat ${r.riskCategory}, no Is)`, value: roundTo(r.pfPsf, 2), unit: "psf", cite: flatCites },
    { key: "cs", label: `Roof slope factor Cs (${roundTo(r.roofSlopeDeg, 2)}°, ${r.csCurve})`, value: roundTo(r.cs, 4), unit: null, cite: [SNOW_SLOPED_CITE] },
    { key: "ps", label: `Balanced sloped roof snow load ps (Eq. ${EQ.slopedRoof})`, value: roundTo(r.psPsf, 2), unit: "psf", cite: slopedCites },
    { key: "pm", label: `Low-slope minimum snow load pm (Table 7.3-4, RC ${r.riskCategory} cap ${r.pmCapPsf} psf)`, value: r.pmPsf !== null ? roundTo(r.pmPsf, 2) : null, unit: "psf", cite: [SNOW_PM_CITE, pgCite] },
    { key: "rain_surcharge", label: "Rain-on-snow surcharge (§7.10, strength-level)", value: roundTo(r.rainOnSnowPsf, 2), unit: "psf", cite: [SNOW_RAIN_CITE, pgCite] },
    { key: "uniform_gov", label: "Governing uniform roof snow load", value: roundTo(r.uniformGoverningPsf, 2), unit: "psf", cite: [...slopedCites, SNOW_PM_CITE, SNOW_RAIN_CITE] },
    { key: "gamma", label: `Snow density gamma (Eq. ${EQ.snowDensity})`, value: roundTo(r.gammaPcf, 2), unit: "lb/ft3", cite: densityCites },
    { key: "hb", label: "Balanced snow depth hb = ps / gamma", value: roundTo(r.hbFt, 3), unit: "ft", cite: [...slopedCites, SNOW_DENSITY_CITE] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Flat roof snow load pf (ASCE 7-22 Eq. 7.3-1)",
      detail: `Risk Category ${r.riskCategory} (no Is in ASCE 7-22): Ce = ${r.ce} (Table 7.3-1), Ct = ${r.ct} (Table 7.3-2) → pf = 0.7 × ${r.ce} × ${r.ct} × ${r.pgPsf} = ${roundTo(r.pfPsf, 2)} psf`,
      cite: flatCites,
    },
    {
      label: "Sloped roof snow load ps (ASCE 7-22 Eq. 7.4-1)",
      detail: `Slope = ${roundTo(r.roofSlopeDeg, 2)}° (${roundTo(r.roofPitchInPerFt, 2)}/12), ${r.csCurve}: Cs = ${roundTo(r.cs, 4)} → ps = ${roundTo(r.cs, 4)} × ${roundTo(r.pfPsf, 2)} = ${roundTo(r.psPsf, 2)} psf`,
      cite: slopedCites,
    },
    {
      label: "Low-slope minimum pm & §7.10 rain-on-snow",
      detail: `${r.isLowSlope ? `Low-slope (<= 15°): pm = min(${r.pgPsf}, ${r.pmCapPsf}) = ${roundTo(r.pmPsf ?? 0, 2)} psf (separate uniform case)` : `Slope ${roundTo(r.roofSlopeDeg, 2)}° > 15°: pm not applicable`}; rain-on-snow = ${r.rainOnSnowApplies ? `+${r.rainOnSnowPsf} psf (0 < pg <= ${r.pmCapPsf} and slope < W/50)` : r.rainOnSnowChecked ? "0 psf (not triggered)" : "not checked (give eave_to_ridge_ft)"} → uniform governing = ${roundTo(r.uniformGoverningPsf, 2)} psf`,
      cite: [SNOW_PM_CITE, SNOW_RAIN_CITE, pgCite],
    },
    {
      label: "Snow density & balanced depth (ASCE 7-22 Eq. 7.7-1)",
      detail: `gamma = min(0.13 × ${r.pgPsf} + 14, 30) = ${roundTo(r.gammaPcf, 2)} pcf; hb = ${roundTo(r.psPsf, 2)} / ${roundTo(r.gammaPcf, 2)} = ${roundTo(r.hbFt, 3)} ft`,
      cite: densityCites,
    },
  ];

  if (r.unbalancedGable.applicable && r.unbalancedGable.checked) {
    const g = r.unbalancedGable;
    const gCites = [SNOW_UNBALANCED_GABLE_CITE, pgCite, ...(g.mode === "standard" ? [w2Cite] : [])];
    values.push(
      { key: "gable_windward", label: "Unbalanced gable windward snow load (§7.6.1)", value: roundTo(g.windwardPsf ?? 0, 2), unit: "psf", cite: gCites },
      { key: "gable_leeward", label: "Unbalanced gable leeward peak snow load (§7.6.1)", value: roundTo(g.leewardPeakPsf ?? 0, 2), unit: "psf", cite: gCites },
      { key: "gable_width", label: "Unbalanced gable leeward surcharge width", value: roundTo(g.surchargeWidthFt ?? 0, 2), unit: "ft", cite: gCites },
    );
    steps.push({
      label: "Unbalanced gable snow load (ASCE 7-22 §7.6.1)",
      detail:
        g.mode === "narrow_prismatic"
          ? `Narrow gable (W = ${i.eave_to_ridge_ft} ft <= 20 ft, simple prismatic members): windward = 0 psf, leeward uniform = pg = ${roundTo(g.leewardPeakPsf ?? 0, 2)} psf`
          : `Standard gable (W = ${i.eave_to_ridge_ft} ft, S = ${roundTo(g.slopeRatioS ?? 0, 3)}, W2 = ${r.w2Used}): windward = 0.3 × ps = ${roundTo(g.windwardPsf ?? 0, 2)} psf; hd_gable = ${roundTo(g.hdGableFt ?? 0, 3)} ft → surcharge = ${roundTo(g.leewardSurchargePsf ?? 0, 2)} psf over ${roundTo(g.surchargeWidthFt ?? 0, 2)} ft → leeward peak = ${roundTo(g.leewardPeakPsf ?? 0, 2)} psf`,
      cite: gCites,
    });
  }

  if (r.stepDrift.evaluated) {
    const d = r.stepDrift;
    values.push(
      { key: "hc", label: "Clear height above balanced snow hc = hr - hb", value: d.clearHeightHcFt !== null ? roundTo(d.clearHeightHcFt, 3) : null, unit: "ft", cite: driftCites },
      { key: "hd_lee", label: "Leeward unclipped drift height hd,lee (Eq. 7.6-1)", value: d.hdLeeRawFt !== null ? roundTo(d.hdLeeRawFt, 3) : null, unit: "ft", cite: driftCites },
      { key: "hd_wind", label: "Windward unclipped drift height hd,wind (0.75 × Eq. 7.6-1)", value: d.hdWindRawFt !== null ? roundTo(d.hdWindRawFt, 3) : null, unit: "ft", cite: driftCites },
      { key: "hd", label: "Governing clipped drift height hd = min(max(hd,lee, hd,wind), hc)", value: d.hdFt !== null ? roundTo(d.hdFt, 3) : null, unit: "ft", cite: driftCites },
      { key: "pd", label: "Drift surcharge pressure pd = hd · gamma", value: d.pdPsf !== null ? roundTo(d.pdPsf, 2) : null, unit: "psf", cite: driftCites },
      { key: "wd", label: "Drift horizontal width wd (§7.7.1)", value: d.wdFt !== null ? roundTo(d.wdFt, 2) : null, unit: "ft", cite: driftCites },
      { key: "drift_peak", label: "Peak total snow load at step/parapet ps + pd", value: d.totalPeakPsf !== null ? roundTo(d.totalPeakPsf, 2) : null, unit: "psf", cite: driftCites },
    );
    steps.push({
      label: "Step / parapet snow drift (ASCE 7-22 §7.7 & §7.8)",
      detail: d.applicable
        ? `hr = ${d.stepHeightFt} ft, hc = ${roundTo(d.clearHeightHcFt ?? 0, 3)} ft (hc/hb = ${roundTo(d.hcOverHb ?? 0, 2)} >= 0.2), W2 = ${r.w2Used}${r.w2Assumed ? " (conservative default)" : ""}; ${d.hdLeeRawFt !== null ? `hd_lee = ${roundTo(d.hdLeeRawFt, 3)} ft` : "no lu"}, ${d.hdWindRawFt !== null ? `hd_wind = ${roundTo(d.hdWindRawFt, 3)} ft` : "no ll"} → governing ${d.governingDirection} hd = ${roundTo(d.hdFt ?? 0, 3)} ft${d.clippedByHc ? " (clipped to hc)" : ""}, pd = ${roundTo(d.pdPsf ?? 0, 2)} psf, wd = ${roundTo(d.wdFt ?? 0, 2)} ft, peak ps + pd = ${roundTo(d.totalPeakPsf ?? 0, 2)} psf`
        : d.skipReason ?? "Drift skipped.",
      cite: driftCites,
    });
  }

  const govCites = [...slopedCites, SNOW_PM_CITE, SNOW_RAIN_CITE, ...(r.stepDrift.applicable ? driftCites : []), ...(capCite ? [capCite] : [])];
  values.push(
    { key: "governing_psf", label: "Governing roof snow load (strength-level)", value: roundTo(r.governingPsf, 2), unit: "psf", cite: govCites },
    { key: "governing_case", label: "Governing snow load case", value: r.governingCase, unit: null, cite: govCites },
    { key: "utilization", label: "Snow demand / provided capacity utilization", value: r.utilization !== null ? roundTo(r.utilization, 3) : null, unit: null, cite: govCites },
    { key: "status", label: "Capacity check status", value: r.status, unit: null, cite: govCites },
  );

  const issues: CalcIssueRow[] = [];
  if (!r.rainOnSnowChecked) {
    issues.push(
      notChecked(
        `ASCE 7-22 §7.10 rain-on-snow surcharge: pg = ${r.pgPsf} psf <= ${r.pmCapPsf} psf and roof slope = ${roundTo(r.roofSlopeDeg, 2)}° > 0°; give eave_to_ridge_ft (W) to evaluate slope < W/50.`,
      ),
    );
  }
  if (r.unbalancedGable.applicable && !r.unbalancedGable.checked) {
    issues.push(
      notChecked(
        "ASCE 7-22 §7.6.1 unbalanced gable snow loads: roof slope is between 2.38° and 30.26°; give eave_to_ridge_ft (W) to compute windward/leeward loads.",
      ),
    );
  }
  if (r.w2Assumed) {
    issues.push(
      notChecked(
        `Winter wind parameter W2 (ASCE 7-22 Fig. 7.6-1) was omitted; using conservative W2 = ${DEFAULT_WINTER_WIND_W2}. Give winter_wind_parameter_w2 with its site source from the ASCE 7 Hazard Tool.`,
      ),
    );
  }
  if (r.stepDrift.applicable && r.stepDrift.hdWindRawFt !== null && r.stepDrift.hdLeeRawFt !== null) {
    issues.push({
      severity: "info",
      message:
        "ASCE 7-22 §7.7.1 requires evaluating leeward and windward drifts independently on affected roof members (windward drift width may extend up to 8·hd per §7.7.1/Fig. 7.7-2).",
      cite: [SNOW_DRIFT_CITE],
    });
  }
  if (r.status === "not_checked") {
    issues.push(
      notChecked(
        "Roof snow capacity check: provided_capacity_psf was omitted. Give provided_capacity_psf with its source to compute utilization and pass/fail status.",
      ),
    );
  } else if (r.status === "fail") {
    issues.push({
      severity: "error",
      message: `Governing roof snow load ${roundTo(r.governingPsf, 2)} psf (${r.governingCase.replace(/_/g, " ")}) exceeds provided capacity ${r.providedCapacityPsf} psf (utilization = ${roundTo(r.utilization ?? 0, 3)}).`,
      cite: govCites,
    });
  }
  issues.push({ severity: "info", message: ASCE7_SNOW_SCOPE_NOTE, cite: [SNOW_FLAT_CITE, SNOW_DRIFT_CITE] });
  issues.push({ severity: "info", message: ASCE7_SNOW_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const ASCE7_SNOW_LOADS_EXAMPLE: Asce7SnowLoadsInput = {
  mark: "Low Roof B",
  pg_psf: { value: 40, source: "Synthetic site value for example (use ASCE 7-22 Hazard Tool, Risk Category II)" },
  risk_category: "II",
  terrain_category: "C",
  roof_exposure: "partially_exposed",
  thermal_condition: "heated",
  heated_ct: { value: 1, source: "Worked example heated roof insulation and ventilation, ASCE 7-22 §7.3.2" },
  roof_geometry: "flat",
  roof_slope_deg: 0,
  surface_type: "all_other",
  step_height_ft: 6,
  upper_roof_fetch_ft: 100,
  lower_roof_fetch_ft: 60,
  winter_wind_parameter_w2: { value: 0.55, source: "Synthetic site W2 for example (use ASCE 7-22 Fig. 7.6-1 / Hazard Tool)" },
  provided_capacity_psf: { value: 120, source: "Synthetic roof framing strength-level snow capacity" },
};

export const ASCE7_SNOW_LOADS_CALC = defineCalc({
  id: ASCE7_SNOW_LOADS_CALC_ID,
  version: ASCE7_SNOW_LOADS_CALC_VERSION,
  domain: "struct",
  title: "Roof snow and drift loads (ASCE 7-22 Ch. 7)",
  summary:
    "ASCE 7-22 Chapter 7 roof snow and drift loads using reliability-targeted ground snow load pg by Risk Category (no Is factor): flat roof pf = 0.7·Ce·Ct·pg (Eq. 7.3-1), low-slope minimum pm (Table 7.3-4), sloped roof ps = Cs·pf (Fig. 7.4-1), §7.10 rain-on-snow (+8 psf), §7.6.1 unbalanced gable loads, and §7.7–§7.8 leeward/windward step & parapet drifts with ASCE 7-22 winter wind parameter W2 (Eq. 7.6-1).",
  codeFamily: null,
  needsModel: false,
  input: asce7SnowLoadsInputSchema,
  example: ASCE7_SNOW_LOADS_EXAMPLE,
  references: ASCE7_SNOW_LOADS_REFERENCES,
  run: (input) => runAsce7SnowLoads(input),
});
