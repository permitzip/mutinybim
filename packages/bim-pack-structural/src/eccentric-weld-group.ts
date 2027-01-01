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
import { ECCENTRIC_WELD_GROUP_CALC_ID, ECCENTRIC_WELD_GROUP_CALC_VERSION } from "./eccentric-weld-group-id";
import { ECCENTRIC_WELD_GROUP_REFERENCES } from "./eccentric-weld-group-references";

/**
 * `struct.eccentric_weld_group`: AISC Steel Construction Manual (16th Ed.) Part 8
 * and AISC 360-22 §J2.4 eccentrically loaded fillet weld group analysis via the
 * Instantaneous Center of Rotation (ICR) method with directional strength increase
 * (Eq. J2-5) and Lesik & Kennedy (1990) nonlinear load-deformation compatibility,
 * reported alongside the conservative Elastic Vector Method baseline and optional
 * AISC Table J2.4 / §J2.2b / §J4.2 base metal checks.
 */

export { ECCENTRIC_WELD_GROUP_CALC_ID, ECCENTRIC_WELD_GROUP_CALC_VERSION } from "./eccentric-weld-group-id";

export const ECCENTRIC_WELD_GROUP_INPUTS_NOTE =
  "Inputs taken as given: weld configuration, fillet weld size D, electrode classification, factored or service load demand, load angle, eccentricities from the weld group centroid, and optional base metal properties are supplied by the engineer. Compare results with an independent check (four hand-worked reference cases are attached).";

export const ECCENTRIC_WELD_GROUP_SCOPE_NOTE =
  "In-plane eccentrically loaded fillet weld groups only (AISC 360-22 §J2.4 and AISC Manual 16th Ed. Part 8). Outside this check: out-of-plane eccentricity, plate bending/buckling or prying action, combined bolt-weld load sharing, fatigue (Appendix 3), seismic demand-critical welds (AISC 341), and long-weld beta reduction for end-loaded welds exceeding 100w (§J2.2b).";

export const WELD_PRESET_SHAPES = ["single_vertical", "two_vertical", "c_shape", "l_shape", "box"] as const;
export type WeldPresetShape = (typeof WELD_PRESET_SHAPES)[number];
export type WeldGroupShape = WeldPresetShape | "custom";

export const WELD_ELECTRODES = ["E70XX", "E80XX", "E90XX", "E100XX"] as const;
export type WeldElectrode = (typeof WELD_ELECTRODES)[number];

export const WELD_DESIGN_METHODS = ["LRFD", "ASD"] as const;
export type WeldDesignMethod = (typeof WELD_DESIGN_METHODS)[number];

export type EccentricWeldStatus = "pass" | "fail";
export type BaseMetalGoverningState = "shear_yielding" | "shear_rupture";

export const ELECTRODE_FEXX_KSI: Readonly<Record<WeldElectrode, number>> = {
  E70XX: 70,
  E80XX: 80,
  E90XX: 90,
  E100XX: 100,
};

export const PHI_FILLET_WELD = 0.75;
export const OMEGA_FILLET_WELD = 2.0;
export const PHI_BM_SHEAR_YIELD = 1.0;
export const OMEGA_BM_SHEAR_YIELD = 1.5;
export const PHI_BM_SHEAR_RUPTURE = 0.75;
export const OMEGA_BM_SHEAR_RUPTURE = 2.0;

export const weldSegmentSchema = z
  .object({
    x1_in: z.number().finite().min(-1000).max(1000),
    y1_in: z.number().finite().min(-1000).max(1000),
    x2_in: z.number().finite().min(-1000).max(1000),
    y2_in: z.number().finite().min(-1000).max(1000),
  })
  .strict()
  .superRefine((seg, ctx) => {
    const len = Math.hypot(seg.x2_in - seg.x1_in, seg.y2_in - seg.y1_in);
    if (len < 0.01) {
      ctx.addIssue({
        code: "custom",
        path: ["x2_in"],
        message: "Each weld line segment must have length at least 0.01 in",
      });
    }
  });

export type WeldSegmentInput = z.output<typeof weldSegmentSchema>;

export const baseMetalSchema = z
  .object({
    /** Thinner joined part thickness t_min, in (used for Table J2.4, §J2.2b, and §J4.2). */
    t_min_in: z.number().finite().positive().max(24),
    /** Specified minimum tensile strength Fu of base metal, ksi. */
    fu_ksi: z.number().finite().min(30).max(150),
    /** Specified minimum yield strength Fy of base metal, ksi. */
    fy_ksi: z.number().finite().min(20).max(120),
    /** True if matched fillet welds exist on both faces of the same plate thickness t_min_in (halves effective shear plane per weld line). */
    double_sided: z.boolean().default(false),
  })
  .strict()
  .superRefine((bm, ctx) => {
    if (bm.fy_ksi > bm.fu_ksi) {
      ctx.addIssue({
        code: "custom",
        path: ["fy_ksi"],
        message: "Base metal yield strength fy_ksi cannot exceed tensile strength fu_ksi",
      });
    }
  });

export type WeldBaseMetalInput = z.input<typeof baseMetalSchema>;
export type WeldBaseMetalParsed = z.output<typeof baseMetalSchema>;

export const eccentricWeldGroupInputSchema = z
  .object({
    mark: z.string().trim().min(1).max(80).optional(),
    /** Preset AISC Manual Part 8 weld pattern or "custom" when supplying explicit `segments`. */
    shape: z.enum([...WELD_PRESET_SHAPES, "custom"]).optional(),
    /** Vertical leg length l, in (required for preset shapes). */
    l_in: z.number().finite().positive().max(600).optional(),
    /** Horizontal leg/return length or spacing k*l, in (required for two_vertical, c_shape, l_shape, and box). */
    kl_in: z.number().finite().positive().max(600).optional(),
    /** Arbitrary line segments in inches; mutually exclusive with preset shape + l_in/kl_in. */
    segments: z.array(weldSegmentSchema).min(1).max(32).optional(),
    /** Fillet weld leg size D in sixteenths of an inch (3 = 3/16 in through 16 = 1 in). */
    weld_size_sixteenths: z.number().int().min(3).max(16),
    /** Filler metal classification (E70XX through E100XX). */
    electrode: z.enum(WELD_ELECTRODES),
    /** Optional base metal thickness and material properties for Table J2.4, §J2.2b, and §J4.2 checks. */
    base_metal: baseMetalSchema.optional(),
    /** Applied load demand (factored Pu for LRFD or service Pa for ASD), kips. */
    pu_kips: z.number().finite().nonnegative().max(1_000_000),
    /** Load angle from vertical downward (0 deg = vertical downward, 0 to 90 deg), degrees. */
    load_angle_deg: z.number().finite().min(0).max(90).default(0),
    /** Horizontal eccentricity ex from the weld group centroid, in. */
    eccentricity_x_in: z.number().finite().min(-600).max(600),
    /** Vertical eccentricity ey from the weld group centroid, in (default 0). */
    eccentricity_y_in: z.number().finite().min(-600).max(600).default(0),
    /** Design basis: LRFD (phi = 0.75) or ASD (Omega = 2.00). */
    design_method: z.enum(WELD_DESIGN_METHODS).default("LRFD"),
  })
  .strict()
  .superRefine((i, ctx) => {
    const hasSegments = i.segments !== undefined;
    if (hasSegments) {
      if (i.shape !== undefined && i.shape !== "custom") {
        ctx.addIssue({
          code: "custom",
          path: ["shape"],
          message: `Omit shape or set shape to "custom" when supplying explicit segments`,
        });
      }
      if (i.l_in !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["l_in"],
          message: "Do not provide l_in when supplying explicit segments",
        });
      }
      if (i.kl_in !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["kl_in"],
          message: "Do not provide kl_in when supplying explicit segments",
        });
      }
      return;
    }

    if (i.shape === undefined || i.shape === "custom") {
      ctx.addIssue({
        code: "custom",
        path: ["shape"],
        message: "Provide a preset shape (single_vertical, two_vertical, c_shape, l_shape, box) with l_in, or supply custom segments",
      });
      return;
    }

    if (i.l_in === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["l_in"],
        message: `Preset shape "${i.shape}" requires l_in`,
      });
    }

    if (i.shape === "single_vertical") {
      if (i.kl_in !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["kl_in"],
          message: 'Preset shape "single_vertical" does not take kl_in',
        });
      }
    } else if (i.kl_in === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["kl_in"],
        message: `Preset shape "${i.shape}" requires kl_in`,
      });
    }
  });

export type EccentricWeldGroupInput = z.input<typeof eccentricWeldGroupInputSchema>;
export type EccentricWeldGroupParsed = z.output<typeof eccentricWeldGroupInputSchema>;

export interface EccentricWeldOutputItem<T extends number | string | boolean | null = number | string | boolean | null> {
  readonly value: T;
  readonly unit: string | null;
  readonly basis: string;
}

export interface EccentricWeldBaseMetalResult {
  readonly tMinIn: number;
  readonly tEffIn: number;
  readonly fuKsi: number;
  readonly fyKsi: number;
  readonly doubleSided: boolean;
  readonly minWeldSizeSixteenths: number;
  readonly minWeldSizeIn: number;
  readonly minWeldSizeOk: boolean;
  readonly maxWeldSizeIn: number;
  readonly maxWeldSizeOk: boolean;
  readonly availShearYieldKipIn: number;
  readonly availShearRuptureKipIn: number;
  readonly availShearKipIn: number;
  readonly governingState: BaseMetalGoverningState;
  readonly tMinFullWeldIn: number;
  readonly peakDemandKipIn: number;
  readonly shearUtilization: number;
  readonly shearOk: boolean;
}

export interface EccentricWeldGroupResult {
  readonly status: EccentricWeldStatus;
  readonly failedChecks: readonly string[];
  readonly shape: WeldGroupShape;
  readonly shapeLabel: string;
  readonly aiscTableRef: string | null;
  readonly designMethod: WeldDesignMethod;
  readonly factorSymbol: "phi" | "Omega";
  readonly resistanceFactor: number;
  readonly electrode: WeldElectrode;
  readonly fExxKsi: number;
  readonly c1Electrode: number;
  readonly weldSizeSixteenths: number;
  readonly weldSizeIn: number;
  readonly effectiveThroatIn: number;
  readonly segmentCount: number;
  readonly elementCount: number;
  readonly segments: readonly WeldSegmentInput[];
  readonly lIn: number | null;
  readonly klIn: number | null;
  readonly referenceLengthIn: number;
  readonly lTotalIn: number;
  readonly cgXIn: number;
  readonly cgYIn: number;
  readonly ixIn3: number;
  readonly iyIn3: number;
  readonly ipIn3: number;
  readonly puKips: number;
  readonly loadAngleDeg: number;
  readonly eccentricityXIn: number;
  readonly eccentricityYIn: number;
  readonly effectiveEccentricityIn: number;
  readonly isConcentric: boolean;
  readonly icXIn: number | null;
  readonly icYIn: number | null;
  readonly icR0In: number | null;
  readonly solverResidual: number;
  readonly solverIterations: number;
  readonly cIcr: number;
  readonly rnIcrKips: number;
  readonly phiRnIcrKips: number;
  readonly rnElasticKips: number;
  readonly phiRnElasticKips: number;
  readonly icrToElasticRatio: number;
  readonly fMaxKipIn: number;
  readonly elasticUtilization: number;
  readonly peakIcrElementDemandKipIn: number;
  readonly dReqExactSixteenths: number;
  readonly dReqSixteenths: number;
  readonly utilization: number;
  readonly weldCapacityOk: boolean;
  readonly baseMetal: EccentricWeldBaseMetalResult | null;
  readonly outputs: Readonly<Record<string, EccentricWeldOutputItem>>;
}

interface WeldElement {
  readonly x: number;
  readonly y: number;
  readonly ds: number;
  readonly ux: number;
  readonly uy: number;
}

interface IcEvaluation {
  readonly rx: number;
  readonly ry: number;
  readonly mic: number;
  readonly arm: number;
  readonly pForce: number;
  readonly fPerp: number;
  readonly pMoment: number;
  readonly maxElemQ: number;
  readonly residual: number;
}

function aisc360(clause: string, detail: string): CalcCitation {
  return {
    source: "code",
    code: "AISC 360-22",
    edition: "2022",
    clause,
    detail,
    text: `AISC 360-22 ${clause} (${detail})`,
  };
}

function aiscManual(clause: string, detail: string): CalcCitation {
  return {
    source: "code",
    code: "AISC Steel Construction Manual",
    edition: "16th Ed.",
    clause,
    detail,
    text: `AISC Steel Construction Manual 16th Ed. ${clause} (${detail})`,
  };
}

const CITE_J2_4 = aisc360("§J2.4 / Table J2.5", "available strength of fillet welds, φ = 0.75 (LRFD) / Ω = 2.00 (ASD)");
const CITE_EQ_J2_5 = aisc360("§J2.4 Eq. J2-5", "directional strength increase Fnw = 0.60·FEXX·(1.0 + 0.50·sin^1.5(θ))");
const CITE_ICR = aiscManual("Part 8 (ICR Method)", "Instantaneous Center of Rotation equilibrium with Lesik & Kennedy (1990) load-deformation curve");
const CITE_ELASTIC = aiscManual("Part 8 (Elastic Method)", "conservative elastic vector method baseline without directional strength increase");
const CITE_TABLE_J2_4 = aisc360("Table J2.4", "minimum size of fillet welds based on thinner part joined");
const CITE_J2_2B = aisc360("§J2.2b", "maximum size of fillet welds along edges of connected parts");
const CITE_J4_2 = aisc360("§J4.2", "base metal shear yielding (Eq. J4-3) and shear rupture (Eq. J4-4)");
const CITE_GIVEN: CalcCitation = {
  source: "design_criteria",
  code: "Calc inputs",
  edition: null,
  clause: "weld geometry, electrode, and applied demand as given",
  detail: "supplied by the engineer",
  text: "Weld geometry, filler metal, and applied load demand as given (calc inputs)",
};

function presetSegments(shape: WeldPresetShape, lIn: number, klIn: number | undefined): readonly WeldSegmentInput[] {
  const kl = klIn ?? 0;
  switch (shape) {
    case "single_vertical":
      return [{ x1_in: 0, y1_in: 0, x2_in: 0, y2_in: lIn }];
    case "two_vertical":
      return [
        { x1_in: 0, y1_in: 0, x2_in: 0, y2_in: lIn },
        { x1_in: kl, y1_in: 0, x2_in: kl, y2_in: lIn },
      ];
    case "c_shape":
      return [
        { x1_in: 0, y1_in: 0, x2_in: 0, y2_in: lIn },
        { x1_in: 0, y1_in: 0, x2_in: kl, y2_in: 0 },
        { x1_in: 0, y1_in: lIn, x2_in: kl, y2_in: lIn },
      ];
    case "l_shape":
      return [
        { x1_in: 0, y1_in: 0, x2_in: 0, y2_in: lIn },
        { x1_in: 0, y1_in: 0, x2_in: kl, y2_in: 0 },
      ];
    case "box":
      return [
        { x1_in: 0, y1_in: 0, x2_in: 0, y2_in: lIn },
        { x1_in: kl, y1_in: 0, x2_in: kl, y2_in: lIn },
        { x1_in: 0, y1_in: 0, x2_in: kl, y2_in: 0 },
        { x1_in: 0, y1_in: lIn, x2_in: kl, y2_in: lIn },
      ];
  }
}

function describeShape(shape: WeldGroupShape, lIn: number | null, klIn: number | null, segCount: number): { readonly label: string; readonly tableRef: string | null } {
  switch (shape) {
    case "single_vertical":
      return { label: `Single vertical weld (l = ${lIn} in)`, tableRef: "Table 8-4" };
    case "two_vertical":
      return { label: `Two vertical welds (l = ${lIn} in, kl = ${klIn} in)`, tableRef: "Table 8-5" };
    case "c_shape":
      return { label: `C-shaped weld group (l = ${lIn} in, kl = ${klIn} in)`, tableRef: "Table 8-8" };
    case "l_shape":
      return { label: `L-shaped weld group (l = ${lIn} in, kl = ${klIn} in)`, tableRef: "Table 8-6/8-7" };
    case "box":
      return { label: `Closed rectangular box weld (l = ${lIn} in, kl = ${klIn} in)`, tableRef: "Part 8 Box" };
    case "custom":
      return { label: `Custom weld group (${segCount} segment${segCount === 1 ? "" : "s"})`, tableRef: null };
  }
}

/** AISC 360-22 Table J2.4 minimum fillet weld size in sixteenths of an inch (capped by thinner part thickness per Note [a]). */
export function tableJ24MinWeldSizeSixteenths(tMinIn: number): number {
  let reqSixteenths: number;
  if (tMinIn <= 0.25 + 1e-12) reqSixteenths = 2; // 1/8 in
  else if (tMinIn <= 0.5 + 1e-12) reqSixteenths = 3; // 3/16 in
  else if (tMinIn <= 0.75 + 1e-12) reqSixteenths = 4; // 1/4 in
  else reqSixteenths = 5; // 5/16 in
  return reqSixteenths;
}

/** AISC 360-22 §J2.2b maximum fillet weld size along edges of connected material. */
export function maxEdgeFilletWeldSizeIn(tMinIn: number): number {
  return tMinIn < 0.25 - 1e-12 ? tMinIn : tMinIn - 0.0625;
}

function lesikKennedyFactor(p: number): number {
  if (p <= 0) return 0;
  const inner = p * (1.9 - 0.9 * p);
  return inner <= 0 ? 0 : Math.pow(inner, 0.3);
}

/**
 * Solve the concentric loading limit (effective eccentricity = 0, IC at infinity):
 * all elements translate uniformly in direction `-uP` with deformation compatibility
 * across differing element angles `theta_i`.
 */
function solveConcentricIcr(
  elems: readonly WeldElement[],
  uPx: number,
  uPy: number,
  w: number,
  te: number,
  fExx: number,
): { readonly rnIcr: number; readonly maxElemQ: number } {
  const prep = elems.map((e) => {
    const cosT = Math.min(1, Math.abs(-uPx * e.ux - uPy * e.uy));
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const thetaDeg = (Math.acos(cosT) * 180) / Math.PI;
    const deltaU = Math.min(0.17 * w, 1.087 * Math.pow(thetaDeg + 6, -0.65) * w);
    const deltaM = 0.209 * Math.pow(thetaDeg + 2, -0.32) * w;
    const fnw = 0.6 * fExx * (1 + 0.5 * Math.pow(sinT, 1.5));
    const rn = fnw * te * e.ds;
    return { deltaU, deltaM, rn, ds: e.ds };
  });

  let deltaLimit = Infinity;
  for (const d of prep) {
    if (d.deltaU < deltaLimit) deltaLimit = d.deltaU;
  }

  // Evaluate at peak-preserving displacement <= min(delta_u_i); for uniform-angle groups
  // the peak occurs at delta_m <= delta_u, while for mixed-angle groups the peak lies in (0, deltaLimit].
  const evalDelta = (delta: number): { readonly total: number; readonly maxQ: number } => {
    let total = 0;
    let maxQ = 0;
    for (const d of prep) {
      const ri = d.rn * lesikKennedyFactor(delta / d.deltaM);
      total += ri;
      const q = ri / d.ds;
      if (q > maxQ) maxQ = q;
    }
    return { total, maxQ };
  };

  let best = evalDelta(deltaLimit);
  for (const d of prep) {
    if (d.deltaM <= deltaLimit) {
      const cand = evalDelta(d.deltaM);
      if (cand.total > best.total) best = cand;
    }
  }
  return { rnIcr: best.total, maxElemQ: best.maxQ };
}

/**
 * Deterministic 2D Instantaneous Center of Rotation (ICR) equilibrium solver.
 * Finds `(ic_x, ic_y)` satisfying `sum Fx = 0`, `sum Fy = Pn`, and `sum M_ic = Pn * arm`
 * to `< 1e-6` using damped Newton-Raphson with backtracking line search and a deterministic
 * Nelder-Mead fallback if a critical-element switch creates a slope discontinuity.
 */
function solveEccentricIcr(params: {
  readonly elems: readonly WeldElement[];
  readonly cgx: number;
  readonly cgy: number;
  readonly lTotal: number;
  readonly ip: number;
  readonly ex: number;
  readonly ey: number;
  readonly uPx: number;
  readonly uPy: number;
  readonly eEff: number;
  readonly w: number;
  readonly te: number;
  readonly fExx: number;
}): {
  readonly rnIcr: number;
  readonly icX: number;
  readonly icY: number;
  readonly r0: number;
  readonly maxElemQ: number;
  readonly residual: number;
  readonly iterations: number;
} {
  const { elems, cgx, cgy, lTotal, ip, ex, ey, uPx, uPy, eEff, w, te, fExx } = params;
  const ePerpX = -uPy;
  const ePerpY = uPx;
  const rotSign = eEff >= 0 ? 1 : -1;

  const evalAt = (sPerp: number, sPar: number): IcEvaluation => {
    const icx = cgx + sPerp * ePerpX + sPar * uPx;
    const icy = cgy + sPerp * ePerpY + sPar * uPy;

    let minRatio = Infinity;
    const states: { readonly r: number; readonly fx: number; readonly fy: number; readonly deltaM: number; readonly rn: number; readonly ds: number }[] = [];

    for (const e of elems) {
      const dx = e.x - icx;
      const dy = e.y - icy;
      const r = Math.hypot(dx, dy);
      if (r < 1e-12) {
        states.push({ r: 0, fx: 0, fy: 0, deltaM: 1, rn: 0, ds: e.ds });
        continue;
      }
      const fx = rotSign * (-dy / r);
      const fy = rotSign * (dx / r);
      const cosT = Math.min(1, Math.abs(fx * e.ux + fy * e.uy));
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const thetaDeg = (Math.acos(cosT) * 180) / Math.PI;
      const deltaU = Math.min(0.17 * w, 1.087 * Math.pow(thetaDeg + 6, -0.65) * w);
      const deltaM = 0.209 * Math.pow(thetaDeg + 2, -0.32) * w;
      const fnw = 0.6 * fExx * (1 + 0.5 * Math.pow(sinT, 1.5));
      const rn = fnw * te * e.ds;
      const ratio = deltaU / r;
      if (ratio < minRatio) minRatio = ratio;
      states.push({ r, fx, fy, deltaM, rn, ds: e.ds });
    }

    let rx = 0;
    let ry = 0;
    let mic = 0;
    let maxElemQ = 0;
    for (const d of states) {
      if (d.r < 1e-12) continue;
      const delta = d.r * minRatio;
      const p = delta / d.deltaM;
      const ri = d.rn * lesikKennedyFactor(p);
      rx += ri * d.fx;
      ry += ri * d.fy;
      mic += ri * d.r * rotSign;
      const q = ri / d.ds;
      if (q > maxElemQ) maxElemQ = q;
    }

    const arm = -((cgx + ex - icx) * uPy - (cgy + ey - icy) * uPx);
    const pForce = -(rx * uPx + ry * uPy);
    const fPerp = -rx * uPy + ry * uPx;
    const pMoment = Math.abs(arm) > 1e-12 ? mic / arm : Number.NaN;
    const residual = Number.isFinite(pMoment) ? Math.hypot(fPerp, pForce - pMoment) : Number.POSITIVE_INFINITY;
    return { rx, ry, mic, arm, pForce, fPerp, pMoment, maxElemQ, residual };
  };

  // Elastic IC estimate: s_perp = -rotSign * Ip / (L * |e_eff|), s_par = 0
  const r0Init = ip / (lTotal * Math.max(Math.abs(eEff), 1e-4));
  let sPerp = -rotSign * r0Init;
  let sPar = 0;
  let bestSp = sPerp;
  let bestSq = sPar;
  let bestEval = evalAt(sPerp, sPar);
  let totalIters = 0;

  const runNewtonFrom = (startSp: number, startSq: number, maxIter: number): { readonly sp: number; readonly sq: number; readonly ev: IcEvaluation; readonly iters: number } => {
    let sp = startSp;
    let sq = startSq;
    let ev = evalAt(sp, sq);
    let it = 0;
    for (; it < maxIter; it++) {
      if (ev.residual < 1e-9) break;
      const f1 = ev.fPerp;
      const f2 = ev.pForce - ev.pMoment;
      if (!Number.isFinite(f1) || !Number.isFinite(f2)) break;

      const h = 1e-6 * Math.max(1, Math.hypot(sp, sq));
      const evP = evalAt(sp + h, sq);
      const evQ = evalAt(sp, sq + h);
      const j11 = (evP.fPerp - f1) / h;
      const j21 = (evP.pForce - evP.pMoment - f2) / h;
      const j12 = (evQ.fPerp - f1) / h;
      const j22 = (evQ.pForce - evQ.pMoment - f2) / h;
      const det = j11 * j22 - j12 * j21;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-18) break;

      const dp = -(j22 * f1 - j12 * f2) / det;
      const dq = -(-j21 * f1 + j11 * f2) / det;
      if (!Number.isFinite(dp) || !Number.isFinite(dq)) break;

      let step = 1.0;
      let accepted = false;
      while (step >= 1e-5) {
        const cand = evalAt(sp + step * dp, sq + step * dq);
        if (cand.residual < ev.residual && cand.pForce > 0) {
          sp += step * dp;
          sq += step * dq;
          ev = cand;
          accepted = true;
          break;
        }
        step *= 0.5;
      }
      if (!accepted) break;
    }
    return { sp, sq, ev, iters: it };
  };

  // Try elastic initial guess first
  const primary = runNewtonFrom(sPerp, sPar, 60);
  totalIters += primary.iters;
  if (primary.ev.residual < bestEval.residual && primary.ev.pForce > 0) {
    bestSp = primary.sp;
    bestSq = primary.sq;
    bestEval = primary.ev;
  }

  // Deterministic multi-start fallback if primary did not reach < 1e-7
  if (bestEval.residual >= 1e-7) {
    const scales = [0.5, 0.75, 1.35, 2.0, 0.25];
    const parOffsets = [0, 0.15 * r0Init, -0.15 * r0Init];
    for (const sc of scales) {
      for (const po of parOffsets) {
        const trial = runNewtonFrom(-rotSign * r0Init * sc, po, 40);
        totalIters += trial.iters;
        if (trial.ev.residual < bestEval.residual && trial.ev.pForce > 0) {
          bestSp = trial.sp;
          bestSq = trial.sq;
          bestEval = trial.ev;
          if (bestEval.residual < 1e-8) break;
        }
      }
      if (bestEval.residual < 1e-8) break;
    }
  }

  // Deterministic Nelder-Mead simplex polish if a kink prevented Newton from reaching < 1e-7
  if (bestEval.residual >= 1e-7) {
    const delta = Math.max(0.05, 0.05 * Math.hypot(bestSp, bestSq));
    const simplex: { sp: number; sq: number; ev: IcEvaluation }[] = [
      { sp: bestSp, sq: bestSq, ev: bestEval },
      { sp: bestSp + delta, sq: bestSq, ev: evalAt(bestSp + delta, bestSq) },
      { sp: bestSp, sq: bestSq + delta, ev: evalAt(bestSp, bestSq + delta) },
    ];
    for (let nm = 0; nm < 200; nm++) {
      simplex.sort((a, b) => a.ev.residual - b.ev.residual);
      const [s0, s1, s2] = simplex;
      if (!s0 || !s1 || !s2) break;
      if (s0.ev.residual < 1e-8) break;
      const midSp = 0.5 * (s0.sp + s1.sp);
      const midSq = 0.5 * (s0.sq + s1.sq);
      const refSp = midSp + (midSp - s2.sp);
      const refSq = midSq + (midSq - s2.sq);
      const refEv = evalAt(refSp, refSq);
      if (refEv.residual < s0.ev.residual) {
        const expSp = midSp + 2 * (refSp - midSp);
        const expSq = midSq + 2 * (refSq - midSq);
        const expEv = evalAt(expSp, expSq);
        simplex[2] = expEv.residual < refEv.residual ? { sp: expSp, sq: expSq, ev: expEv } : { sp: refSp, sq: refSq, ev: refEv };
      } else if (refEv.residual < s1.ev.residual) {
        simplex[2] = { sp: refSp, sq: refSq, ev: refEv };
      } else {
        const conSp = midSp + 0.5 * (s2.sp - midSp);
        const conSq = midSq + 0.5 * (s2.sq - midSq);
        const conEv = evalAt(conSp, conSq);
        if (conEv.residual < s2.ev.residual) {
          simplex[2] = { sp: conSp, sq: conSq, ev: conEv };
        } else {
          simplex[1] = { sp: 0.5 * (s0.sp + s1.sp), sq: 0.5 * (s0.sq + s1.sq), ev: evalAt(0.5 * (s0.sp + s1.sp), 0.5 * (s0.sq + s1.sq)) };
          simplex[2] = { sp: 0.5 * (s0.sp + s2.sp), sq: 0.5 * (s0.sq + s2.sq), ev: evalAt(0.5 * (s0.sp + s2.sp), 0.5 * (s0.sq + s2.sq)) };
        }
      }
      totalIters++;
    }
    simplex.sort((a, b) => a.ev.residual - b.ev.residual);
    const best = simplex[0];
    if (best && best.ev.residual < bestEval.residual && best.ev.pForce > 0) {
      bestSp = best.sp;
      bestSq = best.sq;
      bestEval = best.ev;
    }
  }

  const icX = cgx + bestSp * ePerpX + bestSq * uPx;
  const icY = cgy + bestSp * ePerpY + bestSq * uPy;
  const r0 = Math.hypot(icX - cgx, icY - cgy);

  return {
    rnIcr: bestEval.pForce,
    icX,
    icY,
    r0,
    maxElemQ: bestEval.maxElemQ,
    residual: bestEval.residual,
    iterations: totalIters,
  };
}

/** Pure AISC 360-22 §J2.4 / Manual 16th Ed. Part 8 eccentric fillet weld group analysis. */
export function eccentricWeldGroup(i: EccentricWeldGroupParsed): EccentricWeldGroupResult {
  const shape: WeldGroupShape = i.segments ? "custom" : (i.shape as WeldPresetShape);
  const segments: readonly WeldSegmentInput[] = i.segments
    ? i.segments
    : presetSegments(shape as WeldPresetShape, i.l_in as number, i.kl_in);

  const lIn = i.segments ? null : (i.l_in as number);
  const klIn = i.segments || shape === "single_vertical" ? null : (i.kl_in as number);
  const { label: shapeLabel, tableRef: aiscTableRef } = describeShape(shape, lIn, klIn, segments.length);

  // Weld properties
  const dSixteenths = i.weld_size_sixteenths;
  const weldSizeIn = dSixteenths / 16;
  const effectiveThroatIn = Math.SQRT1_2 * weldSizeIn;
  const fExxKsi = ELECTRODE_FEXX_KSI[i.electrode];
  const c1Electrode = fExxKsi / 70;
  const designMethod = i.design_method;
  const factorSymbol: "phi" | "Omega" = designMethod === "LRFD" ? "phi" : "Omega";
  const resistanceFactor = designMethod === "LRFD" ? PHI_FILLET_WELD : OMEGA_FILLET_WELD;
  const availMult = designMethod === "LRFD" ? PHI_FILLET_WELD : 1 / OMEGA_FILLET_WELD;

  // Exact analytical CG, total length, and polar moment of inertia Ip
  let shortestIn = Infinity;
  let lTotalIn = 0;
  let sumLx = 0;
  let sumLy = 0;
  for (const s of segments) {
    const len = Math.hypot(s.x2_in - s.x1_in, s.y2_in - s.y1_in);
    shortestIn = Math.min(shortestIn, len);
    lTotalIn += len;
    sumLx += len * 0.5 * (s.x1_in + s.x2_in);
    sumLy += len * 0.5 * (s.y1_in + s.y2_in);
  }
  const cgXIn = sumLx / lTotalIn;
  const cgYIn = sumLy / lTotalIn;

  let ixIn3 = 0;
  let iyIn3 = 0;
  for (const s of segments) {
    const dx = s.x2_in - s.x1_in;
    const dy = s.y2_in - s.y1_in;
    const len = Math.hypot(dx, dy);
    const xm = 0.5 * (s.x1_in + s.x2_in);
    const ym = 0.5 * (s.y1_in + s.y2_in);
    ixIn3 += len * ((dy * dy) / 12 + (ym - cgYIn) ** 2);
    iyIn3 += len * ((dx * dx) / 12 + (xm - cgXIn) ** 2);
  }
  const ipIn3 = ixIn3 + iyIn3;
  const referenceLengthIn = lIn ?? lTotalIn;

  // Load vector: load_angle_deg = 0 deg is vertical downward (0, -1), positive rotates clockwise
  const alphaRad = (i.load_angle_deg * Math.PI) / 180;
  const uPx = Math.sin(alphaRad);
  const uPy = -Math.cos(alphaRad);
  const ex = i.eccentricity_x_in;
  const ey = i.eccentricity_y_in;
  const mCgPerUnitP = ex * uPy - ey * uPx;
  const effectiveEccentricityIn = -mCgPerUnitP;

  // Exact Elastic Vector Method (conservative baseline, no directional strength increase)
  const fdxUnit = uPx / lTotalIn;
  const fdyUnit = uPy / lTotalIn;
  let fMaxUnit = 0;
  for (const s of segments) {
    for (const [x, y] of [
      [s.x1_in, s.y1_in],
      [s.x2_in, s.y2_in],
    ] as const) {
      const rx = x - cgXIn;
      const ry = y - cgYIn;
      const fx = fdxUnit + (ipIn3 > 1e-12 ? (-ry * mCgPerUnitP) / ipIn3 : 0);
      const fy = fdyUnit + (ipIn3 > 1e-12 ? (rx * mCgPerUnitP) / ipIn3 : 0);
      const mag = Math.hypot(fx, fy);
      if (mag > fMaxUnit) fMaxUnit = mag;
    }
  }
  const qn0KipIn = 0.6 * fExxKsi * effectiveThroatIn;
  const rnElasticKips = qn0KipIn / fMaxUnit;
  const phiRnElasticKips = rnElasticKips * availMult;
  const fMaxKipIn = i.pu_kips * fMaxUnit;
  const elasticUtilization = i.pu_kips / phiRnElasticKips;

  // Finite-element discretization: >= 20 elements per segment and >= 40 total
  const nPerSeg = Math.max(20, Math.ceil(40 / segments.length));
  const elems: WeldElement[] = [];
  for (const s of segments) {
    const dx = s.x2_in - s.x1_in;
    const dy = s.y2_in - s.y1_in;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const ds = len / nPerSeg;
    for (let k = 0; k < nPerSeg; k++) {
      const t = (k + 0.5) / nPerSeg;
      elems.push({
        x: s.x1_in + t * dx,
        y: s.y1_in + t * dy,
        ds,
        ux,
        uy,
      });
    }
  }

  // Exact AISC Part 8 ICR solver
  const isConcentric = Math.abs(effectiveEccentricityIn) < 1e-9 || ipIn3 < 1e-12;
  let rnIcrKips: number;
  let icXIn: number | null;
  let icYIn: number | null;
  let icR0In: number | null;
  let maxElemQNominKipIn: number;
  let solverResidual: number;
  let solverIterations: number;

  if (isConcentric) {
    const conc = solveConcentricIcr(elems, uPx, uPy, weldSizeIn, effectiveThroatIn, fExxKsi);
    rnIcrKips = conc.rnIcr;
    icXIn = null;
    icYIn = null;
    icR0In = null;
    maxElemQNominKipIn = conc.maxElemQ;
    solverResidual = 0;
    solverIterations = 1;
  } else {
    const ecc = solveEccentricIcr({
      elems,
      cgx: cgXIn,
      cgy: cgYIn,
      lTotal: lTotalIn,
      ip: ipIn3,
      ex,
      ey,
      uPx,
      uPy,
      eEff: effectiveEccentricityIn,
      w: weldSizeIn,
      te: effectiveThroatIn,
      fExx: fExxKsi,
    });
    rnIcrKips = ecc.rnIcr;
    icXIn = ecc.icX;
    icYIn = ecc.icY;
    icR0In = ecc.r0;
    maxElemQNominKipIn = ecc.maxElemQ;
    solverResidual = ecc.residual;
    solverIterations = ecc.iterations;
  }

  const phiRnIcrKips = rnIcrKips * availMult;
  const cIcr = rnIcrKips / (c1Electrode * dSixteenths * referenceLengthIn);
  const icrToElasticRatio = rnIcrKips / rnElasticKips;
  const utilization = i.pu_kips / phiRnIcrKips;
  const weldCapacityOk = utilization <= 1.0 + 1e-9;
  const dReqExactSixteenths = dSixteenths * utilization;
  const dReqSixteenths = i.pu_kips === 0 ? 0 : Math.max(1, Math.ceil(dReqExactSixteenths - 1e-9));
  const peakIcrElementDemandKipIn = rnIcrKips > 0 ? maxElemQNominKipIn * (i.pu_kips / rnIcrKips) : 0;

  // Optional base metal checks (Table J2.4, §J2.2b, §J4.2)
  let baseMetal: EccentricWeldBaseMetalResult | null = null;
  if (i.base_metal) {
    const bm = i.base_metal;
    const tEffIn = bm.double_sided ? bm.t_min_in / 2 : bm.t_min_in;
    const minWeldSizeSixteenths = tableJ24MinWeldSizeSixteenths(bm.t_min_in);
    const minWeldSizeIn = Math.min(minWeldSizeSixteenths / 16, bm.t_min_in);
    const minWeldSizeOk = weldSizeIn >= minWeldSizeIn - 1e-9;
    const maxWeldSizeIn = maxEdgeFilletWeldSizeIn(bm.t_min_in);
    const maxWeldSizeOk = weldSizeIn <= maxWeldSizeIn + 1e-9;

    const availShearYieldKipIn =
      designMethod === "LRFD"
        ? PHI_BM_SHEAR_YIELD * 0.6 * bm.fy_ksi * tEffIn
        : (0.6 * bm.fy_ksi * tEffIn) / OMEGA_BM_SHEAR_YIELD;
    const availShearRuptureKipIn =
      designMethod === "LRFD"
        ? PHI_BM_SHEAR_RUPTURE * 0.6 * bm.fu_ksi * tEffIn
        : (0.6 * bm.fu_ksi * tEffIn) / OMEGA_BM_SHEAR_RUPTURE;
    const governingState: BaseMetalGoverningState =
      availShearYieldKipIn <= availShearRuptureKipIn ? "shear_yielding" : "shear_rupture";
    const availShearKipIn = Math.min(availShearYieldKipIn, availShearRuptureKipIn);

    const availWeld0KipIn = qn0KipIn * availMult;
    const availBmPerInchThickness =
      designMethod === "LRFD"
        ? Math.min(PHI_BM_SHEAR_YIELD * 0.6 * bm.fy_ksi, PHI_BM_SHEAR_RUPTURE * 0.6 * bm.fu_ksi)
        : Math.min((0.6 * bm.fy_ksi) / OMEGA_BM_SHEAR_YIELD, (0.6 * bm.fu_ksi) / OMEGA_BM_SHEAR_RUPTURE);
    const tMinFullWeldIn = (availWeld0KipIn / availBmPerInchThickness) * (bm.double_sided ? 2 : 1);

    const shearUtilization = peakIcrElementDemandKipIn / availShearKipIn;
    const shearOk = shearUtilization <= 1.0 + 1e-9;

    baseMetal = {
      tMinIn: bm.t_min_in,
      tEffIn,
      fuKsi: bm.fu_ksi,
      fyKsi: bm.fy_ksi,
      doubleSided: bm.double_sided,
      minWeldSizeSixteenths,
      minWeldSizeIn,
      minWeldSizeOk,
      maxWeldSizeIn,
      maxWeldSizeOk,
      availShearYieldKipIn,
      availShearRuptureKipIn,
      availShearKipIn,
      governingState,
      tMinFullWeldIn,
      peakDemandKipIn: peakIcrElementDemandKipIn,
      shearUtilization,
      shearOk,
    };
  }

  const failedChecks: string[] = [];
  if (shortestIn < 4 * weldSizeIn - 1e-9) failedChecks.push("min_length_j2_2b");
  if (!weldCapacityOk) failedChecks.push("weld_capacity");
  if (baseMetal && !baseMetal.minWeldSizeOk) failedChecks.push("min_weld_size_table_j2_4");
  if (baseMetal && !baseMetal.maxWeldSizeOk) failedChecks.push("max_weld_size_j2_2b");
  if (baseMetal && !baseMetal.shearOk) failedChecks.push("base_metal_shear_j4_2");

  const status: EccentricWeldStatus = failedChecks.length === 0 ? "pass" : "fail";

  const finiteNums = [
    weldSizeIn,
    effectiveThroatIn,
    lTotalIn,
    cgXIn,
    cgYIn,
    ipIn3,
    cIcr,
    rnIcrKips,
    phiRnIcrKips,
    rnElasticKips,
    phiRnElasticKips,
    icrToElasticRatio,
    fMaxKipIn,
    utilization,
    solverResidual,
  ];
  if (!finiteNums.every((n) => Number.isFinite(n))) throw new CalcRangeError();

  const availLabel = designMethod === "LRFD" ? "LRFD φRn (φ = 0.75)" : "ASD Rn/Ω (Ω = 2.00)";
  const outputs: Readonly<Record<string, EccentricWeldOutputItem>> = {
    shape_label: { value: shapeLabel, unit: null, basis: aiscTableRef ? `AISC Manual 16th Ed. ${aiscTableRef}` : CITE_GIVEN.text },
    design_method: { value: designMethod, unit: null, basis: CITE_J2_4.text },
    electrode: { value: i.electrode, unit: null, basis: CITE_GIVEN.text },
    f_exx_ksi: { value: fExxKsi, unit: "ksi", basis: CITE_J2_4.text },
    weld_size_in: { value: roundTo(weldSizeIn, 4), unit: "in", basis: `D = ${dSixteenths}/16 in (${CITE_GIVEN.text})` },
    effective_throat_in: { value: roundTo(effectiveThroatIn, 4), unit: "in", basis: "AISC 360-22 §J2.2a effective throat te = (√2/2)·w" },
    cg_x_in: { value: roundTo(cgXIn, 3), unit: "in", basis: "First-moment centroid of weld line group" },
    cg_y_in: { value: roundTo(cgYIn, 3), unit: "in", basis: "First-moment centroid of weld line group" },
    l_total_in: { value: roundTo(lTotalIn, 3), unit: "in", basis: "Total fillet weld line length" },
    reference_length_in: { value: roundTo(referenceLengthIn, 3), unit: "in", basis: lIn !== null ? "Preset vertical weld leg length l" : "Total weld length (custom segments)" },
    i_p_in3: { value: roundTo(ipIn3, 3), unit: "in3", basis: "Exact analytical polar moment of inertia Ip = Ix + Iy of unit-width weld lines" },
    c1_electrode: { value: roundTo(c1Electrode, 4), unit: "1", basis: "AISC Manual 16th Ed. Table 8-3 electrode strength coefficient C1 = FEXX / 70" },
    c_icr: { value: roundTo(cIcr, 4), unit: "1", basis: `${CITE_ICR.text}; ${CITE_EQ_J2_5.text}` },
    rn_icr_kips: { value: roundTo(rnIcrKips, 2), unit: "kip", basis: `${CITE_ICR.text}; ${CITE_EQ_J2_5.text}` },
    phi_rn_icr_kips: { value: roundTo(phiRnIcrKips, 2), unit: "kip", basis: `${availLabel}; ${CITE_ICR.text}` },
    rn_elastic_kips: { value: roundTo(rnElasticKips, 2), unit: "kip", basis: CITE_ELASTIC.text },
    phi_rn_elastic_kips: { value: roundTo(phiRnElasticKips, 2), unit: "kip", basis: `${availLabel}; ${CITE_ELASTIC.text}` },
    icr_to_elastic_ratio: { value: roundTo(icrToElasticRatio, 3), unit: "ratio", basis: "Ratio of ICR strength (with Eq. J2-5) to elastic vector baseline" },
    f_max_kip_in: { value: roundTo(fMaxKipIn, 3), unit: null, basis: CITE_ELASTIC.text },
    d_req_sixteenths: { value: dReqSixteenths, unit: "1", basis: "Minimum integer 1/16 in fillet weld size required by ICR strength" },
    utilization: { value: roundTo(utilization, 3), unit: "ratio", basis: `${CITE_GIVEN.text}; ${CITE_J2_4.text}` },
    min_weld_size_sixteenths: {
      value: baseMetal ? baseMetal.minWeldSizeSixteenths : null,
      unit: baseMetal ? "1" : null,
      basis: baseMetal ? CITE_TABLE_J2_4.text : "Base metal not supplied",
    },
    max_weld_size_in: {
      value: baseMetal ? roundTo(baseMetal.maxWeldSizeIn, 4) : null,
      unit: baseMetal ? "in" : null,
      basis: baseMetal ? CITE_J2_2B.text : "Base metal not supplied",
    },
    base_metal_avail_shear_kip_in: {
      value: baseMetal ? roundTo(baseMetal.availShearKipIn, 3) : null,
      unit: null,
      basis: baseMetal ? CITE_J4_2.text : "Base metal not supplied",
    },
    base_metal_shear_utilization: {
      value: baseMetal ? roundTo(baseMetal.shearUtilization, 3) : null,
      unit: baseMetal ? "ratio" : null,
      basis: baseMetal ? CITE_J4_2.text : "Base metal not supplied",
    },
    status: { value: status, unit: null, basis: "Governing AISC 360-22 §J2.4 ICR weld capacity and optional base metal checks" },
  };

  return {
    status,
    failedChecks,
    shape,
    shapeLabel,
    aiscTableRef,
    designMethod,
    factorSymbol,
    resistanceFactor,
    electrode: i.electrode,
    fExxKsi,
    c1Electrode,
    weldSizeSixteenths: dSixteenths,
    weldSizeIn,
    effectiveThroatIn,
    segmentCount: segments.length,
    elementCount: elems.length,
    segments,
    lIn,
    klIn,
    referenceLengthIn,
    lTotalIn,
    cgXIn,
    cgYIn,
    ixIn3,
    iyIn3,
    ipIn3,
    puKips: i.pu_kips,
    loadAngleDeg: i.load_angle_deg,
    eccentricityXIn: ex,
    eccentricityYIn: ey,
    effectiveEccentricityIn,
    isConcentric,
    icXIn,
    icYIn,
    icR0In,
    solverResidual,
    solverIterations,
    cIcr,
    rnIcrKips,
    phiRnIcrKips,
    rnElasticKips,
    phiRnElasticKips,
    icrToElasticRatio,
    fMaxKipIn,
    elasticUtilization,
    peakIcrElementDemandKipIn,
    dReqExactSixteenths,
    dReqSixteenths,
    utilization,
    weldCapacityOk,
    baseMetal,
    outputs,
  };
}

type Output = CalcOutput<EccentricWeldGroupResult>;

export function runEccentricWeldGroup(i: EccentricWeldGroupParsed): Output {
  const r = eccentricWeldGroup(i);
  const availSym = r.designMethod === "LRFD" ? "φRn" : "Rn/Ω";

  const values: CalcValueRow[] = [
    { key: "shape_label", label: "Weld group configuration", value: r.shapeLabel, unit: null, cite: [CITE_ICR, CITE_GIVEN] },
    { key: "design_method", label: "Design method", value: r.designMethod, unit: null, cite: [CITE_J2_4] },
    { key: "electrode", label: "Filler metal classification", value: r.electrode, unit: null, cite: [CITE_GIVEN, CITE_J2_4] },
    { key: "f_exx_ksi", label: "Filler metal strength FEXX", value: r.fExxKsi, unit: "ksi", cite: [CITE_J2_4] },
    { key: "weld_size_in", label: `Fillet weld leg size w (${r.weldSizeSixteenths}/16 in)`, value: roundTo(r.weldSizeIn, 4), unit: "in", cite: [CITE_GIVEN] },
    { key: "effective_throat_in", label: "Effective throat te = (√2/2)·w", value: roundTo(r.effectiveThroatIn, 4), unit: "in", cite: [CITE_J2_4] },
    { key: "cg_x_in", label: "Weld group centroid X", value: roundTo(r.cgXIn, 3), unit: "in", cite: [CITE_ICR] },
    { key: "cg_y_in", label: "Weld group centroid Y", value: roundTo(r.cgYIn, 3), unit: "in", cite: [CITE_ICR] },
    { key: "l_total_in", label: "Total weld length L", value: roundTo(r.lTotalIn, 3), unit: "in", cite: [CITE_ICR] },
    { key: "reference_length_in", label: "Reference length l", value: roundTo(r.referenceLengthIn, 3), unit: "in", cite: [CITE_ICR] },
    { key: "i_p_in3", label: "Polar moment of inertia Ip", value: roundTo(r.ipIn3, 3), unit: "in3", cite: [CITE_ELASTIC] },
    { key: "c1_electrode", label: "Electrode coefficient C1 = FEXX/70", value: roundTo(r.c1Electrode, 4), unit: "1", cite: [CITE_ICR] },
    { key: "c_icr", label: "ICR weld group coefficient C_icr", value: roundTo(r.cIcr, 4), unit: "1", cite: [CITE_ICR, CITE_EQ_J2_5] },
    { key: "rn_icr_kips", label: "Nominal ICR capacity Rn,icr", value: roundTo(r.rnIcrKips, 2), unit: "kip", cite: [CITE_ICR, CITE_EQ_J2_5] },
    { key: "phi_rn_icr_kips", label: `Available ICR capacity ${availSym},icr`, value: roundTo(r.phiRnIcrKips, 2), unit: "kip", cite: [CITE_J2_4, CITE_ICR, CITE_EQ_J2_5] },
    { key: "rn_elastic_kips", label: "Nominal elastic capacity Rn,elastic", value: roundTo(r.rnElasticKips, 2), unit: "kip", cite: [CITE_ELASTIC] },
    { key: "phi_rn_elastic_kips", label: `Available elastic capacity ${availSym},elastic`, value: roundTo(r.phiRnElasticKips, 2), unit: "kip", cite: [CITE_J2_4, CITE_ELASTIC] },
    { key: "icr_to_elastic_ratio", label: "ICR / Elastic capacity ratio", value: roundTo(r.icrToElasticRatio, 3), unit: "ratio", cite: [CITE_ICR, CITE_ELASTIC] },
    { key: "f_max_kip_in", label: "Peak elastic unit weld force f_max (kip/in)", value: roundTo(r.fMaxKipIn, 3), unit: null, cite: [CITE_ELASTIC, CITE_GIVEN] },
    { key: "d_req_sixteenths", label: "Minimum required weld size D_req (1/16 in)", value: r.dReqSixteenths, unit: "1", cite: [CITE_ICR, CITE_J2_4] },
    { key: "utilization", label: `Governing ICR utilization P / ${availSym},icr`, value: roundTo(r.utilization, 3), unit: "ratio", cite: [CITE_J2_4, CITE_GIVEN] },
    {
      key: "min_weld_size_sixteenths",
      label: "Table J2.4 minimum weld size (1/16 in)",
      value: r.baseMetal ? r.baseMetal.minWeldSizeSixteenths : null,
      unit: r.baseMetal ? "1" : null,
      cite: [CITE_TABLE_J2_4],
    },
    {
      key: "max_weld_size_in",
      label: "§J2.2b maximum edge fillet weld size",
      value: r.baseMetal ? roundTo(r.baseMetal.maxWeldSizeIn, 4) : null,
      unit: r.baseMetal ? "in" : null,
      cite: [CITE_J2_2B],
    },
    {
      key: "base_metal_avail_shear_kip_in",
      label: "§J4.2 base metal available shear (kip/in)",
      value: r.baseMetal ? roundTo(r.baseMetal.availShearKipIn, 3) : null,
      unit: null,
      cite: [CITE_J4_2],
    },
    {
      key: "base_metal_shear_utilization",
      label: "§J4.2 base metal shear utilization",
      value: r.baseMetal ? roundTo(r.baseMetal.shearUtilization, 3) : null,
      unit: r.baseMetal ? "ratio" : null,
      cite: [CITE_J4_2],
    },
    { key: "status", label: "Governing weld group status", value: r.status, unit: null, cite: [CITE_J2_4, CITE_ICR] },
  ];

  const icText = r.isConcentric
    ? "Concentric loading (effective eccentricity = 0): uniform element translation without rotation"
    : `IC = (${roundTo(r.icXIn ?? 0, 3)}, ${roundTo(r.icYIn ?? 0, 3)}) in (r0 = ${roundTo(r.icR0In ?? 0, 3)} in from CG), converged in ${r.solverIterations} iterations (residual ${r.solverResidual.toExponential(2)})`;

  const steps: CalcStepRow[] = [
    {
      label: "Weld group geometry & section properties",
      detail: `${r.shapeLabel}: ${r.segmentCount} segment(s), ${r.elementCount} finite elements, L = ${roundTo(r.lTotalIn, 3)} in, CG = (${roundTo(r.cgXIn, 3)}, ${roundTo(r.cgYIn, 3)}) in, Ix = ${roundTo(r.ixIn3, 2)} in³, Iy = ${roundTo(r.iyIn3, 2)} in³, Ip = ${roundTo(r.ipIn3, 3)} in³`,
      cite: [CITE_ICR, CITE_ELASTIC],
    },
    {
      label: "Fillet weld throat & design basis",
      detail: `D = ${r.weldSizeSixteenths}/16 in (w = ${roundTo(r.weldSizeIn, 4)} in, te = ${roundTo(r.effectiveThroatIn, 4)} in), ${r.electrode} (FEXX = ${r.fExxKsi} ksi, C1 = ${roundTo(r.c1Electrode, 4)}), ${r.designMethod} (${r.factorSymbol} = ${r.resistanceFactor.toFixed(2)})`,
      cite: [CITE_J2_4],
    },
    {
      label: "Elastic vector method baseline",
      detail: `Applied P = ${roundTo(r.puKips, 2)} kips at ${r.loadAngleDeg}° (ex = ${r.eccentricityXIn} in, ey = ${r.eccentricityYIn} in, e_eff = ${roundTo(r.effectiveEccentricityIn, 3)} in): peak unit force f_max = ${roundTo(r.fMaxKipIn, 3)} kip/in, Rn,elastic = ${roundTo(r.rnElasticKips, 2)} kips, ${availSym},elastic = ${roundTo(r.phiRnElasticKips, 2)} kips (no directional increase)`,
      cite: [CITE_ELASTIC, CITE_J2_4],
    },
    {
      label: "AISC Part 8 ICR equilibrium with Eq. J2-5",
      detail: `${icText}; C_icr = ${roundTo(r.cIcr, 4)}, Rn,icr = ${roundTo(r.rnIcrKips, 2)} kips, ${availSym},icr = ${roundTo(r.phiRnIcrKips, 2)} kips (ICR/Elastic = ${roundTo(r.icrToElasticRatio, 3)}×), D_req = ${r.dReqSixteenths}/16 in, utilization = ${roundTo(r.utilization, 3)}`,
      cite: [CITE_ICR, CITE_EQ_J2_5, CITE_J2_4],
    },
  ];

  if (r.baseMetal) {
    const bm = r.baseMetal;
    steps.push({
      label: "Base metal size limits & §J4.2 shear check",
      detail: `t_min = ${bm.tMinIn} in (${bm.doubleSided ? `double-sided, t_eff = ${roundTo(bm.tEffIn, 4)} in` : "single-sided"}), Fy = ${bm.fyKsi} ksi, Fu = ${bm.fuKsi} ksi: Table J2.4 min weld = ${bm.minWeldSizeSixteenths}/16 in (${bm.minWeldSizeOk ? "OK" : "FAIL"}), §J2.2b max edge weld = ${roundTo(bm.maxWeldSizeIn, 4)} in (${bm.maxWeldSizeOk ? "OK" : "FAIL"}), §J4.2 avail shear = ${roundTo(bm.availShearKipIn, 3)} kip/in (${bm.governingState.replace("_", " ")}) vs peak demand ${roundTo(bm.peakDemandKipIn, 3)} kip/in (D/C = ${roundTo(bm.shearUtilization, 3)})`,
      cite: [CITE_TABLE_J2_4, CITE_J2_2B, CITE_J4_2],
    });
  }

  const issues: CalcIssueRow[] = [];
  if (r.failedChecks.includes("min_length_j2_2b")) {
    issues.push({
      severity: "error",
      message: `A fillet weld segment is shorter than four leg sizes (${4 * r.weldSizeIn} in). Lengthen it or reduce its effective size to one quarter of the segment length and recheck.`,
      cite: [CITE_J2_2B],
    });
  }
  if (!r.weldCapacityOk) {
    issues.push({
      severity: "error",
      message: `Weld group ICR capacity FAIL: applied load ${roundTo(r.puKips, 2)} kips exceeds available ${availSym},icr = ${roundTo(r.phiRnIcrKips, 2)} kips (D/C = ${roundTo(r.utilization, 3)}). Minimum required fillet weld size is D_req = ${r.dReqSixteenths}/16 in.`,
      cite: [CITE_J2_4, CITE_ICR, CITE_EQ_J2_5],
    });
  }
  if (r.baseMetal && !r.baseMetal.minWeldSizeOk) {
    issues.push({
      severity: "error",
      message: `Minimum fillet weld size FAIL (AISC 360-22 Table J2.4): provided weld size ${r.weldSizeSixteenths}/16 in (${roundTo(r.weldSizeIn, 4)} in) is less than required minimum ${r.baseMetal.minWeldSizeSixteenths}/16 in (${roundTo(r.baseMetal.minWeldSizeIn, 4)} in) for base metal thickness t_min = ${r.baseMetal.tMinIn} in.`,
      cite: [CITE_TABLE_J2_4],
    });
  }
  if (r.baseMetal && !r.baseMetal.maxWeldSizeOk) {
    issues.push({
      severity: "error",
      message: `Maximum fillet weld size FAIL (AISC 360-22 §J2.2b): provided weld size ${roundTo(r.weldSizeIn, 4)} in exceeds maximum edge weld size ${roundTo(r.baseMetal.maxWeldSizeIn, 4)} in for plate thickness t_min = ${r.baseMetal.tMinIn} in.`,
      cite: [CITE_J2_2B],
    });
  }
  if (r.baseMetal && !r.baseMetal.shearOk) {
    issues.push({
      severity: "error",
      message: `Base metal shear FAIL (AISC 360-22 §J4.2): peak element demand ${roundTo(r.baseMetal.peakDemandKipIn, 3)} kip/in exceeds base metal available shear ${roundTo(r.baseMetal.availShearKipIn, 3)} kip/in (${r.baseMetal.governingState.replace("_", " ")}, D/C = ${roundTo(r.baseMetal.shearUtilization, 3)}).`,
      cite: [CITE_J4_2],
    });
  }
  if (!r.baseMetal) {
    issues.push({
      severity: "warning",
      message: "Base metal thickness and grade were not supplied: AISC Table J2.4 minimum weld size, §J2.2b maximum weld size, and §J4.2 base metal shear rupture/yielding were not checked.",
      cite: [CITE_TABLE_J2_4, CITE_J2_2B, CITE_J4_2],
    });
  }
  if (r.solverResidual >= 1e-6) {
    issues.push({
      severity: "warning",
      message: `ICR solver residual (${r.solverResidual.toExponential(2)}) exceeded 1e-6; verify weld geometry and loading.`,
      cite: [CITE_ICR],
    });
  }
  issues.push({ severity: "info", message: ECCENTRIC_WELD_GROUP_SCOPE_NOTE, cite: [CITE_J2_4, CITE_ICR] });
  issues.push({ severity: "info", message: ECCENTRIC_WELD_GROUP_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const ECCENTRIC_WELD_GROUP_EXAMPLE: EccentricWeldGroupInput = {
  mark: "BRK-W1",
  shape: "c_shape",
  l_in: 12,
  kl_in: 6,
  weld_size_sixteenths: 5,
  electrode: "E70XX",
  base_metal: {
    t_min_in: 0.5,
    fu_ksi: 65,
    fy_ksi: 50,
    double_sided: false,
  },
  pu_kips: 75,
  load_angle_deg: 0,
  eccentricity_x_in: 10,
  eccentricity_y_in: 0,
  design_method: "LRFD",
};

export const ECCENTRIC_WELD_GROUP_CALC = defineCalc({
  id: ECCENTRIC_WELD_GROUP_CALC_ID,
  version: ECCENTRIC_WELD_GROUP_CALC_VERSION,
  domain: "struct",
  title: "AISC 360-22 eccentric fillet weld group (ICR & elastic vector)",
  summary:
    "Eccentrically loaded in-plane fillet weld group analysis per AISC Steel Construction Manual (16th Ed.) Part 8 and AISC 360-22 §J2.4: Instantaneous Center of Rotation (ICR) with Eq. J2-5 directional strength increase and Lesik & Kennedy (1990) load-deformation compatibility, side-by-side Elastic Vector Method baseline, required weld size D_req, and optional Table J2.4 / §J2.2b / §J4.2 base metal checks.",
  codeFamily: null,
  needsModel: false,
  input: eccentricWeldGroupInputSchema,
  example: ECCENTRIC_WELD_GROUP_EXAMPLE,
  references: ECCENTRIC_WELD_GROUP_REFERENCES,
  run: (input) => runEccentricWeldGroup(input),
});
