// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import {
  ALLOWABLE_BEARING_BASIS,
  LICENSED_REVIEW_NOTICE,
  PHI_SHEAR,
  WEIGHT_BASIS,
  aci,
  bar,
  barSizeSchema,
  concreteMaterialShape,
  flexureCapacity,
  fmt,
  passes,
  ratio,
  requiredFlexuralSteel,
  oneWayShearVc,
  round,
  sizeEffect,
  slabMinSteelRatio,
  type BarSize,
  type CalcIssue,
  type CalcStep,
  type CalcValue,
  type Check,
  type Citation,
} from "./aci-concrete";
import { CalcRangeError, givenCite, notChecked, roundTo, sourced } from "./calc-inputs";
import { RETAINING_WALL_CANTILEVER_CALC_ID, RETAINING_WALL_CANTILEVER_CALC_VERSION } from "./retaining-wall-id";
import { RETAINING_WALL_CANTILEVER_REFERENCES } from "./retaining-wall-references";

/**
 * `struct.retaining_wall_cantilever`: cantilever reinforced concrete retaining
 * wall global external stability (service / ASD per IBC §1807.2.3 & ASCE 7-22,
 * Rankine earth pressure theory) and ACI 318-19 structural concrete design
 * (stem base, heel slab and toe slab flexure and one-way shear) per 1 ft strip.
 *
 * Units: US customary throughout (ft, in, lb, kip, psf, pcf, psi, deg).
 */

export { RETAINING_WALL_CANTILEVER_CALC_ID, RETAINING_WALL_CANTILEVER_CALC_VERSION } from "./retaining-wall-id";

const asce = (clause: string, detail: string): Citation => ({
  source: "code",
  code: "ASCE/SEI 7",
  edition: "7-22",
  clause,
  detail,
  text: `ASCE 7-22 ${clause}: ${detail}`,
});

const ibc = (clause: string, detail: string): Citation => ({
  source: "code",
  code: "IBC",
  edition: "2021",
  clause,
  detail,
  text: `IBC ${clause}: ${detail}`,
});

const RANKINE_ACTIVE_CITE: Citation = {
  source: "method",
  code: "Rankine Earth Pressure",
  edition: null,
  clause: "Active lateral earth pressure",
  detail: "K_a = cos(beta) * (cos(beta) - sqrt(cos^2(beta) - cos^2(phi))) / (cos(beta) + sqrt(cos^2(beta) - cos^2(phi)))",
  text: "Rankine active earth pressure theory for cohesionless level or sloped backfill (0 <= beta < phi)",
};

const RANKINE_PASSIVE_CITE: Citation = {
  source: "method",
  code: "Rankine Earth Pressure",
  edition: null,
  clause: "Passive lateral earth pressure",
  detail: "K_p = tan^2(45 deg + phi_base / 2), included only when explicitly enabled",
  text: "Rankine passive earth pressure theory (explicit opt-in only)",
};

const STATICS_BEARING_CITE: Citation = {
  source: "method",
  code: "Statics",
  edition: null,
  clause: "Eccentric base bearing",
  detail: "trapezoidal q = (V/B)(1 +/- 6e/B) for |e| <= B/6; cracked-base triangular q_max = 2V/(3*x_bar) for B/6 < |e| < B/2",
  text: "Rigid-base statics for trapezoidal (|e| <= B/6) and cracked-base triangular (B/6 < |e| < B/2) soil bearing",
};

const IBC_STABILITY_OT = ibc("§1807.2.3", "minimum overturning safety factor against lateral earth pressure (default 1.5)");
const IBC_STABILITY_SL = ibc("§1807.2.3", "minimum sliding safety factor against lateral earth pressure (default 1.5)");
const ASCE7_LRFD_EARTH = asce("§2.3.1", "strength combinations with lateral earth pressure (1.6H), dead (1.4D / 1.2D / 0.9D) and live surcharge (1.6L)");
const ACI_STEM_FLEXURE = aci("13.3.6.1 / 22.2", "cantilever retaining wall stem flexural strength with strain-based phi (Table 21.2.2)");
const ACI_STEM_MIN_STEEL = aci("9.6.1 / 11.6.1", "minimum vertical flexural and wall reinforcement in retaining wall stem");
const ACI_SLAB_FLEXURE = aci("13.3.2.1 / 22.2", "one-way footing cantilever flexural strength with strain-based phi (Table 21.2.2)");
const ACI_SLAB_MIN_STEEL = aci("13.3.2.1 / 7.6.1.1", "minimum flexural reinforcement in one-way footing slab on gross section");
const ACI_ONE_WAY_SHEAR = aci("22.5.5.1", "one-way shear without transverse steel, Table 22.5.5.1(c), capped by 22.5.5.1.1");

const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_ASSUMED_BAR_DB_IN = 0.75; // #6 bar half-diameter = 0.375 in when bar size is omitted.

export const RETAINING_WALL_SCOPE_NOTE =
  "Checks per 1 ft strip of a rigid-base cantilever retaining wall with dry cohesionless backfill. Not checked here: hydrostatic / pore-water pressure, seismic earth pressure (Mononobe-Okabe), global slope stability, bearing capacity reduction for inclined/eccentric loads (Vesic/Meyerhof), bar development/hooks, key shear/flexure, shrinkage-temperature horizontal steel, and service crack control.";

export const retainingWallCantileverInputSchema = z
  .object({
    mark: z.string().trim().min(1).max(80).optional(),
    /** Height of stem above top of footing (ft). */
    stem_height_ft: z.number().finite().positive().max(60),
    /** Stem thickness at top of wall (in). */
    stem_top_thickness_in: z.number().finite().positive().max(120),
    /** Stem thickness at base of stem / top of footing (in). Must be >= stem_top_thickness_in. */
    stem_bottom_thickness_in: z.number().finite().positive().max(120),
    /** Footing slab thickness (in). */
    footing_thickness_in: z.number().finite().positive().max(120),
    /** Toe projection in front of stem (ft). */
    toe_length_ft: z.number().finite().positive().max(40),
    /** Heel projection behind stem (ft). */
    heel_length_ft: z.number().finite().positive().max(60),
    /** Depth of soil cover over top of toe footing (ft). Used only for passive resistance depth when enabled. */
    toe_soil_depth_ft: z.number().finite().min(0).max(30).default(0),
    /** Optional shear key depth below bottom of footing (in). */
    shear_key_depth_in: z.number().finite().min(0).max(120).default(0),
    /** Optional shear key width along base (in). Required when shear_key_depth_in > 0. */
    shear_key_width_in: z.number().finite().min(0).max(120).default(0),
    /** Backfill slope angle beta above horizontal (deg), 0 <= beta < phi. */
    backfill_slope_deg: z.number().finite().min(0).max(45).default(0),

    /** Backfill soil unit weight gamma (pcf). */
    soil_unit_weight_pcf: z.number().finite().positive().max(200),
    /** Backfill internal friction angle phi (deg), 0 < phi < 55. */
    soil_friction_deg: z.number().finite().positive().lt(55),
    /** Optional caller-supplied active earth pressure coefficient K_a with explicit source. */
    ka_override: sourced(z.number().finite().positive().max(2)).optional(),
    /** Optional caller-supplied equivalent fluid pressure (pcf) with explicit source (mutually exclusive with ka_override). */
    equivalent_fluid_pressure_pcf: sourced(z.number().finite().positive().max(200)).optional(),
    /** Explicit opt-in to include passive soil resistance in front of toe/key for sliding (default false). */
    include_passive_resistance: z.boolean().default(false),
    /** Optional friction angle of soil in front of toe/key for Rankine K_p (deg); defaults to soil_friction_deg. */
    base_soil_friction_deg: z.number().finite().positive().lt(55).optional(),
    /** Top depth of soil in front of toe ignored for passive resistance due to disturbance/frost/scour (ft, default 0). */
    passive_depth_reduction_ft: z.number().finite().min(0).max(10).default(0),
    /** Multiplier applied to Rankine passive thrust (0 < factor <= 1, default 1.0; e.g. 0.5 or 0.67 for strain compatibility). */
    passive_reduction_factor: z.number().finite().positive().max(1).default(1),
    /** Base sliding friction coefficient mu = tan(delta). */
    base_friction_coeff: z.number().finite().positive().max(1.5),
    /** Allowable gross soil bearing pressure q_a from the geotechnical report (psf). */
    allowable_bearing_psf: z.number().finite().positive().max(100_000),
    /** Uniform live surcharge q_s on backfill surface (psf, default 0). Excluded from stabilizing weight; included in 1.6L heel design. */
    surcharge_psf: z.number().finite().min(0).max(10_000).default(0),
    /** Minimum required factor of safety against overturning (default 1.5, IBC §1807.2.3). */
    fs_overturning_min: z.number().finite().min(1).max(5).default(1.5),
    /** Minimum required factor of safety against sliding (default 1.5, IBC §1807.2.3). */
    fs_sliding_min: z.number().finite().min(1).max(5).default(1.5),

    /** Concrete compressive strength f'c (psi, default 4000), steel fy (psi, default 60000), lightweight factor lambda (default 1). */
    ...concreteMaterialShape,
    /** Concrete unit weight (pcf, default 150). */
    concrete_unit_weight_pcf: z.number().finite().positive().min(80).max(165).default(150),
    /** Clear cover at stem earth face (in, default 2.0 per ACI 318-19 Table 20.5.1.3.1). */
    stem_cover_in: z.number().finite().min(1).max(6).default(2),
    /** Clear cover at bottom of footing cast against earth (in, default 3.0 per ACI 318-19 Table 20.5.1.3.1). */
    footing_bottom_cover_in: z.number().finite().min(1.5).max(6).default(3),
    /** Clear cover at top of footing (in, default 2.0 per ACI 318-19 Table 20.5.1.3.1). */
    footing_top_cover_in: z.number().finite().min(1).max(6).default(2),

    /** Optional provided primary stem vertical bars (earth face, per 1 ft strip). */
    stem_bar_size: barSizeSchema.optional(),
    stem_bar_spacing_in: z.number().finite().min(3).max(24).optional(),
    /** Optional provided primary heel top flexural bars (per 1 ft strip). */
    heel_bar_size: barSizeSchema.optional(),
    heel_bar_spacing_in: z.number().finite().min(3).max(24).optional(),
    /** Optional provided primary toe bottom flexural bars (per 1 ft strip). */
    toe_bar_size: barSizeSchema.optional(),
    toe_bar_spacing_in: z.number().finite().min(3).max(24).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    if (i.stem_bottom_thickness_in < i.stem_top_thickness_in) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stem_bottom_thickness_in"],
        message: "stem_bottom_thickness_in must be greater than or equal to stem_top_thickness_in.",
      });
    }
    if (i.backfill_slope_deg >= i.soil_friction_deg) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["backfill_slope_deg"],
        message: `backfill_slope_deg (${i.backfill_slope_deg} deg) must be strictly less than soil_friction_deg (${i.soil_friction_deg} deg) for Rankine active earth pressure.`,
      });
    }
    if (i.ka_override !== undefined && i.equivalent_fluid_pressure_pcf !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["equivalent_fluid_pressure_pcf"],
        message: "Provide either ka_override or equivalent_fluid_pressure_pcf, not both.",
      });
    }
    if (i.toe_soil_depth_ft > i.stem_height_ft) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["toe_soil_depth_ft"],
        message: "toe_soil_depth_ft cannot exceed stem_height_ft.",
      });
    }
    const baseIn = (i.toe_length_ft + i.heel_length_ft) * 12 + i.stem_bottom_thickness_in;
    if (i.shear_key_depth_in > 0 && i.shear_key_width_in <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shear_key_width_in"],
        message: "shear_key_width_in must be positive when shear_key_depth_in > 0.",
      });
    }
    if (i.shear_key_width_in > 0 && i.shear_key_depth_in <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shear_key_depth_in"],
        message: "shear_key_depth_in must be positive when shear_key_width_in > 0.",
      });
    }
    if (i.shear_key_width_in > baseIn) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shear_key_width_in"],
        message: "shear_key_width_in cannot exceed the total footing base width.",
      });
    }
    const checkBarPair = (
      size: BarSize | undefined,
      spacing: number | undefined,
      sizeKey: "stem_bar_size" | "heel_bar_size" | "toe_bar_size",
      spacingKey: "stem_bar_spacing_in" | "heel_bar_spacing_in" | "toe_bar_spacing_in",
    ) => {
      if ((size === undefined) !== (spacing === undefined)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [size === undefined ? sizeKey : spacingKey],
          message: `Provide both ${sizeKey} and ${spacingKey}, or omit both.`,
        });
      }
    };
    checkBarPair(i.stem_bar_size, i.stem_bar_spacing_in, "stem_bar_size", "stem_bar_spacing_in");
    checkBarPair(i.heel_bar_size, i.heel_bar_spacing_in, "heel_bar_size", "heel_bar_spacing_in");
    checkBarPair(i.toe_bar_size, i.toe_bar_spacing_in, "toe_bar_size", "toe_bar_spacing_in");

    const stemDb = i.stem_bar_size ? bar(i.stem_bar_size).db : DEFAULT_ASSUMED_BAR_DB_IN;
    const heelDb = i.heel_bar_size ? bar(i.heel_bar_size).db : DEFAULT_ASSUMED_BAR_DB_IN;
    const toeDb = i.toe_bar_size ? bar(i.toe_bar_size).db : DEFAULT_ASSUMED_BAR_DB_IN;
    const dStemTop = i.stem_top_thickness_in - i.stem_cover_in - stemDb / 2;
    const dStemBot = i.stem_bottom_thickness_in - i.stem_cover_in - stemDb / 2;
    const dHeel = i.footing_thickness_in - i.footing_top_cover_in - heelDb / 2;
    const dToe = i.footing_thickness_in - i.footing_bottom_cover_in - toeDb / 2;
    if (dStemBot <= 0 || dStemTop <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [dStemTop <= 0 ? "stem_top_thickness_in" : "stem_bottom_thickness_in"],
        message: "Stem thickness is too thin for the specified cover and bar diameter (effective depth d <= 0).",
      });
    }
    if (dHeel <= 0 || dToe <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["footing_thickness_in"],
        message: "Footing thickness is too thin for the specified cover and bar diameter (effective depth d <= 0).",
      });
    }
  });

export type RetainingWallCantileverInput = z.input<typeof retainingWallCantileverInputSchema>;
type Parsed = z.output<typeof retainingWallCantileverInputSchema>;

export type BearingDistribution = "uniform" | "trapezoidal" | "triangular_cracked" | "unstable";
export type KaBasis = "rankine" | "ka_override" | "equivalent_fluid_pressure";

export interface ConcreteSectionDesign {
  readonly label: string;
  readonly thicknessIn: number;
  readonly coverIn: number;
  readonly dIn: number;
  readonly dShearIn: number;
  readonly lambdaS: number;
  readonly muLbFt: number;
  readonly vuLb: number;
  readonly phiVcLb: number | null;
  readonly asStrengthIn2: number | null;
  readonly asMinIn2: number;
  readonly asReqIn2: number | null;
  readonly barSize: BarSize | null;
  readonly barSpacingIn: number | null;
  readonly asProvIn2: number | null;
  readonly phiMnLbFt: number | null;
  readonly epsT: number | null;
  readonly phiFlexure: number | null;
  readonly shearUtilisation: number | null;
  readonly flexureUtilisation: number | null;
  readonly steelUtilisation: number | null;
  readonly passes: boolean;
}

export interface RetainingWallCantileverResult {
  readonly mark: string;
  readonly baseWidthFt: number;
  readonly totalHeightFt: number;
  readonly backfillRiseFt: number;
  readonly ka: number;
  readonly kaBasis: KaBasis;
  readonly kp: number | null;
  readonly passiveEffectiveDepthFt: number;
  readonly passiveForceLb: number;
  readonly paLb: number;
  readonly paHorizontalLb: number;
  readonly paVerticalLb: number;
  readonly pqHorizontalLb: number;
  readonly drivingForceLb: number;
  readonly keyThrustLb: number;
  readonly bearingVerticalLb: number;
  readonly factoredBearingStable: boolean;
  readonly stemWeightLb: number;
  readonly footingWeightLb: number;
  readonly keyWeightLb: number;
  readonly heelSoilWeightLb: number;
  readonly totalVerticalLb: number;
  readonly resistingMomentLbFt: number;
  readonly overturningMomentLbFt: number;
  readonly fsOverturning: number;
  readonly fsSliding: number;
  readonly resultantXFt: number;
  readonly eccentricityFt: number;
  readonly eccentricityLimitFt: number;
  readonly bearingDistribution: BearingDistribution;
  readonly qToePsf: number | null;
  readonly qHeelPsf: number | null;
  readonly qMaxPsf: number | null;
  readonly qMinPsf: number | null;
  readonly stem: ConcreteSectionDesign;
  readonly heel: ConcreteSectionDesign;
  readonly toe: ConcreteSectionDesign;
  readonly checks: readonly Check[];
  readonly passes: boolean;
}

/** Exact Rankine active earth pressure coefficient for cohesionless soil with 0 <= beta < phi. */
export function rankineKa(phiDeg: number, betaDeg = 0): number {
  const phi = phiDeg * DEG_TO_RAD;
  const beta = betaDeg * DEG_TO_RAD;
  const cosB = Math.cos(beta);
  const cosP = Math.cos(phi);
  const disc = Math.sqrt(Math.max(0, cosB * cosB - cosP * cosP));
  return cosB * ((cosB - disc) / (cosB + disc));
}

/** Exact Rankine passive earth pressure coefficient for horizontal toe ground surface. */
export function rankineKp(phiDeg: number): number {
  const t = Math.tan((45 + phiDeg / 2) * DEG_TO_RAD);
  return t * t;
}

/** Integrate a non-negative linear pressure q(x) from q0 at x=a to q1 at x=b, returning force and moment about xRef (where xRef <= a or xRef >= b). */
function integratePositiveLinear(
  a: number,
  b: number,
  qAtA: number,
  qAtB: number,
  xRef: number,
): { readonly force: number; readonly moment: number } {
  if (b <= a) return { force: 0, moment: 0 };
  // Clip segment [a, b] to the sub-interval where linear q(x) >= 0.
  let x1 = a;
  let x2 = b;
  let q1 = qAtA;
  let q2 = qAtB;
  if (q1 <= 0 && q2 <= 0) return { force: 0, moment: 0 };
  if (q1 < 0 && q2 > 0) {
    const t = -q1 / (q2 - q1);
    x1 = a + t * (b - a);
    q1 = 0;
  } else if (q1 > 0 && q2 < 0) {
    const t = q1 / (q1 - q2);
    x2 = a + t * (b - a);
    q2 = 0;
  }
  const len = x2 - x1;
  if (len <= 0) return { force: 0, moment: 0 };
  const force = 0.5 * (q1 + q2) * len;
  // Centroid of trapezoid on [x1, x2]: x_c = x1 + (len / 3) * (q1 + 2*q2) / (q1 + q2).
  const xCentroid = force > 0 ? x1 + (len / 3) * ((q1 + 2 * q2) / (q1 + q2)) : (x1 + x2) / 2;
  const arm = Math.abs(xCentroid - xRef);
  return { force, moment: force * arm };
}

/** Integrate service bearing pressure over [a, b] on a base of width B with moment taken about xRef. */
function integrateBearingOverInterval(
  a: number,
  b: number,
  xRef: number,
  baseWidthFt: number,
  distribution: BearingDistribution,
  qToe: number | null,
  qHeel: number | null,
  resultantX: number,
): { readonly force: number; readonly moment: number } {
  if (b <= a || distribution === "unstable" || qToe === null || qHeel === null) return { force: 0, moment: 0 };
  if (distribution === "uniform" || distribution === "trapezoidal") {
    const qAt = (x: number) => qToe + ((qHeel - qToe) * x) / baseWidthFt;
    return integratePositiveLinear(a, b, qAt(a), qAt(b), xRef);
  }
  // Cracked-base triangular distribution: either toe-compressed on [0, 3*x_bar] or heel-compressed on [B - 3*(B - x_bar), B].
  if (qToe > 0) {
    const xZero = Math.min(baseWidthFt, Math.max(0, 3 * resultantX));
    const end = Math.min(b, xZero);
    if (end <= a) return { force: 0, moment: 0 };
    const qAt = (x: number) => qToe * (1 - x / xZero);
    return integratePositiveLinear(a, end, qAt(a), qAt(end), xRef);
  }
  const compLen = Math.min(baseWidthFt, Math.max(0, 3 * (baseWidthFt - resultantX)));
  const xStart = baseWidthFt - compLen;
  const start = Math.max(a, xStart);
  if (b <= start || compLen <= 0) return { force: 0, moment: 0 };
  const qAt = (x: number) => qHeel * ((x - xStart) / compLen);
  return integratePositiveLinear(start, b, qAt(start), qAt(b), xRef);
}

/** Integrate net upward factored pressure max(0, factor*q(x) - deadReduction) over [a, b] with moment about xRef. */
function integrateNetFactoredToe(
  a: number,
  b: number,
  xRef: number,
  baseWidthFt: number,
  distribution: BearingDistribution,
  qToe: number | null,
  qHeel: number | null,
  resultantX: number,
  soilFactor: number,
  deadReductionPsf: number,
): { readonly force: number; readonly moment: number } {
  if (b <= a || distribution === "unstable" || qToe === null || qHeel === null) return { force: 0, moment: 0 };
  if (distribution === "uniform" || distribution === "trapezoidal") {
    const qNet = (x: number) => soilFactor * (qToe + ((qHeel - qToe) * x) / baseWidthFt) - deadReductionPsf;
    return integratePositiveLinear(a, b, qNet(a), qNet(b), xRef);
  }
  if (qToe > 0) {
    const xZero = Math.min(baseWidthFt, Math.max(0, 3 * resultantX));
    const end = Math.min(b, xZero);
    if (end <= a) return { force: 0, moment: 0 };
    const qNet = (x: number) => soilFactor * qToe * (1 - x / xZero) - deadReductionPsf;
    return integratePositiveLinear(a, end, qNet(a), qNet(end), xRef);
  }
  const compLen = Math.min(baseWidthFt, Math.max(0, 3 * (baseWidthFt - resultantX)));
  const xStart = baseWidthFt - compLen;
  const start = Math.max(a, xStart);
  if (b <= start || compLen <= 0) return { force: 0, moment: 0 };
  const qNet = (x: number) => soilFactor * qHeel * ((x - xStart) / compLen) - deadReductionPsf;
  return integratePositiveLinear(start, b, qNet(start), qNet(b), xRef);
}

function evaluateConcreteSection(params: {
  readonly label: string;
  readonly thicknessIn: number;
  readonly coverIn: number;
  readonly dIn: number;
  readonly dShearIn: number;
  readonly muLbFt: number;
  readonly vuLb: number;
  readonly fcPsi: number;
  readonly fyPsi: number;
  readonly lambda: number;
  readonly barSize: BarSize | null;
  readonly barSpacingIn: number | null;
  readonly minSteelKind: "stem" | "slab";
}): ConcreteSectionDesign {
  const bIn = 12;
  const muLbIn = params.muLbFt * 12;
  const asStrength = requiredFlexuralSteel(muLbIn, bIn, params.dIn, params.fcPsi, params.fyPsi);

  let asMin: number;
  if (params.minSteelKind === "stem") {
    // ACI 318-19 Table 11.6.1 wall vertical min (0.0012 for <= #5 and fy >= 60 ksi, else 0.0015)
    // combined with §9.6.1.2 flexural min and §9.6.1.3 (4/3 As_strength) relief.
    const smallBar = params.barSize !== null && ["#3", "#4", "#5"].includes(params.barSize);
    const rhoWall = smallBar && params.fyPsi >= 60_000 ? 0.0012 : 0.0015;
    const asWallMin = rhoWall * bIn * params.thicknessIn;
    const asFlexMin = (Math.max(3 * Math.sqrt(params.fcPsi), 200) / params.fyPsi) * bIn * params.dIn;
    const relievedFlexMin = asStrength !== null ? Math.min(asFlexMin, (4 / 3) * asStrength) : asFlexMin;
    asMin = Math.max(asWallMin, relievedFlexMin);
  } else {
    asMin = slabMinSteelRatio(params.fyPsi) * bIn * params.thicknessIn;
  }

  const asReq = asStrength === null ? null : Math.max(asStrength, asMin);
  const lambdaS = sizeEffect(params.dShearIn);
  let asProv: number | null = null;
  let phiMnLbFt: number | null = null;
  let epsT: number | null = null;
  let phiFlexure: number | null = null;
  let flexureUtilisation: number | null = null;
  let steelUtilisation: number | null = null;

  if (params.barSize !== null && params.barSpacingIn !== null) {
    asProv = (bar(params.barSize).area * bIn) / params.barSpacingIn;
    const flex = flexureCapacity(asProv, bIn, params.dIn, params.fcPsi, params.fyPsi);
    phiMnLbFt = flex.phiMn / 12;
    epsT = flex.epsT;
    phiFlexure = flex.phi;
    flexureUtilisation = phiMnLbFt > 0 ? params.muLbFt / phiMnLbFt : Infinity;
    steelUtilisation = asReq === null ? Infinity : asReq / asProv;
  }

  // No transverse shear reinforcement. The same concrete rule used by strip footings
  // needs the actual longitudinal bars at the shear section, including stem taper.
  const phiVcLb = asProv === null ? null : PHI_SHEAR *
    oneWayShearVc(bIn, params.dShearIn, asProv, params.fcPsi, params.lambda, lambdaS).vc;
  const shearUtilisation = phiVcLb === null ? null : phiVcLb > 0 ? params.vuLb / phiVcLb : Infinity;
  const sectionPasses =
    asReq !== null &&
    shearUtilisation !== null && shearUtilisation <= 1 + 1e-9 &&
    flexureUtilisation !== null && flexureUtilisation <= 1 + 1e-9 &&
    steelUtilisation !== null && steelUtilisation <= 1 + 1e-9;

  return {
    label: params.label,
    thicknessIn: params.thicknessIn,
    coverIn: params.coverIn,
    dIn: params.dIn,
    dShearIn: params.dShearIn,
    lambdaS,
    muLbFt: params.muLbFt,
    vuLb: params.vuLb,
    phiVcLb,
    asStrengthIn2: asStrength,
    asMinIn2: asMin,
    asReqIn2: asReq,
    barSize: params.barSize,
    barSpacingIn: params.barSpacingIn,
    asProvIn2: asProv,
    phiMnLbFt,
    epsT,
    phiFlexure,
    shearUtilisation,
    flexureUtilisation,
    steelUtilisation,
    passes: sectionPasses,
  };
}

/** Pure cantilever retaining wall stability & ACI 318-19 structural solver (1 ft strip). */
export function retainingWallCantilever(i: Parsed): RetainingWallCantileverResult {
  const tTopFt = i.stem_top_thickness_in / 12;
  const tBotFt = i.stem_bottom_thickness_in / 12;
  const tfFt = i.footing_thickness_in / 12;
  const keyDepthFt = i.shear_key_depth_in / 12;
  const keyWidthFt = i.shear_key_width_in / 12;
  const baseWidthFt = i.toe_length_ft + tBotFt + i.heel_length_ft;
  const betaRad = i.backfill_slope_deg * DEG_TO_RAD;
  const cosB = Math.cos(betaRad);
  const sinB = Math.sin(betaRad);
  const backfillRiseFt = i.heel_length_ft * Math.tan(betaRad);
  const totalHeightFt = i.stem_height_ft + tfFt + backfillRiseFt;

  let ka: number;
  let kaBasis: KaBasis;
  if (i.ka_override !== undefined) {
    ka = i.ka_override.value;
    kaBasis = "ka_override";
  } else if (i.equivalent_fluid_pressure_pcf !== undefined) {
    ka = i.equivalent_fluid_pressure_pcf.value / i.soil_unit_weight_pcf;
    kaBasis = "equivalent_fluid_pressure";
  } else {
    ka = rankineKa(i.soil_friction_deg, i.backfill_slope_deg);
    kaBasis = "rankine";
  }

  // Active earth pressure & surcharge forces on virtual vertical plane at back of heel.
  const paLb = 0.5 * ka * i.soil_unit_weight_pcf * totalHeightFt * totalHeightFt;
  const paHorizontalLb = paLb * cosB;
  const paVerticalLb = paLb * sinB;
  const pqHorizontalLb = ka * i.surcharge_psf * totalHeightFt * cosB;
  // The key is loaded on its back face even when passive resistance is not credited.
  // Its force acts below the toe pivot. Ignore the favorable arm in the stability check.
  const keyThrustLb = ka * keyDepthFt * (i.soil_unit_weight_pcf * (i.stem_height_ft + tfFt + keyDepthFt / 2) + i.surcharge_psf);
  const drivingForceLb = paHorizontalLb + pqHorizontalLb + keyThrustLb;
  const overturningMomentLbFt = paHorizontalLb * (totalHeightFt / 3) + pqHorizontalLb * (totalHeightFt / 2);

  // Stabilizing vertical weights & resisting moments about front of toe (x = 0).
  // Back face of stem is vertical at x = L_toe + t_bot_ft; front face is battered if t_bot > t_top.
  const deltaTFt = tBotFt - tTopFt;
  const stemRectW = i.concrete_unit_weight_pcf * tTopFt * i.stem_height_ft;
  const stemRectX = i.toe_length_ft + tBotFt - tTopFt / 2;
  const stemTriW = 0.5 * i.concrete_unit_weight_pcf * deltaTFt * i.stem_height_ft;
  const stemTriX = i.toe_length_ft + (2 / 3) * deltaTFt;
  const stemWeightLb = stemRectW + stemTriW;
  const stemMomentLbFt = stemRectW * stemRectX + stemTriW * stemTriX;

  const footingWeightLb = i.concrete_unit_weight_pcf * baseWidthFt * tfFt;
  const footingMomentLbFt = footingWeightLb * (baseWidthFt / 2);

  const keyWeightLb = i.concrete_unit_weight_pcf * keyWidthFt * keyDepthFt;
  const keyX = i.toe_length_ft + tBotFt / 2;
  const keyMomentLbFt = keyWeightLb * keyX;

  const xBackStem = i.toe_length_ft + tBotFt;
  const heelSoilRectW = i.soil_unit_weight_pcf * i.heel_length_ft * i.stem_height_ft;
  const heelSoilRectX = xBackStem + i.heel_length_ft / 2;
  const heelSoilWedgeW = 0.5 * i.soil_unit_weight_pcf * i.heel_length_ft * backfillRiseFt;
  const heelSoilWedgeX = xBackStem + (2 / 3) * i.heel_length_ft;
  const heelSoilWeightLb = heelSoilRectW + heelSoilWedgeW;
  const heelSoilMomentLbFt = heelSoilRectW * heelSoilRectX + heelSoilWedgeW * heelSoilWedgeX;

  const paVertMomentLbFt = paVerticalLb * baseWidthFt;

  // Live surcharge and soil over toe are conservatively excluded from stabilizing vertical weights.
  const totalVerticalLb = stemWeightLb + footingWeightLb + keyWeightLb + heelSoilWeightLb + paVerticalLb;
  const resistingMomentLbFt = stemMomentLbFt + footingMomentLbFt + keyMomentLbFt + heelSoilMomentLbFt + paVertMomentLbFt;

  if (![ka, drivingForceLb, totalVerticalLb, resistingMomentLbFt, overturningMomentLbFt].every((v) => Number.isFinite(v) && v > 0)) {
    throw new CalcRangeError();
  }

  // Passive resistance (explicit opt-in only).
  let kp: number | null = null;
  let passiveEffectiveDepthFt = 0;
  let passiveForceLb = 0;
  if (i.include_passive_resistance) {
    const phiPassive = i.base_soil_friction_deg ?? i.soil_friction_deg;
    kp = rankineKp(phiPassive);
    const grossPassiveDepthFt = i.toe_soil_depth_ft + tfFt + keyDepthFt;
    passiveEffectiveDepthFt = Math.max(0, grossPassiveDepthFt - i.passive_depth_reduction_ft);
    passiveForceLb = i.passive_reduction_factor * 0.5 * kp * i.soil_unit_weight_pcf * passiveEffectiveDepthFt * passiveEffectiveDepthFt;
  }

  const fsOverturning = resistingMomentLbFt / overturningMomentLbFt;
  const fsSliding = (i.base_friction_coeff * totalVerticalLb + passiveForceLb) / drivingForceLb;

  // A variable surcharge cannot provide permanent sliding resistance. Include it in the
  // loaded contact pressure, with its own centroid on the heel, then re-solve equilibrium
  // for each strength combination. Do not multiply the service pressure diagram by 1.6.
  const eccentricityLimitFt = baseWidthFt / 6;
  const loadedHeelLb = i.surcharge_psf * i.heel_length_ft;
  const pqVerticalLb = ka * i.surcharge_psf * totalHeightFt * sinB;
  const contact = (vertical: number, netMoment: number) => {
    const resultantXFt = netMoment / vertical;
    const eccentricityFt = baseWidthFt / 2 - resultantXFt;

    let bearingDistribution: BearingDistribution;
    let qToePsf: number | null;
    let qHeelPsf: number | null;
    let qMaxPsf: number | null;
    let qMinPsf: number | null;

    if (resultantXFt <= 0 || resultantXFt >= baseWidthFt) {
      bearingDistribution = "unstable";
      qToePsf = null;
      qHeelPsf = null;
      qMaxPsf = null;
      qMinPsf = null;
    } else if (Math.abs(eccentricityFt) <= eccentricityLimitFt + 1e-9) {
      bearingDistribution = Math.abs(eccentricityFt) < 1e-9 ? "uniform" : "trapezoidal";
      qToePsf = (vertical / baseWidthFt) * (1 + (6 * eccentricityFt) / baseWidthFt);
      qHeelPsf = (vertical / baseWidthFt) * (1 - (6 * eccentricityFt) / baseWidthFt);
      qMaxPsf = Math.max(qToePsf, qHeelPsf);
      qMinPsf = Math.min(qToePsf, qHeelPsf);
    } else {
      bearingDistribution = "triangular_cracked";
      if (eccentricityFt > 0) {
        qToePsf = (2 * vertical) / (3 * resultantXFt);
        qHeelPsf = 0;
        qMaxPsf = qToePsf;
        qMinPsf = 0;
      } else {
        qHeelPsf = (2 * vertical) / (3 * (baseWidthFt - resultantXFt));
        qToePsf = 0;
        qMaxPsf = qHeelPsf;
        qMinPsf = 0;
      }
    }
    return { resultantXFt, eccentricityFt, bearingDistribution, qToePsf, qHeelPsf, qMaxPsf, qMinPsf };
  };
  const bearingVerticalLb = totalVerticalLb + loadedHeelLb + pqVerticalLb;
  const liveMoment = loadedHeelLb * heelSoilRectX + pqVerticalLb * baseWidthFt;
  const { resultantXFt, eccentricityFt, bearingDistribution, qToePsf, qHeelPsf, qMaxPsf, qMinPsf } =
    contact(bearingVerticalLb, resistingMomentLbFt + liveMoment - overturningMomentLbFt);
  const strengthCases = [
    { d: 1.2, l: 1.6, h: 1.6 },
    { d: 0.9, l: 0, h: 1.6 },
    { d: 1.4, l: 0, h: 1.6 },
  ].map(({ d, l, h }) => {
    const vertical = d * (totalVerticalLb - paVerticalLb) + h * paVerticalLb + l * (loadedHeelLb + pqVerticalLb);
    const net = d * (resistingMomentLbFt - paVertMomentLbFt) + h * (paVertMomentLbFt - paHorizontalLb * totalHeightFt / 3)
      + l * (liveMoment - pqHorizontalLb * totalHeightFt / 2);
    return { d, l, ...contact(vertical, net) };
  });
  const factoredBearingStable = strengthCases.every(c => c.bearingDistribution !== "unstable");

  // ACI 318-19 Structural Design Checks (LRFD).
  // 1. Stem base critical section.
  const stemDb = i.stem_bar_size ? bar(i.stem_bar_size).db : DEFAULT_ASSUMED_BAR_DB_IN;
  const stemDIn = i.stem_bottom_thickness_in - i.stem_cover_in - stemDb / 2;
  const stemDFt = stemDIn / 12;
  const stemThicknessAtD = Math.max(
    i.stem_top_thickness_in,
    i.stem_bottom_thickness_in - (i.stem_bottom_thickness_in - i.stem_top_thickness_in) * Math.min(1, stemDFt / i.stem_height_ft),
  );
  const stemDShearIn = stemThicknessAtD - i.stem_cover_in - stemDb / 2;
  const paStemH = 0.5 * ka * i.soil_unit_weight_pcf * i.stem_height_ft * i.stem_height_ft * cosB;
  const pqStemH = ka * i.surcharge_psf * i.stem_height_ft * cosB;
  const stemMuLbFt = 1.6 * (paStemH * (i.stem_height_ft / 3) + pqStemH * (i.stem_height_ft / 2));
  const hvStemFt = Math.max(0, i.stem_height_ft - stemDFt);
  const stemVuLb = 1.6 * (0.5 * ka * i.soil_unit_weight_pcf * hvStemFt * hvStemFt * cosB + ka * i.surcharge_psf * hvStemFt * cosB);

  const stem = evaluateConcreteSection({
    label: "Stem base",
    thicknessIn: i.stem_bottom_thickness_in,
    coverIn: i.stem_cover_in,
    dIn: stemDIn,
    dShearIn: stemDShearIn,
    muLbFt: stemMuLbFt,
    vuLb: stemVuLb,
    fcPsi: i.fc_psi,
    fyPsi: i.fy_psi,
    lambda: i.lambda,
    barSize: i.stem_bar_size ?? null,
    barSpacingIn: i.stem_bar_spacing_in ?? null,
    minSteelKind: "stem",
  });

  // 2. Heel slab critical section (at back face of stem).
  const heelDb = i.heel_bar_size ? bar(i.heel_bar_size).db : DEFAULT_ASSUMED_BAR_DB_IN;
  const heelDIn = i.footing_thickness_in - i.footing_top_cover_in - heelDb / 2;
  let heelVuLb = 0, heelMuLbFt = 0;
  for (const c of strengthCases) {
    const down = c.d * (i.concrete_unit_weight_pcf * tfFt + i.soil_unit_weight_pcf * i.stem_height_ft) + c.l * i.surcharge_psf;
    const up = integrateBearingOverInterval(xBackStem, baseWidthFt, xBackStem, baseWidthFt,
      c.bearingDistribution, c.qToePsf, c.qHeelPsf, c.resultantXFt);
    heelVuLb = Math.max(heelVuLb, down * i.heel_length_ft + c.d * heelSoilWedgeW - up.force);
    heelMuLbFt = Math.max(heelMuLbFt, down * i.heel_length_ft ** 2 / 2 + c.d * heelSoilWedgeW * (2 / 3) * i.heel_length_ft - up.moment);
  }

  const heel = evaluateConcreteSection({
    label: "Heel slab",
    thicknessIn: i.footing_thickness_in,
    coverIn: i.footing_top_cover_in,
    dIn: heelDIn,
    dShearIn: heelDIn,
    muLbFt: heelMuLbFt,
    vuLb: heelVuLb,
    fcPsi: i.fc_psi,
    fyPsi: i.fy_psi,
    lambda: i.lambda,
    barSize: i.heel_bar_size ?? null,
    barSpacingIn: i.heel_bar_spacing_in ?? null,
    minSteelKind: "slab",
  });

  // 3. Toe slab critical section (moment at front face of stem; shear at d from front face of stem).
  const toeDb = i.toe_bar_size ? bar(i.toe_bar_size).db : DEFAULT_ASSUMED_BAR_DB_IN;
  const toeDIn = i.footing_thickness_in - i.footing_bottom_cover_in - toeDb / 2;
  const toeDFt = toeDIn / 12;
  const toeDemand = (endFt: number) => strengthCases.map(c =>
    integrateNetFactoredToe(0, endFt, i.toe_length_ft, baseWidthFt,
      c.bearingDistribution, c.qToePsf, c.qHeelPsf, c.resultantXFt, 1, c.d * i.concrete_unit_weight_pcf * tfFt));
  const toeMomentInt = { moment: Math.max(...toeDemand(i.toe_length_ft).map(q => q.moment)) };
  const toeShearInt = { force: Math.max(...toeDemand(Math.max(0, i.toe_length_ft - toeDFt)).map(q => q.force)) };

  const toe = evaluateConcreteSection({
    label: "Toe slab",
    thicknessIn: i.footing_thickness_in,
    coverIn: i.footing_bottom_cover_in,
    dIn: toeDIn,
    dShearIn: toeDIn,
    muLbFt: toeMomentInt.moment,
    vuLb: toeShearInt.force,
    fcPsi: i.fc_psi,
    fyPsi: i.fy_psi,
    lambda: i.lambda,
    barSize: i.toe_bar_size ?? null,
    barSpacingIn: i.toe_bar_spacing_in ?? null,
    minSteelKind: "slab",
  });

  const kaCite: Citation = i.ka_override !== undefined
    ? givenCite("K_a", i.ka_override, "design_criteria")
    : i.equivalent_fluid_pressure_pcf !== undefined
      ? givenCite("EFP", i.equivalent_fluid_pressure_pcf, "design_criteria")
      : RANKINE_ACTIVE_CITE;

  // Assemble pass/fail checks.
  const checks: Check[] = [
    {
      key: "overturning",
      label: "Overturning stability",
      utilisation: i.fs_overturning_min / fsOverturning,
      cite: [IBC_STABILITY_OT, kaCite],
      words: `FS_OT ${fmt(fsOverturning, 2)} vs ${fmt(i.fs_overturning_min, 2)} min (MR ${fmt(resistingMomentLbFt / 1000, 2)} vs MO ${fmt(overturningMomentLbFt / 1000, 2)} kip·ft/ft)`,
    },
    {
      key: "sliding",
      label: "Sliding stability",
      utilisation: i.fs_sliding_min / fsSliding,
      cite: [IBC_STABILITY_SL, ...(i.include_passive_resistance ? [RANKINE_PASSIVE_CITE] : [])],
      words: `FS_SL ${fmt(fsSliding, 2)} vs ${fmt(i.fs_sliding_min, 2)} min (FR ${fmt((i.base_friction_coeff * totalVerticalLb + passiveForceLb) / 1000, 2)} vs FD ${fmt(drivingForceLb / 1000, 2)} kip/ft)`,
    },
    {
      key: "eccentricity",
      label: "Base eccentricity (middle third)",
      utilisation: Math.abs(eccentricityFt) / eccentricityLimitFt,
      cite: [STATICS_BEARING_CITE],
      words: `|e| ${fmt(Math.abs(eccentricityFt), 3)} ft vs B/6 ${fmt(eccentricityLimitFt, 3)} ft (${bearingDistribution.replace("_", " ")})`,
    },
    {
      key: "bearing",
      label: "Soil bearing pressure (service)",
      utilisation: qMaxPsf === null ? Infinity : qMaxPsf / i.allowable_bearing_psf,
      cite: [STATICS_BEARING_CITE, ALLOWABLE_BEARING_BASIS],
      words:
        qMaxPsf === null
          ? `Resultant outside base (x_bar ${fmt(resultantXFt, 2)} ft, unstable)`
          : `q_max ${fmt(qMaxPsf, 0)} psf vs ${fmt(i.allowable_bearing_psf, 0)} psf allowable`,
    },
  ];

  const addSectionChecks = (prefix: "stem" | "heel" | "toe", sec: ConcreteSectionDesign, flexCite: Citation, minCite: Citation) => {
    if (sec.shearUtilisation !== null && sec.phiVcLb !== null) checks.push({
      key: `${prefix}_shear`,
      label: `${sec.label} one-way shear`,
      utilisation: sec.shearUtilisation,
      cite: [ACI_ONE_WAY_SHEAR, ASCE7_LRFD_EARTH],
      words: `Vu ${fmt(sec.vuLb / 1000, 2)} kip/ft vs φVc ${fmt(sec.phiVcLb / 1000, 2)} kip/ft (λs ${fmt(sec.lambdaS, 3)})`,
    });
    if (sec.asProvIn2 !== null && sec.phiMnLbFt !== null && sec.flexureUtilisation !== null && sec.steelUtilisation !== null) {
      checks.push(
        {
          key: `${prefix}_flexure`,
          label: `${sec.label} flexure`,
          utilisation: sec.flexureUtilisation,
          cite: [flexCite, ASCE7_LRFD_EARTH],
          words: `Mu ${fmt(sec.muLbFt / 1000, 2)} kip·ft/ft vs φMn ${fmt(sec.phiMnLbFt / 1000, 2)} kip·ft/ft (φ ${fmt(sec.phiFlexure ?? 0.9, 3)}, εt ${fmt(sec.epsT ?? 0, 4)})`,
        },
        {
          key: `${prefix}_steel`,
          label: `${sec.label} reinforcement area`,
          utilisation: sec.steelUtilisation,
          cite: [minCite],
          words: `As req ${sec.asReqIn2 === null ? "—" : fmt(sec.asReqIn2, 3)} in²/ft (min ${fmt(sec.asMinIn2, 3)}) vs ${fmt(sec.asProvIn2, 3)} in²/ft (${sec.barSize} @ ${fmt(sec.barSpacingIn ?? 0, 1)} in.)`,
        },
      );
    } else if (sec.asReqIn2 === null) {
      checks.push({
        key: `${prefix}_flexure`,
        label: `${sec.label} flexural depth`,
        utilisation: Infinity,
        cite: [flexCite, ASCE7_LRFD_EARTH],
        words: `Section too thin for Mu ${fmt(sec.muLbFt / 1000, 2)} kip·ft/ft at d = ${fmt(sec.dIn, 2)} in.`,
      });
    }
  };

  addSectionChecks("stem", stem, ACI_STEM_FLEXURE, ACI_STEM_MIN_STEEL);
  addSectionChecks("heel", heel, ACI_SLAB_FLEXURE, ACI_SLAB_MIN_STEEL);
  addSectionChecks("toe", toe, ACI_SLAB_FLEXURE, ACI_SLAB_MIN_STEEL);

  return {
    mark: i.mark ?? "Retaining wall",
    baseWidthFt,
    totalHeightFt,
    backfillRiseFt,
    ka,
    kaBasis,
    kp,
    passiveEffectiveDepthFt,
    passiveForceLb,
    paLb,
    paHorizontalLb,
    paVerticalLb,
    pqHorizontalLb,
    drivingForceLb,
    keyThrustLb,
    bearingVerticalLb,
    factoredBearingStable,
    stemWeightLb,
    footingWeightLb,
    keyWeightLb,
    heelSoilWeightLb,
    totalVerticalLb,
    resistingMomentLbFt,
    overturningMomentLbFt,
    fsOverturning,
    fsSliding,
    resultantXFt,
    eccentricityFt,
    eccentricityLimitFt,
    bearingDistribution,
    qToePsf,
    qHeelPsf,
    qMaxPsf,
    qMinPsf,
    stem,
    heel,
    toe,
    checks,
    passes: factoredBearingStable && stem.passes && heel.passes && toe.passes && checks.every(passes),
  };
}

type Output = CalcOutput<RetainingWallCantileverResult>;

export function runRetainingWallCantilever(i: Parsed): Output {
  const r = retainingWallCantilever(i);
  const kaCite: Citation =
    i.ka_override !== undefined
      ? givenCite("K_a", i.ka_override, "design_criteria")
      : i.equivalent_fluid_pressure_pcf !== undefined
        ? givenCite("EFP", i.equivalent_fluid_pressure_pcf, "design_criteria")
        : RANKINE_ACTIVE_CITE;
  const v = (key: string, label: string, value: CalcValue["value"], unit: CalcValue["unit"], cite: readonly Citation[]): CalcValue => ({
    key,
    label,
    value,
    unit,
    cite,
  });

  const values: CalcValue[] = [
    v("base_width_ft", "Total footing base width B", roundTo(r.baseWidthFt, 3), "ft", [WEIGHT_BASIS]),
    v("total_height_ft", "Rankine vertical plane height H' at back of heel", roundTo(r.totalHeightFt, 3), "ft", [kaCite]),
    v("ka", "Active earth pressure coefficient K_a", roundTo(r.ka, 4), "ratio", [kaCite]),
    v("kp", "Passive earth pressure coefficient K_p", r.kp === null ? null : roundTo(r.kp, 4), r.kp === null ? null : "ratio", [RANKINE_PASSIVE_CITE]),
    v("pa_horizontal_klf", "Horizontal active earth thrust P_ah per foot", roundTo(r.paHorizontalLb / 1000, 3), "kip", [kaCite]),
    v("pq_horizontal_klf", "Horizontal surcharge thrust P_qh per foot", roundTo(r.pqHorizontalLb / 1000, 3), "kip", [kaCite]),
    v("driving_force_klf", "Total horizontal driving force F_D per foot", roundTo(r.drivingForceLb / 1000, 3), "kip", [kaCite, IBC_STABILITY_SL]),
    v("bearing_vertical_klf", "Loaded service bearing reaction including surcharge", roundTo(r.bearingVerticalLb / 1000, 3), "kip", [STATICS_BEARING_CITE]),
    v("key_thrust_klf", "Active thrust below footing on key", roundTo(r.keyThrustLb / 1000, 3), "kip", [kaCite]),
    v("vertical_load_klf", "Stabilizing vertical load sum(V) per foot", roundTo(r.totalVerticalLb / 1000, 3), "kip", [WEIGHT_BASIS]),
    v("resisting_moment_kip_ft", "Stabilizing resisting moment M_R about toe", roundTo(r.resistingMomentLbFt / 1000, 2), "kip.ft", [WEIGHT_BASIS, IBC_STABILITY_OT]),
    v("overturning_moment_kip_ft", "Overturning moment M_O about toe", roundTo(r.overturningMomentLbFt / 1000, 2), "kip.ft", [kaCite, IBC_STABILITY_OT]),
    v("fs_overturning", "Overturning factor of safety FS_OT", roundTo(r.fsOverturning, 3), "ratio", [IBC_STABILITY_OT, kaCite]),
    v("passive_force_klf", "Passive resisting force P_p per foot", roundTo(r.passiveForceLb / 1000, 3), "kip", [RANKINE_PASSIVE_CITE]),
    v("fs_sliding", "Sliding factor of safety FS_SL", roundTo(r.fsSliding, 3), "ratio", [IBC_STABILITY_SL, ...(i.include_passive_resistance ? [RANKINE_PASSIVE_CITE] : [])]),
    v("resultant_x_ft", "Resultant location x_bar from front of toe", roundTo(r.resultantXFt, 3), "ft", [STATICS_BEARING_CITE]),
    v("eccentricity_ft", "Base eccentricity e = B/2 - x_bar", roundTo(r.eccentricityFt, 3), "ft", [STATICS_BEARING_CITE]),
    v("eccentricity_limit_ft", "Middle-third eccentricity limit B/6", roundTo(r.eccentricityLimitFt, 3), "ft", [STATICS_BEARING_CITE]),
    v("bearing_distribution", "Soil bearing pressure distribution", r.bearingDistribution, null, [STATICS_BEARING_CITE]),
    v("q_toe_psf", "Service bearing pressure at toe", r.qToePsf === null ? null : roundTo(r.qToePsf, 1), r.qToePsf === null ? null : "psf", [STATICS_BEARING_CITE]),
    v("q_heel_psf", "Service bearing pressure at heel", r.qHeelPsf === null ? null : roundTo(r.qHeelPsf, 1), r.qHeelPsf === null ? null : "psf", [STATICS_BEARING_CITE]),
    v("q_max_psf", "Maximum service bearing pressure q_max", r.qMaxPsf === null ? null : roundTo(r.qMaxPsf, 1), r.qMaxPsf === null ? null : "psf", [STATICS_BEARING_CITE, ALLOWABLE_BEARING_BASIS]),
  ];

  const pushSectionValues = (prefix: "stem" | "heel" | "toe", sec: ConcreteSectionDesign, flexCite: Citation, minCite: Citation) => {
    values.push(
      v(`${prefix}_d_in`, `${sec.label} effective depth d`, roundTo(sec.dIn, 3), "in", [flexCite]),
      v(`${prefix}_mu_kip_ft`, `${sec.label} factored moment Mu`, roundTo(sec.muLbFt / 1000, 2), "kip.ft", [ASCE7_LRFD_EARTH, flexCite]),
      v(`${prefix}_vu_klf`, `${sec.label} factored shear Vu`, roundTo(sec.vuLb / 1000, 2), "kip", [ASCE7_LRFD_EARTH, ACI_ONE_WAY_SHEAR]),
      v(`${prefix}_phi_vc_klf`, `${sec.label} shear strength phi*Vc`, sec.phiVcLb === null ? null : roundTo(sec.phiVcLb / 1000, 2), "kip", [ACI_ONE_WAY_SHEAR]),
      v(`${prefix}_as_req_in2`, `${sec.label} required flexural steel As_req`, sec.asReqIn2 === null ? null : roundTo(sec.asReqIn2, 3), sec.asReqIn2 === null ? null : "in2", [flexCite, minCite]),
      v(`${prefix}_as_min_in2`, `${sec.label} minimum flexural steel As_min`, roundTo(sec.asMinIn2, 3), "in2", [minCite]),
      v(`${prefix}_as_prov_in2`, `${sec.label} provided flexural steel As_prov`, sec.asProvIn2 === null ? null : roundTo(sec.asProvIn2, 3), sec.asProvIn2 === null ? null : "in2", [minCite]),
      v(`${prefix}_phi_mn_kip_ft`, `${sec.label} flexural strength phi*Mn`, sec.phiMnLbFt === null ? null : roundTo(sec.phiMnLbFt / 1000, 2), sec.phiMnLbFt === null ? null : "kip.ft", [flexCite]),
    );
  };

  pushSectionValues("stem", r.stem, ACI_STEM_FLEXURE, ACI_STEM_MIN_STEEL);
  pushSectionValues("heel", r.heel, ACI_SLAB_FLEXURE, ACI_SLAB_MIN_STEEL);
  pushSectionValues("toe", r.toe, ACI_SLAB_FLEXURE, ACI_SLAB_MIN_STEEL);

  for (const c of r.checks) {
    const u = Number.isFinite(c.utilisation) ? ratio(c.utilisation) : null;
    values.push(v(`utilisation_${c.key}`, `${c.label}: demand / capacity`, u, u === null ? null : "1", c.cite));
  }

  const worst = r.checks.reduce((a, b) => (b.utilisation > a.utilisation ? b : a));
  const maxUtil = Number.isFinite(worst.utilisation) ? ratio(worst.utilisation) : null;
  const allCites = [...new Map(r.checks.flatMap((c) => c.cite).map((c) => [c.text, c] as const)).values()];
  values.push(
    v("governing", "Governing check", worst.label, null, worst.cite),
    v("max_utilisation", "Largest demand / capacity ratio", maxUtil, maxUtil === null ? null : "1", worst.cite),
    v("passes", "Every stability and structural check passes", r.passes, null, allCites),
  );

  const steps: CalcStep[] = [
    {
      label: "Wall geometry and active earth pressure",
      detail: `B = ${fmt(r.baseWidthFt, 2)} ft (toe ${fmt(i.toe_length_ft, 2)} + stem ${fmt(i.stem_bottom_thickness_in / 12, 2)} + heel ${fmt(i.heel_length_ft, 2)} ft), H' = ${fmt(r.totalHeightFt, 2)} ft (slope β = ${fmt(i.backfill_slope_deg, 1)}°); K_a = ${fmt(r.ka, 4)} (${r.kaBasis}); P_ah = ${fmt(r.paHorizontalLb / 1000, 3)} kip/ft, P_qh = ${fmt(r.pqHorizontalLb / 1000, 3)} kip/ft, F_D = ${fmt(r.drivingForceLb / 1000, 3)} kip/ft`,
      cite: [kaCite],
    },
    {
      label: "Stabilizing weights and overturning stability",
      detail: `Stem ${fmt(r.stemWeightLb / 1000, 3)} + footing ${fmt(r.footingWeightLb / 1000, 3)}${r.keyWeightLb > 0 ? ` + key ${fmt(r.keyWeightLb / 1000, 3)}` : ""} + heel soil ${fmt(r.heelSoilWeightLb / 1000, 3)}${r.paVerticalLb > 0 ? ` + P_av ${fmt(r.paVerticalLb / 1000, 3)}` : ""} = ΣV ${fmt(r.totalVerticalLb / 1000, 3)} kip/ft (live surcharge and toe soil excluded conservatively); M_R = ${fmt(r.resistingMomentLbFt / 1000, 2)} vs M_O = ${fmt(r.overturningMomentLbFt / 1000, 2)} kip·ft/ft => FS_OT = ${fmt(r.fsOverturning, 2)} (min ${fmt(i.fs_overturning_min, 2)})`,
      cite: [WEIGHT_BASIS, IBC_STABILITY_OT],
    },
    {
      label: "Sliding stability",
      detail: `Friction μ·ΣV = ${fmt(i.base_friction_coeff, 2)} × ${fmt(r.totalVerticalLb / 1000, 3)} = ${fmt((i.base_friction_coeff * r.totalVerticalLb) / 1000, 3)} kip/ft; passive P_p = ${fmt(r.passiveForceLb / 1000, 3)} kip/ft (${i.include_passive_resistance ? `enabled: K_p = ${fmt(r.kp ?? 0, 3)}, H_p,eff = ${fmt(r.passiveEffectiveDepthFt, 2)} ft, factor ${fmt(i.passive_reduction_factor, 2)}` : "neglected"}); FS_SL = ${fmt(r.fsSliding, 2)} (min ${fmt(i.fs_sliding_min, 2)})`,
      cite: [IBC_STABILITY_SL, ...(i.include_passive_resistance ? [RANKINE_PASSIVE_CITE] : [])],
    },
    {
      label: "Base eccentricity and service bearing pressure",
      detail: `Including vertical surcharge, x_bar = (M_R + M_surcharge - M_O)/ΣV_loaded = ${fmt(r.resultantXFt, 3)} ft, e = ${fmt(r.eccentricityFt, 3)} ft (B/6 = ${fmt(r.eccentricityLimitFt, 3)} ft), distribution: ${r.bearingDistribution}; q_toe = ${r.qToePsf === null ? "—" : `${fmt(r.qToePsf, 0)} psf`}, q_heel = ${r.qHeelPsf === null ? "—" : `${fmt(r.qHeelPsf, 0)} psf`}, q_max = ${r.qMaxPsf === null ? "unstable" : `${fmt(r.qMaxPsf, 0)} psf`} vs q_a = ${fmt(i.allowable_bearing_psf, 0)} psf`,
      cite: [STATICS_BEARING_CITE, ALLOWABLE_BEARING_BASIS],
    },
    {
      label: "Stem base design (ACI 318-19, 1.6H)",
      detail: `d = ${fmt(r.stem.dIn, 2)} in. (d_shear = ${fmt(r.stem.dShearIn, 2)} in., λs = ${fmt(r.stem.lambdaS, 3)}); Mu = ${fmt(r.stem.muLbFt / 1000, 2)} kip·ft/ft, Vu at d = ${fmt(r.stem.vuLb / 1000, 2)} vs φVc = ${r.stem.phiVcLb === null ? "not checked" : fmt(r.stem.phiVcLb / 1000, 2)} kip/ft; As_req = ${r.stem.asReqIn2 === null ? "exceeds singly reinforced limit" : `${fmt(r.stem.asReqIn2, 3)} in²/ft`} (min ${fmt(r.stem.asMinIn2, 3)})${r.stem.asProvIn2 !== null ? `; provided ${r.stem.barSize} @ ${fmt(r.stem.barSpacingIn ?? 0, 1)} in. = ${fmt(r.stem.asProvIn2, 3)} in²/ft, φMn = ${fmt((r.stem.phiMnLbFt ?? 0) / 1000, 2)} kip·ft/ft` : ""}`,
      cite: [ACI_STEM_FLEXURE, ACI_STEM_MIN_STEEL, ACI_ONE_WAY_SHEAR, ASCE7_LRFD_EARTH],
    },
    {
      label: "Heel slab design (at back face of stem, factored equilibrium)",
      detail: `d = ${fmt(r.heel.dIn, 2)} in. (λs = ${fmt(r.heel.lambdaS, 3)}); Mu = ${fmt(r.heel.muLbFt / 1000, 2)} kip·ft/ft, Vu at stem face = ${fmt(r.heel.vuLb / 1000, 2)} vs φVc = ${r.heel.phiVcLb === null ? "not checked" : fmt(r.heel.phiVcLb / 1000, 2)} kip/ft; As_req = ${r.heel.asReqIn2 === null ? "exceeds singly reinforced limit" : `${fmt(r.heel.asReqIn2, 3)} in²/ft`} (min ${fmt(r.heel.asMinIn2, 3)})${r.heel.asProvIn2 !== null ? `; provided ${r.heel.barSize} @ ${fmt(r.heel.barSpacingIn ?? 0, 1)} in. = ${fmt(r.heel.asProvIn2, 3)} in²/ft, φMn = ${fmt((r.heel.phiMnLbFt ?? 0) / 1000, 2)} kip·ft/ft` : ""}`,
      cite: [ACI_SLAB_FLEXURE, ACI_SLAB_MIN_STEEL, ACI_ONE_WAY_SHEAR, ASCE7_LRFD_EARTH],
    },
    {
      label: "Toe slab design (factored equilibrium, moment at face, shear at d)",
      detail: `d = ${fmt(r.toe.dIn, 2)} in. (λs = ${fmt(r.toe.lambdaS, 3)}); Mu = ${fmt(r.toe.muLbFt / 1000, 2)} kip·ft/ft, Vu at d = ${fmt(r.toe.vuLb / 1000, 2)} vs φVc = ${r.toe.phiVcLb === null ? "not checked" : fmt(r.toe.phiVcLb / 1000, 2)} kip/ft; As_req = ${r.toe.asReqIn2 === null ? "exceeds singly reinforced limit" : `${fmt(r.toe.asReqIn2, 3)} in²/ft`} (min ${fmt(r.toe.asMinIn2, 3)})${r.toe.asProvIn2 !== null ? `; provided ${r.toe.barSize} @ ${fmt(r.toe.barSpacingIn ?? 0, 1)} in. = ${fmt(r.toe.asProvIn2, 3)} in²/ft, φMn = ${fmt((r.toe.phiMnLbFt ?? 0) / 1000, 2)} kip·ft/ft` : ""}`,
      cite: [ACI_SLAB_FLEXURE, ACI_SLAB_MIN_STEEL, ACI_ONE_WAY_SHEAR, ASCE7_LRFD_EARTH],
    },
  ];

  const issues: CalcIssue[] = [{ severity: "info", message: LICENSED_REVIEW_NOTICE, cite: [] }];
  if (!r.factoredBearingStable) {
    issues.push({ severity: "error", message: "Factored resultant falls outside the footing. No stable slab design can be established.", cite: [ASCE7_LRFD_EARTH] });
  }
  if (r.bearingDistribution === "triangular_cracked") {
    issues.push({
      severity: "warning",
      message: `${r.mark}: Resultant falls outside the middle third (|e| = ${fmt(Math.abs(r.eccentricityFt), 3)} ft > B/6 = ${fmt(r.eccentricityLimitFt, 3)} ft), causing base tension/uplift and a cracked-base triangular bearing distribution (q_max = ${fmt(r.qMaxPsf ?? 0, 0)} psf).`,
      cite: [STATICS_BEARING_CITE],
    });
  }
  for (const c of r.checks) {
    if (!passes(c)) {
      const pct = Number.isFinite(c.utilisation) ? ` (${Math.round(c.utilisation * 100)}%)` : "";
      issues.push({ severity: "error", message: `${r.mark}: ${c.label} fails, ${c.words}${pct}`, cite: c.cite });
    }
  }
  const omittedBars = [
    ...(r.stem.barSize === null ? ["stem (stem_bar_size / stem_bar_spacing_in)"] : []),
    ...(r.heel.barSize === null ? ["heel (heel_bar_size / heel_bar_spacing_in)"] : []),
    ...(r.toe.barSize === null ? ["toe (toe_bar_size / toe_bar_spacing_in)"] : []),
  ];
  if (omittedBars.length > 0) {
    issues.push(
      notChecked(
        `Flexural and one-way shear strength (phi*Mn and phi*Vc) for ${omittedBars.join(", ")} was not checked because bar size and spacing were omitted (d assumed a #6 bar half-diameter of 0.375 in. for As_req).`,
      ),
    );
  }
  if (i.include_passive_resistance) {
    issues.push({
      severity: "info",
      message: `Passive resistance in front of toe/key is enabled: K_p = ${fmt(r.kp ?? 0, 3)}, H_p,eff = ${fmt(r.passiveEffectiveDepthFt, 2)} ft (depth reduction ${fmt(i.passive_depth_reduction_ft, 2)} ft), reduction factor ${fmt(i.passive_reduction_factor, 2)} => P_p = ${fmt(r.passiveForceLb / 1000, 3)} kip/ft. Verify soil in front of toe will remain permanently undisturbed.`,
      cite: [RANKINE_PASSIVE_CITE],
    });
  }
  issues.push({
    severity: "info",
    message:
      "One-way shear uses actual reinforcement in ACI 318-19 Table 22.5.5.1(c), Vc = min(8 lambda_s rho_w^(1/3), 5) lambda sqrt(f'c) b d without shear reinforcement.",
    cite: [ACI_ONE_WAY_SHEAR],
  });
  issues.push({ severity: "info", message: RETAINING_WALL_SCOPE_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const RETAINING_WALL_CANTILEVER_EXAMPLE: RetainingWallCantileverInput = {
  mark: "RW-1",
  stem_height_ft: 10,
  stem_top_thickness_in: 12,
  stem_bottom_thickness_in: 12,
  footing_thickness_in: 16,
  toe_length_ft: 2.5,
  heel_length_ft: 4.5,
  soil_unit_weight_pcf: 120,
  soil_friction_deg: 30,
  base_friction_coeff: 0.5,
  allowable_bearing_psf: 3000,
  surcharge_psf: 0,
  fc_psi: 4000,
  fy_psi: 60_000,
  stem_bar_size: "#6",
  stem_bar_spacing_in: 6,
  heel_bar_size: "#5",
  heel_bar_spacing_in: 8,
  toe_bar_size: "#5",
  toe_bar_spacing_in: 8,
};

export const RETAINING_WALL_CANTILEVER_CALC = defineCalc({
  id: RETAINING_WALL_CANTILEVER_CALC_ID,
  version: RETAINING_WALL_CANTILEVER_CALC_VERSION,
  domain: "struct",
  title: "Cantilever concrete retaining wall stability and design (ACI 318-19 / ASCE 7-22)",
  summary:
    "Cantilever reinforced concrete retaining wall per 1 ft strip: Rankine active earth pressure (level or sloped backfill, or caller-supplied K_a / equivalent fluid pressure), service external stability (overturning, sliding with optional passive resistance, middle-third eccentricity, trapezoidal or cracked-base triangular soil bearing), and ACI 318-19 LRFD flexure and one-way shear checks for stem base, heel slab and toe slab.",
  codeFamily: null,
  needsModel: false,
  input: retainingWallCantileverInputSchema,
  example: RETAINING_WALL_CANTILEVER_EXAMPLE,
  references: RETAINING_WALL_CANTILEVER_REFERENCES,
  run: (input) => runRetainingWallCantilever(input),
});

export { round };
