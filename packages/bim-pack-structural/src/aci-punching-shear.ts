import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { PHI_SHEAR, aci, rootFcForShear, sizeEffect } from "./aci-concrete";
import { CalcRangeError, givenCite, roundTo, sourced, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { ACI_PUNCHING_SHEAR_CALC_ID, ACI_PUNCHING_SHEAR_CALC_VERSION } from "./aci-punching-shear-id";
import { ACI_PUNCHING_SHEAR_REFERENCES } from "./aci-punching-shear-references";

/**
 * `struct.aci_punching_shear`: ACI 318-19 Chapter 22 two-way (punching) shear
 * and eccentric unbalanced moment transfer check for slab-column connections
 * without shear reinforcement.
 *
 * Critical section at d/2 from the column faces (ACI 318-19 22.6.4):
 * - interior (4-sided): b1 = c1 + d, b2 = c2 + d, b0 = 2*(b1 + b2), alpha_s = 40
 * - edge (3-sided, free edge parallel to c2, optional overhang 0 <= e <= d/2):
 *   b1 = c1 + d/2 + e, b2 = c2 + d, b0 = 2*b1 + b2, alpha_s = 30
 * - corner (2-sided): b1 = c1 + d/2, b2 = c2 + d/2, b0 = b1 + b2, alpha_s = 20
 *
 * Three-equation concrete shear strength (ACI 318-19 Table 22.6.5.2):
 *   v_ca = 4 * lambda_s * lambda * sqrt(f'c)
 *   v_cb = (2 + 4 / beta) * lambda_s * lambda * sqrt(f'c)
 *   v_cc = (2 + alpha_s * d / b0) * lambda_s * lambda * sqrt(f'c)
 *   v_c  = min(v_ca, v_cb, v_cc),  phi = 0.75 (Table 21.2.1),  sqrt(f'c) <= 100 psi (22.6.3.1)
 *   lambda_s = min(1.0, sqrt(2 / (1 + d / 10))) (22.5.5.1.3; 1.0 permitted for isolated footings per 13.2.6.2)
 *
 * Eccentric unbalanced moment transfer (ACI 318-19 8.4.4.2 & R8.4.4.2.3):
 *   gamma_v = 1 - 1 / (1 + (2/3) * sqrt(b1 / b2))
 *   v_u_direct = (V_u * 1000) / (b0 * d)
 *   v_u_moment = gamma_v * M_u * 12000 * c_AB / J_c
 *   v_u_max = v_u_direct + v_u_moment (interior face AB)
 *   v_u_min = v_u_direct - gamma_v * M_u * 12000 * c_CD / J_c (opposite / free-edge face CD)
 */

export { ACI_PUNCHING_SHEAR_CALC_ID, ACI_PUNCHING_SHEAR_CALC_VERSION } from "./aci-punching-shear-id";

export const ACI_PUNCHING_COLUMN_LOCATIONS = ["interior", "edge", "corner"] as const;
export type AciPunchingColumnLocation = (typeof ACI_PUNCHING_COLUMN_LOCATIONS)[number];

export const ACI_PUNCHING_VC_EQUATIONS = ["a", "b", "c"] as const;
export type AciPunchingVcEquation = (typeof ACI_PUNCHING_VC_EQUATIONS)[number];

const CITE_CRIT_PERIMETER = aci("22.6.4.1", "critical section perimeter b0 located at d/2 from column faces");
const CITE_ALPHA_S = aci("22.6.5.3", "column location factor alpha_s (40 interior, 30 edge, 20 corner)");
const CITE_SQRT_FC_CAP = aci("22.6.3.1", "maximum value of sqrt(f'c) limited to 100 psi for two-way shear (also 22.5.3.1)");
const CITE_LAMBDA = aci("Table 19.2.4.2", "lightweight concrete modification factor lambda");
const CITE_LAMBDA_S = aci("22.5.5.1.3", "size-effect modification factor lambda_s = min(1.0, sqrt(2 / (1 + d / 10)))");
const CITE_FOOTING_LAMBDA_S = aci("13.2.6.2", "size-effect factor lambda_s permitted to be taken as 1.0 for two-way isolated footings");
const CITE_VC_TABLE = aci("Table 22.6.5.2", "two-way concrete shear strength v_c without shear reinforcement (equations a, b, and c)");
const CITE_PHI_SHEAR = aci("Table 21.2.1", "strength reduction factor phi = 0.75 for shear");
const CITE_GAMMA_V = aci("8.4.4.2.2", "fraction of unbalanced moment transferred by eccentricity of shear gamma_v");
const CITE_ECCENTRIC_SHEAR = aci("8.4.4.2.3", "factored shear stress v_u from combined direct shear V_u and eccentric moment transfer gamma_v M_u (with R8.4.4.2.3 J_c)");
const CITE_SHEAR_REINF_SCOPE = aci("22.6.6–22.6.8", "two-way shear reinforcement (stirrups or headed shear stud rails) when v_u exceeds phi v_c");

export const ACI_PUNCHING_SHEAR_INPUTS_NOTE =
  "Inputs taken as given: column geometry, effective depth d, factored shear V_u, optional unbalanced moment M_u, and concrete compressive strength f'c (with explicit source) are supplied by the caller; none are inferred from a model. Compare results against the calc's four hand-worked reference cases.";

export const ACI_PUNCHING_SHEAR_SCOPE_NOTE =
  "Scope: unreinforced two-way concrete slab-column punching shear per ACI 318-19 Table 22.6.5.2 (lambda_s applied to all two-way slabs without shear reinforcement; optional is_isolated_footing neglects lambda_s per 13.2.6.2) with uniaxial unbalanced moment M_u about the critical section centroidal axis perpendicular to c1. Outside scope: minimum slab flexural steel (§8.6.1.2), flexural transfer of the remaining moment (γf), shear studs or stirrups (22.6.6–22.6.8), biaxial unbalanced moments, slab openings near the column (22.6.4.3), prestress compression f_pc (22.6.5.5), drop panels / column capitals stepped perimeters, and seismic drift-ratio checks (18.14.5).";

export const aciPunchingShearInputSchema = z
  .object({
    /** Optional connection mark or label (e.g. "C-1", "B4-Edge"). */
    mark: z.string().trim().min(1).max(80).optional(),
    /** Column support condition setting the 4-, 3-, or 2-sided critical section perimeter and alpha_s. */
    column_location: z.enum(ACI_PUNCHING_COLUMN_LOCATIONS),
    /** Column dimension parallel to the unbalanced moment direction (perpendicular to free edge for edge columns), in. */
    c1_in: z.number().finite().positive().max(240),
    /** Column dimension perpendicular to c1 (parallel to free edge for edge columns), in. */
    c2_in: z.number().finite().positive().max(240),
    /** Average effective depth d of the two-way slab or footing, in. */
    d_in: z.number().finite().positive().max(120),
    /** Optional slab overhang from outer column face to free edge for edge columns (0 <= edge_offset_in <= d/2; default 0 flush), in. */
    edge_offset_in: z.number().finite().nonnegative().max(120).optional(),
    /** Specified concrete compressive strength f'c with explicit source provenance, psi. */
    fc_psi: sourced(z.number().finite().min(2500).max(25_000)),
    /** Lightweight concrete modification factor lambda per ACI 318-19 Table 19.2.4.2 (1.0 normalweight; 0.75–1.0). */
    lambda: z.number().finite().min(0.75).max(1.0).default(1.0),
    /** Factored direct shear force V_u transferred at the slab-column connection, kip. */
    vu_kip: z.number().finite().positive().max(100_000),
    /** Optional factored unbalanced moment M_u about the critical section centroidal axis perpendicular to c1, kip-ft (enter zero to confirm concentric edge or corner demand). */
    mu_kip_ft: z.number().finite().nonnegative().max(100_000).optional(),
    /** Set true only for two-way isolated footings where ACI 318-19 13.2.6.2 permits neglecting lambda_s (lambda_s = 1.0). Default false. */
    is_isolated_footing: z.boolean().default(false),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.edge_offset_in !== undefined && v.column_location !== "edge") {
      ctx.addIssue({
        code: "custom",
        path: ["edge_offset_in"],
        message: "edge_offset_in applies only when column_location is \"edge\" (free edge parallel to c2).",
      });
    }
    if (v.column_location === "edge" && v.edge_offset_in !== undefined && v.edge_offset_in > v.d_in / 2 + 1e-9) {
      ctx.addIssue({
        code: "custom",
        path: ["edge_offset_in"],
        message: `edge_offset_in (${v.edge_offset_in} in) exceeds d/2 (${roundTo(v.d_in / 2, 4)} in); evaluate a 4-sided interior critical section or compare 3-sided and 4-sided perimeters per ACI 318-19 22.6.4.1.`,
      });
    }
  });

export type AciPunchingShearInput = z.input<typeof aciPunchingShearInputSchema>;
export type AciPunchingShearParsed = z.output<typeof aciPunchingShearInputSchema>;

export interface AciPunchingShearResult {
  readonly mark: string;
  readonly columnLocation: AciPunchingColumnLocation;
  readonly c1In: number;
  readonly c2In: number;
  readonly dIn: number;
  readonly edgeOffsetIn: number;
  readonly fcPsi: number;
  readonly fcSource: string;
  readonly sqrtFcRawPsi: number;
  readonly sqrtFcEffectivePsi: number;
  readonly sqrtFcCapped: boolean;
  readonly lambda: number;
  readonly lambdaS: number;
  readonly sizeEffectApplied: boolean;
  readonly b1In: number;
  readonly b2In: number;
  readonly b0In: number;
  readonly criticalAreaIn2: number;
  readonly alphaS: 40 | 30 | 20;
  readonly beta: number;
  readonly vcEqAPsi: number;
  readonly vcEqBPsi: number;
  readonly vcEqCPsi: number;
  readonly vcPsi: number;
  readonly governingVcEquation: AciPunchingVcEquation;
  readonly phi: number;
  readonly phiVcPsi: number;
  readonly phiVcKip: number;
  readonly vuKip: number;
  readonly muKipFt: number;
  readonly momentApplied: boolean;
  readonly gammaV: number;
  readonly jcIn4: number;
  readonly cAbIn: number;
  readonly cCdIn: number;
  readonly vuDirectPsi: number;
  readonly vuMomentAbPsi: number;
  readonly vuMomentCdPsi: number;
  readonly vuMaxPsi: number;
  readonly vuMinPsi: number;
  readonly vuGoverningPsi: number;
  readonly freeEdgeReversalGoverns: boolean;
  readonly utilization: number;
  readonly missingMoment: boolean;
  /** Null for isolated footings. Slab steel itself requires separate verification. */
  readonly minimumSlabSteelTriggered: boolean | null;
  readonly status: "PASS" | "FAIL" | "NOT CHECKED";
}

/** Pure ACI 318-19 Chapter 22 two-way punching shear arithmetic (inches, pounds, psi, kip, kip-ft). */
export function aciPunchingShear(i: AciPunchingShearParsed): AciPunchingShearResult {
  const c1 = i.c1_in;
  const c2 = i.c2_in;
  const d = i.d_in;
  const edgeOffset = i.column_location === "edge" ? (i.edge_offset_in ?? 0) : 0;

  let b1: number;
  let b2: number;
  let b0: number;
  let alphaS: 40 | 30 | 20;
  let cAb: number;
  let cCd: number;
  let jc: number;

  if (i.column_location === "interior") {
    b1 = c1 + d;
    b2 = c2 + d;
    b0 = 2 * (b1 + b2);
    alphaS = 40;
    cAb = b1 / 2;
    cCd = b1 / 2;
    jc = (d * b1 ** 3) / 6 + (b1 * d ** 3) / 6 + (d * b2 * b1 ** 2) / 2;
  } else if (i.column_location === "edge") {
    b1 = c1 + d / 2 + edgeOffset;
    b2 = c2 + d;
    b0 = 2 * b1 + b2;
    alphaS = 30;
    cAb = (b1 * b1) / b0;
    cCd = b1 - cAb;
    jc = 2 * ((d * b1 ** 3) / 12 + (b1 * d ** 3) / 12 + b1 * d * (b1 / 2 - cAb) ** 2) + b2 * d * cAb ** 2;
  } else {
    b1 = c1 + d / 2;
    b2 = c2 + d / 2;
    b0 = b1 + b2;
    alphaS = 20;
    cAb = (b1 * b1) / (2 * b0);
    cCd = b1 - cAb;
    jc = (d * b1 ** 3) / 12 + (b1 * d ** 3) / 12 + b1 * d * (b1 / 2 - cAb) ** 2 + b2 * d * cAb ** 2;
  }

  const criticalAreaIn2 = b0 * d;
  const beta = Math.max(c1, c2) / Math.min(c1, c2);
  const fc = i.fc_psi.value;
  const sqrtFcRaw = Math.sqrt(fc);
  const sqrtFcEffective = rootFcForShear(fc);
  const sqrtFcCapped = sqrtFcRaw > 100 + 1e-12;
  const lambda = i.lambda;
  const sizeEffectApplied = !i.is_isolated_footing;
  const lambdaS = sizeEffectApplied ? sizeEffect(d) : 1.0;

  const baseStrength = lambdaS * lambda * sqrtFcEffective;
  const vcEqA = 4 * baseStrength;
  const vcEqB = (2 + 4 / beta) * baseStrength;
  const vcEqC = (2 + (alphaS * d) / b0) * baseStrength;

  let governingVcEquation: AciPunchingVcEquation = "a";
  let vcPsi = vcEqA;
  if (vcEqB < vcPsi) {
    governingVcEquation = "b";
    vcPsi = vcEqB;
  }
  if (vcEqC < vcPsi) {
    governingVcEquation = "c";
    vcPsi = vcEqC;
  }

  const phi = PHI_SHEAR;
  const phiVcPsi = phi * vcPsi;
  const phiVcKip = (phiVcPsi * criticalAreaIn2) / 1000;

  const gammaV = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b1 / b2));
  const vuDirectPsi = (i.vu_kip * 1000) / criticalAreaIn2;
  const missingMoment = i.column_location !== "interior" && i.mu_kip_ft === undefined;
  const muKipFt = i.mu_kip_ft ?? 0;
  const minimumSlabSteelTriggered = i.is_isolated_footing ? null : vuDirectPsi > 2 * phi * baseStrength;
  const momentApplied = muKipFt > 0;
  const vuMomentAbPsi = momentApplied ? (gammaV * muKipFt * 12_000 * cAb) / jc : 0;
  const vuMomentCdPsi = momentApplied ? (gammaV * muKipFt * 12_000 * cCd) / jc : 0;
  const vuMaxPsi = vuDirectPsi + vuMomentAbPsi;
  const vuMinPsi = vuDirectPsi - vuMomentCdPsi;
  const vuGoverningPsi = Math.max(Math.abs(vuMaxPsi), Math.abs(vuMinPsi));
  const freeEdgeReversalGoverns = Math.abs(vuMinPsi) > vuMaxPsi + 1e-9;
  const utilization = vuGoverningPsi / phiVcPsi;
  const status = utilization > 1 + 1e-9 ? "FAIL" : missingMoment ? "NOT CHECKED" : "PASS";

  const requiredPositive = [b1, b2, b0, criticalAreaIn2, beta, sqrtFcEffective, lambdaS, vcEqA, vcEqB, vcEqC, vcPsi, phiVcPsi, phiVcKip, gammaV, jc, cAb, cCd, vuDirectPsi, vuGoverningPsi, utilization];
  if (!requiredPositive.every((n) => Number.isFinite(n) && n > 0) || !Number.isFinite(vuMaxPsi) || !Number.isFinite(vuMinPsi)) {
    throw new CalcRangeError();
  }

  return {
    mark: i.mark ?? `${i.column_location.charAt(0).toUpperCase()}${i.column_location.slice(1)} column`,
    columnLocation: i.column_location,
    c1In: c1,
    c2In: c2,
    dIn: d,
    edgeOffsetIn: edgeOffset,
    fcPsi: fc,
    fcSource: i.fc_psi.source,
    sqrtFcRawPsi: sqrtFcRaw,
    sqrtFcEffectivePsi: sqrtFcEffective,
    sqrtFcCapped,
    lambda,
    lambdaS,
    sizeEffectApplied,
    b1In: b1,
    b2In: b2,
    b0In: b0,
    criticalAreaIn2,
    alphaS,
    beta,
    vcEqAPsi: vcEqA,
    vcEqBPsi: vcEqB,
    vcEqCPsi: vcEqC,
    vcPsi,
    governingVcEquation,
    phi,
    phiVcPsi,
    phiVcKip,
    vuKip: i.vu_kip,
    muKipFt,
    momentApplied,
    missingMoment,
    minimumSlabSteelTriggered,
    gammaV,
    jcIn4: jc,
    cAbIn: cAb,
    cCdIn: cCd,
    vuDirectPsi,
    vuMomentAbPsi,
    vuMomentCdPsi,
    vuMaxPsi,
    vuMinPsi,
    vuGoverningPsi,
    freeEdgeReversalGoverns,
    utilization,
    status,
  };
}

type Output = CalcOutput<AciPunchingShearResult>;

export function runAciPunchingShear(i: AciPunchingShearParsed): Output {
  const r = aciPunchingShear(i);
  const fcCite = givenCite("f'c", i.fc_psi, "design_criteria");
  const sizeEffectCite = r.sizeEffectApplied ? [CITE_LAMBDA_S] : [CITE_FOOTING_LAMBDA_S];
  const vcCites = [CITE_VC_TABLE, ...sizeEffectCite, CITE_LAMBDA, CITE_SQRT_FC_CAP, fcCite];

  const values: CalcValueRow[] = [
    { key: "b1", label: "Critical section dimension b1 (parallel to Mu)", value: roundTo(r.b1In, 3), unit: "in", cite: [CITE_CRIT_PERIMETER] },
    { key: "b2", label: "Critical section dimension b2 (perpendicular to Mu)", value: roundTo(r.b2In, 3), unit: "in", cite: [CITE_CRIT_PERIMETER] },
    { key: "b0", label: "Critical section perimeter b0", value: roundTo(r.b0In, 3), unit: "in", cite: [CITE_CRIT_PERIMETER] },
    { key: "critical_area", label: "Critical section area Ac = b0 × d", value: roundTo(r.criticalAreaIn2, 2), unit: "in2", cite: [CITE_CRIT_PERIMETER] },
    { key: "alpha_s", label: "Column location factor alpha_s", value: r.alphaS, unit: "1", cite: [CITE_ALPHA_S] },
    { key: "beta", label: "Column aspect ratio beta = max(c1, c2) / min(c1, c2)", value: roundTo(r.beta, 4), unit: "ratio", cite: [CITE_VC_TABLE] },
    { key: "sqrt_fc", label: "Effective sqrt(f'c) (capped at 100 psi)", value: roundTo(r.sqrtFcEffectivePsi, 3), unit: "psi", cite: [CITE_SQRT_FC_CAP, fcCite] },
    { key: "lambda", label: "Lightweight concrete factor lambda", value: roundTo(r.lambda, 3), unit: "1", cite: [CITE_LAMBDA] },
    { key: "lambda_s", label: "Size-effect modification factor lambda_s", value: roundTo(r.lambdaS, 5), unit: "1", cite: sizeEffectCite },
    { key: "v_ca", label: "Concrete shear strength Eq. (a): 4 λs λ √f'c", value: roundTo(r.vcEqAPsi, 2), unit: "psi", cite: vcCites },
    { key: "v_cb", label: "Concrete shear strength Eq. (b): (2 + 4/β) λs λ √f'c", value: roundTo(r.vcEqBPsi, 2), unit: "psi", cite: vcCites },
    { key: "v_cc", label: "Concrete shear strength Eq. (c): (2 + αs d / b0) λs λ √f'c", value: roundTo(r.vcEqCPsi, 2), unit: "psi", cite: [...vcCites, CITE_ALPHA_S, CITE_CRIT_PERIMETER] },
    { key: "v_c", label: "Governing nominal concrete two-way shear stress vc", value: roundTo(r.vcPsi, 2), unit: "psi", cite: [...vcCites, CITE_ALPHA_S] },
    { key: "governing_vc_equation", label: "Governing Table 22.6.5.2 equation", value: r.governingVcEquation, unit: null, cite: [CITE_VC_TABLE] },
    { key: "phi_v_c", label: "Design two-way shear stress capacity φvc", value: roundTo(r.phiVcPsi, 2), unit: "psi", cite: [CITE_PHI_SHEAR, CITE_VC_TABLE, fcCite] },
    { key: "phi_V_c", label: "Design concentric two-way shear force capacity φVc", value: roundTo(r.phiVcKip, 2), unit: "kip", cite: [CITE_PHI_SHEAR, CITE_VC_TABLE, CITE_CRIT_PERIMETER, fcCite] },
    { key: "gamma_v", label: "Eccentric shear moment-transfer fraction γv", value: roundTo(r.gammaV, 4), unit: "1", cite: [CITE_GAMMA_V] },
    { key: "j_c", label: "Critical section polar moment property Jc", value: roundTo(r.jcIn4, 2), unit: "in4", cite: [CITE_ECCENTRIC_SHEAR, CITE_CRIT_PERIMETER] },
    { key: "c_ab", label: "Centroid distance to interior face c_AB", value: roundTo(r.cAbIn, 3), unit: "in", cite: [CITE_ECCENTRIC_SHEAR, CITE_CRIT_PERIMETER] },
    { key: "c_cd", label: "Centroid distance to opposite / free-edge face c_CD", value: roundTo(r.cCdIn, 3), unit: "in", cite: [CITE_ECCENTRIC_SHEAR, CITE_CRIT_PERIMETER] },
    { key: "v_u_direct", label: "Factored direct shear stress vu_direct = Vu / (b0 d)", value: roundTo(r.vuDirectPsi, 2), unit: "psi", cite: [CITE_ECCENTRIC_SHEAR, CITE_CRIT_PERIMETER] },
    { key: "v_u_moment", label: "Factored eccentric moment shear stress vu_moment at face AB", value: roundTo(r.vuMomentAbPsi, 2), unit: "psi", cite: [CITE_ECCENTRIC_SHEAR, CITE_GAMMA_V] },
    { key: "v_u_max", label: "Factored shear stress at interior face vu_max = vu_direct + vu_moment", value: roundTo(r.vuMaxPsi, 2), unit: "psi", cite: [CITE_ECCENTRIC_SHEAR, CITE_GAMMA_V] },
    { key: "v_u_min", label: "Factored shear stress at opposite / free-edge face vu_min", value: roundTo(r.vuMinPsi, 2), unit: "psi", cite: [CITE_ECCENTRIC_SHEAR, CITE_GAMMA_V] },
    { key: "v_u_governing", label: "Governing absolute factored shear stress max(|vu_max|, |vu_min|)", value: roundTo(r.vuGoverningPsi, 2), unit: "psi", cite: [CITE_ECCENTRIC_SHEAR, CITE_GAMMA_V] },
    { key: "utilization", label: "Punching shear utilization vu_governing / φvc", value: roundTo(r.utilization, 4), unit: "ratio", cite: [CITE_ECCENTRIC_SHEAR, CITE_PHI_SHEAR, CITE_VC_TABLE, fcCite] },
    { key: "status", label: "Two-way punching shear status", value: r.status, unit: null, cite: [CITE_PHI_SHEAR, CITE_VC_TABLE] },
  ];

  const geomDesc =
    r.columnLocation === "interior"
      ? `Interior (4-sided, αs = 40): b1 = c1 + d = ${roundTo(r.b1In, 3)} in, b2 = c2 + d = ${roundTo(r.b2In, 3)} in, b0 = 2(b1 + b2) = ${roundTo(r.b0In, 3)} in, Ac = b0·d = ${roundTo(r.criticalAreaIn2, 2)} in²`
      : r.columnLocation === "edge"
        ? `Edge (3-sided, αs = 30, overhang e = ${roundTo(r.edgeOffsetIn, 3)} in): b1 = c1 + d/2 + e = ${roundTo(r.b1In, 3)} in, b2 = c2 + d = ${roundTo(r.b2In, 3)} in, b0 = 2b1 + b2 = ${roundTo(r.b0In, 3)} in, Ac = ${roundTo(r.criticalAreaIn2, 2)} in²`
        : `Corner (2-sided, αs = 20): b1 = c1 + d/2 = ${roundTo(r.b1In, 3)} in, b2 = c2 + d/2 = ${roundTo(r.b2In, 3)} in, b0 = b1 + b2 = ${roundTo(r.b0In, 3)} in, Ac = ${roundTo(r.criticalAreaIn2, 2)} in²`;

  const steps: CalcStepRow[] = [
    { label: "Critical section geometry", detail: `${geomDesc}; β = ${roundTo(r.beta, 4)}`, cite: [CITE_CRIT_PERIMETER, CITE_ALPHA_S] },
    {
      label: "Concrete material & size effect",
      detail: `f'c = ${r.fcPsi} psi (source: ${r.fcSource}); √f'c = ${roundTo(r.sqrtFcEffectivePsi, 3)} psi${r.sqrtFcCapped ? ` (capped from ${roundTo(r.sqrtFcRawPsi, 3)} psi per 22.6.3.1)` : ""}; λ = ${roundTo(r.lambda, 3)}; λs = ${roundTo(r.lambdaS, 5)}${r.sizeEffectApplied ? ` = min(1, √(2 / (1 + ${r.dIn}/10)))` : " (neglected for isolated footing per 13.2.6.2)"}`,
      cite: [fcCite, CITE_SQRT_FC_CAP, CITE_LAMBDA, ...sizeEffectCite],
    },
    {
      label: "Table 22.6.5.2 concrete shear strength",
      detail: `Eq. (a) = ${roundTo(r.vcEqAPsi, 2)} psi; Eq. (b) = ${roundTo(r.vcEqBPsi, 2)} psi; Eq. (c) = ${roundTo(r.vcEqCPsi, 2)} psi → Eq. (${r.governingVcEquation}) governs: vc = ${roundTo(r.vcPsi, 2)} psi; φvc = 0.75 × ${roundTo(r.vcPsi, 2)} = ${roundTo(r.phiVcPsi, 2)} psi (φVc = ${roundTo(r.phiVcKip, 2)} kip)`,
      cite: [...vcCites, CITE_PHI_SHEAR],
    },
    {
      label: "Eccentric moment-transfer properties",
      detail: `γv = 1 − 1 / (1 + (2/3)√(b1/b2)) = ${roundTo(r.gammaV, 4)}; c_AB = ${roundTo(r.cAbIn, 3)} in, c_CD = ${roundTo(r.cCdIn, 3)} in; Jc = ${roundTo(r.jcIn4, 2)} in⁴`,
      cite: [CITE_GAMMA_V, CITE_ECCENTRIC_SHEAR],
    },
    {
      label: "Factored shear stress & utilization",
      detail: r.momentApplied
        ? `vu_direct = ${r.vuKip}×1000 / ${roundTo(r.criticalAreaIn2, 2)} = ${roundTo(r.vuDirectPsi, 2)} psi; vu_moment = ${roundTo(r.vuMomentAbPsi, 2)} psi (Mu = ${r.muKipFt} kip·ft); vu_max = ${roundTo(r.vuMaxPsi, 2)} psi, vu_min = ${roundTo(r.vuMinPsi, 2)} psi → utilization = ${roundTo(r.vuGoverningPsi, 2)} / ${roundTo(r.phiVcPsi, 2)} = ${roundTo(r.utilization, 4)} (${r.status})`
        : r.missingMoment ? "Moment omitted. Only direct shear was evaluated." : `Concentric shear (Mu = 0): vu_direct = vu_max = ${r.vuKip}×1000 / ${roundTo(r.criticalAreaIn2, 2)} = ${roundTo(r.vuDirectPsi, 2)} psi → utilization = ${roundTo(r.vuGoverningPsi, 2)} / ${roundTo(r.phiVcPsi, 2)} = ${roundTo(r.utilization, 4)} (${r.status})`,
      cite: [CITE_ECCENTRIC_SHEAR, CITE_PHI_SHEAR],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (r.sqrtFcCapped) {
    issues.push({
      severity: "warning",
      message: `f'c = ${r.fcPsi} psi exceeds 10,000 psi: √f'c is capped at 100 psi (from ${roundTo(r.sqrtFcRawPsi, 2)} psi) per ACI 318-19 22.6.3.1 and 22.5.3.1.`,
      cite: [CITE_SQRT_FC_CAP, fcCite],
    });
  }
  if (r.freeEdgeReversalGoverns) {
    issues.push({
      severity: "warning",
      message: `Reversed shear stress at face CD (|vu_min| = ${roundTo(Math.abs(r.vuMinPsi), 2)} psi) exceeds interior face stress vu_max (${roundTo(r.vuMaxPsi, 2)} psi) and governs utilization.`,
      cite: [CITE_ECCENTRIC_SHEAR],
    });
  }
  if (r.status === "FAIL") {
    issues.push({
      severity: "error",
      message: `${r.mark}: Two-way punching shear FAIL — governing vu = ${roundTo(r.vuGoverningPsi, 2)} psi exceeds φvc = ${roundTo(r.phiVcPsi, 2)} psi (utilization ${roundTo(r.utilization, 3)}). Increase slab thickness h / effective depth d, add a drop panel or column capital, or design two-way shear reinforcement (headed shear studs or stirrups per ACI 318-19 22.6.6–22.6.8, outside this unreinforced-concrete check's scope).`,
      cite: [CITE_PHI_SHEAR, CITE_VC_TABLE, CITE_SHEAR_REINF_SCOPE],
    });
  }
  if (r.minimumSlabSteelTriggered) {
    issues.push({
      severity: "warning",
      message: "Direct shear exceeds 2φλsλ√f'c. Verify minimum slab flexural reinforcement separately before relying on the punching check.",
      cite: [aci("8.6.1.2", "minimum slab flexural reinforcement")],
    });
  }
  if (r.missingMoment) {
    issues.push({
      severity: "warning",
      message: "Moment transfer NOT CHECKED. Enter Mu about the critical section centroid, including any shift from the column centroid. Enter zero only when confirmed.",
      cite: [CITE_ECCENTRIC_SHEAR],
    });
  } else if (!r.momentApplied) {
    issues.push({
      severity: "info",
      message: "Unbalanced moment Mu = 0 kip-ft (concentric shear check only; vu_moment = 0 psi and vu_max = vu_direct).",
      cite: [CITE_ECCENTRIC_SHEAR],
    });
  }
  if (!r.sizeEffectApplied) {
    issues.push({
      severity: "info",
      message: "Size-effect modification factor lambda_s set to 1.0 under is_isolated_footing = true (ACI 318-19 13.2.6.2 applies to isolated footings only, not elevated two-way slabs).",
      cite: [CITE_FOOTING_LAMBDA_S],
    });
  }
  if (r.columnLocation !== "interior" && r.momentApplied) {
    issues.push({
      severity: "info",
      message: `For ${r.columnLocation} columns, Mu is taken about the critical section centroidal axis perpendicular to c1 in the gravity direction (adding to direct shear at interior face AB). Check reversed lateral moment or biaxial moment combinations separately if applicable.`,
      cite: [CITE_ECCENTRIC_SHEAR],
    });
  }
  issues.push({ severity: "info", message: ACI_PUNCHING_SHEAR_SCOPE_NOTE, cite: [CITE_VC_TABLE, CITE_ECCENTRIC_SHEAR] });
  issues.push({ severity: "info", message: ACI_PUNCHING_SHEAR_INPUTS_NOTE, cite: [fcCite] });

  return { values, steps, issues, detail: r };
}

export const ACI_PUNCHING_SHEAR_EXAMPLE: AciPunchingShearInput = {
  mark: "C-1 (Interior)",
  column_location: "interior",
  c1_in: 20,
  c2_in: 20,
  d_in: 8,
  fc_psi: { value: 4000, source: "Project structural general notes, normalweight concrete (example value)" },
  lambda: 1.0,
  vu_kip: 140,
};

export const ACI_PUNCHING_SHEAR_CALC = defineCalc({
  id: ACI_PUNCHING_SHEAR_CALC_ID,
  version: ACI_PUNCHING_SHEAR_CALC_VERSION,
  domain: "struct",
  title: "ACI 318-19 two-way punching shear & unbalanced moment transfer",
  summary:
    "Two-way (punching) shear check at d/2 critical section for interior, edge, and corner slab-column connections without shear reinforcement per ACI 318-19 Table 22.6.5.2 (three-equation vc with size-effect factor lambda_s and sqrt(f'c) <= 100 psi cap) and 8.4.4.2 eccentric unbalanced moment transfer (gamma_v, Jc, c_AB, vu_max, vu_min, utilization, PASS/FAIL).",
  codeFamily: null,
  needsModel: false,
  input: aciPunchingShearInputSchema,
  example: ACI_PUNCHING_SHEAR_EXAMPLE,
  references: ACI_PUNCHING_SHEAR_REFERENCES,
  run: (input) => runAciPunchingShear(input),
});
