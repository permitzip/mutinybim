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
import { aci, concreteDensityLambda, concreteElasticModulusPsi, concreteRupturePsi, PHI_SHEAR, twoWayConcreteStrength } from "./aci-concrete";
import { SLAB_ON_GRADE_DESIGN_CALC_ID, SLAB_ON_GRADE_DESIGN_CALC_VERSION } from "./slab-on-grade-design-id";
import { SLAB_ON_GRADE_DESIGN_REFERENCES } from "./slab-on-grade-design-references";

/**
 * `struct.slab_on_grade_design`: ACI 360R-10 (Guide to Design of Slabs-on-Ground),
 * PCA Concrete Floors on Ground, Westergaard (1926/1948), and ACI 318-19 §22.6.5
 * industrial concrete slab-on-grade thickness, concentrated forklift axle / rack
 * post flexural stress, dowel joint load transfer, uniform aisle hogging stress,
 * two-way punching shear, and ACI 360R §6.2 subgrade drag temperature/shrinkage
 * reinforcement check.
 */

export {
  SLAB_ON_GRADE_DESIGN_CALC_ID,
  SLAB_ON_GRADE_DESIGN_CALC_VERSION,
  SLAB_ON_GRADE_DESIGN_SHEET_ID,
} from "./slab-on-grade-design-id";

export const SLAB_ON_GRADE_DESIGN_INPUTS_NOTE =
  "Verify geotechnical subgrade modulus k, concrete modulus of rupture fr, forklift wheel/rack post loads, joint load transfer efficiency, and subbase friction factor against project criteria and ACI 360R-10. Wheel and aisle stresses are separate load cases. The Westergaard coefficients assume nu = 0.15 even if stiffness uses a different input.";

export const SLAB_ON_GRADE_DESIGN_SCOPE_NOTE =
  "Covers unreinforced and temperature-shrinkage reinforced industrial slabs-on-ground under concentrated wheel/post loads (Westergaard/PCA), uniform aisle storage loads (Rice/Hetenyi), two-way punching shear (ACI 318-19 §22.6.5), and subgrade drag steel (ACI 360R §6.2). Outside this check: post-tensioned slabs (PTI DC10.5), steel-fiber-reinforced slabs (TR34), expansive/collapsible soils, seismic diaphragm transfer, and curling/warping stresses.";

export const SLAB_ON_GRADE_LOAD_POSITIONS = ["interior", "edge", "corner", "interior_and_edge"] as const;
export type SlabOnGradeLoadPosition = (typeof SLAB_ON_GRADE_LOAD_POSITIONS)[number];

export type SlabOnGradeGoverningCase = "interior" | "edge" | "corner" | "uniform_aisle";
export type SlabOnGradeComplianceStatus = "pass" | "fail";

const CITE_MATERIAL = aci("§19.2.2–4", "Ec by unit weight, fr = 7.5 lambda sqrt(f'c) unless tested, lambda from equilibrium density unless given");
const CITE_PAIR: CalcCitation = {
  source: "method",
  code: "Linear superposition",
  edition: null,
  clause: "Equal load pair",
  detail: "Sum the two single-load peak flexural stresses unless a project-specific interaction factor is documented.",
  text: "Conservative pair envelope or project interaction analysis",
};

const CITE_ACI360_CONC: CalcCitation = {
  source: "code",
  code: "ACI 360R-10",
  edition: "2010",
  clause: "Ch. 7 & PCA",
  detail: "Radius of relative stiffness l and flexural safety factor SF",
  text: "ACI 360R-10 Ch. 7 / PCA Concrete Floors on Ground",
};

const CITE_WESTERGAARD: CalcCitation = {
  source: "code",
  code: "ACI 360R-10",
  edition: "2010",
  clause: "Ch. 7 / Westergaard",
  detail: "Westergaard interior, edge (with joint load transfer LT), and corner flexural tensile stress equations with modified contact radius b",
  text: "ACI 360R-10 Ch. 7 / Westergaard (1926, 1948) & PCA",
};

const CITE_RICE_HETENYI: CalcCitation = {
  source: "code",
  code: "ACI 360R-10",
  edition: "2010",
  clause: "§7.2.4 (Rice / Hetenyi)",
  detail: "Uniform aisle storage load maximum negative (hogging) bending moment M = 0.168*q/lambda^2 and top flexural tensile stress",
  text: "ACI 360R-10 §7.2.4 (Rice 1957 / Hetenyi elastic foundation)",
};

const CITE_PUNCHING: CalcCitation = {
  source: "code",
  code: "ACI 318-19",
  edition: "2019",
  clause: "§22.6.5 & §22.5.3.1",
  detail: "Two-way punching shear resistance phi*Vc = 0.75 * min(4, 2 + 4/beta, 2 + alpha_s*d/bo) * lambda_s * lambda * min(sqrt(f'c), 100) * bo * d",
  text: "ACI 318-19 §22.6.5 two-way shear",
};

const CITE_SUBGRADE_DRAG: CalcCitation = {
  source: "code",
  code: "ACI 360R-10",
  edition: "2010",
  clause: "§6.2, Eq. 6-1 & PCA",
  detail: "Subgrade drag temperature/shrinkage reinforcement As = mu*L*w/(2*fs) with fs = 0.75*fy, and PCA unreinforced joint spacing 24h-36h",
  text: "ACI 360R-10 §6.2 Subgrade Drag Formula",
};

export const slabOnGradeDesignInputSchema = z
  .object({
    mark: z.string().trim().min(1).max(60).optional(),
    basis: z.string().trim().min(1).max(240).optional(),
    thickness_in: z.number().finite().gt(0, "Slab thickness must be positive").lte(48, "Slab thickness must be <= 48 in"),
    fc_psi: z.number().finite().gte(2500, "f'c must be >= 2500 psi").lte(12000, "f'c must be <= 12000 psi"),
    modulus_of_rupture_psi: z.number().finite().gt(0).lte(2000).optional(),
    safety_factor: z.number().finite().gte(1.0, "Safety factor must be >= 1.0").lte(4.0, "Safety factor must be <= 4.0").default(2.0),
    subgrade_modulus_pci: z.number().finite().gte(25, "Subgrade modulus k must be >= 25 pci").lte(1000, "Subgrade modulus k must be <= 1000 pci"),
    poisson_ratio: z.number().finite().gte(0.1).lte(0.3).default(0.15),
    concrete_unit_weight_pcf: z.number().finite().gte(90).lte(165).default(150),
    concrete_modulus_psi: z.number().finite().positive().optional(),
    lambda_concrete: z.number().finite().gte(0.75).lte(1.0).optional(),
    wheel_load_lb: z.number().finite().gt(0, "Concentrated load P must be positive").lte(200000, "Concentrated load P must be <= 200,000 lb"),
    contact_area_in2: z.number().finite().gt(0).lte(2000).optional(),
    plate_length_in: z.number().finite().gt(0).lte(60).optional(),
    plate_width_in: z.number().finite().gt(0).lte(60).optional(),
    load_position: z.enum(SLAB_ON_GRADE_LOAD_POSITIONS).default("interior_and_edge"),
    load_transfer_factor: z.number().finite().gte(0, "Load transfer factor LT must be >= 0").lte(0.5, "Load transfer factor LT must be <= 0.5").default(0),
    wheel_spacing_in: z.number().finite().gt(0).lte(300).optional(),
    wheel_interaction_factor: z.number().finite().gte(1).lte(2).optional(),
    wheel_interaction_source: z.string().trim().min(1).max(160).optional(),
    uniform_load_psf: z.number().finite().gte(0).lte(5000).default(0),
    effective_depth_in: z.number().finite().gt(0).lte(46).optional(),
    load_factor_punching: z.number().finite().gte(1.0).lte(2.5).default(1.6),
    joint_spacing_ft: z.number().finite().gt(0).lte(200).optional(),
    subgrade_friction_factor: z.number().finite().gte(0.5).lte(3.0).default(1.5),
    steel_fy_ksi: z.number().finite().gte(40).lte(80).default(60),
  })
  .strict()
  .superRefine((val, ctx) => {
    const hasArea = val.contact_area_in2 !== undefined;
    const hasLen = val.plate_length_in !== undefined;
    const hasWid = val.plate_width_in !== undefined;
    if (hasLen !== hasWid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasLen ? "plate_width_in" : "plate_length_in"],
        message: "Provide both plate_length_in and plate_width_in for a rectangular baseplate.",
      });
    }
    if (!hasArea && !(hasLen && hasWid)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["contact_area_in2"],
        message: "Provide either contact_area_in2 or both plate_length_in and plate_width_in.",
      });
    }
    if (hasArea && (hasLen || hasWid)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["contact_area_in2"],
        message: "Provide either contact_area_in2 or rectangular plate_length_in/plate_width_in, not both.",
      });
    }
    if (val.concrete_unit_weight_pcf > 160 && val.concrete_modulus_psi === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["concrete_modulus_psi"],
        message: "Provide the tested elastic modulus for unit weights above the ACI 318-19 expression range (160 pcf).",
      });
    }
    if (val.wheel_interaction_factor !== undefined || val.wheel_interaction_source !== undefined) {
      if (val.wheel_interaction_factor === undefined || !val.wheel_interaction_source || val.wheel_spacing_in === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["wheel_interaction_factor"],
          message: "A project pair analysis requires wheel_spacing_in, wheel_interaction_factor and wheel_interaction_source together.",
        });
      }
    }
    if (val.wheel_spacing_in !== undefined) {
      // Rectangular pairs are assumed aligned along the longer side unless both dimensions match.
      const span = val.contact_area_in2 === undefined
        ? Math.max(val.plate_length_in ?? 0, val.plate_width_in ?? 0)
        : 2 * Math.sqrt(val.contact_area_in2 / Math.PI);
      if (val.wheel_spacing_in < span) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["wheel_spacing_in"],
          message: "Pair spacing must clear the contact diameter or longer plate dimension.",
        });
      }
    }
    if (val.effective_depth_in !== undefined && val.effective_depth_in >= val.thickness_in) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["effective_depth_in"],
        message: "effective_depth_in must be strictly less than thickness_in.",
      });
    }
  });

export type SlabOnGradeDesignInput = z.input<typeof slabOnGradeDesignInputSchema>;
export type SlabOnGradeDesignParsed = z.output<typeof slabOnGradeDesignInputSchema>;

export interface SlabOnGradeDesignResult {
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
  readonly wheelInteractionSource: string | null;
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
  readonly punchingSizeFactor: number;
  readonly loadFactorPunching: number;
  readonly punchingLoadCount: 1 | 2;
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

interface ThicknessEval {
  readonly concreteModulusPsi: number;
  readonly modulusOfRupturePsi: number;
  readonly allowableStressPsi: number;
  readonly radiusOfRelativeStiffnessIn: number;
  readonly contactAreaInSq: number;
  readonly contactRadiusIn: number;
  readonly modifiedRadiusIn: number;
  readonly dualWheelFactor: number;
  readonly interiorStressPsi: number;
  readonly edgeFreeStressPsi: number;
  readonly edgeStressPsi: number;
  readonly cornerStressPsi: number;
  readonly hetenyiLambdaPerIn: number;
  readonly uniformAisleMomentInLbPerIn: number;
  readonly uniformAisleStressPsi: number;
  readonly governingFlexuralStressPsi: number;
  readonly governingLoadCase: SlabOnGradeGoverningCase;
  readonly flexuralDcr: number;
  readonly effectiveDepthIn: number;
  readonly punchingPerimeterIn: number;
  readonly aspectRatioBeta: number;
  readonly punchingCoeff: number;
  readonly punchingSizeFactor: number;
  readonly punchingLoadCount: 1 | 2;
  readonly factoredPunchingLoadLb: number;
  readonly punchingCapacityLb: number;
  readonly punchingDcr: number;
}

function evaluateAtThickness(
  i: SlabOnGradeDesignParsed,
  h: number,
  fixedCoverIn: number | null,
): ThicknessEval | null {
  const fc = i.fc_psi;
  const Ec = i.concrete_modulus_psi ?? concreteElasticModulusPsi(fc, i.concrete_unit_weight_pcf);
  const lambda = i.lambda_concrete ?? concreteDensityLambda(i.concrete_unit_weight_pcf);
  const fr = i.modulus_of_rupture_psi ?? concreteRupturePsi(fc, lambda);
  const fAllow = fr / i.safety_factor;
  const k = i.subgrade_modulus_pci;
  const nu = i.poisson_ratio;
  const ell = Math.pow((Ec * h * h * h) / (12 * (1 - nu * nu) * k), 0.25);

  const plateLen = i.plate_length_in;
  const plateWid = i.plate_width_in;
  const isRect = plateLen !== undefined && plateWid !== undefined;
  const Ac = isRect ? plateLen * plateWid : (i.contact_area_in2 ?? 0);
  if (!(Ac > 0)) return null;
  const a = Math.sqrt(Ac / Math.PI);
  const b = a < 1.724 * h ? Math.sqrt(1.6 * a * a + h * h) - 0.675 * h : a;

  if (!(ell > b)) return null;
  if (i.load_position === "corner" && !(ell > a * Math.SQRT2)) return null;

  const S = i.wheel_spacing_in;
  // Spacing alone cannot establish isolation. In the linear model the sum
  // of two equal peak demands bounds the peak of the superposed responses.
  const dualFactor = S === undefined ? 1 : (i.wheel_interaction_factor ?? 2);

  const P = i.wheel_load_lb;
  const logTerm = 4 * Math.log10(ell / b);
  const sigInt = ((0.316 * P) / (h * h)) * (logTerm + 1.069) * dualFactor;
  const sigEdgeFree = ((0.572 * P) / (h * h)) * (logTerm + 0.359) * dualFactor;
  const sigEdge = (1 - i.load_transfer_factor) * sigEdgeFree;
  const cornerBracket = Math.max(0, 1 - Math.pow((a * Math.SQRT2) / ell, 0.6));
  const sigCorner = ((3 * P) / (h * h)) * cornerBracket * dualFactor;

  const lambdaHet = Math.pow((3 * k) / (Ec * h * h * h), 0.25);
  const qPsi = i.uniform_load_psf / 144;
  const mNeg = i.uniform_load_psf > 0 ? (0.168 * qPsi) / (lambdaHet * lambdaHet) : 0;
  const sigU = i.uniform_load_psf > 0 ? (6 * mNeg) / (h * h) : 0;

  let concStress: number;
  let govCase: SlabOnGradeGoverningCase;
  if (i.load_position === "interior") {
    concStress = sigInt;
    govCase = "interior";
  } else if (i.load_position === "edge") {
    concStress = sigEdge;
    govCase = "edge";
  } else if (i.load_position === "corner") {
    concStress = sigCorner;
    govCase = "corner";
  } else if (sigEdge > sigInt) {
    concStress = sigEdge;
    govCase = "edge";
  } else {
    concStress = sigInt;
    govCase = "interior";
  }

  let govStress = concStress;
  if (sigU > govStress) {
    govStress = sigU;
    govCase = "uniform_aisle";
  }
  const flexuralDcr = govStress / fAllow;

  const d = fixedCoverIn !== null ? h - fixedCoverIn : 0.75 * h;
  if (!(d > 0)) return null;

  // Contact flush to the free face(s). The edge also governs a combined
  // interior/edge check. For an unspecified plate rotation use the shorter
  // dimension normal to the edge to minimize the three-sided perimeter.
  // For a circle the d/2 offset arc ends in straight tangents to the faces.
  const inside = i.load_position === "interior";
  const corner = i.load_position === "corner";
  const alphaS = inside ? 40 : corner ? 20 : 30;
  const arcRadius = a + d / 2;
  const bo = isRect
    ? inside ? 2 * (plateLen + plateWid + 2 * d)
      : corner ? plateLen + plateWid + d
      : plateLen + plateWid + Math.min(plateLen, plateWid) + 2 * d
    : inside ? 2 * Math.PI * arcRadius
      : 2 * a + (corner ? Math.PI / 2 : Math.PI) * arcRadius;
  const beta = isRect
    ? Math.max(plateLen, plateWid) / Math.min(plateLen, plateWid)
    : 1.0;
  const strength = twoWayConcreteStrength({ d, b0: bo, beta, alphaS, fc, lambda });
  const coeff = strength.coefficient;
  // Where critical sections can intersect, bound the two equal loads
  // using one contact perimeter. No orientation is assumed for a plate pair.
  const span = isRect ? Math.hypot(plateLen, plateWid) : 2 * a;
  const punchingLoadCount = S !== undefined && S <= span + d ? 2 : 1;
  const Vu = i.load_factor_punching * P * punchingLoadCount;
  const phiVc = PHI_SHEAR * strength.vcPsi * bo * d;
  const punchingDcr = Vu / phiVc;

  return {
    concreteModulusPsi: Ec,
    modulusOfRupturePsi: fr,
    allowableStressPsi: fAllow,
    radiusOfRelativeStiffnessIn: ell,
    contactAreaInSq: Ac,
    contactRadiusIn: a,
    modifiedRadiusIn: b,
    dualWheelFactor: dualFactor,
    interiorStressPsi: sigInt,
    edgeFreeStressPsi: sigEdgeFree,
    edgeStressPsi: sigEdge,
    cornerStressPsi: sigCorner,
    hetenyiLambdaPerIn: lambdaHet,
    uniformAisleMomentInLbPerIn: mNeg,
    uniformAisleStressPsi: sigU,
    governingFlexuralStressPsi: govStress,
    governingLoadCase: govCase,
    flexuralDcr,
    effectiveDepthIn: d,
    punchingPerimeterIn: bo,
    aspectRatioBeta: beta,
    punchingCoeff: coeff,
    punchingSizeFactor: strength.lambdaS,
    punchingLoadCount,
    factoredPunchingLoadLb: Vu,
    punchingCapacityLb: phiVc,
    punchingDcr,
  };
}

function findRecommendedThicknessIn(i: SlabOnGradeDesignParsed, fixedCoverIn: number | null): number | null {
  const minH = Math.max(4, fixedCoverIn !== null ? Math.ceil((fixedCoverIn + 1) * 2) / 2 : 4);
  for (let halfIn = Math.round(minH * 2); halfIn <= 96; halfIn++) {
    const h = halfIn / 2;
    if (i.joint_spacing_ft !== undefined && i.joint_spacing_ft > 3 * h) continue;
    const trial = evaluateAtThickness(i, h, fixedCoverIn);
    if (trial && trial.flexuralDcr <= 1.0 && trial.punchingDcr <= 1.0) {
      return h;
    }
  }
  return null;
}

export function evaluateSlabOnGradeDesign(i: SlabOnGradeDesignParsed): SlabOnGradeDesignResult {
  const fixedCoverIn = i.effective_depth_in !== undefined ? i.thickness_in - i.effective_depth_in : null;
  const ev = evaluateAtThickness(i, i.thickness_in, fixedCoverIn);
  if (!ev) {
    throw new CalcRangeError();
  }

  const flexureOk = ev.flexuralDcr <= 1.0;
  const punchingOk = ev.punchingDcr <= 1.0;
  const failedChecks: string[] = [];
  if (!flexureOk) failedChecks.push(`flexure (${ev.governingLoadCase} DCR ${roundTo(ev.flexuralDcr, 3)} > 1.000)`);
  if (!punchingOk) failedChecks.push(`punching shear (DCR ${roundTo(ev.punchingDcr, 3)} > 1.000)`);
  const status: SlabOnGradeComplianceStatus = failedChecks.length === 0 ? "pass" : "fail";

  const recommendedThicknessIn = findRecommendedThicknessIn(i, fixedCoverIn);

  const wSlab = i.concrete_unit_weight_pcf * (i.thickness_in / 12);
  const minRecommendedJointSpacingFt = roundTo(2 * i.thickness_in, 2);
  const maxUnreinforcedJointSpacingFt = roundTo(3 * i.thickness_in, 2);
  const jointSpacingDefaulted = i.joint_spacing_ft === undefined;
  const jointSpacingFt = i.joint_spacing_ft ?? minRecommendedJointSpacingFt;
  const jointSpacingUnreinforcedOk = jointSpacingFt <= maxUnreinforcedJointSpacingFt;

  const fsPsi = 0.75 * i.steel_fy_ksi * 1000;
  const AsInSqPerFt = (i.subgrade_friction_factor * jointSpacingFt * wSlab) / (2 * fsPsi);
  const steelRatio = AsInSqPerFt / (12 * i.thickness_in);

  const plateLen = i.plate_length_in;
  const plateWid = i.plate_width_in;
  const isRect = plateLen !== undefined && plateWid !== undefined;

  return {
    mark: i.mark ?? null,
    basis: i.basis ?? null,
    status,
    failedChecks,
    thicknessIn: i.thickness_in,
    fcPsi: i.fc_psi,
    modulusOfRupturePsi: ev.modulusOfRupturePsi,
    modulusOfRuptureDefaulted: i.modulus_of_rupture_psi === undefined,
    safetyFactor: i.safety_factor,
    allowableStressPsi: ev.allowableStressPsi,
    subgradeModulusPci: i.subgrade_modulus_pci,
    poissonRatio: i.poisson_ratio,
    concreteUnitWeightPcf: i.concrete_unit_weight_pcf,
    lambdaConcrete: i.lambda_concrete ?? concreteDensityLambda(i.concrete_unit_weight_pcf),
    concreteModulusPsi: ev.concreteModulusPsi,
    radiusOfRelativeStiffnessIn: ev.radiusOfRelativeStiffnessIn,
    wheelLoadLb: i.wheel_load_lb,
    contactGeometry: isRect ? "rectangular" : "circular",
    contactAreaInSq: ev.contactAreaInSq,
    plateLengthIn: isRect ? plateLen : null,
    plateWidthIn: isRect ? plateWid : null,
    contactRadiusIn: ev.contactRadiusIn,
    modifiedRadiusIn: ev.modifiedRadiusIn,
    loadPosition: i.load_position,
    loadTransferFactor: i.load_transfer_factor,
    wheelSpacingIn: i.wheel_spacing_in ?? null,
    wheelInteractionSource: i.wheel_interaction_source ?? null,
    dualWheelFactor: ev.dualWheelFactor,
    interiorStressPsi: ev.interiorStressPsi,
    edgeFreeStressPsi: ev.edgeFreeStressPsi,
    edgeStressPsi: ev.edgeStressPsi,
    cornerStressPsi: ev.cornerStressPsi,
    uniformLoadPsf: i.uniform_load_psf,
    hetenyiLambdaPerIn: ev.hetenyiLambdaPerIn,
    uniformAisleMomentInLbPerIn: ev.uniformAisleMomentInLbPerIn,
    uniformAisleStressPsi: ev.uniformAisleStressPsi,
    governingFlexuralStressPsi: ev.governingFlexuralStressPsi,
    governingLoadCase: ev.governingLoadCase,
    flexuralDcr: ev.flexuralDcr,
    flexureOk,
    effectiveDepthIn: ev.effectiveDepthIn,
    punchingPerimeterIn: ev.punchingPerimeterIn,
    aspectRatioBeta: ev.aspectRatioBeta,
    punchingCoeff: ev.punchingCoeff,
    punchingSizeFactor: ev.punchingSizeFactor,
    loadFactorPunching: i.load_factor_punching,
    punchingLoadCount: ev.punchingLoadCount,
    factoredPunchingLoadLb: ev.factoredPunchingLoadLb,
    punchingCapacityLb: ev.punchingCapacityLb,
    punchingDcr: ev.punchingDcr,
    punchingOk,
    governingDcr: Math.max(ev.flexuralDcr, ev.punchingDcr),
    recommendedThicknessIn,
    slabSelfWeightPsf: wSlab,
    jointSpacingFt,
    jointSpacingDefaulted,
    minRecommendedJointSpacingFt,
    maxUnreinforcedJointSpacingFt,
    jointSpacingUnreinforcedOk,
    subgradeFrictionFactor: i.subgrade_friction_factor,
    steelFyKsi: i.steel_fy_ksi,
    steelAllowableStressPsi: fsPsi,
    subgradeDragSteelInSqPerFt: AsInSqPerFt,
    subgradeDragSteelRatio: steelRatio,
  };
}

export function runSlabOnGradeDesign(i: SlabOnGradeDesignParsed): CalcOutput<SlabOnGradeDesignResult> {
  const r = evaluateSlabOnGradeDesign(i);

  const values: CalcValueRow[] = [
    { key: "thickness_in", label: "Trial slab thickness h", value: roundTo(r.thicknessIn, 2), unit: "in", cite: [CITE_ACI360_CONC] },
    { key: "fc_psi", label: "Concrete compressive strength f'c", value: roundTo(r.fcPsi, 0), unit: "psi", cite: [CITE_ACI360_CONC] },
    { key: "concrete_modulus_psi", label: "Concrete elastic modulus Ec", value: roundTo(r.concreteModulusPsi, 0), unit: "psi", cite: [CITE_MATERIAL] },
    { key: "modulus_of_rupture_psi", label: "Concrete modulus of rupture fr", value: roundTo(r.modulusOfRupturePsi, 2), unit: "psi", cite: [CITE_MATERIAL] },
    { key: "allowable_stress_psi", label: "Allowable flexural tensile stress f_allow = fr / SF", value: roundTo(r.allowableStressPsi, 2), unit: "psi", cite: [CITE_ACI360_CONC] },
    { key: "radius_of_relative_stiffness_in", label: "Radius of relative stiffness l", value: roundTo(r.radiusOfRelativeStiffnessIn, 3), unit: "in", cite: [CITE_ACI360_CONC] },
    { key: "contact_area_in_sq", label: "Loaded contact area Ac", value: roundTo(r.contactAreaInSq, 2), unit: "in2", cite: [CITE_WESTERGAARD] },
    { key: "contact_radius_in", label: "Equivalent contact radius a", value: roundTo(r.contactRadiusIn, 3), unit: "in", cite: [CITE_WESTERGAARD] },
    { key: "modified_radius_in", label: "Westergaard modified radius b", value: roundTo(r.modifiedRadiusIn, 3), unit: "in", cite: [CITE_WESTERGAARD] },
    { key: "dual_wheel_factor", label: "Dual-wheel / adjacent-post superposition factor", value: roundTo(r.dualWheelFactor, 4), unit: "1", cite: [CITE_PAIR] },
    { key: "interior_stress_psi", label: "Westergaard interior flexural stress", value: roundTo(r.interiorStressPsi, 2), unit: "psi", cite: [CITE_WESTERGAARD] },
    { key: "edge_free_stress_psi", label: "Westergaard free-edge flexural stress", value: roundTo(r.edgeFreeStressPsi, 2), unit: "psi", cite: [CITE_WESTERGAARD] },
    { key: "edge_stress_psi", label: "Edge flexural stress with load transfer (1 - LT)", value: roundTo(r.edgeStressPsi, 2), unit: "psi", cite: [CITE_WESTERGAARD] },
    { key: "corner_stress_psi", label: "Westergaard corner flexural stress", value: roundTo(r.cornerStressPsi, 2), unit: "psi", cite: [CITE_WESTERGAARD] },
    { key: "uniform_aisle_stress_psi", label: "Uniform aisle negative-moment tensile stress", value: roundTo(r.uniformAisleStressPsi, 2), unit: "psi", cite: [CITE_RICE_HETENYI] },
    { key: "governing_flexural_stress_psi", label: "Governing flexural tensile stress", value: roundTo(r.governingFlexuralStressPsi, 2), unit: "psi", cite: [CITE_WESTERGAARD, CITE_RICE_HETENYI] },
    { key: "governing_load_case", label: "Governing flexural load case", value: r.governingLoadCase, unit: null, cite: [CITE_WESTERGAARD, CITE_RICE_HETENYI] },
    { key: "flexural_dcr", label: "Flexural demand/capacity ratio", value: roundTo(r.flexuralDcr, 3), unit: "ratio", cite: [CITE_WESTERGAARD] },
    { key: "effective_depth_in", label: "Effective punching shear depth d", value: roundTo(r.effectiveDepthIn, 3), unit: "in", cite: [CITE_PUNCHING] },
    { key: "punching_perimeter_in", label: "Critical punching shear perimeter bo", value: roundTo(r.punchingPerimeterIn, 2), unit: "in", cite: [CITE_PUNCHING] },
    { key: "factored_punching_load_lb", label: "Factored punching shear demand Vu", value: roundTo(r.factoredPunchingLoadLb, 1), unit: "lbf", cite: [CITE_PUNCHING] },
    { key: "punching_capacity_lb", label: "Factored punching shear capacity phi*Vc", value: roundTo(r.punchingCapacityLb, 1), unit: "lbf", cite: [CITE_PUNCHING] },
    { key: "punching_dcr", label: "Two-way punching shear DCR (Vu / phi*Vc)", value: roundTo(r.punchingDcr, 3), unit: "ratio", cite: [CITE_PUNCHING] },
    { key: "governing_dcr", label: "Governing overall DCR", value: roundTo(r.governingDcr, 3), unit: "ratio", cite: [CITE_WESTERGAARD, CITE_PUNCHING] },
    {
      key: "recommended_thickness_in",
      label: "Minimum thickness for flexure, punching and 36h joint spacing (0.5 in increment)",
      value: r.recommendedThicknessIn,
      unit: r.recommendedThicknessIn !== null ? "in" : null,
      cite: [CITE_ACI360_CONC, CITE_PUNCHING],
    },
    { key: "slab_self_weight_psf", label: "Slab self-weight w_slab", value: roundTo(r.slabSelfWeightPsf, 2), unit: "psf", cite: [CITE_SUBGRADE_DRAG] },
    { key: "joint_spacing_ft", label: "Evaluated joint spacing L_joint", value: roundTo(r.jointSpacingFt, 2), unit: "ft", cite: [CITE_SUBGRADE_DRAG] },
    { key: "max_unreinforced_joint_spacing_ft", label: "PCA max unreinforced joint spacing (36h)", value: roundTo(r.maxUnreinforcedJointSpacingFt, 2), unit: "ft", cite: [CITE_SUBGRADE_DRAG] },
    { key: "joint_spacing_unreinforced_ok", label: "Joint spacing within PCA unreinforced limit (<= 36h)", value: r.jointSpacingUnreinforcedOk, unit: null, cite: [CITE_SUBGRADE_DRAG] },
    { key: "subgrade_drag_steel_in_sq_per_ft", label: "Required subgrade drag steel area As per ft", value: roundTo(r.subgradeDragSteelInSqPerFt, 4), unit: "in2", cite: [CITE_SUBGRADE_DRAG] },
    { key: "subgrade_drag_steel_ratio", label: "Subgrade drag steel ratio As / (12*h)", value: roundTo(r.subgradeDragSteelRatio, 6), unit: "ratio", cite: [CITE_SUBGRADE_DRAG] },
    { key: "flexure_ok", label: "Flexural stress check passes", value: r.flexureOk, unit: null, cite: [CITE_WESTERGAARD] },
    { key: "punching_ok", label: "Two-way punching shear check passes", value: r.punchingOk, unit: null, cite: [CITE_PUNCHING] },
    { key: "status", label: "Overall slab-on-grade compliance status", value: r.status, unit: null, cite: [CITE_ACI360_CONC, CITE_PUNCHING] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Concrete & subgrade stiffness",
      detail: `h = ${r.thicknessIn} in, f'c = ${r.fcPsi} psi, wc = ${r.concreteUnitWeightPcf} pcf, lambda = ${roundTo(r.lambdaConcrete, 4)} -> Ec = ${roundTo(r.concreteModulusPsi, 0)} psi (${i.concrete_modulus_psi === undefined ? "estimated" : "given"}), fr = ${roundTo(r.modulusOfRupturePsi, 2)} psi (${r.modulusOfRuptureDefaulted ? "7.5*lambda*sqrt(f'c)" : "given"}), f_allow = fr / ${r.safetyFactor} = ${roundTo(r.allowableStressPsi, 2)} psi; k = ${r.subgradeModulusPci} pci, nu = ${r.poissonRatio} -> l = ${roundTo(r.radiusOfRelativeStiffnessIn, 3)} in`,
      cite: [CITE_MATERIAL, CITE_ACI360_CONC],
    },
    {
      label: "Contact patch & dual-wheel interaction",
      detail: `${r.contactGeometry === "rectangular" ? `${r.plateLengthIn}x${r.plateWidthIn} in plate` : `Ac = ${roundTo(r.contactAreaInSq, 2)} in^2`} -> a = ${roundTo(r.contactRadiusIn, 3)} in, b = ${roundTo(r.modifiedRadiusIn, 3)} in; ${r.wheelSpacingIn !== null ? `S_wheel = ${r.wheelSpacingIn} in (${i.wheel_interaction_source ?? "two equal peaks"}) -> F_dual = ${roundTo(r.dualWheelFactor, 4)}` : "single isolated load (F_dual = 1.000)"}`,
      cite: [CITE_WESTERGAARD, CITE_PAIR],
    },
    {
      label: "Westergaard flexural stresses",
      detail: `P = ${r.wheelLoadLb} lb (${r.loadPosition}, LT = ${r.loadTransferFactor}): interior = ${roundTo(r.interiorStressPsi, 2)} psi, free edge = ${roundTo(r.edgeFreeStressPsi, 2)} psi, evaluated edge = ${roundTo(r.edgeStressPsi, 2)} psi, corner = ${roundTo(r.cornerStressPsi, 2)} psi`,
      cite: [CITE_WESTERGAARD],
    },
    {
      label: "Uniform aisle & governing flexure",
      detail: `${r.uniformLoadPsf > 0 ? `Uniform w = ${r.uniformLoadPsf} psf -> M_neg = ${roundTo(r.uniformAisleMomentInLbPerIn, 1)} in-lb/in, sigma_u = ${roundTo(r.uniformAisleStressPsi, 2)} psi; ` : ""}Governing (${r.governingLoadCase}) = ${roundTo(r.governingFlexuralStressPsi, 2)} psi vs f_allow = ${roundTo(r.allowableStressPsi, 2)} psi -> DCR = ${roundTo(r.flexuralDcr, 3)} (${r.flexureOk ? "PASS" : "FAIL"})`,
      cite: [CITE_WESTERGAARD, CITE_RICE_HETENYI],
    },
    {
      label: "Two-way punching shear (ACI 318-19 §22.6.5)",
      detail: `d = ${roundTo(r.effectiveDepthIn, 3)} in, bo = ${roundTo(r.punchingPerimeterIn, 2)} in, size factor = ${roundTo(r.punchingSizeFactor, 4)}, beta = ${roundTo(r.aspectRatioBeta, 2)} (coeff = ${roundTo(r.punchingCoeff, 2)}): Vu = ${r.loadFactorPunching} * ${r.punchingLoadCount} * ${r.wheelLoadLb} = ${roundTo(r.factoredPunchingLoadLb, 1)} lb vs phi*Vc = ${roundTo(r.punchingCapacityLb, 1)} lb -> DCR = ${roundTo(r.punchingDcr, 3)} (${r.punchingOk ? "PASS" : "FAIL"})`,
      cite: [CITE_PUNCHING],
    },
    {
      label: "Subgrade drag & joint spacing (ACI 360R §6.2)",
      detail: `w_slab = ${roundTo(r.slabSelfWeightPsf, 2)} psf, L_joint = ${roundTo(r.jointSpacingFt, 2)} ft (PCA unreinforced range ${r.minRecommendedJointSpacingFt}-${r.maxUnreinforcedJointSpacingFt} ft), mu = ${r.subgradeFrictionFactor}, fs = ${r.steelAllowableStressPsi} psi -> As = ${roundTo(r.subgradeDragSteelInSqPerFt, 4)} in^2/ft (rho = ${roundTo(r.subgradeDragSteelRatio, 5)})`,
      cite: [CITE_SUBGRADE_DRAG],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (!r.flexureOk) {
    issues.push({
      severity: "error",
      message: `Flexural stress FAIL (${r.governingLoadCase}): governing stress ${roundTo(r.governingFlexuralStressPsi, 1)} psi exceeds allowable ${roundTo(r.allowableStressPsi, 1)} psi (DCR = ${roundTo(r.flexuralDcr, 3)}).${r.recommendedThicknessIn !== null ? ` Minimum trial thickness: ${r.recommendedThicknessIn.toFixed(1)} in.` : " No passing trial through 48 in."}`,
      cite: [CITE_WESTERGAARD],
    });
  }
  if (!r.punchingOk) {
    issues.push({
      severity: "error",
      message: `Two-way punching shear FAIL (ACI 318-19 §22.6.5): factored load Vu = ${roundTo(r.factoredPunchingLoadLb, 0)} lb exceeds phi*Vc = ${roundTo(r.punchingCapacityLb, 0)} lb (DCR = ${roundTo(r.punchingDcr, 3)}).`,
      cite: [CITE_PUNCHING],
    });
  }
  if (!r.jointSpacingUnreinforcedOk) {
    issues.push({
      severity: "warning",
      message: `Joint spacing L_joint = ${roundTo(r.jointSpacingFt, 1)} ft exceeds PCA maximum unreinforced control joint spacing 36h = ${roundTo(r.maxUnreinforcedJointSpacingFt, 1)} ft. Provide continuous temperature/shrinkage reinforcement As >= ${roundTo(r.subgradeDragSteelInSqPerFt, 4)} in^2/ft per ACI 360R §6.2 or tighten joint spacing.`,
      cite: [CITE_SUBGRADE_DRAG],
    });
  }
  if (r.loadPosition !== "interior") {
    issues.push({
      severity: "warning",
      message: `Direct shear uses the ${r.loadPosition === "corner" ? "corner" : "edge"} perimeter for a flush contact, without credit for joint transfer. Check actual edge distances, load groups and eccentric moments separately.`,
      cite: [CITE_PUNCHING],
    });
  }
  issues.push({ severity: "info", message: SLAB_ON_GRADE_DESIGN_SCOPE_NOTE, cite: [CITE_ACI360_CONC] });
  issues.push({ severity: "info", message: SLAB_ON_GRADE_DESIGN_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const SLAB_ON_GRADE_DESIGN_EXAMPLE: SlabOnGradeDesignInput = {
  mark: "SOG-1",
  thickness_in: 12.0,
  fc_psi: 4000,
  subgrade_modulus_pci: 150,
  safety_factor: 2.0,
  wheel_load_lb: 8500,
  contact_area_in2: 36,
  load_position: "interior_and_edge",
  load_transfer_factor: 0.25,
  wheel_spacing_in: 42,
  uniform_load_psf: 400,
  joint_spacing_ft: 15,
  subgrade_friction_factor: 1.5,
  steel_fy_ksi: 60,
};

export const SLAB_ON_GRADE_DESIGN_CALC = defineCalc({
  id: SLAB_ON_GRADE_DESIGN_CALC_ID,
  version: SLAB_ON_GRADE_DESIGN_CALC_VERSION,
  domain: "struct",
  title: "ACI 360R-10 / PCA industrial concrete slab-on-grade design",
  summary:
    "Industrial slab-on-grade thickness and stress design per ACI 360R-10, PCA, and Westergaard: stiffness and rupture from material properties or test values, interior/edge/corner wheel and rack post flexural stresses with zero joint transfer by default and two equal peaks unless project pair analysis is supplied, Rice/Hetenyi uniform aisle hogging stress, ACI 318-19 §22.6.5 two-way punching shear, and ACI 360R §6.2 subgrade drag temperature/shrinkage steel.",
  codeFamily: null,
  needsModel: false,
  input: slabOnGradeDesignInputSchema,
  example: SLAB_ON_GRADE_DESIGN_EXAMPLE,
  references: SLAB_ON_GRADE_DESIGN_REFERENCES,
  run: (input) => runSlabOnGradeDesign(input),
});
