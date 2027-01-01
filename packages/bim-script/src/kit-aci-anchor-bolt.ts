// SPDX-License-Identifier: Apache-2.0
import {
  ACI_ANCHOR_BOLT_CALC_ID,
  aciAnchorBoltInputSchema,
  aciAnchorBoltSheetOptions,
  type AciAnchorBoltResult,
  type AnchorSteelGrade,
  type EdgeReinforcementType,
  type ShearLimitState,
  type SideFaceBlowoutStatus,
  type SupplementaryReinforcementCondition,
  type TensionLimitState,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  AciAnchorBoltResult,
  AnchorSteelGrade,
  EdgeReinforcementType,
  ShearLimitState,
  SideFaceBlowoutStatus,
  SupplementaryReinforcementCondition,
  TensionLimitState,
};

export interface AciAnchorBoltCheckSpec {
  /** Optional ASTM anchor steel preset supplying default f_ya_ksi, f_uta_ksi and ductile flag. */
  readonly steel_grade?: AnchorSteelGrade;
  /** Nominal anchor bolt/rod diameter d_a, in. */
  readonly d_a_in: number;
  /** Optional effective tension stress area A_se,N, in² (defaults to ASME B1.1 UNC). */
  readonly a_se_n_in2?: number;
  /** Optional effective shear area A_se,V, in² (defaults to a_se_n_in2). */
  readonly a_se_v_in2?: number;
  /** Optional anchor head bearing area A_brg, in² (defaults to ASME B18.2.2 heavy hex). */
  readonly a_brg_in2?: number;
  /** Specified tensile strength f_uta, ksi (required if steel_grade omitted; capped per §17.6.1.2). */
  readonly f_uta_ksi?: number;
  /** Specified yield strength f_ya, ksi (required if steel_grade omitted). */
  readonly f_ya_ksi?: number;
  /** Whether anchor steel is a ductile steel element per ACI 318-19 §2.3 (default true). */
  readonly ductile?: boolean;
  /** Concrete compressive strength f'c, psi (sqrt(f'c) capped at 100 psi per §17.3.1 when > 10,000 psi). */
  readonly fc_psi: number;
  /** Lightweight concrete modification factor lambda_a (default 1.0). */
  readonly lambda_a?: number;
  /** Cracked concrete flag (default true, conservative). */
  readonly cracked?: boolean;
  /** Supplementary reinforcement condition per Table 17.5.3(b): "A" (phi=0.75) or "B" (phi=0.70, default). */
  readonly condition?: SupplementaryReinforcementCondition;
  /** Cracked-concrete edge reinforcement for psi_c,V (§17.7.2.5): "none" (1.0), "bar4_plus" (1.2), or "bar4_stirrups_4in" (1.4). */
  readonly edge_reinforcement?: EdgeReinforcementType;
  /** Number of anchors in x direction (parallel to shear), default 1. */
  readonly nx?: number;
  /** Number of anchors in y direction (perpendicular to shear), default 1. */
  readonly ny?: number;
  /** Center-to-center spacing along x, in (required when nx > 1). */
  readonly sx_in?: number;
  /** Center-to-center spacing along y, in (required when ny > 1). */
  readonly sy_in?: number;
  /** Number of anchors resisting shear steel strength (default nx * ny). */
  readonly n_shear?: number;
  /** Effective embedment depth h_ef, in (must be < h_a_in and <= 25 in). */
  readonly h_ef_in: number;
  /** Concrete member thickness h_a, in. */
  readonly h_a_in: number;
  /** Edge distance from front row in direction of shear (+x), c_a1, in. */
  readonly c_a1_in: number;
  /** Edge distance perpendicular to shear (+y), c_a2, in. */
  readonly c_a2_in: number;
  /** Optional opposite edge distance in -x direction, in. */
  readonly c_a1_neg_in?: number;
  /** Optional opposite edge distance in -y direction, in. */
  readonly c_a2_neg_in?: number;
  /** Optional eccentricity of tension resultant along x from centroid, in (default 0). */
  readonly e_nx_in?: number;
  /** Optional eccentricity of tension resultant along y from centroid, in (default 0). */
  readonly e_ny_in?: number;
  /** Optional eccentricity of shear resultant perpendicular to shear, in (default 0). */
  readonly e_vy_in?: number;
  /** Whether a built-up grout pad is present (0.80 reduction on V_sa per §17.7.1.2.1; default false). */
  readonly grout_pad?: boolean;
  /** Seismic Design Category C-F flag (applies §17.10.5.4 0.75 concrete factor; default false). */
  readonly seismic?: boolean;
  /** Factored tension demand on anchor group N_ua, kip (default 0). */
  readonly n_ua_kip?: number;
  /** Factored shear demand on anchor group V_ua, kip (default 0). */
  readonly v_ua_kip?: number;
}

export interface AciAnchorBoltCheckResult {
  readonly calc: "struct.anchor_bolt_aci318";
  readonly passes: boolean;
  readonly status: AciAnchorBoltResult["status"];
  readonly overallUtilization: number;
  readonly governingTensionMode: TensionLimitState;
  readonly governingShearMode: ShearLimitState;
  readonly detail: AciAnchorBoltResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface AciAnchorBoltBlockSpec extends AciAnchorBoltCheckSpec {
  /** Optional mark appended to the sheet block heading (e.g. "BP-1 Grid A-1"). */
  readonly mark?: string;
  /** Optional explicit sheet block title; defaults to an ACI 318-19 Chapter 17 heading. */
  readonly title?: string;
}

export interface AciAnchorBoltBlockOptions {
  readonly template: "struct.anchor_bolt_aci318";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const ACI_ANCHOR_CHECK_KEYS = knownOptionKeys<AciAnchorBoltCheckSpec>({
  steel_grade: true,
  d_a_in: true,
  a_se_n_in2: true,
  a_se_v_in2: true,
  a_brg_in2: true,
  f_uta_ksi: true,
  f_ya_ksi: true,
  ductile: true,
  fc_psi: true,
  lambda_a: true,
  cracked: true,
  condition: true,
  edge_reinforcement: true,
  nx: true,
  ny: true,
  sx_in: true,
  sy_in: true,
  n_shear: true,
  h_ef_in: true,
  h_a_in: true,
  c_a1_in: true,
  c_a2_in: true,
  c_a1_neg_in: true,
  c_a2_neg_in: true,
  e_nx_in: true,
  e_ny_in: true,
  e_vy_in: true,
  grout_pad: true,
  seismic: true,
  n_ua_kip: true,
  v_ua_kip: true,
});

const ACI_ANCHOR_BLOCK_KEYS = knownOptionKeys<AciAnchorBoltBlockSpec>({
  steel_grade: true,
  d_a_in: true,
  a_se_n_in2: true,
  a_se_v_in2: true,
  a_brg_in2: true,
  f_uta_ksi: true,
  f_ya_ksi: true,
  ductile: true,
  fc_psi: true,
  lambda_a: true,
  cracked: true,
  condition: true,
  edge_reinforcement: true,
  nx: true,
  ny: true,
  sx_in: true,
  sy_in: true,
  n_shear: true,
  h_ef_in: true,
  h_a_in: true,
  c_a1_in: true,
  c_a2_in: true,
  c_a1_neg_in: true,
  c_a2_neg_in: true,
  e_nx_in: true,
  e_ny_in: true,
  e_vy_in: true,
  grout_pad: true,
  seismic: true,
  n_ua_kip: true,
  v_ua_kip: true,
  mark: true,
  title: true,
});

/**
 * Run ACI 318-19 Chapter 17 cast-in-place headed anchor bolt tension, shear
 * and combined interaction checks (`struct.anchor_bolt_aci318`) via `ctx.calc`.
 * Evaluates steel tension/shear, concrete breakout, pullout, side-face blowout,
 * pryout, seismic 0.75 reduction, and §17.8 trilinear + 5/3 power-law
 * interaction. Read only.
 */
function aciAnchorBoltCheck(ctx: ScriptContext, spec: AciAnchorBoltCheckSpec): AciAnchorBoltCheckResult {
  assertKnownOptions(spec, ACI_ANCHOR_CHECK_KEYS, "structural.aciAnchorBoltCheck");
  const calculation = ctx.calc({ calc: ACI_ANCHOR_BOLT_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`${ACI_ANCHOR_BOLT_CALC_ID} did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as AciAnchorBoltResult;
  return {
    calc: ACI_ANCHOR_BOLT_CALC_ID,
    passes: detail.passes,
    status: detail.status,
    overallUtilization: detail.overallUtilization,
    governingTensionMode: detail.governingTensionMode,
    governingShearMode: detail.governingShearMode,
    detail,
    calculation,
  };
}

/**
 * Validate ACI 318-19 Chapter 17 anchor bolt inputs and build flat live
 * calculation sheet block options (`template`, `title`, `options`) ready to
 * pass directly to `documents.placeCalcBlock`.
 */
function aciAnchorBoltBlock(spec: AciAnchorBoltBlockSpec): AciAnchorBoltBlockOptions {
  assertKnownOptions(spec, ACI_ANCHOR_BLOCK_KEYS, "structural.aciAnchorBoltBlock");
  const { mark, title, ...rawInputs } = spec;
  const parsed = aciAnchorBoltInputSchema.safeParse(rawInputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(`structural.aciAnchorBoltBlock: ${first ? `${first.path.join(".") || "spec"}: ${first.message}` : "invalid inputs"}`);
  }
  const cleanMark = typeof mark === "string" && mark.trim() ? mark.trim() : undefined;
  const resolvedTitle =
    typeof title === "string" && title.trim()
      ? title.trim()
      : cleanMark
        ? `CONCRETE ANCHOR BOLT DESIGN (ACI 318-19 CH. 17) — ${cleanMark.toUpperCase()}`
        : "CONCRETE ANCHOR BOLT DESIGN (ACI 318-19 CH. 17)";
  return {
    template: ACI_ANCHOR_BOLT_CALC_ID,
    title: resolvedTitle,
    options: aciAnchorBoltSheetOptions(rawInputs, cleanMark),
  };
}

export const aciAnchorBoltKit = Object.freeze({ aciAnchorBoltCheck, aciAnchorBoltBlock });
