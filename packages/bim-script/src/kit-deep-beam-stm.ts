// SPDX-License-Identifier: Apache-2.0
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export const DEEP_BEAM_STM_CALC_ID = "struct.deep_beam_stm" as const;

export type DeepBeamStmBarSize = "#3" | "#4" | "#5" | "#6" | "#7" | "#8" | "#9" | "#10" | "#11" | "#14" | "#18";
export type DeepBeamStmLoadConfiguration = "single_point" | "twin_symmetric";
export type DeepBeamStmStatus = "PASS" | "FAIL";
export type DeepBeamStmCheckName =
  | "shear_cap"
  | "strut_angle"
  | "ccc_node"
  | "cct_node"
  | "diagonal_strut"
  | "tie_anchorage"
  | "tension_tie"
  | "crack_control_grid";
export type DeepBeamStmAnchorageMode =
  | "straight_ok"
  | "hooks_required_ok"
  | "headed_bars_or_overhang_required";
export type DeepBeamStmControllingEnd = "top_ccc" | "bottom_cct" | "equal";
export type DeepBeamStmGoverningEnd = "left" | "right" | "symmetric";

export interface DeepBeamStmSpec {
  readonly mark?: string;
  readonly width_in: number;
  readonly depth_in: number;
  readonly clear_span_in?: number;
  readonly center_span_in?: number;
  readonly load_configuration?: DeepBeamStmLoadConfiguration;
  readonly shear_span_in?: number;
  readonly left_shear_span_in?: number;
  readonly right_shear_span_in?: number;
  readonly load_bearing_length_in: number;
  readonly support_bearing_length_in: number;
  readonly tie_centroid_from_bottom_in: number;
  readonly top_node_height_in?: number;
  readonly fc_psi: number;
  readonly fy_psi?: number;
  readonly lambda_concrete?: number;
  readonly beta_c?: number;
  readonly factored_point_load_kips: number;
  readonly include_self_weight?: boolean;
  readonly concrete_unit_weight_pcf?: number;
  readonly vertical_bar_size?: DeepBeamStmBarSize;
  readonly vertical_legs?: number;
  readonly vertical_spacing_in?: number;
  readonly vertical_steel_area_in2?: number;
  readonly horizontal_bar_size?: DeepBeamStmBarSize;
  readonly horizontal_legs?: number;
  readonly horizontal_spacing_in?: number;
  readonly horizontal_steel_area_in2?: number;
  readonly provided_tie_area_in2?: number;
  readonly tie_bar_count?: number;
  readonly tie_bar_size?: DeepBeamStmBarSize;
  readonly support_overhang_in?: number;
  readonly end_cover_in?: number;
  readonly hook_spacing_in?: number;
  readonly hook_side_cover_in?: number;
}

export interface DeepBeamStmBlockSpec extends DeepBeamStmSpec {
  readonly title?: string;
}

export interface DeepBeamStmNodeFaceSummary {
  readonly bearingCapacityKips: number;
  readonly bearingDc: number;
  readonly backCapacityKips: number;
  readonly backDc: number;
  readonly strutWidthIn: number;
  readonly strutCapacityKips: number;
  readonly strutDc: number;
  readonly governingDc: number;
  readonly ok: boolean;
}

export interface DeepBeamStmResult {
  readonly status: DeepBeamStmStatus;
  readonly overallPass: boolean;
  readonly sides: Readonly<Record<"left" | "right", {
    readonly strutAngleDeg: number;
    readonly effectiveLoadBearingLengthIn: number;
    readonly cccNode: DeepBeamStmNodeFaceSummary;
    readonly cctNode: DeepBeamStmNodeFaceSummary;
    readonly diagonalStrutForceKips: number;
    readonly diagonalStrutCapacityKips: number;
    readonly diagonalStrutDc: number;
    readonly anchorageAvailableIn: number;
  }>>;
  readonly governingCheck: DeepBeamStmCheckName;
  readonly governingDc: number;
  readonly failedChecks: readonly DeepBeamStmCheckName[];
  readonly mark: string | null;
  readonly loadConfiguration: DeepBeamStmLoadConfiguration;
  readonly governingEnd: DeepBeamStmGoverningEnd;
  readonly widthIn: number;
  readonly depthIn: number;
  readonly clearSpanIn: number;
  readonly centerSpanIn: number;
  readonly leftShearSpanIn: number;
  readonly rightShearSpanIn: number;
  readonly governingShearSpanIn: number;
  readonly clearShearSpanIn: number;
  readonly clearSpanToDepthRatio: number;
  readonly shearSpanToDepthRatio: number;
  readonly isDeepBeam: boolean;
  readonly loadBearingLengthIn: number;
  readonly effectiveLoadBearingLengthIn: number;
  readonly supportBearingLengthIn: number;
  readonly tieCentroidFromBottomIn: number;
  readonly tieWidthIn: number;
  readonly effectiveDepthIn: number;
  readonly topNodeHeightIn: number;
  readonly topNodeHeightSource: "explicit" | "equilibrium";
  readonly equilibriumAchievable: boolean;
  readonly leverArmIn: number;
  readonly strutAngleDeg: number;
  readonly strutAngleDc: number;
  readonly strutAngleOk: boolean;
  readonly fcPsi: number;
  readonly fyPsi: number;
  readonly lambdaConcrete: number;
  readonly betaC: number;
  readonly phi: number;
  readonly factoredPointLoadKips: number;
  readonly selfWeightShearKips: number;
  readonly leftReactionKips: number;
  readonly rightReactionKips: number;
  readonly designShearKips: number;
  readonly maxShearCapacityKips: number;
  readonly shearCapDc: number;
  readonly shearCapOk: boolean;
  readonly diagonalStrutForceKips: number;
  readonly tensionTieForceKips: number;
  readonly topStrutForceKips: number;
  readonly verticalSteelAreaIn2: number;
  readonly verticalSpacingIn: number | null;
  readonly verticalSteelRatio: number;
  readonly horizontalSteelAreaIn2: number;
  readonly horizontalSpacingIn: number | null;
  readonly horizontalSteelRatio: number;
  readonly maxGridSpacingIn: number;
  readonly crackControlOk: boolean;
  readonly crackControlDc: number | null;
  readonly betaS: number;
  readonly cccFcePsi: number;
  readonly cctFcePsi: number;
  readonly strutFcePsi: number;
  readonly cccNode: DeepBeamStmNodeFaceSummary;
  readonly cctNode: DeepBeamStmNodeFaceSummary;
  readonly controllingStrutWidthIn: number;
  readonly controllingStrutEnd: DeepBeamStmControllingEnd;
  readonly diagonalStrutCapacityKips: number;
  readonly diagonalStrutDc: number;
  readonly diagonalStrutOk: boolean;
  readonly requiredTieAreaIn2: number;
  readonly providedTieAreaIn2: number;
  readonly tieSteelBasis: "provided" | "auto_suggested";
  readonly tieBarSize: DeepBeamStmBarSize;
  readonly suggestedTieLayout: string;
  readonly tieCapacityKips: number;
  readonly tensionTieDc: number;
  readonly tensionTieOk: boolean;
  readonly supportOverhangIn: number;
  readonly endCoverIn: number;
  readonly anchorageAvailableIn: number;
  readonly straightDevelopmentIn: number;
  readonly hookDevelopmentIn: number;
  readonly hookPsiR: number;
  readonly hookPsiO: number;
  readonly hookPsiC: number;
  readonly hooksRequired: boolean;
  readonly hookAnchorageOk: boolean;
  readonly hookAnchorageDc: number | null;
  readonly anchorageMode: DeepBeamStmAnchorageMode;
  readonly checks: {
    readonly shear_cap: number;
    readonly strut_angle: number;
    readonly ccc_node: number;
    readonly cct_node: number;
    readonly diagonal_strut: number;
    readonly tie_anchorage: number | null;
    readonly tension_tie: number;
    readonly crack_control_grid: number | null;
  };
}

export interface DeepBeamStmCheckResult {
  readonly calc: "struct.deep_beam_stm";
  readonly status: DeepBeamStmStatus;
  readonly overallPass: boolean;
  readonly detail: DeepBeamStmResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface DeepBeamStmBlockResult {
  readonly template: "struct.deep_beam_stm";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const DEEP_BEAM_STM_SPEC_KEYS = knownOptionKeys<DeepBeamStmSpec>({
  mark: true,
  width_in: true,
  depth_in: true,
  clear_span_in: true,
  center_span_in: true,
  load_configuration: true,
  shear_span_in: true,
  left_shear_span_in: true,
  right_shear_span_in: true,
  load_bearing_length_in: true,
  support_bearing_length_in: true,
  tie_centroid_from_bottom_in: true,
  top_node_height_in: true,
  fc_psi: true,
  fy_psi: true,
  lambda_concrete: true,
  beta_c: true,
  factored_point_load_kips: true,
  include_self_weight: true,
  concrete_unit_weight_pcf: true,
  vertical_bar_size: true,
  vertical_legs: true,
  vertical_spacing_in: true,
  vertical_steel_area_in2: true,
  horizontal_bar_size: true,
  horizontal_legs: true,
  horizontal_spacing_in: true,
  horizontal_steel_area_in2: true,
  provided_tie_area_in2: true,
  tie_bar_count: true,
  tie_bar_size: true,
  support_overhang_in: true,
  end_cover_in: true,
  hook_spacing_in: true,
  hook_side_cover_in: true,
});

const DEEP_BEAM_STM_BLOCK_KEYS = knownOptionKeys<DeepBeamStmBlockSpec>({
  mark: true,
  width_in: true,
  depth_in: true,
  clear_span_in: true,
  center_span_in: true,
  load_configuration: true,
  shear_span_in: true,
  left_shear_span_in: true,
  right_shear_span_in: true,
  load_bearing_length_in: true,
  support_bearing_length_in: true,
  tie_centroid_from_bottom_in: true,
  top_node_height_in: true,
  fc_psi: true,
  fy_psi: true,
  lambda_concrete: true,
  beta_c: true,
  factored_point_load_kips: true,
  include_self_weight: true,
  concrete_unit_weight_pcf: true,
  vertical_bar_size: true,
  vertical_legs: true,
  vertical_spacing_in: true,
  vertical_steel_area_in2: true,
  horizontal_bar_size: true,
  horizontal_legs: true,
  horizontal_spacing_in: true,
  horizontal_steel_area_in2: true,
  provided_tie_area_in2: true,
  tie_bar_count: true,
  tie_bar_size: true,
  support_overhang_in: true,
  end_cover_in: true,
  hook_spacing_in: true,
  hook_side_cover_in: true,
  title: true,
});

/**
 * Check a reinforced concrete deep beam or transfer girder using the ACI 318-19
 * Chapter 23 Strut-and-Tie Method and §9.9 Deep Beam provisions (`struct.deep_beam_stm`):
 * deep-beam classification, maximum shear cap (§9.9.2.1), minimum strut angle >= 25 deg
 * (§23.2.7), CCC and CCT nodal zones (Table 23.9.2), bottle-shaped diagonal struts with
 * §23.5 distributed crack-control steel (beta_s = 0.75 vs 0.40), bottom tension tie (§23.7),
 * and support anchorage vs §25.4.3 standard 90-degree hook development length ldh. Read-only.
 */
function deepBeamStm(ctx: ScriptContext, spec: DeepBeamStmSpec): DeepBeamStmCheckResult {
  assertKnownOptions(spec, DEEP_BEAM_STM_SPEC_KEYS, "structural.deepBeamStm");
  const calculation = ctx.calc({ calc: DEEP_BEAM_STM_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`struct.deep_beam_stm did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as DeepBeamStmResult;
  return {
    calc: DEEP_BEAM_STM_CALC_ID,
    status: detail.status,
    overallPass: detail.overallPass,
    detail,
    calculation,
  };
}

/**
 * Build a live `struct.deep_beam_stm` ACI 318-19 deep-beam strut-and-tie calculation
 * sheet block spec (`{ template, title, options }`) ready to pass directly into
 * `documents.placeCalcBlock(ctx, sheet, block.template, at, { title: block.title, options: block.options })`.
 */
function deepBeamStmBlock(spec: DeepBeamStmBlockSpec): DeepBeamStmBlockResult {
  assertKnownOptions(spec, DEEP_BEAM_STM_BLOCK_KEYS, "structural.deepBeamStmBlock");
  const { title, ...rawInputs } = spec;
  if (!(typeof rawInputs.width_in === "number" && Number.isFinite(rawInputs.width_in) && rawInputs.width_in >= 6)) {
    throw new ScriptRunError("structural.deepBeamStmBlock: width_in must be a finite number >= 6 in.");
  }
  if (!(typeof rawInputs.depth_in === "number" && Number.isFinite(rawInputs.depth_in) && rawInputs.depth_in >= 12)) {
    throw new ScriptRunError("structural.deepBeamStmBlock: depth_in must be a finite number >= 12 in.");
  }
  if (
    rawInputs.shear_span_in === undefined &&
    (rawInputs.left_shear_span_in === undefined || rawInputs.right_shear_span_in === undefined)
  ) {
    throw new ScriptRunError(
      "structural.deepBeamStmBlock: provide shear_span_in (or both left_shear_span_in and right_shear_span_in).",
    );
  }
  if (!(typeof rawInputs.factored_point_load_kips === "number" && rawInputs.factored_point_load_kips > 0)) {
    throw new ScriptRunError("structural.deepBeamStmBlock: factored_point_load_kips must be positive.");
  }
  const options: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(rawInputs)) {
    if (v === undefined) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      options[k] = v;
    } else {
      throw new ScriptRunError(`structural.deepBeamStmBlock: option ${k} must be a scalar string, number, or boolean.`);
    }
  }
  const cleanMark = typeof rawInputs.mark === "string" && rawInputs.mark.trim() ? rawInputs.mark.trim() : undefined;
  const resolvedTitle =
    typeof title === "string" && title.trim()
      ? title.trim()
      : cleanMark
        ? `ACI 318-19 DEEP BEAM STM — ${cleanMark.toUpperCase()}`
        : "ACI 318-19 DEEP BEAM STRUT-AND-TIE (CH. 23)";
  return { template: DEEP_BEAM_STM_CALC_ID, title: resolvedTitle, options };
}

export const deepBeamStmKit = Object.freeze({ deepBeamStm, deepBeamStmBlock });
