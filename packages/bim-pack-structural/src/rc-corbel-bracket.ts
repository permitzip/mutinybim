// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import {
  PHI_BEARING,
  PHI_SHEAR,
  REBAR,
  aci,
  barSizeSchema,
  developmentLength,
  type BarSize,
} from "./aci-concrete";
import {
  CalcRangeError,
  roundTo,
  type CalcCitation,
  type CalcIssueRow,
  type CalcStepRow,
  type CalcValueRow,
} from "./calc-inputs";
import { RC_CORBEL_BRACKET_CALC_ID, RC_CORBEL_BRACKET_CALC_VERSION } from "./rc-corbel-bracket-id";
import { RC_CORBEL_BRACKET_REFERENCES } from "./rc-corbel-bracket-references";

/**
 * `struct.rc_corbel_bracket`: ACI 318-19 §16.5 concrete corbel and bracket design
 * covering §16.5.1.1 / §16.5.2.2 applicability limits, §22.9 shear-friction Avf
 * and maximum shear capacity cap, §16.5.4 flexure Af and direct tension An with
 * mandatory Nuc >= 0.2 Vu (§16.5.3.5), §16.5.5.1 primary tension steel Asc,
 * §16.5.5.2 closed horizontal stirrups Ah in upper (2/3)d, and §22.8.3.2
 * bearing plate concrete stress check.
 */

export { RC_CORBEL_BRACKET_CALC_ID, RC_CORBEL_BRACKET_CALC_VERSION } from "./rc-corbel-bracket-id";

export const RC_CORBEL_CONCRETE_TYPES = ["normalweight", "sand_lightweight", "all_lightweight"] as const;
export type RcCorbelConcreteType = (typeof RC_CORBEL_CONCRETE_TYPES)[number];

export const RC_CORBEL_INTERFACE_CONDITIONS = ["monolithic", "roughened_cold_joint", "unroughened_cold_joint"] as const;
export type RcCorbelInterfaceCondition = (typeof RC_CORBEL_INTERFACE_CONDITIONS)[number];

export type RcCorbelGoverningAscCriterion = "flexure_plus_tension" | "shear_friction_plus_tension" | "minimum_steel";
export type RcCorbelStatus = "PASS" | "FAIL" | "REQUIRED AREA";

export const RC_CORBEL_BRACKET_INPUTS_NOTE =
  "Inputs taken as given: concrete strength f'c, steel yield strength fy, corbel dimensions, bearing plate dimensions, reinforcement areas, and factored loads Vu and Nuc are supplied by the engineer. Four hand-worked ACI 318-19 reference cases are attached.";

export const RC_CORBEL_BRACKET_SCOPE_NOTE =
  "ACI 318-19 §16.5 shear-friction design for brackets and corbels with av/d <= 1.0, Nuc <= Vu, and h_outer >= 0.5d. Outside this check: deep strut-and-tie modeling (Chapter 23) for av/d > 1.0, weld sizing for front transverse anchor bars or bearing plates, column shear/moment transfer behind the corbel, and cyclic seismic detailing.";

export const PHI_CORBEL = PHI_SHEAR; // 0.75 for all §16.5 checks per §16.5.3.1
export const FY_SHEAR_FRICTION_CAP_PSI = 60_000;

export const rcCorbelBracketInputSchema = z
  .object({
    mark: z.string().trim().min(1).max(80).optional(),
    /** Corbel width b parallel to column face, in. */
    width_in: z.number().finite().positive().max(240),
    /** Overall corbel depth h at face of column/support, in. */
    depth_at_face_in: z.number().finite().positive().max(240),
    /** Effective depth d at column face, in (omit to compute from depth_at_face_in - cover_to_tie_centroid_in). */
    effective_depth_in: z.number().finite().positive().max(240).optional(),
    /** Distance from top face to centroid of primary tension steel, in (used when effective_depth_in is omitted; defaults to 2.0 in). */
    cover_to_tie_centroid_in: z.number().finite().positive().max(24).optional(),
    /** Overall depth h_outer at outside edge of bearing area, in (must satisfy h_outer >= 0.5*d per §16.5.2.2). */
    depth_at_outer_bearing_in: z.number().finite().positive().max(240),
    /** Shear span av from column face to centerline of vertical load Vu, in (must satisfy av/d <= 1.0 per §16.5.1.1(a)). */
    shear_span_in: z.number().finite().positive().max(240),
    /** Bearing plate width bp parallel to column face, in (must satisfy bp <= width_in). */
    bearing_plate_width_in: z.number().finite().positive().max(240),
    /** Bearing plate length lp perpendicular to column face, in. */
    bearing_plate_length_in: z.number().finite().positive().max(120),
    /** Optional supporting concrete confinement area A2 >= A1 for §22.8.3.2 sqrt(A2/A1) <= 2.0 modifier, in^2. */
    confinement_area_in2: z.number().finite().positive().max(50_000).optional(),
    /** Specified concrete compressive strength f'c, psi. */
    fc_psi: z.number().finite().min(2500).max(15_000),
    /** Specified reinforcement yield strength fy, psi (capped at 60,000 psi for §22.9.1.4 shear-friction). */
    fy_psi: z.number().finite().min(40_000).max(80_000),
    /** Concrete weight classification per Table 19.2.4.2. */
    concrete_type: z.enum(RC_CORBEL_CONCRETE_TYPES).default("normalweight"),
    /** Shear-transfer interface condition per Table 22.9.4.2. */
    interface_condition: z.enum(RC_CORBEL_INTERFACE_CONDITIONS).default("monolithic"),
    /** Factored vertical shear force Vu, kips. */
    vu_kips: z.number().finite().positive().max(10_000),
    /** Factored horizontal tensile force Nuc, kips (raised to >= 0.2*Vu per §16.5.3.5 unless special_provisions_prevent_tension is true). */
    nuc_kips: z.number().finite().nonnegative().max(10_000).default(0),
    /** Set true only when special provisions are made to prevent tensile forces per §16.5.3.5. */
    special_provisions_prevent_tension: z.boolean().default(false),
    /** Optional provided primary tension reinforcement area Asc, in^2 (omit to auto-recommend). */
    provided_asc_in2: z.number().finite().positive().max(100).optional(),
    /** Optional provided closed horizontal stirrups/ties area Ah within upper (2/3)d, in^2 (omit to auto-recommend). */
    provided_ah_in2: z.number().finite().positive().max(100).optional(),
    /** Optional primary tension bar size for computing rear column development length ld (§25.4.2.4). */
    primary_bar_size: barSizeSchema.optional(),
    /** Optional design criteria / calculation provenance note. */
    design_criteria_source: z.string().trim().min(3).max(200).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    if (i.effective_depth_in !== undefined && i.cover_to_tie_centroid_in !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["cover_to_tie_centroid_in"],
        message: "Provide either effective_depth_in or cover_to_tie_centroid_in, not both",
      });
    }
    const d = i.effective_depth_in ?? i.depth_at_face_in - (i.cover_to_tie_centroid_in ?? 2.0);
    if (d <= 0) {
      ctx.addIssue({
        code: "custom",
        path: [i.effective_depth_in !== undefined ? "effective_depth_in" : "cover_to_tie_centroid_in"],
        message: "Effective depth d must be positive",
      });
    }
    if (d >= i.depth_at_face_in) {
      ctx.addIssue({
        code: "custom",
        path: ["effective_depth_in"],
        message: "Effective depth effective_depth_in must be less than overall depth depth_at_face_in",
      });
    }
    if (i.depth_at_outer_bearing_in > i.depth_at_face_in) {
      ctx.addIssue({
        code: "custom",
        path: ["depth_at_outer_bearing_in"],
        message: "Outer bearing depth depth_at_outer_bearing_in cannot exceed depth_at_face_in",
      });
    }
    if (i.bearing_plate_width_in > i.width_in) {
      ctx.addIssue({
        code: "custom",
        path: ["bearing_plate_width_in"],
        message: "Bearing plate width bearing_plate_width_in cannot exceed corbel width_in",
      });
    }
    const a1 = i.bearing_plate_width_in * i.bearing_plate_length_in;
    if (i.confinement_area_in2 !== undefined && i.confinement_area_in2 < a1) {
      ctx.addIssue({
        code: "custom",
        path: ["confinement_area_in2"],
        message: `Confinement area confinement_area_in2 must be at least bearing area A1 = ${roundTo(a1, 2)} in2`,
      });
    }
  });

export type RcCorbelBracketInput = z.input<typeof rcCorbelBracketInputSchema>;
export type RcCorbelBracketParsed = z.output<typeof rcCorbelBracketInputSchema>;

export interface RcCorbelBracketResult {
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
  readonly primaryBarSizeForLd: BarSize;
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

const CITE_APPLICABILITY = aci("16.5.1.1", "corbel and bracket applicability limits av/d <= 1.0 and Nuc <= Vu");
const CITE_OUTER_DEPTH = aci("16.5.2.2", "depth at outside edge of bearing area >= 0.5*d");
const CITE_PHI = aci("16.5.3.1", "strength reduction factor phi = 0.75 for all bracket and corbel design calculations");
const CITE_MOMENT = aci("16.5.3.4", "factored moment at face of support Mu = Vu*av + Nuc*(h - d)");
const CITE_MIN_TENSION = aci("16.5.3.5", "minimum factored horizontal tensile force Nuc >= 0.2*Vu unless special provisions prevent tension");
const CITE_SHEAR_CAP = aci("16.5.2.4–5 / Table 22.9.4.4", "maximum shear-friction strength Vn,max");
const CITE_LAMBDA = aci("Table 19.2.4.2", "lightweight concrete modification factor lambda");
const CITE_MU = aci("Table 22.9.4.2", "coefficient of friction mu for shear-friction transfer");
const CITE_FY_CAP = aci("22.9.1.4", "shear-friction reinforcement design yield strength fy <= 60,000 psi");
const CITE_AVF = aci("22.9.4.2", "shear-friction reinforcement Avf = Vu / (phi * mu * fy)");
const CITE_AF = aci("16.5.4.2", "flexural reinforcement Af resisting Mu = Vu*av + Nuc*(h - d) with phi = 0.75");
const CITE_AN = aci("16.5.4.3", "direct tension reinforcement An = Nuc / (phi * fy)");
const CITE_ASC = aci("16.5.5.1", "primary tension reinforcement Asc >= max(Af + An, (2/3)*Avf + An, 0.04*(f'c/fy)*b*d)");
const CITE_AH = aci("16.5.5.2", "closed horizontal stirrups or ties Ah >= 0.5*(Asc - An) distributed within upper (2/3)*d");
const CITE_BEARING = aci("22.8.3.2", "nominal concrete bearing strength Bn = 0.85*f'c*A1*min(sqrt(A2/A1), 2.0)");
const CITE_PHI_BEARING = aci("Table 21.2.1", "strength reduction factor phi = 0.65 for bearing on concrete");
const CITE_ANCHORAGE = aci("16.5.6.3 / 16.5.6.6", "positive front anchorage of primary tension bars and bearing plate position");
const CITE_LD = aci("25.4.2.4", "straight tension development length ld of primary bars into supporting column");
const CITE_INPUTS: CalcCitation = {
  source: "design_criteria",
  code: "Calc inputs",
  edition: null,
  clause: "geometry, materials, and factored loads as given",
  detail: "corbel geometry, material strengths, bearing plate size, and factored Vu/Nuc supplied by the engineer",
  text: "Corbel geometry, material strengths, and factored loads Vu/Nuc as given (calc inputs)",
};

const LAMBDA_BY_TYPE: Readonly<Record<RcCorbelConcreteType, number>> = {
  normalweight: 1.0,
  sand_lightweight: 0.85,
  all_lightweight: 0.75,
};

const MU_BASE_BY_INTERFACE: Readonly<Record<RcCorbelInterfaceCondition, number>> = {
  monolithic: 1.4,
  roughened_cold_joint: 1.0,
  unroughened_cold_joint: 0.6,
};

function recommendPrimaryBars(ascReqIn2: number, widthIn: number): { readonly label: string; readonly barSize: BarSize } {
  const candidates: readonly BarSize[] = ["#5", "#6", "#7", "#8", "#9"];
  for (const size of candidates) {
    const info = REBAR[size] as { readonly db: number; readonly area: number };
    const count = Math.max(2, Math.ceil(ascReqIn2 / info.area));
    // Check rough horizontal fit: 3 in total side cover + spacing >= max(1.5, 2*db)
    const minWidth = 3.0 + count * info.db + (count - 1) * Math.max(1.5, 1.5 * info.db);
    if (count <= 8 && minWidth <= widthIn + 0.5) {
      return {
        label: `${count}-${size} (${roundTo(count * info.area, 2)} in2)`,
        barSize: size,
      };
    }
  }
  const info = REBAR["#9"] as { readonly db: number; readonly area: number };
  const count = Math.max(2, Math.ceil(ascReqIn2 / info.area));
  return { label: `${count}-#9 (${roundTo(count * info.area, 2)} in2)`, barSize: "#9" };
}

function recommendClosedStirrups(ahReqIn2: number): string {
  const candidates: readonly BarSize[] = ["#3", "#4", "#5"];
  for (const size of candidates) {
    const info = REBAR[size] as { readonly db: number; readonly area: number };
    const legsPerTie = 2; // closed horizontal stirrup provides 2 legs crossing the crack
    const ties = Math.max(2, Math.ceil(ahReqIn2 / (legsPerTie * info.area)));
    if (ties <= 6) {
      const area = ties * legsPerTie * info.area;
      return `${ties}-${size} closed ties (${ties * legsPerTie} legs = ${roundTo(area, 2)} in2)`;
    }
  }
  const info = REBAR["#5"] as { readonly db: number; readonly area: number };
  const ties = Math.max(2, Math.ceil(ahReqIn2 / (2 * info.area)));
  return `${ties}-#5 closed ties (${ties * 2} legs = ${roundTo(ties * 2 * info.area, 2)} in2)`;
}

/** Pure ACI 318-19 §16.5 concrete corbel and bracket design calculation. */
export function rcCorbelBracket(i: RcCorbelBracketParsed): RcCorbelBracketResult {
  const b = i.width_in;
  const h = i.depth_at_face_in;
  const d = i.effective_depth_in ?? h - (i.cover_to_tie_centroid_in ?? 2.0);
  const coverToCentroidIn = h - d;
  const hOuter = i.depth_at_outer_bearing_in;
  const outerDepthMinIn = 0.5 * d;
  const av = i.shear_span_in;
  const avOverD = av / d;

  const fc = i.fc_psi;
  const fy = i.fy_psi;
  const fyShearFrictionPsi = Math.min(fy, FY_SHEAR_FRICTION_CAP_PSI);
  const fyShearFrictionCapped = fy > FY_SHEAR_FRICTION_CAP_PSI;

  const lambda = LAMBDA_BY_TYPE[i.concrete_type];
  const muFriction = MU_BASE_BY_INTERFACE[i.interface_condition] * lambda;

  const vu = i.vu_kips;
  const nucInput = i.nuc_kips;
  const nucMinRequiredKips = 0.2 * vu;
  const nucMinGoverned = !i.special_provisions_prevent_tension && nucInput < nucMinRequiredKips - 1e-9;
  const nucDesignKips = i.special_provisions_prevent_tension ? nucInput : Math.max(nucInput, nucMinRequiredKips);

  // §16.5.1.1 & §16.5.2.2 applicability flags
  const avOverDOk = avOverD <= 1.0 + 1e-9;
  const outerDepthOk = hOuter >= outerDepthMinIn - 1e-9;
  const nucLimitOk = nucDesignKips <= vu + 1e-9;

  // §16.5.3.4 factored moment at column face (in-kips)
  const muFactoredInKips = vu * av + nucDesignKips * (h - d);

  // §16.5.2.4–5 / Table 22.9.4.4 maximum shear-friction cap
  let shearCapStressPsi: number;
  let shearCapRule: string;
  if (i.concrete_type === "normalweight" && i.interface_condition === "monolithic") {
    const capA = 0.2 * fc;
    const capB = 480 + 0.08 * fc;
    const capC = 1600;
    shearCapStressPsi = Math.min(capA, capB, capC);
    shearCapRule =
      shearCapStressPsi === capA
        ? "0.2*f'c (normalweight monolithic)"
        : shearCapStressPsi === capB
          ? "480 + 0.08*f'c (normalweight monolithic)"
          : "1600 psi cap (normalweight monolithic)";
  } else {
    const capA = 0.2 * fc;
    const capB = 800;
    shearCapStressPsi = Math.min(capA, capB);
    shearCapRule =
      shearCapStressPsi === capA
        ? "0.2*f'c (lightweight or non-monolithic)"
        : "800 psi cap (lightweight or non-monolithic)";
  }
  if (lambda < 1) {
    // §16.5.2.5 reduces both stress limits with av/d. Outside the applicable
    // range, keep the end-of-range bound and report the geometry failure.
    const ratio = Math.min(avOverD, 1);
    shearCapStressPsi = Math.min((0.2 - 0.07 * ratio) * fc, 800 - 280 * ratio);
    shearCapRule = "min((0.2 - 0.07av/d)f'c, 800 - 280av/d) lightweight";
  }
  const vnMaxKips = (shearCapStressPsi * b * d) / 1000;
  const phiVnMaxKips = PHI_CORBEL * vnMaxKips;
  const shearCapUtilization = vu / phiVnMaxKips;
  const shearCapOk = vu <= phiVnMaxKips + 1e-9;

  // §22.9.4.2 shear-friction steel Avf and §16.5.4.3 direct tension steel An (all with phi = 0.75)
  const avfIn2 = (vu * 1000) / (PHI_CORBEL * muFriction * fyShearFrictionPsi);
  const anIn2 = (nucDesignKips * 1000) / (PHI_CORBEL * fy);

  // §16.5.4.2 flexural steel Af via exact rectangular stress block equilibrium with phi = 0.75
  const rnPsi = (muFactoredInKips * 1000) / (PHI_CORBEL * b * d * d);
  const flexDiscriminant = 1 - (2 * rnPsi) / (0.85 * fc);
  const flexureSectionOk = flexDiscriminant >= 0;
  const afIn2 = flexureSectionOk ? ((0.85 * fc * b * d) / fy) * (1 - Math.sqrt(flexDiscriminant)) : null;

  // §16.5.5.1 primary tension steel Asc
  const ascMinIn2 = 0.04 * (fc / fy) * b * d;
  const ascFlexPlusTensionIn2 = afIn2 !== null ? afIn2 + anIn2 : null;
  const ascShearFrictionPlusTensionIn2 = (2 / 3) * avfIn2 + anIn2;

  let ascReqIn2: number;
  let ascGoverning: RcCorbelGoverningAscCriterion;
  const flexBranch = ascFlexPlusTensionIn2 ?? 0;
  if (flexBranch >= ascShearFrictionPlusTensionIn2 - 1e-12 && flexBranch >= ascMinIn2 - 1e-12 && ascFlexPlusTensionIn2 !== null) {
    ascReqIn2 = ascFlexPlusTensionIn2;
    ascGoverning = "flexure_plus_tension";
  } else if (ascShearFrictionPlusTensionIn2 >= ascMinIn2 - 1e-12) {
    ascReqIn2 = ascShearFrictionPlusTensionIn2;
    ascGoverning = "shear_friction_plus_tension";
  } else {
    ascReqIn2 = ascMinIn2;
    ascGoverning = "minimum_steel";
  }

  const providedAscIn2 = i.provided_asc_in2 ?? null;
  const ascAutoRecommended = providedAscIn2 === null;
  const primarySteelUtilization = providedAscIn2 !== null ? ascReqIn2 / providedAscIn2 : null;
  const primarySteelOk = flexureSectionOk && (providedAscIn2 !== null && providedAscIn2 >= ascReqIn2 - 1e-9);

  // §16.5.5.2 closed horizontal stirrups/ties Ah distributed within upper (2/3)d
  const ahReqIn2 = Math.max(0, 0.5 * (ascReqIn2 - anIn2));
  const stirrupZoneDepthIn = (2 / 3) * d;
  const providedAhIn2 = i.provided_ah_in2 ?? null;
  const ahAutoRecommended = providedAhIn2 === null;
  const stirrupSteelUtilization = providedAhIn2 !== null ? ahReqIn2 / providedAhIn2 : null;
  const stirrupSteelOk = providedAhIn2 !== null && providedAhIn2 >= ahReqIn2 - 1e-9;

  // §22.8.3.2 bearing plate concrete stress check (phi = 0.65)
  const bearingAreaIn2 = i.bearing_plate_width_in * i.bearing_plate_length_in;
  const confinementAreaIn2 = i.confinement_area_in2 ?? null;
  const bearingConfinementFactor =
    confinementAreaIn2 !== null ? Math.min(Math.sqrt(confinementAreaIn2 / bearingAreaIn2), 2.0) : 1.0;
  const bnKips = (0.85 * fc * bearingAreaIn2 * bearingConfinementFactor) / 1000;
  const phiBnKips = PHI_BEARING * bnKips;
  const bearingStressAppliedPsi = (vu * 1000) / bearingAreaIn2;
  const bearingStressCapacityPsi = PHI_BEARING * 0.85 * fc * bearingConfinementFactor;
  const bearingUtilization = vu / phiBnKips;
  const bearingOk = vu <= phiBnKips + 1e-9;

  // Practical bar recommendations and rear column development length (§25.4.2.4)
  const barRec = recommendPrimaryBars(ascReqIn2, b);
  const recommendedPrimaryBars = barRec.label;
  const recommendedStirrups = recommendClosedStirrups(ahReqIn2);
  const primaryBarSizeForLd = i.primary_bar_size ?? barRec.barSize;
  const ldCalc = developmentLength(primaryBarSizeForLd, fy, fc, lambda, Math.max(1.5, coverToCentroidIn), Math.max(2.5, b / 4));
  const developmentLengthStraightIn = ldCalc.ld;
  const developmentLengthTopBarIn = Math.max(12, h > 12 ? 1.3 * ldCalc.ld : ldCalc.ld);

  const frontAnchorageNote =
    "Anchor primary tension bars Asc at front face with a structural weld to a transverse bar of at least equal size, a weld to the bearing plate, or headed/looped bars (§16.5.6.3); bearing area must not project past the straight bar portion or interior face of the transverse anchor bar (§16.5.6.6).";
  const rearDevelopmentNote = `Develop ${primaryBarSizeForLd} primary tension bars into the supporting column for at least ld = ${roundTo(developmentLengthStraightIn, 1)} in straight (${roundTo(developmentLengthTopBarIn, 1)} in with psi_t = 1.3 if >12 in fresh concrete cast below) or use a standard 90-degree hook / mechanical head (§25.4).`;

  const failedChecks: string[] = [];
  if (!avOverDOk) failedChecks.push("av_over_d_limit");
  if (!outerDepthOk) failedChecks.push("outer_depth_limit");
  if (!nucLimitOk) failedChecks.push("nuc_upper_limit");
  if (!shearCapOk) failedChecks.push("max_shear_friction_cap");
  if (!flexureSectionOk) failedChecks.push("flexure_concrete_capacity");
  if (!ascAutoRecommended && !primarySteelOk) failedChecks.push("primary_tension_steel");
  if (!ahAutoRecommended && !stirrupSteelOk) failedChecks.push("closed_horizontal_stirrups");
  if (!bearingOk) failedChecks.push("bearing_plate_stress");

  const status: RcCorbelStatus = failedChecks.length ? "FAIL" : ascAutoRecommended || ahAutoRecommended ? "REQUIRED AREA" : "PASS";
  const overallPass = status === "PASS";

  const checkFinite = [
    d,
    avOverD,
    muFactoredInKips,
    vnMaxKips,
    phiVnMaxKips,
    shearCapUtilization,
    avfIn2,
    anIn2,
    ascMinIn2,
    ascReqIn2,
    ahReqIn2,
    bnKips,
    phiBnKips,
    bearingUtilization,
    developmentLengthStraightIn,
  ];
  if (!checkFinite.every((n) => Number.isFinite(n))) throw new CalcRangeError();

  return {
    status,
    overallPass,
    failedChecks,
    mark: i.mark ?? null,
    widthIn: b,
    depthAtFaceIn: h,
    effectiveDepthIn: d,
    coverToCentroidIn,
    depthAtOuterBearingIn: hOuter,
    outerDepthMinIn,
    shearSpanIn: av,
    avOverD,
    bearingPlateWidthIn: i.bearing_plate_width_in,
    bearingPlateLengthIn: i.bearing_plate_length_in,
    bearingAreaIn2,
    confinementAreaIn2,
    bearingConfinementFactor,
    fcPsi: fc,
    fyPsi: fy,
    fyShearFrictionPsi,
    fyShearFrictionCapped,
    concreteType: i.concrete_type,
    interfaceCondition: i.interface_condition,
    lambda,
    muFriction,
    phiCorbel: PHI_CORBEL,
    phiBearing: PHI_BEARING,
    vuKips: vu,
    nucInputKips: nucInput,
    nucMinRequiredKips,
    nucDesignKips,
    nucMinGoverned,
    specialProvisionsPreventTension: i.special_provisions_prevent_tension,
    muFactoredInKips,
    shearCapStressPsi,
    shearCapRule,
    vnMaxKips,
    phiVnMaxKips,
    shearCapUtilization,
    avfIn2,
    anIn2,
    afIn2,
    flexureSectionOk,
    ascMinIn2,
    ascFlexPlusTensionIn2,
    ascShearFrictionPlusTensionIn2,
    ascReqIn2,
    ascGoverning,
    providedAscIn2,
    ascAutoRecommended,
    primarySteelUtilization,
    recommendedPrimaryBars,
    ahReqIn2,
    stirrupZoneDepthIn,
    providedAhIn2,
    ahAutoRecommended,
    stirrupSteelUtilization,
    recommendedStirrups,
    bnKips,
    phiBnKips,
    bearingStressAppliedPsi,
    bearingStressCapacityPsi,
    bearingUtilization,
    primaryBarSizeForLd,
    developmentLengthStraightIn,
    developmentLengthTopBarIn,
    frontAnchorageNote,
    rearDevelopmentNote,
    avOverDOk,
    outerDepthOk,
    nucLimitOk,
    shearCapOk,
    bearingOk,
    primarySteelOk,
    stirrupSteelOk,
  };
}

type Output = CalcOutput<RcCorbelBracketResult>;

export function runRcCorbelBracket(i: RcCorbelBracketParsed): Output {
  const r = rcCorbelBracket(i);

  const values: CalcValueRow[] = [
    { key: "effective_depth_in", label: "Effective depth d at column face", value: roundTo(r.effectiveDepthIn, 3), unit: "in", cite: [CITE_INPUTS] },
    { key: "av_over_d", label: "Shear span-to-depth ratio av / d", value: roundTo(r.avOverD, 3), unit: "ratio", cite: [CITE_APPLICABILITY] },
    { key: "outer_depth_min_in", label: "Minimum depth at outer bearing edge (0.5d)", value: roundTo(r.outerDepthMinIn, 2), unit: "in", cite: [CITE_OUTER_DEPTH] },
    { key: "lambda", label: "Lightweight concrete factor lambda", value: roundTo(r.lambda, 2), unit: "1", cite: [CITE_LAMBDA] },
    { key: "mu_friction", label: "Shear-friction coefficient mu", value: roundTo(r.muFriction, 3), unit: "1", cite: [CITE_MU, CITE_LAMBDA] },
    { key: "nuc_design_kips", label: "Design factored horizontal tension Nuc", value: roundTo(r.nucDesignKips, 2), unit: "kip", cite: [CITE_MIN_TENSION, CITE_APPLICABILITY] },
    { key: "mu_factored_in_kips", label: "Factored moment at column face Mu", value: roundTo(r.muFactoredInKips, 2), unit: "kip.in", cite: [CITE_MOMENT] },
    { key: "vn_max_kips", label: "Nominal maximum shear-friction cap Vn,max", value: roundTo(r.vnMaxKips, 2), unit: "kip", cite: [CITE_SHEAR_CAP] },
    { key: "phi_vn_max_kips", label: "Design maximum shear-friction cap phi*Vn,max", value: roundTo(r.phiVnMaxKips, 2), unit: "kip", cite: [CITE_SHEAR_CAP, CITE_PHI] },
    { key: "shear_cap_utilization", label: "Shear cap utilization Vu / (phi*Vn,max)", value: roundTo(r.shearCapUtilization, 3), unit: "ratio", cite: [CITE_SHEAR_CAP, CITE_PHI] },
    { key: "avf_sqin", label: "Shear-friction steel area Avf", value: roundTo(r.avfIn2, 3), unit: "in2", cite: [CITE_AVF, CITE_FY_CAP, CITE_PHI] },
    { key: "an_sqin", label: "Direct tension steel area An", value: roundTo(r.anIn2, 3), unit: "in2", cite: [CITE_AN, CITE_PHI] },
    {
      key: "af_sqin",
      label: "Flexural steel area Af",
      value: r.afIn2 !== null ? roundTo(r.afIn2, 3) : null,
      unit: r.afIn2 !== null ? "in2" : null,
      cite: [CITE_AF, CITE_PHI],
    },
    { key: "asc_min_sqin", label: "Minimum primary tension steel Asc,min", value: roundTo(r.ascMinIn2, 3), unit: "in2", cite: [CITE_ASC] },
    { key: "asc_req_sqin", label: "Required primary tension steel Asc,req", value: roundTo(r.ascReqIn2, 3), unit: "in2", cite: [CITE_ASC] },
    { key: "asc_governing", label: "Governing Asc criterion", value: r.ascGoverning, unit: null, cite: [CITE_ASC] },
    { key: "ah_req_sqin", label: "Required closed horizontal stirrups Ah,req", value: roundTo(r.ahReqIn2, 3), unit: "in2", cite: [CITE_AH] },
    { key: "stirrup_zone_depth_in", label: "Horizontal stirrup distribution depth (2/3)d", value: roundTo(r.stirrupZoneDepthIn, 2), unit: "in", cite: [CITE_AH] },
    { key: "bearing_area_sqin", label: "Bearing plate contact area", value: roundTo(r.bearingAreaIn2, 2), unit: "in2", cite: [CITE_BEARING] },
    { key: "bearing_confinement_factor", label: "Bearing confinement modifier sqrt(A2/A1)", value: roundTo(r.bearingConfinementFactor, 3), unit: "1", cite: [CITE_BEARING] },
    { key: "phi_bn_kips", label: "Design bearing strength phi*Bn", value: roundTo(r.phiBnKips, 2), unit: "kip", cite: [CITE_BEARING, CITE_PHI_BEARING] },
    { key: "bearing_utilization", label: "Bearing plate utilization Vu / (phi*Bn)", value: roundTo(r.bearingUtilization, 3), unit: "ratio", cite: [CITE_BEARING, CITE_PHI_BEARING] },
    {
      key: "primary_steel_utilization",
      label: "Primary tension steel utilization Asc,req / Asc,prov",
      value: r.primarySteelUtilization !== null ? roundTo(r.primarySteelUtilization, 3) : null,
      unit: r.primarySteelUtilization !== null ? "ratio" : null,
      cite: [CITE_ASC],
    },
    {
      key: "stirrup_steel_utilization",
      label: "Closed stirrup steel utilization Ah,req / Ah,prov",
      value: r.stirrupSteelUtilization !== null ? roundTo(r.stirrupSteelUtilization, 3) : null,
      unit: r.stirrupSteelUtilization !== null ? "ratio" : null,
      cite: [CITE_AH],
    },
    { key: "development_length_in", label: "Rear column straight development length ld", value: roundTo(r.developmentLengthStraightIn, 1), unit: "in", cite: [CITE_LD] },
    { key: "av_over_d_ok", label: "Shear span ratio av/d <= 1.0 check", value: r.avOverDOk, unit: null, cite: [CITE_APPLICABILITY] },
    { key: "outer_depth_ok", label: "Outer bearing edge depth h_outer >= 0.5d check", value: r.outerDepthOk, unit: null, cite: [CITE_OUTER_DEPTH] },
    { key: "nuc_limit_ok", label: "Horizontal tension limit Nuc <= Vu check", value: r.nucLimitOk, unit: null, cite: [CITE_APPLICABILITY] },
    { key: "shear_cap_ok", label: "Maximum shear-friction cap Vu <= phi*Vn,max check", value: r.shearCapOk, unit: null, cite: [CITE_SHEAR_CAP, CITE_PHI] },
    { key: "bearing_ok", label: "Bearing plate concrete stress check", value: r.bearingOk, unit: null, cite: [CITE_BEARING, CITE_PHI_BEARING] },
    { key: "primary_steel_ok", label: "Primary tension reinforcement Asc check", value: r.primarySteelOk, unit: null, cite: [CITE_ASC] },
    { key: "stirrup_steel_ok", label: "Closed horizontal stirrups Ah check", value: r.stirrupSteelOk, unit: null, cite: [CITE_AH] },
    { key: "overall_pass", label: "Overall corbel compliance flag", value: r.overallPass, unit: null, cite: [CITE_APPLICABILITY, CITE_SHEAR_CAP, CITE_ASC, CITE_AH, CITE_BEARING] },
    { key: "status", label: "Governing corbel check status", value: r.status, unit: null, cite: [CITE_APPLICABILITY, CITE_SHEAR_CAP, CITE_ASC, CITE_AH, CITE_BEARING] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Geometry & applicability (§16.5.1.1, §16.5.2.2)",
      detail: `b = ${r.widthIn} in, h = ${r.depthAtFaceIn} in, d = ${roundTo(r.effectiveDepthIn, 2)} in, h_outer = ${r.depthAtOuterBearingIn} in (min 0.5d = ${roundTo(r.outerDepthMinIn, 2)} in -> ${r.outerDepthOk ? "PASS" : "FAIL"}), av = ${r.shearSpanIn} in (av/d = ${roundTo(r.avOverD, 3)} -> ${r.avOverDOk ? "PASS" : "FAIL"}).`,
      cite: [CITE_APPLICABILITY, CITE_OUTER_DEPTH],
    },
    {
      label: "Factored loads & face moment (§16.5.3.4, §16.5.3.5)",
      detail: `Vu = ${r.vuKips} kips, Nuc,input = ${r.nucInputKips} kips -> Nuc,design = ${roundTo(r.nucDesignKips, 2)} kips${r.nucMinGoverned ? " (raised to 0.2*Vu per §16.5.3.5)" : ""} (${r.nucLimitOk ? "Nuc <= Vu PASS" : "Nuc > Vu FAIL"}); Mu = ${r.vuKips}*${r.shearSpanIn} + ${roundTo(r.nucDesignKips, 2)}*(${r.depthAtFaceIn} - ${roundTo(r.effectiveDepthIn, 2)}) = ${roundTo(r.muFactoredInKips, 2)} in-kips.`,
      cite: [CITE_MOMENT, CITE_MIN_TENSION, CITE_APPLICABILITY],
    },
    {
      label: "Maximum shear-friction cap (§16.5.2.4, Table 22.9.4.4)",
      detail: `${r.concreteType} (${r.interfaceCondition}): lambda = ${r.lambda}, mu = ${roundTo(r.muFriction, 3)}; cap stress = ${roundTo(r.shearCapStressPsi, 1)} psi (${r.shearCapRule}); Vn,max = ${roundTo(r.vnMaxKips, 2)} kips, phi*Vn,max = ${roundTo(r.phiVnMaxKips, 2)} kips vs Vu = ${r.vuKips} kips (D/C = ${roundTo(r.shearCapUtilization, 3)} -> ${r.shearCapOk ? "PASS" : "FAIL"}).`,
      cite: [CITE_SHEAR_CAP, CITE_LAMBDA, CITE_MU, CITE_PHI],
    },
    {
      label: "Shear-friction, direct tension & flexural steel (§16.5.4, phi = 0.75)",
      detail: `Avf = ${roundTo(r.avfIn2, 3)} in^2 (fy,sf = ${r.fyShearFrictionPsi} psi), An = ${roundTo(r.anIn2, 3)} in^2, Af = ${r.afIn2 !== null ? `${roundTo(r.afIn2, 3)} in^2` : "section over-reinforced (compression block inadequate)"}.`,
      cite: [CITE_AVF, CITE_AN, CITE_AF, CITE_FY_CAP, CITE_PHI],
    },
    {
      label: "Primary tension steel Asc & closed stirrups Ah (§16.5.5)",
      detail: `Asc,req = max(Af+An = ${r.ascFlexPlusTensionIn2 !== null ? roundTo(r.ascFlexPlusTensionIn2, 3) : "n/a"}, (2/3)Avf+An = ${roundTo(r.ascShearFrictionPlusTensionIn2, 3)}, Asc,min = ${roundTo(r.ascMinIn2, 3)}) = ${roundTo(r.ascReqIn2, 3)} in^2 (${r.ascGoverning}); ${r.providedAscIn2 !== null ? `provided ${r.providedAscIn2} in^2` : `recommended ${r.recommendedPrimaryBars}`}. Ah,req = 0.5*(Asc,req - An) = ${roundTo(r.ahReqIn2, 3)} in^2 within upper ${roundTo(r.stirrupZoneDepthIn, 2)} in; ${r.providedAhIn2 !== null ? `provided ${r.providedAhIn2} in^2` : `recommended ${r.recommendedStirrups}`}.`,
      cite: [CITE_ASC, CITE_AH],
    },
    {
      label: "Bearing plate concrete stress (§22.8.3.2, phi = 0.65)",
      detail: `Plate ${r.bearingPlateWidthIn} x ${r.bearingPlateLengthIn} in (area = ${roundTo(r.bearingAreaIn2, 2)} in^2, confinement factor = ${roundTo(r.bearingConfinementFactor, 3)}): phi*Bn = ${roundTo(r.phiBnKips, 2)} kips vs Vu = ${r.vuKips} kips (D/C = ${roundTo(r.bearingUtilization, 3)} -> ${r.bearingOk ? "PASS" : "FAIL"}).`,
      cite: [CITE_BEARING, CITE_PHI_BEARING],
    },
    {
      label: "Anchorage & column development (§16.5.6, §25.4)",
      detail: `${r.frontAnchorageNote} ${r.rearDevelopmentNote}`,
      cite: [CITE_ANCHORAGE, CITE_LD],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (!r.avOverDOk) {
    issues.push({
      severity: "error",
      message: `Applicability FAIL (ACI 318-19 §16.5.1.1(a)): shear span ratio av/d = ${roundTo(r.avOverD, 3)} exceeds 1.0. Use Chapter 23 strut-and-tie modeling or increase effective depth d.`,
      cite: [CITE_APPLICABILITY],
    });
  }
  if (!r.outerDepthOk) {
    issues.push({
      severity: "error",
      message: `Outer edge depth FAIL (ACI 318-19 §16.5.2.2): depth at outside edge of bearing area (${r.depthAtOuterBearingIn} in) is less than 0.5*d (${roundTo(r.outerDepthMinIn, 2)} in).`,
      cite: [CITE_OUTER_DEPTH],
    });
  }
  if (!r.nucLimitOk) {
    issues.push({
      severity: "error",
      message: `Horizontal tension FAIL (ACI 318-19 §16.5.1.1(b)): design tensile force Nuc = ${roundTo(r.nucDesignKips, 2)} kips exceeds vertical shear Vu = ${r.vuKips} kips.`,
      cite: [CITE_APPLICABILITY],
    });
  }
  if (!r.shearCapOk) {
    issues.push({
      severity: "error",
      message: `Maximum shear-friction cap FAIL (ACI 318-19 §16.5.2.4–5 / Table 22.9.4.4): Vu = ${r.vuKips} kips exceeds phi*Vn,max = ${roundTo(r.phiVnMaxKips, 2)} kips (D/C = ${roundTo(r.shearCapUtilization, 3)}). Increase b, d, or f'c.`,
      cite: [CITE_SHEAR_CAP, CITE_PHI],
    });
  }
  if (!r.flexureSectionOk) {
    issues.push({
      severity: "error",
      message: `Flexural concrete capacity FAIL (ACI 318-19 §16.5.4.2): corbel cross-section (b = ${r.widthIn} in, d = ${roundTo(r.effectiveDepthIn, 2)} in) cannot equilibrate Mu = ${roundTo(r.muFactoredInKips, 2)} in-kips without compression failure. Enlarge the section.`,
      cite: [CITE_AF, CITE_PHI],
    });
  }
  if (!r.primarySteelOk && r.providedAscIn2 !== null) {
    issues.push({
      severity: "error",
      message: `Primary tension steel FAIL (ACI 318-19 §16.5.5.1): provided Asc = ${r.providedAscIn2} in^2 is less than required Asc,req = ${roundTo(r.ascReqIn2, 3)} in^2 (D/C = ${roundTo(r.primarySteelUtilization ?? 0, 3)}).`,
      cite: [CITE_ASC],
    });
  }
  if (!r.stirrupSteelOk && r.providedAhIn2 !== null) {
    issues.push({
      severity: "error",
      message: `Closed horizontal stirrups FAIL (ACI 318-19 §16.5.5.2): provided Ah = ${r.providedAhIn2} in^2 is less than required Ah,req = ${roundTo(r.ahReqIn2, 3)} in^2 (D/C = ${roundTo(r.stirrupSteelUtilization ?? 0, 3)}).`,
      cite: [CITE_AH],
    });
  }
  if (!r.bearingOk) {
    issues.push({
      severity: "error",
      message: `Bearing plate concrete stress FAIL (ACI 318-19 §22.8.3.2): Vu = ${r.vuKips} kips exceeds phi*Bn = ${roundTo(r.phiBnKips, 2)} kips (D/C = ${roundTo(r.bearingUtilization, 3)}). Enlarge bearing plate or increase f'c.`,
      cite: [CITE_BEARING, CITE_PHI_BEARING],
    });
  }
  if (r.nucMinGoverned) {
    issues.push({
      severity: "warning",
      message: `Mandatory minimum horizontal tension applied (ACI 318-19 §16.5.3.5): input Nuc = ${r.nucInputKips} kips was raised to 0.2*Vu = ${roundTo(r.nucDesignKips, 2)} kips.`,
      cite: [CITE_MIN_TENSION],
    });
  }
  if (r.fyShearFrictionCapped) {
    issues.push({
      severity: "warning",
      message: `Shear-friction yield strength capped (ACI 318-19 §22.9.1.4): input fy = ${r.fyPsi} psi exceeds 60,000 psi; Avf uses 60,000 psi.`,
      cite: [CITE_FY_CAP],
    });
  }
  if (r.ascAutoRecommended) {
    issues.push({
      severity: "info",
      message: `Primary tension steel Asc auto-recommended: provide at least ${roundTo(r.ascReqIn2, 3)} in^2 (suggested: ${r.recommendedPrimaryBars}).`,
      cite: [CITE_ASC],
    });
  }
  if (r.ahAutoRecommended) {
    issues.push({
      severity: "info",
      message: `Closed horizontal stirrups Ah auto-recommended: provide at least ${roundTo(r.ahReqIn2, 3)} in^2 within upper ${roundTo(r.stirrupZoneDepthIn, 2)} in (suggested: ${r.recommendedStirrups}).`,
      cite: [CITE_AH],
    });
  }
  issues.push({ severity: "info", message: r.frontAnchorageNote, cite: [CITE_ANCHORAGE] });
  issues.push({ severity: "info", message: r.rearDevelopmentNote, cite: [CITE_LD] });
  issues.push({ severity: "info", message: RC_CORBEL_BRACKET_SCOPE_NOTE, cite: [CITE_APPLICABILITY, CITE_SHEAR_CAP] });
  issues.push({ severity: "info", message: RC_CORBEL_BRACKET_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const RC_CORBEL_BRACKET_EXAMPLE: RcCorbelBracketInput = {
  mark: "COR-1",
  width_in: 16,
  depth_at_face_in: 22,
  effective_depth_in: 20,
  depth_at_outer_bearing_in: 12,
  shear_span_in: 6,
  bearing_plate_width_in: 14,
  bearing_plate_length_in: 6,
  fc_psi: 5000,
  fy_psi: 60000,
  concrete_type: "normalweight",
  interface_condition: "monolithic",
  vu_kips: 90,
  nuc_kips: 20,
  provided_asc_in2: 2.4,
  provided_ah_in2: 1.2,
  design_criteria_source: "Precast parking garage structural notes (example value)",
};

export const RC_CORBEL_BRACKET_CALC = defineCalc({
  id: RC_CORBEL_BRACKET_CALC_ID,
  version: RC_CORBEL_BRACKET_CALC_VERSION,
  domain: "struct",
  title: "ACI 318-19 concrete corbel & bracket design (§16.5)",
  summary:
    "Reinforced concrete corbel and bracket design per ACI 318-19 §16.5, §22.9 shear-friction, and §22.8 bearing strength: av/d <= 1.0 and outer edge depth >= 0.5d applicability, mandatory Nuc >= 0.2 Vu, maximum shear-friction capacity cap, shear-friction Avf, flexure Af, direct tension An, primary tension reinforcement Asc, closed horizontal stirrups Ah in upper (2/3)d, and bearing plate check.",
  codeFamily: null,
  needsModel: false,
  input: rcCorbelBracketInputSchema,
  example: RC_CORBEL_BRACKET_EXAMPLE,
  references: RC_CORBEL_BRACKET_REFERENCES,
  run: (input) => runRcCorbelBracket(input),
});
