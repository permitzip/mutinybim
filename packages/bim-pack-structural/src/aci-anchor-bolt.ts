// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import {
  anchorFuta,
  effectiveEmbedment,
  eccentricityFactor,
  HEF_LIMIT_IN,
  PHI_BRITTLE_SHEAR,
  PHI_BRITTLE_TENSION,
  PHI_CONCRETE,
  PHI_STEEL_SHEAR,
  PHI_STEEL_TENSION,
  pryoutFactor,
  SEISMIC_TENSION,
  sideFaceCorner,
} from "./aci-anchors";
import {
  CalcRangeError,
  roundTo,
  type CalcCitation,
  type CalcIssueRow,
  type CalcStepRow,
  type CalcValueRow,
} from "./calc-inputs";
import { ACI_ANCHOR_BOLT_CALC_ID, ACI_ANCHOR_BOLT_CALC_VERSION } from "./aci-anchor-bolt-id";
import { ACI_ANCHOR_BOLT_REFERENCES } from "./aci-anchor-bolt-references";

/**
 * `struct.anchor_bolt_aci318`: ACI 318-19 Chapter 17 cast-in-place headed
 * anchor bolt / rod group design check — tension limit states (§17.6), shear
 * limit states (§17.7), seismic nonductile concrete capacity reduction
 * (§17.10.5.4), and combined tension-shear interaction (§17.8) (#76).
 *
 * Units: US customary (in, in², psi, ksi, kip). Nominal capacities are
 * computed in pounds per ACI 318-19 Chapter 17 equations and reported in kip.
 * Reuses shared ACI 318-19 Chapter 17 primitives from `aci-anchors.ts`.
 */

export { ACI_ANCHOR_BOLT_CALC_ID, ACI_ANCHOR_BOLT_CALC_VERSION } from "./aci-anchor-bolt-id";

const aci = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ACI 318",
  edition: "318-19",
  clause,
  detail,
  text: `ACI 318-19 ${clause}: ${detail}`,
});

const astm = (code: string, clause: string, detail: string): CalcCitation => ({
  source: "code",
  code,
  edition: null,
  clause,
  detail,
  text: `${code} ${clause}: ${detail}`,
});

/** ACI 318-19 Chapter 17 clauses and equations cited by this calc, in one table. */
export const ACI_318_19_ANCHOR_EQ = {
  fcCap: "§17.3.1",
  phiSteel: "Table 17.5.3(a)",
  phiBreakout: "Table 17.5.3(b)",
  phiPulloutPryout: "Table 17.5.3(c)",
  steelTension: "§17.6.1.2, Eq. 17.6.1.2",
  breakoutTension: "§17.6.2.1, Eq. 17.6.2.1b",
  narrowHef: "§17.6.2.1.2",
  basicBreakoutTension: "§17.6.2.2, Eq. 17.6.2.2.1",
  deepBreakoutTension: "§17.6.2.2.3, Eq. 17.6.2.2.3",
  psiEcN: "§17.6.2.3.1, Eq. 17.6.2.3.1",
  psiEdN: "§17.6.2.4.1",
  psiCN: "§17.6.2.5.1",
  pullout: "§17.6.3.2.2a, Eq. 17.6.3.2.2a",
  sideFaceBlowout: "§17.6.4.1, Eq. 17.6.4.1",
  sideFaceGroup: "§17.6.4.2, Eq. 17.6.4.2",
  steelShear: "§17.7.1.2b, Eq. 17.7.1.2b",
  groutPad: "§17.7.1.2.1",
  breakoutShear: "§17.7.2.1, Eq. 17.7.2.1b",
  narrowShearCa1: "§17.7.2.1.2",
  basicBreakoutShear: "§17.7.2.2.1, Eq. 17.7.2.2.1a/b",
  psiEcV: "§17.7.2.3.1, Eq. 17.7.2.3.1",
  psiEdV: "§17.7.2.4.1",
  psiCV: "§17.7.2.5.1",
  psiHV: "§17.7.2.6.1, Eq. 17.7.2.6.1",
  pryout: "§17.7.3.1, Eq. 17.7.3.1b",
  interaction: "§17.8, Eq. 17.8.3",
  detailing: "§17.9.2",
  seismicFactor: "§17.10.5.4",
} as const;
const EQ = ACI_318_19_ANCHOR_EQ;

const CITE_FC_CAP = aci(EQ.fcCap, "sqrt(f'c) capped at 100 psi (f'c <= 10,000 psi) for breakout, pullout and side-face blowout");
const CITE_PHI_STEEL = aci(EQ.phiSteel, "ductile steel phi = 0.75 tension / 0.65 shear; brittle steel phi = 0.65 tension / 0.60 shear");
const CITE_PHI_BREAKOUT = aci(EQ.phiBreakout, "cast-in concrete breakout phi = 0.75 (Condition A) or 0.70 (Condition B)");
const CITE_PHI_CONC = aci(EQ.phiPulloutPryout, "cast-in pullout, side-face blowout and pryout phi = 0.70");
const CITE_STEEL_N = aci(EQ.steelTension, "N_sa = A_se,N * f_uta with f_uta <= min(1.9 f_ya, 125 ksi)");
const CITE_BREAKOUT_N = aci(EQ.breakoutTension, "N_cbg = (A_Nc / A_Nco) * psi_ec,N * psi_ed,N * psi_c,N * psi_cp,N * N_b");
const CITE_NARROW_HEF = aci(EQ.narrowHef, "3 or more edges < 1.5 h_ef => h'_ef = max(c_a,max / 1.5, s_max / 3)");
const CITE_NB = aci(EQ.basicBreakoutTension, "N_b = 24 * lambda_a * sqrt(f'c) * h_ef^1.5 for cast-in headed anchors");
const CITE_NB_DEEP = aci(EQ.deepBreakoutTension, "N_b = 16 * lambda_a * sqrt(f'c) * h_ef^(5/3) for 11 <= h_ef <= 25 in");
const CITE_PSI_EC_N = aci(EQ.psiEcN, "psi_ec,N = 1 / (1 + e'_N / (1.5 h_ef)) <= 1.0");
const CITE_PSI_ED_N = aci(EQ.psiEdN, "psi_ed,N = 0.7 + 0.3 * c_a,min / (1.5 h_ef) <= 1.0");
const CITE_PSI_C_N = aci(EQ.psiCN, "psi_c,N = 1.0 (cracked) or 1.25 (uncracked cast-in)");
const CITE_PULLOUT = aci(EQ.pullout, "N_pn = psi_c,P * 8 * A_brg * f'c (psi_c,P = 1.0 cracked, 1.4 uncracked)");
const CITE_BLOWOUT = aci(EQ.sideFaceBlowout, "when h_ef > 2.5 c_a1: N_sb = 160 * c_a1 * sqrt(A_brg) * lambda_a * sqrt(f'c) with corner factor (1 + c_a2/c_a1)/4");
const CITE_BLOWOUT_GROUP = aci(EQ.sideFaceGroup, "group side-face blowout N_sbg = (1 + s_outer / (6 c_a1)) * N_sb for s < 6 c_a1");
const CITE_STEEL_V = aci(EQ.steelShear, "V_sa = 0.6 * A_se,V * f_uta for cast-in headed bolts");
const CITE_GROUT = aci(EQ.groutPad, "0.80 reduction on V_sa when grout pad is present");
const CITE_BREAKOUT_V = aci(EQ.breakoutShear, "V_cbg = (A_Vc / A_Vco) * psi_ec,V * psi_ed,V * psi_c,V * psi_h,V * V_b");
const CITE_NARROW_CA1 = aci(EQ.narrowShearCa1, "narrow thin member c'_a1 = max(c_a2,max / 1.5, h_a / 1.5, s_perp / 3)");
const CITE_VB = aci(EQ.basicBreakoutShear, "V_b = min(7 (l_e/d_a)^0.2 sqrt(d_a), 9) * lambda_a * sqrt(f'c) * c_a1^1.5 with l_e = min(h_ef, 8 d_a)");
const CITE_PSI_EC_V = aci(EQ.psiEcV, "psi_ec,V = 1 / (1 + e'_V / (1.5 c_a1)) <= 1.0");
const CITE_PSI_ED_V = aci(EQ.psiEdV, "psi_ed,V = 0.7 + 0.3 * c_a2 / (1.5 c_a1) <= 1.0");
const CITE_PSI_C_V = aci(EQ.psiCV, "psi_c,V = 1.0 (cracked, no/small edge reinf), 1.2 (#4+ bar), or 1.4 (uncracked or #4+ with <= 4 in stirrups)");
const CITE_PSI_H_V = aci(EQ.psiHV, "psi_h,V = sqrt(1.5 c_a1 / h_a) >= 1.0");
const CITE_PRYOUT = aci(EQ.pryout, "V_cpg = k_cp * N_cpg with k_cp = 1.0 (h_ef < 2.5 in) or 2.0 (h_ef >= 2.5 in)");
const CITE_INTERACTION = aci(EQ.interaction, "if N_ua/(phi N_n) > 0.2 and V_ua/(phi V_n) > 0.2: N_ua/(phi N_n) + V_ua/(phi V_n) <= 1.2 (plus 5/3 power-law reference)");
const CITE_SEISMIC = aci(EQ.seismicFactor, "0.75 nonductile concrete capacity reduction factor for seismic design");
const CITE_UNC_THREAD = astm("ASME B1.1", "UNC tensile stress area", "A_se = 0.7854 * (d_a - 0.9743 / n_t)^2");
const CITE_HEAVY_HEX = astm("ASME B18.2.2", "heavy hex nut/head bearing area", "A_brg = (sqrt(3)/2) * F^2 - (pi/4) * d_a^2 with F = 1.5 d_a + 0.125 in");

/** Said on every run: scope boundaries and verification reminder. */
export const ACI_ANCHOR_BOLT_SCOPE_NOTE =
  "Cast-in-place headed anchor bolts/studs per ACI 318-19 Chapter 17 (US customary units). Member thickness, anchorage zone splitting reinforcement, base plate bending/bearing, weld design, attachment ductility/overstrength qualification (§17.10.5.3/§17.10.6.3), and post-installed adhesive/expansion anchors are outside this calc.";

export const ANCHOR_STEEL_GRADES = Object.freeze({
  "F1554-36": { label: "ASTM F1554 Gr. 36", f_ya_ksi: 36, f_uta_ksi: 58, ductile: true, standard: "ASTM F1554 Grade 36" },
  "F1554-55": { label: "ASTM F1554 Gr. 55", f_ya_ksi: 55, f_uta_ksi: 75, ductile: true, standard: "ASTM F1554 Grade 55" },
  "F1554-105": { label: "ASTM F1554 Gr. 105", f_ya_ksi: 105, f_uta_ksi: 125, ductile: true, standard: "ASTM F1554 Grade 105" },
  A307: { label: "ASTM A307 Gr. A", f_ya_ksi: 36, f_uta_ksi: 60, ductile: true, standard: "ASTM A307 Grade A" },
  "A193-B7": { label: "ASTM A193 Gr. B7", f_ya_ksi: 105, f_uta_ksi: 125, ductile: true, standard: "ASTM A193 Grade B7 (d_a <= 2.5 in)" },
} as const);

export type AnchorSteelGrade = keyof typeof ANCHOR_STEEL_GRADES;

/** Standard ASME B1.1 UNC threads per inch for common structural anchor bolt diameters (in). */
export const UNC_THREADS_PER_INCH: readonly { readonly da: number; readonly label: string; readonly tpi: number }[] = Object.freeze([
  { da: 0.375, label: "3/8", tpi: 16 },
  { da: 0.5, label: "1/2", tpi: 13 },
  { da: 0.625, label: "5/8", tpi: 11 },
  { da: 0.75, label: "3/4", tpi: 10 },
  { da: 0.875, label: "7/8", tpi: 9 },
  { da: 1.0, label: "1", tpi: 8 },
  { da: 1.125, label: "1-1/8", tpi: 7 },
  { da: 1.25, label: "1-1/4", tpi: 7 },
  { da: 1.375, label: "1-3/8", tpi: 6 },
  { da: 1.5, label: "1-1/2", tpi: 6 },
  { da: 1.75, label: "1-3/4", tpi: 5 },
  { da: 2.0, label: "2", tpi: 4.5 },
  { da: 2.25, label: "2-1/4", tpi: 4.5 },
  { da: 2.5, label: "2-1/2", tpi: 4 },
]);

/** ASME B1.1 UNC tensile stress area A_se (in²) for a standard bolt diameter, or null if non-standard. */
export function uncTensileStressArea(daIn: number): { readonly areaIn2: number; readonly tpi: number; readonly label: string } | null {
  const row = UNC_THREADS_PER_INCH.find((r) => Math.abs(r.da - daIn) < 1e-6);
  if (!row) return null;
  const areaIn2 = 0.7854 * (row.da - 0.9743 / row.tpi) ** 2;
  return { areaIn2, tpi: row.tpi, label: row.label };
}

/** ASME B18.2.2 heavy hex nut / bolt head net bearing area A_brg (in²). */
export function heavyHexBearingArea(daIn: number): number {
  const f = 1.5 * daIn + 0.125;
  return (Math.sqrt(3) / 2) * f * f - (Math.PI * daIn * daIn) / 4;
}

export type SupplementaryReinforcementCondition = "A" | "B";
export type EdgeReinforcementType = "none" | "bar4_plus" | "bar4_stirrups_4in";
export type TensionLimitState = "steel_tension" | "concrete_breakout_tension" | "concrete_pullout" | "side_face_blowout";
export type ShearLimitState = "steel_shear" | "concrete_breakout_shear" | "concrete_pryout";
export type SideFaceBlowoutStatus = "applicable" | "not_applicable";

export const aciAnchorBoltInputSchema = z
  .object({
    /** Optional ASTM anchor steel preset supplying default f_ya_ksi, f_uta_ksi and ductile classification. */
    steel_grade: z.enum(["F1554-36", "F1554-55", "F1554-105", "A307", "A193-B7"]).optional(),
    /** Nominal anchor bolt/rod diameter d_a, in. */
    d_a_in: z.number().finite().min(0.25).max(4.0),
    /** Effective cross-sectional area in tension A_se,N, in² (defaults to ASME B1.1 UNC tensile stress area for standard diameters). */
    a_se_n_in2: z.number().finite().positive().max(20).optional(),
    /** Effective cross-sectional area in shear A_se,V, in² (defaults to a_se_n_in2). */
    a_se_v_in2: z.number().finite().positive().max(20).optional(),
    /** Net bearing area of anchor head/nut A_brg, in² (defaults to ASME B18.2.2 heavy hex bearing area). */
    a_brg_in2: z.number().finite().positive().max(100).optional(),
    /** Specified tensile strength of anchor steel f_uta, ksi (required if steel_grade omitted; capped per §17.6.1.2). */
    f_uta_ksi: z.number().finite().min(30).max(250).optional(),
    /** Specified yield strength of anchor steel f_ya, ksi (required if steel_grade omitted). */
    f_ya_ksi: z.number().finite().min(20).max(200).optional(),
    /** Whether anchor steel qualifies as a ductile steel element per ACI 318-19 §2.3 (default true). */
    ductile: z.boolean().optional(),
    /** Concrete compressive strength f'c, psi (sqrt(f'c) capped at 100 psi per §17.3.1 when f'c > 10,000 psi). */
    fc_psi: z.number().finite().min(2_500).max(20_000),
    /** Lightweight concrete modification factor lambda_a per §17.2.4 (default 1.0 normalweight). */
    lambda_a: z.number().finite().min(0.6).max(1.0).default(1.0),
    /** Cracked concrete condition (default true, conservative). */
    cracked: z.boolean().default(true),
    /** Supplementary reinforcement condition per Table 17.5.3(b): "A" (present, phi=0.75) or "B" (absent, phi=0.70, default). */
    condition: z.enum(["A", "B"]).default("B"),
    /** Cracked-concrete edge reinforcement for psi_c,V (§17.7.2.5): "none" (1.0), "bar4_plus" (1.2), or "bar4_stirrups_4in" (1.4). */
    edge_reinforcement: z.enum(["none", "bar4_plus", "bar4_stirrups_4in"]).default("none"),
    /** Number of anchors in x direction (parallel to shear), default 1. */
    nx: z.number().int().min(1).max(20).default(1),
    /** Number of anchors in y direction (perpendicular to shear), default 1. */
    ny: z.number().int().min(1).max(20).default(1),
    /** Center-to-center anchor spacing along x (parallel to shear), in. Required when nx > 1. */
    sx_in: z.number().finite().positive().max(240).optional(),
    /** Center-to-center anchor spacing along y (perpendicular to shear), in. Required when ny > 1. */
    sy_in: z.number().finite().positive().max(240).optional(),
    /** Number of anchors resisting shear steel strength (defaults to total nx * ny; reduce if oversized holes prevent full sharing). */
    n_shear: z.number().int().min(1).max(400).optional(),
    /** Effective embedment depth h_ef, in (must be < h_a_in and <= 25 in per §17.6.2.2). */
    h_ef_in: z.number().finite().positive().max(HEF_LIMIT_IN),
    /** Concrete member thickness h_a, in (must exceed h_ef_in). */
    h_a_in: z.number().finite().positive().max(300),
    /** Edge distance from front anchor row to concrete edge in shear direction (+x), c_a1, in. */
    c_a1_in: z.number().finite().positive().max(600),
    /** Edge distance from outermost anchor to concrete edge perpendicular to shear (+y), c_a2, in. */
    c_a2_in: z.number().finite().positive().max(600),
    /** Optional opposite edge distance in -x direction, in (unbounded / >= 1.5 h_ef if omitted). */
    c_a1_neg_in: z.number().finite().positive().max(600).optional(),
    /** Optional opposite edge distance in -y direction, in (unbounded if omitted). */
    c_a2_neg_in: z.number().finite().positive().max(600).optional(),
    /** Eccentricity of resultant tension load along x from group centroid e'_Nx, in (default 0). */
    e_nx_in: z.number().finite().min(0).max(240).default(0),
    /** Eccentricity of resultant tension load along y from group centroid e'_Ny, in (default 0). */
    e_ny_in: z.number().finite().min(0).max(240).default(0),
    /** Eccentricity of resultant shear load perpendicular to shear direction e'_V, in (default 0). */
    e_vy_in: z.number().finite().min(0).max(240).default(0),
    /** Whether a built-up grout pad is present under the attachment (applies 0.80 reduction to V_sa per §17.7.1.2.1; default false). */
    grout_pad: z.boolean().default(false),
    /** Seismic Design Category C-F flag (default false; applies §17.10.5.4 0.75 factor to concrete limit states when true). */
    seismic: z.boolean().default(false),
    /** Factored tension demand on anchor group N_ua, kip (>= 0, default 0). */
    n_ua_kip: z.number().finite().min(0).max(10_000).default(0),
    /** Factored shear demand on anchor group V_ua, kip (>= 0, default 0). */
    v_ua_kip: z.number().finite().min(0).max(10_000).default(0),
  })
  .strict()
  .superRefine((i, ctx) => {
    if (i.h_ef_in >= i.h_a_in) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["h_ef_in"],
        message: `Effective embedment h_ef (${i.h_ef_in} in) must be strictly less than concrete member thickness h_a (${i.h_a_in} in).`,
      });
    }
    if (i.nx > 1 && i.sx_in === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sx_in"],
        message: `sx_in is required when nx > 1 (nx = ${i.nx}).`,
      });
    }
    if (i.nx === 1 && i.sx_in !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sx_in"],
        message: "Omit sx_in when nx = 1.",
      });
    }
    if (i.ny > 1 && i.sy_in === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sy_in"],
        message: `sy_in is required when ny > 1 (ny = ${i.ny}).`,
      });
    }
    if (i.ny === 1 && i.sy_in !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sy_in"],
        message: "Omit sy_in when ny = 1.",
      });
    }
    if (i.n_shear !== undefined && i.n_shear > i.nx * i.ny) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["n_shear"],
        message: `n_shear (${i.n_shear}) cannot exceed total anchor count nx * ny (${i.nx * i.ny}).`,
      });
    }
    if (i.steel_grade === undefined) {
      if (i.f_uta_ksi === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["f_uta_ksi"],
          message: "Supply f_uta_ksi (or choose a steel_grade preset).",
        });
      }
      if (i.f_ya_ksi === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["f_ya_ksi"],
          message: "Supply f_ya_ksi (or choose a steel_grade preset).",
        });
      }
    }
    if (i.a_se_n_in2 === undefined && uncTensileStressArea(i.d_a_in) === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["a_se_n_in2"],
        message: `Non-standard diameter d_a_in = ${i.d_a_in} in is not in the ASME B1.1 UNC table; supply explicit a_se_n_in2.`,
      });
    }
    if (i.e_nx_in > 0 && i.nx === 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["e_nx_in"],
        message: "Tension eccentricity e_nx_in requires nx > 1.",
      });
    }
    if (i.e_ny_in > 0 && i.ny === 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["e_ny_in"],
        message: "Tension eccentricity e_ny_in requires ny > 1.",
      });
    }
    if (i.e_vy_in > 0 && i.ny === 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["e_vy_in"],
        message: "Shear eccentricity e_vy_in requires ny > 1.",
      });
    }
  });

export type AciAnchorBoltInput = z.input<typeof aciAnchorBoltInputSchema>;
export type AciAnchorBoltParsed = z.output<typeof aciAnchorBoltInputSchema>;

export interface AciAnchorBoltResult {
  readonly anchorCount: number;
  readonly nx: number;
  readonly ny: number;
  readonly nShear: number;
  readonly daIn: number;
  readonly steelGrade: AnchorSteelGrade | null;
  readonly ductile: boolean;
  readonly fYaKsi: number;
  readonly fUtaInputKsi: number;
  readonly fUtaEffKsi: number;
  readonly fUtaCapped: boolean;
  readonly aSeNIn2: number;
  readonly aSeNSource: "explicit" | "asme_unc_default";
  readonly aSeVIn2: number;
  readonly aBrgIn2: number;
  readonly aBrgSource: "explicit" | "asme_heavy_hex_default";
  readonly fcPsi: number;
  readonly fcEffPsi: number;
  readonly sqrtFcEffPsi: number;
  readonly fcCapped: boolean;
  readonly lambdaA: number;
  readonly cracked: boolean;
  readonly condition: SupplementaryReinforcementCondition;
  readonly seismic: boolean;
  readonly seismicConcreteFactor: number;
  readonly groutPad: boolean;
  readonly hEfIn: number;
  readonly hEfEffIn: number;
  readonly narrowHefReduced: boolean;
  readonly hAIn: number;
  readonly cA1In: number;
  readonly cA2In: number;
  readonly cA1NegIn: number | null;
  readonly cA2NegIn: number | null;
  readonly cA1ShearEffIn: number;
  readonly narrowShearReduced: boolean;
  // Tension limit states
  readonly nSaSingleKip: number;
  readonly nSaGroupKip: number;
  readonly phiSteelTension: number;
  readonly phiNSaKip: number;
  readonly aNcoIn2: number;
  readonly aNcIn2: number;
  readonly nBKip: number;
  readonly deepEmbedmentEqUsed: boolean;
  readonly psiEcN: number;
  readonly psiEdN: number;
  readonly psiCN: number;
  readonly psiCpN: number;
  readonly nCbgKip: number;
  readonly phiBreakoutTension: number;
  readonly phiNCbgKip: number;
  readonly nPSingleKip: number;
  readonly psiCP: number;
  readonly nPnGroupKip: number;
  readonly phiPullout: number;
  readonly phiNPnKip: number;
  readonly sideFaceBlowoutStatus: SideFaceBlowoutStatus;
  readonly nSbgKip: number | null;
  readonly phiSideFace: number;
  readonly phiNSbgKip: number | null;
  readonly phiNNKip: number;
  readonly governingTensionMode: TensionLimitState;
  readonly nUaKip: number;
  readonly tensionUtilization: number;
  // Shear limit states
  readonly vSaSingleKip: number;
  readonly vSaGroupKip: number;
  readonly phiSteelShear: number;
  readonly phiVSaKip: number;
  readonly lEIn: number;
  readonly aVcoIn2: number;
  readonly aVcIn2: number;
  readonly vBKip: number;
  readonly psiEcV: number;
  readonly psiEdV: number;
  readonly psiCV: number;
  readonly psiHV: number;
  readonly vCbgKip: number;
  readonly phiBreakoutShear: number;
  readonly phiVCbgKip: number;
  readonly kCp: number;
  readonly nCpgKip: number;
  readonly vCpgKip: number;
  readonly phiPryout: number;
  readonly phiVCpgKip: number;
  readonly phiVNKip: number;
  readonly governingShearMode: ShearLimitState;
  readonly vUaKip: number;
  readonly shearUtilization: number;
  // Interaction (§17.8)
  readonly interactionApplies: boolean;
  readonly trilinearSum: number;
  readonly trilinearUtilization: number;
  readonly power53Value: number;
  readonly power53Pass: boolean;
  readonly overallUtilization: number;
  readonly passes: boolean;
  readonly status: "PASS" | "FAIL" | "INCOMPLETE";
  readonly peakTensionKip: number;
  readonly peakFactor: number;
  readonly partialContact: boolean;
}

/** Pure ACI 318-19 Chapter 17 arithmetic for cast-in-place headed anchor bolts/studs (US customary units). */
export function aciAnchorBolt(i: AciAnchorBoltParsed): AciAnchorBoltResult {
  const grade = i.steel_grade ? ANCHOR_STEEL_GRADES[i.steel_grade] : null;
  const fYaKsi = i.f_ya_ksi ?? grade?.f_ya_ksi;
  const fUtaInputKsi = i.f_uta_ksi ?? grade?.f_uta_ksi;
  if (fYaKsi === undefined || fUtaInputKsi === undefined) {
    throw new CalcRangeError();
  }
  const ductile = i.ductile ?? grade?.ductile ?? true;
  const fUtaEffKsi = anchorFuta(fUtaInputKsi * 1000, fYaKsi * 1000) / 1000;
  const fUtaCapped = fUtaEffKsi < fUtaInputKsi - 1e-9;

  const unc = uncTensileStressArea(i.d_a_in);
  const aSeNSource: "explicit" | "asme_unc_default" = i.a_se_n_in2 !== undefined ? "explicit" : "asme_unc_default";
  const aSeNIn2 = i.a_se_n_in2 ?? unc?.areaIn2;
  if (aSeNIn2 === undefined) {
    throw new CalcRangeError();
  }
  const aSeVIn2 = i.a_se_v_in2 ?? aSeNIn2;
  const aBrgSource: "explicit" | "asme_heavy_hex_default" = i.a_brg_in2 !== undefined ? "explicit" : "asme_heavy_hex_default";
  const aBrgIn2 = i.a_brg_in2 ?? heavyHexBearingArea(i.d_a_in);

  const anchorCount = i.nx * i.ny;
  const nShear = i.n_shear ?? anchorCount;
  const sx = i.sx_in ?? 0;
  const sy = i.sy_in ?? 0;
  const sMax = Math.max(i.nx > 1 ? sx : 0, i.ny > 1 ? sy : 0);

  // §17.3.1 concrete strength cap: sqrt(f'c) <= 100 psi (f'c <= 10,000 psi)
  const fcCapped = i.fc_psi > 10_000;
  const fcEffPsi = Math.min(i.fc_psi, 10_000);
  const sqrtFcEffPsi = Math.sqrt(fcEffPsi);

  // §17.10.5.4 nonductile concrete seismic factor
  const seismicConcreteFactor = i.seismic ? SEISMIC_TENSION : 1.0;

  // Table 17.5.3(a), (b), (c) strength reduction factors
  const phiSteelTension = ductile ? PHI_STEEL_TENSION : PHI_BRITTLE_TENSION;
  const phiSteelShear = ductile ? PHI_STEEL_SHEAR : PHI_BRITTLE_SHEAR;
  const phiBreakoutTension = i.condition === "A" ? 0.75 : PHI_CONCRETE;
  const phiBreakoutShear = i.condition === "A" ? 0.75 : PHI_CONCRETE;
  const phiPullout = PHI_CONCRETE;
  const phiSideFace = PHI_CONCRETE;
  const phiPryout = PHI_CONCRETE;

  // §17.6.2.1.2 narrow-section h_ef reduction when 3 or more edges < 1.5 h_ef
  const edgeXPos = i.c_a1_in;
  const edgeXNeg = i.c_a1_neg_in ?? Number.POSITIVE_INFINITY;
  const edgeYPos = i.c_a2_in;
  const edgeYNeg = i.c_a2_neg_in ?? Number.POSITIVE_INFINITY;
  const allEdges = [edgeXPos, edgeXNeg, edgeYPos, edgeYNeg];
  const hEfEffIn = effectiveEmbedment(i.h_ef_in, allEdges, sMax);
  const narrowHefReduced = hEfEffIn < i.h_ef_in - 1e-9;

  // --- TENSION LIMIT STATES (§17.6) ---

  // 1. Steel strength in tension (§17.6.1)
  const nSaSingleKip = aSeNIn2 * fUtaEffKsi;
  // Rigid plate, identical elastic anchors. At an outside corner, Mx*y/Σy²
  // adds 6e/((n+1)s) times the average tension for a uniform rectangular grid.
  // Inputs are magnitudes: use the adverse sign for each edge. Once the
  // opposite corner would unload, compression contact needs a separate solve.
  const peakX = i.nx > 1 ? 6 * i.e_nx_in / ((i.nx + 1) * sx) : 0;
  const peakY = i.ny > 1 ? 6 * i.e_ny_in / ((i.ny + 1) * sy) : 0;
  const peakFactor = 1 + peakX + peakY;
  const peakTensionKip = (i.n_ua_kip / anchorCount) * peakFactor;
  const partialContact = i.n_ua_kip > 0 && peakFactor > 2 + 1e-12;
  // Convert the most heavily loaded single-anchor limits to equivalent
  // group resistance before combining with the group breakout check.
  const nSaGroupKip = anchorCount * nSaSingleKip / peakFactor;
  const phiNSaKip = phiSteelTension * nSaGroupKip;

  // 2. Concrete breakout strength in tension (§17.6.2)
  const aNcoIn2 = 9 * hEfEffIn * hEfEffIn;
  const widthX =
    Math.min(edgeXPos, 1.5 * hEfEffIn) +
    (i.nx - 1) * Math.min(sx, 3 * hEfEffIn) +
    Math.min(edgeXNeg, 1.5 * hEfEffIn);
  const widthY =
    Math.min(edgeYPos, 1.5 * hEfEffIn) +
    (i.ny - 1) * Math.min(sy, 3 * hEfEffIn) +
    Math.min(edgeYNeg, 1.5 * hEfEffIn);
  const aNcIn2 = Math.min(widthX * widthY, anchorCount * aNcoIn2);

  const deepEmbedmentEqUsed = hEfEffIn >= 11 && hEfEffIn <= 25;
  const nBLb = deepEmbedmentEqUsed
    ? 16 * i.lambda_a * sqrtFcEffPsi * hEfEffIn ** (5 / 3)
    : 24 * i.lambda_a * sqrtFcEffPsi * hEfEffIn ** 1.5;
  const nBKip = nBLb / 1000;

  const psiEcNx = i.e_nx_in > 0 ? eccentricityFactor(i.e_nx_in, 1.5 * hEfEffIn) : 1.0;
  const psiEcNy = i.e_ny_in > 0 ? eccentricityFactor(i.e_ny_in, 1.5 * hEfEffIn) : 1.0;
  const psiEcN = Math.min(1.0, psiEcNx * psiEcNy);

  const cAMin = Math.min(...allEdges);
  const psiEdN = cAMin < 1.5 * hEfEffIn ? 0.7 + (0.3 * cAMin) / (1.5 * hEfEffIn) : 1.0;
  const psiCN = i.cracked ? 1.0 : 1.25;
  const psiCpN = 1.0;

  const nCbgConcentricKip = (aNcIn2 / aNcoIn2) * psiEdN * psiCN * psiCpN * nBKip;
  const nCbgKip = psiEcN * nCbgConcentricKip;
  const phiNCbgKip = phiBreakoutTension * seismicConcreteFactor * nCbgKip;

  // 3. Concrete pullout strength (§17.6.3)
  const nPSingleKip = (8 * aBrgIn2 * fcEffPsi) / 1000;
  const psiCP = i.cracked ? 1.0 : 1.4;
  const nPnGroupKip = anchorCount * psiCP * nPSingleKip / peakFactor;
  const phiNPnKip = phiPullout * seismicConcreteFactor * nPnGroupKip;

  // 4. Concrete side-face blowout (§17.6.4, when h_ef > 2.5 c_a1)
  // Evaluate any free edge closer than h_ef / 2.5 and take the governing (minimum) capacity.
  interface BlowoutCandidate {
    readonly cNear: number;
    readonly cPerp: number;
    readonly mEdge: number;
    readonly sEdge: number;
    readonly nSbgGroupKip: number;
  }
  const blowoutCandidates: BlowoutCandidate[] = [];
  const evalBlowoutEdge = (cNear: number, cPerpMin: number, mEdge: number, sEdge: number, edgePeak: number) => {
    if (!Number.isFinite(cNear) || i.h_ef_in <= 2.5 * cNear) return;
    const nSbBasicKip = (160 * cNear * Math.sqrt(aBrgIn2) * i.lambda_a * sqrtFcEffPsi) / 1000;
    let rowCapKip: number;
    if (mEdge === 1) {
      const corner = Number.isFinite(cPerpMin) ? sideFaceCorner(cNear, cPerpMin) : 1.0;
      rowCapKip = nSbBasicKip * corner;
    } else if (sEdge < 6 * cNear) {
      // ACI 318-19 §17.6.4.2 Eq. (17.6.4.2): N_sbg = (1 + s_outer / (6 c_a1)) * N_sb (without corner factor)
      const sOuter = (mEdge - 1) * sEdge;
      rowCapKip = (1 + sOuter / (6 * cNear)) * nSbBasicKip;
    } else {
      const corner = Number.isFinite(cPerpMin) ? sideFaceCorner(cNear, cPerpMin) : 1.0;
      // Independent anchors along edge; outermost corner anchor(s) may be reduced by corner factor.
      rowCapKip = mEdge * nSbBasicKip * corner;
    }
    // Along a shared failure edge the tangential bending contributions sum
    // to zero. Independent anchors instead use the most loaded corner.
    const demandFactor = sEdge < 6 * cNear ? 1 + edgePeak : peakFactor;
    const nSbgGroupKip = (anchorCount / mEdge) * rowCapKip / demandFactor;
    blowoutCandidates.push({ cNear, cPerp: cPerpMin, mEdge, sEdge, nSbgGroupKip });
  };
  const cYMin = Math.min(edgeYPos, edgeYNeg);
  const cXMin = Math.min(edgeXPos, edgeXNeg);
  evalBlowoutEdge(edgeXPos, cYMin, i.ny, sy, peakX);
  evalBlowoutEdge(edgeXNeg, cYMin, i.ny, sy, peakX);
  evalBlowoutEdge(edgeYPos, cXMin, i.nx, sx, peakY);
  evalBlowoutEdge(edgeYNeg, cXMin, i.nx, sx, peakY);

  let sideFaceBlowoutStatus: SideFaceBlowoutStatus = "not_applicable";
  let nSbgKip: number | null = null;
  let phiNSbgKip: number | null = null;
  if (blowoutCandidates.length > 0) {
    sideFaceBlowoutStatus = "applicable";
    nSbgKip = Math.min(...blowoutCandidates.map((c) => c.nSbgGroupKip));
    phiNSbgKip = phiSideFace * seismicConcreteFactor * nSbgKip;
  }

  // Governing tension capacity
  const tensionModes: readonly { readonly mode: TensionLimitState; readonly cap: number }[] = [
    { mode: "steel_tension", cap: phiNSaKip },
    { mode: "concrete_breakout_tension", cap: phiNCbgKip },
    { mode: "concrete_pullout", cap: phiNPnKip },
    ...(phiNSbgKip !== null ? [{ mode: "side_face_blowout" as const, cap: phiNSbgKip }] : []),
  ];
  const govTension = tensionModes.reduce((best, cur) => (cur.cap < best.cap ? cur : best));
  const phiNNKip = govTension.cap;
  const governingTensionMode = govTension.mode;
  const tensionUtilization = i.n_ua_kip / phiNNKip;

  // --- SHEAR LIMIT STATES (§17.7) ---

  // 1. Steel strength in shear (§17.7.1)
  const groutFactor = i.grout_pad ? 0.8 : 1.0;
  const vSaSingleKip = 0.6 * aSeVIn2 * fUtaEffKsi * groutFactor;
  const vSaGroupKip = nShear * vSaSingleKip;
  const phiVSaKip = phiSteelShear * vSaGroupKip;

  // 2. Concrete breakout strength in shear (§17.7.2)
  const nearY = Math.min(edgeYPos, edgeYNeg);
  const farY = Math.max(edgeYPos, edgeYNeg);
  const sPerpRaw = (i.ny - 1) * sy;
  // §17.7.2.1.2 narrow thin member reduction when both perpendicular edges AND h_a < 1.5 c_a1
  const cA1ShearEffIn =
    farY < 1.5 * i.c_a1_in && i.h_a_in < 1.5 * i.c_a1_in
      ? Math.min(i.c_a1_in, Math.max(farY / 1.5, i.h_a_in / 1.5, (i.ny > 1 ? sy : 0) / 3))
      : i.c_a1_in;
  const narrowShearReduced = cA1ShearEffIn < i.c_a1_in - 1e-9;

  const aVcoIn2 = 4.5 * cA1ShearEffIn * cA1ShearEffIn;
  const vWidthY =
    Math.min(edgeYPos, 1.5 * cA1ShearEffIn) +
    (i.ny - 1) * Math.min(sy, 3 * cA1ShearEffIn) +
    Math.min(edgeYNeg, 1.5 * cA1ShearEffIn);
  const vHeightZ = Math.min(i.h_a_in, 1.5 * cA1ShearEffIn);
  const aVcIn2 = Math.min(vWidthY * vHeightZ, i.ny * aVcoIn2);

  const lEIn = Math.min(i.h_ef_in, 8 * i.d_a_in);
  const vB1Lb = 7 * (lEIn / i.d_a_in) ** 0.2 * Math.sqrt(i.d_a_in) * i.lambda_a * sqrtFcEffPsi * cA1ShearEffIn ** 1.5;
  const vB2Lb = 9 * i.lambda_a * sqrtFcEffPsi * cA1ShearEffIn ** 1.5;
  const vBKip = Math.min(vB1Lb, vB2Lb) / 1000;

  const psiEcV = i.e_vy_in > 0 ? eccentricityFactor(i.e_vy_in, 1.5 * cA1ShearEffIn) : 1.0;
  const psiEdV = nearY < 1.5 * cA1ShearEffIn ? 0.7 + (0.3 * nearY) / (1.5 * cA1ShearEffIn) : 1.0;
  const psiCV = !i.cracked
    ? 1.4
    : i.edge_reinforcement === "bar4_stirrups_4in"
      ? 1.4
      : i.edge_reinforcement === "bar4_plus"
        ? 1.2
        : 1.0;
  const psiHV = i.h_a_in < 1.5 * cA1ShearEffIn ? Math.sqrt((1.5 * cA1ShearEffIn) / i.h_a_in) : 1.0;

  const vCbgKip = (aVcIn2 / aVcoIn2) * psiEcV * psiEdV * psiCV * psiHV * vBKip;
  const phiVCbgKip = phiBreakoutShear * seismicConcreteFactor * vCbgKip;

  // 3. Concrete pryout strength in shear (§17.7.3)
  const kCp = pryoutFactor(hEfEffIn);
  const nCpgKip = nCbgConcentricKip;
  const vCpgKip = kCp * nCpgKip;
  const phiVCpgKip = phiPryout * seismicConcreteFactor * vCpgKip;

  // Governing shear capacity
  const shearModes: readonly { readonly mode: ShearLimitState; readonly cap: number }[] = [
    { mode: "steel_shear", cap: phiVSaKip },
    { mode: "concrete_breakout_shear", cap: phiVCbgKip },
    { mode: "concrete_pryout", cap: phiVCpgKip },
  ];
  const govShear = shearModes.reduce((best, cur) => (cur.cap < best.cap ? cur : best));
  const phiVNKip = govShear.cap;
  const governingShearMode = govShear.mode;
  const shearUtilization = i.v_ua_kip / phiVNKip;

  // --- COMBINED TENSION-SHEAR INTERACTION (§17.8) ---
  const interactionApplies = tensionUtilization > 0.2 + 1e-12 && shearUtilization > 0.2 + 1e-12;
  const trilinearSum = tensionUtilization + shearUtilization;
  const trilinearUtilization = interactionApplies ? Math.max(tensionUtilization, shearUtilization, trilinearSum / 1.2) : Math.max(tensionUtilization, shearUtilization);
  const power53Value = tensionUtilization ** (5 / 3) + shearUtilization ** (5 / 3);
  const power53Pass = power53Value <= 1.0 + 1e-12;
  const overallUtilization = trilinearUtilization;
  const status = overallUtilization > 1.0 + 1e-12 ? "FAIL" : i.seismic || partialContact ? "INCOMPLETE" : "PASS";
  const passes = status === "PASS";

  const finiteChecks = [
    phiNSaKip,
    phiNCbgKip,
    phiNPnKip,
    phiNNKip,
    phiVSaKip,
    phiVCbgKip,
    phiVCpgKip,
    phiVNKip,
    tensionUtilization,
    shearUtilization,
    overallUtilization,
    power53Value,
    sPerpRaw,
  ];
  if (!finiteChecks.every((v) => Number.isFinite(v) && v >= 0)) {
    throw new CalcRangeError();
  }

  return {
    anchorCount,
    peakFactor,
    peakTensionKip,
    partialContact,
    status,
    nx: i.nx,
    ny: i.ny,
    nShear,
    daIn: i.d_a_in,
    steelGrade: i.steel_grade ?? null,
    ductile,
    fYaKsi,
    fUtaInputKsi,
    fUtaEffKsi,
    fUtaCapped,
    aSeNIn2,
    aSeNSource,
    aSeVIn2,
    aBrgIn2,
    aBrgSource,
    fcPsi: i.fc_psi,
    fcEffPsi,
    sqrtFcEffPsi,
    fcCapped,
    lambdaA: i.lambda_a,
    cracked: i.cracked,
    condition: i.condition,
    seismic: i.seismic,
    seismicConcreteFactor,
    groutPad: i.grout_pad,
    hEfIn: i.h_ef_in,
    hEfEffIn,
    narrowHefReduced,
    hAIn: i.h_a_in,
    cA1In: i.c_a1_in,
    cA2In: i.c_a2_in,
    cA1NegIn: i.c_a1_neg_in ?? null,
    cA2NegIn: i.c_a2_neg_in ?? null,
    cA1ShearEffIn,
    narrowShearReduced,
    nSaSingleKip,
    nSaGroupKip,
    phiSteelTension,
    phiNSaKip,
    aNcoIn2,
    aNcIn2,
    nBKip,
    deepEmbedmentEqUsed,
    psiEcN,
    psiEdN,
    psiCN,
    psiCpN,
    nCbgKip,
    phiBreakoutTension,
    phiNCbgKip,
    nPSingleKip,
    psiCP,
    nPnGroupKip,
    phiPullout,
    phiNPnKip,
    sideFaceBlowoutStatus,
    nSbgKip,
    phiSideFace,
    phiNSbgKip,
    phiNNKip,
    governingTensionMode,
    nUaKip: i.n_ua_kip,
    tensionUtilization,
    vSaSingleKip,
    vSaGroupKip,
    phiSteelShear,
    phiVSaKip,
    lEIn,
    aVcoIn2,
    aVcIn2,
    vBKip,
    psiEcV,
    psiEdV,
    psiCV,
    psiHV,
    vCbgKip,
    phiBreakoutShear,
    phiVCbgKip,
    kCp,
    nCpgKip,
    vCpgKip,
    phiPryout,
    phiVCpgKip,
    phiVNKip,
    governingShearMode,
    vUaKip: i.v_ua_kip,
    shearUtilization,
    interactionApplies,
    trilinearSum,
    trilinearUtilization,
    power53Value,
    power53Pass,
    overallUtilization,
    passes,
  };
}

type Output = CalcOutput<AciAnchorBoltResult>;

export function runAciAnchorBolt(i: AciAnchorBoltParsed): Output {
  const r = aciAnchorBolt(i);
  const grade = r.steelGrade ? ANCHOR_STEEL_GRADES[r.steelGrade] : null;
  const steelGradeCite: CalcCitation[] = grade ? [astm(grade.standard, "Material", `f_ya = ${grade.f_ya_ksi} ksi, f_uta = ${grade.f_uta_ksi} ksi`)] : [];
  const seismicCites: CalcCitation[] = r.seismic ? [CITE_SEISMIC] : [];
  const fcCites: CalcCitation[] = r.fcCapped ? [CITE_FC_CAP] : [];
  const hefCites: CalcCitation[] = r.narrowHefReduced ? [CITE_NARROW_HEF] : [];
  const breakoutNCites: CalcCitation[] = [
    CITE_BREAKOUT_N,
    r.deepEmbedmentEqUsed ? CITE_NB_DEEP : CITE_NB,
    CITE_PSI_EC_N,
    CITE_PSI_ED_N,
    CITE_PSI_C_N,
    CITE_PHI_BREAKOUT,
    ...hefCites,
    ...fcCites,
    ...seismicCites,
  ];
  const pulloutCites: CalcCitation[] = [
    CITE_PULLOUT,
    CITE_PHI_CONC,
    ...(r.aBrgSource === "asme_heavy_hex_default" ? [CITE_HEAVY_HEX] : []),
    ...fcCites,
    ...seismicCites,
  ];
  const blowoutCites: CalcCitation[] = [
    CITE_BLOWOUT,
    ...(r.anchorCount > 1 ? [CITE_BLOWOUT_GROUP] : []),
    CITE_PHI_CONC,
    ...fcCites,
    ...seismicCites,
  ];
  const steelNCites: CalcCitation[] = [
    CITE_STEEL_N,
    CITE_PHI_STEEL,
    ...(r.aSeNSource === "asme_unc_default" ? [CITE_UNC_THREAD] : []),
    ...steelGradeCite,
  ];
  const steelVCites: CalcCitation[] = [
    CITE_STEEL_V,
    CITE_PHI_STEEL,
    ...(r.groutPad ? [CITE_GROUT] : []),
    ...(r.aSeNSource === "asme_unc_default" ? [CITE_UNC_THREAD] : []),
    ...steelGradeCite,
  ];
  const breakoutVCites: CalcCitation[] = [
    CITE_BREAKOUT_V,
    CITE_VB,
    CITE_PSI_EC_V,
    CITE_PSI_ED_V,
    CITE_PSI_C_V,
    CITE_PSI_H_V,
    CITE_PHI_BREAKOUT,
    ...(r.narrowShearReduced ? [CITE_NARROW_CA1] : []),
    ...fcCites,
    ...seismicCites,
  ];
  const pryoutCites: CalcCitation[] = [CITE_PRYOUT, CITE_PHI_CONC, ...breakoutNCites];
  const allTensionCites: CalcCitation[] = [CITE_STEEL_N, CITE_BREAKOUT_N, CITE_PULLOUT, CITE_BLOWOUT, CITE_PHI_STEEL, CITE_PHI_BREAKOUT, CITE_PHI_CONC, ...seismicCites];
  const allShearCites: CalcCitation[] = [CITE_STEEL_V, CITE_BREAKOUT_V, CITE_PRYOUT, CITE_PHI_STEEL, CITE_PHI_BREAKOUT, CITE_PHI_CONC, ...seismicCites];

  const values: CalcValueRow[] = [
    { key: "anchor_count", label: "Total anchors in group n = nx × ny", value: r.anchorCount, unit: null, cite: [CITE_BREAKOUT_N] },
    { key: "f_uta_eff_ksi", label: "Effective anchor tensile strength f_uta", value: roundTo(r.fUtaEffKsi, 3), unit: "ksi", cite: [CITE_STEEL_N, ...steelGradeCite] },
    { key: "a_se_n_in2", label: "Effective tension stress area A_se,N", value: roundTo(r.aSeNIn2, 4), unit: "in2", cite: r.aSeNSource === "asme_unc_default" ? [CITE_UNC_THREAD, CITE_STEEL_N] : [CITE_STEEL_N] },
    { key: "a_brg_in2", label: "Anchor head bearing area A_brg", value: roundTo(r.aBrgIn2, 4), unit: "in2", cite: r.aBrgSource === "asme_heavy_hex_default" ? [CITE_HEAVY_HEX, CITE_PULLOUT] : [CITE_PULLOUT] },
    { key: "h_ef_eff_in", label: "Effective embedment depth h'_ef", value: roundTo(r.hEfEffIn, 4), unit: "in", cite: r.narrowHefReduced ? [CITE_NARROW_HEF, CITE_BREAKOUT_N] : [CITE_BREAKOUT_N] },
    { key: "sqrt_fc_eff_psi", label: "Effective sqrt(f'c) (capped at 100 psi)", value: roundTo(r.sqrtFcEffPsi, 4), unit: "psi", cite: [CITE_FC_CAP] },
    { key: "seismic_factor", label: "Seismic concrete reduction factor", value: roundTo(r.seismicConcreteFactor, 4), unit: "ratio", cite: [CITE_SEISMIC] },
    // Tension
    { key: "peak_tension_kip", label: "Elastic peak anchor tension", value: roundTo(r.peakTensionKip, 3), unit: "kip", cite: steelNCites },
    { key: "status", label: "Anchor group review", value: r.status, unit: null, cite: allTensionCites },
    { key: "phi_n_sa_kip", label: "Design steel tension strength phi N_sa", value: roundTo(r.phiNSaKip, 3), unit: "kip", cite: steelNCites },
    { key: "a_nco_in2", label: "Single-anchor tension breakout area A_Nco", value: roundTo(r.aNcoIn2, 2), unit: "in2", cite: [CITE_BREAKOUT_N, ...hefCites] },
    { key: "a_nc_in2", label: "Group tension breakout projected area A_Nc", value: roundTo(r.aNcIn2, 2), unit: "in2", cite: [CITE_BREAKOUT_N, ...hefCites] },
    { key: "n_b_kip", label: "Basic single-anchor tension breakout N_b", value: roundTo(r.nBKip, 3), unit: "kip", cite: [r.deepEmbedmentEqUsed ? CITE_NB_DEEP : CITE_NB, ...fcCites] },
    { key: "psi_ec_n", label: "Tension eccentricity factor psi_ec,N", value: roundTo(r.psiEcN, 4), unit: "ratio", cite: [CITE_PSI_EC_N] },
    { key: "psi_ed_n", label: "Tension edge effect factor psi_ed,N", value: roundTo(r.psiEdN, 4), unit: "ratio", cite: [CITE_PSI_ED_N] },
    { key: "psi_c_n", label: "Tension cracking factor psi_c,N", value: roundTo(r.psiCN, 4), unit: "ratio", cite: [CITE_PSI_C_N] },
    { key: "phi_n_cbg_kip", label: "Design concrete tension breakout phi N_cbg", value: roundTo(r.phiNCbgKip, 3), unit: "kip", cite: breakoutNCites },
    { key: "phi_n_pn_kip", label: "Design concrete pullout strength phi N_pn", value: roundTo(r.phiNPnKip, 3), unit: "kip", cite: pulloutCites },
    { key: "side_face_blowout_status", label: "Side-face blowout applicability", value: r.sideFaceBlowoutStatus, unit: null, cite: blowoutCites },
    { key: "phi_n_sbg_kip", label: "Design side-face blowout phi N_sbg", value: r.phiNSbgKip !== null ? roundTo(r.phiNSbgKip, 3) : null, unit: r.phiNSbgKip !== null ? "kip" : null, cite: blowoutCites },
    { key: "phi_n_n_kip", label: "Governing design tension strength phi N_n", value: roundTo(r.phiNNKip, 3), unit: "kip", cite: allTensionCites },
    { key: "governing_tension_mode", label: "Governing tension limit state", value: r.governingTensionMode, unit: null, cite: allTensionCites },
    { key: "tension_utilization", label: "Tension utilization N_ua / (phi N_n)", value: roundTo(r.tensionUtilization, 4), unit: "ratio", cite: allTensionCites },
    // Shear
    { key: "phi_v_sa_kip", label: "Design steel shear strength phi V_sa", value: roundTo(r.phiVSaKip, 3), unit: "kip", cite: steelVCites },
    { key: "a_vco_in2", label: "Single-anchor shear breakout area A_Vco", value: roundTo(r.aVcoIn2, 2), unit: "in2", cite: [CITE_BREAKOUT_V] },
    { key: "a_vc_in2", label: "Group shear breakout projected area A_Vc", value: roundTo(r.aVcIn2, 2), unit: "in2", cite: [CITE_BREAKOUT_V] },
    { key: "v_b_kip", label: "Basic single-anchor shear breakout V_b", value: roundTo(r.vBKip, 3), unit: "kip", cite: [CITE_VB, ...fcCites] },
    { key: "psi_ec_v", label: "Shear eccentricity factor psi_ec,V", value: roundTo(r.psiEcV, 4), unit: "ratio", cite: [CITE_PSI_EC_V] },
    { key: "psi_ed_v", label: "Shear edge effect factor psi_ed,V", value: roundTo(r.psiEdV, 4), unit: "ratio", cite: [CITE_PSI_ED_V] },
    { key: "psi_c_v", label: "Shear cracking factor psi_c,V", value: roundTo(r.psiCV, 4), unit: "ratio", cite: [CITE_PSI_C_V] },
    { key: "psi_h_v", label: "Shear member thickness factor psi_h,V", value: roundTo(r.psiHV, 4), unit: "ratio", cite: [CITE_PSI_H_V] },
    { key: "phi_v_cbg_kip", label: "Design concrete shear breakout phi V_cbg", value: roundTo(r.phiVCbgKip, 3), unit: "kip", cite: breakoutVCites },
    { key: "k_cp", label: "Concrete pryout factor k_cp", value: r.kCp, unit: "ratio", cite: [CITE_PRYOUT] },
    { key: "phi_v_cpg_kip", label: "Design concrete pryout strength phi V_cpg", value: roundTo(r.phiVCpgKip, 3), unit: "kip", cite: pryoutCites },
    { key: "phi_v_n_kip", label: "Governing design shear strength phi V_n", value: roundTo(r.phiVNKip, 3), unit: "kip", cite: allShearCites },
    { key: "governing_shear_mode", label: "Governing shear limit state", value: r.governingShearMode, unit: null, cite: allShearCites },
    { key: "shear_utilization", label: "Shear utilization V_ua / (phi V_n)", value: roundTo(r.shearUtilization, 4), unit: "ratio", cite: allShearCites },
    // Interaction
    { key: "interaction_applies", label: "Combined interaction active (both > 0.20)", value: r.interactionApplies, unit: null, cite: [CITE_INTERACTION] },
    { key: "trilinear_sum", label: "Trilinear interaction sum N_ua/(phi N_n) + V_ua/(phi V_n)", value: roundTo(r.trilinearSum, 4), unit: "ratio", cite: [CITE_INTERACTION] },
    { key: "trilinear_utilization", label: "Governing interaction utilization", value: roundTo(r.trilinearUtilization, 4), unit: "ratio", cite: [CITE_INTERACTION] },
    { key: "power_5_3_value", label: "Exact 5/3 power-law interaction (r_N^(5/3) + r_V^(5/3))", value: roundTo(r.power53Value, 4), unit: "ratio", cite: [CITE_INTERACTION] },
    { key: "overall_utilization", label: "Overall governing utilization", value: roundTo(r.overallUtilization, 4), unit: "ratio", cite: [CITE_INTERACTION, ...allTensionCites, ...allShearCites] },
    { key: "passes", label: "Anchor group passes ACI 318-19 Chapter 17 checks", value: r.passes, unit: null, cite: [CITE_INTERACTION, ...allTensionCites, ...allShearCites] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Geometry, concrete & steel basis",
      detail: `${r.nx}×${r.ny} (${r.anchorCount}) d_a = ${r.daIn} in headed anchor(s), A_se,N = ${roundTo(r.aSeNIn2, 4)} in², A_brg = ${roundTo(r.aBrgIn2, 4)} in², f_uta,eff = ${roundTo(r.fUtaEffKsi, 2)} ksi (${r.ductile ? "ductile" : "brittle"}), f'c = ${r.fcPsi} psi (sqrt(f'c,eff) = ${roundTo(r.sqrtFcEffPsi, 2)} psi, lambda_a = ${r.lambdaA}, ${r.cracked ? "cracked" : "uncracked"}, Condition ${r.condition}${r.seismic ? ", seismic 0.75× concrete" : ""}), h_ef = ${r.hEfIn} in${r.narrowHefReduced ? ` => h'_ef = ${roundTo(r.hEfEffIn, 3)} in (§17.6.2.1.2)` : ""}, h_a = ${r.hAIn} in`,
      cite: [CITE_FC_CAP, CITE_PHI_STEEL, CITE_PHI_BREAKOUT, ...hefCites, ...seismicCites, ...steelGradeCite],
    },
    {
      label: "Tension — Steel strength (§17.6.1)",
      detail: `N_sa = ${r.anchorCount} × ${roundTo(r.aSeNIn2, 4)} × ${roundTo(r.fUtaEffKsi, 2)} / ${roundTo(r.peakFactor, 3)} (peak/average) = ${roundTo(r.nSaGroupKip, 3)} kip; phi = ${r.phiSteelTension} => phi N_sa = ${roundTo(r.phiNSaKip, 3)} kip`,
      cite: steelNCites,
    },
    {
      label: "Tension — Concrete breakout (§17.6.2)",
      detail: `A_Nco = ${roundTo(r.aNcoIn2, 2)} in², A_Nc = ${roundTo(r.aNcIn2, 2)} in², N_b = ${roundTo(r.nBKip, 3)} kip (${r.deepEmbedmentEqUsed ? "Eq. 17.6.2.2.3 deep embedment" : "Eq. 17.6.2.2.1"}), psi_ec,N = ${roundTo(r.psiEcN, 4)}, psi_ed,N = ${roundTo(r.psiEdN, 4)}, psi_c,N = ${roundTo(r.psiCN, 2)}, psi_cp,N = 1.0 => N_cbg = ${roundTo(r.nCbgKip, 3)} kip; phi = ${r.phiBreakoutTension}${r.seismic ? " × 0.75" : ""} => phi N_cbg = ${roundTo(r.phiNCbgKip, 3)} kip`,
      cite: breakoutNCites,
    },
    {
      label: "Tension — Concrete pullout (§17.6.3)",
      detail: `N_p = 8 × ${roundTo(r.aBrgIn2, 4)} × ${r.fcEffPsi} / 1000 = ${roundTo(r.nPSingleKip, 3)} kip/bolt; psi_c,P = ${r.psiCP}; equivalent group N_pn at peak/average = ${roundTo(r.peakFactor, 3)} is ${roundTo(r.nPnGroupKip, 3)} kip; phi = ${r.phiPullout}${r.seismic ? " × 0.75" : ""} => phi N_pn = ${roundTo(r.phiNPnKip, 3)} kip`,
      cite: pulloutCites,
    },
    {
      label: "Tension — Side-face blowout (§17.6.4)",
      detail:
        r.sideFaceBlowoutStatus === "applicable" && r.nSbgKip !== null && r.phiNSbgKip !== null
          ? `h_ef = ${r.hEfIn} in > 2.5 c_a => N_sbg = ${roundTo(r.nSbgKip, 3)} kip; phi = ${r.phiSideFace}${r.seismic ? " × 0.75" : ""} => phi N_sbg = ${roundTo(r.phiNSbgKip, 3)} kip`
          : `Not applicable (h_ef = ${r.hEfIn} in <= 2.5 × min edge distance)`,
      cite: blowoutCites,
    },
    {
      label: "Shear — Steel strength (§17.7.1)",
      detail: `V_sa = ${r.nShear} × 0.6 × ${roundTo(r.aSeVIn2, 4)} × ${roundTo(r.fUtaEffKsi, 2)}${r.groutPad ? " × 0.80 (grout pad)" : ""} = ${roundTo(r.vSaGroupKip, 3)} kip; phi = ${r.phiSteelShear} => phi V_sa = ${roundTo(r.phiVSaKip, 3)} kip`,
      cite: steelVCites,
    },
    {
      label: "Shear — Concrete breakout (§17.7.2)",
      detail: `c_a1,eff = ${roundTo(r.cA1ShearEffIn, 3)} in, l_e = ${roundTo(r.lEIn, 3)} in, A_Vco = ${roundTo(r.aVcoIn2, 2)} in², A_Vc = ${roundTo(r.aVcIn2, 2)} in², V_b = ${roundTo(r.vBKip, 3)} kip, psi_ec,V = ${roundTo(r.psiEcV, 4)}, psi_ed,V = ${roundTo(r.psiEdV, 4)}, psi_c,V = ${roundTo(r.psiCV, 2)}, psi_h,V = ${roundTo(r.psiHV, 4)} => V_cbg = ${roundTo(r.vCbgKip, 3)} kip; phi = ${r.phiBreakoutShear}${r.seismic ? " × 0.75" : ""} => phi V_cbg = ${roundTo(r.phiVCbgKip, 3)} kip`,
      cite: breakoutVCites,
    },
    {
      label: "Shear — Concrete pryout (§17.7.3)",
      detail: `k_cp = ${r.kCp} (h'_ef = ${roundTo(r.hEfEffIn, 3)} in), V_cpg = ${r.kCp} × ${roundTo(r.nCpgKip, 3)} = ${roundTo(r.vCpgKip, 3)} kip; phi = ${r.phiPryout}${r.seismic ? " × 0.75" : ""} => phi V_cpg = ${roundTo(r.phiVCpgKip, 3)} kip`,
      cite: pryoutCites,
    },
    {
      label: "Tension-shear interaction (§17.8)",
      detail: r.interactionApplies
        ? `r_N = ${roundTo(r.tensionUtilization, 4)} (${r.governingTensionMode}), r_V = ${roundTo(r.shearUtilization, 4)} (${r.governingShearMode}); both > 0.20 => trilinear r_N + r_V = ${roundTo(r.trilinearSum, 4)} <= 1.20 (util = ${roundTo(r.trilinearUtilization, 4)}); 5/3 power law = ${roundTo(r.power53Value, 4)} <= 1.0 => ${r.passes ? "PASS" : "FAIL"}`
        : `r_N = ${roundTo(r.tensionUtilization, 4)} (${r.governingTensionMode}), r_V = ${roundTo(r.shearUtilization, 4)} (${r.governingShearMode}); at least one <= 0.20 => independent check permitted (util = ${roundTo(r.overallUtilization, 4)}); 5/3 power law = ${roundTo(r.power53Value, 4)} => ${r.passes ? "PASS" : "FAIL"}`,
      cite: [CITE_INTERACTION],
    },
  ];

  const issues: CalcIssueRow[] = [];

  if (r.partialContact) {
    issues.push({
      severity: "warning",
      message: "Elastic tension would unload an anchor. Verify plate contact and the actual anchor forces before accepting these estimates.",
      cite: [CITE_STEEL_N, CITE_PULLOUT],
    });
  }
  if (!r.passes) {
    if (r.tensionUtilization > 1.0 + 1e-12) {
      issues.push({
        severity: "error",
        message: `Factored tension N_ua = ${roundTo(r.nUaKip, 3)} kip exceeds governing design tension capacity phi N_n = ${roundTo(r.phiNNKip, 3)} kip (${r.governingTensionMode}, utilization = ${roundTo(r.tensionUtilization, 4)}).`,
        cite: allTensionCites,
      });
    }
    if (r.shearUtilization > 1.0 + 1e-12) {
      issues.push({
        severity: "error",
        message: `Factored shear V_ua = ${roundTo(r.vUaKip, 3)} kip exceeds governing design shear capacity phi V_n = ${roundTo(r.phiVNKip, 3)} kip (${r.governingShearMode}, utilization = ${roundTo(r.shearUtilization, 4)}).`,
        cite: allShearCites,
      });
    }
    if (r.interactionApplies && r.trilinearSum > 1.2 + 1e-12) {
      issues.push({
        severity: "error",
        message: `Combined tension-shear interaction exceeds ACI 318-19 §17.8 trilinear limit: N_ua/(phi N_n) + V_ua/(phi V_n) = ${roundTo(r.trilinearSum, 4)} > 1.20 (utilization = ${roundTo(r.trilinearUtilization, 4)}; 5/3 power-law = ${roundTo(r.power53Value, 4)}).`,
        cite: [CITE_INTERACTION],
      });
    }
  }

  if (r.fcCapped) {
    issues.push({
      severity: "warning",
      message: `Concrete compressive strength f'c = ${r.fcPsi} psi exceeds 10,000 psi: per ACI 318-19 §17.3.1, sqrt(f'c) is capped at 100 psi (f'c,eff = 10,000 psi) for breakout, pullout and side-face blowout.`,
      cite: [CITE_FC_CAP],
    });
  }
  if (r.fUtaCapped) {
    issues.push({
      severity: "info",
      message: `Specified anchor steel f_uta = ${r.fUtaInputKsi} ksi capped to ${roundTo(r.fUtaEffKsi, 2)} ksi = min(f_uta, 1.9 f_ya, 125 ksi) per ACI 318-19 §17.6.1.2.`,
      cite: [CITE_STEEL_N],
    });
  }
  if (r.narrowHefReduced) {
    issues.push({
      severity: "info",
      message: `Three or more edges are closer than 1.5 h_ef (${roundTo(1.5 * r.hEfIn, 2)} in): reduced effective embedment h'_ef = ${roundTo(r.hEfEffIn, 3)} in applied to tension breakout and concrete pryout per ACI 318-19 §17.6.2.1.2.`,
      cite: [CITE_NARROW_HEF],
    });
  }
  if (r.narrowShearReduced) {
    issues.push({
      severity: "info",
      message: `Both perpendicular edges and member thickness h_a are less than 1.5 c_a1: reduced shear edge distance c'_a1 = ${roundTo(r.cA1ShearEffIn, 3)} in applied per ACI 318-19 §17.7.2.1.2.`,
      cite: [CITE_NARROW_CA1],
    });
  }
  if (r.seismic) {
    issues.push({
      severity: "warning",
      message:
        "Seismic flag active (ACI 318-19 §17.10.5.4): 0.75 nonductile concrete capacity reduction factor applied to concrete tension and shear limit states. For SDC C-F, also verify ductile steel stretch length / attachment yielding / Omega_0 overstrength load combinations per §17.10.5.3 and §17.10.6.3.",
      cite: [CITE_SEISMIC],
    });
  }
  if ((i.sx_in !== undefined && i.sx_in < 4 * r.daIn) || (i.sy_in !== undefined && i.sy_in < 4 * r.daIn)) {
    issues.push({
      severity: "warning",
      message: `Anchor center-to-center spacing is below the 4 d_a (${roundTo(4 * r.daIn, 2)} in) minimum for untorqued cast-in anchors per ACI 318-19 §17.9.2 (6 d_a if torqued).`,
      cite: [aci(EQ.detailing, "minimum cast-in spacing 4 d_a untorqued / 6 d_a torqued")],
    });
  }
  if (i.e_nx_in > 0 || i.e_ny_in > 0) {
    issues.push({
      severity: "info",
      message:
        "Tension eccentricity applied to concrete breakout via psi_ec,N (§17.6.2.3). Verify individual most-heavily-loaded anchor tension demand against single-anchor phi N_sa and phi N_pn per Table 17.5.2.",
      cite: [CITE_PSI_EC_N],
    });
  }
  if (r.nx > 1) {
    issues.push({
      severity: "info",
      message:
        "Multiple anchor rows in shear direction (nx > 1): concrete shear breakout is conservatively evaluated on the front-row breakout prism at c_a1 carrying full V_ua.",
      cite: [CITE_BREAKOUT_V],
    });
  }
  issues.push({ severity: "info", message: ACI_ANCHOR_BOLT_SCOPE_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const ACI_ANCHOR_BOLT_EXAMPLE: AciAnchorBoltInput = {
  steel_grade: "F1554-36",
  d_a_in: 0.75,
  nx: 2,
  ny: 2,
  sx_in: 8,
  sy_in: 8,
  h_ef_in: 10,
  h_a_in: 18,
  c_a1_in: 15,
  c_a2_in: 15,
  fc_psi: 4000,
  lambda_a: 1.0,
  cracked: true,
  condition: "B",
  grout_pad: false,
  seismic: false,
  n_ua_kip: 25,
  v_ua_kip: 10,
};

export const ACI_ANCHOR_BOLT_CALC = defineCalc({
  id: ACI_ANCHOR_BOLT_CALC_ID,
  version: ACI_ANCHOR_BOLT_CALC_VERSION,
  domain: "struct",
  title: "Concrete anchor bolt tension, shear and interaction (ACI 318-19 Chapter 17)",
  summary:
    "ACI 318-19 Chapter 17 design check for cast-in-place headed anchor bolts and rectangular nx×ny anchor groups: tension steel (§17.6.1), concrete tension breakout (§17.6.2 with §17.6.2.1.2 narrow-section h'_ef and §17.6.2.2.3 deep-embedment N_b), pullout (§17.6.3), side-face blowout (§17.6.4), shear steel (§17.7.1 with grout pad 0.80 option), concrete shear breakout (§17.7.2), pryout (§17.7.3), seismic 0.75 concrete factor (§17.10.5.4), and combined tension-shear interaction (§17.8 trilinear + 5/3 power-law).",
  codeFamily: null,
  needsModel: false,
  input: aciAnchorBoltInputSchema,
  example: ACI_ANCHOR_BOLT_EXAMPLE,
  references: ACI_ANCHOR_BOLT_REFERENCES,
  run: (input) => runAciAnchorBolt(input),
});
