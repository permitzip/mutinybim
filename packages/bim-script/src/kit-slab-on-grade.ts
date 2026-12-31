// SPDX-License-Identifier: Apache-2.0
import type { RunResult } from "@permitzip/bim-calc";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

/**
 * `structural.slabOnGradeDesign` and `structural.slabOnGradeDesignBlock`:
 * ACI 360R-10 / PCA / Westergaard industrial concrete slab-on-grade thickness,
 * concentrated forklift axle and rack post flexural stress, dowel joint load
 * transfer, uniform aisle hogging stress, ACI 318-19 §22.6.5 two-way punching
 * shear, and ACI 360R §6.2 subgrade drag temperature/shrinkage reinforcement.
 *
 * Strictly pack-decoupled: invokes registered calc `struct.slab_on_grade_design`
 * via `ctx.calc` and emits flat scalar `CalcBlockSpec` options compatible with
 * `CALC_SHEET_POINT` (`struct.slab_on_grade_design`) and `documents.placeCalcBlock`.
 */

export const SLAB_ON_GRADE_DESIGN_CALC_ID = "struct.slab_on_grade_design" as const;

export type SlabOnGradeLoadPosition = "interior" | "edge" | "corner" | "interior_and_edge";
export type SlabOnGradeGoverningCase = "interior" | "edge" | "corner" | "uniform_aisle";
export type SlabOnGradeComplianceStatus = "pass" | "fail";

/** Inputs for `structural.slabOnGradeDesign` (ACI 360R-10 / PCA / Westergaard / ACI 318-19). */
export interface SlabOnGradeDesignSpec {
  /** Optional slab designation/mark for reporting (e.g. `"SOG-1"`). */
  readonly mark?: string;
  /** Optional geotechnical or structural criteria basis note. */
  readonly basis?: string;
  /** Trial slab thickness h (in, 0 < h <= 48). */
  readonly thickness_in: number;
  /** Concrete 28-day compressive strength f'c (psi, 2500–12000). */
  readonly fc_psi: number;
  /** Concrete modulus of rupture fr (psi); defaults to 9.0 * sqrt(f'c) per ACI 360R / PCA. */
  readonly modulus_of_rupture_psi?: number;
  /** Flexural fatigue safety factor SF (1.0–4.0, default 2.0 for unlimited forklift repetitions). */
  readonly safety_factor?: number;
  /** Modulus of subgrade reaction k (pci = lb/in³, 25–1000). */
  readonly subgrade_modulus_pci: number;
  /** Concrete Poisson's ratio nu (0.10–0.30, default 0.15). */
  readonly poisson_ratio?: number;
  /** Concrete unit weight (pcf, 90–165, default 150) for slab self-weight in subgrade drag. */
  readonly concrete_unit_weight_pcf?: number;
  /** Lightweight concrete modification factor lambda for punching shear (0.75–1.0, default 1.0). */
  readonly lambda_concrete?: number;
  /** Single wheel or rack post service concentrated load P (lb, > 0). */
  readonly wheel_load_lb: number;
  /** Tire imprint or circular contact area Ac (in²); provide either this or plate_length_in + plate_width_in. */
  readonly contact_area_in2?: number;
  /** Rectangular rack post baseplate length (in); pair with plate_width_in. */
  readonly plate_length_in?: number;
  /** Rectangular rack post baseplate width (in); pair with plate_length_in. */
  readonly plate_width_in?: number;
  /** Load position checked: `"interior"`, `"edge"`, `"corner"`, or `"interior_and_edge"` (default). */
  readonly load_position?: SlabOnGradeLoadPosition;
  /** Joint load transfer fraction LT (0–0.5, default 0.25 for doweled / aggregate interlock). */
  readonly load_transfer_factor?: number;
  /** Center-to-center spacing to adjacent wheel or rack post S_wheel (in); boosts stress when < 3l. */
  readonly wheel_spacing_in?: number;
  /** Optional uniform aisle/storage load w (psf, default 0) for Rice/Hetenyi negative-moment check. */
  readonly uniform_load_psf?: number;
  /** Effective punching shear depth d (in, < thickness_in); defaults to 0.75 * thickness_in. */
  readonly effective_depth_in?: number;
  /** Live-load factor for factored punching demand Vu (1.0–2.5, default 1.6). */
  readonly load_factor_punching?: number;
  /** Control/free joint spacing L_joint (ft); defaults to 24h (2*h ft) and checked against PCA 36h (3*h ft). */
  readonly joint_spacing_ft?: number;
  /** Subgrade friction factor mu (0.5–3.0, default 1.5 for granular subbase) per ACI 360R §6.2. */
  readonly subgrade_friction_factor?: number;
  /** Temperature/shrinkage steel yield strength fy (ksi, 40–80, default 60; fs = 0.75*fy). */
  readonly steel_fy_ksi?: number;
}

/** Inputs for `structural.slabOnGradeDesignBlock`: calc inputs plus optional sheet block title. */
export interface SlabOnGradeDesignBlockSpec extends SlabOnGradeDesignSpec {
  /** Optional explicit sheet block title override. */
  readonly title?: string;
}

/** Structured detail returned by `struct.slab_on_grade_design`. */
export interface SlabOnGradeDesignDetail {
  readonly mark: string | null;
  readonly basis: string | null;
  readonly status: SlabOnGradeComplianceStatus;
  readonly failedChecks: readonly string[];
  readonly thicknessIn: number;
  readonly fcPsi: number;
  readonly modulusOfRupturePsi: number;
  readonly modulusOfRuptureDefaulted: boolean;
  readonly safetyFactor: number;
  readonly allowableStressPsi: number;
  readonly subgradeModulusPci: number;
  readonly poissonRatio: number;
  readonly concreteUnitWeightPcf: number;
  readonly lambdaConcrete: number;
  readonly concreteModulusPsi: number;
  readonly radiusOfRelativeStiffnessIn: number;
  readonly wheelLoadLb: number;
  readonly contactGeometry: "circular" | "rectangular";
  readonly contactAreaInSq: number;
  readonly plateLengthIn: number | null;
  readonly plateWidthIn: number | null;
  readonly contactRadiusIn: number;
  readonly modifiedRadiusIn: number;
  readonly loadPosition: SlabOnGradeLoadPosition;
  readonly loadTransferFactor: number;
  readonly wheelSpacingIn: number | null;
  readonly dualWheelFactor: number;
  readonly interiorStressPsi: number;
  readonly edgeFreeStressPsi: number;
  readonly edgeStressPsi: number;
  readonly cornerStressPsi: number;
  readonly uniformLoadPsf: number;
  readonly hetenyiLambdaPerIn: number;
  readonly uniformAisleMomentInLbPerIn: number;
  readonly uniformAisleStressPsi: number;
  readonly governingFlexuralStressPsi: number;
  readonly governingLoadCase: SlabOnGradeGoverningCase;
  readonly flexuralDcr: number;
  readonly flexureOk: boolean;
  readonly effectiveDepthIn: number;
  readonly punchingPerimeterIn: number;
  readonly aspectRatioBeta: number;
  readonly punchingCoeff: number;
  readonly loadFactorPunching: number;
  readonly factoredPunchingLoadLb: number;
  readonly punchingCapacityLb: number;
  readonly punchingDcr: number;
  readonly punchingOk: boolean;
  readonly governingDcr: number;
  readonly recommendedThicknessIn: number | null;
  readonly slabSelfWeightPsf: number;
  readonly jointSpacingFt: number;
  readonly jointSpacingDefaulted: boolean;
  readonly minRecommendedJointSpacingFt: number;
  readonly maxUnreinforcedJointSpacingFt: number;
  readonly jointSpacingUnreinforcedOk: boolean;
  readonly subgradeFrictionFactor: number;
  readonly steelFyKsi: number;
  readonly steelAllowableStressPsi: number;
  readonly subgradeDragSteelInSqPerFt: number;
  readonly subgradeDragSteelRatio: number;
}

/** Result returned by `structural.slabOnGradeDesign`. */
export interface SlabOnGradeDesignResult {
  readonly calc: "struct.slab_on_grade_design";
  readonly status: SlabOnGradeComplianceStatus;
  readonly detail: SlabOnGradeDesignDetail;
  readonly calculation: RunResult;
}

/** Live calculation sheet block payload ready for `documents.placeCalcBlock`. */
export interface SlabOnGradeDesignBlockResult {
  readonly template: "struct.slab_on_grade_design";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number>>;
}

const SLAB_ON_GRADE_SPEC_OPTIONS = knownOptionKeys<SlabOnGradeDesignSpec>({
  mark: true,
  basis: true,
  thickness_in: true,
  fc_psi: true,
  modulus_of_rupture_psi: true,
  safety_factor: true,
  subgrade_modulus_pci: true,
  poisson_ratio: true,
  concrete_unit_weight_pcf: true,
  lambda_concrete: true,
  wheel_load_lb: true,
  contact_area_in2: true,
  plate_length_in: true,
  plate_width_in: true,
  load_position: true,
  load_transfer_factor: true,
  wheel_spacing_in: true,
  uniform_load_psf: true,
  effective_depth_in: true,
  load_factor_punching: true,
  joint_spacing_ft: true,
  subgrade_friction_factor: true,
  steel_fy_ksi: true,
});

const SLAB_ON_GRADE_BLOCK_OPTIONS = knownOptionKeys<SlabOnGradeDesignBlockSpec>({
  mark: true,
  basis: true,
  thickness_in: true,
  fc_psi: true,
  modulus_of_rupture_psi: true,
  safety_factor: true,
  subgrade_modulus_pci: true,
  poisson_ratio: true,
  concrete_unit_weight_pcf: true,
  lambda_concrete: true,
  wheel_load_lb: true,
  contact_area_in2: true,
  plate_length_in: true,
  plate_width_in: true,
  load_position: true,
  load_transfer_factor: true,
  wheel_spacing_in: true,
  uniform_load_psf: true,
  effective_depth_in: true,
  load_factor_punching: true,
  joint_spacing_ft: true,
  subgrade_friction_factor: true,
  steel_fy_ksi: true,
  title: true,
});

const VALID_POSITIONS = new Set<string>(["interior", "edge", "corner", "interior_and_edge"]);

function toWireOptions(spec: SlabOnGradeDesignSpec): Record<string, string | number> {
  const out: Record<string, string | number> = {
    thickness_in: spec.thickness_in,
    fc_psi: spec.fc_psi,
    subgrade_modulus_pci: spec.subgrade_modulus_pci,
    wheel_load_lb: spec.wheel_load_lb,
  };
  if (spec.mark !== undefined) out.mark = spec.mark;
  if (spec.basis !== undefined) out.basis = spec.basis;
  if (spec.modulus_of_rupture_psi !== undefined) out.modulus_of_rupture_psi = spec.modulus_of_rupture_psi;
  if (spec.safety_factor !== undefined) out.safety_factor = spec.safety_factor;
  if (spec.poisson_ratio !== undefined) out.poisson_ratio = spec.poisson_ratio;
  if (spec.concrete_unit_weight_pcf !== undefined) out.concrete_unit_weight_pcf = spec.concrete_unit_weight_pcf;
  if (spec.lambda_concrete !== undefined) out.lambda_concrete = spec.lambda_concrete;
  if (spec.contact_area_in2 !== undefined) out.contact_area_in2 = spec.contact_area_in2;
  if (spec.plate_length_in !== undefined) out.plate_length_in = spec.plate_length_in;
  if (spec.plate_width_in !== undefined) out.plate_width_in = spec.plate_width_in;
  if (spec.load_position !== undefined) out.load_position = spec.load_position;
  if (spec.load_transfer_factor !== undefined) out.load_transfer_factor = spec.load_transfer_factor;
  if (spec.wheel_spacing_in !== undefined) out.wheel_spacing_in = spec.wheel_spacing_in;
  if (spec.uniform_load_psf !== undefined) out.uniform_load_psf = spec.uniform_load_psf;
  if (spec.effective_depth_in !== undefined) out.effective_depth_in = spec.effective_depth_in;
  if (spec.load_factor_punching !== undefined) out.load_factor_punching = spec.load_factor_punching;
  if (spec.joint_spacing_ft !== undefined) out.joint_spacing_ft = spec.joint_spacing_ft;
  if (spec.subgrade_friction_factor !== undefined) out.subgrade_friction_factor = spec.subgrade_friction_factor;
  if (spec.steel_fy_ksi !== undefined) out.steel_fy_ksi = spec.steel_fy_ksi;
  return out;
}

function validateBlockInputs(spec: SlabOnGradeDesignSpec, helper: string): void {
  if (!Number.isFinite(spec.thickness_in) || spec.thickness_in <= 0 || spec.thickness_in > 48) {
    throw new ScriptRunError(`${helper}: thickness_in must be between 0 and 48 in.`);
  }
  if (!Number.isFinite(spec.fc_psi) || spec.fc_psi < 2500 || spec.fc_psi > 12000) {
    throw new ScriptRunError(`${helper}: fc_psi must be between 2500 and 12000 psi.`);
  }
  if (!Number.isFinite(spec.subgrade_modulus_pci) || spec.subgrade_modulus_pci < 25 || spec.subgrade_modulus_pci > 1000) {
    throw new ScriptRunError(`${helper}: subgrade_modulus_pci must be between 25 and 1000 pci.`);
  }
  if (!Number.isFinite(spec.wheel_load_lb) || spec.wheel_load_lb <= 0 || spec.wheel_load_lb > 200000) {
    throw new ScriptRunError(`${helper}: wheel_load_lb must be between 0 and 200,000 lb.`);
  }
  const hasArea = spec.contact_area_in2 !== undefined;
  const hasLen = spec.plate_length_in !== undefined;
  const hasWid = spec.plate_width_in !== undefined;
  if (hasLen !== hasWid || (!hasArea && !(hasLen && hasWid)) || (hasArea && (hasLen || hasWid))) {
    throw new ScriptRunError(`${helper}: provide either contact_area_in2 or both plate_length_in and plate_width_in.`);
  }
  if (spec.load_position !== undefined && !VALID_POSITIONS.has(spec.load_position)) {
    throw new ScriptRunError(`${helper}: load_position must be interior, edge, corner, or interior_and_edge.`);
  }
  if (spec.effective_depth_in !== undefined && (!Number.isFinite(spec.effective_depth_in) || spec.effective_depth_in <= 0 || spec.effective_depth_in >= spec.thickness_in)) {
    throw new ScriptRunError(`${helper}: effective_depth_in must be strictly between 0 and thickness_in.`);
  }
}

/**
 * Evaluate an industrial concrete slab-on-grade per ACI 360R-10, PCA, Westergaard,
 * and ACI 318-19 §22.6.5 (`struct.slab_on_grade_design`): radius of relative
 * stiffness, interior/edge/corner wheel & rack post stresses with dowel load
 * transfer and dual-wheel interaction, Rice/Hetenyi uniform aisle hogging stress,
 * two-way punching shear, and ACI 360R §6.2 subgrade drag steel. Read-only.
 */
function slabOnGradeDesign(ctx: ScriptContext, spec: SlabOnGradeDesignSpec): SlabOnGradeDesignResult {
  assertKnownOptions(spec, SLAB_ON_GRADE_SPEC_OPTIONS, "structural.slabOnGradeDesign");
  const calculation = ctx.calc({ calc: SLAB_ON_GRADE_DESIGN_CALC_ID, inputs: toWireOptions(spec) });
  if (!calculation.ok) throw new ScriptRunError(`struct.slab_on_grade_design did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as SlabOnGradeDesignDetail;
  return { calc: SLAB_ON_GRADE_DESIGN_CALC_ID, status: detail.status, detail, calculation };
}

/**
 * Build a live `struct.slab_on_grade_design` calculation sheet block spec
 * (`{ template, title, options }`) ready to pass directly into
 * `documents.placeCalcBlock(ctx, sheet, block.template, at, { title: block.title, options: block.options })`.
 */
function slabOnGradeDesignBlock(spec: SlabOnGradeDesignBlockSpec): SlabOnGradeDesignBlockResult {
  assertKnownOptions(spec, SLAB_ON_GRADE_BLOCK_OPTIONS, "structural.slabOnGradeDesignBlock");
  const { title, ...rawInputs } = spec;
  validateBlockInputs(rawInputs, "structural.slabOnGradeDesignBlock");
  const options = toWireOptions(rawInputs);
  const cleanMark = typeof rawInputs.mark === "string" && rawInputs.mark.trim() ? rawInputs.mark.trim() : undefined;
  const resolvedTitle =
    typeof title === "string" && title.trim()
      ? title.trim()
      : cleanMark
        ? `ACI 360R-10 SLAB-ON-GRADE DESIGN - ${cleanMark.toUpperCase()}`
        : "ACI 360R-10 INDUSTRIAL SLAB-ON-GRADE DESIGN";
  return { template: SLAB_ON_GRADE_DESIGN_CALC_ID, title: resolvedTitle, options };
}

export const slabOnGradeDesignKit = Object.freeze({ slabOnGradeDesign, slabOnGradeDesignBlock });
