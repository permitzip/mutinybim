// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { to } from "@permitzip/bim-units";
import { z } from "zod";
import { CalcRangeError, givenCite, roundTo, sourced, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { WIDE_FLANGE_SECTIONS, sectionById } from "./sections";
import { STEEL_BASE_PLATE_CALC_ID, STEEL_BASE_PLATE_CALC_VERSION } from "./steel-base-plate-id";
import { STEEL_BASE_PLATE_REFERENCES } from "./steel-base-plate-references";

/**
 * `struct.steel_base_plate`: steel column base plate concrete bearing and
 * flexural yielding check per AISC 360-22 §J8 and AISC Design Guide 1 (3rd Ed.),
 * supporting both LRFD and ASD across concentric compression, small-moment
 * eccentricity (e <= e_crit), and large-moment eccentricity with tension anchor
 * rods (e > e_crit).
 *
 * Concrete bearing (AISC 360-22 §J8, Eq. J8-2):
 *   A1 = B · N
 *   Pp = 0.85 · f'c · A1 · min(sqrt(A2 / A1), 2.0)
 *   Pc = phi_c · Pp (LRFD, phi_c = 0.65) or Pp / Omega_c (ASD, Omega_c = 2.31)
 *   fp_max = Pc / A1,   q_max = fp_max · B
 *
 * Concentric compression (M = 0, AISC DG1, concentric):
 *   m = (N - 0.95·d) / 2,   n = (B - 0.80·bf) / 2,   n' = sqrt(d·bf) / 4
 *   X = [4·d·bf / (d + bf)^2] · (Pr / Pc)  (clamped to [0, 1] when overstressed)
 *   lambda = min(2·sqrt(X) / (1 + sqrt(1 - X)), 1.0)
 *   l = max(m, n, lambda · n')
 *   t_req = l · sqrt(2·Pr / (phi_b·Fy·B·N))   [LRFD, phi_b = 0.90]
 *         = l · sqrt(2·Omega_b·Pr / (Fy·B·N)) [ASD, Omega_b = 1.67]
 *
 * Eccentric compression + strong-axis moment (M > 0, AISC DG1 §3.3):
 *   e = 12·Mr / Pr,   e_crit = N/2 - Pr / (2·q_max)
 *   Small moment (e <= e_crit): Y = N - 2e, q = Pr / Y <= q_max, Tr = 0.
 *   Large moment (e > e_crit): f = N/2 - d_edge, x = f - 0.95·d/2 = m - d_edge,
 *     Y = (f + N/2) - sqrt((f + N/2)^2 - 2·Pr·(e + f) / q_max),
 *     Tr = q_max · Y - Pr,
 *     bearing-side and tension-side plate bending thicknesses checked.
 */

export { STEEL_BASE_PLATE_CALC_ID, STEEL_BASE_PLATE_CALC_VERSION } from "./steel-base-plate-id";

export const AISC_DG1_FACTORS = Object.freeze({
  lrfd: Object.freeze({ phiC: 0.65, phiB: 0.9 }),
  asd: Object.freeze({ omegaC: 2.31, omegaB: 1.67 }),
});

const aisc360 = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ANSI/AISC 360",
  edition: "2022",
  clause,
  detail,
  text: `ANSI/AISC 360-22 ${clause}: ${detail}`,
});

const dg1 = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "AISC Design Guide 1",
  edition: "3rd Ed.",
  clause,
  detail,
  text: `AISC Design Guide 1 (3rd Ed.) ${clause}: ${detail}`,
});

export const STEEL_BASE_PLATE_J8_CITE = aisc360("§J8 (Eq. J8-1, J8-2)", "Concrete bearing strength Pp = 0.85·f'c·A1·min(sqrt(A2/A1), 2.0) with phi_c = 0.65 (LRFD) or Omega_c = 2.31 (ASD)");
export const STEEL_BASE_PLATE_CONCENTRIC_CITE = dg1("Axial compression", "Concentric axial base plate cantilevers m, n, lambda·n' and required thickness t_req");
export const STEEL_BASE_PLATE_SMALL_MOMENT_CITE = dg1("Small moment", "Small-moment eccentric base plate (e <= e_crit): bearing length Y = N - 2e, zero anchor tension, plate bending at m and n");
export const STEEL_BASE_PLATE_LARGE_MOMENT_CITE = dg1("Large moment", "Large-moment eccentric base plate (e > e_crit): bearing length Y from equilibrium, anchor tension Tr = q_max·Y - Pr, bearing-side and tension-side plate bending");

export const STEEL_BASE_PLATE_INPUTS_NOTE =
  "Inputs taken as given: column geometry (from the Structural W-shape catalogue or explicit d and bf), plate dimensions, sourced steel Fy and concrete f'c, support area A2 (verify that this area is geometrically similar to and concentric with the plate), and factored (LRFD) or service (ASD) demands are supplied by the engineer; no load combinations are generated here.";

export const STEEL_BASE_PLATE_SCOPE_NOTE =
  "Covers AISC 360-22 §J8 concrete bearing and AISC Design Guide 1 (3rd Ed.) base plate flexural yielding under concentric axial compression or strong-axis axial + moment (LRFD or ASD). Outside this check: anchor rod steel tension and ACI 318 Chapter 17 concrete breakout, pullout, and side-face blowout (verify separately with struct.pad_footing_assembly / aci-anchors), column-to-base-plate welds, base shear transfer, uplift-only axial loads, and biaxial bending.";

const CATALOG_SECTION_LIST = WIDE_FLANGE_SECTIONS.map((s) => s.id).join(", ");

interface ResolvedColumn {
  readonly section: string | null;
  readonly source: "catalog" | "explicit";
  readonly dIn: number;
  readonly bfIn: number;
}

function resolveColumnGeometry(i: {
  readonly section?: string;
  readonly column_d_in?: number;
  readonly column_bf_in?: number;
}): { readonly ok: true; readonly column: ResolvedColumn } | { readonly ok: false; readonly path: string; readonly message: string } {
  const hasD = i.column_d_in !== undefined;
  const hasBf = i.column_bf_in !== undefined;
  if (hasD !== hasBf) {
    return {
      ok: false,
      path: hasD ? "column_bf_in" : "column_d_in",
      message: "Supply both column_d_in and column_bf_in, or omit both and provide a catalog wide-flange section",
    };
  }
  if (i.column_d_in !== undefined && i.column_bf_in !== undefined) {
    const label = i.section?.trim() || null;
    if (label) {
      const catalog = sectionById(label);
      if (catalog) {
        const cd = to(catalog.depth, "in");
        const cbf = to(catalog.flangeWidth, "in");
        if (Math.abs(cd - i.column_d_in) > 0.01 || Math.abs(cbf - i.column_bf_in) > 0.01) {
          return {
            ok: false,
            path: "column_d_in",
            message: `Explicit column_d_in (${i.column_d_in} in) / column_bf_in (${i.column_bf_in} in) disagree with catalog section ${catalog.id} (d = ${cd} in, bf = ${cbf} in)`,
          };
        }
      }
    }
    return {
      ok: true,
      column: { section: label, source: "explicit", dIn: i.column_d_in, bfIn: i.column_bf_in },
    };
  }
  if (!i.section) {
    return {
      ok: false,
      path: "section",
      message: `Give either a catalog wide-flange section (${CATALOG_SECTION_LIST}) or explicit column_d_in and column_bf_in`,
    };
  }
  const catalog = sectionById(i.section);
  if (!catalog) {
    return {
      ok: false,
      path: "section",
      message: `Unknown wide-flange section "${i.section}". Available catalog sections: ${CATALOG_SECTION_LIST}. For any other shape, supply explicit column_d_in and column_bf_in`,
    };
  }
  return {
    ok: true,
    column: {
      section: catalog.id,
      source: "catalog",
      dIn: to(catalog.depth, "in"),
      bfIn: to(catalog.flangeWidth, "in"),
    },
  };
}

export const steelBasePlateInputSchema = z
  .object({
    /** Design basis: "lrfd" (phi_c = 0.65, phi_b = 0.90) or "asd" (Omega_c = 2.31, Omega_b = 1.67). Defaults to "lrfd". */
    basis: z.enum(["lrfd", "asd"]).default("lrfd"),
    /** Optional wide-flange column designation (lookup in Structural catalog, or label when paired with explicit column_d_in & column_bf_in). */
    section: z.string().trim().min(1).max(40).optional(),
    /** Explicit column depth d (parallel to plate length N), in. Required together with column_bf_in when section is omitted or outside the built-in catalog. */
    column_d_in: z.number().finite().positive().max(200).optional(),
    /** Explicit column flange width bf (parallel to plate width B), in. */
    column_bf_in: z.number().finite().positive().max(200).optional(),
    /** Base plate length N (parallel to column depth d), in. */
    plate_n_in: z.number().finite().positive().max(600),
    /** Base plate width B (parallel to column flange width bf), in. */
    plate_b_in: z.number().finite().positive().max(600),
    /** Supplied base plate thickness tp, in. */
    plate_thickness_in: z.number().finite().positive().max(24),
    /** Base plate steel yield strength Fy with provenance source, ksi (e.g. 36 ksi ASTM A36 or 50 ksi ASTM A572 Gr. 50). */
    plate_fy_ksi: sourced(z.number().finite().positive().max(200)),
    /** Supporting concrete compressive strength f'c with provenance source, ksi (e.g. 4.0 ksi). */
    concrete_fc_ksi: sourced(z.number().finite().positive().max(30)),
    /** Optional geometrically similar concentric concrete support area A2, in^2 (>= A1 = B*N). When omitted, defaults conservatively to A2 = A1. */
    support_area_a2_in2: z.number().finite().positive().max(1e7).optional(),
    /** Required axial compression force (Pu for LRFD or Pa for ASD), kip (> 0). */
    axial_kip: z.number().finite().positive().max(1e6),
    /** Optional required strong-axis base moment (Mu for LRFD or Ma for ASD), kip·ft (0 = concentric compression). */
    moment_kip_ft: z.number().finite().nonnegative().max(1e7).default(0),
    /** Distance from plate edge to tension anchor rod centerline (d_edge, giving f = N/2 - d_edge), in. Required when large-moment eccentricity e > e_crit triggers anchor tension. */
    /** Governing available group tension at this load combination and basis,
     * including rod steel and anchorage with concurrent shear. */
    anchor_group_available_kip: sourced(z.number().finite().positive().max(1e7)).optional(),
    anchor_edge_distance_in: z.number().finite().positive().max(300).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    const col = resolveColumnGeometry(i);
    if (!col.ok) {
      ctx.addIssue({ code: "custom", path: [col.path], message: col.message });
      return;
    }
    const { dIn, bfIn } = col.column;
    if (i.plate_n_in < dIn) {
      ctx.addIssue({
        code: "custom",
        path: ["plate_n_in"],
        message: `Base plate length N (${i.plate_n_in} in) must be at least column depth d (${dIn} in)`,
      });
    }
    if (i.plate_b_in < bfIn) {
      ctx.addIssue({
        code: "custom",
        path: ["plate_b_in"],
        message: `Base plate width B (${i.plate_b_in} in) must be at least column flange width bf (${bfIn} in)`,
      });
    }
    const a1 = i.plate_n_in * i.plate_b_in;
    if (i.support_area_a2_in2 !== undefined && i.support_area_a2_in2 < a1) {
      ctx.addIssue({
        code: "custom",
        path: ["support_area_a2_in2"],
        message: `Concrete support area A2 (${i.support_area_a2_in2} in^2) cannot be smaller than plate area A1 = B x N (${a1} in^2)`,
      });
    }
    if (i.anchor_edge_distance_in !== undefined && i.anchor_edge_distance_in >= i.plate_n_in / 2) {
      ctx.addIssue({
        code: "custom",
        path: ["anchor_edge_distance_in"],
        message: `anchor_edge_distance_in (${i.anchor_edge_distance_in} in) must be less than N/2 (${i.plate_n_in / 2} in)`,
      });
    }
    if (i.plate_n_in < dIn || i.plate_b_in < bfIn || (i.support_area_a2_in2 !== undefined && i.support_area_a2_in2 < a1)) {
      return;
    }
    if (i.moment_kip_ft > 0) {
      const a2 = i.support_area_a2_in2 ?? a1;
      const conf = Math.min(Math.sqrt(a2 / a1), 2.0);
      const pp = 0.85 * i.concrete_fc_ksi.value * a1 * conf;
      const pc = i.basis === "lrfd" ? AISC_DG1_FACTORS.lrfd.phiC * pp : pp / AISC_DG1_FACTORS.asd.omegaC;
      const qMax = (pc / a1) * i.plate_b_in;
      const e = (12 * i.moment_kip_ft) / i.axial_kip;
      const eCrit = i.plate_n_in / 2 - i.axial_kip / (2 * qMax);
      if (eCrit < 0) {
        ctx.addIssue({
          code: "custom",
          path: ["plate_n_in"],
          message: "Plate dimensions N×B are insufficient for equilibrium under this moment/axial load; increase plate size",
        });
        return;
      }
      if (e > eCrit) {
        if (i.anchor_edge_distance_in === undefined) {
          ctx.addIssue({
            code: "custom",
            path: ["anchor_edge_distance_in"],
            message: `Large-moment eccentricity (e = ${roundTo(e, 3)} in > e_crit = ${roundTo(eCrit, 3)} in) requires tension anchor rods; supply anchor_edge_distance_in (distance from plate edge to tension anchor rod centerline)`,
          });
          return;
        }
        if (i.anchor_edge_distance_in >= i.plate_n_in / 2) return;
        const f = i.plate_n_in / 2 - i.anchor_edge_distance_in;
        const m = (i.plate_n_in - 0.95 * dIn) / 2;
        const x = f - 0.475 * dIn;
        if (x <= 0) {
          ctx.addIssue({
            code: "custom",
            path: ["anchor_edge_distance_in"],
            message: `For large-moment anchor tension, tension anchor rods must lie outside the column flange critical section: anchor_edge_distance_in (${i.anchor_edge_distance_in} in) must be less than m = (N - 0.95d)/2 = ${roundTo(m, 3)} in`,
          });
          return;
        }
        const halfNPlusF = f + i.plate_n_in / 2;
        const disc = halfNPlusF * halfNPlusF - (2 * i.axial_kip * (e + f)) / qMax;
        if (disc < 0) {
          ctx.addIssue({
            code: "custom",
            path: ["plate_n_in"],
            message: "Plate dimensions N×B are insufficient for equilibrium under this moment/axial load; increase plate size",
          });
          return;
        }
        const y = halfNPlusF - Math.sqrt(disc);
        if (y <= 0 || y > i.plate_n_in) {
          ctx.addIssue({
            code: "custom",
            path: ["plate_n_in"],
            message: "Plate dimensions N×B are insufficient for equilibrium under this moment/axial load; increase plate size",
          });
        }
      }
    }
  });

export type SteelBasePlateInput = z.input<typeof steelBasePlateInputSchema>;
export type SteelBasePlateParsed = z.output<typeof steelBasePlateInputSchema>;
export type SteelBasePlateBasis = "lrfd" | "asd";
export type SteelBasePlateRegime = "concentric" | "small_moment" | "large_moment";

export interface SteelBasePlateResult {
  readonly basis: SteelBasePlateBasis;
  readonly regime: SteelBasePlateRegime;
  readonly status: "pass" | "fail" | "incomplete";
  readonly anchorUtilization: number | null;
  readonly columnSection: string | null;
  readonly columnSource: "catalog" | "explicit";
  readonly columnDIn: number;
  readonly columnBfIn: number;
  readonly plateNIn: number;
  readonly plateBIn: number;
  readonly plateThicknessIn: number;
  readonly plateAreaA1In2: number;
  readonly supportAreaA2In2: number;
  readonly supportAreaDefaulted: boolean;
  readonly confinementFactor: number;
  readonly confinementCapped: boolean;
  readonly nominalBearingKip: number;
  readonly availableBearingKip: number;
  readonly maxBearingStressKsi: number;
  readonly maxBearingLineForceKipIn: number;
  readonly axialKip: number;
  readonly momentKipFt: number;
  readonly eccentricityIn: number;
  readonly criticalEccentricityIn: number;
  readonly bearingLengthYIn: number;
  readonly actualBearingStressKsi: number;
  readonly bearingUtilization: number;
  readonly bearingPasses: boolean;
  readonly cantileverMIn: number;
  readonly cantileverNIn: number;
  readonly cantileverNPrimeIn: number | null;
  readonly xFactor: number | null;
  readonly lambda: number | null;
  readonly lambdaNPrimeIn: number | null;
  readonly governingCantileverLIn: number | null;
  readonly anchorEdgeDistanceIn: number | null;
  readonly anchorCenterlineDistanceFIn: number | null;
  readonly anchorCantileverXIn: number | null;
  readonly anchorTensionKip: number;
  readonly requiredThicknessBearingIn: number;
  readonly requiredThicknessTensionIn: number;
  readonly requiredThicknessIn: number;
  readonly plateThicknessUtilization: number;
  readonly plateThicknessPasses: boolean;
  readonly governingCheck: "concrete_bearing" | "plate_thickness" | "anchor_group";
  readonly governingUtilization: number;
}

/** Required plate thickness from unit-width bending moment Mpl (kip·in/in) and Fy (ksi). */
function requiredThicknessFromMoment(mplKipInPerIn: number, fyKsi: number, basis: SteelBasePlateBasis): number {
  if (mplKipInPerIn <= 0) return 0;
  return basis === "lrfd"
    ? Math.sqrt((4 * mplKipInPerIn) / (AISC_DG1_FACTORS.lrfd.phiB * fyKsi))
    : Math.sqrt((4 * AISC_DG1_FACTORS.asd.omegaB * mplKipInPerIn) / fyKsi);
}

/** Pure AISC 360-22 §J8 & Design Guide 1 steel column base plate calculation (in, kip, ksi, kip·ft). */
export function steelBasePlate(i: SteelBasePlateParsed): SteelBasePlateResult {
  const col = resolveColumnGeometry(i);
  if (!col.ok) throw new Error(col.message);

  const { section: columnSection, source: columnSource, dIn, bfIn } = col.column;
  const N = i.plate_n_in;
  const B = i.plate_b_in;
  const tp = i.plate_thickness_in;
  const fy = i.plate_fy_ksi.value;
  const fc = i.concrete_fc_ksi.value;
  const P = i.axial_kip;
  const M = i.moment_kip_ft;
  const basis = i.basis;

  const a1 = B * N;
  const supportAreaDefaulted = i.support_area_a2_in2 === undefined;
  const a2 = i.support_area_a2_in2 ?? a1;
  const rawConfinement = Math.sqrt(a2 / a1);
  const confinementCapped = rawConfinement > 2.0;
  const confinementFactor = Math.min(rawConfinement, 2.0);

  const nominalBearingKip = 0.85 * fc * a1 * confinementFactor;
  const availableBearingKip =
    basis === "lrfd"
      ? AISC_DG1_FACTORS.lrfd.phiC * nominalBearingKip
      : nominalBearingKip / AISC_DG1_FACTORS.asd.omegaC;
  const maxBearingStressKsi = availableBearingKip / a1;
  const maxBearingLineForceKipIn = maxBearingStressKsi * B;

  const m = (N - 0.95 * dIn) / 2;
  const n = (B - 0.8 * bfIn) / 2;
  const eccentricityIn = M === 0 ? 0 : (12 * M) / P;
  const criticalEccentricityIn = N / 2 - P / (2 * maxBearingLineForceKipIn);

  let regime: SteelBasePlateRegime;
  let bearingLengthYIn: number;
  let actualBearingStressKsi: number;
  let bearingUtilization: number;
  let cantileverNPrimeIn: number | null = null;
  let xFactor: number | null = null;
  let lambda: number | null = null;
  let lambdaNPrimeIn: number | null = null;
  let governingCantileverLIn: number | null = null;
  let anchorEdgeDistanceIn: number | null = null;
  let anchorCenterlineDistanceFIn: number | null = null;
  let anchorCantileverXIn: number | null = null;
  let anchorTensionKip = 0;
  let requiredThicknessBearingIn: number;
  let requiredThicknessTensionIn = 0;

  if (M === 0) {
    regime = "concentric";
    bearingLengthYIn = N;
    actualBearingStressKsi = P / a1;
    bearingUtilization = P / availableBearingKip;
    cantileverNPrimeIn = Math.sqrt(dIn * bfIn) / 4;
    const xRaw = ((4 * dIn * bfIn) / ((dIn + bfIn) * (dIn + bfIn))) * (P / availableBearingKip);
    xFactor = Math.min(Math.max(xRaw, 0), 1);
    lambda = Math.min((2 * Math.sqrt(xFactor)) / (1 + Math.sqrt(1 - xFactor)), 1.0);
    lambdaNPrimeIn = lambda * cantileverNPrimeIn;
    governingCantileverLIn = Math.max(m, n, lambdaNPrimeIn);
    requiredThicknessBearingIn =
      basis === "lrfd"
        ? governingCantileverLIn * Math.sqrt((2 * P) / (AISC_DG1_FACTORS.lrfd.phiB * fy * B * N))
        : governingCantileverLIn * Math.sqrt((2 * AISC_DG1_FACTORS.asd.omegaB * P) / (fy * B * N));
  } else if (eccentricityIn <= criticalEccentricityIn) {
    regime = "small_moment";
    bearingLengthYIn = N - 2 * eccentricityIn;
    const q = P / bearingLengthYIn;
    actualBearingStressKsi = q / B;
    bearingUtilization = q / maxBearingLineForceKipIn;
    const mplM =
      bearingLengthYIn >= m
        ? (actualBearingStressKsi * m * m) / 2
        : actualBearingStressKsi * bearingLengthYIn * (m - bearingLengthYIn / 2);
    const mplN = (actualBearingStressKsi * n * n) / 2;
    requiredThicknessBearingIn = requiredThicknessFromMoment(Math.max(mplM, mplN), fy, basis);
  } else {
    regime = "large_moment";
    if (i.anchor_edge_distance_in === undefined) {
      throw new Error("Large-moment eccentricity requires anchor_edge_distance_in.");
    }
    anchorEdgeDistanceIn = i.anchor_edge_distance_in;
    anchorCenterlineDistanceFIn = N / 2 - anchorEdgeDistanceIn;
    anchorCantileverXIn = anchorCenterlineDistanceFIn - 0.475 * dIn;
    if (anchorCantileverXIn <= 0) {
      throw new Error("Tension anchor rods must lie outside the column flange critical section (anchor_edge_distance_in < m).");
    }
    const halfNPlusF = anchorCenterlineDistanceFIn + N / 2;
    const disc = halfNPlusF * halfNPlusF - (2 * P * (eccentricityIn + anchorCenterlineDistanceFIn)) / maxBearingLineForceKipIn;
    if (disc < 0) {
      throw new Error("Plate dimensions N×B are insufficient for equilibrium under this moment/axial load; increase plate size");
    }
    bearingLengthYIn = halfNPlusF - Math.sqrt(disc);
    if (bearingLengthYIn <= 0 || bearingLengthYIn > N) {
      throw new Error("Plate dimensions N×B are insufficient for equilibrium under this moment/axial load; increase plate size");
    }
    actualBearingStressKsi = maxBearingStressKsi;
    bearingUtilization = 1.0;
    anchorTensionKip = maxBearingLineForceKipIn * bearingLengthYIn - P;
    const mplM =
      bearingLengthYIn >= m
        ? (maxBearingStressKsi * m * m) / 2
        : maxBearingStressKsi * bearingLengthYIn * (m - bearingLengthYIn / 2);
    const mplN = (maxBearingStressKsi * n * n) / 2;
    requiredThicknessBearingIn = requiredThicknessFromMoment(Math.max(mplM, mplN), fy, basis);
    const mplTension = (anchorTensionKip * anchorCantileverXIn) / B;
    requiredThicknessTensionIn = requiredThicknessFromMoment(mplTension, fy, basis);
  }

  const requiredThicknessIn = Math.max(requiredThicknessBearingIn, requiredThicknessTensionIn);
  const plateThicknessUtilization = (requiredThicknessIn / tp) * (requiredThicknessIn / tp);
  const bearingPasses = bearingUtilization <= 1 + 1e-9;
  const plateThicknessPasses = requiredThicknessIn <= tp + 1e-9;
  const anchorUtilization = regime === "large_moment" && i.anchor_group_available_kip
    ? anchorTensionKip / i.anchor_group_available_kip.value : null;
  const status = !bearingPasses || !plateThicknessPasses || (anchorUtilization ?? 0) > 1 + 1e-9
    ? "fail" : regime === "large_moment" && anchorUtilization === null ? "incomplete" : "pass";
  const governingUtilization = Math.max(bearingUtilization, plateThicknessUtilization, anchorUtilization ?? 0);
  const governingCheck = governingUtilization === anchorUtilization ? "anchor_group"
    : plateThicknessUtilization >= bearingUtilization ? "plate_thickness" : "concrete_bearing";

  const finiteChecks = [
    a1, a2, confinementFactor, nominalBearingKip, availableBearingKip, maxBearingStressKsi,
    maxBearingLineForceKipIn, eccentricityIn, criticalEccentricityIn, bearingLengthYIn,
    actualBearingStressKsi, bearingUtilization, m, n, anchorTensionKip,
    requiredThicknessBearingIn, requiredThicknessTensionIn, requiredThicknessIn,
    plateThicknessUtilization, governingUtilization,
  ];
  if (!finiteChecks.every((v) => Number.isFinite(v))) throw new CalcRangeError();

  return {
    basis,
    regime,
    status,
    columnSection,
    columnSource,
    columnDIn: dIn,
    columnBfIn: bfIn,
    plateNIn: N,
    plateBIn: B,
    plateThicknessIn: tp,
    plateAreaA1In2: a1,
    supportAreaA2In2: a2,
    supportAreaDefaulted,
    confinementFactor,
    confinementCapped,
    nominalBearingKip,
    availableBearingKip,
    maxBearingStressKsi,
    maxBearingLineForceKipIn,
    axialKip: P,
    momentKipFt: M,
    eccentricityIn,
    criticalEccentricityIn,
    bearingLengthYIn,
    actualBearingStressKsi,
    bearingUtilization,
    bearingPasses,
    cantileverMIn: m,
    cantileverNIn: n,
    cantileverNPrimeIn,
    xFactor,
    lambda,
    lambdaNPrimeIn,
    governingCantileverLIn,
    anchorEdgeDistanceIn,
    anchorCenterlineDistanceFIn,
    anchorCantileverXIn,
    anchorTensionKip,
    anchorUtilization,
    requiredThicknessBearingIn,
    requiredThicknessTensionIn,
    requiredThicknessIn,
    plateThicknessUtilization,
    plateThicknessPasses,
    governingCheck,
    governingUtilization,
  };
}

type Output = CalcOutput<SteelBasePlateResult>;

export function runSteelBasePlate(i: SteelBasePlateParsed): Output {
  const r = steelBasePlate(i);
  const fyCite = givenCite("Fy", i.plate_fy_ksi, "design_criteria");
  const fcCite = givenCite("f'c", i.concrete_fc_ksi, "design_criteria");
  const regimeCite =
    r.regime === "concentric"
      ? STEEL_BASE_PLATE_CONCENTRIC_CITE
      : r.regime === "small_moment"
        ? STEEL_BASE_PLATE_SMALL_MOMENT_CITE
        : STEEL_BASE_PLATE_LARGE_MOMENT_CITE;

  const basisLabel = r.basis.toUpperCase();
  const values: CalcValueRow[] = [
    { key: "plate_area_a1", label: "Base plate area A1 = B × N", value: roundTo(r.plateAreaA1In2, 2), unit: "in2", cite: [STEEL_BASE_PLATE_J8_CITE] },
    { key: "confinement_factor", label: "Confinement factor min(sqrt(A2/A1), 2.0)", value: roundTo(r.confinementFactor, 4), unit: "ratio", cite: [STEEL_BASE_PLATE_J8_CITE] },
    { key: "nominal_bearing", label: "Nominal concrete bearing strength Pp", value: roundTo(r.nominalBearingKip, 2), unit: "kip", cite: [STEEL_BASE_PLATE_J8_CITE, fcCite] },
    { key: "available_bearing", label: `Available concrete bearing strength Pc (${basisLabel})`, value: roundTo(r.availableBearingKip, 2), unit: "kip", cite: [STEEL_BASE_PLATE_J8_CITE, fcCite] },
    { key: "max_bearing_stress", label: `Maximum available bearing stress fp,max (${basisLabel})`, value: roundTo(r.maxBearingStressKsi, 3), unit: "ksi", cite: [STEEL_BASE_PLATE_J8_CITE, fcCite] },
    { key: "actual_bearing_stress", label: "Actual concrete bearing stress fp", value: roundTo(r.actualBearingStressKsi, 3), unit: "ksi", cite: [STEEL_BASE_PLATE_J8_CITE, regimeCite] },
    { key: "bearing_utilization", label: "Concrete bearing utilization", value: roundTo(r.bearingUtilization, 3), unit: "ratio", cite: [STEEL_BASE_PLATE_J8_CITE, regimeCite] },
    { key: "eccentricity", label: "Load eccentricity e = 12·Mr / Pr", value: roundTo(r.eccentricityIn, 3), unit: "in", cite: [regimeCite] },
    { key: "critical_eccentricity", label: "Critical eccentricity e_crit = N/2 - Pr/(2·q_max)", value: roundTo(r.criticalEccentricityIn, 3), unit: "in", cite: [regimeCite] },
    { key: "bearing_length_y", label: "Concrete bearing length Y", value: roundTo(r.bearingLengthYIn, 3), unit: "in", cite: [regimeCite] },
    { key: "anchor_group_utilization", label: "Anchor group demand / available tension",
      value: r.anchorUtilization === null ? null : roundTo(r.anchorUtilization, 4),
      unit: r.anchorUtilization === null ? null : "ratio",
      cite: [regimeCite, ...(i.anchor_group_available_kip ? [givenCite("Group tension resistance", i.anchor_group_available_kip, "design_criteria")] : [])] },
    { key: "anchor_tension", label: `Required anchor rod tension force (${r.basis === "lrfd" ? "Tu" : "Ta"})`, value: roundTo(r.anchorTensionKip, 3), unit: "kip", cite: [regimeCite] },
    { key: "cantilever_m", label: "Cantilever m = (N - 0.95·d) / 2", value: roundTo(r.cantileverMIn, 4), unit: "in", cite: [regimeCite] },
    { key: "cantilever_n", label: "Cantilever n = (B - 0.80·bf) / 2", value: roundTo(r.cantileverNIn, 4), unit: "in", cite: [regimeCite] },
    { key: "governing_cantilever_l", label: "Concentric governing cantilever l = max(m, n, lambda·n')", value: r.governingCantileverLIn !== null ? roundTo(r.governingCantileverLIn, 4) : null, unit: r.governingCantileverLIn !== null ? "in" : null, cite: [regimeCite] },
    { key: "required_thickness_bearing", label: "Required plate thickness, bearing side", value: roundTo(r.requiredThicknessBearingIn, 3), unit: "in", cite: [regimeCite, fyCite] },
    { key: "required_thickness_tension", label: "Required plate thickness, tension side", value: roundTo(r.requiredThicknessTensionIn, 3), unit: "in", cite: [regimeCite, fyCite] },
    { key: "required_thickness", label: "Governing required plate thickness t_req", value: roundTo(r.requiredThicknessIn, 3), unit: "in", cite: [regimeCite, fyCite] },
    { key: "plate_utilization", label: "Plate flexural utilization (t_req / t_p)^2", value: roundTo(r.plateThicknessUtilization, 3), unit: "ratio", cite: [regimeCite, fyCite] },
    { key: "regime", label: "Base plate load regime", value: r.regime, unit: null, cite: [regimeCite] },
    { key: "status", label: "Overall check status", value: r.status, unit: null, cite: [STEEL_BASE_PLATE_J8_CITE, regimeCite] },
  ];

  const colDesc = r.columnSection
    ? `${r.columnSection} (${r.columnSource}: d = ${r.columnDIn} in, bf = ${r.columnBfIn} in)`
    : `explicit column (d = ${r.columnDIn} in, bf = ${r.columnBfIn} in)`;
  const factorText = r.basis === "lrfd"
    ? `phi_c = ${AISC_DG1_FACTORS.lrfd.phiC}, phi_b = ${AISC_DG1_FACTORS.lrfd.phiB}`
    : `Omega_c = ${AISC_DG1_FACTORS.asd.omegaC}, Omega_b = ${AISC_DG1_FACTORS.asd.omegaB}`;

  const steps: CalcStepRow[] = [
    {
      label: "Column and plate geometry",
      detail: `${colDesc} on N × B × tp = ${r.plateNIn} × ${r.plateBIn} × ${r.plateThicknessIn} in plate (A1 = ${roundTo(r.plateAreaA1In2, 2)} in^2), ${basisLabel} (${factorText})`,
      cite: [STEEL_BASE_PLATE_J8_CITE],
    },
    {
      label: "Concrete bearing capacity (AISC 360-22 §J8)",
      detail: `A2 = ${roundTo(r.supportAreaA2In2, 2)} in^2${r.supportAreaDefaulted ? " (defaulted to A1)" : ""}, min(sqrt(A2/A1), 2.0) = ${roundTo(r.confinementFactor, 4)}; Pp = 0.85 × ${i.concrete_fc_ksi.value} × ${roundTo(r.plateAreaA1In2, 2)} × ${roundTo(r.confinementFactor, 4)} = ${roundTo(r.nominalBearingKip, 2)} kip; Pc = ${roundTo(r.availableBearingKip, 2)} kip (fp,max = ${roundTo(r.maxBearingStressKsi, 3)} ksi, q_max = ${roundTo(r.maxBearingLineForceKipIn, 2)} kip/in)`,
      cite: [STEEL_BASE_PLATE_J8_CITE, fcCite],
    },
  ];

  if (r.regime === "concentric") {
    steps.push({
      label: "Concentric cantilevers and lambda (DG1, concentric)",
      detail: `m = ${roundTo(r.cantileverMIn, 4)} in, n = ${roundTo(r.cantileverNIn, 4)} in, n' = ${roundTo(r.cantileverNPrimeIn ?? 0, 4)} in, X = ${roundTo(r.xFactor ?? 0, 4)}, lambda = ${roundTo(r.lambda ?? 0, 4)}, lambda·n' = ${roundTo(r.lambdaNPrimeIn ?? 0, 4)} in -> governing l = ${roundTo(r.governingCantileverLIn ?? 0, 4)} in`,
      cite: [STEEL_BASE_PLATE_CONCENTRIC_CITE],
    });
    steps.push({
      label: "Concentric bearing & plate thickness",
      detail: `fp = ${roundTo(r.actualBearingStressKsi, 3)} ksi (utilization = ${roundTo(r.bearingUtilization, 3)}); t_req = ${roundTo(r.requiredThicknessIn, 3)} in vs tp = ${r.plateThicknessIn} in (flexural utilization = ${roundTo(r.plateThicknessUtilization, 3)})`,
      cite: [STEEL_BASE_PLATE_CONCENTRIC_CITE, fyCite],
    });
  } else if (r.regime === "small_moment") {
    steps.push({
      label: "Small-moment bearing (DG1, small moment)",
      detail: `e = 12 × ${r.momentKipFt} / ${r.axialKip} = ${roundTo(r.eccentricityIn, 3)} in <= e_crit = ${roundTo(r.criticalEccentricityIn, 3)} in -> no anchor tension (Tr = 0); Y = N - 2e = ${roundTo(r.bearingLengthYIn, 3)} in; fp = ${roundTo(r.actualBearingStressKsi, 3)} ksi <= fp,max = ${roundTo(r.maxBearingStressKsi, 3)} ksi (utilization = ${roundTo(r.bearingUtilization, 3)})`,
      cite: [STEEL_BASE_PLATE_SMALL_MOMENT_CITE],
    });
    steps.push({
      label: "Small-moment plate bending",
      detail: `m = ${roundTo(r.cantileverMIn, 4)} in, n = ${roundTo(r.cantileverNIn, 4)} in (${r.bearingLengthYIn >= r.cantileverMIn ? "Y >= m" : "Y < m"}); t_req = ${roundTo(r.requiredThicknessIn, 3)} in vs tp = ${r.plateThicknessIn} in (flexural utilization = ${roundTo(r.plateThicknessUtilization, 3)})`,
      cite: [STEEL_BASE_PLATE_SMALL_MOMENT_CITE, fyCite],
    });
  } else {
    steps.push({
      label: "Large-moment equilibrium & anchor tension (DG1, large moment)",
      detail: `e = ${roundTo(r.eccentricityIn, 3)} in > e_crit = ${roundTo(r.criticalEccentricityIn, 3)} in; d_edge = ${r.anchorEdgeDistanceIn} in -> f = ${roundTo(r.anchorCenterlineDistanceFIn ?? 0, 3)} in, x = f - 0.95d/2 = ${roundTo(r.anchorCantileverXIn ?? 0, 4)} in; bearing length Y = ${roundTo(r.bearingLengthYIn, 3)} in at fp,max = ${roundTo(r.maxBearingStressKsi, 3)} ksi; anchor tension Tr = q_max·Y - Pr = ${roundTo(r.anchorTensionKip, 3)} kip`,
      cite: [STEEL_BASE_PLATE_LARGE_MOMENT_CITE],
    });
    steps.push({
      label: "Large-moment plate bending (bearing & tension sides)",
      detail: `Bearing side (${r.bearingLengthYIn >= r.cantileverMIn ? "Y >= m" : "Y < m"}): t_req,bearing = ${roundTo(r.requiredThicknessBearingIn, 3)} in; tension side (x = ${roundTo(r.anchorCantileverXIn ?? 0, 4)} in): t_req,tension = ${roundTo(r.requiredThicknessTensionIn, 3)} in -> governing t_req = ${roundTo(r.requiredThicknessIn, 3)} in vs tp = ${r.plateThicknessIn} in (flexural utilization = ${roundTo(r.plateThicknessUtilization, 3)})`,
      cite: [STEEL_BASE_PLATE_LARGE_MOMENT_CITE, fyCite],
    });
  }

  const issues: CalcIssueRow[] = [];
  if (!r.bearingPasses) {
    issues.push({
      severity: "error",
      message: `Concrete bearing demand exceeds AISC 360-22 §J8 available capacity (${roundTo(r.actualBearingStressKsi, 3)} ksi > ${roundTo(r.maxBearingStressKsi, 3)} ksi; utilization = ${roundTo(r.bearingUtilization, 3)}). Increase plate area N×B or concrete strength f'c.`,
      cite: [STEEL_BASE_PLATE_J8_CITE, fcCite],
    });
  }
  if (!r.plateThicknessPasses) {
    issues.push({
      severity: "error",
      message: `Supplied base plate thickness tp = ${r.plateThicknessIn} in is less than required thickness t_req = ${roundTo(r.requiredThicknessIn, 3)} in (flexural utilization = ${roundTo(r.plateThicknessUtilization, 3)}). Increase plate_thickness_in or Fy.`,
      cite: [regimeCite, fyCite],
    });
  }
  if (r.supportAreaDefaulted) {
    issues.push({
      severity: "info",
      message: `support_area_a2_in2 was omitted; A2 = A1 = ${roundTo(r.plateAreaA1In2, 2)} in^2 (confinement factor = 1.00) was used conservatively per AISC 360-22 §J8.`,
      cite: [STEEL_BASE_PLATE_J8_CITE],
    });
  }
  if (r.anchorUtilization !== null && r.anchorUtilization > 1 + 1e-9) {
    issues.push({ severity: "error",
      message: `Anchor group tension demand exceeds the supplied available resistance (D/C ${roundTo(r.anchorUtilization, 4)}).`,
      cite: [regimeCite] });
  }
  if (r.regime === "large_moment") {
    issues.push({ severity: "info",
      message: "Bearing utilization is 1.0 by equilibrium at the maximum permitted bearing stress. It is not the available moment reserve.",
      cite: [regimeCite] });
  }
  if (r.regime === "large_moment" && r.anchorUtilization === null) {
    issues.push({
      severity: "warning",
      message: `Large-moment regime develops anchor rod tension ${r.basis === "lrfd" ? "Tu" : "Ta"} = ${roundTo(r.anchorTensionKip, 3)} kip. Supply anchor_group_available_kip including anchor rod steel tensile capacity and ACI 318 Chapter 17 concrete breakout, pullout, and side-face blowout separately (see struct.pad_footing_assembly / aci-anchors).`,
      cite: [STEEL_BASE_PLATE_LARGE_MOMENT_CITE],
    });
  }
  issues.push({ severity: "info", message: STEEL_BASE_PLATE_SCOPE_NOTE, cite: [STEEL_BASE_PLATE_J8_CITE, regimeCite] });
  issues.push({ severity: "info", message: STEEL_BASE_PLATE_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const STEEL_BASE_PLATE_EXAMPLE: SteelBasePlateInput = {
  basis: "lrfd",
  section: "W12X96",
  column_d_in: 12.7,
  column_bf_in: 12.2,
  plate_n_in: 20,
  plate_b_in: 20,
  plate_thickness_in: 1.75,
  plate_fy_ksi: { value: 36, source: "ASTM A36 structural steel plate (example value)" },
  concrete_fc_ksi: { value: 4.0, source: "Project structural notes: 4,000 psi pedestal concrete (example value)" },
  support_area_a2_in2: 1600,
  axial_kip: 700,
};

export const STEEL_BASE_PLATE_CALC = defineCalc({
  id: STEEL_BASE_PLATE_CALC_ID,
  version: STEEL_BASE_PLATE_CALC_VERSION,
  domain: "struct",
  title: "Steel column base plate bearing and flexure (AISC DG1 / §J8)",
  summary:
    "AISC 360-22 §J8 concrete bearing and AISC Design Guide 1 (3rd Ed.) base plate flexural thickness check for LRFD or ASD across concentric compression, small-moment eccentricity (e <= e_crit), and large-moment eccentricity with tension anchor rods (e > e_crit).",
  codeFamily: null,
  needsModel: false,
  input: steelBasePlateInputSchema,
  example: STEEL_BASE_PLATE_EXAMPLE,
  references: STEEL_BASE_PLATE_REFERENCES,
  run: (input) => runSteelBasePlate(input),
});
