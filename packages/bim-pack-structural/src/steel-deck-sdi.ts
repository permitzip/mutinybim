// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import {
  CalcRangeError,
  roundTo,
  type CalcCitation,
  type CalcIssueRow,
  type CalcStepRow,
  type CalcValueRow,
} from "./calc-inputs";
import { STEEL_DECK_SDI_CALC_ID, STEEL_DECK_SDI_CALC_VERSION } from "./steel-deck-sdi-id";
import { STEEL_DECK_SDI_REFERENCES } from "./steel-deck-sdi-references";

/**
 * `struct.steel_deck_sdi`: ANSI/SDI C-2017, AISI S100, and ACI 318 composite
 * steel floor deck slab design:
 *  - Stage 1: Non-composite unshored wet-concrete construction stage (positive
 *    bending, negative bending for continuous spans, web shear, wet-concrete
 *    ponding deflection <= min(L/180, 0.75 in), analytical max unshored span,
 *    and shoring requirement flag).
 *  - Stage 2: Hardened composite slab service & strength stage (modular ratio,
 *    transformed I_cr, I_u, average I_d = (I_u + I_cr)/2, strain-compatibility
 *    positive flexural strength M_n, ACI 318 vertical concrete shear V_c, and
 *    composite live-load deflection <= L/deflection_limit_ratio).
 *  - Shrinkage & temperature reinforcement per SDI C-2017 §2.4.1
 *    (A_s,min = 0.00075 * A_topping above flutes) with generic ASTM A1064 WWR
 *    selection.
 */

export { STEEL_DECK_SDI_CALC_ID, STEEL_DECK_SDI_CALC_VERSION } from "./steel-deck-sdi-id";

export const STEEL_DECK_SDI_PROFILES = ["1.5VL", "2VL", "3VL"] as const;
export type SteelDeckProfile = (typeof STEEL_DECK_SDI_PROFILES)[number];

export const STEEL_DECK_SDI_GAGES = [22, 20, 18, 16] as const;
export type SteelDeckGage = (typeof STEEL_DECK_SDI_GAGES)[number];

export const STEEL_DECK_CONCRETE_TYPES = ["normal_weight", "light_weight"] as const;
export type SteelDeckConcreteType = (typeof STEEL_DECK_CONCRETE_TYPES)[number];

export const STEEL_DECK_SPAN_CONDITIONS = ["single", "double", "triple"] as const;
export type SteelDeckSpanCondition = (typeof STEEL_DECK_SPAN_CONDITIONS)[number];

export const STEEL_DECK_DESIGN_METHODS = ["LRFD", "ASD"] as const;
export type SteelDeckDesignMethod = (typeof STEEL_DECK_DESIGN_METHODS)[number];

export type SteelDeckSdiStatus = "PASS" | "FAIL" | "UNVERIFIED";
export type SteelDeckUnshoredLimit = "positive_bending" | "negative_bending" | "web_shear" | "wet_deflection";
export type SteelDeckFlexureMode = "under_reinforced" | "over_reinforced";

export interface SteelDeckBareProperties {
  /** Nominal rib depth h_r (in). */
  readonly rib_depth_in: number;
  /** Design uncoated steel thickness t (in). */
  readonly t_in: number;
  /** Bare steel deck dead weight (psf). */
  readonly w_deck_psf: number;
  /** Bare steel cross-sectional area per foot of width A_s (in²/ft). */
  readonly as_in2_ft: number;
  /** Positive-bending effective moment of inertia per foot of width I_p (in⁴/ft). */
  readonly ip_in4_ft: number;
  /** Positive-bending effective section modulus per foot of width S_p (in³/ft). */
  readonly sp_in3_ft: number;
  /** Negative-bending effective section modulus per foot of width S_n (in³/ft). */
  readonly sn_in3_ft: number;
  /** Centroid height of bare deck above bottom of deck y_sb (in). */
  readonly ysb_in: number;
  /** Nominal bare deck web shear capacity per foot of width V_n (kip/ft). */
  readonly vn_kip_ft: number;
  /** Average concrete flute fill ratio w_r / pitch (default 0.50). */
  readonly flute_fill_ratio: number;
}

/**
 * Illustrative bare composite deck properties, not SDI tables or manufacturer data, per foot of
 * width (12 in strip) for standard 1.5", 2", and 3" composite profiles in
 * 22, 20, 18, and 16 gage. Engineers may override any value via `custom_deck`.
 */
export const STEEL_DECK_SDI_CATALOG: Readonly<
  Record<SteelDeckProfile, Readonly<Record<SteelDeckGage, SteelDeckBareProperties>>>
> = {
  "1.5VL": {
    22: { rib_depth_in: 1.5, t_in: 0.0295, w_deck_psf: 1.6, as_in2_ft: 0.49, ip_in4_ft: 0.17, sp_in3_ft: 0.195, sn_in3_ft: 0.205, ysb_in: 0.75, vn_kip_ft: 2.8, flute_fill_ratio: 0.5 },
    20: { rib_depth_in: 1.5, t_in: 0.0358, w_deck_psf: 1.9, as_in2_ft: 0.595, ip_in4_ft: 0.215, sp_in3_ft: 0.245, sn_in3_ft: 0.255, ysb_in: 0.75, vn_kip_ft: 3.45, flute_fill_ratio: 0.5 },
    18: { rib_depth_in: 1.5, t_in: 0.0474, w_deck_psf: 2.5, as_in2_ft: 0.785, ip_in4_ft: 0.295, sp_in3_ft: 0.34, sn_in3_ft: 0.35, ysb_in: 0.75, vn_kip_ft: 4.65, flute_fill_ratio: 0.5 },
    16: { rib_depth_in: 1.5, t_in: 0.0598, w_deck_psf: 3.2, as_in2_ft: 0.99, ip_in4_ft: 0.38, sp_in3_ft: 0.44, sn_in3_ft: 0.45, ysb_in: 0.75, vn_kip_ft: 5.9, flute_fill_ratio: 0.5 },
  },
  "2VL": {
    22: { rib_depth_in: 2.0, t_in: 0.0295, w_deck_psf: 1.6, as_in2_ft: 0.48, ip_in4_ft: 0.31, sp_in3_ft: 0.27, sn_in3_ft: 0.285, ysb_in: 1.0, vn_kip_ft: 2.95, flute_fill_ratio: 0.5 },
    20: { rib_depth_in: 2.0, t_in: 0.0358, w_deck_psf: 2.0, as_in2_ft: 0.585, ip_in4_ft: 0.39, sp_in3_ft: 0.345, sn_in3_ft: 0.365, ysb_in: 1.0, vn_kip_ft: 3.7, flute_fill_ratio: 0.5 },
    18: { rib_depth_in: 2.0, t_in: 0.0474, w_deck_psf: 2.6, as_in2_ft: 0.775, ip_in4_ft: 0.535, sp_in3_ft: 0.485, sn_in3_ft: 0.505, ysb_in: 1.0, vn_kip_ft: 5.1, flute_fill_ratio: 0.5 },
    16: { rib_depth_in: 2.0, t_in: 0.0598, w_deck_psf: 3.3, as_in2_ft: 0.975, ip_in4_ft: 0.69, sp_in3_ft: 0.63, sn_in3_ft: 0.65, ysb_in: 1.0, vn_kip_ft: 6.5, flute_fill_ratio: 0.5 },
  },
  "3VL": {
    22: { rib_depth_in: 3.0, t_in: 0.0295, w_deck_psf: 1.8, as_in2_ft: 0.54, ip_in4_ft: 0.75, sp_in3_ft: 0.43, sn_in3_ft: 0.45, ysb_in: 1.5, vn_kip_ft: 2.5, flute_fill_ratio: 0.5 },
    20: { rib_depth_in: 3.0, t_in: 0.0358, w_deck_psf: 2.2, as_in2_ft: 0.655, ip_in4_ft: 0.94, sp_in3_ft: 0.555, sn_in3_ft: 0.58, ysb_in: 1.5, vn_kip_ft: 3.6, flute_fill_ratio: 0.5 },
    18: { rib_depth_in: 3.0, t_in: 0.0474, w_deck_psf: 2.9, as_in2_ft: 0.87, ip_in4_ft: 1.29, sp_in3_ft: 0.785, sn_in3_ft: 0.815, ysb_in: 1.5, vn_kip_ft: 5.4, flute_fill_ratio: 0.5 },
    16: { rib_depth_in: 3.0, t_in: 0.0598, w_deck_psf: 3.7, as_in2_ft: 1.095, ip_in4_ft: 1.66, sp_in3_ft: 1.02, sn_in3_ft: 1.055, ysb_in: 1.5, vn_kip_ft: 7.2, flute_fill_ratio: 0.5 },
  },
};

interface SpanCoefficients {
  /** Uniform dead-load positive moment coefficient C_D+. */
  readonly cMdPos: number;
  /** Pattern-loaded uniform live-load positive moment coefficient C_L+. */
  readonly cMlPos: number;
  /** Concentrated midspan construction line-load positive moment coefficient C_P+. */
  readonly cMpPos: number;
  /** Support moment under a single midspan line load on an end span.
   *  Three-moment equation, magnitudes: 4 M_B = 3 PL/8 for two spans.
   *  For three spans, 4 M_B + M_C = 3 PL/8 and M_B + 4 M_C = 0. */
  readonly cMpNeg: number;
  /** Uniform dead-load negative moment coefficient C_D-. */
  readonly cMdNeg: number;
  /** Pattern-loaded uniform live-load negative moment coefficient C_L-. */
  readonly cMlNeg: number;
  /** Uniform dead-load maximum shear coefficient C_V,D. */
  readonly cVd: number;
  /** Pattern-loaded uniform live-load maximum shear coefficient C_V,L. */
  readonly cVl: number;
  /** Uniform wet-concrete dead-load elastic deflection coefficient C_delta. */
  readonly cDefl: number;
}

const SPAN_COEFFICIENTS: Readonly<Record<SteelDeckSpanCondition, SpanCoefficients>> = {
  single: {
    cMdPos: 0.125,
    cMlPos: 0.125,
    cMpPos: 0.25,
    cMpNeg: 0,
    cMdNeg: 0,
    cMlNeg: 0,
    cVd: 0.5,
    cVl: 0.5,
    cDefl: 5 / 384,
  },
  double: {
    cMdPos: 9 / 128,
    cMlPos: 0.0957,
    cMpPos: 13 / 64,
    cMpNeg: 3 / 32,
    cMdNeg: 0.125,
    cMlNeg: 0.125,
    cVd: 0.625,
    cVl: 0.625,
    cDefl: 0.0054,
  },
  triple: {
    cMdPos: 0.08,
    cMlPos: 0.094,
    cMpPos: 0.2,
    cMpNeg: 1 / 10,
    cMdNeg: 0.1,
    cMlNeg: 0.117,
    cVd: 0.6,
    cVl: 0.617,
    cDefl: 0.0069,
  },
};

interface WwrOption {
  readonly designation: string;
  readonly areaIn2Ft: number;
}

/** Standard generic ASTM A1064 welded wire reinforcement designations (area per ft width). */
const STANDARD_WWR_OPTIONS: readonly WwrOption[] = [
  { designation: "6x6-W1.4xW1.4", areaIn2Ft: 0.028 },
  { designation: "6x6-W2.1xW2.1", areaIn2Ft: 0.042 },
  { designation: "6x6-W2.9xW2.9", areaIn2Ft: 0.058 },
  { designation: "6x6-W4.0xW4.0", areaIn2Ft: 0.08 },
  { designation: "4x4-W4.0xW4.0", areaIn2Ft: 0.12 },
];

const sdiCite = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ANSI/SDI C-2017",
  edition: "2017",
  clause,
  detail,
  text: `ANSI/SDI C-2017 ${clause}: ${detail}`,
});

const aisiCite = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "AISI S100",
  edition: "2016/2020",
  clause,
  detail,
  text: `AISI S100 ${clause}: ${detail}`,
});

const aciCite = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ACI 318-19",
  edition: "2019",
  clause,
  detail,
  text: `ACI 318-19 ${clause}: ${detail}`,
});

export const SDI_CITE_TOPPING = sdiCite("§2.4", "Minimum concrete cover above top of steel deck ribs is 2.0 in and minimum f'c is 3,000 psi");
export const SDI_CITE_CONSTRUCTION = sdiCite("§2.4.2", "Non-composite unshored construction loads (bare deck + wet concrete + governing of 20 psf uniform or 150 plf concentrated load)");
export const SDI_CITE_PONDING = sdiCite("§2.4.2", "Unshored wet-concrete deflection limit delta_wet <= min(L/180, 0.75 in)");
export const SDI_CITE_COMPOSITE_I = sdiCite("Appendix 1", "Transformed composite moments of inertia I_cr, I_u, and average I_d = (I_u + I_cr) / 2");
export const SDI_CITE_COMPOSITE_FLEXURE = sdiCite("§2.3 & Appendix 1", "Composite positive flexural strength M_n (phi_b = 0.85 LRFD, Omega_b = 1.95 ASD)");
export const SDI_CITE_WWR = sdiCite("§2.4.1", "Minimum shrinkage and temperature reinforcement A_s,min = 0.00075 x A_topping above deck flutes");
export const AISI_CITE_BARE_DECK = aisiCite("Ch. F & G", "Bare steel deck flexural and web shear strength (phi_b = 0.90, phi_v = 0.90 LRFD; Omega_b = Omega_v = 1.67 ASD)");
export const ACI_CITE_EC = aciCite("§19.2.2.1", "Concrete modulus of elasticity E_c = w_c^1.5 x 33 x sqrt(f'c)");
export const ACI_CITE_SHEAR = aciCite("§22.5.5.1 & §22.5.3.1", "Vertical concrete one-way shear V_c = 2 x lambda x min(sqrt(f'c), 100) x A_cv (phi_v = 0.75 LRFD, Omega_v = 2.00 ASD)");

export const STEEL_DECK_SDI_INPUTS_NOTE =
  "The built-in profiles illustrate calculations only. Supply all ten custom_deck properties and deck_source for a project check. Verify project-specific deck profile properties, embossment shear-bond capacity, and bearing seat widths against project specifications.";

export const STEEL_DECK_SDI_SCOPE_NOTE =
  "Checks unshored wet-concrete construction bending, web shear, wet-concrete ponding deflection, maximum unshored span, composite positive flexural strength, vertical concrete shear, composite live-load deflection, minimum topping, and shrinkage/temperature steel. Outside this check: web crippling at supports, horizontal shear-bond embossment testing, concentrated superimposed loads, diaphragm shear, negative continuous slab reinforcement, fire-resistance ratings, and composite beam shear studs.";

export const customDeckPropertiesSchema = z
  .object({
    rib_depth_in: z.number().finite().positive().max(6).optional(),
    t_in: z.number().finite().positive().max(0.25).optional(),
    w_deck_psf: z.number().finite().positive().max(30).optional(),
    as_in2_ft: z.number().finite().positive().max(5).optional(),
    ip_in4_ft: z.number().finite().positive().max(10).optional(),
    sp_in3_ft: z.number().finite().positive().max(5).optional(),
    sn_in3_ft: z.number().finite().positive().max(5).optional(),
    ysb_in: z.number().finite().positive().max(6).optional(),
    vn_kip_ft: z.number().finite().positive().max(50).optional(),
    flute_fill_ratio: z.number().finite().min(0.1).max(0.95).optional(),
  })
  .strict();

export type CustomDeckPropertiesInput = z.input<typeof customDeckPropertiesSchema>;

export const steelDeckSdiInputSchema = z
  .object({
    /** Optional slab / floor deck mark for schedules and sheet blocks (e.g. "SD-1"). */
    mark: z.string().trim().min(1).max(60).optional(),
    /** Standard composite steel deck profile: "1.5VL", "2VL", or "3VL". */
    deck_profile: z.enum(STEEL_DECK_SDI_PROFILES),
    /** Steel deck gage: 22, 20, 18, or 16. */
    gage: z.union([z.literal(22), z.literal(20), z.literal(18), z.literal(16)]),
    /** Bare steel deck yield strength F_y (ksi). Default 40 ksi. */
    fy_ksi: z.number().finite().min(33).max(80).default(40),
    /** Steel deck elastic modulus E_s (ksi). Default 29,500 ksi per AISI S100 / SDI C-2017. */
    es_ksi: z.number().finite().min(25000).max(32000).default(29500),
    /** Total composite slab depth h from bottom of deck flutes to top of concrete (in). */
    slab_total_depth_in: z.number().finite().positive().max(24),
    /** Concrete weight class: "normal_weight" (145 pcf default) or "light_weight" (110 pcf default). */
    concrete_type: z.enum(STEEL_DECK_CONCRETE_TYPES).default("normal_weight"),
    /** Explicit concrete unit weight w_c (pcf). Defaults to 145 pcf (NWC) or 110 pcf (LWC). */
    unit_weight_pcf: z.number().finite().min(90).max(160).optional(),
    /** Specified concrete compressive strength f'c (psi). Default 3,500 psi (SDI min 3,000 psi). */
    fc_psi: z.number().finite().min(2000).max(12000).default(3500),
    /** Deck span L between supporting steel beams (ft). */
    span_ft: z.number().finite().positive().max(30),
    /** Deck span continuity condition during unshored construction: "single", "double", or "triple". */
    span_condition: z.enum(STEEL_DECK_SPAN_CONDITIONS).default("triple"),
    /** Strength design method: "LRFD" or "ASD". Default "LRFD". */
    design_method: z.enum(STEEL_DECK_DESIGN_METHODS).default("LRFD"),
    /** Uniform construction live load (psf). Default 20 psf per SDI C-2017 §2.4.2. */
    construction_uniform_psf: z.number().finite().nonnegative().max(200).default(20),
    /** Concentrated construction line load per ft width (plf). Default 150 plf per SDI C-2017 §2.4.2. */
    construction_line_plf: z.number().finite().nonnegative().max(1000).default(150),
    /** Superimposed dead load SDL (psf). Default 15 psf. */
    sdl_psf: z.number().finite().nonnegative().max(500).default(15),
    /** Superimposed live load LL (psf). Default 50 psf. */
    ll_psf: z.number().finite().nonnegative().max(1000).default(50),
    /** Live-load deflection limit denominator (L / ratio). Default 360 (L/360). */
    deflection_limit_ratio: z.number().finite().min(120).max(1000).default(360),
    /** Optional custom bare-deck section property overrides. */
    custom_deck: customDeckPropertiesSchema.optional(),
    deck_source: z.string().trim().min(1).max(160).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    const base = STEEL_DECK_SDI_CATALOG[i.deck_profile][i.gage];
    const ribDepth = i.custom_deck?.rib_depth_in ?? base.rib_depth_in;
    const ysb = i.custom_deck?.ysb_in ?? base.ysb_in;
    if (i.slab_total_depth_in <= ribDepth) {
      ctx.addIssue({
        code: "custom",
        path: ["slab_total_depth_in"],
        message: `Total slab depth (${i.slab_total_depth_in} in) must exceed deck rib depth (${ribDepth} in)`,
      });
    }
    if (ysb >= ribDepth) {
      ctx.addIssue({
        code: "custom",
        path: ["custom_deck", "ysb_in"],
        message: `Deck centroid height y_sb (${ysb} in) must be less than rib depth (${ribDepth} in)`,
      });
    }
  });

export type SteelDeckSdiInput = z.input<typeof steelDeckSdiInputSchema>;
export type SteelDeckSdiParsed = z.output<typeof steelDeckSdiInputSchema>;

export interface SteelDeckSdiResult {
  readonly status: SteelDeckSdiStatus;
  readonly failedChecks: readonly string[];
  readonly deckProfile: SteelDeckProfile;
  readonly gage: SteelDeckGage;
  readonly hasCustomDeck: boolean;
  /** Non-null only when every section value comes from the stated table. */
  readonly deckSource: string | null;
  readonly designMethod: SteelDeckDesignMethod;
  readonly spanCondition: SteelDeckSpanCondition;
  readonly spanFt: number;
  readonly fyKsi: number;
  readonly esKsi: number;
  readonly deckProperties: SteelDeckBareProperties;
  // Concrete & slab geometry
  readonly slabTotalDepthIn: number;
  readonly toppingThicknessIn: number;
  readonly toppingOk: boolean;
  readonly concreteType: SteelDeckConcreteType;
  readonly unitWeightPcf: number;
  readonly lambdaConcrete: number;
  readonly fcPsi: number;
  readonly fcMinOk: boolean;
  readonly equivalentConcreteDepthIn: number;
  readonly wetConcretePsf: number;
  readonly constructionDeadPsf: number;
  // Stage 1: Non-composite unshored construction
  readonly stage1PosMomentDemandKipFt: number;
  readonly stage1PosMomentCapacityKipFt: number;
  readonly stage1PosMomentUtilization: number;
  readonly stage1PosMomentOk: boolean;
  readonly stage1PosGoverningLoad: "dead_only" | "uniform_construction" | "concentrated_construction";
  readonly stage1NegMomentDemandKipFt: number;
  readonly stage1NegMomentCapacityKipFt: number;
  readonly stage1NegMomentUtilization: number;
  readonly stage1NegMomentOk: boolean;
  readonly stage1ShearDemandKipFt: number;
  readonly stage1ShearCapacityKipFt: number;
  readonly stage1ShearUtilization: number;
  readonly stage1ShearOk: boolean;
  readonly stage1WetDeflectionIn: number;
  readonly stage1WetDeflectionLimitIn: number;
  readonly stage1WetDeflectionUtilization: number;
  readonly stage1WetDeflectionOk: boolean;
  readonly stage1Ok: boolean;
  readonly shoringRequired: boolean;
  readonly maxUnshoredSpanFt: number;
  readonly governingUnshoredLimit: SteelDeckUnshoredLimit;
  // Stage 2: Hardened composite slab
  readonly ecKsi: number;
  readonly modularRatioN: number;
  readonly effectiveDepthIn: number;
  readonly yccIn: number;
  readonly icrIn4Ft: number;
  readonly ycuIn: number;
  readonly iuIn4Ft: number;
  readonly idIn4Ft: number;
  readonly beta1: number;
  readonly compositeFlexureMode: SteelDeckFlexureMode;
  readonly compBlockDepthIn: number;
  readonly compNeutralAxisIn: number;
  readonly compBalancedNeutralAxisIn: number;
  readonly compositeMnKipFt: number;
  readonly compositeDesignMomentKipFt: number;
  readonly compositeMomentDemandKipFt: number;
  readonly compositeMomentUtilization: number;
  readonly compositeMomentOk: boolean;
  readonly totalServiceDeadPsf: number;
  readonly sdlPsf: number;
  readonly llPsf: number;
  readonly superimposedCapacityPsf: number;
  readonly concreteShearAreaIn2Ft: number;
  readonly compositeVcKipFt: number;
  readonly compositeDesignShearKipFt: number;
  readonly compositeShearDemandKipFt: number;
  readonly compositeShearUtilization: number;
  readonly compositeShearOk: boolean;
  readonly deflectionLimitRatio: number;
  readonly liveLoadDeflectionIn: number;
  readonly liveLoadDeflectionLimitIn: number;
  readonly liveLoadDeflectionUtilization: number;
  readonly liveLoadDeflectionOk: boolean;
  readonly stage2Ok: boolean;
  // Shrinkage & temperature reinforcement
  readonly toppingAreaIn2Ft: number;
  readonly shrinkageSteelMinIn2Ft: number;
  readonly recommendedWwr: string;
  readonly recommendedWwrAreaIn2Ft: number;
  readonly governingUtilization: number;
}

function resolveDeckProperties(i: SteelDeckSdiParsed): SteelDeckBareProperties {
  const base = STEEL_DECK_SDI_CATALOG[i.deck_profile][i.gage];
  const c = i.custom_deck;
  if (!c) return base;
  return {
    rib_depth_in: c.rib_depth_in ?? base.rib_depth_in,
    t_in: c.t_in ?? base.t_in,
    w_deck_psf: c.w_deck_psf ?? base.w_deck_psf,
    as_in2_ft: c.as_in2_ft ?? base.as_in2_ft,
    ip_in4_ft: c.ip_in4_ft ?? base.ip_in4_ft,
    sp_in3_ft: c.sp_in3_ft ?? base.sp_in3_ft,
    sn_in3_ft: c.sn_in3_ft ?? base.sn_in3_ft,
    ysb_in: c.ysb_in ?? base.ysb_in,
    vn_kip_ft: c.vn_kip_ft ?? base.vn_kip_ft,
    flute_fill_ratio: c.flute_fill_ratio ?? base.flute_fill_ratio,
  };
}

function solvePositiveQuadratic(a: number, b: number, c: number): number {
  if (a <= 0) return b > 0 ? c / b : Infinity;
  const disc = b * b + 4 * a * c;
  if (disc < 0) return 0;
  return (-b + Math.sqrt(disc)) / (2 * a);
}

function selectWwr(asMinIn2Ft: number): WwrOption {
  for (const opt of STANDARD_WWR_OPTIONS) {
    if (opt.areaIn2Ft + 1e-9 >= asMinIn2Ft) return opt;
  }
  // One #4 per foot is short of the required area for deep toppings.
  // 10 in spacing provides 0.24 in²/ft, enough over the full input range.
  return asMinIn2Ft <= 0.2
    ? { designation: "#4 @ 12 in o.c. E.W. (deformed bars)", areaIn2Ft: 0.2 }
    : { designation: "#4 @ 10 in o.c. E.W. (deformed bars)", areaIn2Ft: 0.24 };
}

/**
 * Pure ANSI/SDI C-2017 & AISI S100 composite steel floor deck calculation on
 * validated numeric inputs.
 */
export function steelDeckSdi(i: SteelDeckSdiParsed): SteelDeckSdiResult {
  const b = 12; // 12-inch (1-ft) design strip
  const deck = resolveDeckProperties(i);
  const coeff = SPAN_COEFFICIENTS[i.span_condition];
  const isLrfd = i.design_method === "LRFD";

  // 1. Concrete & slab geometry
  const h = i.slab_total_depth_in;
  const hr = deck.rib_depth_in;
  const hc = h - hr;
  const toppingOk = hc + 1e-9 >= 2.0;
  const fcMinOk = i.fc_psi + 1e-9 >= 3000;

  const wc = i.unit_weight_pcf ?? (i.concrete_type === "normal_weight" ? 145 : 110);
  const lambdaConcrete = i.concrete_type === "normal_weight" ? 1.0 : 0.75;
  const hEq = hc + deck.flute_fill_ratio * hr;
  const wetConcretePsf = (wc * hEq) / 12;
  const wD = deck.w_deck_psf + wetConcretePsf;

  // 2. Stage 1 — Non-Composite Unshored Construction Stage (SDI C-2017 §2.4 / AISI S100)
  const L = i.span_ft;
  const LIn = L * 12;
  const wLc = i.construction_uniform_psf;
  const pC = i.construction_line_plf;

  const vD = (coeff.cVd * wD * L) / 1000;
  const vLUnif = (coeff.cVl * wLc * L) / 1000;
  const vLConc = pC / 1000;

  // Design load factors
  const fDOnly = isLrfd ? 1.4 : 1.0;
  // Weight the two distributed loads separately during construction only.
  // The analytical span solver below uses precisely the same combination.
  const fD = isLrfd ? (1.2 * deck.w_deck_psf + 1.6 * wetConcretePsf) / wD : 1;
  const fL = isLrfd ? 1.4 : 1;

  const stage1ShearDemandKipFt = Math.max(
    fDOnly * vD,
    fD * vD + fL * vLUnif,
    fD * vD + fL * vLConc,
  );

  // Bare deck design capacities (AISI S100: phi_b = 0.90, phi_v = 0.90; Omega_b = 1.67, Omega_v = 1.67)
  const phiBareB = 0.9;
  const phiBareV = 0.9;
  const omegaBareB = 1.67;
  const omegaBareV = 1.67;

  const mnpKipFt = (i.fy_ksi * deck.sp_in3_ft) / 12;
  const mnnKipFt = (i.fy_ksi * deck.sn_in3_ft) / 12;

  const stage1PosMomentCapacityKipFt = isLrfd ? phiBareB * mnpKipFt : mnpKipFt / omegaBareB;
  const stage1NegMomentCapacityKipFt = isLrfd ? phiBareB * mnnKipFt : mnnKipFt / omegaBareB;
  const stage1ShearCapacityKipFt = isLrfd ? phiBareV * deck.vn_kip_ft : deck.vn_kip_ft / omegaBareV;

  // Both the end-span and interior-support checks see the same three
  // load cases. Invert these polynomials for the allowable span too.
  function bendingEnvelope(md: number, ml: number, mp: number, capacity: number) {
    const dead = fDOnly * md * wD / 1000;
    const uniform = (fD * md * wD + fL * ml * wLc) / 1000;
    const distributed = fD * md * wD / 1000;
    const concentrated = fL * mp * pC / 1000;
    const deadMoment = dead * L ** 2;
    const uniformMoment = uniform * L ** 2;
    const pointMoment = distributed * L ** 2 + concentrated * L;
    const demand = Math.max(deadMoment, uniformMoment, pointMoment);
    const load: SteelDeckSdiResult["stage1PosGoverningLoad"] =
      pointMoment > Math.max(deadMoment, uniformMoment) ? "concentrated_construction"
      : uniformMoment > deadMoment ? "uniform_construction" : "dead_only";
    const limit = md > 0 ? Math.min(
      Math.sqrt(capacity / Math.max(dead, uniform)),
      solvePositiveQuadratic(distributed, concentrated, capacity),
    ) : Infinity;
    return { demand, load, limit };
  }
  const positive = bendingEnvelope(coeff.cMdPos, coeff.cMlPos, coeff.cMpPos, stage1PosMomentCapacityKipFt);
  const negative = bendingEnvelope(coeff.cMdNeg, coeff.cMlNeg, coeff.cMpNeg, stage1NegMomentCapacityKipFt);
  const { demand: stage1PosMomentDemandKipFt, load: stage1PosGoverningLoad, limit: lMaxPos } = positive;
  const { demand: stage1NegMomentDemandKipFt, limit: lMaxNeg } = negative;
  const stage1PosMomentUtilization = stage1PosMomentDemandKipFt / stage1PosMomentCapacityKipFt;
  const stage1NegMomentUtilization =
    coeff.cMdNeg > 0 ? stage1NegMomentDemandKipFt / stage1NegMomentCapacityKipFt : 0;
  const stage1ShearUtilization = stage1ShearDemandKipFt / stage1ShearCapacityKipFt;

  const stage1PosMomentOk = stage1PosMomentUtilization <= 1.0 + 1e-9;
  const stage1NegMomentOk = coeff.cMdNeg === 0 || stage1NegMomentUtilization <= 1.0 + 1e-9;
  const stage1ShearOk = stage1ShearUtilization <= 1.0 + 1e-9;

  // Wet-concrete ponding deflection limit (SDI C-2017 §2.4.2): service dead load only (bare deck + wet concrete)
  const esPsi = i.es_ksi * 1000;
  const stage1WetDeflectionIn = (coeff.cDefl * (wD / 12) * Math.pow(LIn, 4)) / (esPsi * deck.ip_in4_ft);
  const stage1WetDeflectionLimitIn = Math.min(LIn / 180, 0.75);
  const stage1WetDeflectionUtilization = stage1WetDeflectionIn / stage1WetDeflectionLimitIn;
  const stage1WetDeflectionOk = stage1WetDeflectionUtilization <= 1.0 + 1e-9;

  const stage1Ok = stage1PosMomentOk && stage1NegMomentOk && stage1ShearOk && stage1WetDeflectionOk;
  const shoringRequired = !stage1Ok;

  // Analytical maximum unshored span across all 4 Stage 1 criteria
  const lMaxShearUnif =
    (1000 * stage1ShearCapacityKipFt) /
    Math.max(fDOnly * coeff.cVd * wD, fD * coeff.cVd * wD + fL * coeff.cVl * wLc);
  const lMaxShearConc = Math.max(
    0,
    (1000 * stage1ShearCapacityKipFt - fL * pC) / (fD * coeff.cVd * wD),
  );
  const lMaxShear = Math.min(lMaxShearUnif, lMaxShearConc);

  // Deflection span limits: L/180 and 0.75 in
  const lMaxDefl180 = Math.cbrt((esPsi * deck.ip_in4_ft) / (25920 * coeff.cDefl * wD));
  const lMaxDeflAbs = Math.pow((0.75 * esPsi * deck.ip_in4_ft) / (1728 * coeff.cDefl * wD), 0.25);
  const lMaxDefl = Math.min(lMaxDefl180, lMaxDeflAbs);

  const spanCandidates: readonly { readonly limit: SteelDeckUnshoredLimit; readonly span: number }[] = [
    { limit: "positive_bending", span: lMaxPos },
    ...(coeff.cMdNeg > 0 ? [{ limit: "negative_bending" as const, span: lMaxNeg }] : []),
    { limit: "web_shear", span: lMaxShear },
    { limit: "wet_deflection", span: lMaxDefl },
  ];
  const governingSpanCandidate = spanCandidates.reduce((best, cur) => (cur.span < best.span ? cur : best));
  const maxUnshoredSpanFt = governingSpanCandidate.span;
  const governingUnshoredLimit = governingSpanCandidate.limit;

  // 3. Stage 2 — Hardened Composite Slab Service & Strength Stage (SDI C-2017 §2.3 & Appendix 1 / ACI 318)
  const ecPsi = Math.pow(wc, 1.5) * 33 * Math.sqrt(i.fc_psi);
  const ecKsi = ecPsi / 1000;
  const modularRatioN = i.es_ksi / ecKsi;
  const d = h - deck.ysb_in;

  // Cracked section neutral axis y_cc (measured from top of concrete) and I_cr (concrete equivalent, in⁴/ft)
  const rho = deck.as_in2_ft / (b * d);
  const rhoN = rho * modularRatioN;
  const kCr = Math.sqrt(2 * rhoN + rhoN * rhoN) - rhoN;
  const yccRaw = kCr * d;
  const yccIn = Math.min(yccRaw, hc);
  const icrIn4Ft =
    (b * Math.pow(yccIn, 3)) / 3 +
    modularRatioN * deck.as_in2_ft * Math.pow(d - yccIn, 2) +
    modularRatioN * deck.ip_in4_ft;

  // Uncracked composite section centroid y_cu and I_u (concrete equivalent, in⁴/ft)
  const acTop = b * hc;
  const bFlute = b * deck.flute_fill_ratio;
  const acFlute = bFlute * hr;
  const nAs = modularRatioN * deck.as_in2_ft;
  const areaU = acTop + acFlute + nAs;
  const ycuIn = (acTop * (hc / 2) + acFlute * (hc + hr / 2) + nAs * d) / areaU;
  const iuIn4Ft =
    (b * Math.pow(hc, 3)) / 12 +
    acTop * Math.pow(ycuIn - hc / 2, 2) +
    (bFlute * Math.pow(hr, 3)) / 12 +
    acFlute * Math.pow(hc + hr / 2 - ycuIn, 2) +
    modularRatioN * deck.ip_in4_ft +
    nAs * Math.pow(d - ycuIn, 2);

  // SDI C-2017 Appendix 1 average composite moment of inertia I_d = (I_u + I_cr) / 2
  const idIn4Ft = (iuIn4Ft + icrIn4Ft) / 2;

  // Composite positive flexural strength M_n (SDI C-2017 Appendix 1)
  const beta1 = Math.max(0.65, Math.min(0.85, 0.85 - (0.05 * (i.fc_psi - 4000)) / 1000));
  const fcKsi = i.fc_psi / 1000;
  const epsCu = 0.003;
  const epsY = i.fy_ksi / i.es_ksi;
  const compBalancedNeutralAxisIn = (epsCu / (epsCu + epsY)) * h;

  const tyKip = deck.as_in2_ft * i.fy_ksi;
  const aYield = tyKip / (0.85 * fcKsi * b);
  const cYield = aYield / beta1;

  let compositeFlexureMode: SteelDeckFlexureMode;
  let compBlockDepthIn: number;
  let compNeutralAxisIn: number;
  let compositeMnKipFt: number;

  if (aYield <= hc + 1e-9 && cYield <= compBalancedNeutralAxisIn + 1e-9) {
    compositeFlexureMode = "under_reinforced";
    compBlockDepthIn = aYield;
    compNeutralAxisIn = cYield;
    compositeMnKipFt = (tyKip * (d - compBlockDepthIn / 2)) / 12;
  } else {
    // Over-reinforced or compression block constrained to topping: exact strain-compatibility bisection on c in (0, d)
    compositeFlexureMode = "over_reinforced";
    let lo = 1e-6;
    let hi = d - 1e-6;
    for (let iter = 0; iter < 80; iter++) {
      const mid = (lo + hi) / 2;
      const aEff = Math.min(beta1 * mid, hc);
      const cForce = 0.85 * fcKsi * b * aEff;
      const fs = Math.min(i.fy_ksi, i.es_ksi * epsCu * ((d - mid) / mid));
      const tForce = deck.as_in2_ft * fs;
      if (cForce < tForce) lo = mid;
      else hi = mid;
    }
    compNeutralAxisIn = (lo + hi) / 2;
    compBlockDepthIn = Math.min(beta1 * compNeutralAxisIn, hc);
    const cForce = 0.85 * fcKsi * b * compBlockDepthIn;
    compositeMnKipFt = (cForce * (d - compBlockDepthIn / 2)) / 12;
  }

  // Composite flexural resistance / safety factors per SDI C-2017 §2.3
  const phiCompB = 0.85;
  const omegaCompB = 1.95;
  const compositeDesignMomentKipFt = isLrfd ? phiCompB * compositeMnKipFt : compositeMnKipFt / omegaCompB;

  const totalServiceDeadPsf = wD + i.sdl_psf;
  const wTotalDesignPsf = isLrfd
    ? Math.max(1.4 * totalServiceDeadPsf, 1.2 * totalServiceDeadPsf + 1.6 * i.ll_psf)
    : totalServiceDeadPsf + i.ll_psf;

  // Hardened composite slab treated as simply supported for positive moment & vertical shear (SDI C-2017 §2.3)
  const compositeMomentDemandKipFt = (wTotalDesignPsf * L * L) / 8000;
  const compositeMomentUtilization = compositeMomentDemandKipFt / compositeDesignMomentKipFt;
  const compositeMomentOk = compositeMomentUtilization <= 1.0 + 1e-9;

  // Net superimposed uniform load capacity (service equivalent psf above bare deck + concrete self-weight)
  const totalFactoredCapacityPsf = (8000 * compositeDesignMomentKipFt) / (L * L);
  const superimposedCapacityPsf = Math.max(
    0,
    isLrfd ? (totalFactoredCapacityPsf - 1.2 * wD) / 1.6 : totalFactoredCapacityPsf - wD,
  );

  // Vertical concrete shear check per ACI 318-19 §22.5.5.1 & §22.5.3.1 / SDI C-2017 §2.3.3
  const concreteShearAreaIn2Ft = b * hc + bFlute * Math.max(0, d - hc);
  const rootFcShear = Math.min(Math.sqrt(i.fc_psi), 100);
  const compositeVcKipFt = (2 * lambdaConcrete * rootFcShear * concreteShearAreaIn2Ft) / 1000;
  const phiConcV = 0.75;
  const omegaConcV = 2.0;
  const compositeDesignShearKipFt = isLrfd ? phiConcV * compositeVcKipFt : compositeVcKipFt / omegaConcV;
  const compositeShearDemandKipFt = (wTotalDesignPsf * L) / 2000;
  const compositeShearUtilization = compositeShearDemandKipFt / compositeDesignShearKipFt;
  const compositeShearOk = compositeShearUtilization <= 1.0 + 1e-9;

  // Composite live-load deflection check (SDI C-2017 Appendix 1)
  const liveLoadDeflectionIn =
    i.ll_psf > 0 ? (5 * (i.ll_psf / 12) * Math.pow(LIn, 4)) / (384 * ecPsi * idIn4Ft) : 0;
  const liveLoadDeflectionLimitIn = LIn / i.deflection_limit_ratio;
  const liveLoadDeflectionUtilization = liveLoadDeflectionIn / liveLoadDeflectionLimitIn;
  const liveLoadDeflectionOk = liveLoadDeflectionUtilization <= 1.0 + 1e-9;

  const stage2Ok = compositeMomentOk && compositeShearOk && liveLoadDeflectionOk;

  // 4. Shrinkage & temperature reinforcement (SDI C-2017 §2.4.1)
  const toppingAreaIn2Ft = b * hc;
  const shrinkageSteelMinIn2Ft = 0.00075 * toppingAreaIn2Ft;
  const wwr = selectWwr(shrinkageSteelMinIn2Ft);

  // 5. Overall status & governing utilization
  const failedChecks: string[] = [];
  if (!toppingOk) failedChecks.push("Minimum 2.0 in concrete topping (SDI C-2017 §2.4)");
  if (!fcMinOk) failedChecks.push("Minimum 3,000 psi concrete strength (SDI C-2017 §2.4)");
  if (!stage1PosMomentOk) failedChecks.push("Stage 1 unshored positive bending");
  if (!stage1NegMomentOk) failedChecks.push("Stage 1 unshored negative bending");
  if (!stage1ShearOk) failedChecks.push("Stage 1 unshored web shear");
  if (!stage1WetDeflectionOk) failedChecks.push("Stage 1 wet-concrete ponding deflection");
  if (!compositeMomentOk) failedChecks.push("Stage 2 composite positive flexure");
  if (!compositeShearOk) failedChecks.push("Stage 2 vertical concrete shear");
  if (!liveLoadDeflectionOk) failedChecks.push(`Stage 2 composite live-load deflection (L/${i.deflection_limit_ratio})`);

  const deckSource = i.deck_source && Object.keys(deck).every(key => i.custom_deck?.[key as keyof SteelDeckBareProperties] !== undefined)
    ? i.deck_source : null;
  const status: SteelDeckSdiStatus = failedChecks.length ? "FAIL"
    : deckSource && wLc >= 20 && pC >= 150 ? "PASS" : "UNVERIFIED";
  const governingUtilization = Math.max(
    stage1PosMomentUtilization,
    stage1NegMomentUtilization,
    stage1ShearUtilization,
    stage1WetDeflectionUtilization,
    compositeMomentUtilization,
    compositeShearUtilization,
    liveLoadDeflectionUtilization,
  );

  const finiteChecks = [
    wetConcretePsf,
    wD,
    stage1PosMomentDemandKipFt,
    stage1PosMomentCapacityKipFt,
    stage1WetDeflectionIn,
    maxUnshoredSpanFt,
    ecKsi,
    modularRatioN,
    icrIn4Ft,
    iuIn4Ft,
    idIn4Ft,
    compositeMnKipFt,
    compositeVcKipFt,
    liveLoadDeflectionIn,
    shrinkageSteelMinIn2Ft,
    governingUtilization,
  ];
  if (!finiteChecks.every((v) => Number.isFinite(v))) throw new CalcRangeError();

  return {
    status,
    failedChecks,
    deckProfile: i.deck_profile,
    gage: i.gage,
    hasCustomDeck: i.custom_deck !== undefined,
    deckSource,
    designMethod: i.design_method,
    spanCondition: i.span_condition,
    spanFt: L,
    fyKsi: i.fy_ksi,
    esKsi: i.es_ksi,
    deckProperties: deck,
    slabTotalDepthIn: h,
    toppingThicknessIn: hc,
    toppingOk,
    concreteType: i.concrete_type,
    unitWeightPcf: wc,
    lambdaConcrete,
    fcPsi: i.fc_psi,
    fcMinOk,
    equivalentConcreteDepthIn: hEq,
    wetConcretePsf,
    constructionDeadPsf: wD,
    stage1PosMomentDemandKipFt,
    stage1PosMomentCapacityKipFt,
    stage1PosMomentUtilization,
    stage1PosMomentOk,
    stage1PosGoverningLoad,
    stage1NegMomentDemandKipFt,
    stage1NegMomentCapacityKipFt,
    stage1NegMomentUtilization,
    stage1NegMomentOk,
    stage1ShearDemandKipFt,
    stage1ShearCapacityKipFt,
    stage1ShearUtilization,
    stage1ShearOk,
    stage1WetDeflectionIn,
    stage1WetDeflectionLimitIn,
    stage1WetDeflectionUtilization,
    stage1WetDeflectionOk,
    stage1Ok,
    shoringRequired,
    maxUnshoredSpanFt,
    governingUnshoredLimit,
    ecKsi,
    modularRatioN,
    effectiveDepthIn: d,
    yccIn,
    icrIn4Ft,
    ycuIn,
    iuIn4Ft,
    idIn4Ft,
    beta1,
    compositeFlexureMode,
    compBlockDepthIn,
    compNeutralAxisIn,
    compBalancedNeutralAxisIn,
    compositeMnKipFt,
    compositeDesignMomentKipFt,
    compositeMomentDemandKipFt,
    compositeMomentUtilization,
    compositeMomentOk,
    totalServiceDeadPsf,
    sdlPsf: i.sdl_psf,
    llPsf: i.ll_psf,
    superimposedCapacityPsf,
    concreteShearAreaIn2Ft,
    compositeVcKipFt,
    compositeDesignShearKipFt,
    compositeShearDemandKipFt,
    compositeShearUtilization,
    compositeShearOk,
    deflectionLimitRatio: i.deflection_limit_ratio,
    liveLoadDeflectionIn,
    liveLoadDeflectionLimitIn,
    liveLoadDeflectionUtilization,
    liveLoadDeflectionOk,
    stage2Ok,
    toppingAreaIn2Ft,
    shrinkageSteelMinIn2Ft,
    recommendedWwr: wwr.designation,
    recommendedWwrAreaIn2Ft: wwr.areaIn2Ft,
    governingUtilization,
  };
}

type Output = CalcOutput<SteelDeckSdiResult>;

export function runSteelDeckSdi(i: SteelDeckSdiParsed): Output {
  const r = steelDeckSdi(i);
  const basisLabel = i.design_method === "LRFD" ? "LRFD" : "ASD";

  const values: CalcValueRow[] = [
    { key: "topping_thickness_in", label: "Concrete topping above flutes h_c", value: roundTo(r.toppingThicknessIn, 3), unit: "in", cite: [SDI_CITE_TOPPING] },
    { key: "topping_ok", label: "Minimum 2.0 in topping satisfied", value: r.toppingOk, unit: null, cite: [SDI_CITE_TOPPING] },
    { key: "wet_concrete_psf", label: "Wet concrete self-weight (flutes + topping)", value: roundTo(r.wetConcretePsf, 2), unit: "psf", cite: [SDI_CITE_CONSTRUCTION] },
    { key: "construction_dead_psf", label: "Construction dead load w_D (deck + wet concrete)", value: roundTo(r.constructionDeadPsf, 2), unit: "psf", cite: [SDI_CITE_CONSTRUCTION] },
    { key: "stage1_pos_moment_demand", label: `Stage 1 ${basisLabel} positive moment demand (per ft width)`, value: roundTo(r.stage1PosMomentDemandKipFt, 3), unit: "kip.ft", cite: [SDI_CITE_CONSTRUCTION] },
    { key: "stage1_pos_moment_capacity", label: `Stage 1 ${basisLabel} positive moment capacity (per ft width)`, value: roundTo(r.stage1PosMomentCapacityKipFt, 3), unit: "kip.ft", cite: [AISI_CITE_BARE_DECK] },
    { key: "stage1_pos_moment_utilization", label: "Stage 1 positive bending utilization", value: roundTo(r.stage1PosMomentUtilization, 3), unit: "ratio", cite: [SDI_CITE_CONSTRUCTION, AISI_CITE_BARE_DECK] },
    { key: "stage1_neg_moment_demand", label: `Stage 1 ${basisLabel} negative moment demand (per ft width)`, value: roundTo(r.stage1NegMomentDemandKipFt, 3), unit: "kip.ft", cite: [SDI_CITE_CONSTRUCTION] },
    { key: "stage1_neg_moment_capacity", label: `Stage 1 ${basisLabel} negative moment capacity (per ft width)`, value: roundTo(r.stage1NegMomentCapacityKipFt, 3), unit: "kip.ft", cite: [AISI_CITE_BARE_DECK] },
    { key: "stage1_neg_moment_utilization", label: "Stage 1 negative bending utilization", value: roundTo(r.stage1NegMomentUtilization, 3), unit: "ratio", cite: [SDI_CITE_CONSTRUCTION, AISI_CITE_BARE_DECK] },
    { key: "stage1_shear_demand", label: `Stage 1 ${basisLabel} web shear demand`, value: roundTo(r.stage1ShearDemandKipFt, 3), unit: "klf", cite: [SDI_CITE_CONSTRUCTION] },
    { key: "stage1_shear_capacity", label: `Stage 1 ${basisLabel} web shear capacity`, value: roundTo(r.stage1ShearCapacityKipFt, 3), unit: "klf", cite: [AISI_CITE_BARE_DECK] },
    { key: "stage1_shear_utilization", label: "Stage 1 web shear utilization", value: roundTo(r.stage1ShearUtilization, 3), unit: "ratio", cite: [SDI_CITE_CONSTRUCTION, AISI_CITE_BARE_DECK] },
    { key: "stage1_wet_deflection_in", label: "Stage 1 wet-concrete deflection delta_wet", value: roundTo(r.stage1WetDeflectionIn, 3), unit: "in", cite: [SDI_CITE_PONDING] },
    { key: "stage1_wet_deflection_limit_in", label: "Stage 1 wet-concrete deflection limit min(L/180, 0.75 in)", value: roundTo(r.stage1WetDeflectionLimitIn, 3), unit: "in", cite: [SDI_CITE_PONDING] },
    { key: "stage1_wet_deflection_utilization", label: "Stage 1 wet-concrete deflection ratio", value: roundTo(r.stage1WetDeflectionUtilization, 3), unit: "ratio", cite: [SDI_CITE_PONDING] },
    { key: "max_unshored_span_ft", label: "Maximum unshored construction span", value: roundTo(r.maxUnshoredSpanFt, 2), unit: "ft", cite: [SDI_CITE_CONSTRUCTION, SDI_CITE_PONDING] },
    { key: "shoring_required", label: "Temporary shoring required", value: r.shoringRequired, unit: null, cite: [SDI_CITE_CONSTRUCTION, SDI_CITE_PONDING] },
    { key: "ec_ksi", label: "Concrete modulus of elasticity E_c", value: roundTo(r.ecKsi, 1), unit: "ksi", cite: [ACI_CITE_EC] },
    { key: "modular_ratio_n", label: "Modular ratio n = E_s / E_c", value: roundTo(r.modularRatioN, 3), unit: "ratio", cite: [SDI_CITE_COMPOSITE_I] },
    { key: "icr_in4_ft", label: "Cracked composite moment of inertia I_cr (concrete eq., per ft width)", value: roundTo(r.icrIn4Ft, 2), unit: "in4", cite: [SDI_CITE_COMPOSITE_I] },
    { key: "iu_in4_ft", label: "Uncracked composite moment of inertia I_u (concrete eq., per ft width)", value: roundTo(r.iuIn4Ft, 2), unit: "in4", cite: [SDI_CITE_COMPOSITE_I] },
    { key: "id_in4_ft", label: "SDI average composite moment of inertia I_d = (I_u + I_cr)/2 (per ft width)", value: roundTo(r.idIn4Ft, 2), unit: "in4", cite: [SDI_CITE_COMPOSITE_I] },
    { key: "composite_mn_kip_ft", label: "Nominal composite flexural strength M_n (per ft width)", value: roundTo(r.compositeMnKipFt, 3), unit: "kip.ft", cite: [SDI_CITE_COMPOSITE_FLEXURE] },
    { key: "composite_design_moment", label: `Composite ${basisLabel} flexural capacity (per ft width)`, value: roundTo(r.compositeDesignMomentKipFt, 3), unit: "kip.ft", cite: [SDI_CITE_COMPOSITE_FLEXURE] },
    { key: "composite_moment_demand", label: `Composite ${basisLabel} flexural demand (per ft width)`, value: roundTo(r.compositeMomentDemandKipFt, 3), unit: "kip.ft", cite: [SDI_CITE_COMPOSITE_FLEXURE] },
    { key: "composite_moment_utilization", label: "Composite flexure utilization", value: roundTo(r.compositeMomentUtilization, 3), unit: "ratio", cite: [SDI_CITE_COMPOSITE_FLEXURE] },
    { key: "superimposed_capacity_psf", label: "Net superimposed uniform load capacity", value: roundTo(r.superimposedCapacityPsf, 1), unit: "psf", cite: [SDI_CITE_COMPOSITE_FLEXURE] },
    { key: "composite_vc_kip_ft", label: "Nominal vertical concrete shear V_c", value: roundTo(r.compositeVcKipFt, 3), unit: "klf", cite: [ACI_CITE_SHEAR] },
    { key: "composite_design_shear", label: `Composite ${basisLabel} vertical shear capacity`, value: roundTo(r.compositeDesignShearKipFt, 3), unit: "klf", cite: [ACI_CITE_SHEAR] },
    { key: "composite_shear_demand", label: `Composite ${basisLabel} vertical shear demand`, value: roundTo(r.compositeShearDemandKipFt, 3), unit: "klf", cite: [ACI_CITE_SHEAR] },
    { key: "composite_shear_utilization", label: "Composite vertical shear utilization", value: roundTo(r.compositeShearUtilization, 3), unit: "ratio", cite: [ACI_CITE_SHEAR] },
    { key: "live_load_deflection_in", label: "Composite live-load deflection delta_LL", value: roundTo(r.liveLoadDeflectionIn, 4), unit: "in", cite: [SDI_CITE_COMPOSITE_I] },
    { key: "live_load_deflection_limit_in", label: `Composite live-load deflection limit L/${r.deflectionLimitRatio}`, value: roundTo(r.liveLoadDeflectionLimitIn, 4), unit: "in", cite: [SDI_CITE_COMPOSITE_I] },
    { key: "live_load_deflection_utilization", label: "Composite live-load deflection ratio", value: roundTo(r.liveLoadDeflectionUtilization, 3), unit: "ratio", cite: [SDI_CITE_COMPOSITE_I] },
    { key: "shrinkage_steel_min_in2_ft", label: "Minimum shrinkage & temperature steel A_s,min (per ft width)", value: roundTo(r.shrinkageSteelMinIn2Ft, 4), unit: "in2", cite: [SDI_CITE_WWR] },
    { key: "recommended_wwr", label: "Shrinkage reinforcement per direction", value: r.recommendedWwr, unit: null, cite: [SDI_CITE_WWR] },
    { key: "governing_utilization", label: "Governing demand/capacity utilization", value: roundTo(r.governingUtilization, 3), unit: "ratio", cite: [SDI_CITE_CONSTRUCTION, SDI_CITE_COMPOSITE_FLEXURE] },
    { key: "status", label: "Overall composite deck slab status", value: r.status, unit: null, cite: [SDI_CITE_TOPPING, SDI_CITE_CONSTRUCTION, SDI_CITE_COMPOSITE_FLEXURE] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Deck profile & slab geometry",
      detail: `${r.deckProfile} ${r.gage} ga (h_r = ${r.deckProperties.rib_depth_in} in, t = ${r.deckProperties.t_in} in, A_s = ${r.deckProperties.as_in2_ft} in²/ft, I_p = ${r.deckProperties.ip_in4_ft} in⁴/ft, S_p = ${r.deckProperties.sp_in3_ft} in³/ft, S_n = ${r.deckProperties.sn_in3_ft} in³/ft, w_deck = ${r.deckProperties.w_deck_psf} psf). Total slab h = ${r.slabTotalDepthIn} in → topping h_c = ${roundTo(r.toppingThicknessIn, 2)} in (${r.toppingOk ? ">= 2.0 in OK" : "< 2.0 in FAIL"}); equivalent concrete thickness h_eq = ${roundTo(r.equivalentConcreteDepthIn, 2)} in (${r.unitWeightPcf} pcf ${r.concreteType}) → w_conc = ${roundTo(r.wetConcretePsf, 2)} psf, w_D = ${roundTo(r.constructionDeadPsf, 2)} psf.`,
      cite: [SDI_CITE_TOPPING, SDI_CITE_CONSTRUCTION],
    },
    {
      label: "Stage 1 unshored construction strength",
      detail: `${r.designMethod === "LRFD" ? "1.2 deck + 1.6 wet + 1.4 construction" : "Service loads"}. ${r.spanCondition}-span L = ${r.spanFt} ft (${basisLabel}): M+ = ${roundTo(r.stage1PosMomentDemandKipFt, 3)} vs ${roundTo(r.stage1PosMomentCapacityKipFt, 3)} kip·ft/ft (D/C = ${roundTo(r.stage1PosMomentUtilization, 3)}, governed by ${r.stage1PosGoverningLoad.replace(/_/g, " ")}); ${r.spanCondition === "single" ? "M- = 0 (single span)" : `M- = ${roundTo(r.stage1NegMomentDemandKipFt, 3)} vs ${roundTo(r.stage1NegMomentCapacityKipFt, 3)} kip·ft/ft (D/C = ${roundTo(r.stage1NegMomentUtilization, 3)})`}; V = ${roundTo(r.stage1ShearDemandKipFt, 3)} vs ${roundTo(r.stage1ShearCapacityKipFt, 3)} kip/ft (D/C = ${roundTo(r.stage1ShearUtilization, 3)}).`,
      cite: [SDI_CITE_CONSTRUCTION, AISI_CITE_BARE_DECK],
    },
    {
      label: "Stage 1 wet-concrete deflection & max unshored span",
      detail: `delta_wet = ${roundTo(r.stage1WetDeflectionIn, 3)} in vs limit min(L/180, 0.75 in) = ${roundTo(r.stage1WetDeflectionLimitIn, 3)} in (ratio = ${roundTo(r.stage1WetDeflectionUtilization, 3)}). Maximum unshored span = ${roundTo(r.maxUnshoredSpanFt, 2)} ft (governed by ${r.governingUnshoredLimit.replace(/_/g, " ")}) → shoring_required = ${r.shoringRequired}.`,
      cite: [SDI_CITE_PONDING],
    },
    {
      label: "Stage 2 transformed composite section",
      detail: `E_c = ${r.unitWeightPcf}^1.5 × 33√${r.fcPsi} = ${roundTo(r.ecKsi, 1)} ksi, n = ${r.esKsi} / ${roundTo(r.ecKsi, 1)} = ${roundTo(r.modularRatioN, 3)}, d = ${roundTo(r.effectiveDepthIn, 3)} in. y_cc = ${roundTo(r.yccIn, 3)} in → I_cr = ${roundTo(r.icrIn4Ft, 2)} in⁴/ft; y_cu = ${roundTo(r.ycuIn, 3)} in → I_u = ${roundTo(r.iuIn4Ft, 2)} in⁴/ft; SDI average I_d = (I_u + I_cr)/2 = ${roundTo(r.idIn4Ft, 2)} in⁴/ft (concrete eq.).`,
      cite: [ACI_CITE_EC, SDI_CITE_COMPOSITE_I],
    },
    {
      label: "Stage 2 composite strength & live-load deflection",
      detail: `${r.compositeFlexureMode.replace(/_/g, " ")} (a = ${roundTo(r.compBlockDepthIn, 3)} in, c = ${roundTo(r.compNeutralAxisIn, 3)} in, c_b = ${roundTo(r.compBalancedNeutralAxisIn, 3)} in): M_n = ${roundTo(r.compositeMnKipFt, 3)} kip·ft/ft, ${basisLabel} capacity = ${roundTo(r.compositeDesignMomentKipFt, 3)} vs demand = ${roundTo(r.compositeMomentDemandKipFt, 3)} kip·ft/ft (D/C = ${roundTo(r.compositeMomentUtilization, 3)}). Vertical shear V_c = ${roundTo(r.compositeVcKipFt, 3)} kip/ft (${basisLabel} cap ${roundTo(r.compositeDesignShearKipFt, 3)} vs ${roundTo(r.compositeShearDemandKipFt, 3)}, D/C = ${roundTo(r.compositeShearUtilization, 3)}). Live-load deflection delta_LL = ${roundTo(r.liveLoadDeflectionIn, 4)} in vs L/${r.deflectionLimitRatio} = ${roundTo(r.liveLoadDeflectionLimitIn, 4)} in (ratio = ${roundTo(r.liveLoadDeflectionUtilization, 3)}).`,
      cite: [SDI_CITE_COMPOSITE_FLEXURE, ACI_CITE_SHEAR],
    },
    {
      label: "Shrinkage & temperature reinforcement",
      detail: `Topping area above flutes A_topping = 12 × ${roundTo(r.toppingThicknessIn, 2)} = ${roundTo(r.toppingAreaIn2Ft, 2)} in²/ft → A_s,min = 0.00075 × ${roundTo(r.toppingAreaIn2Ft, 2)} = ${roundTo(r.shrinkageSteelMinIn2Ft, 4)} in²/ft → recommend ${r.recommendedWwr} (${r.recommendedWwrAreaIn2Ft} in²/ft).`,
      cite: [SDI_CITE_WWR],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (!r.toppingOk) {
    issues.push({
      severity: "error",
      message: `Concrete topping above flutes (${roundTo(r.toppingThicknessIn, 2)} in) is less than the ANSI/SDI C-2017 §2.4 minimum of 2.0 in. Increase slab_total_depth_in to at least ${roundTo(r.deckProperties.rib_depth_in + 2.0, 2)} in.`,
      cite: [SDI_CITE_TOPPING],
    });
  }
  if (!r.fcMinOk) {
    issues.push({
      severity: "error",
      message: `Specified concrete strength f'c (${r.fcPsi} psi) is below the ANSI/SDI C-2017 §2.4 minimum of 3,000 psi.`,
      cite: [SDI_CITE_TOPPING],
    });
  }
  if (r.shoringRequired) {
    issues.push({
      severity: "error",
      message: `Span (${r.spanFt} ft) exceeds maximum unshored construction span (${roundTo(r.maxUnshoredSpanFt, 2)} ft, governed by ${r.governingUnshoredLimit.replace(/_/g, " ")}). Temporary shoring is required or select a deeper/heavier deck gage.`,
      cite: [SDI_CITE_CONSTRUCTION, SDI_CITE_PONDING],
    });
  }
  if (!r.compositeMomentOk) {
    issues.push({
      severity: "error",
      message: `Composite positive flexural demand (${roundTo(r.compositeMomentDemandKipFt, 3)} kip·ft/ft) exceeds ${basisLabel} capacity (${roundTo(r.compositeDesignMomentKipFt, 3)} kip·ft/ft; D/C = ${roundTo(r.compositeMomentUtilization, 3)}).`,
      cite: [SDI_CITE_COMPOSITE_FLEXURE],
    });
  }
  if (!r.compositeShearOk) {
    issues.push({
      severity: "error",
      message: `Composite vertical shear demand (${roundTo(r.compositeShearDemandKipFt, 3)} kip/ft) exceeds ${basisLabel} concrete shear capacity (${roundTo(r.compositeDesignShearKipFt, 3)} kip/ft; D/C = ${roundTo(r.compositeShearUtilization, 3)}).`,
      cite: [ACI_CITE_SHEAR],
    });
  }
  if (!r.liveLoadDeflectionOk) {
    issues.push({
      severity: "error",
      message: `Composite live-load deflection (${roundTo(r.liveLoadDeflectionIn, 4)} in) exceeds L/${r.deflectionLimitRatio} (${roundTo(r.liveLoadDeflectionLimitIn, 4)} in).`,
      cite: [SDI_CITE_COMPOSITE_I],
    });
  }
  if (i.construction_uniform_psf < 20 || i.construction_line_plf < 150) {
    issues.push({ severity: "warning", message: "Construction live load below the 20 psf or 150 plf baseline. Verify alternate loads before accepting an unshored span.", cite: [SDI_CITE_CONSTRUCTION] });
  }
  issues.push({ severity: "info", message: STEEL_DECK_SDI_SCOPE_NOTE, cite: [SDI_CITE_CONSTRUCTION, SDI_CITE_COMPOSITE_FLEXURE] });
  issues.push({ severity: r.deckSource ? "info" : "warning", message: r.deckSource ? `Deck properties: ${r.deckSource}` : STEEL_DECK_SDI_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const STEEL_DECK_SDI_EXAMPLE: SteelDeckSdiInput = {
  mark: "SD-1",
  deck_profile: "2VL",
  gage: 20,
  slab_total_depth_in: 5.25,
  concrete_type: "light_weight",
  fc_psi: 3500,
  span_ft: 9,
  span_condition: "triple",
  design_method: "LRFD",
  sdl_psf: 15,
  ll_psf: 50,
};

export const STEEL_DECK_SDI_CALC = defineCalc({
  id: STEEL_DECK_SDI_CALC_ID,
  version: STEEL_DECK_SDI_CALC_VERSION,
  domain: "struct",
  title: "Composite steel floor deck slab design (ANSI/SDI C-2017)",
  summary:
    "ANSI/SDI C-2017, AISI S100, and ACI 318 composite steel floor deck slab check across Stage 1 unshored wet-concrete construction (bending, web shear, wet-concrete ponding deflection <= min(L/180, 0.75 in), maximum unshored span, shoring requirement) and Stage 2 hardened composite slab (I_cr, I_u, I_d, M_n, V_c, L/360 live-load deflection, and §2.4.1 shrinkage/temperature WWR).",
  codeFamily: null,
  needsModel: false,
  input: steelDeckSdiInputSchema,
  example: STEEL_DECK_SDI_EXAMPLE,
  references: STEEL_DECK_SDI_REFERENCES,
  run: (input) => runSteelDeckSdi(input),
});
