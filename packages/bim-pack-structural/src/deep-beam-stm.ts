// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { aci, bar, barSizeSchema, standardHookDevelopment, rootFcForShear, type BarSize } from "./aci-concrete";
import {
  CalcRangeError,
  roundTo,
  type CalcCitation,
  type CalcIssueRow,
  type CalcStepRow,
  type CalcValueRow,
} from "./calc-inputs";
import { DEEP_BEAM_STM_CALC_ID, DEEP_BEAM_STM_CALC_VERSION } from "./deep-beam-stm-id";
import { DEEP_BEAM_STM_REFERENCES } from "./deep-beam-stm-references";

/**
 * `struct.deep_beam_stm`: ACI 318-19 Chapter 23 Strut-and-Tie Method (STM)
 * & §9.9 Deep Beam and Transfer Girder Design.
 *
 * Covers:
 * - Deep-beam classification per §9.9.1.1 (ln <= 4h or a <= 2h).
 * - Maximum deep-beam shear cap per §9.9.2.1: Vu <= phi * 10 * sqrt(f'c) * bw * d (phi = 0.75).
 * - Single symmetric, single asymmetric (left/right shear spans), and twin symmetric point loads,
 *   plus optional factored self-weight (1.2 * gamma_c * bw * h).
 * - Top CCC node compression depth ws (solved from horizontal equilibrium at phi * 0.85 * beta_c * beta_n * f'c
 *   or supplied explicitly via `top_node_height_in`), internal lever arm jd = h - yt - ws/2, and
 *   strict diagonal strut angle check theta >= 25 deg (§23.2.7).
 * - Minimum distributed orthogonal crack-control reinforcement (§9.9.3.1 & §23.5):
 *   rho_v >= 0.0025, rho_h >= 0.0025, s <= min(d/5, 12 in), driving bottle-shaped strut
 *   factor beta_s = 0.75 (satisfied) vs 0.40 * lambda (not satisfied) per Table 23.4.3(b).
 * - CCC nodal zone (beta_n = 1.0) and CCT nodal zone (beta_n = 0.80) checks on all three faces
 *   (bearing, back, inclined strut) per Table 23.9.2.
 * - Diagonal bottle-shaped strut capacity check using controlling width min(ws_top, ws_bot).
 * - Bottom tension tie reinforcement (§23.7), auto-suggested bar layout when omitted, and
 *   extended-nodal-zone anchorage length vs ACI 318-19 §25.4.3 standard 90-deg hook development
 *   length ldh (flagging when standard hooks or headed bars are required).
 */

export { DEEP_BEAM_STM_CALC_ID, DEEP_BEAM_STM_CALC_VERSION } from "./deep-beam-stm-id";

export const DEEP_BEAM_STM_INPUTS_NOTE =
  "Verify factored column/transfer loads, bearing plate dimensions, concrete and steel strengths, confinement factor beta_c, and anchorage detailing at supports against project structural drawings and the adopted ACI 318-19 edition. Four hand-worked reference cases are attached.";

export const DEEP_BEAM_STM_SCOPE_NOTE =
  "Single-span rectangular reinforced concrete deep beams and transfer girders under top-loaded concentrated loads using a single-panel strut-and-tie truss per ACI 318-19 Ch. 23 & §9.9. Outside this check: continuous multi-span deep beams, bottom-hung/indirectly loaded deep beams, prestressed ties, openings intersecting diagonal struts, torsion, seismic Special Structural Wall coupling beams (Ch. 18), and out-of-plane lateral stability.";

export const DEEP_BEAM_LOAD_CONFIGURATIONS = ["single_point", "twin_symmetric"] as const;
export type DeepBeamLoadConfiguration = (typeof DEEP_BEAM_LOAD_CONFIGURATIONS)[number];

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

const PHI_STM = 0.75;
const MIN_STRUT_ANGLE_DEG = 25.0;
const MIN_CRACK_CONTROL_RATIO = 0.0025;
const MAX_CRACK_CONTROL_SPACING_CAP_IN = 12.0;
const BETA_N_CCC = 1.0;
const BETA_N_CCT = 0.8;
const BETA_S_SATISFIED = 0.75;
const BETA_S_UNSATISFIED = 0.4;
const DEAD_LOAD_FACTOR = 1.2;

const CITE_DEEP_BEAM_DEF = aci("§9.9.1.1", "deep beam geometric classification (ln <= 4h or concentrated load within 2h of support face)");
const CITE_SHEAR_CAP = aci("§9.9.2.1 & Table 21.2.1", "maximum deep-beam factored shear Vu <= phi * 10 * sqrt(f'c) * bw * d (phi = 0.75)");
const CITE_CRACK_GRID = aci("§9.9.3.1 & §23.5", "minimum distributed orthogonal reinforcement (rho_v >= 0.0025, rho_h >= 0.0025, s <= min(d/5, 12 in))");
const CITE_STRUT_ANGLE = aci("§23.2.7", "minimum angle between strut and tie entering the same node (theta >= 25 deg)");
const CITE_STRUT_STRENGTH = aci("§23.4 & Table 23.4.3", "effective compressive strength of bottle-shaped struts (fce = 0.85 * beta_c * beta_s * f'c)");
const CITE_TIE_STRENGTH = aci("§23.7", "tension tie nominal and design strength (phi * Fnt = phi * As * fy)");
const CITE_TIE_ANCHORAGE = aci("§23.8.2 & §25.4.3", "tie anchorage beyond extended nodal zone and standard 90-degree hook development length ldh");
const CITE_NODAL_ZONE = aci("§23.9 & Table 23.9.2", "CCC (beta_n = 1.0) and CCT (beta_n = 0.80) nodal zone effective strength and face checks");
const CITE_STATICS: CalcCitation = {
  source: "method",
  code: "Statics",
  edition: null,
  clause: "Strut-and-tie truss equilibrium",
  detail: "Reactions, diagonal strut compression Vu/sin(theta), and tie/top-strut tension/compression Vu/tan(theta)",
  text: "Strut-and-tie truss statics (reactions, Vu/sin(theta), Vu/tan(theta))",
};

export const deepBeamStmInputSchema = z
  .object({
    mark: z.string().trim().min(1).max(80).optional(),
    /** Beam web width bw, in. */
    width_in: z.number().finite().min(6).max(120),
    /** Overall beam depth h, in. */
    depth_in: z.number().finite().min(12).max(300),
    /** Clear span ln between inner faces of supports, in (derived from center_span_in - support_bearing_length_in when omitted). */
    clear_span_in: z.number().finite().positive().max(1200).optional(),
    /** Center-to-center support span L, in (derived from shear spans when omitted). */
    center_span_in: z.number().finite().positive().max(1200).optional(),
    /** Load arrangement: single concentrated load or twin symmetric concentrated loads. */
    load_configuration: z.enum(DEEP_BEAM_LOAD_CONFIGURATIONS).default("single_point"),
    /** Shear span a from center of support to center of concentrated load, in (required unless left/right shear spans are given). */
    shear_span_in: z.number().finite().positive().max(600).optional(),
    /** Optional asymmetric left shear span a_L (single_point only), in. */
    left_shear_span_in: z.number().finite().positive().max(600).optional(),
    /** Optional asymmetric right shear span a_R (single_point only), in. */
    right_shear_span_in: z.number().finite().positive().max(600).optional(),
    /** Bearing length of concentrated column/load plate at top CCC node, in. */
    load_bearing_length_in: z.number().finite().min(4).max(120),
    /** Bearing length of support plate/column at bottom CCT node, in. */
    support_bearing_length_in: z.number().finite().min(4).max(120),
    /** Distance from bottom of beam to centroid of bottom tension tie yt, in (effective tie width wt = 2 * yt). */
    tie_centroid_from_bottom_in: z.number().finite().min(1.5).max(36),
    /** Optional explicit top CCC nodal zone height ws, in (solved from horizontal equilibrium at phi * fce,ccc when omitted). */
    top_node_height_in: z.number().finite().min(1).max(120).optional(),
    /** Specified concrete compressive strength f'c, psi. */
    fc_psi: z.number().finite().min(2500).max(12_000),
    /** Specified tension tie yield strength fy, psi (default 60,000 psi). */
    fy_psi: z.number().finite().min(40_000).max(100_000).default(60_000),
    /** Lightweight concrete modification factor lambda (ACI 318-19 Table 19.2.4.2; default 1.0 normal weight). */
    lambda_concrete: z.number().finite().min(0.75).max(1.0).default(1.0),
    /** Strut and nodal zone confinement modification factor beta_c (ACI 318-19 §23.4.4 / §23.9.3; default 1.0). */
    beta_c: z.number().finite().min(1.0).max(2.0).default(1.0),
    /** Factored concentrated load Pu (single load for single_point, or load per point for twin_symmetric), kips. */
    factored_point_load_kips: z.number().finite().positive().max(50_000),
    /** Include factored beam self-weight (1.2 * gamma_c * bw * h * L / 2) in design shear Vu (default false). */
    include_self_weight: z.boolean().default(false),
    /** Concrete unit weight for self-weight, pcf (default 150 pcf). */
    concrete_unit_weight_pcf: z.number().finite().min(90).max(170).default(150),
    /** Distributed vertical web reinforcement bar size (ACI §9.9.3.1 / §23.5). */
    vertical_bar_size: barSizeSchema.optional(),
    /** Number of vertical web reinforcement legs per spacing (default 2, one each face). */
    vertical_legs: z.number().int().min(1).max(6).default(2),
    /** Center-to-center spacing of vertical web reinforcement sv, in. */
    vertical_spacing_in: z.number().finite().min(2).max(48).optional(),
    /** Optional direct vertical web steel area Av per spacing sv, in2 (overrides vertical_bar_size * vertical_legs). */
    vertical_steel_area_in2: z.number().finite().positive().max(20).optional(),
    /** Distributed horizontal web reinforcement bar size (ACI §9.9.3.1 / §23.5). */
    horizontal_bar_size: barSizeSchema.optional(),
    /** Number of horizontal web reinforcement legs per spacing (default 2, one each face). */
    horizontal_legs: z.number().int().min(1).max(6).default(2),
    /** Center-to-center spacing of horizontal web reinforcement sh, in. */
    horizontal_spacing_in: z.number().finite().min(2).max(48).optional(),
    /** Optional direct horizontal web steel area Ah per spacing sh, in2 (overrides horizontal_bar_size * horizontal_legs). */
    horizontal_steel_area_in2: z.number().finite().positive().max(20).optional(),
    /** Provided bottom tension tie steel area As,prov, in2 (auto-suggested when omitted along with tie_bar_count). */
    provided_tie_area_in2: z.number().finite().positive().max(100).optional(),
    /** Optional number of bottom tension tie bars (used with tie_bar_size when provided_tie_area_in2 is omitted). */
    tie_bar_count: z.number().int().min(1).max(60).optional(),
    /** Nominal bar size for bottom tension tie anchorage length ldh / ld (default "#9"). */
    tie_bar_size: barSizeSchema.default("#9"),
    /** Beam extension beyond outer edge of support bearing plate for tie anchorage, in (default 0). */
    support_overhang_in: z.number().finite().min(0).max(60).default(0),
    /** Minimum center-to-center spacing of hooks at either support, in. No confinement credit when omitted. */
    hook_spacing_in: z.number().finite().positive().optional(),
    /** Minimum clear side cover normal to the plane of hooks at either support, in. Distinct from end cover. */
    hook_side_cover_in: z.number().finite().nonnegative().optional(),
    /** Clear end cover at beam end beyond support for hook/bar termination, in (default 2.0 in). */
    end_cover_in: z.number().finite().min(0.75).max(8).default(2.0),
  })
  .strict()
  .superRefine((i, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    const hasAsym = i.left_shear_span_in !== undefined || i.right_shear_span_in !== undefined;
    if (hasAsym) {
      if (i.load_configuration === "twin_symmetric") {
        bad("load_configuration", "Asymmetric left/right shear spans apply only to single_point load_configuration");
      }
      if (i.left_shear_span_in === undefined || i.right_shear_span_in === undefined) {
        bad("left_shear_span_in", "Provide both left_shear_span_in and right_shear_span_in for an asymmetric single point load");
      }
    } else if (i.shear_span_in === undefined) {
      bad("shear_span_in", "Provide shear_span_in (or both left_shear_span_in and right_shear_span_in)");
    }

    if (2 * i.tie_centroid_from_bottom_in >= i.depth_in) {
      bad("tie_centroid_from_bottom_in", "Effective tie width wt = 2 * tie_centroid_from_bottom_in must be less than depth_in");
    }
    const effectiveD = i.depth_in - i.tie_centroid_from_bottom_in;
    if (i.top_node_height_in !== undefined && i.top_node_height_in >= effectiveD) {
      bad("top_node_height_in", "top_node_height_in must be less than effective depth (depth_in - tie_centroid_from_bottom_in)");
    }
    if (i.top_node_height_in !== undefined && i.top_node_height_in + 2 * i.tie_centroid_from_bottom_in > i.depth_in) {
      bad("top_node_height_in", "Top nodal zone height ws plus bottom tie width wt = 2 * yt cannot exceed overall beam depth h");
    }

    if ((i.hook_side_cover_in ?? 0) * 2 + bar(i.tie_bar_size).db > i.width_in) {
      bad("hook_side_cover_in", "Minimum hook side cover at both faces must fit in the beam width");
    }
    const minCenterSpan = hasAsym
      ? (i.left_shear_span_in ?? 0) + (i.right_shear_span_in ?? 0)
      : 2 * (i.shear_span_in ?? 0);
    if (i.center_span_in !== undefined) {
      if (hasAsym && Math.abs(i.center_span_in - minCenterSpan) > 0.5) {
        bad("center_span_in", `center_span_in (${i.center_span_in} in) must match left_shear_span_in + right_shear_span_in (${minCenterSpan} in)`);
      } else if (!hasAsym && i.load_configuration === "twin_symmetric" && i.center_span_in < minCenterSpan) {
        bad("center_span_in", `For twin_symmetric loads, center_span_in must be at least 2 * shear_span_in (${minCenterSpan} in)`);
      } else if (!hasAsym && i.load_configuration === "single_point" && Math.abs(i.center_span_in - minCenterSpan) > 0.5) {
        bad("center_span_in", `For symmetric single_point load, center_span_in (${i.center_span_in} in) must match 2 * shear_span_in (${minCenterSpan} in)`);
      }
    }
    const resolvedCenterSpan = i.center_span_in ?? minCenterSpan;
    if (resolvedCenterSpan <= i.support_bearing_length_in) {
      bad("support_bearing_length_in", "support_bearing_length_in must be smaller than center-to-center support span");
    }
    if (i.clear_span_in !== undefined && i.clear_span_in > resolvedCenterSpan) {
      bad("clear_span_in", "clear_span_in cannot exceed center-to-center support span");
    }
    if ((i.vertical_bar_size !== undefined || i.vertical_steel_area_in2 !== undefined) && i.vertical_spacing_in === undefined) {
      bad("vertical_spacing_in", "Provide vertical_spacing_in when vertical web reinforcement is specified");
    }
    if ((i.horizontal_bar_size !== undefined || i.horizontal_steel_area_in2 !== undefined) && i.horizontal_spacing_in === undefined) {
      bad("horizontal_spacing_in", "Provide horizontal_spacing_in when horizontal web reinforcement is specified");
    }
  });

export type DeepBeamStmInput = z.input<typeof deepBeamStmInputSchema>;
export type DeepBeamStmParsed = z.output<typeof deepBeamStmInputSchema>;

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
  readonly loadConfiguration: DeepBeamLoadConfiguration;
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
  readonly tieBarSize: BarSize;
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

/** Suggest a clean single-size deformed bar layout meeting As,req. */
function suggestTieLayout(requiredAreaIn2: number, preferredSize: BarSize): { readonly label: string; readonly areaIn2: number; readonly size: BarSize } {
  const candidates: readonly BarSize[] = [preferredSize, "#9", "#10", "#11", "#8"];
  const unique = [...new Set(candidates)];
  let chosenSize: BarSize = preferredSize;
  let chosenCount = Math.max(2, Math.ceil(requiredAreaIn2 / bar(preferredSize).area));
  for (const size of unique) {
    const count = Math.max(2, Math.ceil(requiredAreaIn2 / bar(size).area));
    if (count <= 16) {
      chosenSize = size;
      chosenCount = count;
      break;
    }
  }
  const areaIn2 = roundTo(chosenCount * bar(chosenSize).area, 2);
  return { size: chosenSize, label: `${chosenCount}-${chosenSize} (${areaIn2.toFixed(2)} in2)`, areaIn2 };
}

/** Pure ACI 318-19 Chapter 23 & §9.9 Deep Beam Strut-and-Tie solver. */
export function evaluateDeepBeamStm(i: DeepBeamStmParsed): DeepBeamStmResult {
  const widthIn = i.width_in;
  const depthIn = i.depth_in;
  const fcPsi = i.fc_psi;
  const fyPsi = i.fy_psi;
  const lambdaConcrete = i.lambda_concrete;
  const betaC = i.beta_c;
  const yt = i.tie_centroid_from_bottom_in;
  const tieWidthIn = 2 * yt;
  const effectiveDepthIn = depthIn - yt;

  // Spans & shear spans
  const isAsymmetric = i.left_shear_span_in !== undefined && i.right_shear_span_in !== undefined;
  const leftShearSpanIn = isAsymmetric ? i.left_shear_span_in : i.shear_span_in;
  const rightShearSpanIn = isAsymmetric ? i.right_shear_span_in : i.shear_span_in;
  if (leftShearSpanIn === undefined || rightShearSpanIn === undefined) throw new CalcRangeError();
  const centerSpanIn = i.center_span_in ?? (leftShearSpanIn + rightShearSpanIn);
  const clearSpanIn = i.clear_span_in ?? Math.max(1, centerSpanIn - i.support_bearing_length_in);

  // Optional factored self-weight shear at each support (1.2 * gamma_c * bw * h * L / 2)
  const selfWeightKipPerFt =
    i.include_self_weight ? (DEAD_LOAD_FACTOR * i.concrete_unit_weight_pcf * (widthIn * depthIn / 144)) / 1000 : 0;
  const selfWeightShearKips = (selfWeightKipPerFt * (centerSpanIn / 12)) / 2;

  // Reactions and governing shear span
  let leftPtReaction: number;
  let rightPtReaction: number;
  if (i.load_configuration === "twin_symmetric") {
    leftPtReaction = i.factored_point_load_kips;
    rightPtReaction = i.factored_point_load_kips;
  } else if (isAsymmetric) {
    leftPtReaction = (i.factored_point_load_kips * rightShearSpanIn) / centerSpanIn;
    rightPtReaction = (i.factored_point_load_kips * leftShearSpanIn) / centerSpanIn;
  } else {
    leftPtReaction = i.factored_point_load_kips / 2;
    rightPtReaction = i.factored_point_load_kips / 2;
  }
  const leftReactionKips = leftPtReaction + selfWeightShearKips;
  const rightReactionKips = rightPtReaction + selfWeightShearKips;

  let governingEnd: DeepBeamStmGoverningEnd = "symmetric";
  let governingShearSpanIn = leftShearSpanIn;
  let designShearKips = leftReactionKips;

  if (Math.abs(leftReactionKips - rightReactionKips) > 1e-6) {
    if (leftReactionKips >= rightReactionKips) {
      governingEnd = "left";
      governingShearSpanIn = leftShearSpanIn;
      designShearKips = leftReactionKips;
    } else {
      governingEnd = "right";
      governingShearSpanIn = rightShearSpanIn;
      designShearKips = rightReactionKips;
    }
  }

  // Deep beam classification (§9.9.1.1)
  const clearSpanToDepthRatio = clearSpanIn / depthIn;
  const shearSpanToDepthRatio = governingShearSpanIn / depthIn;
  const clearShearSpanIn = Math.max(0, governingShearSpanIn - i.support_bearing_length_in / 2 - i.load_bearing_length_in / 2);
  const isDeepBeam = clearSpanIn <= 4 * depthIn + 1e-6 || governingShearSpanIn <= 2 * depthIn + 1e-6;

  // ACI 318-19 §9.9.2.1 maximum shear limit: phi * 10 * sqrt(f'c) * bw * d
  const sqrtFc = rootFcForShear(fcPsi);
  const maxShearCapacityKips = (PHI_STM * 10 * sqrtFc * widthIn * effectiveDepthIn) / 1000;
  const shearCapDc = designShearKips / maxShearCapacityKips;
  const shearCapOk = shearCapDc <= 1.0 + 1e-6;

  // Nodal zone effective concrete strengths (Table 23.9.2)
  const cccFcePsi = 0.85 * betaC * BETA_N_CCC * fcPsi;
  const cctFcePsi = 0.85 * betaC * BETA_N_CCT * fcPsi;
  const phiCccFceKsi = (PHI_STM * cccFcePsi) / 1000;
  const phiCctFceKsi = (PHI_STM * cctFcePsi) / 1000;

  // For a single point load the reaction moments agree. When including self
  // weight, envelope both lumped reactions rather than assuming that the
  // higher reaction also gives the higher horizontal force.
  const reactionMoment = Math.max(leftReactionKips * leftShearSpanIn, rightReactionKips * rightShearSpanIn);

  // Top CCC node compression depth ws (explicit or horizontal equilibrium at phi * fce,ccc)
  let topNodeHeightIn: number;
  let topNodeHeightSource: "explicit" | "equilibrium";
  let equilibriumAchievable = true;
  if (i.top_node_height_in !== undefined) {
    topNodeHeightIn = i.top_node_height_in;
    topNodeHeightSource = "explicit";
  } else {
    topNodeHeightSource = "equilibrium";
    const k = (2 * reactionMoment) / (phiCccFceKsi * widthIn);
    if (k < effectiveDepthIn * effectiveDepthIn) {
      topNodeHeightIn = effectiveDepthIn - Math.sqrt(effectiveDepthIn * effectiveDepthIn - k);
    } else {
      equilibriumAchievable = false;
      topNodeHeightIn = effectiveDepthIn;
    }
  }

  // Lever arm & diagonal strut angle (§23.2.7)
  const leverArmIn = depthIn - yt - topNodeHeightIn / 2;
  if (!(leverArmIn > 0)) throw new CalcRangeError();
  const tensionTieForceKips = reactionMoment / leverArmIn;
  const topStrutForceKips = tensionTieForceKips;

  // Minimum distributed orthogonal crack-control reinforcement (§9.9.3.1 & §23.5)
  const verticalSteelAreaIn2 =
    i.vertical_steel_area_in2 ??
    (i.vertical_bar_size !== undefined ? i.vertical_legs * bar(i.vertical_bar_size).area : 0);
  const horizontalSteelAreaIn2 =
    i.horizontal_steel_area_in2 ??
    (i.horizontal_bar_size !== undefined ? i.horizontal_legs * bar(i.horizontal_bar_size).area : 0);
  const verticalSpacingIn = i.vertical_spacing_in ?? null;
  const horizontalSpacingIn = i.horizontal_spacing_in ?? null;

  const verticalSteelRatio =
    verticalSteelAreaIn2 > 0 && verticalSpacingIn !== null ? verticalSteelAreaIn2 / (widthIn * verticalSpacingIn) : 0;
  const horizontalSteelRatio =
    horizontalSteelAreaIn2 > 0 && horizontalSpacingIn !== null ? horizontalSteelAreaIn2 / (widthIn * horizontalSpacingIn) : 0;
  const maxGridSpacingIn = Math.min(effectiveDepthIn / 5, MAX_CRACK_CONTROL_SPACING_CAP_IN);

  const vertRatioOk = verticalSteelRatio >= MIN_CRACK_CONTROL_RATIO - 1e-9;
  const horizRatioOk = horizontalSteelRatio >= MIN_CRACK_CONTROL_RATIO - 1e-9;
  const vertSpacingOk = verticalSpacingIn !== null && verticalSpacingIn <= maxGridSpacingIn + 1e-6;
  const horizSpacingOk = horizontalSpacingIn !== null && horizontalSpacingIn <= maxGridSpacingIn + 1e-6;
  const crackControlOk = vertRatioOk && horizRatioOk && vertSpacingOk && horizSpacingOk;

  let crackControlDc: number | null = null;
  if (verticalSteelRatio > 0 && horizontalSteelRatio > 0 && verticalSpacingIn !== null && horizontalSpacingIn !== null) {
    crackControlDc = Math.max(
      MIN_CRACK_CONTROL_RATIO / verticalSteelRatio,
      MIN_CRACK_CONTROL_RATIO / horizontalSteelRatio,
      verticalSpacingIn / maxGridSpacingIn,
      horizontalSpacingIn / maxGridSpacingIn,
    );
  }

  // Bottle-shaped diagonal strut factor beta_s (ACI 318-19 Table 23.4.3(b))
  const betaS = crackControlOk ? BETA_S_SATISFIED : BETA_S_UNSATISFIED * lambdaConcrete;
  const strutFcePsi = 0.85 * betaC * betaS * fcPsi;
  const phiStrutFceKsi = (PHI_STM * strutFcePsi) / 1000;

  // Each diagonal connects a different face of the top node to its own support.
  // A larger vertical reaction does not imply a smaller angle or a higher face D/C.
  function side(span: number, reaction: number, pointReaction: number) {
    const theta = Math.atan2(leverArmIn, span);
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    const diagonalStrutForceKips = reaction / sinTheta;
    const effectiveLoadBearingLengthIn = i.load_configuration === "twin_symmetric"
      ? i.load_bearing_length_in
      : i.load_bearing_length_in * pointReaction / i.factored_point_load_kips;

    function node(
      strengthKsi: number, bearingLength: number, bearingForce: number,
      height: number, strutBearingLength: number, equilibrium: boolean,
    ): DeepBeamStmNodeFaceSummary {
      const bearingCapacityKips = strengthKsi * widthIn * bearingLength;
      const backCapacityKips = strengthKsi * widthIn * height;
      const strutWidthIn = height * cosTheta + strutBearingLength * sinTheta;
      const strutCapacityKips = strengthKsi * widthIn * strutWidthIn;
      const bearingDc = bearingForce / bearingCapacityKips;
      const backDc = tensionTieForceKips / backCapacityKips;
      const strutDc = diagonalStrutForceKips / strutCapacityKips;
      const governingDc = Math.max(bearingDc, backDc, strutDc);
      return {
        bearingCapacityKips, bearingDc, backCapacityKips, backDc, strutWidthIn, strutCapacityKips, strutDc,
        governingDc, ok: equilibrium && governingDc <= 1 + 1e-6,
      };
    }

    const cccNode = node(phiCccFceKsi, i.load_bearing_length_in, i.factored_point_load_kips,
      topNodeHeightIn, effectiveLoadBearingLengthIn, equilibriumAchievable);
    const cctNode = node(phiCctFceKsi, i.support_bearing_length_in, reaction,
      tieWidthIn, i.support_bearing_length_in, true);
    const controllingStrutWidthIn = Math.min(cccNode.strutWidthIn, cctNode.strutWidthIn);
    const controllingStrutEnd: DeepBeamStmControllingEnd =
      Math.abs(cccNode.strutWidthIn - cctNode.strutWidthIn) <= 1e-6
        ? "equal"
        : cccNode.strutWidthIn < cctNode.strutWidthIn ? "top_ccc" : "bottom_cct";
    const diagonalStrutCapacityKips = phiStrutFceKsi * widthIn * controllingStrutWidthIn;
    const anchorageAvailableIn =
      i.support_bearing_length_in / 2 + yt * span / leverArmIn + i.support_overhang_in - i.end_cover_in;
    return {
      strutAngleDeg: theta * 180 / Math.PI, effectiveLoadBearingLengthIn, cccNode, cctNode,
      controllingStrutWidthIn, controllingStrutEnd, diagonalStrutForceKips, diagonalStrutCapacityKips,
      diagonalStrutDc: diagonalStrutForceKips / diagonalStrutCapacityKips, anchorageAvailableIn,
    };
  }
  const left = side(leftShearSpanIn, leftReactionKips, leftPtReaction);
  const right = side(rightShearSpanIn, rightReactionKips, rightPtReaction);
  const { effectiveLoadBearingLengthIn } = governingEnd === "right" ? right : left;
  const strutAngleDeg = Math.min(left.strutAngleDeg, right.strutAngleDeg);
  const strutAngleOk = strutAngleDeg >= MIN_STRUT_ANGLE_DEG - 1e-6;
  const strutAngleDc = MIN_STRUT_ANGLE_DEG / strutAngleDeg;
  const { cccNode } = left.cccNode.governingDc >= right.cccNode.governingDc ? left : right;
  const { cctNode } = left.cctNode.governingDc >= right.cctNode.governingDc ? left : right;
  const { governingDc: cccGoverningDc, ok: cccNodeOk } = cccNode;
  const { governingDc: cctGoverningDc, ok: cctNodeOk } = cctNode;
  const {
    controllingStrutWidthIn, controllingStrutEnd, diagonalStrutForceKips, diagonalStrutCapacityKips, diagonalStrutDc,
  } = left.diagonalStrutDc >= right.diagonalStrutDc ? left : right;
  const diagonalStrutOk = diagonalStrutDc <= 1 + 1e-6;

  // Bottom tension tie steel (§23.7)
  const requiredTieAreaIn2 = (tensionTieForceKips * 1000) / (PHI_STM * fyPsi);
  const suggested = suggestTieLayout(requiredTieAreaIn2, i.tie_bar_size);
  let providedTieAreaIn2: number;
  let tieSteelBasis: "provided" | "auto_suggested";
  if (i.provided_tie_area_in2 !== undefined) {
    providedTieAreaIn2 = i.provided_tie_area_in2;
    tieSteelBasis = "provided";
  } else if (i.tie_bar_count !== undefined) {
    providedTieAreaIn2 = i.tie_bar_count * bar(i.tie_bar_size).area;
    tieSteelBasis = "provided";
  } else {
    providedTieAreaIn2 = suggested.areaIn2;
    tieSteelBasis = "auto_suggested";
  }
  const tieCapacityKips = (PHI_STM * providedTieAreaIn2 * fyPsi) / 1000;
  const tensionTieDc = tensionTieForceKips / tieCapacityKips;
  const tensionTieOk = tensionTieDc <= 1.0 + 1e-6;

  // Tie anchorage beyond extended nodal zone (§23.8.2 & §25.4.3)
  const tieBarSize = tieSteelBasis === "auto_suggested" ? suggested.size : i.tie_bar_size;
  const db = bar(tieBarSize).db;
  const anchorageAvailableIn = Math.min(left.anchorageAvailableIn, right.anchorageAvailableIn);
  // Table 25.4.2.3, "other cases", uncoated bottom bars. No credit for
  // straight-bar spacing/cover based on the separate hook dimensions.
  const psiG = fyPsi <= 60_000 ? 1 : fyPsi <= 80_000 ? 1.15 : 1.3;
  const straightDenom = db <= bar("#6").db ? 50 : 40;
  const straightDevelopmentIn = Math.max(12, (3 * fyPsi * psiG * db) / (straightDenom * lambdaConcrete * sqrtFc));
  const { ldh: hookDevelopmentIn, psiR: hookPsiR, psiO: hookPsiO, psiC: hookPsiC } =
    standardHookDevelopment(db, fyPsi, fcPsi, lambdaConcrete, i.hook_spacing_in, i.hook_side_cover_in);
  const hooksRequired = anchorageAvailableIn < straightDevelopmentIn;
  const hookAnchorageOk = anchorageAvailableIn >= hookDevelopmentIn - 1e-6;
  const hookAnchorageDc = anchorageAvailableIn > 0 ? hookDevelopmentIn / anchorageAvailableIn : null;
  const anchorageMode: DeepBeamStmAnchorageMode = !hooksRequired
    ? "straight_ok"
    : hookAnchorageOk
      ? "hooks_required_ok"
      : "headed_bars_or_overhang_required";

  // Governing check and overall status
  const failedChecks: DeepBeamStmCheckName[] = [];
  if (!shearCapOk) failedChecks.push("shear_cap");
  if (!strutAngleOk) failedChecks.push("strut_angle");
  if (!cccNodeOk) failedChecks.push("ccc_node");
  if (!cctNodeOk) failedChecks.push("cct_node");
  if (!diagonalStrutOk) failedChecks.push("diagonal_strut");
  if (anchorageMode === "headed_bars_or_overhang_required") failedChecks.push("tie_anchorage");
  if (!tensionTieOk) failedChecks.push("tension_tie");
  if (!crackControlOk) failedChecks.push("crack_control_grid");

  const numericChecks: readonly { readonly name: DeepBeamStmCheckName; readonly dc: number }[] = [
    { name: "shear_cap", dc: shearCapDc },
    { name: "strut_angle", dc: strutAngleDc },
    { name: "ccc_node", dc: cccGoverningDc },
    { name: "cct_node", dc: cctGoverningDc },
    { name: "diagonal_strut", dc: diagonalStrutDc },
    ...(hookAnchorageDc !== null ? [{ name: "tie_anchorage" as const, dc: hookAnchorageDc }] : []),
    { name: "tension_tie", dc: tensionTieDc },
    ...(crackControlDc !== null ? [{ name: "crack_control_grid" as const, dc: crackControlDc }] : []),
  ];
  let governingCheck: DeepBeamStmCheckName = "shear_cap";
  let governingDc = shearCapDc;
  for (const row of numericChecks) {
    if (row.dc > governingDc) {
      governingDc = row.dc;
      governingCheck = row.name;
    }
  }
  if (!crackControlOk && crackControlDc === null && governingDc <= 1.0) {
    governingCheck = "crack_control_grid";
  }

  if (hookAnchorageDc === null) governingCheck = "tie_anchorage";
  const overallPass = failedChecks.length === 0;
  const status: DeepBeamStmStatus = overallPass ? "PASS" : "FAIL";

  for (const n of [
    leverArmIn,
    strutAngleDeg,
    maxShearCapacityKips,
    diagonalStrutForceKips,
    tensionTieForceKips,
    cccGoverningDc,
    cctGoverningDc,
    diagonalStrutDc,
    tensionTieDc,
    hookDevelopmentIn,
  ]) {
    if (!Number.isFinite(n)) throw new CalcRangeError();
  }

  return {
    status,
    overallPass,
    governingCheck,
    governingDc,
    failedChecks,
    sides: { left, right },
    mark: i.mark ?? null,
    loadConfiguration: i.load_configuration,
    governingEnd,
    widthIn,
    depthIn,
    clearSpanIn,
    centerSpanIn,
    leftShearSpanIn,
    rightShearSpanIn,
    governingShearSpanIn,
    clearShearSpanIn,
    clearSpanToDepthRatio,
    shearSpanToDepthRatio,
    isDeepBeam,
    loadBearingLengthIn: i.load_bearing_length_in,
    effectiveLoadBearingLengthIn,
    supportBearingLengthIn: i.support_bearing_length_in,
    tieCentroidFromBottomIn: yt,
    tieWidthIn,
    effectiveDepthIn,
    topNodeHeightIn,
    topNodeHeightSource,
    equilibriumAchievable,
    leverArmIn,
    strutAngleDeg,
    strutAngleDc,
    strutAngleOk,
    fcPsi,
    fyPsi,
    lambdaConcrete,
    betaC,
    phi: PHI_STM,
    factoredPointLoadKips: i.factored_point_load_kips,
    selfWeightShearKips,
    leftReactionKips,
    rightReactionKips,
    designShearKips,
    maxShearCapacityKips,
    shearCapDc,
    shearCapOk,
    diagonalStrutForceKips,
    tensionTieForceKips,
    topStrutForceKips,
    verticalSteelAreaIn2,
    verticalSpacingIn,
    verticalSteelRatio,
    horizontalSteelAreaIn2,
    horizontalSpacingIn,
    horizontalSteelRatio,
    maxGridSpacingIn,
    crackControlOk,
    crackControlDc,
    betaS,
    cccFcePsi,
    cctFcePsi,
    strutFcePsi,
    cccNode,
    cctNode,
    controllingStrutWidthIn,
    controllingStrutEnd,
    diagonalStrutCapacityKips,
    diagonalStrutDc,
    diagonalStrutOk,
    requiredTieAreaIn2,
    providedTieAreaIn2,
    tieSteelBasis,
    tieBarSize,
    suggestedTieLayout: suggested.label,
    tieCapacityKips,
    tensionTieDc,
    tensionTieOk,
    supportOverhangIn: i.support_overhang_in,
    endCoverIn: i.end_cover_in,
    anchorageAvailableIn,
    straightDevelopmentIn,
    hookDevelopmentIn,
    hookPsiR,
    hookPsiO,
    hookPsiC,
    hooksRequired,
    hookAnchorageOk,
    hookAnchorageDc,
    anchorageMode,
    checks: {
      shear_cap: shearCapDc,
      strut_angle: strutAngleDc,
      ccc_node: cccGoverningDc,
      cct_node: cctGoverningDc,
      diagonal_strut: diagonalStrutDc,
      tie_anchorage: hookAnchorageDc,
      tension_tie: tensionTieDc,
      crack_control_grid: crackControlDc,
    },
  };
}

export function runDeepBeamStm(i: DeepBeamStmParsed): CalcOutput<DeepBeamStmResult> {
  const r = evaluateDeepBeamStm(i);

  // Strictly alphabetical snake_case keys with ZERO digits.
  const values: CalcValueRow[] = [
    { key: "is_deep_beam", label: "Deep beam classification (§9.9.1.1)", value: r.isDeepBeam, unit: null, cite: [CITE_DEEP_BEAM_DEF] },
    { key: "clear_span_to_depth_ratio", label: "Clear span-to-depth ratio ln / h", value: roundTo(r.clearSpanToDepthRatio, 3), unit: "1", cite: [CITE_DEEP_BEAM_DEF] },
    { key: "shear_span_to_depth_ratio", label: "Shear span-to-depth ratio a / h", value: roundTo(r.shearSpanToDepthRatio, 3), unit: "1", cite: [CITE_DEEP_BEAM_DEF] },
    { key: "effective_depth_in", label: "Effective depth d = h - yt", value: roundTo(r.effectiveDepthIn, 2), unit: "in", cite: [CITE_SHEAR_CAP] },
    { key: "top_node_height_in", label: "Top CCC nodal zone height ws", value: roundTo(r.topNodeHeightIn, 2), unit: "in", cite: [CITE_NODAL_ZONE] },
    { key: "tie_width_in", label: "Effective tension tie width wt = 2 * yt", value: roundTo(r.tieWidthIn, 2), unit: "in", cite: [CITE_NODAL_ZONE] },
    { key: "lever_arm_in", label: "Internal truss lever arm jd = h - yt - ws/2", value: roundTo(r.leverArmIn, 2), unit: "in", cite: [CITE_STATICS] },
    { key: "strut_angle_deg", label: "Minimum diagonal strut angle theta = atan(jd / a)", value: roundTo(r.strutAngleDeg, 2), unit: "deg", cite: [CITE_STRUT_ANGLE] },
    { key: "strut_angle_dc", label: "Strut angle ratio 25 deg / theta", value: roundTo(r.strutAngleDc, 3), unit: "ratio", cite: [CITE_STRUT_ANGLE] },
    { key: "strut_angle_ok", label: "Strut angle meets minimum (theta >= 25 deg)", value: r.strutAngleOk, unit: null, cite: [CITE_STRUT_ANGLE] },
    { key: "design_shear_kips", label: "Factored design shear Vu", value: roundTo(r.designShearKips, 2), unit: "kip", cite: [CITE_STATICS] },
    { key: "max_shear_capacity_kips", label: "Maximum deep-beam shear strength phi * 10 * sqrt(f'c) * bw * d", value: roundTo(r.maxShearCapacityKips, 2), unit: "kip", cite: [CITE_SHEAR_CAP] },
    { key: "shear_cap_dc", label: "Deep-beam shear cap D/C ratio", value: roundTo(r.shearCapDc, 3), unit: "ratio", cite: [CITE_SHEAR_CAP] },
    { key: "shear_cap_ok", label: "Factored shear within §9.9.2.1 cap", value: r.shearCapOk, unit: null, cite: [CITE_SHEAR_CAP] },
    { key: "diagonal_strut_force_kips", label: "Diagonal strut compression force Fu,strut", value: roundTo(r.diagonalStrutForceKips, 2), unit: "kip", cite: [CITE_STATICS] },
    { key: "tension_tie_force_kips", label: "Bottom tension tie force Fu,tie", value: roundTo(r.tensionTieForceKips, 2), unit: "kip", cite: [CITE_STATICS] },
    { key: "top_strut_force_kips", label: "Top horizontal compression force Fu,top", value: roundTo(r.topStrutForceKips, 2), unit: "kip", cite: [CITE_STATICS] },
    { key: "vertical_steel_ratio", label: "Distributed vertical web steel ratio rho_v", value: roundTo(r.verticalSteelRatio, 5), unit: "1", cite: [CITE_CRACK_GRID] },
    { key: "horizontal_steel_ratio", label: "Distributed horizontal web steel ratio rho_h", value: roundTo(r.horizontalSteelRatio, 5), unit: "1", cite: [CITE_CRACK_GRID] },
    { key: "max_grid_spacing_in", label: "Maximum crack-control spacing min(d/5, 12 in)", value: roundTo(r.maxGridSpacingIn, 2), unit: "in", cite: [CITE_CRACK_GRID] },
    { key: "crack_control_ok", label: "Distributed crack-control grid meets §9.9.3.1 & §23.5", value: r.crackControlOk, unit: null, cite: [CITE_CRACK_GRID] },
    {
      key: "crack_control_dc",
      label: "Crack-control grid governing D/C ratio",
      value: r.crackControlDc !== null ? roundTo(r.crackControlDc, 3) : null,
      unit: r.crackControlDc !== null ? "ratio" : null,
      cite: [CITE_CRACK_GRID],
    },
    { key: "beta_s", label: "Bottle-shaped strut efficiency factor beta_s", value: roundTo(r.betaS, 3), unit: "1", cite: [CITE_STRUT_STRENGTH] },
    { key: "ccc_fce_psi", label: "CCC nodal effective concrete strength fce", value: roundTo(r.cccFcePsi, 1), unit: "psi", cite: [CITE_NODAL_ZONE] },
    { key: "cct_fce_psi", label: "CCT nodal effective concrete strength fce", value: roundTo(r.cctFcePsi, 1), unit: "psi", cite: [CITE_NODAL_ZONE] },
    { key: "strut_fce_psi", label: "Diagonal strut effective concrete strength fce", value: roundTo(r.strutFcePsi, 1), unit: "psi", cite: [CITE_STRUT_STRENGTH] },
    { key: "ccc_strut_width_in", label: "Inclined strut width at top CCC node ws,top", value: roundTo(r.cccNode.strutWidthIn, 2), unit: "in", cite: [CITE_NODAL_ZONE] },
    { key: "cct_strut_width_in", label: "Inclined strut width at bottom CCT node ws,bot", value: roundTo(r.cctNode.strutWidthIn, 2), unit: "in", cite: [CITE_NODAL_ZONE] },
    { key: "controlling_strut_width_in", label: "Controlling diagonal strut width min(ws,top, ws,bot)", value: roundTo(r.controllingStrutWidthIn, 2), unit: "in", cite: [CITE_STRUT_STRENGTH] },
    { key: "ccc_node_dc", label: "Top CCC nodal zone governing D/C ratio", value: roundTo(r.cccNode.governingDc, 3), unit: "ratio", cite: [CITE_NODAL_ZONE] },
    { key: "ccc_node_ok", label: "Top CCC nodal zone passes all face checks", value: r.cccNode.ok, unit: null, cite: [CITE_NODAL_ZONE] },
    { key: "cct_node_dc", label: "Bottom CCT nodal zone governing D/C ratio", value: roundTo(r.cctNode.governingDc, 3), unit: "ratio", cite: [CITE_NODAL_ZONE] },
    { key: "cct_node_ok", label: "Bottom CCT nodal zone passes all face checks", value: r.cctNode.ok, unit: null, cite: [CITE_NODAL_ZONE] },
    { key: "diagonal_strut_capacity_kips", label: "Diagonal bottle-shaped strut design capacity phi * Fns", value: roundTo(r.diagonalStrutCapacityKips, 2), unit: "kip", cite: [CITE_STRUT_STRENGTH] },
    { key: "diagonal_strut_dc", label: "Diagonal bottle-shaped strut D/C ratio", value: roundTo(r.diagonalStrutDc, 3), unit: "ratio", cite: [CITE_STRUT_STRENGTH] },
    { key: "diagonal_strut_ok", label: "Diagonal bottle-shaped strut passes", value: r.diagonalStrutOk, unit: null, cite: [CITE_STRUT_STRENGTH] },
    { key: "required_tie_area_sq_in", label: "Required bottom tie steel area As,req", value: roundTo(r.requiredTieAreaIn2, 2), unit: "in2", cite: [CITE_TIE_STRENGTH] },
    { key: "provided_tie_area_sq_in", label: "Evaluated bottom tie steel area As,prov", value: roundTo(r.providedTieAreaIn2, 2), unit: "in2", cite: [CITE_TIE_STRENGTH] },
    { key: "tie_capacity_kips", label: "Bottom tension tie design strength phi * Fnt", value: roundTo(r.tieCapacityKips, 2), unit: "kip", cite: [CITE_TIE_STRENGTH] },
    { key: "tension_tie_dc", label: "Bottom tension tie D/C ratio", value: roundTo(r.tensionTieDc, 3), unit: "ratio", cite: [CITE_TIE_STRENGTH] },
    { key: "tension_tie_ok", label: "Bottom tension tie passes", value: r.tensionTieOk, unit: null, cite: [CITE_TIE_STRENGTH] },
    { key: "anchorage_available_in", label: "Available tie anchorage length beyond extended nodal zone", value: roundTo(r.anchorageAvailableIn, 2), unit: "in", cite: [CITE_TIE_ANCHORAGE] },
    { key: "straight_development_in", label: "Straight tension bar development length ld", value: roundTo(r.straightDevelopmentIn, 2), unit: "in", cite: [CITE_TIE_ANCHORAGE] },
    { key: "hook_psi_r", label: "Hook confinement factor", value: r.hookPsiR, unit: "1", cite: [CITE_TIE_ANCHORAGE] },
    { key: "hook_psi_o", label: "Hook location factor", value: r.hookPsiO, unit: "1", cite: [CITE_TIE_ANCHORAGE] },
    { key: "hook_development_in", label: "Standard 90-degree hook development length ldh (§25.4.3)", value: roundTo(r.hookDevelopmentIn, 2), unit: "in", cite: [CITE_TIE_ANCHORAGE] },
    { key: "hooks_required", label: "Standard 90-degree hooks or headed bars required at support", value: r.hooksRequired, unit: null, cite: [CITE_TIE_ANCHORAGE] },
    { key: "hook_anchorage_ok", label: "Available anchorage length satisfies standard 90-degree hook ldh", value: r.hookAnchorageOk, unit: null, cite: [CITE_TIE_ANCHORAGE] },
    { key: "anchorage_mode", label: "Bottom tie anchorage detailing requirement", value: r.anchorageMode, unit: null, cite: [CITE_TIE_ANCHORAGE] },
    { key: "governing_check", label: "Governing STM check", value: r.governingCheck, unit: null, cite: [CITE_SHEAR_CAP, CITE_STRUT_ANGLE, CITE_NODAL_ZONE, CITE_STRUT_STRENGTH, CITE_TIE_STRENGTH, CITE_TIE_ANCHORAGE, CITE_CRACK_GRID] },
    { key: "governing_dc", label: "Governing D/C ratio", value: roundTo(r.governingDc, 3), unit: "ratio", cite: [CITE_SHEAR_CAP, CITE_STRUT_ANGLE, CITE_NODAL_ZONE, CITE_STRUT_STRENGTH, CITE_TIE_STRENGTH, CITE_TIE_ANCHORAGE, CITE_CRACK_GRID] },
    { key: "overall_pass", label: "All deep-beam STM checks satisfied", value: r.overallPass, unit: null, cite: [CITE_SHEAR_CAP, CITE_STRUT_ANGLE, CITE_NODAL_ZONE, CITE_STRUT_STRENGTH, CITE_TIE_STRENGTH, CITE_CRACK_GRID] },
    { key: "status", label: "Governing deep-beam STM status", value: r.status, unit: null, cite: [CITE_SHEAR_CAP, CITE_STRUT_ANGLE, CITE_NODAL_ZONE, CITE_STRUT_STRENGTH, CITE_TIE_STRENGTH, CITE_CRACK_GRID] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Deep-beam geometry & classification (§9.9.1.1)",
      detail: `bw = ${r.widthIn} in, h = ${r.depthIn} in, d = ${roundTo(r.effectiveDepthIn, 2)} in, ln = ${roundTo(r.clearSpanIn, 2)} in (ln/h = ${roundTo(r.clearSpanToDepthRatio, 2)}), governing shear span a = ${roundTo(r.governingShearSpanIn, 2)} in (a/h = ${roundTo(r.shearSpanToDepthRatio, 2)}, clear face distance = ${roundTo(r.clearShearSpanIn, 2)} in) -> ${r.isDeepBeam ? "Deep beam (Ch. 23 STM required)" : "Slender span (STM permitted; sectional beam check also applicable)"}`,
      cite: [CITE_DEEP_BEAM_DEF],
    },
    {
      label: "Maximum deep-beam shear check (§9.9.2.1)",
      detail: `Vu = ${roundTo(r.designShearKips, 2)} kip (self-weight shear = ${roundTo(r.selfWeightShearKips, 2)} kip) vs phi*Vn,max = 0.75 * 10 * sqrt(${r.fcPsi}) * ${r.widthIn} * ${roundTo(r.effectiveDepthIn, 2)} / 1000 = ${roundTo(r.maxShearCapacityKips, 2)} kip -> DC = ${roundTo(r.shearCapDc, 3)} (${r.shearCapOk ? "OK" : "FAIL"})`,
      cite: [CITE_SHEAR_CAP],
    },
    {
      label: "Strut-and-tie truss geometry & angle (§23.2.7)",
      detail: `ws = ${roundTo(r.topNodeHeightIn, 2)} in (${r.topNodeHeightSource}), wt = ${roundTo(r.tieWidthIn, 2)} in, jd = ${roundTo(r.leverArmIn, 2)} in, left/right = ${roundTo(r.sides.left.strutAngleDeg, 2)}/${roundTo(r.sides.right.strutAngleDeg, 2)} deg -> minimum theta = ${roundTo(r.strutAngleDeg, 2)} deg ${r.strutAngleOk ? ">= 25.0 deg (OK)" : "< 25.0 deg (FAIL)"}; Fu,strut = ${roundTo(r.diagonalStrutForceKips, 2)} kip, Fu,tie = Fu,top = ${roundTo(r.tensionTieForceKips, 2)} kip`,
      cite: [CITE_STRUT_ANGLE, CITE_STATICS],
    },
    {
      label: "Crack-control grid (§9.9.3.1 & §23.5) & beta_s",
      detail: `rho_v = ${roundTo(r.verticalSteelRatio, 5)}, rho_h = ${roundTo(r.horizontalSteelRatio, 5)} (min 0.0025); sv = ${r.verticalSpacingIn ?? "none"} in, sh = ${r.horizontalSpacingIn ?? "none"} in (max ${roundTo(r.maxGridSpacingIn, 2)} in) -> ${r.crackControlOk ? "Satisfied (beta_s = 0.75)" : `Not satisfied (beta_s = ${roundTo(r.betaS, 2)})`}`,
      cite: [CITE_CRACK_GRID, CITE_STRUT_STRENGTH],
    },
    {
      label: "CCC & CCT nodal zone face checks (Table 23.9.2)",
      detail: `CCC (beta_n=1.0, fce=${roundTo(r.cccFcePsi, 0)} psi): brg DC=${roundTo(r.cccNode.bearingDc, 3)}, back DC=${roundTo(r.cccNode.backDc, 3)}, strut DC=${roundTo(r.cccNode.strutDc, 3)} (ws,top=${roundTo(r.cccNode.strutWidthIn, 2)} in); CCT (beta_n=0.80, fce=${roundTo(r.cctFcePsi, 0)} psi): brg DC=${roundTo(r.cctNode.bearingDc, 3)}, back DC=${roundTo(r.cctNode.backDc, 3)}, strut DC=${roundTo(r.cctNode.strutDc, 3)} (ws,bot=${roundTo(r.cctNode.strutWidthIn, 2)} in)`,
      cite: [CITE_NODAL_ZONE],
    },
    {
      label: "Diagonal bottle-shaped strut check (Table 23.4.3)",
      detail: `fce,strut = ${roundTo(r.strutFcePsi, 0)} psi (beta_s = ${roundTo(r.betaS, 2)}), controlling width min(ws,top, ws,bot) = ${roundTo(r.controllingStrutWidthIn, 2)} in (${r.controllingStrutEnd}) -> phi*Fns = ${roundTo(r.diagonalStrutCapacityKips, 2)} kip vs Fu,strut = ${roundTo(r.diagonalStrutForceKips, 2)} kip (DC = ${roundTo(r.diagonalStrutDc, 3)} ${r.diagonalStrutOk ? "OK" : "FAIL"})`,
      cite: [CITE_STRUT_STRENGTH],
    },
    {
      label: "Bottom tension tie & anchorage (§23.7, §23.8, §25.4.3)",
      detail: `As,req = ${roundTo(r.requiredTieAreaIn2, 2)} in2 vs As,prov = ${roundTo(r.providedTieAreaIn2, 2)} in2 (${r.tieSteelBasis}; suggested ${r.suggestedTieLayout}) -> phi*Fnt = ${roundTo(r.tieCapacityKips, 2)} kip (DC = ${roundTo(r.tensionTieDc, 3)}); l_avail = ${roundTo(r.anchorageAvailableIn, 2)} in vs ld(${r.tieBarSize}) = ${roundTo(r.straightDevelopmentIn, 2)} in and ldh (psi_r=${r.hookPsiR}, psi_o=${r.hookPsiO}, psi_c=${roundTo(r.hookPsiC, 3)}) = ${roundTo(r.hookDevelopmentIn, 2)} in (${r.anchorageMode})`,
      cite: [CITE_TIE_STRENGTH, CITE_TIE_ANCHORAGE],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (!r.isDeepBeam) {
    issues.push({
      severity: "warning",
      message: `Span proportions (ln/h = ${roundTo(r.clearSpanToDepthRatio, 2)} > 4.0 and a/h = ${roundTo(r.shearSpanToDepthRatio, 2)} > 2.0) fall outside ACI 318-19 §9.9.1.1 deep-beam thresholds; verify sectional beam flexure and shear provisions in addition to STM.`,
      cite: [CITE_DEEP_BEAM_DEF],
    });
  }
  if (!r.shearCapOk) {
    issues.push({
      severity: "error",
      message: `Deep-beam maximum shear FAIL (ACI 318-19 §9.9.2.1): Vu = ${roundTo(r.designShearKips, 2)} kip exceeds phi*10*sqrt(f'c)*bw*d = ${roundTo(r.maxShearCapacityKips, 2)} kip (DC = ${roundTo(r.shearCapDc, 3)}). Increase bw, h, or f'c.`,
      cite: [CITE_SHEAR_CAP],
    });
  }
  if (!r.strutAngleOk) {
    issues.push({
      severity: "error",
      message: `Minimum strut angle FAIL (ACI 318-19 §23.2.7): diagonal strut angle theta = ${roundTo(r.strutAngleDeg, 2)} deg is below the 25.0 deg minimum. Increase beam depth h or add intermediate vertical ties.`,
      cite: [CITE_STRUT_ANGLE],
    });
  }
  if (!r.cccNode.ok) {
    issues.push({
      severity: "error",
      message: `Top CCC nodal zone FAIL (ACI 318-19 Table 23.9.2): governing DC = ${roundTo(r.cccNode.governingDc, 3)} (bearing ${roundTo(r.cccNode.bearingDc, 3)}, back ${roundTo(r.cccNode.backDc, 3)}, strut face ${roundTo(r.cccNode.strutDc, 3)}). Increase load bearing length, ws, bw, or f'c.`,
      cite: [CITE_NODAL_ZONE],
    });
  }
  if (!r.cctNode.ok) {
    issues.push({
      severity: "error",
      message: `Bottom CCT nodal zone FAIL (ACI 318-19 Table 23.9.2): governing DC = ${roundTo(r.cctNode.governingDc, 3)} (bearing ${roundTo(r.cctNode.bearingDc, 3)}, back ${roundTo(r.cctNode.backDc, 3)}, strut face ${roundTo(r.cctNode.strutDc, 3)}). Increase support bearing length, tie centroid depth yt, bw, or f'c.`,
      cite: [CITE_NODAL_ZONE],
    });
  }
  if (!r.crackControlOk) {
    issues.push({
      severity: "error",
      message: `Minimum distributed crack-control grid FAIL (ACI 318-19 §9.9.3.1 & §23.5): rho_v = ${roundTo(r.verticalSteelRatio, 5)}, rho_h = ${roundTo(r.horizontalSteelRatio, 5)} (min 0.0025 each), spacings sv = ${r.verticalSpacingIn ?? "none"} in, sh = ${r.horizontalSpacingIn ?? "none"} in (max ${roundTo(r.maxGridSpacingIn, 2)} in). Bottle-shaped strut factor drops to beta_s = ${roundTo(r.betaS, 2)}.`,
      cite: [CITE_CRACK_GRID, CITE_STRUT_STRENGTH],
    });
  }
  if (!r.diagonalStrutOk) {
    issues.push({
      severity: "error",
      message: `Diagonal bottle-shaped strut FAIL (ACI 318-19 Table 23.4.3): Fu,strut = ${roundTo(r.diagonalStrutForceKips, 2)} kip exceeds phi*Fns = ${roundTo(r.diagonalStrutCapacityKips, 2)} kip (DC = ${roundTo(r.diagonalStrutDc, 3)}, beta_s = ${roundTo(r.betaS, 2)}, ws,ctrl = ${roundTo(r.controllingStrutWidthIn, 2)} in).`,
      cite: [CITE_STRUT_STRENGTH],
    });
  }
  if (!r.tensionTieOk) {
    issues.push({
      severity: "error",
      message: `Bottom tension tie FAIL (ACI 318-19 §23.7): As,req = ${roundTo(r.requiredTieAreaIn2, 2)} in2 exceeds provided As,prov = ${roundTo(r.providedTieAreaIn2, 2)} in2 (DC = ${roundTo(r.tensionTieDc, 3)}; suggested layout: ${r.suggestedTieLayout}).`,
      cite: [CITE_TIE_STRENGTH],
    });
  }
  if (r.anchorageMode === "headed_bars_or_overhang_required") {
    issues.push({
      severity: "error",
      message: `Tie anchorage FAIL (ACI 318-19 §23.8.2 & §25.4.3): available length beyond extended nodal zone l_avail = ${roundTo(r.anchorageAvailableIn, 2)} in is less than standard 90-degree hook ldh(${r.tieBarSize}) = ${roundTo(r.hookDevelopmentIn, 2)} in. Detail ASTM A970 headed bars (§25.4.4), mechanical anchor plates, smaller tie bars, or additional support overhang.`,
      cite: [CITE_TIE_ANCHORAGE],
    });
  } else if (r.anchorageMode === "hooks_required_ok") {
    issues.push({
      severity: "info",
      message: `Tie anchorage (ACI 318-19 §23.8.2 & §25.4.3): straight ld(${r.tieBarSize}) = ${roundTo(r.straightDevelopmentIn, 2)} in exceeds l_avail = ${roundTo(r.anchorageAvailableIn, 2)} in, so standard 90-degree hooks (ldh = ${roundTo(r.hookDevelopmentIn, 2)} in <= l_avail) or headed bars are required at supports.`,
      cite: [CITE_TIE_ANCHORAGE],
    });
  }
  issues.push({ severity: "info", message: DEEP_BEAM_STM_SCOPE_NOTE, cite: [CITE_NODAL_ZONE, CITE_STRUT_STRENGTH] });
  issues.push({ severity: "info", message: DEEP_BEAM_STM_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const DEEP_BEAM_STM_EXAMPLE: DeepBeamStmInput = {
  mark: "TG-1",
  width_in: 24,
  depth_in: 72,
  clear_span_in: 102,
  center_span_in: 120,
  shear_span_in: 60,
  load_configuration: "single_point",
  load_bearing_length_in: 24,
  support_bearing_length_in: 18,
  tie_centroid_from_bottom_in: 6,
  top_node_height_in: 12,
  fc_psi: 5000,
  fy_psi: 60000,
  lambda_concrete: 1.0,
  factored_point_load_kips: 600,
  vertical_bar_size: "#5",
  vertical_legs: 2,
  vertical_spacing_in: 10,
  horizontal_bar_size: "#5",
  horizontal_legs: 2,
  horizontal_spacing_in: 10,
  provided_tie_area_in2: 12.0,
  tie_bar_size: "#9",
  support_overhang_in: 24,
  end_cover_in: 2,
};

export const DEEP_BEAM_STM_CALC = defineCalc({
  id: DEEP_BEAM_STM_CALC_ID,
  version: DEEP_BEAM_STM_CALC_VERSION,
  domain: "struct",
  title: "ACI 318-19 Chapter 23 Strut-and-Tie Deep Beam & Transfer Girder Design",
  summary:
    "Reinforced concrete deep beam and transfer girder strut-and-tie design per ACI 318-19 Chapter 23 and §9.9: deep-beam classification (§9.9.1.1), maximum shear limit (§9.9.2.1), minimum strut angle theta >= 25 deg (§23.2.7), CCC and CCT nodal zone face checks (Table 23.9.2), bottle-shaped diagonal strut strength with beta_s = 0.75 vs 0.40 (§23.5 / Table 23.4.3), bottom tension tie reinforcement (§23.7), and support anchorage vs §25.4.3 standard 90-degree hook development length ldh.",
  codeFamily: null,
  needsModel: false,
  input: deepBeamStmInputSchema,
  example: DEEP_BEAM_STM_EXAMPLE,
  references: DEEP_BEAM_STM_REFERENCES,
  run: (input) => runDeepBeamStm(input),
});
