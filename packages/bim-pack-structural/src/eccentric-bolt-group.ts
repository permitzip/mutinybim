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
import { ECCENTRIC_BOLT_GROUP_CALC_ID, ECCENTRIC_BOLT_GROUP_CALC_VERSION } from "./eccentric-bolt-group-id";
import { ECCENTRIC_BOLT_GROUP_REFERENCES } from "./eccentric-bolt-group-references";

/**
 * `struct.eccentric_bolt_group`: AISC Steel Construction Manual (16th Ed.) Part 7
 * & ANSI/AISC 360-22 Chapter J eccentrically loaded bolt group analysis using
 * both the Instantaneous Center of Rotation (ICR, Crawford & Kulak 1971) and
 * Elastic Vector methods side-by-side.
 *
 * Covers:
 * - Regular grid (`{ rows, cols, pitch_in, gage_in }`) or arbitrary 2D bolt
 *   coordinates (`bolts: [{ x_in, y_in }]`), automatically centered at the
 *   bolt group centroid (CG).
 * - Exact 2D ICR solver using Crawford & Kulak load-deformation law
 *   R_i = R_ult · (1 - exp(-10 · delta_i))^0.55 with delta_max = 0.34 in,
 *   enforcing 3-DOF static equilibrium (sum F_u = 0, sum F_v = C,
 *   sum M_ic = C · (e - u_ic)) via nested deterministic bisection.
 * - Side-by-side Elastic Vector Method (Jp = sum(x_i^2 + y_i^2)), reporting
 *   C_elastic, conservatism ratio C_icr / C_elastic, critical bolt coordinates,
 *   and maximum elastic resultant bolt force.
 * - Single-bolt available strength per AISC 360-22 LRFD or ASD across:
 *   - Bolt shear (§J3.7, Table J3.2: A325-N/X, A490-N/X, 1 or 2 shear planes),
 *   - Optional plate bearing & tearout (§J3.10),
 *   - Optional slip-critical resistance (§J3.8, Table J3.1 Tb, Class A/B,
 *     STD/OVS/SSLT/LSLT holes).
 */

export { ECCENTRIC_BOLT_GROUP_CALC_ID, ECCENTRIC_BOLT_GROUP_CALC_VERSION } from "./eccentric-bolt-group-id";

export const ECCENTRIC_BOLT_GROUP_INPUTS_NOTE =
  "Bolt pattern geometry, fastener size/grade, shear planes, optional slip-critical or plate bearing parameters, load magnitude/angle, and eccentricities are supplied by the engineer. Four hand-worked synthetic AISC Part 7 reference cases are pinned to v1.0.0.";

export const ECCENTRIC_BOLT_GROUP_SCOPE_NOTE =
  "In-plane eccentric shear on a single rigid bolt group with equal-size fasteners (AISC 16th Ed. Manual Part 7 & AISC 360-22 §J3.7, §J3.8, §J3.10). Outside this check: out-of-plane prying or bolt tension (combined shear-tension §J3.8/§J3.7), block shear rupture (§J4.3), plate flexural/shear yielding, bolt spacing/edge distance detailing limits (§J3.3–§J3.5), and group-length reduction for connections longer than 38 in.";

export const BOLT_DIAMETERS_IN = [0.625, 0.75, 0.875, 1.0, 1.125, 1.25] as const;
export type BoltDiameterIn = (typeof BOLT_DIAMETERS_IN)[number];

export const BOLT_GRADES = ["A325-N", "A325-X", "A490-N", "A490-X"] as const;
export type BoltGrade = (typeof BOLT_GRADES)[number];

export const SLIP_CLASSES = ["A", "B"] as const;
export type SlipSurfaceClass = (typeof SLIP_CLASSES)[number];

export const BOLT_HOLE_TYPES = ["STD", "OVS", "SSLT", "LSLT"] as const;
export type BoltHoleType = (typeof BOLT_HOLE_TYPES)[number];

export const DESIGN_METHODS = ["LRFD", "ASD"] as const;
export type BoltDesignMethod = (typeof DESIGN_METHODS)[number];

export type BoltGoverningLimitState = "bolt_shear" | "plate_bearing" | "plate_tearout" | "slip_critical";
export type EccentricBoltGroupStatus = "PASS" | "FAIL";

/** AISC 360-22 Table J3.2 nominal shear stress Fnv (ksi) for Group 120 (A325) and Group 150 (A490). */
export const BOLT_FNV_KSI: Readonly<Record<BoltGrade, number>> = {
  "A325-N": 54,
  "A325-X": 68,
  "A490-N": 68,
  "A490-X": 84,
};

/**
 * AISC 360-22 Table J3.1 minimum bolt pretension Tb (kips) for Group 120 (A325)
 * and Group 150 (A490) structural bolts (0.70 × Fu × At rounded to nearest kip).
 */
export const BOLT_PRETENSION_TB_KIPS: Readonly<Record<"A325" | "A490", Readonly<Record<BoltDiameterIn, number>>>> = {
  A325: {
    0.625: 19,
    0.75: 28,
    0.875: 39,
    1.0: 51,
    1.125: 64,
    1.25: 81,
  },
  A490: {
    0.625: 24,
    0.75: 35,
    0.875: 49,
    1.0: 64,
    1.125: 80,
    1.25: 102,
  },
};

/** AISC 360-22 §J3.8 mean slip coefficient μ by faying surface class. */
export const SLIP_MU_BY_CLASS: Readonly<Record<SlipSurfaceClass, number>> = {
  A: 0.3,
  B: 0.5,
};

/**
 * AISC 360-22 §J3.8 slip-critical resistance/safety factors by hole type.
 * For eccentrically loaded bolt groups, bolt force directions vary around the
 * IC, so SSLT conservatively uses §J3.8(b) (φ = 0.85, Ω = 1.76) rather than
 * assuming all forces are perpendicular to the slots.
 */
export const SLIP_FACTORS_BY_HOLE: Readonly<Record<BoltHoleType, { readonly phi: number; readonly omega: number; readonly clause: string }>> = {
  STD: { phi: 1.0, omega: 1.5, clause: "J3.8(a)" },
  OVS: { phi: 0.85, omega: 1.76, clause: "J3.8(b)" },
  SSLT: { phi: 0.85, omega: 1.76, clause: "J3.8(b)" },
  LSLT: { phi: 0.7, omega: 2.14, clause: "J3.8(c)" },
};

export const PHI_BOLT_SHEAR_BEARING = 0.75;
export const OMEGA_BOLT_SHEAR_BEARING = 2.0;

/** Crawford & Kulak (1971) / AISC Manual Part 7 nonlinear load-deformation constants. */
export const ICR_DELTA_MAX_IN = 0.34;
export const ICR_MU = 10;
export const ICR_LAMBDA = 0.55;

const boltDiameterSchema = z.union([
  z.literal(0.625),
  z.literal(0.75),
  z.literal(0.875),
  z.literal(1.0),
  z.literal(1.125),
  z.literal(1.25),
]);

const boltGridSchema = z
  .object({
    /** Number of horizontal rows of bolts (along y, spaced by pitch_in). */
    rows: z.number().int().min(1).max(30),
    /** Number of vertical columns/lines of bolts (along x, spaced by gage_in). */
    cols: z.number().int().min(1).max(30),
    /** Vertical bolt spacing s between rows, in (required when rows > 1). */
    pitch_in: z.number().finite().positive().max(120).optional(),
    /** Horizontal gage g between vertical bolt lines, in (required when cols > 1). */
    gage_in: z.number().finite().positive().max(120).optional(),
  })
  .strict()
  .superRefine((g, ctx) => {
    const total = g.rows * g.cols;
    if (total < 2) {
      ctx.addIssue({ code: "custom", path: ["rows"], message: "Bolt grid must contain at least 2 bolts (rows × cols >= 2)" });
    }
    if (total > 200) {
      ctx.addIssue({ code: "custom", path: ["rows"], message: "Bolt grid cannot exceed 200 bolts" });
    }
    if (g.rows > 1 && g.pitch_in === undefined) {
      ctx.addIssue({ code: "custom", path: ["pitch_in"], message: "Provide positive pitch_in when rows > 1" });
    }
    if (g.cols > 1 && g.gage_in === undefined) {
      ctx.addIssue({ code: "custom", path: ["gage_in"], message: "Provide positive gage_in when cols > 1" });
    }
  });

const boltCoordSchema = z
  .object({
    x_in: z.number().finite().min(-1000).max(1000),
    y_in: z.number().finite().min(-1000).max(1000),
  })
  .strict();

const slipCriticalSchema = z
  .object({
    mu_class: z.enum(SLIP_CLASSES),
    hole_type: z.enum(BOLT_HOLE_TYPES),
    du: z.number().finite().min(0.5).max(2.0).default(1.13),
    hf: z.number().finite().min(0.5).max(1.0).default(1.0),
  })
  .strict();

const plateBearingSchema = z
  .object({
    /** Thickness of connected plate carrying the full single-bolt load, in. */
    t_in: z.number().finite().positive().max(24),
    /** Specified minimum tensile strength Fu of the connected plate, ksi. */
    fu_ksi: z.number().finite().min(30).max(150),
    /** Optional clear distance from hole edge to plate edge in direction of force, in. */
    lc_edge_in: z.number().finite().positive().max(60).optional(),
    /** Optional clear distance between adjacent hole edges, in. */
    lc_spacing_in: z.number().finite().positive().max(60).optional(),
    /** Whether deformation at the bolt hole at service load is a design consideration (default true). */
    deformation_considered: z.boolean().default(true),
  })
  .strict();

export const eccentricBoltGroupInputSchema = z
  .object({
    mark: z.string().trim().min(1).max(80).optional(),
    /** Regular grid bolt pattern. Provide either grid or bolts, not both. */
    grid: boltGridSchema.optional(),
    /** Arbitrary 2D bolt coordinates (at least 2 non-coincident bolts). Provide either bolts or grid, not both. */
    bolts: z.array(boltCoordSchema).min(2).max(200).optional(),
    /** Nominal bolt diameter db, in (5/8" through 1-1/4"). */
    bolt_diameter_in: boltDiameterSchema,
    /** Bolt grade and thread condition per AISC 360-22 Table J3.2. */
    bolt_grade: z.enum(BOLT_GRADES),
    /** Number of shear/slip planes per bolt (1 = single shear, 2 = double shear; default 1). */
    shear_planes: z.union([z.literal(1), z.literal(2)]).default(1),
    /** Optional slip-critical check per AISC 360-22 §J3.8 and Table J3.1. */
    slip_critical: slipCriticalSchema.optional(),
    /** Optional plate bearing and tearout check per AISC 360-22 §J3.10. */
    plate_bearing: plateBearingSchema.optional(),
    /** Applied factored (LRFD) or service (ASD) load magnitude, kips. */
    pu_kips: z.number().finite().positive().max(1_000_000),
    /** Angle of applied load measured from vertical downward (0° = vertical downward, 90° = horizontal +x; default 0°). */
    load_angle_deg: z.number().finite().min(0).max(90).default(0),
    /** Horizontal eccentricity ex from bolt group CG to load line reference point, in. */
    eccentricity_x_in: z.number().finite().min(-1000).max(1000),
    /** Vertical eccentricity ey from bolt group CG to load line reference point, in (default 0). */
    eccentricity_y_in: z.number().finite().min(-1000).max(1000).default(0),
    /** Design methodology: LRFD (default) or ASD. */
    design_method: z.enum(DESIGN_METHODS).default("LRFD"),
  })
  .strict()
  .superRefine((i, ctx) => {
    const hasGrid = i.grid !== undefined;
    const hasBolts = i.bolts !== undefined;
    if (!hasGrid && !hasBolts) {
      ctx.addIssue({ code: "custom", path: ["grid"], message: "Provide bolt geometry via grid or bolts" });
    }
    if (hasGrid && hasBolts) {
      ctx.addIssue({ code: "custom", path: ["bolts"], message: "Provide either grid or bolts, not both" });
    }
    if (i.bolts !== undefined) {
      for (let a = 0; a < i.bolts.length; a++) {
        const ba = i.bolts[a];
        if (!ba) continue;
        for (let b = a + 1; b < i.bolts.length; b++) {
          const bb = i.bolts[b];
          if (!bb) continue;
          if (Math.hypot(ba.x_in - bb.x_in, ba.y_in - bb.y_in) < 1e-6) {
            ctx.addIssue({
              code: "custom",
              path: ["bolts", b],
              message: `Bolt ${b + 1} is coincident with bolt ${a + 1}; all bolt coordinates must be distinct`,
            });
            return;
          }
        }
      }
    }
  });

export type EccentricBoltGroupInput = z.input<typeof eccentricBoltGroupInputSchema>;
export type EccentricBoltGroupParsed = z.output<typeof eccentricBoltGroupInputSchema>;

export interface EccentricBoltGroupOutputItem<T extends number | string | boolean | null = number | string | boolean | null> {
  readonly value: T;
  readonly unit: string | null;
  readonly basis: string;
}

export interface EccentricBoltForceDetail {
  readonly index: number;
  readonly number: number;
  readonly xIn: number;
  readonly yIn: number;
  readonly icrDistanceIn: number | null;
  readonly icrDeformationIn: number;
  readonly icrForceRatio: number;
  readonly elasticDirectX_kips: number;
  readonly elasticDirectY_kips: number;
  readonly elasticTorsionX_kips: number;
  readonly elasticTorsionY_kips: number;
  readonly elasticResultantKips: number;
}

export interface EccentricBoltGroupResult {
  readonly status: EccentricBoltGroupStatus;
  readonly designMethod: BoltDesignMethod;
  readonly patternKind: "grid" | "custom";
  readonly patternLabel: string;
  readonly boltCount: number;
  readonly centroidIn: { readonly x_in: number; readonly y_in: number };
  readonly polarInertiaIn2: number;
  readonly boltDiameterIn: BoltDiameterIn;
  readonly boltGrade: BoltGrade;
  readonly shearPlanes: 1 | 2;
  readonly boltAreaIn2: number;
  readonly fnvKsi: number;
  readonly puKips: number;
  readonly loadAngleDeg: number;
  readonly eccentricityXIn: number;
  readonly eccentricityYIn: number;
  readonly eccentricityPerpIn: number;
  readonly momentAboutCgKipIn: number;
  /** Instantaneous Center of Rotation (ICR) results. */
  readonly cIcr: number;
  readonly r0In: number | null;
  readonly icrCoordsRelCgIn: { readonly x_in: number; readonly y_in: number } | null;
  readonly icrEquilibriumResidual: number;
  readonly icrConverged: boolean;
  /** Elastic Vector Method results. */
  readonly cElastic: number;
  readonly icrToElasticRatio: number;
  readonly maxElasticBoltForceKips: number;
  readonly criticalBoltIndex: number;
  readonly criticalBoltNumber: number;
  readonly criticalBoltCoordsIn: { readonly x_in: number; readonly y_in: number };
  /** Single-bolt strengths (nominal and available per design_method). */
  readonly rnShearKips: number;
  readonly availShearKips: number;
  readonly rnBearingKips: number | null;
  readonly rnTearoutKips: number | null;
  readonly rnBearingGoverningKips: number | null;
  readonly availBearingKips: number | null;
  readonly bearingLimitMode: "plate_bearing" | "plate_tearout" | null;
  readonly tearoutChecked: boolean;
  readonly tbKips: number | null;
  readonly muSlip: number | null;
  readonly duSlip: number | null;
  readonly hfSlip: number | null;
  readonly rnSlipKips: number | null;
  readonly availSlipKips: number | null;
  readonly slipFactor: number | null;
  readonly governingLimitState: BoltGoverningLimitState;
  readonly singleBoltAvailKips: number;
  readonly phiRnKips: number | null;
  readonly rnOmegaKips: number | null;
  /** Group available strengths and utilizations. */
  readonly groupAvailIcrKips: number;
  readonly groupAvailElasticKips: number;
  readonly phiRnIcrKips: number | null;
  readonly phiRnElasticKips: number | null;
  readonly rnOmegaIcrKips: number | null;
  readonly rnOmegaElasticKips: number | null;
  readonly utilizationIcr: number;
  readonly utilizationElastic: number;
  readonly passesIcr: boolean;
  readonly passesElastic: boolean;
  readonly bolts: readonly EccentricBoltForceDetail[];
  readonly outputs: Readonly<Record<string, EccentricBoltGroupOutputItem>>;
}

function aisc360(clause: string, detail: string): CalcCitation {
  return {
    source: "code",
    code: "ANSI/AISC 360",
    edition: "2022",
    clause,
    detail,
    text: `ANSI/AISC 360-22 ${clause}: ${detail}`,
  };
}

function aiscManual(clause: string, detail: string): CalcCitation {
  return {
    source: "code",
    code: "AISC Steel Construction Manual",
    edition: "16th Ed.",
    clause,
    detail,
    text: `AISC Manual (16th Ed.) ${clause}: ${detail}`,
  };
}

const CITE_ICR = aiscManual(
  "Part 7 (Tables 7-6 to 7-13)",
  "Instantaneous Center of Rotation method using Crawford & Kulak (1971) R_i = R_ult·(1 - exp(-10·delta_i))^0.55 with delta_max = 0.34 in",
);
const CITE_ELASTIC = aiscManual("Part 7 (Elastic Method)", "Elastic vector method using polar moment of inertia Jp = sum(x_i^2 + y_i^2)");
const CITE_BOLT_SHEAR = aisc360("J3.7, Table J3.2", "Nominal bolt shear strength rn = Fnv·Ab·ns (φ = 0.75 LRFD, Ω = 2.00 ASD)");
const CITE_BEARING = aisc360("J3.10", "Bearing and tearout strength at bolt holes (φ = 0.75 LRFD, Ω = 2.00 ASD)");
const CITE_SLIP = aisc360("J3.8, Table J3.1, Eq. J3-4", "Slip-critical available strength rn = μ·Du·hf·Tb·ns with hole-type φ/Ω");
const CITE_GIVEN_INPUTS: CalcCitation = {
  source: "design_criteria",
  code: "Calc inputs",
  edition: null,
  clause: "bolt group geometry and applied load as given",
  detail: "Bolt pattern coordinates, fastener specification, applied load magnitude, angle, and eccentricities supplied by the engineer",
  text: "Bolt group geometry and applied load as given (calc inputs)",
};

function resolveRawBolts(i: EccentricBoltGroupParsed): {
  readonly rawBolts: readonly { readonly x_in: number; readonly y_in: number }[];
  readonly patternKind: "grid" | "custom";
  readonly patternLabel: string;
} {
  if (i.grid) {
    const { rows, cols } = i.grid;
    const s = i.grid.pitch_in ?? 0;
    const g = i.grid.gage_in ?? 0;
    const out: { x_in: number; y_in: number }[] = [];
    for (let c = 0; c < cols; c++) {
      const x = (c - (cols - 1) / 2) * g;
      for (let r = 0; r < rows; r++) {
        const y = ((rows - 1) / 2 - r) * s;
        out.push({ x_in: x, y_in: y });
      }
    }
    const spacingParts: string[] = [];
    if (rows > 1) spacingParts.push(`s = ${s} in`);
    if (cols > 1) spacingParts.push(`g = ${g} in`);
    return {
      rawBolts: out,
      patternKind: "grid",
      patternLabel: `${cols} col${cols > 1 ? "s" : ""} × ${rows} row${rows > 1 ? "s" : ""} (${rows * cols} bolts${spacingParts.length ? `, ${spacingParts.join(", ")}` : ""})`,
    };
  }
  const bolts = i.bolts ?? [];
  return {
    rawBolts: bolts,
    patternKind: "custom",
    patternLabel: `Custom ${bolts.length}-bolt pattern`,
  };
}

interface IcrSolution {
  readonly cIcr: number;
  readonly r0In: number | null;
  readonly icrCoordsRelCgIn: { readonly x_in: number; readonly y_in: number } | null;
  readonly equilibriumResidual: number;
  readonly converged: boolean;
  readonly boltDistances: readonly (number | null)[];
  readonly boltDeformations: readonly number[];
  readonly boltForceRatios: readonly number[];
}

/**
 * Solve exact 3-DOF static equilibrium for the Instantaneous Center of Rotation
 * in the load-aligned coordinate system (u, v) where the load acts downward
 * (-v) along u = e >= 0.
 *
 * For any fixed u_ic, horizontal equilibrium F_u(u_ic, v_ic) = 0 is strictly
 * increasing in v_ic across [min(v_i), max(v_i)], guaranteeing a unique inner
 * root v_ic*(u_ic). Outer bisection on u_ic in (-inf, e] solves
 * M_ic(u_ic, v_ic*) - F_v(u_ic, v_ic*) * (e - u_ic) = 0 to < 1e-10.
 */
function solveIcr2D(
  relBolts: readonly { readonly x: number; readonly y: number }[],
  ex: number,
  ey: number,
  angleDeg: number,
): IcrSolution {
  const n = relBolts.length;
  const theta = (angleDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  // Load direction u_load = (sinT, -cosT).
  // Right-handed load-aligned axes: e1 = (cosT, sinT), e2 = (-sinT, cosT), so load is -e2.
  const ePerpSigned = ex * cosT + ey * sinT;
  const flip = ePerpSigned < 0 ? -1 : 1;
  const e = Math.abs(ePerpSigned);

  if (e < 1e-9) {
    // Pure concentric shear: no rotation (r0 -> infinity), every bolt shares load equally.
    return {
      cIcr: n,
      r0In: null,
      icrCoordsRelCgIn: null,
      equilibriumResidual: 0,
      converged: true,
      boltDistances: relBolts.map(() => null),
      boltDeformations: relBolts.map(() => ICR_DELTA_MAX_IN),
      boltForceRatios: relBolts.map(() => 1),
    };
  }

  const uv = relBolts.map((b) => ({
    u: flip * (b.x * cosT + b.y * sinT),
    v: -b.x * sinT + b.y * cosT,
  }));

  let vMin = Infinity;
  let vMax = -Infinity;
  let uMin = Infinity;
  for (const p of uv) {
    if (p.v < vMin) vMin = p.v;
    if (p.v > vMax) vMax = p.v;
    if (p.u < uMin) uMin = p.u;
  }

  const evalAt = (uic: number, vic: number) => {
    let dMax = 0;
    const ds = new Array<number>(n);
    for (let k = 0; k < n; k++) {
      const p = uv[k];
      const d = p ? Math.hypot(p.u - uic, p.v - vic) : 0;
      ds[k] = d;
      if (d > dMax) dMax = d;
    }
    let fu = 0;
    let fv = 0;
    let mic = 0;
    const deltas = new Array<number>(n);
    const ratios = new Array<number>(n);
    for (let k = 0; k < n; k++) {
      const p = uv[k];
      const d = ds[k] ?? 0;
      if (!p || d < 1e-12 || dMax < 1e-12) {
        deltas[k] = 0;
        ratios[k] = 0;
        continue;
      }
      const delta = ICR_DELTA_MAX_IN * (d / dMax);
      const r = Math.pow(1 - Math.exp(-ICR_MU * delta), ICR_LAMBDA);
      deltas[k] = delta;
      ratios[k] = r;
      fu += (-(p.v - vic) / d) * r;
      fv += ((p.u - uic) / d) * r;
      mic += d * r;
    }
    const eqM = mic - fv * (e - uic);
    return { fu, fv, mic, eqM, ds, deltas, ratios };
  };

  const solveVic = (uic: number) => {
    if (vMax - vMin < 1e-12) {
      const res = evalAt(uic, vMin);
      return { vic: vMin, ...res };
    }
    let lo = vMin;
    let hi = vMax;
    for (let iter = 0; iter < 60; iter++) {
      const mid = 0.5 * (lo + hi);
      if (evalAt(uic, mid).fu < 0) lo = mid;
      else hi = mid;
    }
    const vic = 0.5 * (lo + hi);
    return { vic, ...evalAt(uic, vic) };
  };

  const scale = Math.max(1, vMax - vMin, Math.abs(uMin), e);
  let hi = e;
  let lo = Math.min(uMin, 0) - scale;
  while (solveVic(lo).eqM >= 0 && lo > -1e9) {
    lo *= 4;
  }

  for (let iter = 0; iter < 70; iter++) {
    const mid = 0.5 * (lo + hi);
    if (solveVic(mid).eqM < 0) lo = mid;
    else hi = mid;
  }
  const uic = 0.5 * (lo + hi);
  const sol = solveVic(uic);

  // Transform IC back to CG-relative (x, y) coordinates:
  // u = flip * (x cosT + y sinT), v = -x sinT + y cosT
  // Let uUnflipped = flip * uic => x = uUnflipped * cosT - vic * sinT, y = uUnflipped * sinT + vic * cosT
  const uUnflipped = flip * uic;
  const xIc = uUnflipped * cosT - sol.vic * sinT;
  const yIc = uUnflipped * sinT + sol.vic * cosT;
  const r0In = Math.hypot(xIc, yIc);
  const momentScale = Math.max(1, sol.mic);
  const residual = Math.max(Math.abs(sol.fu), Math.abs(sol.eqM) / momentScale);

  return {
    cIcr: sol.fv,
    r0In,
    icrCoordsRelCgIn: { x_in: xIc, y_in: yIc },
    equilibriumResidual: residual,
    converged: residual < 1e-6 && sol.fv > 0,
    boltDistances: sol.ds,
    boltDeformations: sol.deltas,
    boltForceRatios: sol.ratios,
  };
}

/** Pure AISC 16th Ed. Part 7 / AISC 360-22 Chapter J eccentrically loaded bolt group calculation. */
export function eccentricBoltGroup(i: EccentricBoltGroupParsed): EccentricBoltGroupResult {
  const { rawBolts, patternKind, patternLabel } = resolveRawBolts(i);
  const n = rawBolts.length;
  const cx = rawBolts.reduce((s, b) => s + b.x_in, 0) / n;
  const cy = rawBolts.reduce((s, b) => s + b.y_in, 0) / n;
  const relBolts = rawBolts.map((b) => ({ x: b.x_in - cx, y: b.y_in - cy }));
  const polarInertiaIn2 = relBolts.reduce((s, b) => s + b.x * b.x + b.y * b.y, 0);
  if (polarInertiaIn2 <= 1e-12) {
    throw new CalcRangeError();
  }

  const theta = (i.load_angle_deg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const ex = i.eccentricity_x_in;
  const ey = i.eccentricity_y_in;

  // Load vector P = (P sinT, -P cosT) acting at (ex, ey) relative to CG
  const px = i.pu_kips * sinT;
  const py = -i.pu_kips * cosT;
  const momentAboutCgKipIn = ex * py - ey * px; // signed M_z (CW negative)
  const eccentricityPerpIn = Math.abs(ex * cosT + ey * sinT);

  // 1. Exact 2D Instantaneous Center of Rotation (ICR)
  const icr = solveIcr2D(relBolts, ex, ey, i.load_angle_deg);

  // 2. Side-by-side Elastic Vector Method
  const rdx = px / n;
  const rdy = py / n;
  let maxElasticBoltForceKips = 0;
  let criticalBoltIndex = 0;

  const boltDetails: EccentricBoltForceDetail[] = relBolts.map((b, idx) => {
    const rtx = (-momentAboutCgKipIn * b.y) / polarInertiaIn2;
    const rty = (momentAboutCgKipIn * b.x) / polarInertiaIn2;
    const rx = rdx + rtx;
    const ry = rdy + rty;
    const resultant = Math.hypot(rx, ry);
    if (resultant > maxElasticBoltForceKips + 1e-12) {
      maxElasticBoltForceKips = resultant;
      criticalBoltIndex = idx;
    }
    return {
      index: idx,
      number: idx + 1,
      xIn: b.x,
      yIn: b.y,
      icrDistanceIn: icr.boltDistances[idx] ?? null,
      icrDeformationIn: icr.boltDeformations[idx] ?? 0,
      icrForceRatio: icr.boltForceRatios[idx] ?? 0,
      elasticDirectX_kips: rdx,
      elasticDirectY_kips: rdy,
      elasticTorsionX_kips: rtx,
      elasticTorsionY_kips: rty,
      elasticResultantKips: resultant,
    };
  });

  const cElastic = i.pu_kips / maxElasticBoltForceKips;
  const icrToElasticRatio = icr.cIcr / cElastic;
  const critBolt = relBolts[criticalBoltIndex] ?? { x: 0, y: 0 };

  // 3. Single-bolt available strength (AISC 360-22 Chapter J)
  const isLrfd = i.design_method === "LRFD";
  const db = i.bolt_diameter_in;
  const boltAreaIn2 = (Math.PI * db * db) / 4;
  const fnvKsi = BOLT_FNV_KSI[i.bolt_grade];
  const rnShearKips = fnvKsi * boltAreaIn2 * i.shear_planes;
  const availShearKips = isLrfd ? PHI_BOLT_SHEAR_BEARING * rnShearKips : rnShearKips / OMEGA_BOLT_SHEAR_BEARING;

  let rnBearingKips: number | null = null;
  let rnTearoutKips: number | null = null;
  let rnBearingGoverningKips: number | null = null;
  let availBearingKips: number | null = null;
  let bearingLimitMode: "plate_bearing" | "plate_tearout" | null = null;
  let tearoutChecked = false;

  if (i.plate_bearing) {
    const pb = i.plate_bearing;
    const brgCoeff = pb.deformation_considered ? 2.4 : 3.0;
    const tearCoeff = pb.deformation_considered ? 1.2 : 1.5;
    rnBearingKips = brgCoeff * db * pb.t_in * pb.fu_ksi;
    const lcs = [pb.lc_edge_in, pb.lc_spacing_in].filter((v): v is number => v !== undefined);
    if (lcs.length > 0) {
      tearoutChecked = true;
      const lcMin = Math.min(...lcs);
      rnTearoutKips = tearCoeff * lcMin * pb.t_in * pb.fu_ksi;
    }
    if (rnTearoutKips !== null && rnTearoutKips < rnBearingKips) {
      rnBearingGoverningKips = rnTearoutKips;
      bearingLimitMode = "plate_tearout";
    } else {
      rnBearingGoverningKips = rnBearingKips;
      bearingLimitMode = "plate_bearing";
    }
    availBearingKips = isLrfd
      ? PHI_BOLT_SHEAR_BEARING * rnBearingGoverningKips
      : rnBearingGoverningKips / OMEGA_BOLT_SHEAR_BEARING;
  }

  let tbKips: number | null = null;
  let muSlip: number | null = null;
  let duSlip: number | null = null;
  let hfSlip: number | null = null;
  let rnSlipKips: number | null = null;
  let availSlipKips: number | null = null;
  let slipFactor: number | null = null;

  if (i.slip_critical) {
    const sc = i.slip_critical;
    const groupKey = i.bolt_grade.startsWith("A490") ? "A490" : "A325";
    tbKips = BOLT_PRETENSION_TB_KIPS[groupKey][db];
    muSlip = SLIP_MU_BY_CLASS[sc.mu_class];
    duSlip = sc.du;
    hfSlip = sc.hf;
    rnSlipKips = muSlip * duSlip * hfSlip * tbKips * i.shear_planes;
    const factors = SLIP_FACTORS_BY_HOLE[sc.hole_type];
    slipFactor = isLrfd ? factors.phi : factors.omega;
    availSlipKips = isLrfd ? factors.phi * rnSlipKips : rnSlipKips / factors.omega;
  }

  let governingLimitState: BoltGoverningLimitState = "bolt_shear";
  let singleBoltAvailKips = availShearKips;
  if (availBearingKips !== null && availBearingKips < singleBoltAvailKips) {
    singleBoltAvailKips = availBearingKips;
    governingLimitState = bearingLimitMode ?? "plate_bearing";
  }
  if (availSlipKips !== null && availSlipKips < singleBoltAvailKips) {
    singleBoltAvailKips = availSlipKips;
    governingLimitState = "slip_critical";
  }

  const groupAvailIcrKips = icr.cIcr * singleBoltAvailKips;
  const groupAvailElasticKips = cElastic * singleBoltAvailKips;
  const utilizationIcr = i.pu_kips / groupAvailIcrKips;
  const utilizationElastic = i.pu_kips / groupAvailElasticKips;
  const passesIcr = i.pu_kips <= groupAvailIcrKips + 1e-9;
  const passesElastic = i.pu_kips <= groupAvailElasticKips + 1e-9;
  const status: EccentricBoltGroupStatus = passesIcr ? "PASS" : "FAIL";

  const finiteNums = [
    polarInertiaIn2,
    eccentricityPerpIn,
    icr.cIcr,
    cElastic,
    icrToElasticRatio,
    maxElasticBoltForceKips,
    boltAreaIn2,
    rnShearKips,
    availShearKips,
    singleBoltAvailKips,
    groupAvailIcrKips,
    groupAvailElasticKips,
    utilizationIcr,
    utilizationElastic,
  ];
  if (!finiteNums.every((v) => Number.isFinite(v))) {
    throw new CalcRangeError();
  }

  const availBasis =
    governingLimitState === "slip_critical"
      ? CITE_SLIP.text
      : governingLimitState === "bolt_shear"
        ? CITE_BOLT_SHEAR.text
        : CITE_BEARING.text;

  const outputs: Readonly<Record<string, EccentricBoltGroupOutputItem>> = {
    bolt_count: { value: n, unit: "1", basis: CITE_GIVEN_INPUTS.text },
    design_method: { value: i.design_method, unit: null, basis: CITE_GIVEN_INPUTS.text },
    eccentricity_perp_in: { value: roundTo(eccentricityPerpIn, 3), unit: "in", basis: CITE_GIVEN_INPUTS.text },
    polar_inertia_in2: { value: roundTo(polarInertiaIn2, 2), unit: "in2", basis: CITE_ELASTIC.text },
    c_icr: { value: roundTo(icr.cIcr, 4), unit: "1", basis: CITE_ICR.text },
    r0_in: { value: icr.r0In !== null ? roundTo(icr.r0In, 4) : null, unit: icr.r0In !== null ? "in" : null, basis: CITE_ICR.text },
    c_elastic: { value: roundTo(cElastic, 4), unit: "1", basis: CITE_ELASTIC.text },
    icr_to_elastic_ratio: { value: roundTo(icrToElasticRatio, 4), unit: "ratio", basis: `${CITE_ICR.text}; ${CITE_ELASTIC.text}` },
    governing_limit_state: { value: governingLimitState, unit: null, basis: availBasis },
    single_bolt_avail_kips: { value: roundTo(singleBoltAvailKips, 3), unit: "kip", basis: availBasis },
    single_bolt_shear_avail_kips: { value: roundTo(availShearKips, 3), unit: "kip", basis: CITE_BOLT_SHEAR.text },
    single_bolt_bearing_avail_kips: {
      value: availBearingKips !== null ? roundTo(availBearingKips, 3) : null,
      unit: availBearingKips !== null ? "kip" : null,
      basis: CITE_BEARING.text,
    },
    single_bolt_slip_avail_kips: {
      value: availSlipKips !== null ? roundTo(availSlipKips, 3) : null,
      unit: availSlipKips !== null ? "kip" : null,
      basis: CITE_SLIP.text,
    },
    group_avail_icr_kips: { value: roundTo(groupAvailIcrKips, 2), unit: "kip", basis: `${CITE_ICR.text}; ${availBasis}` },
    group_avail_elastic_kips: { value: roundTo(groupAvailElasticKips, 2), unit: "kip", basis: `${CITE_ELASTIC.text}; ${availBasis}` },
    max_elastic_bolt_force_kips: { value: roundTo(maxElasticBoltForceKips, 3), unit: "kip", basis: CITE_ELASTIC.text },
    critical_bolt_index: { value: criticalBoltIndex + 1, unit: null, basis: CITE_ELASTIC.text },
    utilization_icr: { value: roundTo(utilizationIcr, 3), unit: "ratio", basis: `${CITE_ICR.text}; ${availBasis}` },
    utilization_elastic: { value: roundTo(utilizationElastic, 3), unit: "ratio", basis: `${CITE_ELASTIC.text}; ${availBasis}` },
    status: { value: status, unit: null, basis: "Governing AISC 16th Ed. Manual Part 7 ICR bolt group utilization (Pu <= available capacity)" },
  };

  return {
    status,
    designMethod: i.design_method,
    patternKind,
    patternLabel,
    boltCount: n,
    centroidIn: { x_in: cx, y_in: cy },
    polarInertiaIn2,
    boltDiameterIn: db,
    boltGrade: i.bolt_grade,
    shearPlanes: i.shear_planes,
    boltAreaIn2,
    fnvKsi,
    puKips: i.pu_kips,
    loadAngleDeg: i.load_angle_deg,
    eccentricityXIn: ex,
    eccentricityYIn: ey,
    eccentricityPerpIn,
    momentAboutCgKipIn,
    cIcr: icr.cIcr,
    r0In: icr.r0In,
    icrCoordsRelCgIn: icr.icrCoordsRelCgIn,
    icrEquilibriumResidual: icr.equilibriumResidual,
    icrConverged: icr.converged,
    cElastic,
    icrToElasticRatio,
    maxElasticBoltForceKips,
    criticalBoltIndex,
    criticalBoltNumber: criticalBoltIndex + 1,
    criticalBoltCoordsIn: { x_in: critBolt.x, y_in: critBolt.y },
    rnShearKips,
    availShearKips,
    rnBearingKips,
    rnTearoutKips,
    rnBearingGoverningKips,
    availBearingKips,
    bearingLimitMode,
    tearoutChecked,
    tbKips,
    muSlip,
    duSlip,
    hfSlip,
    rnSlipKips,
    availSlipKips,
    slipFactor,
    governingLimitState,
    singleBoltAvailKips,
    phiRnKips: isLrfd ? singleBoltAvailKips : null,
    rnOmegaKips: isLrfd ? null : singleBoltAvailKips,
    groupAvailIcrKips,
    groupAvailElasticKips,
    phiRnIcrKips: isLrfd ? groupAvailIcrKips : null,
    phiRnElasticKips: isLrfd ? groupAvailElasticKips : null,
    rnOmegaIcrKips: isLrfd ? null : groupAvailIcrKips,
    rnOmegaElasticKips: isLrfd ? null : groupAvailElasticKips,
    utilizationIcr,
    utilizationElastic,
    passesIcr,
    passesElastic,
    bolts: boltDetails,
    outputs,
  };
}

type Output = CalcOutput<EccentricBoltGroupResult>;

export function runEccentricBoltGroup(i: EccentricBoltGroupParsed): Output {
  const r = eccentricBoltGroup(i);
  const availCite =
    r.governingLimitState === "slip_critical"
      ? CITE_SLIP
      : r.governingLimitState === "bolt_shear"
        ? CITE_BOLT_SHEAR
        : CITE_BEARING;
  const capSym = r.designMethod === "LRFD" ? "φRn" : "Rn/Ω";
  const singleSym = r.designMethod === "LRFD" ? "φrn" : "rn/Ω";
  const demandSym = r.designMethod === "LRFD" ? "Pu" : "Pa";

  const values: CalcValueRow[] = [
    { key: "bolt_count", label: "Number of bolts n", value: r.boltCount, unit: "1", cite: [CITE_GIVEN_INPUTS] },
    { key: "design_method", label: "Design method", value: r.designMethod, unit: null, cite: [CITE_GIVEN_INPUTS] },
    { key: "eccentricity_perp_in", label: "Perpendicular eccentricity e", value: roundTo(r.eccentricityPerpIn, 3), unit: "in", cite: [CITE_GIVEN_INPUTS] },
    { key: "polar_inertia_in2", label: "Polar moment of inertia Jp", value: roundTo(r.polarInertiaIn2, 2), unit: "in2", cite: [CITE_ELASTIC] },
    { key: "c_icr", label: "ICR bolt group coefficient C_icr", value: roundTo(r.cIcr, 4), unit: "1", cite: [CITE_ICR] },
    {
      key: "r0_in",
      label: "Instantaneous center distance r0 from CG",
      value: r.r0In !== null ? roundTo(r.r0In, 4) : null,
      unit: r.r0In !== null ? "in" : null,
      cite: [CITE_ICR],
    },
    { key: "c_elastic", label: "Elastic vector coefficient C_elastic", value: roundTo(r.cElastic, 4), unit: "1", cite: [CITE_ELASTIC] },
    {
      key: "icr_to_elastic_ratio",
      label: "ICR-to-elastic capacity ratio C_icr / C_elastic",
      value: roundTo(r.icrToElasticRatio, 4),
      unit: "ratio",
      cite: [CITE_ICR, CITE_ELASTIC],
    },
    { key: "governing_limit_state", label: "Governing single-bolt limit state", value: r.governingLimitState, unit: null, cite: [availCite] },
    {
      key: "single_bolt_avail_kips",
      label: `Governing single-bolt available strength (${singleSym})`,
      value: roundTo(r.singleBoltAvailKips, 3),
      unit: "kip",
      cite: [availCite],
    },
    {
      key: "single_bolt_shear_avail_kips",
      label: `Single-bolt shear strength (${singleSym},shear)`,
      value: roundTo(r.availShearKips, 3),
      unit: "kip",
      cite: [CITE_BOLT_SHEAR],
    },
    {
      key: "single_bolt_bearing_avail_kips",
      label: `Single-bolt bearing/tearout strength (${singleSym},brg)`,
      value: r.availBearingKips !== null ? roundTo(r.availBearingKips, 3) : null,
      unit: r.availBearingKips !== null ? "kip" : null,
      cite: [CITE_BEARING],
    },
    {
      key: "single_bolt_slip_avail_kips",
      label: `Single-bolt slip-critical strength (${singleSym},slip)`,
      value: r.availSlipKips !== null ? roundTo(r.availSlipKips, 3) : null,
      unit: r.availSlipKips !== null ? "kip" : null,
      cite: [CITE_SLIP],
    },
    {
      key: "group_avail_icr_kips",
      label: `Bolt group ICR available capacity (${capSym},icr)`,
      value: roundTo(r.groupAvailIcrKips, 2),
      unit: "kip",
      cite: [CITE_ICR, availCite],
    },
    {
      key: "group_avail_elastic_kips",
      label: `Bolt group elastic available capacity (${capSym},elastic)`,
      value: roundTo(r.groupAvailElasticKips, 2),
      unit: "kip",
      cite: [CITE_ELASTIC, availCite],
    },
    {
      key: "max_elastic_bolt_force_kips",
      label: "Maximum elastic bolt resultant force R_e,max",
      value: roundTo(r.maxElasticBoltForceKips, 3),
      unit: "kip",
      cite: [CITE_ELASTIC],
    },
    {
      key: "critical_bolt_index",
      label: "Critical bolt number (1-based)",
      value: r.criticalBoltNumber,
      unit: null,
      cite: [CITE_ELASTIC],
    },
    {
      key: "utilization_icr",
      label: `ICR demand-to-capacity utilization (${demandSym} / ${capSym},icr)`,
      value: roundTo(r.utilizationIcr, 3),
      unit: "ratio",
      cite: [CITE_ICR, availCite, CITE_GIVEN_INPUTS],
    },
    {
      key: "utilization_elastic",
      label: `Elastic demand-to-capacity utilization (${demandSym} / ${capSym},elastic)`,
      value: roundTo(r.utilizationElastic, 3),
      unit: "ratio",
      cite: [CITE_ELASTIC, availCite, CITE_GIVEN_INPUTS],
    },
    { key: "status", label: "Bolt group check status (ICR)", value: r.status, unit: null, cite: [CITE_ICR, availCite] },
  ];

  const bearingDetail = i.plate_bearing
    ? `Plate bearing (§J3.10, t = ${i.plate_bearing.t_in} in, Fu = ${i.plate_bearing.fu_ksi} ksi, deformation ${i.plate_bearing.deformation_considered ? "considered" : "not considered"}): rn,brg = ${roundTo(r.rnBearingKips ?? 0, 2)} kip${
        r.rnTearoutKips !== null ? `, rn,tear = ${roundTo(r.rnTearoutKips, 2)} kip` : " (tearout not checked: no lc provided)"
      } → ${singleSym},brg = ${roundTo(r.availBearingKips ?? 0, 3)} kip (${r.bearingLimitMode})`
    : "Plate bearing/tearout (§J3.10): not requested";

  const slipDetail = i.slip_critical
    ? `Slip-critical (§J3.8, Class ${i.slip_critical.mu_class} μ = ${r.muSlip}, ${i.slip_critical.hole_type} hole, Du = ${r.duSlip}, hf = ${r.hfSlip}, Table J3.1 Tb = ${r.tbKips} kip, ns = ${r.shearPlanes}): rn,slip = ${roundTo(r.rnSlipKips ?? 0, 2)} kip → ${singleSym},slip = ${roundTo(r.availSlipKips ?? 0, 3)} kip`
    : "Slip-critical (§J3.8): not requested";

  const steps: CalcStepRow[] = [
    {
      label: "Bolt group geometry & loading",
      detail: `${r.patternLabel}; CG = (${roundTo(r.centroidIn.x_in, 3)}, ${roundTo(r.centroidIn.y_in, 3)}) in, Jp = ${roundTo(r.polarInertiaIn2, 2)} in²; ${demandSym} = ${r.puKips} kip at ${r.loadAngleDeg}° from vertical, (ex, ey) = (${r.eccentricityXIn}, ${r.eccentricityYIn}) in → perpendicular eccentricity e = ${roundTo(r.eccentricityPerpIn, 3)} in, |M| = ${roundTo(Math.abs(r.momentAboutCgKipIn), 2)} kip·in`,
      cite: [CITE_GIVEN_INPUTS, CITE_ELASTIC],
    },
    {
      label: "Single-bolt shear strength (§J3.7, Table J3.2)",
      detail: `${r.boltDiameterIn} in ${r.boltGrade} (Ab = ${roundTo(r.boltAreaIn2, 4)} in², Fnv = ${r.fnvKsi} ksi, ${r.shearPlanes} shear plane${r.shearPlanes > 1 ? "s" : ""}): rn,shear = ${roundTo(r.rnShearKips, 2)} kip → ${singleSym},shear = ${roundTo(r.availShearKips, 3)} kip (${r.designMethod})`,
      cite: [CITE_BOLT_SHEAR],
    },
    {
      label: "Optional plate bearing & slip-critical checks",
      detail: `${bearingDetail}; ${slipDetail}. Governing single-bolt strength: ${singleSym} = ${roundTo(r.singleBoltAvailKips, 3)} kip (${r.governingLimitState})`,
      cite: [CITE_BOLT_SHEAR, ...(i.plate_bearing ? [CITE_BEARING] : []), ...(i.slip_critical ? [CITE_SLIP] : [])],
    },
    {
      label: "Instantaneous Center of Rotation (ICR, AISC Part 7)",
      detail:
        r.r0In !== null && r.icrCoordsRelCgIn !== null
          ? `IC at (${roundTo(r.icrCoordsRelCgIn.x_in, 3)}, ${roundTo(r.icrCoordsRelCgIn.y_in, 3)}) in from CG (r0 = ${roundTo(r.r0In, 4)} in), C_icr = ${roundTo(r.cIcr, 4)} (equilibrium residual = ${r.icrEquilibriumResidual.toExponential(2)}) → ${capSym},icr = ${roundTo(r.groupAvailIcrKips, 2)} kip`
          : `Concentric loading (e = 0): C_icr = n = ${r.boltCount} → ${capSym},icr = ${roundTo(r.groupAvailIcrKips, 2)} kip`,
      cite: [CITE_ICR, availCite],
    },
    {
      label: "Elastic Vector Method comparison & governing check",
      detail: `C_elastic = ${roundTo(r.cElastic, 4)} (ICR / Elastic = ${roundTo(r.icrToElasticRatio, 3)}), critical bolt #${r.criticalBoltNumber} at (${roundTo(r.criticalBoltCoordsIn.x_in, 2)}, ${roundTo(r.criticalBoltCoordsIn.y_in, 2)}) in with R_e,max = ${roundTo(r.maxElasticBoltForceKips, 3)} kip → ${capSym},elastic = ${roundTo(r.groupAvailElasticKips, 2)} kip. Governing ICR utilization = ${roundTo(r.utilizationIcr, 3)} (${r.status})`,
      cite: [CITE_ELASTIC, CITE_ICR],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (!r.icrConverged) {
    issues.push({
      severity: "error",
      message: `ICR equilibrium solver did not converge within tolerance (residual = ${r.icrEquilibriumResidual.toExponential(2)}).`,
      cite: [CITE_ICR],
    });
  }
  if (!r.passesIcr) {
    issues.push({
      severity: "error",
      message: `Bolt group FAIL (${r.designMethod} ICR): ${demandSym} = ${roundTo(r.puKips, 2)} kip exceeds ${capSym},icr = ${roundTo(r.groupAvailIcrKips, 2)} kip (utilization = ${roundTo(r.utilizationIcr, 3)}, governing single-bolt state: ${r.governingLimitState}).`,
      cite: [CITE_ICR, availCite],
    });
  } else if (!r.passesElastic) {
    issues.push({
      severity: "info",
      message: `Passes by AISC Part 7 ICR (${demandSym}/${capSym},icr = ${roundTo(r.utilizationIcr, 3)}), while conservative Elastic Vector Method would exceed capacity (${demandSym}/${capSym},elastic = ${roundTo(r.utilizationElastic, 3)}; C_icr / C_elastic = ${roundTo(r.icrToElasticRatio, 3)}).`,
      cite: [CITE_ICR, CITE_ELASTIC],
    });
  }
  if (i.plate_bearing && !r.tearoutChecked) {
    issues.push({
      severity: "warning",
      message: "Plate bearing was evaluated, but tearout (§J3.10(b)) was not checked because neither lc_edge_in nor lc_spacing_in was provided.",
      cite: [CITE_BEARING],
    });
  }
  if (i.slip_critical?.hole_type === "SSLT") {
    issues.push({
      severity: "info",
      message: "Short-slotted holes (SSLT) in an eccentrically loaded bolt group conservatively use §J3.8(b) factors (φ = 0.85, Ω = 1.76) because individual bolt force vectors are not all perpendicular to the slots.",
      cite: [CITE_SLIP],
    });
  }
  issues.push({ severity: "info", message: ECCENTRIC_BOLT_GROUP_SCOPE_NOTE, cite: [CITE_ICR, CITE_BOLT_SHEAR] });
  issues.push({ severity: "info", message: ECCENTRIC_BOLT_GROUP_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const ECCENTRIC_BOLT_GROUP_EXAMPLE: EccentricBoltGroupInput = {
  mark: "BG-101",
  grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3 },
  bolt_diameter_in: 0.875,
  bolt_grade: "A490-X",
  shear_planes: 2,
  pu_kips: 140,
  load_angle_deg: 0,
  eccentricity_x_in: 10,
  eccentricity_y_in: 0,
  design_method: "LRFD",
};

export const ECCENTRIC_BOLT_GROUP_CALC = defineCalc({
  id: ECCENTRIC_BOLT_GROUP_CALC_ID,
  version: ECCENTRIC_BOLT_GROUP_CALC_VERSION,
  domain: "struct",
  title: "AISC 360-22 eccentric bolt group analysis (ICR & elastic vector)",
  summary:
    "Eccentrically loaded bolt group shear analysis per AISC Steel Construction Manual (16th Ed.) Part 7 and ANSI/AISC 360-22 Chapter J: exact 2D Instantaneous Center of Rotation (Crawford & Kulak nonlinear load-deformation law) and Elastic Vector Method side-by-side, with single-bolt shear (§J3.7), optional plate bearing/tearout (§J3.10), and optional slip-critical (§J3.8, Table J3.1) checks in LRFD or ASD.",
  codeFamily: null,
  needsModel: false,
  input: eccentricBoltGroupInputSchema,
  example: ECCENTRIC_BOLT_GROUP_EXAMPLE,
  references: ECCENTRIC_BOLT_GROUP_REFERENCES,
  run: (input) => runEccentricBoltGroup(input),
});
