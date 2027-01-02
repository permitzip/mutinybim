// SPDX-License-Identifier: Apache-2.0
import { bearingFactors, solveIcr2D } from "./bolt-group-mechanics";
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { CalcRangeError, givenCite, notChecked, roundTo, sourced, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { STEEL_SHEAR_TAB_CALC_ID, STEEL_SHEAR_TAB_CALC_VERSION } from "./steel-shear-tab-id";
import { STEEL_SHEAR_TAB_REFERENCES } from "./steel-shear-tab-references";

/**
 * `struct.steel_shear_tab`: AISC 360-22 Chapter J single-plate bolted shear
 * connection (conventional shear tab) check in LRFD or ASD.
 *
 * Evaluates the five core connection limit states — bolt shear (§J3.7, Eq. J3-1),
 * bolt bearing and tearout on the plate (§J3.11, Eq. J3-6a/b), plate shear
 * yielding (§J4.2(a), Eq. J4-3), plate shear rupture (§J4.2(b), Eq. J4-4 with
 * §B4.3b effective hole diameter dh + 1/16 in), and plate block shear rupture
 * (§J4.3, Eq. J4-5) — plus optional double-sided fillet weld shear (§J2.4,
 * Eq. J2-4) and optional beam web bearing/tearout (§J3.11).
 *
 * Material and fastener stresses (Fnv, Fy, Fu, FEXX) are caller inputs with
 * `{ value, source }` provenance; none are silently assumed. Omitted optional
 * checks return `null` with explicit "Not checked" warnings, never zero.
 */

export { STEEL_SHEAR_TAB_CALC_ID, STEEL_SHEAR_TAB_CALC_VERSION } from "./steel-shear-tab-id";

const aisc = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ANSI/AISC 360",
  edition: "360-22",
  clause,
  detail,
  text: `AISC 360-22 ${clause}: ${detail}`,
});

const aiscManual = (clause: string, detail: string, edition = "16th Ed."): CalcCitation => ({
  source: "code",
  code: "AISC Steel Construction Manual",
  edition,
  clause,
  detail,
  text: `AISC Manual (${edition}) ${clause}: ${detail}`,
});

/** Equation numbers cited by `struct.steel_shear_tab`, in one table. */
export const AISC360_22_SHEAR_TAB_EQ = {
  boltShear: "J3-1",
  bearingDeform: "J3-6a, J3-6c",
  bearingNoDeform: "J3-6b, J3-6d",
  plateShearYield: "J4-3",
  plateShearRupture: "J4-4",
  plateBlockShear: "J4-5",
  filletWeld: "J2-4",
} as const;
const EQ = AISC360_22_SHEAR_TAB_EQ;

export const STEEL_SHEAR_TAB_INPUTS_NOTE =
  "Inputs taken as given: bolt nominal shear stress (Fnv), plate and beam material strengths (Fy, Fu), and weld electrode strength (FEXX) are caller-supplied values with their sources; none are built in. Verify each against its specification table and compare results with a hand check (four hand-worked reference cases are attached to this calc).";

export const STEEL_SHEAR_TAB_SCOPE_NOTE =
  "Conventional single-plate shear connection (single vertical bolt line, bolt group IC, standard holes). Eccentricity, maximum thickness and the 2 db horizontal edge distance follow the AISC Manual 15th Edition and have not been checked against the 16th. Combined axial force and shear, supporting member shear rupture, extended-configuration plate flexural yielding/rupture/buckling, coped beam web shear/flexural rupture, support web/flange local checks, and slip-critical serviceability are not evaluated here.";

const CITE_BASIS = aisc("§B3.1, §B3.2", "LRFD (phi Rn) and ASD (Rn / Omega) design basis");
const CITE_HOLE = aisc("Table J3.3", "nominal standard bolt hole dimensions");
const CITE_NET_HOLE = aisc("§B4.3b", "effective hole width dh + 1/16 in for net area calculations");
const CITE_SPACING = aisc("§J3.4", "minimum bolt spacing 2-2/3 d (3 d preferred)");
const CITE_BOLT_SHEAR = aisc(`§J3.7, Eq. ${EQ.boltShear}`, "bolt shear nominal strength Rn = C Fnv Ab (phi = 0.75, Omega = 2.00)");
const CITE_BEARING_DEFORM = aisc(`§J3.11a(1), Eq. ${EQ.bearingDeform}`, "bolt bearing and tearout with deformation considered (1.2 lc t Fu <= 2.4 d t Fu; phi = 0.75, Omega = 2.00)");
const CITE_BEARING_NO_DEFORM = aisc(`§J3.11a(1), Eq. ${EQ.bearingNoDeform}`, "bolt bearing and tearout with deformation not considered (1.5 lc t Fu <= 3.0 d t Fu; phi = 0.75, Omega = 2.00)");
const CITE_PLATE_YIELD = aisc(`§J4.2(a), Eq. ${EQ.plateShearYield}`, "plate shear yielding Rn = 0.60 Fy Agv (phi = 1.00, Omega = 1.50)");
const CITE_PLATE_RUPTURE = aisc(`§J4.2(b), Eq. ${EQ.plateShearRupture}`, "plate shear rupture Rn = 0.60 Fu Anv (phi = 0.75, Omega = 2.00)");
const CITE_BLOCK_SHEAR = aisc(`§J4.3, Eq. ${EQ.plateBlockShear}`, "plate block shear rupture Rn = min(0.60 Fu Anv + Ubs Fu Ant, 0.60 Fy Agv + Ubs Fu Ant) with Ubs = 1.0 (phi = 0.75, Omega = 2.00)");
const CITE_WELD = aisc(`§J2.4, Eq. ${EQ.filletWeld}`, "double-sided fillet weld shear Rn = 2 (0.60 FEXX) (0.707 w) Lp (phi = 0.75, Omega = 2.00)");
const CITE_MANUAL_P10 = aiscManual("Part 10", "conventional single-plate shear connection limits (2 <= n <= 12, a <= 3.5 in, weld/base-metal balance)");
const CITE_MANUAL_T109 = aiscManual("Table 10-9", "conventional single plate, standard holes: e = a/2 and tp or tw <= db/2 + 1/16 in for 2 to 5 bolts; e = a and tp or tw <= db/2 - 1/16 in for 6 to 12; leh >= 2 db on plate and beam web", "15th Ed.");

const EFFECTIVE_HOLE_ADD_IN = 1 / 16; // 0.0625 in per AISC 360-22 §B4.3b
const EPS = 1e-9;

/** Default standard hole diameter per AISC 360-22 Table J3.3 convention: db + 1/16 in for db < 1 in, db + 1/8 in for db >= 1 in. */
export function defaultStandardHoleDiameterIn(boltDiameterIn: number): number {
  return boltDiameterIn < 1 ? boltDiameterIn + 1 / 16 : boltDiameterIn + 1 / 8;
}

/** Minimum edge distance from center of standard hole to edge of connected part per AISC 360-22 Table J3.4 (in). */
export function minEdgeDistanceIn(boltDiameterIn: number): number {
  if (boltDiameterIn <= 0.5 + EPS) return 0.75;
  if (boltDiameterIn <= 0.625 + EPS) return 0.875;
  if (boltDiameterIn <= 0.75 + EPS) return 1.0;
  if (boltDiameterIn <= 0.875 + EPS) return 1.125;
  if (boltDiameterIn <= 1.0 + EPS) return 1.25;
  if (boltDiameterIn <= 1.125 + EPS) return 1.5;
  if (boltDiameterIn <= 1.25 + EPS) return 1.625;
  return 1.25 * boltDiameterIn;
}

/** AISC Manual 15th Ed. Table 10-9, standard holes. Past 12 bolts the stricter row is kept. */
export function conventionalShearTabRules(boltCount: number, boltDiameterIn: number) {
  const many = boltCount >= 6;
  return {
    eccentricityPerA: many ? 1 : 0.5,
    maxThicknessIn: boltDiameterIn / 2 + (many ? -1 / 16 : 1 / 16),
    minHorizontalEdgeIn: 2 * boltDiameterIn,
  };
}

export type SteelShearTabBasis = "lrfd" | "asd";

export type SteelShearTabLimitState =
  | "bolt_shear"
  | "plate_bearing"
  | "plate_shear_yielding"
  | "plate_shear_rupture"
  | "plate_block_shear"
  | "weld_shear"
  | "beam_web_bearing";

export const steelShearTabInputSchema = z
  .object({
    /** Design basis: LRFD (phi Rn) or ASD (Rn / Omega). Defaults to "lrfd". */
    basis: z.enum(["lrfd", "asd"]).default("lrfd"),
    /** Required shear force Vu (LRFD) or Va (ASD), kip. */
    shear_kip: z.number().finite().nonnegative().max(1e6),
    /** Number of bolts in the single vertical row (n >= 2). */
    bolt_count: z.number().int().min(2).max(20),
    /** Nominal bolt diameter db, in (e.g. 0.75, 0.875, 1.0). */
    bolt_diameter_in: z.number().finite().positive().max(3),
    /** Nominal shear stress Fnv from AISC 360-22 Table J3.2, ksi, with source. */
    bolt_fnv_ksi: sourced(z.number().finite().positive().max(200)),
    /** Nominal bolt hole diameter dh, in. Defaults to standard hole (db + 1/16 in for db < 1 in, db + 1/8 in for db >= 1 in). */
    hole_diameter_in: z.number().finite().positive().max(4).optional(),
    /** Vertical center-to-center bolt spacing s, in (must be >= 2-2/3 db per §J3.4). */
    bolt_spacing_in: z.number().finite().positive().max(36),
    /** Vertical edge distance lev from outer bolt center to top/bottom plate edge, in. */
    edge_vertical_in: z.number().finite().positive().max(24),
    /** Horizontal edge distance leh from bolt line to free vertical edge of plate, in. */
    edge_horizontal_in: z.number().finite().positive().max(24),
    /** Distance a from weld line to bolt line, in (used for conventional configuration check a <= 3.5 in). */
    eccentricity_in: z.number().finite().positive().max(24).optional(),
    /** Single-plate thickness tp, in. */
    plate_thickness_in: z.number().finite().positive().max(6),
    /** Plate vertical length Lp, in (must be >= (n - 1) s + 2 lev). */
    plate_length_in: z.number().finite().positive().max(240),
    /** Plate yield stress Fy, ksi, with source. */
    plate_fy_ksi: sourced(z.number().finite().positive().max(200)),
    /** Plate tensile strength Fu, ksi, with source. */
    plate_fu_ksi: sourced(z.number().finite().positive().max(250)),
    /** Whether bolt-hole deformation at service load is a design consideration (§J3.11a(1) when true, §J3.11a(1) when false). Defaults to true. */
    deformation_considered: z.boolean().default(true),
    /** Optional double-sided fillet weld leg size w (D/16), in, along plate length Lp. Give with weld_fexx_ksi. */
    weld_size_in: z.number().finite().positive().max(3).optional(),
    /** Optional weld electrode classification strength FEXX, ksi, with source. Give with weld_size_in. */
    weld_fexx_ksi: sourced(z.number().finite().positive().max(200)).optional(),
    /** Optional supported beam web thickness tw, in. Give with beam_fu_ksi to check beam web bearing/tearout. */
    beam_web_thickness_in: z.number().finite().positive().max(6).optional(),
    /** Optional supported beam web yield stress Fy, ksi, with source. */
    beam_fy_ksi: sourced(z.number().finite().positive().max(200)).optional(),
    /** Optional supported beam web tensile strength Fu, ksi, with source. Give with beam_web_thickness_in. */
    beam_fu_ksi: sourced(z.number().finite().positive().max(250)).optional(),
    /** Optional supported beam web vertical edge distance lev_beam (e.g. to a top cope), in. Omit for an uncoped web. */
    beam_edge_vertical_in: z.number().finite().positive().max(24).optional(),
    /** Optional supported beam web horizontal edge distance leh_beam, bolt line to beam end, in (conventional limit >= 2 db). */
    beam_edge_horizontal_in: z.number().finite().positive().max(24).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    const dh = i.hole_diameter_in ?? defaultStandardHoleDiameterIn(i.bolt_diameter_in);
    const dhEff = dh + EFFECTIVE_HOLE_ADD_IN;
    const minSpacing = (8 / 3) * i.bolt_diameter_in;
    const minEdge = minEdgeDistanceIn(i.bolt_diameter_in);
    const minPlateLen = (i.bolt_count - 1) * i.bolt_spacing_in + 2 * i.edge_vertical_in;

    if (i.plate_fu_ksi.value < i.plate_fy_ksi.value - EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["plate_fu_ksi"],
        message: `Plate Fu (${i.plate_fu_ksi.value} ksi) cannot be less than plate Fy (${i.plate_fy_ksi.value} ksi)`,
      });
    }
    if (i.hole_diameter_in !== undefined && i.hole_diameter_in <= i.bolt_diameter_in + EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["hole_diameter_in"],
        message: `Bolt hole diameter (${i.hole_diameter_in} in) must exceed nominal bolt diameter (${i.bolt_diameter_in} in)`,
      });
    }
    if (i.bolt_spacing_in < minSpacing - EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bolt_spacing_in"],
        message: `Bolt spacing s = ${i.bolt_spacing_in} in is below AISC 360-22 §J3.4 minimum 2-2/3 db = ${roundTo(minSpacing, 4)} in (3 db = ${roundTo(3 * i.bolt_diameter_in, 4)} in preferred)`,
      });
    }
    if (i.edge_vertical_in < minEdge - EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edge_vertical_in"],
        message: `Vertical edge distance lev = ${i.edge_vertical_in} in is below AISC 360-22 Table J3.4 minimum ${minEdge} in for db = ${i.bolt_diameter_in} in`,
      });
    }
    if (i.edge_horizontal_in < minEdge - EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edge_horizontal_in"],
        message: `Horizontal edge distance leh = ${i.edge_horizontal_in} in is below AISC 360-22 Table J3.4 minimum ${minEdge} in for db = ${i.bolt_diameter_in} in`,
      });
    }
    if (i.plate_length_in < minPlateLen - EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["plate_length_in"],
        message: `Plate length Lp = ${i.plate_length_in} in is less than (n - 1) s + 2 lev = ${roundTo(minPlateLen, 4)} in`,
      });
    }
    if (i.edge_vertical_in - dh / 2 <= EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edge_vertical_in"],
        message: `Vertical clear edge distance lev - dh/2 must be positive (lev = ${i.edge_vertical_in} in, dh = ${dh} in)`,
      });
    }
    if (i.bolt_spacing_in - dh <= EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bolt_spacing_in"],
        message: `Clear spacing s - dh between holes must be positive (s = ${i.bolt_spacing_in} in, dh = ${dh} in)`,
      });
    }
    if (i.edge_horizontal_in - 0.5 * dhEff <= EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edge_horizontal_in"],
        message: `Block shear net tension width leh - 0.5(dh + 1/16) must be positive (leh = ${i.edge_horizontal_in} in, dh + 1/16 = ${dhEff} in)`,
      });
    }
    if (i.plate_length_in - i.bolt_count * dhEff <= EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["plate_length_in"],
        message: `Net plate shear length Lp - n(dh + 1/16) must be positive (Lp = ${i.plate_length_in} in, n = ${i.bolt_count}, dh + 1/16 = ${dhEff} in)`,
      });
    }
    const blockNetShearLen = (i.bolt_count - 1) * i.bolt_spacing_in + i.edge_vertical_in - (i.bolt_count - 0.5) * dhEff;
    if (blockNetShearLen <= EPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bolt_spacing_in"],
        message: `Block shear net shear length must be positive`,
      });
    }
    if ((i.weld_size_in === undefined) !== (i.weld_fexx_ksi === undefined)) {
      const missing = i.weld_size_in === undefined ? "weld_size_in" : "weld_fexx_ksi";
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [missing],
        message: `To check the double-sided fillet weld, give both weld_size_in and weld_fexx_ksi (missing ${missing}), or leave both out`,
      });
    }
    const anyBeam =
      i.beam_web_thickness_in !== undefined ||
      i.beam_fu_ksi !== undefined ||
      i.beam_fy_ksi !== undefined ||
      i.beam_edge_vertical_in !== undefined ||
      i.beam_edge_horizontal_in !== undefined;
    if (anyBeam) {
      if (i.beam_web_thickness_in === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["beam_web_thickness_in"],
          message: "To check beam web bearing/tearout, give both beam_web_thickness_in and beam_fu_ksi (missing beam_web_thickness_in)",
        });
      }
      if (i.beam_fu_ksi === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["beam_fu_ksi"],
          message: "To check beam web bearing/tearout, give both beam_web_thickness_in and beam_fu_ksi (missing beam_fu_ksi)",
        });
      }
      if (i.beam_fy_ksi !== undefined && i.beam_fu_ksi !== undefined && i.beam_fu_ksi.value < i.beam_fy_ksi.value - EPS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["beam_fu_ksi"],
          message: `Beam Fu (${i.beam_fu_ksi.value} ksi) cannot be less than beam Fy (${i.beam_fy_ksi.value} ksi)`,
        });
      }
      if (i.beam_edge_horizontal_in !== undefined && i.beam_edge_horizontal_in < minEdge - EPS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["beam_edge_horizontal_in"],
          message: `Beam web horizontal edge distance (${i.beam_edge_horizontal_in} in) is below AISC 360-22 Table J3.4 minimum ${minEdge} in for db = ${i.bolt_diameter_in} in`,
        });
      }
      if (i.beam_edge_vertical_in !== undefined) {
        if (i.beam_edge_vertical_in < minEdge - EPS) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["beam_edge_vertical_in"],
            message: `Beam web vertical edge distance (${i.beam_edge_vertical_in} in) is below AISC 360-22 Table J3.4 minimum ${minEdge} in for db = ${i.bolt_diameter_in} in`,
          });
        }
        if (i.beam_edge_vertical_in - dh / 2 <= EPS) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["beam_edge_vertical_in"],
            message: `Beam web clear vertical edge distance beam_edge_vertical_in - dh/2 must be positive`,
          });
        }
      }
    }
  });

export type SteelShearTabInput = z.input<typeof steelShearTabInputSchema>;
export type SteelShearTabParsed = z.output<typeof steelShearTabInputSchema>;

export interface SteelShearTabLimitCheck {
  readonly limitState: SteelShearTabLimitState;
  readonly label: string;
  readonly clause: string;
  readonly nominalKip: number;
  readonly phi: number;
  readonly omega: number;
  readonly availableKip: number;
  readonly utilization: number;
  readonly passes: boolean;
}

export interface SteelShearTabWeldResult extends SteelShearTabLimitCheck {
  readonly limitState: "weld_shear";
  readonly weldSizeIn: number;
  readonly effectiveThroatIn: number;
  readonly fexxKsi: number;
  readonly baseMetalShearRuptureNominalKip: number;
  readonly baseMetalShearRuptureAvailableKip: number;
  readonly minPlateThicknessForWeldIn: number;
  readonly plateThicknessMeetsWeldBaseMetal: boolean;
  readonly weldExceedsPlateShearYield: boolean;
}

export interface SteelShearTabBeamWebResult extends SteelShearTabLimitCheck {
  readonly limitState: "beam_web_bearing";
  readonly webThicknessIn: number;
  readonly fuKsi: number;
  readonly edgeBoltNominalKip: number;
  readonly interiorBoltNominalKip: number;
  readonly copedEdgeChecked: boolean;
}

export interface SteelShearTabResult {
  readonly basis: SteelShearTabBasis;
  readonly shearKip: number;
  readonly boltCount: number;
  readonly boltDiameterIn: number;
  readonly boltCoefficient: number | null;
  readonly status: "PASS" | "FAIL" | "INCOMPLETE" | "OUTSIDE LIMITS";
  readonly boltAreaIn2: number;
  readonly holeDiameterIn: number;
  readonly holeDiameterDefaulted: boolean;
  readonly effectiveHoleDiameterIn: number;
  readonly deformationConsidered: boolean;
  readonly plateDuctilityLimitIn: number;
  readonly plateDuctilityOk: boolean;
  readonly conventionalEccentricityOk: boolean | null;
  readonly conventionalBoltCountOk: boolean;
  readonly designEccentricityIn: number | null;
  readonly minHorizontalEdgeIn: number;
  readonly horizontalEdgeOk: boolean;
  readonly boltShear: SteelShearTabLimitCheck;
  readonly plateBearing: SteelShearTabLimitCheck & {
    readonly edgeClearDistanceIn: number;
    readonly interiorClearDistanceIn: number;
    readonly edgeBoltNominalKip: number;
    readonly interiorBoltNominalKip: number;
  };
  readonly plateShearYielding: SteelShearTabLimitCheck & {
    readonly agvIn2: number;
  };
  readonly plateShearRupture: SteelShearTabLimitCheck & {
    readonly anvIn2: number;
  };
  readonly plateBlockShear: SteelShearTabLimitCheck & {
    readonly agvIn2: number;
    readonly anvIn2: number;
    readonly antIn2: number;
    readonly ubs: 1;
    readonly shearRupturePathKip: number;
    readonly shearYieldPathKip: number;
  };
  readonly weldShear: SteelShearTabWeldResult | null;
  readonly beamWebBearing: SteelShearTabBeamWebResult | null;
  readonly checks: readonly SteelShearTabLimitCheck[];
  readonly governingLimitState: SteelShearTabLimitState;
  readonly governingLimitStateLabel: string;
  readonly governingAvailableKip: number;
  readonly utilization: number;
  readonly passes: boolean;
}

function availableStrength(nominalKip: number, phi: number, omega: number, basis: SteelShearTabBasis): number {
  return basis === "lrfd" ? phi * nominalKip : nominalKip / omega;
}

function makeCheck(
  limitState: SteelShearTabLimitState,
  label: string,
  clause: string,
  nominalKip: number,
  phi: number,
  omega: number,
  basis: SteelShearTabBasis,
  shearKip: number,
): SteelShearTabLimitCheck {
  const availableKip = availableStrength(nominalKip, phi, omega, basis);
  if (!Number.isFinite(nominalKip) || nominalKip <= 0 || !Number.isFinite(availableKip) || availableKip <= 0) {
    throw new CalcRangeError();
  }
  const utilization = shearKip / availableKip;
  return {
    limitState,
    label,
    clause,
    nominalKip,
    phi,
    omega,
    availableKip,
    utilization,
    passes: shearKip <= availableKip + EPS,
  };
}

/** Pure AISC 360-22 Chapter J single-plate shear connection calculations. */
export function steelShearTab(i: SteelShearTabParsed): SteelShearTabResult {
  const basis = i.basis;
  const n = i.bolt_count;
  const db = i.bolt_diameter_in;
  const holeDiameterDefaulted = i.hole_diameter_in === undefined;
  const dh = i.hole_diameter_in ?? defaultStandardHoleDiameterIn(db);
  const dhEff = dh + EFFECTIVE_HOLE_ADD_IN;
  const tp = i.plate_thickness_in;
  const lp = i.plate_length_in;
  const fy = i.plate_fy_ksi.value;
  const fu = i.plate_fu_ksi.value;
  const fnv = i.bolt_fnv_ksi.value;

  // 1. Bolt Shear (§J3.7, Eq. J3-1)
  const boltAreaIn2 = (Math.PI * db * db) / 4;
  // AISC Manual Part 10 conventional connection. The design eccentricity depends
  // on the bolt count (Table 10-9). It reduces bolt shear only: plate and web
  // bearing and tearout are taken as concentric in this configuration.
  const rules = conventionalShearTabRules(n, db);
  const designEccentricityIn = i.eccentricity_in === undefined ? null : i.eccentricity_in * rules.eccentricityPerA;
  const icr = i.eccentricity_in === undefined ? null : solveIcr2D(
    Array.from({ length: n }, (_, k) => ({ x: 0, y: (k - (n - 1) / 2) * i.bolt_spacing_in })),
    i.eccentricity_in * rules.eccentricityPerA, 0, 0,
  );
  if (icr && !icr.converged) throw new CalcRangeError();
  const boltCoefficient = icr?.cIcr ?? null;
  // Only a concentric upper bound when a is missing, never a pass.
  const rnBoltShear = (boltCoefficient ?? n) * fnv * boltAreaIn2;
  const boltShear = makeCheck(
    "bolt_shear",
    "Bolt shear",
    `§J3.7, Eq. ${EQ.boltShear}`,
    rnBoltShear,
    0.75,
    2.0,
    basis,
    i.shear_kip,
  );

  // 2. Bolt Bearing & Tearout on Plate (§J3.11, Eq. J3-6a/b)
  const { tearout: cTear, bearing: cBear } = bearingFactors(i.deformation_considered);
  const bearingEq = i.deformation_considered ? EQ.bearingDeform : EQ.bearingNoDeform;
  const bearingClause = `§J3.11a(1), Eq. ${bearingEq}`;
  const lcEdge = i.edge_vertical_in - dh / 2;
  const lcInt = i.bolt_spacing_in - dh;
  const edgeBoltNominalKip = Math.min(cTear * lcEdge * tp * fu, cBear * db * tp * fu);
  const interiorBoltNominalKip = Math.min(cTear * lcInt * tp * fu, cBear * db * tp * fu);
  const rnPlateBearing = edgeBoltNominalKip + (n - 1) * interiorBoltNominalKip;
  const plateBearing = {
    ...makeCheck("plate_bearing", "Plate bolt bearing and tearout", bearingClause, rnPlateBearing, 0.75, 2.0, basis, i.shear_kip),
    edgeClearDistanceIn: lcEdge,
    interiorClearDistanceIn: lcInt,
    edgeBoltNominalKip,
    interiorBoltNominalKip,
  };

  // 3. Plate Shear Yielding (§J4.2(a), Eq. J4-3)
  const agvPlate = lp * tp;
  const rnPlateYield = 0.6 * fy * agvPlate;
  const plateShearYielding = {
    ...makeCheck("plate_shear_yielding", "Plate shear yielding", `§J4.2(a), Eq. ${EQ.plateShearYield}`, rnPlateYield, 1.0, 1.5, basis, i.shear_kip),
    agvIn2: agvPlate,
  };

  // 4. Plate Shear Rupture (§J4.2(b), Eq. J4-4 with §B4.3b effective hole diameter)
  const anvPlate = (lp - n * dhEff) * tp;
  const rnPlateRupture = 0.6 * fu * anvPlate;
  const plateShearRupture = {
    ...makeCheck("plate_shear_rupture", "Plate shear rupture", `§J4.2(b), Eq. ${EQ.plateShearRupture}`, rnPlateRupture, 0.75, 2.0, basis, i.shear_kip),
    anvIn2: anvPlate,
  };

  // 5. Plate Block Shear Rupture (§J4.3, Eq. J4-5, Ubs = 1.0)
  const agvBlock = ((n - 1) * i.bolt_spacing_in + i.edge_vertical_in) * tp;
  const anvBlock = ((n - 1) * i.bolt_spacing_in + i.edge_vertical_in - (n - 0.5) * dhEff) * tp;
  const antBlock = (i.edge_horizontal_in - 0.5 * dhEff) * tp;
  const ubs = 1 as const;
  const shearRupturePathKip = 0.6 * fu * anvBlock + ubs * fu * antBlock;
  const shearYieldPathKip = 0.6 * fy * agvBlock + ubs * fu * antBlock;
  const rnBlockShear = Math.min(shearRupturePathKip, shearYieldPathKip);
  const plateBlockShear = {
    ...makeCheck("plate_block_shear", "Plate block shear rupture", `§J4.3, Eq. ${EQ.plateBlockShear}`, rnBlockShear, 0.75, 2.0, basis, i.shear_kip),
    agvIn2: agvBlock,
    anvIn2: anvBlock,
    antIn2: antBlock,
    ubs,
    shearRupturePathKip,
    shearYieldPathKip,
  };

  // 6. Optional Double-Sided Fillet Weld Shear (§J2.4, Eq. J2-4)
  let weldShear: SteelShearTabWeldResult | null = null;
  if (i.weld_size_in !== undefined && i.weld_fexx_ksi !== undefined) {
    const w = i.weld_size_in;
    const fexx = i.weld_fexx_ksi.value;
    const te = 0.707 * w;
    const rnWeld = 2 * (0.6 * fexx) * te * lp;
    const baseMetalRuptureNominal = 0.6 * fu * lp * tp;
    const baseMetalRuptureAvailable = availableStrength(baseMetalRuptureNominal, 0.75, 2.0, basis);
    const minPlateThicknessForWeldIn = (2 * (0.6 * fexx) * te) / (0.6 * fu);
    const check = makeCheck("weld_shear", "Double-sided fillet weld shear", `§J2.4, Eq. ${EQ.filletWeld}`, rnWeld, 0.75, 2.0, basis, i.shear_kip);
    weldShear = {
      ...check,
      limitState: "weld_shear",
      weldSizeIn: w,
      effectiveThroatIn: te,
      fexxKsi: fexx,
      baseMetalShearRuptureNominalKip: baseMetalRuptureNominal,
      baseMetalShearRuptureAvailableKip: baseMetalRuptureAvailable,
      minPlateThicknessForWeldIn,
      plateThicknessMeetsWeldBaseMetal: tp >= minPlateThicknessForWeldIn - EPS,
      weldExceedsPlateShearYield: check.availableKip >= plateShearYielding.availableKip - EPS,
    };
  }

  // 7. Optional Beam Web Bearing & Tearout (§J3.11, Eq. J3-6a/b)
  let beamWebBearing: SteelShearTabBeamWebResult | null = null;
  if (i.beam_web_thickness_in !== undefined && i.beam_fu_ksi !== undefined) {
    const tw = i.beam_web_thickness_in;
    const fuBeam = i.beam_fu_ksi.value;
    const copedEdge = i.beam_edge_vertical_in;
    const copedEdgeChecked = copedEdge !== undefined;
    const webEdgeNominal = copedEdge !== undefined
      ? Math.min(cTear * (copedEdge - dh / 2) * tw * fuBeam, cBear * db * tw * fuBeam)
      : cBear * db * tw * fuBeam;
    const webIntNominal = Math.min(cTear * lcInt * tw * fuBeam, cBear * db * tw * fuBeam);
    const rnWebBearing = webEdgeNominal + (n - 1) * webIntNominal;
    const check = makeCheck("beam_web_bearing", "Beam web bolt bearing and tearout", bearingClause, rnWebBearing, 0.75, 2.0, basis, i.shear_kip);
    beamWebBearing = {
      ...check,
      limitState: "beam_web_bearing",
      webThicknessIn: tw,
      fuKsi: fuBeam,
      edgeBoltNominalKip: webEdgeNominal,
      interiorBoltNominalKip: webIntNominal,
      copedEdgeChecked,
    };
  }

  const checks: SteelShearTabLimitCheck[] = [
    boltShear,
    plateBearing,
    plateShearYielding,
    plateShearRupture,
    plateBlockShear,
    ...(weldShear ? [weldShear] : []),
    ...(beamWebBearing ? [beamWebBearing] : []),
  ];

  let governing: SteelShearTabLimitCheck = boltShear;
  for (const c of checks) {
    if (c.availableKip < governing.availableKip) governing = c;
  }

  // Either the plate or the beam web may satisfy the maximum thickness.
  const plateDuctilityLimitIn = rules.maxThicknessIn;
  const tw = i.beam_web_thickness_in;
  const plateDuctilityOk = tp <= plateDuctilityLimitIn + EPS || (tw !== undefined && tw <= plateDuctilityLimitIn + EPS);
  const minHorizontalEdgeIn = rules.minHorizontalEdgeIn;
  const horizontalEdgeOk = i.edge_horizontal_in >= minHorizontalEdgeIn - EPS &&
    (i.beam_edge_horizontal_in === undefined || i.beam_edge_horizontal_in >= minHorizontalEdgeIn - EPS);
  const conventionalEccentricityOk = i.eccentricity_in === undefined ? null : i.eccentricity_in <= 3.5 + EPS;
  const conventionalBoltCountOk = n <= 12;
  const status = i.shear_kip > governing.availableKip + EPS ? "FAIL"
    : !plateDuctilityOk || !horizontalEdgeOk || conventionalEccentricityOk === false || !conventionalBoltCountOk ||
      (weldShear && !weldShear.weldExceedsPlateShearYield) ? "OUTSIDE LIMITS"
    : conventionalEccentricityOk === null ? "INCOMPLETE" : "PASS";

  return {
    basis,
    shearKip: i.shear_kip,
    boltCount: n,
    boltDiameterIn: db,
    boltAreaIn2,
    holeDiameterIn: dh,
    holeDiameterDefaulted,
    effectiveHoleDiameterIn: dhEff,
    deformationConsidered: i.deformation_considered,
    plateDuctilityLimitIn,
    plateDuctilityOk,
    conventionalEccentricityOk,
    conventionalBoltCountOk,
    designEccentricityIn,
    minHorizontalEdgeIn,
    horizontalEdgeOk,
    boltShear,
    plateBearing,
    plateShearYielding,
    plateShearRupture,
    plateBlockShear,
    weldShear,
    beamWebBearing,
    checks,
    governingLimitState: governing.limitState,
    governingLimitStateLabel: governing.label,
    governingAvailableKip: governing.availableKip,
    utilization: i.shear_kip / governing.availableKip,
    passes: status === "PASS",
    status,
    boltCoefficient,
  };
}

const GOVERNS_CITE: Readonly<Record<SteelShearTabLimitState, (deform: boolean) => CalcCitation>> = {
  bolt_shear: () => CITE_BOLT_SHEAR,
  plate_bearing: (deform) => (deform ? CITE_BEARING_DEFORM : CITE_BEARING_NO_DEFORM),
  plate_shear_yielding: () => CITE_PLATE_YIELD,
  plate_shear_rupture: () => CITE_PLATE_RUPTURE,
  plate_block_shear: () => CITE_BLOCK_SHEAR,
  weld_shear: () => CITE_WELD,
  beam_web_bearing: (deform) => (deform ? CITE_BEARING_DEFORM : CITE_BEARING_NO_DEFORM),
};

type Output = CalcOutput<SteelShearTabResult>;

export function runSteelShearTab(i: SteelShearTabParsed): Output {
  const r = steelShearTab(i);
  const bearingCite = i.deformation_considered ? CITE_BEARING_DEFORM : CITE_BEARING_NO_DEFORM;
  const given = {
    fnv: givenCite("Fnv", i.bolt_fnv_ksi, "code"),
    fy: givenCite("Plate Fy", i.plate_fy_ksi, "design_criteria"),
    fu: givenCite("Plate Fu", i.plate_fu_ksi, "design_criteria"),
    ...(i.weld_fexx_ksi ? { fexx: givenCite("FEXX", i.weld_fexx_ksi, "code") } : {}),
    ...(i.beam_fy_ksi ? { beamFy: givenCite("Beam Fy", i.beam_fy_ksi, "design_criteria") } : {}),
    ...(i.beam_fu_ksi ? { beamFu: givenCite("Beam Fu", i.beam_fu_ksi, "design_criteria") } : {}),
  };
  const govCite = GOVERNS_CITE[r.governingLimitState](i.deformation_considered);
  const basisTag = r.basis === "lrfd" ? "LRFD" : "ASD";
  const capSym = r.basis === "lrfd" ? "phi Rn" : "Rn / Omega";

  const values: CalcValueRow[] = [
    { key: "basis", label: "Design basis", value: basisTag, unit: null, cite: [CITE_BASIS] },
    { key: "shear_demand", label: r.basis === "lrfd" ? "Required shear Vu" : "Required shear Va", value: roundTo(r.shearKip, 2), unit: "kip", cite: [CITE_BASIS] },
    { key: "hole_diameter", label: r.holeDiameterDefaulted ? "Standard hole diameter dh (default)" : "Bolt hole diameter dh", value: roundTo(r.holeDiameterIn, 4), unit: "in", cite: [CITE_HOLE] },
    { key: "bolt_coefficient", label: r.designEccentricityIn === null ? "Bolt group C" : `Bolt group C at e = ${roundTo(r.designEccentricityIn, 4)} in`, value: r.boltCoefficient === null ? null : roundTo(r.boltCoefficient, 5), unit: null, cite: [CITE_MANUAL_T109] },
    { key: "bolt_shear_available", label: `Bolt shear ${capSym}`, value: roundTo(r.boltShear.availableKip, 2), unit: "kip", cite: [CITE_BOLT_SHEAR, given.fnv] },
    { key: "plate_bearing_available", label: `Plate bearing/tearout ${capSym}`, value: roundTo(r.plateBearing.availableKip, 2), unit: "kip", cite: [bearingCite, CITE_HOLE, given.fu] },
    { key: "plate_shear_yielding_available", label: `Plate shear yielding ${capSym}`, value: roundTo(r.plateShearYielding.availableKip, 2), unit: "kip", cite: [CITE_PLATE_YIELD, given.fy] },
    { key: "plate_shear_rupture_available", label: `Plate shear rupture ${capSym}`, value: roundTo(r.plateShearRupture.availableKip, 2), unit: "kip", cite: [CITE_PLATE_RUPTURE, CITE_NET_HOLE, given.fu] },
    { key: "plate_block_shear_available", label: `Plate block shear rupture ${capSym}`, value: roundTo(r.plateBlockShear.availableKip, 2), unit: "kip", cite: [CITE_BLOCK_SHEAR, CITE_NET_HOLE, given.fy, given.fu] },
    {
      key: "weld_shear_available",
      label: `Double-sided fillet weld shear ${capSym}`,
      value: r.weldShear ? roundTo(r.weldShear.availableKip, 2) : null,
      unit: r.weldShear ? "kip" : null,
      cite: [CITE_WELD, ...(given.fexx ? [given.fexx] : [])],
    },
    {
      key: "beam_web_bearing_available",
      label: `Beam web bearing/tearout ${capSym}`,
      value: r.beamWebBearing ? roundTo(r.beamWebBearing.availableKip, 2) : null,
      unit: r.beamWebBearing ? "kip" : null,
      cite: [bearingCite, ...(given.beamFu ? [given.beamFu] : [])],
    },
    {
      key: "optional_checks",
      label: "Optional checks status",
      value: `weld: ${r.weldShear ? "checked" : "not checked"}, beam_web: ${r.beamWebBearing ? "checked" : "not checked"}`,
      unit: null,
      cite: [CITE_WELD, bearingCite],
    },
    { key: "governing_available", label: `Governing available shear ${capSym}`, value: roundTo(r.governingAvailableKip, 2), unit: "kip", cite: [govCite] },
    { key: "governing_limit_state", label: "Governing limit state", value: r.governingLimitState, unit: null, cite: [govCite] },
    { key: "utilization", label: "Demand / capacity ratio", value: roundTo(r.utilization, 4), unit: "ratio", cite: [govCite, CITE_BASIS] },
    { key: "status", label: "Connection status", value: r.status, unit: null, cite: [govCite, CITE_BASIS] },
  ];

  const factorText = (c: SteelShearTabLimitCheck) => (r.basis === "lrfd" ? `phi = ${c.phi.toFixed(2)}` : `Omega = ${c.omega.toFixed(2)}`);
  const steps: CalcStepRow[] = [
    {
      label: "Bolt & hole geometry",
      detail: `${r.boltCount} bolts, db = ${r.boltDiameterIn} in (Ab = ${roundTo(r.boltAreaIn2, 4)} in²), dh = ${roundTo(r.holeDiameterIn, 4)} in (${r.holeDiameterDefaulted ? "Table J3.3 default standard hole" : "caller-supplied"}), net-area hole width dh + 1/16 = ${roundTo(r.effectiveHoleDiameterIn, 4)} in (§B4.3b). Plate ${i.plate_thickness_in} in × ${i.plate_length_in} in.`,
      cite: [CITE_HOLE, CITE_NET_HOLE],
    },
    {
      label: "Bolt shear",
      detail: `Eq. ${EQ.boltShear}: Rn = ${r.boltCoefficient === null ? "concentric upper bound n = " + r.boltCount : `C(e = ${roundTo(r.designEccentricityIn ?? 0, 4)} in) = ${roundTo(r.boltCoefficient, 5)}`} × ${i.bolt_fnv_ksi.value} × ${roundTo(r.boltAreaIn2, 4)} = ${roundTo(r.boltShear.nominalKip, 2)} kip; ${capSym} = ${roundTo(r.boltShear.availableKip, 2)} kip (${factorText(r.boltShear)})`,
      cite: [CITE_BOLT_SHEAR, given.fnv],
    },
    {
      label: "Plate bolt bearing & tearout",
      detail: `${r.plateBearing.clause}: lc,edge = ${roundTo(r.plateBearing.edgeClearDistanceIn, 4)} in (rn = ${roundTo(r.plateBearing.edgeBoltNominalKip, 2)} kip), lc,int = ${roundTo(r.plateBearing.interiorClearDistanceIn, 4)} in (rn = ${roundTo(r.plateBearing.interiorBoltNominalKip, 2)} kip × ${r.boltCount - 1}); Rn = ${roundTo(r.plateBearing.nominalKip, 2)} kip; ${capSym} = ${roundTo(r.plateBearing.availableKip, 2)} kip (${factorText(r.plateBearing)})`,
      cite: [bearingCite, given.fu],
    },
    {
      label: "Plate shear yielding",
      detail: `Eq. ${EQ.plateShearYield}: Agv = ${i.plate_length_in} × ${i.plate_thickness_in} = ${roundTo(r.plateShearYielding.agvIn2, 4)} in²; Rn = 0.60 × ${i.plate_fy_ksi.value} × ${roundTo(r.plateShearYielding.agvIn2, 4)} = ${roundTo(r.plateShearYielding.nominalKip, 2)} kip; ${capSym} = ${roundTo(r.plateShearYielding.availableKip, 2)} kip (${factorText(r.plateShearYielding)})`,
      cite: [CITE_PLATE_YIELD, given.fy],
    },
    {
      label: "Plate shear rupture",
      detail: `Eq. ${EQ.plateShearRupture}: Anv = [${i.plate_length_in} - ${r.boltCount}(${roundTo(r.effectiveHoleDiameterIn, 4)})] × ${i.plate_thickness_in} = ${roundTo(r.plateShearRupture.anvIn2, 4)} in²; Rn = 0.60 × ${i.plate_fu_ksi.value} × ${roundTo(r.plateShearRupture.anvIn2, 4)} = ${roundTo(r.plateShearRupture.nominalKip, 2)} kip; ${capSym} = ${roundTo(r.plateShearRupture.availableKip, 2)} kip (${factorText(r.plateShearRupture)})`,
      cite: [CITE_PLATE_RUPTURE, CITE_NET_HOLE, given.fu],
    },
    {
      label: "Plate block shear rupture",
      detail: `Eq. ${EQ.plateBlockShear}: Agv = ${roundTo(r.plateBlockShear.agvIn2, 4)} in², Anv = ${roundTo(r.plateBlockShear.anvIn2, 4)} in², Ant = ${roundTo(r.plateBlockShear.antIn2, 4)} in², Ubs = 1.0; Rn = min(${roundTo(r.plateBlockShear.shearRupturePathKip, 2)}, ${roundTo(r.plateBlockShear.shearYieldPathKip, 2)}) = ${roundTo(r.plateBlockShear.nominalKip, 2)} kip; ${capSym} = ${roundTo(r.plateBlockShear.availableKip, 2)} kip (${factorText(r.plateBlockShear)})`,
      cite: [CITE_BLOCK_SHEAR, CITE_NET_HOLE, given.fy, given.fu],
    },
    ...(r.weldShear
      ? [{
          label: "Double-sided fillet weld shear",
          detail: `Eq. ${EQ.filletWeld}: w = ${r.weldShear.weldSizeIn} in (te = 0.707 w = ${roundTo(r.weldShear.effectiveThroatIn, 4)} in), Rn = 2 × (0.60 × ${r.weldShear.fexxKsi}) × ${roundTo(r.weldShear.effectiveThroatIn, 4)} × ${i.plate_length_in} = ${roundTo(r.weldShear.nominalKip, 2)} kip; ${capSym} = ${roundTo(r.weldShear.availableKip, 2)} kip (${factorText(r.weldShear)}). Base-metal shear rupture along weld = ${roundTo(r.weldShear.baseMetalShearRuptureAvailableKip, 2)} kip (min tp for weld development = ${roundTo(r.weldShear.minPlateThicknessForWeldIn, 4)} in).`,
          cite: [CITE_WELD, ...(given.fexx ? [given.fexx] : [])],
        }]
      : []),
    ...(r.beamWebBearing
      ? [{
          label: "Beam web bearing & tearout",
          detail: `${r.beamWebBearing.clause}: tw = ${r.beamWebBearing.webThicknessIn} in, Fu = ${r.beamWebBearing.fuKsi} ksi (${r.beamWebBearing.copedEdgeChecked ? `coped edge lev = ${i.beam_edge_vertical_in} in` : "uncoped web: edge bolt by bearing"}); Rn = ${roundTo(r.beamWebBearing.nominalKip, 2)} kip; ${capSym} = ${roundTo(r.beamWebBearing.availableKip, 2)} kip (${factorText(r.beamWebBearing)})`,
          cite: [bearingCite, ...(given.beamFu ? [given.beamFu] : [])],
        }]
      : []),
    {
      label: "Governing shear capacity",
      detail: `${r.governingLimitStateLabel} governs at ${capSym} = ${roundTo(r.governingAvailableKip, 2)} kip vs required ${r.shearKip} kip (${basisTag}); utilization = ${roundTo(r.utilization, 4)} (${r.status}).`,
      cite: [govCite, CITE_BASIS],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (r.status === "FAIL") {
    issues.push({
      severity: "error",
      message: `Required shear (${roundTo(r.shearKip, 2)} kip, ${basisTag}) exceeds governing available strength (${roundTo(r.governingAvailableKip, 2)} kip by ${r.governingLimitStateLabel}; utilization ${roundTo(r.utilization, 3)}).`,
      cite: [govCite, CITE_BASIS],
    });
  }
  if (!r.weldShear) {
    issues.push(notChecked("Support fillet weld was not checked because weld_size_in and weld_fexx_ksi were omitted. Supply both to evaluate AISC 360-22 §J2.4 weld shear."));
  } else {
    if (!r.weldShear.plateThicknessMeetsWeldBaseMetal) {
      issues.push({
        severity: "warning",
        message: `Plate thickness tp = ${i.plate_thickness_in} in is less than the base-metal rupture matching thickness ${roundTo(r.weldShear.minPlateThicknessForWeldIn, 4)} in for a ${r.weldShear.weldSizeIn} in double-sided fillet weld (AISC Manual Part 10).`,
        cite: [CITE_WELD, CITE_MANUAL_P10],
      });
    }
    if (!r.weldShear.weldExceedsPlateShearYield) {
      issues.push({
        severity: "warning",
        message: `Fillet weld available strength (${roundTo(r.weldShear.availableKip, 2)} kip) is less than plate shear yielding strength (${roundTo(r.plateShearYielding.availableKip, 2)} kip). AISC Manual Part 10 recommends sizing welds to develop the plate shear yield strength for rotational ductility.`,
        cite: [CITE_WELD, CITE_PLATE_YIELD, CITE_MANUAL_P10],
      });
    }
  }
  if (!r.beamWebBearing) {
    issues.push(notChecked("Supported beam web bearing/tearout was not checked because beam_web_thickness_in and beam_fu_ksi were omitted."));
  } else if (!r.beamWebBearing.copedEdgeChecked) {
    issues.push({
      severity: "info",
      message: "Beam web checked as uncoped (top bolt governed by bearing); supply beam_edge_vertical_in if the beam top flange is coped.",
      cite: [bearingCite],
    });
  }
  if (!r.plateDuctilityOk) {
    issues.push({
      severity: "warning",
      message: `Plate thickness tp = ${i.plate_thickness_in} in${i.beam_web_thickness_in === undefined ? " (beam web not given)" : ` and beam web tw = ${i.beam_web_thickness_in} in both`} exceed${i.beam_web_thickness_in === undefined ? "s" : ""} the conventional ductility limit of ${roundTo(r.plateDuctilityLimitIn, 4)} in for ${r.boltCount} bolts (AISC Manual Table 10-9). One of the plate and web must be within it, or check the extended configuration.`,
      cite: [CITE_MANUAL_T109],
    });
  }
  if (!r.horizontalEdgeOk) {
    const short = [
      ...(i.edge_horizontal_in < r.minHorizontalEdgeIn - EPS ? [`plate leh = ${i.edge_horizontal_in} in`] : []),
      ...(i.beam_edge_horizontal_in !== undefined && i.beam_edge_horizontal_in < r.minHorizontalEdgeIn - EPS ? [`beam web leh = ${i.beam_edge_horizontal_in} in`] : []),
    ].join(" and ");
    issues.push({
      severity: "warning",
      message: `Horizontal edge distance ${short} is below the conventional minimum 2 db = ${roundTo(r.minHorizontalEdgeIn, 4)} in (AISC Manual Part 10).`,
      cite: [CITE_MANUAL_T109],
    });
  }
  if (i.beam_edge_horizontal_in === undefined) {
    issues.push(notChecked("Beam web horizontal edge distance was not checked against 2 db because beam_edge_horizontal_in was omitted."));
  }
  if (r.conventionalEccentricityOk === null) {
    issues.push(notChecked("Weld-to-bolt eccentricity (eccentricity_in, a) was not given. Bolt shear is only a concentric upper bound, so the AISC Manual Part 10 conventional configuration limit (a <= 3.5 in) was not verified."));
  } else if (!r.conventionalEccentricityOk) {
    issues.push({
      severity: "warning",
      message: `Eccentricity a = ${i.eccentricity_in} in exceeds the AISC Manual Part 10 conventional configuration limit of 3.5 in. Extended configuration checks (plate flexure, stability and revised bolt-group eccentricity) are required and not evaluated here.`,
      cite: [CITE_MANUAL_P10],
    });
  }
  if (!r.conventionalBoltCountOk) {
    issues.push({
      severity: "warning",
      message: `Bolt count n = ${r.boltCount} exceeds the AISC Manual Part 10 conventional configuration range (2 <= n <= 12). Verify extended configuration requirements.`,
      cite: [CITE_MANUAL_P10],
    });
  }
  if (i.bolt_spacing_in < 3 * r.boltDiameterIn - EPS) {
    issues.push({
      severity: "info",
      message: `Bolt spacing s = ${i.bolt_spacing_in} in meets the AISC 360-22 §J3.4 minimum (2-2/3 db = ${roundTo((8 / 3) * r.boltDiameterIn, 4)} in) but is below the preferred spacing of 3 db = ${roundTo(3 * r.boltDiameterIn, 4)} in.`,
      cite: [CITE_SPACING],
    });
  }
  issues.push({ severity: "info", message: STEEL_SHEAR_TAB_SCOPE_NOTE, cite: [CITE_MANUAL_P10] });
  issues.push({ severity: "info", message: STEEL_SHEAR_TAB_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const STEEL_SHEAR_TAB_EXAMPLE: SteelShearTabInput = {
  basis: "lrfd",
  shear_kip: 40,
  bolt_count: 3,
  bolt_diameter_in: 0.75,
  bolt_fnv_ksi: { value: 54, source: "AISC 360-22 Table J3.2, Group A threads not excluded (N) (example value)" },
  bolt_spacing_in: 3.0,
  edge_vertical_in: 1.5,
  edge_horizontal_in: 1.5,
  eccentricity_in: 3.0,
  plate_thickness_in: 0.375,
  plate_length_in: 9.0,
  plate_fy_ksi: { value: 36, source: "ASTM A36 plate (example value)" },
  plate_fu_ksi: { value: 58, source: "ASTM A36 plate (example value)" },
  weld_size_in: 0.25,
  weld_fexx_ksi: { value: 70, source: "AWS E70XX electrode (example value)" },
  beam_web_thickness_in: 0.375,
  beam_fy_ksi: { value: 50, source: "ASTM A992 beam (example value)" },
  beam_fu_ksi: { value: 65, source: "ASTM A992 beam (example value)" },
};

export const STEEL_SHEAR_TAB_CALC = defineCalc({
  id: STEEL_SHEAR_TAB_CALC_ID,
  version: STEEL_SHEAR_TAB_CALC_VERSION,
  domain: "struct",
  title: "Steel single-plate bolted shear connection / shear tab (AISC 360-22 Chapter J)",
  summary:
    "Checks a conventional single-plate bolted shear connection (shear tab) in LRFD or ASD per AISC 360-22 Chapter J: bolt shear (§J3.7), plate bolt bearing and tearout (§J3.11), plate shear yielding (§J4.2(a)), plate shear rupture (§J4.2(b), §B4.3b), plate block shear rupture (§J4.3), optional double-sided fillet weld shear (§J2.4), and optional beam web bearing/tearout (§J3.11), plus AISC Manual Part 10 ductility and conventional geometry checks.",
  codeFamily: null,
  needsModel: false,
  input: steelShearTabInputSchema,
  example: STEEL_SHEAR_TAB_EXAMPLE,
  references: STEEL_SHEAR_TAB_REFERENCES,
  run: (input) => runSteelShearTab(input),
});
