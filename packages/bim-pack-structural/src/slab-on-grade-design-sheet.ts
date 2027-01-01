// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  SLAB_ON_GRADE_DESIGN_INPUTS_NOTE,
  SLAB_ON_GRADE_DESIGN_SCOPE_NOTE,
  SLAB_ON_GRADE_DESIGN_SHEET_ID,
  runSlabOnGradeDesign,
  slabOnGradeDesignInputSchema,
  type SlabOnGradeDesignInput,
} from "./slab-on-grade-design";

/**
 * `struct.slab_on_grade_design` as a live calculation block on a sheet
 * (ACI 360R-10 / PCA / Westergaard / ACI 318-19 §22.6.5).
 * Validates and solves through the exact same Zod schema and solver as
 * `CALC_POINT` so script and sheet outputs never diverge.
 */

export { SLAB_ON_GRADE_DESIGN_SHEET_ID } from "./slab-on-grade-design-id";

export const SLAB_ON_GRADE_DESIGN_NUMBER_FIELDS = [
  "thickness_in",
  "fc_psi",
  "modulus_of_rupture_psi",
  "safety_factor",
  "subgrade_modulus_pci",
  "poisson_ratio",
  "concrete_unit_weight_pcf",
  "concrete_modulus_psi",
  "lambda_concrete",
  "wheel_load_lb",
  "contact_area_in2",
  "plate_length_in",
  "plate_width_in",
  "load_transfer_factor",
  "wheel_spacing_in",
  "wheel_interaction_factor",
  "uniform_load_psf",
  "effective_depth_in",
  "load_factor_punching",
  "joint_spacing_ft",
  "subgrade_friction_factor",
  "steel_fy_ksi",
] as const;

export const SLAB_ON_GRADE_DESIGN_STRING_FIELDS = [
  "mark",
  "basis",
  "wheel_interaction_source",
  "load_position",
] as const;

const KNOWN_FIELDS = new Set<string>([
  ...SLAB_ON_GRADE_DESIGN_NUMBER_FIELDS,
  ...SLAB_ON_GRADE_DESIGN_STRING_FIELDS,
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2): string =>
  roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });

/** Clean sheet text: printable ASCII-safe glyphs and never a pipe character (`|`) in cell text. */
const clean = (s: string): string =>
  printableCalcText(s)
    .replace(/\s+/g, " ")
    .replace(/\|/g, "/")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "Sec. ")
    .trim();

/** Convert typed `SlabOnGradeDesignInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function slabOnGradeDesignSheetOptions(
  input: SlabOnGradeDesignInput,
): { readonly options: Record<string, string | number> } | { readonly refused: string } {
  const parsed = slabOnGradeDesignInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The slab-on-grade block's inputs aren't valid: ${first ? `${first.path.join(".") || "inputs"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  const options: Record<string, string | number> = {
    thickness_in: i.thickness_in,
    fc_psi: i.fc_psi,
    safety_factor: i.safety_factor,
    subgrade_modulus_pci: i.subgrade_modulus_pci,
    poisson_ratio: i.poisson_ratio,
    concrete_unit_weight_pcf: i.concrete_unit_weight_pcf,
    ...(i.lambda_concrete === undefined ? {} : { lambda_concrete: i.lambda_concrete }),
    wheel_load_lb: i.wheel_load_lb,
    load_position: i.load_position,
    load_transfer_factor: i.load_transfer_factor,
    uniform_load_psf: i.uniform_load_psf,
    load_factor_punching: i.load_factor_punching,
    subgrade_friction_factor: i.subgrade_friction_factor,
    steel_fy_ksi: i.steel_fy_ksi,
  };
  if (i.mark !== undefined) options.mark = i.mark;
  if (i.basis !== undefined) options.basis = i.basis;
  if (i.concrete_modulus_psi !== undefined) options.concrete_modulus_psi = i.concrete_modulus_psi;
  if (i.modulus_of_rupture_psi !== undefined) options.modulus_of_rupture_psi = i.modulus_of_rupture_psi;
  if (i.contact_area_in2 !== undefined) options.contact_area_in2 = i.contact_area_in2;
  if (i.plate_length_in !== undefined) options.plate_length_in = i.plate_length_in;
  if (i.plate_width_in !== undefined) options.plate_width_in = i.plate_width_in;
  if (i.wheel_interaction_factor !== undefined) options.wheel_interaction_factor = i.wheel_interaction_factor;
  if (i.wheel_interaction_source !== undefined) options.wheel_interaction_source = i.wheel_interaction_source;
  if (i.wheel_spacing_in !== undefined) options.wheel_spacing_in = i.wheel_spacing_in;
  if (i.effective_depth_in !== undefined) options.effective_depth_in = i.effective_depth_in;
  if (i.joint_spacing_ft !== undefined) options.joint_spacing_ft = i.joint_spacing_ft;
  return { options };
}

/** Rebuild structured `struct.slab_on_grade_design` calc inputs from flat sheet block options. */
export function slabOnGradeDesignInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((name) => !KNOWN_FIELDS.has(name))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The slab-on-grade block doesn't take ${unknown.join(", ")}: pass thickness_in, fc_psi, subgrade_modulus_pci, wheel_load_lb, contact_area_in2 (or plate_length_in + plate_width_in), and optional ACI 360R parameters.`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const field of [...SLAB_ON_GRADE_DESIGN_STRING_FIELDS, ...SLAB_ON_GRADE_DESIGN_NUMBER_FIELDS]) {
    if (opts[field] !== undefined) inputs[field] = opts[field];
  }
  return { inputs };
}

export function slabOnGradeDesignSheetSpec(
  request: CalcSheetBuildRequest,
): CalcSheetSpec | { readonly refused: string } {
  const read = slabOnGradeDesignInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = slabOnGradeDesignInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The slab-on-grade block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }

  let r: ReturnType<typeof runSlabOnGradeDesign>["detail"];
  try {
    r = runSlabOnGradeDesign(parsed.data).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = r.mark ?? "SOG";
  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 2): CalcSheetInput => ({
    key,
    label: clean(label),
    unit,
    bind: { from: "typed", value },
    basis: clean(basis),
    maximumFractionDigits,
  });

  const contactBasis =
    r.contactGeometry === "rectangular"
      ? `Rect. ${r.plateLengthIn}x${r.plateWidthIn} in (a = ${fmt(r.contactRadiusIn, 2)} in, b = ${fmt(r.modifiedRadiusIn, 2)} in)`
      : `Circular equiv. (a = ${fmt(r.contactRadiusIn, 2)} in, b = ${fmt(r.modifiedRadiusIn, 2)} in)`;

  const inputs: CalcSheetInput[] = [
    typed("slab_thickness", "Trial slab thickness h", "in", r.thicknessIn, `f'c = ${r.fcPsi} psi, Ec = ${fmt(r.concreteModulusPsi, 0)} psi (${parsed.data.concrete_modulus_psi === undefined ? "estimated" : "given"}), nu = ${r.poissonRatio}`, 2),
    typed("rupture_modulus", "Modulus of rupture fr", "psi", r.modulusOfRupturePsi, r.modulusOfRuptureDefaulted ? `ACI 318-19 7.5*lambda*sqrt(f'c), lambda = ${fmt(r.lambdaConcrete, 3)}; SF = ${r.safetyFactor}` : `Test fr; SF = ${r.safetyFactor}`, 2),
    typed("safety_factor", "Flexural safety factor SF", "1", r.safetyFactor, "ACI 360R / PCA fatigue safety factor", 2),
    typed("subgrade_k", "Subgrade modulus k", "pci", r.subgradeModulusPci, `Radius of relative stiffness l = ${fmt(r.radiusOfRelativeStiffnessIn, 2)} in`, 1),
    typed("wheel_load", "Concentrated wheel / post load P", "lbf", r.wheelLoadLb, `Position: ${r.loadPosition}; LT = ${r.loadTransferFactor}; F_dual = ${fmt(r.dualWheelFactor, 3)}${r.wheelSpacingIn === null ? "" : " at " + r.wheelSpacingIn + " in"}`, 0),
    typed("contact_area", "Loaded contact area Ac", "in2", roundTo(r.contactAreaInSq, 2), contactBasis, 2),
    typed("governing_stress", "Governing flexural stress", "psi", r.governingFlexuralStressPsi, `Governs: ${r.governingLoadCase}${r.uniformLoadPsf > 0 ? `; aisle w = ${r.uniformLoadPsf} psf` : ""}`, 2),
    typed("punching_demand", "Factored punching shear Vu", "lbf", r.factoredPunchingLoadLb, `Factor ${r.loadFactorPunching} x ${r.punchingLoadCount} x P (d = ${fmt(r.effectiveDepthIn, 2)} in, bo = ${fmt(r.punchingPerimeterIn, 2)} in)`, 0),
    typed("punching_cap", "Punching capacity phi*Vc", "lbf", r.punchingCapacityLb, `ACI 318-19 Sec. 22.6.5 (coeff = ${fmt(r.punchingCoeff, 2)}, lambda = ${r.lambdaConcrete}, size factor = ${fmt(r.punchingSizeFactor, 3)})`, 0),
  ];

  const stressRows: string[][] = [
    [
      "Interior load (Westergaard)",
      `${fmt(r.interiorStressPsi, 1)} psi`,
      `${fmt(r.allowableStressPsi, 1)} psi`,
      fmt(r.interiorStressPsi / r.allowableStressPsi, 3),
      r.loadPosition !== "interior" && r.loadPosition !== "interior_and_edge" ? "N/A" : r.interiorStressPsi <= r.allowableStressPsi ? "PASS" : "FAIL",
    ],
    [
      `Edge load (LT = ${fmt(r.loadTransferFactor, 2)})`,
      `${fmt(r.edgeStressPsi, 1)} psi (free ${fmt(r.edgeFreeStressPsi, 1)})`,
      `${fmt(r.allowableStressPsi, 1)} psi`,
      fmt(r.edgeStressPsi / r.allowableStressPsi, 3),
      r.loadPosition !== "edge" && r.loadPosition !== "interior_and_edge" ? "N/A" : r.edgeStressPsi <= r.allowableStressPsi ? "PASS" : "FAIL",
    ],
    [
      "Corner load (Westergaard)",
      `${fmt(r.cornerStressPsi, 1)} psi`,
      `${fmt(r.allowableStressPsi, 1)} psi`,
      fmt(r.cornerStressPsi / r.allowableStressPsi, 3),
      r.loadPosition !== "corner" ? "N/A" : r.cornerStressPsi <= r.allowableStressPsi ? "PASS" : "FAIL",
    ],
    [
      "Uniform aisle hogging (Rice)",
      r.uniformLoadPsf > 0 ? `${fmt(r.uniformAisleStressPsi, 1)} psi (${r.uniformLoadPsf} psf)` : "0.0 psi (not applied)",
      `${fmt(r.allowableStressPsi, 1)} psi`,
      fmt(r.uniformAisleStressPsi / r.allowableStressPsi, 3),
      r.uniformLoadPsf === 0 ? "N/A" : r.uniformAisleStressPsi <= r.allowableStressPsi ? "PASS" : "FAIL",
    ],
  ];

  const shearAndDragRows: string[][] = [
    [
      "Two-way punching (ACI 318-19)",
      `Vu = ${fmt(r.factoredPunchingLoadLb, 0)} lb`,
      `phi*Vc = ${fmt(r.punchingCapacityLb, 0)} lb (${r.loadPosition === "interior_and_edge" ? "edge" : r.loadPosition} bo = ${fmt(r.punchingPerimeterIn, 1)} in)`,
      fmt(r.punchingDcr, 3),
      r.punchingOk ? "PASS" : "FAIL",
    ],
    [
      "Subgrade drag steel (ACI 360R)",
      `L = ${fmt(r.jointSpacingFt, 1)} ft, w = ${fmt(r.slabSelfWeightPsf, 1)} psf`,
      `As = ${fmt(r.subgradeDragSteelInSqPerFt, 4)} in2/ft (mu = ${fmt(r.subgradeFrictionFactor, 2)}, fy = ${r.steelFyKsi} ksi)`,
      `rho = ${fmt(r.subgradeDragSteelRatio * 100, 3)}%`,
      r.jointSpacingUnreinforcedOk ? "OK" : "REINF",
    ],
    [
      "PCA control joint spacing",
      `L_joint = ${fmt(r.jointSpacingFt, 1)} ft`,
      `PCA 24h-36h: ${fmt(r.minRecommendedJointSpacingFt, 1)}-${fmt(r.maxUnreinforcedJointSpacingFt, 1)} ft`,
      fmt(r.jointSpacingFt / r.maxUnreinforcedJointSpacingFt, 2),
      r.jointSpacingUnreinforcedOk ? "OK" : "GT 36h",
    ],
  ];

  const summaryRows: string[][] = [
    [
      clean(mark),
      `h = ${fmt(r.thicknessIn, 1)} in (f'c = ${r.fcPsi} psi, k = ${r.subgradeModulusPci} pci)`,
      `Flex ${fmt(r.flexuralDcr, 3)} (${r.governingLoadCase}), Punch ${fmt(r.punchingDcr, 3)}`,
      r.recommendedThicknessIn !== null ? `Min h = ${fmt(r.recommendedThicknessIn, 1)} in` : "None through 48 in",
      r.status.toUpperCase(),
    ],
  ];

  return {
    template: SLAB_ON_GRADE_DESIGN_SHEET_ID,
    title: clean(`ACI 360R-10 slab-on-grade design - ${mark} (${r.status.toUpperCase()})`),
    inputs,
    lookups: [],
    steps: [
      { key: "allowable_stress", label: "Allowable flexural stress f_allow = fr / SF", formula: "{rupture_modulus} / {safety_factor}", unit: "psi" },
      { key: "flexural_ratio", label: "Governing flexural DCR = sigma_gov / f_allow", formula: "{governing_stress} / {allowable_stress}", unit: "1" },
      { key: "punching_ratio", label: "Two-way punching shear DCR = Vu / (phi*Vc)", formula: "{punching_demand} / {punching_cap}", unit: "1" },
    ],
    checks: [],
    citations: [
      { section: "ACI 360R-10 Ch. 7 / PCA", edition: "2010", note: clean("Westergaard interior, doweled edge, and corner slab stresses with radius of relative stiffness l") },
      { section: "ACI 360R-10 Sec. 7.2.4", edition: "2010", note: clean("Rice / Hetenyi uniform aisle storage negative bending stress M = 0.168*q/lambda^2") },
      { section: "ACI 318-19 Sec. 22.6.5", edition: "2019", note: clean("Two-way punching shear phi*Vc around circular or rectangular contact perimeter bo") },
      { section: "ACI 360R-10 Sec. 6.2", edition: "2010", note: clean("Subgrade drag temperature/shrinkage reinforcement As = mu*L*w/(2*0.75*fy) and PCA 24h-36h joints") },
      ...(r.wheelSpacingIn === null ? [] : [{ section: "Pair flexure", note: clean(r.wheelInteractionSource ?? "Two equal peaks, no spacing reduction") }]),
      ...(r.basis ? [{ section: "Project basis", note: clean(r.basis) }] : []),
      { section: "Basis", note: clean(SLAB_ON_GRADE_DESIGN_INPUTS_NOTE) },
      { section: "Not checked here", note: clean(SLAB_ON_GRADE_DESIGN_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "Flexural stress checks (Westergaard / PCA / Rice)",
        headers: ["Load Case", "Demand Stress", "Allowable", "DCR", "Status"],
        rows: stressRows.map((row) => row.map(clean)),
      },
      {
        title: "Punching shear, subgrade drag & joints",
        headers: ["Check", "Demand", "Capacity / Limit", "Ratio", "Status"],
        rows: shearAndDragRows.map((row) => row.map(clean)),
      },
      {
        title: "Governing slab-on-grade summary",
        headers: ["Mark", "Trial Slab & Subgrade", "Governing D/C Ratios", "Min h", "Status"],
        rows: summaryRows.map((row) => row.map(clean)),
      },
    ],
    result: {
      key: "flexural_ratio",
      label: clean(
        `Status: ${r.status.toUpperCase()}; Flexural DCR ${fmt(r.flexuralDcr, 3)}; Punching DCR ${fmt(r.punchingDcr, 3)}; Min h ${r.recommendedThicknessIn !== null ? `${fmt(r.recommendedThicknessIn, 1)} in` : "none through 48 in"}`,
      ),
    },
  };
}

export const SLAB_ON_GRADE_DESIGN_SHEET: CalcSheetTemplateRow = {
  id: SLAB_ON_GRADE_DESIGN_SHEET_ID,
  label: "ACI 360R-10 / PCA industrial slab-on-grade design",
  discipline: "structure",
  build: (_model, request) => slabOnGradeDesignSheetSpec(request),
  additionalReads: () => () => false,
};
