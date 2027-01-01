// SPDX-License-Identifier: Apache-2.0
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

/**
 * Pack-decoupled script-kit helpers for ACI 318-19 §16.5 Concrete Corbel & Bracket
 * Design (`struct.rc_corbel_bracket`). Imports zero pack modules: validates options
 * upfront with `assertKnownOptions`, runs `ctx.calc({ calc: "struct.rc_corbel_bracket", inputs })`,
 * and builds flat scalar sheet-block options for `documents.placeCalcBlock`.
 */

const RC_CORBEL_BRACKET_TEMPLATE_ID = "struct.rc_corbel_bracket" as const;

export type RcCorbelBarSize = "#3" | "#4" | "#5" | "#6" | "#7" | "#8" | "#9" | "#10" | "#11" | "#14" | "#18";
export type RcCorbelConcreteType = "normalweight" | "sand_lightweight" | "all_lightweight";
export type RcCorbelInterfaceCondition = "monolithic" | "roughened_cold_joint" | "unroughened_cold_joint";
export type RcCorbelGoverningAscCriterion = "flexure_plus_tension" | "shear_friction_plus_tension" | "minimum_steel";
export type RcCorbelStatus = "PASS" | "FAIL" | "REQUIRED AREA";

export interface RcCorbelBracketSpec {
  readonly mark?: string;
  readonly width_in: number;
  readonly depth_at_face_in: number;
  readonly effective_depth_in?: number;
  readonly cover_to_tie_centroid_in?: number;
  readonly depth_at_outer_bearing_in: number;
  readonly shear_span_in: number;
  readonly bearing_plate_width_in: number;
  readonly bearing_plate_length_in: number;
  readonly confinement_area_in2?: number;
  readonly fc_psi: number;
  readonly fy_psi: number;
  readonly concrete_type?: RcCorbelConcreteType;
  readonly interface_condition?: RcCorbelInterfaceCondition;
  readonly vu_kips: number;
  readonly nuc_kips?: number;
  readonly special_provisions_prevent_tension?: boolean;
  readonly provided_asc_in2?: number;
  readonly provided_ah_in2?: number;
  readonly primary_bar_size?: RcCorbelBarSize;
  readonly design_criteria_source?: string;
}

export interface RcCorbelBracketBlockSpec extends RcCorbelBracketSpec {
  readonly title?: string;
}

export interface RcCorbelBracketDetail {
  readonly status: RcCorbelStatus;
  readonly overallPass: boolean;
  readonly failedChecks: readonly string[];
  readonly mark: string | null;
  readonly widthIn: number;
  readonly depthAtFaceIn: number;
  readonly effectiveDepthIn: number;
  readonly coverToCentroidIn: number;
  readonly depthAtOuterBearingIn: number;
  readonly outerDepthMinIn: number;
  readonly shearSpanIn: number;
  readonly avOverD: number;
  readonly bearingPlateWidthIn: number;
  readonly bearingPlateLengthIn: number;
  readonly bearingAreaIn2: number;
  readonly confinementAreaIn2: number | null;
  readonly bearingConfinementFactor: number;
  readonly fcPsi: number;
  readonly fyPsi: number;
  readonly fyShearFrictionPsi: number;
  readonly fyShearFrictionCapped: boolean;
  readonly concreteType: RcCorbelConcreteType;
  readonly interfaceCondition: RcCorbelInterfaceCondition;
  readonly lambda: number;
  readonly muFriction: number;
  readonly phiCorbel: number;
  readonly phiBearing: number;
  readonly vuKips: number;
  readonly nucInputKips: number;
  readonly nucMinRequiredKips: number;
  readonly nucDesignKips: number;
  readonly nucMinGoverned: boolean;
  readonly specialProvisionsPreventTension: boolean;
  readonly muFactoredInKips: number;
  readonly shearCapStressPsi: number;
  readonly shearCapRule: string;
  readonly vnMaxKips: number;
  readonly phiVnMaxKips: number;
  readonly shearCapUtilization: number;
  readonly avfIn2: number;
  readonly anIn2: number;
  readonly afIn2: number | null;
  readonly flexureSectionOk: boolean;
  readonly ascMinIn2: number;
  readonly ascFlexPlusTensionIn2: number | null;
  readonly ascShearFrictionPlusTensionIn2: number;
  readonly ascReqIn2: number;
  readonly ascGoverning: RcCorbelGoverningAscCriterion;
  readonly providedAscIn2: number | null;
  readonly ascAutoRecommended: boolean;
  readonly primarySteelUtilization: number | null;
  readonly recommendedPrimaryBars: string;
  readonly ahReqIn2: number;
  readonly stirrupZoneDepthIn: number;
  readonly providedAhIn2: number | null;
  readonly ahAutoRecommended: boolean;
  readonly stirrupSteelUtilization: number | null;
  readonly recommendedStirrups: string;
  readonly bnKips: number;
  readonly phiBnKips: number;
  readonly bearingStressAppliedPsi: number;
  readonly bearingStressCapacityPsi: number;
  readonly bearingUtilization: number;
  readonly primaryBarSizeForLd: RcCorbelBarSize;
  readonly developmentLengthStraightIn: number;
  readonly developmentLengthTopBarIn: number;
  readonly frontAnchorageNote: string;
  readonly rearDevelopmentNote: string;
  readonly avOverDOk: boolean;
  readonly outerDepthOk: boolean;
  readonly nucLimitOk: boolean;
  readonly shearCapOk: boolean;
  readonly bearingOk: boolean;
  readonly primarySteelOk: boolean;
  readonly stirrupSteelOk: boolean;
}

export interface RcCorbelBracketResult {
  readonly calc: "struct.rc_corbel_bracket";
  readonly status: RcCorbelStatus;
  readonly detail: RcCorbelBracketDetail;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface RcCorbelBracketBlockResult {
  readonly template: "struct.rc_corbel_bracket";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const RC_CORBEL_SPEC_OPTIONS = knownOptionKeys<RcCorbelBracketSpec>({
  mark: true,
  width_in: true,
  depth_at_face_in: true,
  effective_depth_in: true,
  cover_to_tie_centroid_in: true,
  depth_at_outer_bearing_in: true,
  shear_span_in: true,
  bearing_plate_width_in: true,
  bearing_plate_length_in: true,
  confinement_area_in2: true,
  fc_psi: true,
  fy_psi: true,
  concrete_type: true,
  interface_condition: true,
  vu_kips: true,
  nuc_kips: true,
  special_provisions_prevent_tension: true,
  provided_asc_in2: true,
  provided_ah_in2: true,
  primary_bar_size: true,
  design_criteria_source: true,
});

const RC_CORBEL_BLOCK_OPTIONS = knownOptionKeys<RcCorbelBracketBlockSpec>({
  mark: true,
  width_in: true,
  depth_at_face_in: true,
  effective_depth_in: true,
  cover_to_tie_centroid_in: true,
  depth_at_outer_bearing_in: true,
  shear_span_in: true,
  bearing_plate_width_in: true,
  bearing_plate_length_in: true,
  confinement_area_in2: true,
  fc_psi: true,
  fy_psi: true,
  concrete_type: true,
  interface_condition: true,
  vu_kips: true,
  nuc_kips: true,
  special_provisions_prevent_tension: true,
  provided_asc_in2: true,
  provided_ah_in2: true,
  primary_bar_size: true,
  design_criteria_source: true,
  title: true,
});

const VALID_CONCRETE_TYPES = new Set<string>(["normalweight", "sand_lightweight", "all_lightweight"]);
const VALID_INTERFACE_CONDITIONS = new Set<string>(["monolithic", "roughened_cold_joint", "unroughened_cold_joint"]);
const VALID_BAR_SIZES = new Set<string>(["#3", "#4", "#5", "#6", "#7", "#8", "#9", "#10", "#11", "#14", "#18"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertPositiveFinite(value: unknown, field: string, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new ScriptRunError(`${label}: ${field} must be a positive finite number.`);
  }
  return value;
}

/**
 * Design and check a reinforced concrete corbel or bracket per ACI 318-19 §16.5,
 * §22.9 shear-friction, and §22.8 bearing strength (`struct.rc_corbel_bracket`).
 * Read-only.
 */
function rcCorbelBracket(ctx: ScriptContext, spec: RcCorbelBracketSpec): RcCorbelBracketResult {
  if (!isRecord(spec)) throw new ScriptRunError("structural.rcCorbelBracket requires a specification object.");
  assertKnownOptions(spec, RC_CORBEL_SPEC_OPTIONS, "structural.rcCorbelBracket");
  const calculation = ctx.calc({ calc: RC_CORBEL_BRACKET_TEMPLATE_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`struct.rc_corbel_bracket did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as RcCorbelBracketDetail;
  return { calc: RC_CORBEL_BRACKET_TEMPLATE_ID, status: detail.status, detail, calculation };
}

/**
 * Build a live `struct.rc_corbel_bracket` ACI 318-19 §16.5 calculation sheet
 * block spec (`{ template, title, options }`) ready to pass directly into
 * `documents.placeCalcBlock(ctx, sheet, block.template, at, { title: block.title, options: block.options })`.
 */
function rcCorbelBracketBlock(spec: RcCorbelBracketBlockSpec): RcCorbelBracketBlockResult {
  if (!isRecord(spec)) throw new ScriptRunError("structural.rcCorbelBracketBlock requires a specification object.");
  assertKnownOptions(spec, RC_CORBEL_BLOCK_OPTIONS, "structural.rcCorbelBracketBlock");

  const label = "structural.rcCorbelBracketBlock";
  const widthIn = assertPositiveFinite(spec.width_in, "width_in", label);
  const depthAtFaceIn = assertPositiveFinite(spec.depth_at_face_in, "depth_at_face_in", label);
  const depthAtOuterIn = assertPositiveFinite(spec.depth_at_outer_bearing_in, "depth_at_outer_bearing_in", label);
  const shearSpanIn = assertPositiveFinite(spec.shear_span_in, "shear_span_in", label);
  const plateWidthIn = assertPositiveFinite(spec.bearing_plate_width_in, "bearing_plate_width_in", label);
  const plateLengthIn = assertPositiveFinite(spec.bearing_plate_length_in, "bearing_plate_length_in", label);
  const fcPsi = assertPositiveFinite(spec.fc_psi, "fc_psi", label);
  const fyPsi = assertPositiveFinite(spec.fy_psi, "fy_psi", label);
  const vuKips = assertPositiveFinite(spec.vu_kips, "vu_kips", label);

  if (spec.effective_depth_in !== undefined && spec.cover_to_tie_centroid_in !== undefined) {
    throw new ScriptRunError(`${label}: provide either effective_depth_in or cover_to_tie_centroid_in, not both.`);
  }
  if (spec.effective_depth_in !== undefined) {
    const d = assertPositiveFinite(spec.effective_depth_in, "effective_depth_in", label);
    if (d >= depthAtFaceIn) throw new ScriptRunError(`${label}: effective_depth_in must be less than depth_at_face_in.`);
  }
  if (spec.cover_to_tie_centroid_in !== undefined) {
    const cover = assertPositiveFinite(spec.cover_to_tie_centroid_in, "cover_to_tie_centroid_in", label);
    if (cover >= depthAtFaceIn) throw new ScriptRunError(`${label}: cover_to_tie_centroid_in must be less than depth_at_face_in.`);
  }
  if (depthAtOuterIn > depthAtFaceIn) {
    throw new ScriptRunError(`${label}: depth_at_outer_bearing_in cannot exceed depth_at_face_in.`);
  }
  if (plateWidthIn > widthIn) {
    throw new ScriptRunError(`${label}: bearing_plate_width_in cannot exceed width_in.`);
  }
  if (spec.confinement_area_in2 !== undefined) {
    const a2 = assertPositiveFinite(spec.confinement_area_in2, "confinement_area_in2", label);
    if (a2 < plateWidthIn * plateLengthIn) {
      throw new ScriptRunError(`${label}: confinement_area_in2 must be at least bearing plate area A1.`);
    }
  }
  if (spec.concrete_type !== undefined && !VALID_CONCRETE_TYPES.has(spec.concrete_type)) {
    throw new ScriptRunError(`${label}: concrete_type must be normalweight, sand_lightweight, or all_lightweight.`);
  }
  if (spec.interface_condition !== undefined && !VALID_INTERFACE_CONDITIONS.has(spec.interface_condition)) {
    throw new ScriptRunError(`${label}: interface_condition must be monolithic, roughened_cold_joint, or unroughened_cold_joint.`);
  }
  if (spec.nuc_kips !== undefined && (typeof spec.nuc_kips !== "number" || !Number.isFinite(spec.nuc_kips) || spec.nuc_kips < 0)) {
    throw new ScriptRunError(`${label}: nuc_kips must be a nonnegative finite number.`);
  }
  if (spec.provided_asc_in2 !== undefined) assertPositiveFinite(spec.provided_asc_in2, "provided_asc_in2", label);
  if (spec.provided_ah_in2 !== undefined) assertPositiveFinite(spec.provided_ah_in2, "provided_ah_in2", label);
  if (spec.primary_bar_size !== undefined && !VALID_BAR_SIZES.has(spec.primary_bar_size)) {
    throw new ScriptRunError(`${label}: primary_bar_size must be a valid ASTM A615 bar size (#3 through #18).`);
  }

  const options: Record<string, string | number | boolean> = {
    width_in: widthIn,
    depth_at_face_in: depthAtFaceIn,
    depth_at_outer_bearing_in: depthAtOuterIn,
    shear_span_in: shearSpanIn,
    bearing_plate_width_in: plateWidthIn,
    bearing_plate_length_in: plateLengthIn,
    fc_psi: fcPsi,
    fy_psi: fyPsi,
    concrete_type: spec.concrete_type ?? "normalweight",
    interface_condition: spec.interface_condition ?? "monolithic",
    vu_kips: vuKips,
    nuc_kips: spec.nuc_kips ?? 0,
    special_provisions_prevent_tension: spec.special_provisions_prevent_tension ?? false,
  };
  const cleanMark = typeof spec.mark === "string" && spec.mark.trim() ? spec.mark.trim() : undefined;
  if (cleanMark !== undefined) options.mark = cleanMark;
  if (spec.effective_depth_in !== undefined) options.effective_depth_in = spec.effective_depth_in;
  if (spec.cover_to_tie_centroid_in !== undefined) options.cover_to_tie_centroid_in = spec.cover_to_tie_centroid_in;
  if (spec.confinement_area_in2 !== undefined) options.confinement_area_in2 = spec.confinement_area_in2;
  if (spec.provided_asc_in2 !== undefined) options.provided_asc_in2 = spec.provided_asc_in2;
  if (spec.provided_ah_in2 !== undefined) options.provided_ah_in2 = spec.provided_ah_in2;
  if (spec.primary_bar_size !== undefined) options.primary_bar_size = spec.primary_bar_size;
  if (typeof spec.design_criteria_source === "string" && spec.design_criteria_source.trim()) {
    options.design_criteria_source = spec.design_criteria_source.trim();
  }

  const resolvedTitle =
    typeof spec.title === "string" && spec.title.trim()
      ? spec.title.trim()
      : cleanMark
        ? `ACI 318-19 RC CORBEL DESIGN - ${cleanMark.toUpperCase()}`
        : "ACI 318-19 RC CORBEL & BRACKET DESIGN";

  return { template: RC_CORBEL_BRACKET_TEMPLATE_ID, title: resolvedTitle, options };
}

export const rcCorbelBracketKit = Object.freeze({ rcCorbelBracket, rcCorbelBracketBlock });
