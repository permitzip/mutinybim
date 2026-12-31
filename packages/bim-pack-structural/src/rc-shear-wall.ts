// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import {
  EPS_CU,
  ES_PSI,
  PHI_COMPRESSION_TIED,
  PHI_FLEXURE_TC,
  PHI_SHEAR,
  aci,
  bar,
  barSizeSchema,
  beta1,
  phiTied,
  rootFcForShear,
} from "./aci-concrete";
import {
  givenCite,
  notChecked,
  roundTo,
  sourced,
  type CalcCitation,
  type CalcIssueRow,
  type CalcStepRow,
  type CalcValueRow,
} from "./calc-inputs";
import { RC_SHEAR_WALL_CALC_ID, RC_SHEAR_WALL_CALC_VERSION } from "./rc-shear-wall-id";
import { RC_SHEAR_WALL_REFERENCES } from "./rc-shear-wall-references";

/**
 * `struct.rc_shear_wall`: ACI 318-19 Chapter 11 (ordinary) & §18.10 (special)
 * reinforced concrete structural shear wall design check.
 *
 * Covers:
 * - Wall geometry, aspect ratio hw/lw, αc (§11.5.4.3 / §18.10.4.1), minimum
 *   distributed web reinforcement ratios ρt >= 0.0025 and ρl >= 0.0025
 *   (§11.6.2 / §18.10.2.1), §18.10.4.3 squat-wall ρl >= ρt check, two-curtain
 *   requirement (§18.10.2.2 / §11.7.2.3), and maximum bar spacing (<= 18 in).
 * - In-plane shear strength Vn = Acv(αc·λ·√f'c + ρt·fy) capped at
 *   10·Acv·√f'c (individual special wall) or 8·Acv·√f'c (wall group per §18.10.4.4),
 *   with √f'c <= 100 psi (§22.5.3.1) and φv = 0.75 (ordinary or
 *   flexure-controlled special) or 0.60 (special shear-controlled §21.2.4.1).
 * - In-plane axial-flexural (P-M) interaction via exact strain-compatibility
 *   and Whitney rectangular stress block (Table 22.2.2.4.3 β1, εcu = 0.003,
 *   Es = 29,000 ksi) integrating both boundary-zone bars and continuous
 *   distributed web vertical steel along lw to solve neutral axis depth c at
 *   Pu (compression positive or net tension/uplift negative), net tensile
 *   strain εt, Table 21.2.2 φf (0.65–0.90), φPn,max (Table 22.4.2.1), φPnt,
 *   and φMn.
 * - Special Boundary Element (SBE) trigger checks (§18.10.6.2 displacement
 *   method c >= lw / (600 · max(1.5·δu/hw, 0.005)) and §18.10.6.3 stress
 *   method σmax = Pu/Ag + Mu/S > 0.2·f'c) and required SBE length
 *   lbe,req = max(c - 0.1·lw, c/2) (§18.10.6.4(a)).
 * - Base construction-joint shear friction / sliding check (§22.9) using
 *   Avf = As,total,vert and permanent axial load Pu (compression adds to
 *   clamping, net tension reduces clamping) with Table 22.9.4.4 upper caps.
 */

export { RC_SHEAR_WALL_CALC_ID, RC_SHEAR_WALL_CALC_VERSION } from "./rc-shear-wall-id";

export const RC_SHEAR_WALL_INPUTS_NOTE =
  "Inputs taken as given: concrete strength f'c, steel yield strength fy, wall geometry, reinforcement, friction coefficient mu, and factored demands Pu/Vu/Mu are supplied by the engineer; none are built in. Compare results with a hand calculation from the same inputs (four hand-worked reference cases are attached).";

export const RC_SHEAR_WALL_SCOPE_NOTE =
  "Rectangular planar reinforced concrete structural wall checked for in-plane shear, in-plane axial-flexural P-M strength at Pu, minimum web reinforcement, SBE triggers (§18.10.6.2/§18.10.6.3), and base sliding shear friction (§22.9). Outside this check: out-of-plane bending/slenderness (§11.8), flanged/coupled walls, wall openings/coupling beams (§18.10.7), SBE transverse confinement hoop detailing (§18.10.6.4(f)), shear amplification factor omega_v (§18.10.3.3), and bar development/lap splices (Chapter 25).";

export const PHI_SHEAR_SPECIAL_CONTROLLED = 0.6;
export const MIN_WALL_RHO = 0.0025;
export const MAX_SPECIAL_WALL_SPACING_IN = 18;

const webBarsSchema = z
  .object({
    bar_size: barSizeSchema,
    spacing_in: z.number().finite().positive().max(48),
  })
  .strict();

const boundaryBarsSchema = z
  .object({
    count: z.number().int().min(1).max(80),
    bar_size: barSizeSchema,
  })
  .strict();

export const rcShearWallInputSchema = z
  .object({
    mark: z.string().trim().min(1).max(80).optional(),
    /** Structural wall seismic detailing category: ordinary (Ch. 11) or special (§18.10). */
    category: z.enum(["ordinary", "special"]),
    /** Horizontal wall length lw, in. */
    lw_in: z.number().finite().min(12).max(2400),
    /** Wall thickness h (tw), in. */
    h_in: z.number().finite().min(4).max(120),
    /** Total wall height hw from critical section to top of wall, in. */
    hw_in: z.number().finite().min(24).max(24_000),
    /** Optional clear story height h_story, in (reported for out-of-plane slenderness awareness). */
    h_story_in: z.number().finite().min(24).max(1200).optional(),
    /** Specified concrete compressive strength f'c, psi, with source provenance. */
    fc_psi: sourced(z.number().finite().min(2500).max(15_000)),
    /** Specified reinforcement yield strength fy, psi, with source provenance. */
    fy_psi: sourced(z.number().finite().min(40_000).max(100_000)),
    /** Lightweight concrete modification factor λ (Table 19.2.4.2; 1.0 normalweight, 0.75/0.85 lightweight). */
    lambda: z.number().finite().min(0.75).max(1).default(1),
    /** Number of curtains (layers) of distributed web reinforcement: 1 or 2. */
    curtains: z.union([z.literal(1), z.literal(2)]).default(2),
    /** Explicit transverse (horizontal) web reinforcement ratio ρt. Provide either rho_t or transverse_bars, not both. */
    rho_t: z.number().finite().min(0.0001).max(0.08).optional(),
    /** Optional horizontal bar spacing st, in (used with explicit rho_t to check <= 18 in). */
    s_t_in: z.number().finite().positive().max(48).optional(),
    /** Transverse (horizontal) web bars by size and spacing. Provide either transverse_bars or rho_t, not both. */
    transverse_bars: webBarsSchema.optional(),
    /** Explicit longitudinal (vertical) web reinforcement ratio ρl. Provide either rho_l or longitudinal_bars, not both. */
    rho_l: z.number().finite().min(0.0001).max(0.08).optional(),
    /** Optional vertical web bar spacing sl, in (used with explicit rho_l to check <= 18 in). */
    s_l_in: z.number().finite().positive().max(48).optional(),
    /** Longitudinal (vertical) web bars by size and spacing. Provide either longitudinal_bars or rho_l, not both. */
    longitudinal_bars: webBarsSchema.optional(),
    /** Boundary zone longitudinal steel area at EACH end of wall, in². Provide either as_boundary_in2 or boundary_bars, not both (omit for 0). */
    as_boundary_in2: z.number().finite().min(0).max(200).optional(),
    /** Boundary zone longitudinal bars at EACH end of wall. Provide either boundary_bars or as_boundary_in2, not both. */
    boundary_bars: boundaryBarsSchema.optional(),
    /** Provided boundary zone length lbe at each end of wall, in (0 when no dedicated boundary zone). */
    lbe_in: z.number().finite().min(0).max(1000).default(0),
    /** Edge distance from wall end to extreme longitudinal bar centroid, in (used for dt = lw - cover_in). */
    cover_in: z.number().finite().min(0.75).max(12).default(2),
    /** Factored axial load Pu, kip (compression positive, net tension/uplift negative). */
    pu_kip: z.number().finite().min(-1_000_000).max(1_000_000),
    /** True only when the entered demand includes ACI 318-19 §18.10.3 amplification for a special wall. */
    vu_amplified: z.boolean().optional(),
    /** Factored shear in kip. Supply amplified Ve for special walls. */
    vu_kip: z.number().finite().nonnegative().max(1_000_000),
    /** Factored in-plane bending moment Mu, kip-ft. */
    mu_kip_ft: z.number().finite().nonnegative().max(10_000_000),
    /** Optional design roof/story displacement ratio δu / hw for §18.10.6.2 SBE trigger check. */
    delta_u_over_hw: z.number().finite().positive().max(0.1).optional(),
    /** For special walls: set true when design shear strength exceeds shear corresponding to nominal flexural strength (§21.2.4.1 exception, φv = 0.75 instead of 0.60). */
    flexure_controlled_shear: z.boolean().default(false),
    /** Shear strength upper-limit mode: single_wall (8 ordinary, 10 special) or wall_group (8·Acv·√f'c per §18.10.4.4). */
    shear_cap_mode: z.enum(["single_wall", "wall_group"]).default("single_wall"),
    /** Shear friction coefficient μ at base construction joint (Table 22.9.4.2: 1.4 monolithic, 1.0 roughened, 0.6 not roughened, 0.7 steel). */
    friction_mu: z.number().finite().min(0.4).max(1.4).default(1.0),
    /** Whether to include the §22.9 base construction-joint sliding check in pass/fail status (default true). */
    check_sliding: z.boolean().default(true),
  })
  .strict()
  .superRefine((i, ctx) => {
    const hasRhoT = i.rho_t !== undefined;
    const hasTBars = i.transverse_bars !== undefined;
    if (!hasRhoT && !hasTBars) {
      ctx.addIssue({ code: "custom", path: ["rho_t"], message: "Provide transverse reinforcement via rho_t or transverse_bars" });
    }
    if (hasRhoT && hasTBars) {
      ctx.addIssue({ code: "custom", path: ["transverse_bars"], message: "Provide either rho_t or transverse_bars, not both" });
    }
    if (hasTBars && i.s_t_in !== undefined) {
      ctx.addIssue({ code: "custom", path: ["s_t_in"], message: "Do not provide s_t_in alongside transverse_bars (spacing is in transverse_bars.spacing_in)" });
    }

    const hasRhoL = i.rho_l !== undefined;
    const hasLBars = i.longitudinal_bars !== undefined;
    if (!hasRhoL && !hasLBars) {
      ctx.addIssue({ code: "custom", path: ["rho_l"], message: "Provide longitudinal reinforcement via rho_l or longitudinal_bars" });
    }
    if (hasRhoL && hasLBars) {
      ctx.addIssue({ code: "custom", path: ["longitudinal_bars"], message: "Provide either rho_l or longitudinal_bars, not both" });
    }
    if (hasLBars && i.s_l_in !== undefined) {
      ctx.addIssue({ code: "custom", path: ["s_l_in"], message: "Do not provide s_l_in alongside longitudinal_bars (spacing is in longitudinal_bars.spacing_in)" });
    }

    if (i.as_boundary_in2 !== undefined && i.boundary_bars !== undefined) {
      ctx.addIssue({ code: "custom", path: ["boundary_bars"], message: "Provide either as_boundary_in2 or boundary_bars, not both" });
    }
    if (i.cover_in >= i.lw_in / 4) {
      ctx.addIssue({ code: "custom", path: ["cover_in"], message: "cover_in must be less than lw_in / 4" });
    }
    if (i.lbe_in > 0) {
      if (i.lbe_in < 2 * i.cover_in) {
        ctx.addIssue({ code: "custom", path: ["lbe_in"], message: "lbe_in must be at least 2 × cover_in when non-zero" });
      }
      if (i.lbe_in > 0.45 * i.lw_in) {
        ctx.addIssue({ code: "custom", path: ["lbe_in"], message: "lbe_in must not exceed 0.45 × lw_in" });
      }
    }
    if (i.h_story_in !== undefined && i.h_story_in > i.hw_in) {
      ctx.addIssue({ code: "custom", path: ["h_story_in"], message: "Clear story height h_story_in must not exceed total wall height hw_in" });
    }
  });

export type RcShearWallInput = z.input<typeof rcShearWallInputSchema>;
export type RcShearWallParsed = z.output<typeof rcShearWallInputSchema>;

export type RcShearWallCategory = "ordinary" | "special";
export type RcShearWallShearCapMode = "single_wall" | "wall_group";
export type RcShearWallDuctilityClass = "tension_controlled" | "transition" | "compression_controlled";
export type RcShearWallSbeStatus = "required" | "not_required" | "not_applicable";
export type RcShearWallSbeMethod = "displacement_18_10_6_2" | "stress_18_10_6_3" | "not_applicable";
export type RcShearWallStatus = "PASS" | "FAIL" | "NOT CHECKED";

export interface RcShearWallOutputItem<T extends number | string | boolean | null = number | string | boolean | null> {
  readonly value: T;
  readonly unit: string | null;
  readonly basis: string;
}

export interface RcShearWallResult {
  readonly status: RcShearWallStatus;
  readonly failedChecks: readonly string[];
  readonly category: RcShearWallCategory;
  readonly lwIn: number;
  readonly hIn: number;
  readonly hwIn: number;
  readonly hStoryIn: number | null;
  readonly storySlenderness: number | null;
  readonly agIn2: number;
  readonly acvIn2: number;
  readonly sElasticIn3: number;
  readonly hwOverLw: number;
  readonly alphaC: number;
  readonly fcPsi: number;
  readonly fyPsi: number;
  readonly lambda: number;
  readonly beta1: number;
  readonly rootFcShearPsi: number;
  // Web & boundary reinforcement
  readonly curtains: 1 | 2;
  readonly twoCurtainsRequired: boolean;
  readonly twoCurtainsReason: string | null;
  readonly curtainsOk: boolean;
  readonly rhoT: number;
  readonly rhoL: number;
  readonly rhoMin: number;
  readonly rhoTOk: boolean;
  readonly rhoLOk: boolean;
  readonly squatRhoLOk: boolean;
  readonly transverseLabel: string | null;
  readonly longitudinalLabel: string | null;
  readonly sTIn: number | null;
  readonly sLIn: number | null;
  readonly sMaxIn: number;
  readonly spacingTOk: boolean | null;
  readonly spacingLOk: boolean | null;
  readonly lbeIn: number;
  readonly coverIn: number;
  readonly dtIn: number;
  readonly asBoundaryEachIn2: number;
  readonly boundaryBarsLabel: string | null;
  readonly asWebVertIn2: number;
  readonly asTotalVertIn2: number;
  // In-plane shear (§11.5.4 / §18.10.4)
  readonly shearCapMode: RcShearWallShearCapMode;
  readonly vnConcreteKip: number;
  readonly vnSteelKip: number;
  readonly vnRawKip: number;
  readonly vnMaxSingleKip: number;
  readonly vnMaxGroupKip: number;
  readonly vnMaxGoverningKip: number;
  readonly vnCapped: boolean;
  readonly vnKip: number;
  readonly phiShear: number;
  readonly phiShearBasis: string;
  readonly phiVnKip: number;
  readonly vuKip: number;
  readonly shearDemandConfirmed: boolean;
  readonly shearUtilization: number;
  readonly shearOk: boolean;
  // Axial-flexural P-M (§11.5.2 / §22.2 / §22.4)
  readonly puKip: number;
  readonly muKipFt: number;
  readonly p0Kip: number;
  readonly phiPnMaxKip: number;
  readonly phiPnTensionKip: number;
  readonly axialOk: boolean;
  readonly cIn: number;
  readonly aIn: number;
  readonly epsT: number;
  readonly epsTy: number;
  readonly epsTensionControlledLimit: number;
  readonly ductilityClass: RcShearWallDuctilityClass;
  readonly phiFlexure: number;
  readonly mnKipFt: number;
  readonly phiMnKipFt: number;
  readonly flexureUtilization: number | null;
  readonly flexureOk: boolean;
  // Special Boundary Element trigger (§18.10.6.2 & §18.10.6.3)
  readonly sigmaMaxPsi: number;
  readonly sbeStressLimitPsi: number;
  readonly sbeStressRatio: number;
  readonly sbeStressTriggered: boolean;
  readonly deltaUOverHw: number | null;
  readonly sbeDisplacementApplicable: boolean;
  readonly cLimitIn: number | null;
  readonly sbeDisplacementTriggered: boolean | null;
  readonly sbeMethod: RcShearWallSbeMethod;
  readonly sbeStatus: RcShearWallSbeStatus;
  readonly lbeReqIn: number | null;
  readonly sbeLengthOk: boolean;
  // Base sliding / shear friction (§22.9)
  readonly checkSliding: boolean;
  readonly frictionMu: number;
  readonly avfIn2: number;
  readonly clampingKip: number;
  readonly vnSlidingRawKip: number;
  readonly vnSlidingMaxKip: number;
  readonly vnSlidingKip: number;
  readonly phiSliding: number;
  readonly phiVnSlidingKip: number;
  readonly slidingUtilization: number | null;
  readonly slidingOk: boolean;
  readonly outputs: Readonly<Record<string, RcShearWallOutputItem>>;
}

// Citations
const CITE_ALPHA_C = aci("11.5.4.3–4 / 18.10.4.1", "wall aspect ratio coefficient αc");
const CITE_MIN_REINF = aci("11.6.2 / 18.10.2.1", "minimum distributed web reinforcement ρt, ρl ≥ 0.0025 and max spacing");
const CITE_CURTAINS = aci("18.10.2.2 / 11.7.2.3", "two curtains of distributed web reinforcement");
const CITE_SQUAT_RHOL = aci("18.10.4.3", "for special walls with hw/lw ≤ 2.0, ρl shall not be less than ρt");
const CITE_SHEAR_VN = aci("11.5.4.3–4 / 18.10.4.1", "in-plane nominal shear strength Vn = Acv(αc·λ·√f'c + ρt·fy)");
const CITE_SHEAR_CAP = aci("11.5.4.2 / 18.10.4.4", "upper limit on wall nominal shear strength (10·Acv·√f'c individual special wall; 8·Acv·√f'c ordinary wall or group)");
const CITE_ROOT_FC = aci("22.5.3.1", "√f'c limited to 100 psi for shear");
const CITE_PHI_SHEAR = aci("Table 21.2.1 / 21.2.4.1", "shear strength reduction factor φv");
const CITE_FLEXURE = aci("11.5.2 / 22.2 / 22.4", "in-plane axial-flexural strength by strain compatibility and Whitney stress block");
const CITE_BETA1 = aci("Table 22.2.2.4.3", "equivalent rectangular stress block factor β1");
const CITE_PHI_FLEX = aci("Table 21.2.2", "strength reduction factor φ from net tensile strain εt");
const CITE_PN_MAX = aci("Table 22.4.2.1 / 22.4.2.2", "maximum axial compression strength φPn,max = 0.65 × 0.80 × P0");
const CITE_SBE_DISP = aci("18.10.6.2", "displacement-based special boundary element trigger c ≥ lw / (600·max(1.5·δu/hw, 0.005))");
const CITE_SBE_STRESS = aci("18.10.6.3", "stress-based special boundary element trigger σmax > 0.2·f'c");
const CITE_SBE_LENGTH = aci("18.10.6.4(a)", "required special boundary element length lbe,req = max(c − 0.1·lw, c/2)");
const CITE_SLIDING = aci("22.9.4.2 / 22.9.4.4 / 22.9.4.5", "base construction-joint shear friction strength Vn = μ·λ·(Avf·min(fy, 60 ksi) + Pu)");
const CITE_REBAR_TABLE = {
  source: "code",
  code: "ASTM A615 / A706",
  edition: null,
  clause: "Standard reinforcing bar areas",
  detail: "nominal cross-sectional area of deformed reinforcing bars",
  text: "ASTM A615 / A706 standard reinforcing bar nominal areas",
} as const satisfies CalcCitation;
const CITE_GIVEN_DEMAND = {
  source: "design_criteria",
  code: "Calc inputs",
  edition: null,
  clause: "factored demands as given",
  detail: "factored axial load Pu, shear Vu, and moment Mu supplied by the engineer",
  text: "Factored demands Pu, Vu, Mu as given (inputs)",
} as const satisfies CalcCitation;

/** Coefficient αc per ACI 318-19 §11.5.4.3 / §18.10.4.1. */
export function wallAlphaC(hwOverLw: number): number {
  if (hwOverLw <= 1.5) return 3.0;
  if (hwOverLw >= 2.0) return 2.0;
  return 3.0 - 2.0 * (hwOverLw - 1.5);
}

/** Clamp steel stress to [-fy, +fy] for elastic-perfectly-plastic reinforcement. */
function steelStress(eps: number, fyPsi: number): number {
  const f = ES_PSI * eps;
  if (f > fyPsi) return fyPsi;
  if (f < -fyPsi) return -fyPsi;
  return f;
}

/**
 * Exact closed-form force (lb) and moment about wall centerline xMid = lw/2 (lb·in)
 * of a continuous uniform strip of vertical web steel with area density `ws` (in²/in)
 * over `[x1, x2]` at neutral axis depth `c` (in).
 */
function integrateWebStrip(
  c: number,
  x1: number,
  x2: number,
  ws: number,
  xMid: number,
  fyPsi: number,
): { readonly forceLb: number; readonly momentLbIn: number } {
  if (ws <= 0 || x2 <= x1) return { forceLb: 0, momentLbIn: 0 };
  const epsTy = fyPsi / ES_PSI;
  const xYc = c * (1 - epsTy / EPS_CU);
  const xYt = c * (1 + epsTy / EPS_CU);

  // Split [x1, x2] at xYc and xYt into at most 3 piecewise-linear stress intervals.
  const pts: number[] = [x1];
  if (xYc > x1 && xYc < x2) pts.push(xYc);
  if (xYt > x1 && xYt < x2) pts.push(xYt);
  pts.push(x2);

  let forceLb = 0;
  let momentLbIn = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const u = pts[k];
    const v = pts[k + 1];
    if (u === undefined || v === undefined) continue;
    const len = v - u;
    if (len <= 0) continue;
    const fu = steelStress((EPS_CU * (c - u)) / c, fyPsi);
    const fv = steelStress((EPS_CU * (c - v)) / c, fyPsi);
    const segForce = ws * 0.5 * (fu + fv) * len;
    // Exact first moment ∫_u^v x·f(x) dx for linear f(x) from fu to fv:
    const intXF = (len / 6) * (fu * (2 * u + v) + fv * (u + 2 * v));
    const segMoment = xMid * segForce - ws * intXF;
    forceLb += segForce;
    momentLbIn += segMoment;
  }
  return { forceLb, momentLbIn };
}

interface WallSectionResponse {
  readonly pnLb: number;
  readonly mnLbIn: number;
  readonly aIn: number;
}

/**
 * Evaluate nominal axial force Pn (lb, compression positive) and nominal moment Mn
 * about wall centerline (lb·in) for a given neutral axis depth `c` (in),
 * integrating concrete stress block, both boundary steel lumps, and exact continuous
 * distributed web vertical steel. Displaced concrete is not deducted (standard ACI 318
 * simplified wall convention, documented in basis).
 */
function wallSectionAt(
  c: number,
  lwIn: number,
  hIn: number,
  fcPsi: number,
  fyPsi: number,
  b1: number,
  asBoundaryEachIn2: number,
  xBeC: number,
  xBeT: number,
  webX1: number,
  webX2: number,
  webDensityIn2PerIn: number,
): WallSectionResponse {
  const xMid = lwIn / 2;
  const aIn = Math.min(b1 * c, lwIn);
  const ccLb = 0.85 * fcPsi * hIn * aIn;
  let pnLb = ccLb;
  let mnLbIn = ccLb * (xMid - aIn / 2);

  if (asBoundaryEachIn2 > 0) {
    const fBeC = steelStress((EPS_CU * (c - xBeC)) / c, fyPsi);
    const forceBeC = asBoundaryEachIn2 * fBeC;
    pnLb += forceBeC;
    mnLbIn += forceBeC * (xMid - xBeC);

    const fBeT = steelStress((EPS_CU * (c - xBeT)) / c, fyPsi);
    const forceBeT = asBoundaryEachIn2 * fBeT;
    pnLb += forceBeT;
    mnLbIn += forceBeT * (xMid - xBeT);
  }

  const web = integrateWebStrip(c, webX1, webX2, webDensityIn2PerIn, xMid, fyPsi);
  pnLb += web.forceLb;
  mnLbIn += web.momentLbIn;

  return { pnLb, mnLbIn, aIn };
}

/** Solve neutral axis depth c (in) for nominal axial equilibrium Pn(c) = puLb via bisection. */
function solveNeutralAxis(
  puLb: number,
  lwIn: number,
  hIn: number,
  fcPsi: number,
  fyPsi: number,
  b1: number,
  asBoundaryEachIn2: number,
  xBeC: number,
  xBeT: number,
  webX1: number,
  webX2: number,
  webDensityIn2PerIn: number,
  asTotalVertIn2: number,
): { readonly cIn: number; readonly aIn: number; readonly mnLbIn: number; readonly epsT: number; readonly outOfNominalRange: boolean } {
  const dtIn = lwIn; // caller computes epsT with actual dtIn; we return cIn & section response
  void dtIn;
  const pMinLb = -asTotalVertIn2 * fyPsi;
  const pMaxNominalLb = 0.85 * fcPsi * lwIn * hIn + asTotalVertIn2 * fyPsi;

  if (puLb <= pMinLb + 1e-6) {
    return { cIn: 0, aIn: 0, mnLbIn: 0, epsT: Infinity, outOfNominalRange: true };
  }
  if (puLb >= pMaxNominalLb - 1e-6) {
    return { cIn: lwIn, aIn: lwIn, mnLbIn: 0, epsT: 0, outOfNominalRange: true };
  }

  const evalAt = (c: number) =>
    wallSectionAt(c, lwIn, hIn, fcPsi, fyPsi, b1, asBoundaryEachIn2, xBeC, xBeT, webX1, webX2, webDensityIn2PerIn);

  let lo = 1e-6;
  let hi = lwIn;
  while (evalAt(hi).pnLb < puLb && hi < lwIn * 100) {
    hi *= 2;
  }

  let mid = 0.5 * (lo + hi);
  for (let iter = 0; iter < 100; iter++) {
    mid = 0.5 * (lo + hi);
    const resp = evalAt(mid);
    if (resp.pnLb < puLb) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-10 * lwIn) break;
  }
  const finalResp = evalAt(mid);
  return { cIn: mid, aIn: finalResp.aIn, mnLbIn: Math.max(0, finalResp.mnLbIn), epsT: 0, outOfNominalRange: false };
}

export function rcShearWall(i: RcShearWallParsed): RcShearWallResult {
  const fcPsi = i.fc_psi.value;
  const fyPsi = i.fy_psi.value;
  const lambda = i.lambda;
  const b1 = beta1(fcPsi);
  const rootFcShearPsi = rootFcForShear(fcPsi);

  // 1. Geometry & classification
  const agIn2 = i.lw_in * i.h_in;
  const acvIn2 = agIn2;
  const sElasticIn3 = (i.h_in * i.lw_in * i.lw_in) / 6;
  const hwOverLw = i.hw_in / i.lw_in;
  // §11.5.4.4 uses signed axial stress in psi for net tension.
  const alphaC = i.pu_kip < 0 ? Math.max(0, 2 * (1 + (i.pu_kip * 1000) / (500 * agIn2))) : wallAlphaC(hwOverLw);
  const hStoryIn = i.h_story_in ?? null;
  const storySlenderness = hStoryIn !== null ? hStoryIn / i.h_in : null;

  // Web distributed reinforcement
  let rhoT: number;
  let sTIn: number | null;
  let transverseLabel: string | null;
  if (i.transverse_bars !== undefined) {
    const ab = bar(i.transverse_bars.bar_size).area;
    sTIn = i.transverse_bars.spacing_in;
    rhoT = (i.curtains * ab) / (i.h_in * sTIn);
    transverseLabel = `${i.curtains}x ${i.transverse_bars.bar_size}@${sTIn} in`;
  } else {
    rhoT = i.rho_t ?? 0;
    sTIn = i.s_t_in ?? null;
    transverseLabel = null;
  }

  let rhoL: number;
  let sLIn: number | null;
  let longitudinalLabel: string | null;
  if (i.longitudinal_bars !== undefined) {
    const ab = bar(i.longitudinal_bars.bar_size).area;
    sLIn = i.longitudinal_bars.spacing_in;
    rhoL = (i.curtains * ab) / (i.h_in * sLIn);
    longitudinalLabel = `${i.curtains}x ${i.longitudinal_bars.bar_size}@${sLIn} in`;
  } else {
    rhoL = i.rho_l ?? 0;
    sLIn = i.s_l_in ?? null;
    longitudinalLabel = null;
  }

  const rhoTOk = rhoT >= MIN_WALL_RHO - 1e-12;
  const rhoLOk = rhoL >= MIN_WALL_RHO - 1e-12;
  const squatRhoLOk = i.category === "special" && hwOverLw <= 2.0 ? rhoL >= rhoT - 1e-12 : true;

  const vuLb = i.vu_kip * 1000;
  let twoCurtainsRequired = false;
  let twoCurtainsReason: string | null = null;
  if (i.category === "special") {
    const shearTrigger = vuLb > 2 * acvIn2 * lambda * rootFcShearPsi;
    const aspectTrigger = hwOverLw >= 2.0;
    twoCurtainsRequired = shearTrigger || aspectTrigger;
    if (shearTrigger && aspectTrigger) {
      twoCurtainsReason = "Vu > 2·Acv·λ·√f'c and hw/lw >= 2.0 (§18.10.2.2)";
    } else if (shearTrigger) {
      twoCurtainsReason = "Vu > 2·Acv·λ·√f'c (§18.10.2.2)";
    } else if (aspectTrigger) {
      twoCurtainsReason = "hw/lw >= 2.0 (§18.10.2.2)";
    }
  } else {
    if (i.h_in > 10) {
      twoCurtainsRequired = true;
      twoCurtainsReason = "wall thickness h > 10 in (§11.7.2.3)";
    }
  }
  const curtainsOk = !twoCurtainsRequired || i.curtains >= 2;

  const sMaxIn = i.category === "special" ? MAX_SPECIAL_WALL_SPACING_IN : Math.min(3 * i.h_in, 18);
  const spacingTOk = sTIn !== null ? sTIn <= sMaxIn + 1e-9 : null;
  const spacingLOk = sLIn !== null ? sLIn <= sMaxIn + 1e-9 : null;

  // Boundary steel and vertical steel totals
  let asBoundaryEachIn2 = 0;
  let boundaryBarsLabel: string | null = null;
  if (i.boundary_bars !== undefined) {
    asBoundaryEachIn2 = i.boundary_bars.count * bar(i.boundary_bars.bar_size).area;
    boundaryBarsLabel = `${i.boundary_bars.count}-${i.boundary_bars.bar_size} each end`;
  } else if (i.as_boundary_in2 !== undefined) {
    asBoundaryEachIn2 = i.as_boundary_in2;
  }

  const lbeIn = i.lbe_in;
  const coverIn = i.cover_in;
  const dtIn = i.lw_in - coverIn;
  const xBeC = lbeIn > 0 ? lbeIn / 2 : coverIn;
  const xBeT = i.lw_in - xBeC;
  const webX1 = lbeIn > 0 ? lbeIn : 0;
  const webX2 = lbeIn > 0 ? i.lw_in - lbeIn : i.lw_in;
  const webDensityIn2PerIn = rhoL * i.h_in;
  const asWebVertIn2 = webDensityIn2PerIn * Math.max(0, webX2 - webX1);
  const asTotalVertIn2 = 2 * asBoundaryEachIn2 + asWebVertIn2;

  // 2. In-plane shear strength (§11.5.4 / §18.10.4)
  const vnConcreteKip = (acvIn2 * alphaC * lambda * rootFcShearPsi) / 1000;
  const vnSteelKip = (acvIn2 * rhoT * fyPsi) / 1000;
  const vnRawKip = vnConcreteKip + vnSteelKip;
  const vnMaxSingleKip = ((i.category === "ordinary" ? 8 : 10) * acvIn2 * rootFcShearPsi) / 1000;
  const vnMaxGroupKip = (8 * acvIn2 * rootFcShearPsi) / 1000;
  const vnMaxGoverningKip = i.shear_cap_mode === "wall_group" ? vnMaxGroupKip : vnMaxSingleKip;
  const vnCapped = vnRawKip > vnMaxGoverningKip + 1e-9;
  const vnKip = Math.min(vnRawKip, vnMaxGoverningKip);

  let phiShear: number;
  let phiShearBasis: string;
  if (i.category === "ordinary") {
    phiShear = PHI_SHEAR;
    phiShearBasis = "Ordinary structural wall (Table 21.2.1)";
  } else if (i.flexure_controlled_shear) {
    phiShear = PHI_SHEAR;
    phiShearBasis = "Special wall, flexure-controlled override (§21.2.4.1 exception)";
  } else {
    phiShear = PHI_SHEAR_SPECIAL_CONTROLLED;
    phiShearBasis = "Special wall, shear-controlled default (§21.2.4.1)";
  }
  const phiVnKip = phiShear * vnKip;
  const shearUtilization = phiVnKip > 0 ? i.vu_kip / phiVnKip : i.vu_kip > 0 ? Number.POSITIVE_INFINITY : 0;
  const shearOk = i.vu_kip <= phiVnKip + 1e-9;

  // 3. In-plane axial-flexural P-M check (§11.5.2 / §22.2 / §22.4)
  const p0Kip = (0.85 * fcPsi * (agIn2 - asTotalVertIn2) + asTotalVertIn2 * fyPsi) / 1000;
  const phiPnMaxKip = PHI_COMPRESSION_TIED * 0.8 * p0Kip;
  const phiPnTensionKip = -PHI_FLEXURE_TC * ((asTotalVertIn2 * fyPsi) / 1000);
  const axialOk = i.pu_kip <= phiPnMaxKip + 1e-9 && i.pu_kip >= phiPnTensionKip - 1e-9;

  const solved = solveNeutralAxis(
    i.pu_kip * 1000,
    i.lw_in,
    i.h_in,
    fcPsi,
    fyPsi,
    b1,
    asBoundaryEachIn2,
    xBeC,
    xBeT,
    webX1,
    webX2,
    webDensityIn2PerIn,
    asTotalVertIn2,
  );
  const cIn = solved.cIn;
  const aIn = solved.aIn;
  const epsTy = fyPsi / ES_PSI;
  const epsTensionControlledLimit = epsTy + 0.003;
  const epsT = cIn > 0 ? (EPS_CU * (dtIn - cIn)) / cIn : 1.0; // cap sentinel if c = 0
  const phiFlexure = phiTied(epsT, fyPsi);
  const ductilityClass: RcShearWallDuctilityClass =
    epsT >= epsTensionControlledLimit - 1e-9
      ? "tension_controlled"
      : epsT > epsTy + 1e-9
        ? "transition"
        : "compression_controlled";
  const mnKipFt = solved.outOfNominalRange ? 0 : solved.mnLbIn / 12_000;
  const phiMnKipFt = phiFlexure * mnKipFt;
  const flexureUtilization = phiMnKipFt > 0 ? i.mu_kip_ft / phiMnKipFt : i.mu_kip_ft === 0 ? 0 : null;
  const flexureOk = axialOk && i.mu_kip_ft <= phiMnKipFt + 1e-9;

  // 4. Special Boundary Element (SBE) trigger check (§18.10.6.2 & §18.10.6.3)
  const sigmaMaxPsi = (i.pu_kip * 1000) / agIn2 + (i.mu_kip_ft * 12_000) / sElasticIn3;
  const sbeStressLimitPsi = 0.2 * fcPsi;
  const sbeStressRatio = sigmaMaxPsi / sbeStressLimitPsi;
  const sbeStressTriggered = sigmaMaxPsi > sbeStressLimitPsi + 1e-9;

  const deltaUOverHw = i.delta_u_over_hw ?? null;
  const sbeDisplacementApplicable = i.category === "special" && hwOverLw >= 2.0 && deltaUOverHw !== null;
  const cLimitIn = deltaUOverHw !== null ? i.lw_in / (600 * Math.max(1.5 * deltaUOverHw, 0.005)) : null;
  const sbeDisplacementTriggered = cLimitIn !== null ? cIn >= cLimitIn - 1e-9 : null;

  let sbeMethod: RcShearWallSbeMethod;
  let sbeStatus: RcShearWallSbeStatus;
  if (i.category === "ordinary") {
    sbeMethod = "not_applicable";
    sbeStatus = "not_applicable";
  } else if (sbeDisplacementApplicable && sbeDisplacementTriggered !== null) {
    sbeMethod = "displacement_18_10_6_2";
    sbeStatus = sbeDisplacementTriggered ? "required" : "not_required";
  } else {
    sbeMethod = "stress_18_10_6_3";
    sbeStatus = sbeStressTriggered ? "required" : "not_required";
  }

  const lbeReqIn = sbeStatus === "required" ? Math.max(cIn - 0.1 * i.lw_in, cIn / 2) : null;
  const sbeLengthOk = lbeReqIn === null ? true : lbeIn >= lbeReqIn - 1e-9;

  // 5. Base construction-joint shear friction / sliding check (§22.9)
  const avfIn2 = asTotalVertIn2;
  const clampingKip = Math.max((avfIn2 * Math.min(fyPsi, 60_000)) / 1000 + i.pu_kip, 0);
  const vnSlidingRawKip = i.friction_mu * lambda * clampingKip;
  const vnSlidingMaxKip =
    lambda === 1 && i.friction_mu >= 1.0
      ? (Math.min(0.2 * fcPsi, 480 + 0.08 * fcPsi, 1600) * acvIn2) / 1000
      : (Math.min(0.2 * fcPsi, 800) * acvIn2) / 1000;
  const vnSlidingKip = Math.min(vnSlidingRawKip, vnSlidingMaxKip);
  const phiSliding = PHI_SHEAR;
  const phiVnSlidingKip = phiSliding * vnSlidingKip;
  const slidingUtilization = phiVnSlidingKip > 0 ? i.vu_kip / phiVnSlidingKip : i.vu_kip === 0 ? 0 : null;
  const slidingOk = !i.check_sliding || i.vu_kip <= phiVnSlidingKip + 1e-9;

  // Governing status
  const failedChecks: string[] = [];
  if (!rhoTOk) failedChecks.push("min_rho_t");
  if (!rhoLOk) failedChecks.push("min_rho_l");
  if (!squatRhoLOk) failedChecks.push("squat_rho_l");
  if (!curtainsOk) failedChecks.push("curtains");
  if (spacingTOk === false) failedChecks.push("spacing_t");
  if (spacingLOk === false) failedChecks.push("spacing_l");
  if (!shearOk) failedChecks.push("shear");
  if (!axialOk) failedChecks.push("axial");
  if (!flexureOk) failedChecks.push("flexure");
  if (!sbeLengthOk) failedChecks.push("sbe_length");
  if (i.check_sliding && !slidingOk) failedChecks.push("sliding");
  const shearDemandConfirmed = i.category === "ordinary" || i.vu_amplified === true;
  const status: RcShearWallStatus = failedChecks.length ? "FAIL" : shearDemandConfirmed ? "PASS" : "NOT CHECKED";

  const outputs: Record<string, RcShearWallOutputItem> = {
    hw_over_lw: { value: roundTo(hwOverLw, 3), unit: "1", basis: "ACI 318-19 §11.5.4.3 / §18.10.4.1" },
    alpha_c: { value: roundTo(alphaC, 3), unit: "1", basis: "ACI 318-19 §11.5.4.3 / §18.10.4.1" },
    acv_in2: { value: roundTo(acvIn2, 2), unit: "in2", basis: "lw × h" },
    rho_t: { value: roundTo(rhoT, 5), unit: "1", basis: "ACI 318-19 §11.6.2 / §18.10.2.1" },
    rho_l: { value: roundTo(rhoL, 5), unit: "1", basis: "ACI 318-19 §11.6.2 / §18.10.2.1" },
    as_total_vert_in2: { value: roundTo(asTotalVertIn2, 3), unit: "in2", basis: "2·As,be + As,web" },
    vn_kip: { value: roundTo(vnKip, 2), unit: "kip", basis: "ACI 318-19 §11.5.4.3 / §18.10.4.1 & §18.10.4.4" },
    phi_v: { value: roundTo(phiShear, 2), unit: "1", basis: phiShearBasis },
    phi_vn_kip: { value: roundTo(phiVnKip, 2), unit: "kip", basis: "φv · Vn" },
    shear_utilization: { value: roundTo(shearUtilization, 3), unit: "ratio", basis: "Vu / (φv · Vn)" },
    c_in: { value: roundTo(cIn, 3), unit: "in", basis: "Strain compatibility at Pu (ACI 318-19 §22.2)" },
    eps_t: { value: roundTo(epsT, 5), unit: "1", basis: "εcu · (dt − c) / c" },
    phi_f: { value: roundTo(phiFlexure, 4), unit: "1", basis: "ACI 318-19 Table 21.2.2" },
    mn_kip_ft: { value: roundTo(mnKipFt, 2), unit: "kip.ft", basis: "ACI 318-19 §11.5.2 / §22.2 / §22.4" },
    phi_mn_kip_ft: { value: roundTo(phiMnKipFt, 2), unit: "kip.ft", basis: "φf · Mn" },
    flexure_utilization: {
      value: flexureUtilization !== null ? roundTo(flexureUtilization, 3) : null,
      unit: flexureUtilization !== null ? "ratio" : null,
      basis: "Mu / (φf · Mn)",
    },
    sigma_max_psi: { value: roundTo(sigmaMaxPsi, 2), unit: "psi", basis: "ACI 318-19 §18.10.6.3 (Pu/Ag + Mu/S)" },
    c_limit_in: {
      value: cLimitIn !== null ? roundTo(cLimitIn, 3) : null,
      unit: cLimitIn !== null ? "in" : null,
      basis: "ACI 318-19 §18.10.6.2",
    },
    sbe_status: { value: sbeStatus, unit: null, basis: "ACI 318-19 §18.10.6.2 / §18.10.6.3" },
    lbe_req_in: {
      value: lbeReqIn !== null ? roundTo(lbeReqIn, 2) : null,
      unit: lbeReqIn !== null ? "in" : null,
      basis: "ACI 318-19 §18.10.6.4(a)",
    },
    phi_vn_sliding_kip: { value: roundTo(phiVnSlidingKip, 2), unit: "kip", basis: "ACI 318-19 §22.9" },
    sliding_utilization: {
      value: slidingUtilization !== null ? roundTo(slidingUtilization, 3) : null,
      unit: slidingUtilization !== null ? "ratio" : null,
      basis: "Vu / φVn,sliding",
    },
    status: { value: status, unit: null, basis: "Governing ACI 318-19 shear wall check" },
  };

  return {
    status,
    failedChecks,
    category: i.category,
    lwIn: i.lw_in,
    hIn: i.h_in,
    hwIn: i.hw_in,
    hStoryIn,
    storySlenderness,
    agIn2,
    acvIn2,
    sElasticIn3,
    hwOverLw,
    alphaC,
    fcPsi,
    fyPsi,
    lambda,
    beta1: b1,
    rootFcShearPsi,
    curtains: i.curtains,
    twoCurtainsRequired,
    twoCurtainsReason,
    curtainsOk,
    rhoT,
    rhoL,
    rhoMin: MIN_WALL_RHO,
    rhoTOk,
    rhoLOk,
    squatRhoLOk,
    transverseLabel,
    longitudinalLabel,
    sTIn,
    sLIn,
    sMaxIn,
    spacingTOk,
    spacingLOk,
    lbeIn,
    coverIn,
    dtIn,
    asBoundaryEachIn2,
    boundaryBarsLabel,
    asWebVertIn2,
    asTotalVertIn2,
    shearCapMode: i.shear_cap_mode,
    vnConcreteKip,
    vnSteelKip,
    vnRawKip,
    vnMaxSingleKip,
    vnMaxGroupKip,
    vnMaxGoverningKip,
    vnCapped,
    vnKip,
    phiShear,
    phiShearBasis,
    phiVnKip,
    vuKip: i.vu_kip,
    shearDemandConfirmed,
    shearUtilization,
    shearOk,
    puKip: i.pu_kip,
    muKipFt: i.mu_kip_ft,
    p0Kip,
    phiPnMaxKip,
    phiPnTensionKip,
    axialOk,
    cIn,
    aIn,
    epsT,
    epsTy,
    epsTensionControlledLimit,
    ductilityClass,
    phiFlexure,
    mnKipFt,
    phiMnKipFt,
    flexureUtilization,
    flexureOk,
    sigmaMaxPsi,
    sbeStressLimitPsi,
    sbeStressRatio,
    sbeStressTriggered,
    deltaUOverHw,
    sbeDisplacementApplicable,
    cLimitIn,
    sbeDisplacementTriggered,
    sbeMethod,
    sbeStatus,
    lbeReqIn,
    sbeLengthOk,
    checkSliding: i.check_sliding,
    frictionMu: i.friction_mu,
    avfIn2,
    clampingKip,
    vnSlidingRawKip,
    vnSlidingMaxKip,
    vnSlidingKip,
    phiSliding,
    phiVnSlidingKip,
    slidingUtilization,
    slidingOk,
    outputs,
  };
}

type Output = CalcOutput<RcShearWallResult>;

export function runRcShearWall(i: RcShearWallParsed): Output {
  const r = rcShearWall(i);
  const fcCite = givenCite("f'c", i.fc_psi, "design_criteria");
  const fyCite = givenCite("fy", i.fy_psi, "design_criteria");

  const values: CalcValueRow[] = [
    { key: "category", label: "Wall seismic detailing category", value: r.category, unit: null, cite: [CITE_ALPHA_C] },
    { key: "hw_over_lw", label: "Wall aspect ratio hw / lw", value: roundTo(r.hwOverLw, 3), unit: "1", cite: [CITE_ALPHA_C] },
    { key: "alpha_c", label: "Wall shear coefficient αc", value: roundTo(r.alphaC, 3), unit: "1", cite: [CITE_ALPHA_C] },
    { key: "acv_in2", label: "Wall shear area Acv = lw × h", value: roundTo(r.acvIn2, 2), unit: "in2", cite: [CITE_SHEAR_VN] },
    { key: "beta1", label: "Stress block factor β1", value: roundTo(r.beta1, 4), unit: "1", cite: [CITE_BETA1, fcCite] },
    {
      key: "rho_t",
      label: "Transverse (horizontal) web steel ratio ρt",
      value: roundTo(r.rhoT, 5),
      unit: "1",
      cite: r.transverseLabel ? [CITE_MIN_REINF, CITE_REBAR_TABLE] : [CITE_MIN_REINF],
    },
    {
      key: "rho_l",
      label: "Longitudinal (vertical) web steel ratio ρl",
      value: roundTo(r.rhoL, 5),
      unit: "1",
      cite: r.longitudinalLabel ? [CITE_MIN_REINF, CITE_REBAR_TABLE] : [CITE_MIN_REINF],
    },
    { key: "as_total_vert_in2", label: "Total vertical steel area As,total", value: roundTo(r.asTotalVertIn2, 3), unit: "in2", cite: [CITE_FLEXURE] },
    { key: "vn_raw_kip", label: "Uncapped nominal shear strength Vn,raw", value: roundTo(r.vnRawKip, 2), unit: "kip", cite: [CITE_SHEAR_VN, CITE_ROOT_FC, fcCite, fyCite] },
    { key: "vn_max_single_kip", label: "Single-wall shear cap (8 ordinary, 10 special)·Acv·√f'c", value: roundTo(r.vnMaxSingleKip, 2), unit: "kip", cite: [CITE_SHEAR_CAP, CITE_ROOT_FC, fcCite] },
    { key: "vn_max_group_kip", label: "Wall-group shear cap 8·Acv·√f'c", value: roundTo(r.vnMaxGroupKip, 2), unit: "kip", cite: [CITE_SHEAR_CAP, CITE_ROOT_FC, fcCite] },
    { key: "vn_kip", label: "Nominal in-plane shear strength Vn", value: roundTo(r.vnKip, 2), unit: "kip", cite: [CITE_SHEAR_VN, CITE_SHEAR_CAP] },
    { key: "phi_v", label: "Shear strength reduction factor φv", value: roundTo(r.phiShear, 2), unit: "1", cite: [CITE_PHI_SHEAR] },
    { key: "phi_vn_kip", label: "Design in-plane shear strength φv·Vn", value: roundTo(r.phiVnKip, 2), unit: "kip", cite: [CITE_SHEAR_VN, CITE_PHI_SHEAR] },
    { key: "shear_utilization", label: "In-plane shear utilization Vu / (φv·Vn)", value: roundTo(r.shearUtilization, 3), unit: "ratio", cite: [CITE_GIVEN_DEMAND, CITE_PHI_SHEAR] },
    { key: "phi_pn_max_kip", label: "Maximum design axial compression φPn,max", value: roundTo(r.phiPnMaxKip, 2), unit: "kip", cite: [CITE_PN_MAX, fcCite, fyCite] },
    { key: "c_in", label: "Neutral axis depth c at Pu", value: roundTo(r.cIn, 3), unit: "in", cite: [CITE_FLEXURE, CITE_BETA1] },
    { key: "a_in", label: "Equivalent stress block depth a", value: roundTo(r.aIn, 3), unit: "in", cite: [CITE_FLEXURE, CITE_BETA1] },
    { key: "eps_t", label: "Net tensile strain εt", value: roundTo(r.epsT, 5), unit: "1", cite: [CITE_FLEXURE, CITE_PHI_FLEX] },
    { key: "ductility_class", label: "Flexural ductility classification", value: r.ductilityClass, unit: null, cite: [CITE_PHI_FLEX] },
    { key: "phi_f", label: "Flexural strength reduction factor φf", value: roundTo(r.phiFlexure, 4), unit: "1", cite: [CITE_PHI_FLEX] },
    { key: "mn_kip_ft", label: "Nominal flexural strength Mn at Pu", value: roundTo(r.mnKipFt, 2), unit: "kip.ft", cite: [CITE_FLEXURE, fcCite, fyCite] },
    { key: "phi_mn_kip_ft", label: "Design flexural strength φf·Mn at Pu", value: roundTo(r.phiMnKipFt, 2), unit: "kip.ft", cite: [CITE_FLEXURE, CITE_PHI_FLEX] },
    {
      key: "flexure_utilization",
      label: "Flexural utilization Mu / (φf·Mn)",
      value: r.flexureUtilization !== null ? roundTo(r.flexureUtilization, 3) : null,
      unit: r.flexureUtilization !== null ? "ratio" : null,
      cite: [CITE_GIVEN_DEMAND, CITE_PHI_FLEX],
    },
    { key: "sigma_max_psi", label: "Extreme fiber compressive stress σmax", value: roundTo(r.sigmaMaxPsi, 2), unit: "psi", cite: [CITE_SBE_STRESS, CITE_GIVEN_DEMAND] },
    { key: "sbe_stress_limit_psi", label: "SBE stress threshold 0.2·f'c", value: roundTo(r.sbeStressLimitPsi, 2), unit: "psi", cite: [CITE_SBE_STRESS, fcCite] },
    {
      key: "c_limit_in",
      label: "SBE displacement neutral-axis limit c_limit",
      value: r.cLimitIn !== null ? roundTo(r.cLimitIn, 3) : null,
      unit: r.cLimitIn !== null ? "in" : null,
      cite: [CITE_SBE_DISP],
    },
    { key: "sbe_status", label: "Special Boundary Element status", value: r.sbeStatus, unit: null, cite: [CITE_SBE_DISP, CITE_SBE_STRESS] },
    {
      key: "lbe_req_in",
      label: "Required SBE length lbe,req",
      value: r.lbeReqIn !== null ? roundTo(r.lbeReqIn, 2) : null,
      unit: r.lbeReqIn !== null ? "in" : null,
      cite: [CITE_SBE_LENGTH],
    },
    { key: "phi_vn_sliding_kip", label: "Design base sliding strength φVn,sliding", value: roundTo(r.phiVnSlidingKip, 2), unit: "kip", cite: [CITE_SLIDING, fyCite] },
    {
      key: "sliding_utilization",
      label: "Base sliding utilization Vu / φVn,sliding",
      value: r.slidingUtilization !== null ? roundTo(r.slidingUtilization, 3) : null,
      unit: r.slidingUtilization !== null ? "ratio" : null,
      cite: [CITE_SLIDING, CITE_GIVEN_DEMAND],
    },
    { key: "status", label: "Governing shear wall status", value: r.status, unit: null, cite: [CITE_SHEAR_VN, CITE_FLEXURE, CITE_SBE_DISP, CITE_SLIDING] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Wall geometry & classification",
      detail: `${r.category} shear wall lw = ${r.lwIn} in, h = ${r.hIn} in, hw = ${r.hwIn} in (hw/lw = ${roundTo(r.hwOverLw, 3)} → αc = ${roundTo(r.alphaC, 3)}); Acv = Ag = ${roundTo(r.acvIn2, 1)} in², S = ${roundTo(r.sElasticIn3, 0)} in³; f'c = ${r.fcPsi} psi (β1 = ${roundTo(r.beta1, 3)}), fy = ${r.fyPsi} psi, λ = ${r.lambda}`,
      cite: [CITE_ALPHA_C, CITE_BETA1, fcCite, fyCite],
    },
    {
      label: "Minimum distributed reinforcement & curtains",
      detail: `ρt = ${roundTo(r.rhoT, 5)} (${r.transverseLabel ?? "explicit"}), ρl = ${roundTo(r.rhoL, 5)} (${r.longitudinalLabel ?? "explicit"}) vs min ${r.rhoMin}; curtains = ${r.curtains} (${r.twoCurtainsRequired ? `2 required: ${r.twoCurtainsReason}` : "1 or 2 permitted"}); smax = ${r.sMaxIn} in (st = ${r.sTIn ?? "not given"}, sl = ${r.sLIn ?? "not given"})`,
      cite: [CITE_MIN_REINF, CITE_CURTAINS],
    },
    {
      label: "In-plane shear strength",
      detail: `Vn,raw = Acv·(αc·λ·√f'c + ρt·fy) = ${roundTo(r.vnConcreteKip, 2)} + ${roundTo(r.vnSteelKip, 2)} = ${roundTo(r.vnRawKip, 2)} kip; cap (${r.shearCapMode}) = ${roundTo(r.vnMaxGoverningKip, 2)} kip (single = ${roundTo(r.vnMaxSingleKip, 2)}, group = ${roundTo(r.vnMaxGroupKip, 2)}) → Vn = ${roundTo(r.vnKip, 2)} kip; φv = ${r.phiShear} (${r.phiShearBasis}) → φv·Vn = ${roundTo(r.phiVnKip, 2)} kip vs Vu = ${r.vuKip} kip (D/C = ${roundTo(r.shearUtilization, 3)})`,
      cite: [CITE_SHEAR_VN, CITE_SHEAR_CAP, CITE_PHI_SHEAR],
    },
    {
      label: "In-plane axial-flexural (P-M) interaction",
      detail: `Pu = ${r.puKip} kip (bounds: ${roundTo(r.phiPnTensionKip, 1)} to ${roundTo(r.phiPnMaxKip, 1)} kip); As,be = ${roundTo(r.asBoundaryEachIn2, 3)} in²/end (lbe = ${r.lbeIn} in), As,web = ${roundTo(r.asWebVertIn2, 3)} in², As,total = ${roundTo(r.asTotalVertIn2, 3)} in²; equilibrium c = ${roundTo(r.cIn, 3)} in, a = ${roundTo(r.aIn, 3)} in, dt = ${roundTo(r.dtIn, 2)} in → εt = ${roundTo(r.epsT, 5)} (${r.ductilityClass}, φf = ${roundTo(r.phiFlexure, 4)}); Mn = ${roundTo(r.mnKipFt, 2)} kip·ft, φf·Mn = ${roundTo(r.phiMnKipFt, 2)} kip·ft vs Mu = ${r.muKipFt} kip·ft (D/C = ${r.flexureUtilization !== null ? roundTo(r.flexureUtilization, 3) : "exceeds capacity"})`,
      cite: [CITE_FLEXURE, CITE_PHI_FLEX, CITE_PN_MAX],
    },
    {
      label: "Special Boundary Element (SBE) trigger",
      detail:
        r.category === "ordinary"
          ? `Ordinary wall — SBE requirements do not apply (elastic extreme fiber stress σmax = ${roundTo(r.sigmaMaxPsi, 1)} psi vs 0.2·f'c = ${roundTo(r.sbeStressLimitPsi, 1)} psi reported for reference)`
          : `Stress check (§18.10.6.3): σmax = ${roundTo(r.sigmaMaxPsi, 1)} psi vs 0.2·f'c = ${roundTo(r.sbeStressLimitPsi, 1)} psi (${r.sbeStressTriggered ? "exceeds" : "within"}). ${
              r.cLimitIn !== null
                ? `Displacement check (§18.10.6.2, δu/hw = ${r.deltaUOverHw}): c = ${roundTo(r.cIn, 2)} in vs c_limit = ${roundTo(r.cLimitIn, 2)} in (${r.sbeDisplacementTriggered ? "exceeds" : "within"}). `
                : "No δu/hw given (stress method governs). "
            }Governing (${r.sbeMethod}): ${r.sbeStatus}${r.lbeReqIn !== null ? `; lbe,req = max(c − 0.1·lw, c/2) = ${roundTo(r.lbeReqIn, 2)} in vs provided lbe = ${r.lbeIn} in` : ""}`,
      cite: [CITE_SBE_DISP, CITE_SBE_STRESS, CITE_SBE_LENGTH],
    },
    {
      label: "Base construction-joint sliding (§22.9)",
      detail: `μ = ${r.frictionMu}, λ = ${r.lambda}, Avf = ${roundTo(r.asTotalVertIn2, 3)} in², clamping = max(Avf·min(fy, 60 ksi) + Pu, 0) = ${roundTo(r.clampingKip, 2)} kip → Vn,sf = min(${roundTo(r.vnSlidingRawKip, 2)}, cap ${roundTo(r.vnSlidingMaxKip, 2)}) = ${roundTo(r.vnSlidingKip, 2)} kip; φVn,sliding = ${roundTo(r.phiVnSlidingKip, 2)} kip vs Vu = ${r.vuKip} kip (D/C = ${r.slidingUtilization !== null ? roundTo(r.slidingUtilization, 3) : "exceeds capacity"})`,
      cite: [CITE_SLIDING],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (!r.rhoTOk) {
    issues.push({
      severity: "error",
      message: `Minimum transverse reinforcement FAIL: ρt = ${roundTo(r.rhoT, 5)} is below ${r.rhoMin} (ACI 318-19 §11.6.2 / §18.10.2.1).`,
      cite: [CITE_MIN_REINF],
    });
  }
  if (!r.rhoLOk) {
    issues.push({
      severity: "error",
      message: `Minimum longitudinal reinforcement FAIL: ρl = ${roundTo(r.rhoL, 5)} is below ${r.rhoMin} (ACI 318-19 §11.6.2 / §18.10.2.1).`,
      cite: [CITE_MIN_REINF],
    });
  }
  if (!r.squatRhoLOk) {
    issues.push({
      severity: "error",
      message: `Squat special wall longitudinal steel FAIL (ACI 318-19 §18.10.4.3): hw/lw = ${roundTo(r.hwOverLw, 3)} ≤ 2.0 requires ρl (${roundTo(r.rhoL, 5)}) ≥ ρt (${roundTo(r.rhoT, 5)}).`,
      cite: [CITE_SQUAT_RHOL],
    });
  }
  if (!r.curtainsOk) {
    issues.push({
      severity: "error",
      message: `Two curtains required FAIL: ${r.twoCurtainsReason}, but only ${r.curtains} curtain provided.`,
      cite: [CITE_CURTAINS],
    });
  }
  if (!r.shearDemandConfirmed) {
    issues.push(notChecked("Special wall demand must include ACI 318-19 §18.10.3 amplification. Enter Ve in vu_kip and confirm with vu_amplified."));
  }
  if (r.spacingTOk === false) {
    issues.push({
      severity: "error",
      message: `Transverse bar spacing FAIL: st = ${r.sTIn} in exceeds smax = ${r.sMaxIn} in.`,
      cite: [CITE_MIN_REINF],
    });
  }
  if (r.spacingLOk === false) {
    issues.push({
      severity: "error",
      message: `Longitudinal bar spacing FAIL: sl = ${r.sLIn} in exceeds smax = ${r.sMaxIn} in.`,
      cite: [CITE_MIN_REINF],
    });
  }
  if (r.spacingTOk === null || r.spacingLOk === null) {
    const missing = [r.spacingTOk === null ? "s_t_in" : null, r.spacingLOk === null ? "s_l_in" : null].filter(Boolean).join(" and ");
    issues.push(notChecked(`Web bar spacing limit (<= ${r.sMaxIn} in) not verified because ${missing} was omitted; pass spacing or use transverse_bars/longitudinal_bars.`));
  }
  if (r.vnCapped) {
    issues.push({
      severity: "warning",
      message: `Nominal shear strength Vn,raw = ${roundTo(r.vnRawKip, 2)} kip exceeds the ${r.shearCapMode} upper limit (${roundTo(r.vnMaxGoverningKip, 2)} kip) and is capped per ACI 318-19 §11.5.4.2 / §18.10.4.4.`,
      cite: [CITE_SHEAR_CAP],
    });
  }
  if (!r.shearOk) {
    issues.push({
      severity: "error",
      message: `In-plane shear strength FAIL: factored shear Vu = ${roundTo(r.vuKip, 2)} kip exceeds φv·Vn = ${roundTo(r.phiVnKip, 2)} kip (D/C = ${roundTo(r.shearUtilization, 3)}, φv = ${r.phiShear}).`,
      cite: [CITE_SHEAR_VN, CITE_PHI_SHEAR],
    });
  }
  if (!r.axialOk) {
    issues.push({
      severity: "error",
      message: `Axial strength FAIL: factored axial load Pu = ${roundTo(r.puKip, 2)} kip is outside design axial bounds [${roundTo(r.phiPnTensionKip, 2)}, ${roundTo(r.phiPnMaxKip, 2)}] kip.`,
      cite: [CITE_PN_MAX],
    });
  }
  if (!r.flexureOk) {
    issues.push({
      severity: "error",
      message: `In-plane flexural strength FAIL: factored moment Mu = ${roundTo(r.muKipFt, 2)} kip·ft exceeds φf·Mn = ${roundTo(r.phiMnKipFt, 2)} kip·ft at Pu = ${roundTo(r.puKip, 2)} kip.`,
      cite: [CITE_FLEXURE, CITE_PHI_FLEX],
    });
  }
  if (r.sbeStatus === "required") {
    if (!r.sbeLengthOk) {
      issues.push({
        severity: "error",
        message: `Special Boundary Element length FAIL (ACI 318-19 §18.10.6.4(a)): SBE is required with lbe,req = ${roundTo(r.lbeReqIn ?? 0, 2)} in, exceeding provided lbe = ${r.lbeIn} in.`,
        cite: [CITE_SBE_LENGTH],
      });
    } else {
      issues.push({
        severity: "warning",
        message: `Special Boundary Elements REQUIRED (${r.sbeMethod}): provided lbe = ${r.lbeIn} in >= lbe,req = ${roundTo(r.lbeReqIn ?? 0, 2)} in; detail transverse confinement hoops per ACI 318-19 §18.10.6.4(f).`,
        cite: [CITE_SBE_DISP, CITE_SBE_STRESS, CITE_SBE_LENGTH],
      });
    }
  }
  if (r.category === "special" && r.deltaUOverHw !== null && r.hwOverLw < 2.0) {
    issues.push({
      severity: "info",
      message: `δu/hw was provided, but hw/lw = ${roundTo(r.hwOverLw, 3)} < 2.0: ACI 318-19 §18.10.6.2 displacement method requires hw/lw ≥ 2.0, so §18.10.6.3 stress method governs SBE status.`,
      cite: [CITE_SBE_DISP, CITE_SBE_STRESS],
    });
  }
  if (r.checkSliding && !r.slidingOk) {
    issues.push({
      severity: "error",
      message: `Base sliding shear friction FAIL (ACI 318-19 §22.9): Vu = ${roundTo(r.vuKip, 2)} kip exceeds φVn,sliding = ${roundTo(r.phiVnSlidingKip, 2)} kip (μ = ${r.frictionMu}, clamping = ${roundTo(r.clampingKip, 2)} kip).`,
      cite: [CITE_SLIDING],
    });
  }
  if (Math.sqrt(r.fcPsi) > 100) {
    issues.push({
      severity: "info",
      message: `√f'c = ${roundTo(Math.sqrt(r.fcPsi), 2)} psi exceeds 100 psi and is capped at 100 psi for shear per ACI 318-19 §22.5.3.1.`,
      cite: [CITE_ROOT_FC],
    });
  }
  issues.push({ severity: "info", message: RC_SHEAR_WALL_SCOPE_NOTE, cite: [CITE_SHEAR_VN, CITE_FLEXURE] });
  issues.push({ severity: "info", message: RC_SHEAR_WALL_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const RC_SHEAR_WALL_EXAMPLE: RcShearWallInput = {
  mark: "SW-1",
  category: "special",
  vu_amplified: true,
  lw_in: 180,
  h_in: 12,
  hw_in: 420,
  h_story_in: 144,
  fc_psi: { value: 5000, source: "Project structural notes, normalweight concrete (example value)" },
  fy_psi: { value: 60000, source: "ASTM A706 Grade 60 reinforcing steel (example value)" },
  lambda: 1,
  curtains: 2,
  transverse_bars: { bar_size: "#4", spacing_in: 10 },
  longitudinal_bars: { bar_size: "#4", spacing_in: 10 },
  boundary_bars: { count: 6, bar_size: "#7" },
  lbe_in: 24,
  cover_in: 2,
  pu_kip: 450,
  vu_kip: 260,
  mu_kip_ft: 3200,
  delta_u_over_hw: 0.006,
  flexure_controlled_shear: true,
  shear_cap_mode: "single_wall",
  friction_mu: 1.0,
  check_sliding: true,
};

export const RC_SHEAR_WALL_CALC = defineCalc({
  id: RC_SHEAR_WALL_CALC_ID,
  version: RC_SHEAR_WALL_CALC_VERSION,
  domain: "struct",
  title: "ACI 318-19 RC structural shear wall design (Ch. 11 & §18.10)",
  summary:
    "Reinforced concrete ordinary (Chapter 11) and special (§18.10) structural shear wall design: aspect ratio αc, minimum distributed web steel & curtain limits, in-plane shear with 10/8·Acv·√f'c caps and §21.2.4.1 φv, exact strain-compatibility P-M axial-flexural strength (compression or tension/uplift), §18.10.6.2/§18.10.6.3 Special Boundary Element triggers, and §22.9 base sliding shear friction.",
  codeFamily: null,
  needsModel: false,
  input: rcShearWallInputSchema,
  example: RC_SHEAR_WALL_EXAMPLE,
  references: RC_SHEAR_WALL_REFERENCES,
  run: (input) => runRcShearWall(input),
});
