// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { CalcRangeError, givenCite, notChecked, roundTo, sourced, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { aspectFactor, designFactor, gravityFactor, unblockedFactor, wallAspectLimit } from "./lateral/sdpws";
import { WOOD_SHEAR_WALL_CALC_ID, WOOD_SHEAR_WALL_CALC_VERSION } from "./wood-shear-wall-id";
import { WOOD_SHEAR_WALL_REFERENCES } from "./wood-shear-wall-references";

/**
 * `struct.wood_shear_wall`: ANSI/AWC SDPWS-2021 Chapter 4 wood structural panel
 * shear wall design calculation (#76).
 *
 * Reuses the shared SDPWS-2021 primitives from `./lateral/sdpws` (`designFactor`,
 * `gravityFactor`, `unblockedFactor`, `aspectFactor`, `wallAspectLimit`) so
 * standalone calculations, live sheet blocks, and the model-based lateral
 * system share one source of truth and cannot diverge.
 *
 * Copyright / sourced-table rule: AWC SDPWS-2021 Table 4.3A nominal unit shear
 * capacities (`nominal_unit_shear_plf`, v_n) and apparent shear stiffnesses
 * (`apparent_shear_stiffness_kips_in`, G_a) are copyrighted AWC table values and
 * are NEVER hardcoded here. Each comes in explicitly as `{ value, source }`.
 *
 * Standards provisions implemented:
 * - SDPWS-2021 §4.1.4: unified Table 4.3A nominal v_n converted to ASD
 *   (wind / 2.0, seismic / 2.8) or LRFD (wind * 0.80, seismic * 0.50).
 * - Table 4.3A Footnote on G: C_G = min(1.0, 1 - (0.50 - G)). Applies to v_n
 *   only, not to apparent shear stiffness G_a.
 * - Table 4.3A Footnote 10: 0.92 factor for 10d common nails when hold-down is
 *   mounted on the inside face of the end post.
 * - §4.3.5.4.1: double-sided identical blocked sheathing doubles nominal shear
 *   capacity (2*v_n) and apparent shear stiffness (2*G_a), with Table 4.3A
 *   Footnote 6 (offset joints / 3x framing) and §4.3.7.1(5) high-capacity notes.
 * - Table 4.3.5.3: unblocked adjustment factor C_ub (studs <= 24 in, field
 *   nails <= 12 in) and §4.3.4.3 unblocked deflection (v / C_ub).
 * - Table 4.3.3: maximum aspect ratio h/b <= 3.5 (blocked) or <= 2.0 (unblocked),
 *   fail-closed when exceeded.
 * - §4.3.3.2 & §4.3.5.5.1 Exception 1: aspect ratio factor 1.25 - 0.125(h/b) for
 *   a standalone segment with 2.0 < h/b <= 3.5, or 2b/h for multi-segment wall
 *   lines distributing shear proportional to design capacity.
 * - §4.3.2 Eq. 4.3-1 three-term shear wall deflection:
 *     delta_sw = 8*v*h^3/(E*A*b) + v*h/(1000*G_a) + h*Delta_a/b
 *   Derivation of the flexural term coefficient 8:
 *     Treating end chords of area A spaced b apart as a cantilevered couple with
 *     I = A*b^2/2, Delta_b = V*h^3/(3*E*I) = (v*b)*h^3/(3*E*(A*b^2/2)) = 2*v*h^3/(3*E*A*b).
 *     Converting v (lb/ft -> lb/in: /12), h (ft -> in: *12), b (ft -> in: *12):
 *       2*(v/12)*(12h)^3 / (3*E*A*(12b)) = (2*12^3)/(3*12^2) * v*h^3/(E*A*b) = 8*v*h^3/(E*A*b).
 * - Overturning moment M_ot = V*h + M_top, resisting dead-load moment
 *   M_r = gamma_D * w_D * b^2 / 2000 (gamma_D defaults explicitly to 0.6 ASD per
 *   ASCE 7-22 §2.4.1 or 0.9 LRFD per §2.3.1), net hold-down tension
 *   T_HD = max(0, (M_ot - M_r) / b_eff), compression chord force, optional
 *   hold-down capacity check, and optional sill anchor bolt spacing/count.
 */

export { WOOD_SHEAR_WALL_CALC_ID, WOOD_SHEAR_WALL_CALC_VERSION } from "./wood-shear-wall-id";

const sdpws = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ANSI/AWC SDPWS",
  edition: "2021",
  clause,
  detail,
  text: `ANSI/AWC SDPWS-2021 ${clause}: ${detail}`,
});

const asce = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ASCE/SEI 7",
  edition: "7-22",
  clause,
  detail,
  text: `ASCE 7-22 ${clause}: ${detail}`,
});

const statics = (clause: string, detail: string): CalcCitation => ({
  source: "method",
  code: "Shear wall statics",
  edition: null,
  clause,
  detail,
  text: `Shear wall statics (${clause}): ${detail}`,
});

export const SDPWS_2021_EQ = {
  designFactor: "§4.1.4",
  table43A: "Table 4.3A",
  table433: "Table 4.3.3",
  aspectFactor: "§4.3.3.2",
  lineDistribution: "§4.3.5.5.1 Exception 1",
  unblockedFactor: "Table 4.3.5.3",
  doubleSided: "§4.3.5.4.1",
  deflection: "§4.3.2 Eq. 4.3-1",
  unblockedDeflection: "§4.3.4.3",
  edgeFraming: "§4.3.7.1(5)",
  anchorBolts: "§4.3.6.4.3",
} as const;

export const WOOD_SHEAR_WALL_INPUTS_NOTE =
  "Inputs taken as given: nominal_unit_shear_plf (v_n) and apparent_shear_stiffness_kips_in (G_a) come from AWC SDPWS-2021 Table 4.3A for the stated panel grade, thickness, and nailing; specific_gravity (G) comes from NDS Table 12.3.3A; no copyrighted AWC table is built in. Verify each input against its source and compare results with a hand calculation (the calc ships five reference cases).";

export const WOOD_SHEAR_WALL_SCOPE_NOTE =
  "Segmented full-height wood structural panel shear wall line (SDPWS-2021 Ch. 4). Perforated shear walls (§4.3.3.5), force transfer around openings (§4.3.5.2), panel buckling, collector/drag strut splices, chord member compression/tension design, and sill plate cross-grain bending (§4.3.6.4.3) are not checked here.";

const CITE_DESIGN_FACTOR = sdpws(SDPWS_2021_EQ.designFactor, "conversion of unified Table 4.3A nominal v_n to ASD (wind / 2.0, seismic / 2.8) or LRFD (wind x 0.80, seismic x 0.50)");
const CITE_SG = sdpws(`${SDPWS_2021_EQ.table43A} Footnote on G`, "specific gravity adjustment factor C_G = min(1.0, 1 - (0.50 - G)) applied to nominal v_n");
const CITE_TEN_D = sdpws(`${SDPWS_2021_EQ.table43A} Footnote 10`, "0.92 reduction on v_n for 10d common nails when hold-down is on the inside face of the end post");
const CITE_DOUBLE_SIDED = sdpws(SDPWS_2021_EQ.doubleSided, "identical blocked wood structural panel sheathing on both faces doubles nominal v_n and G_a");
const CITE_UNBLOCKED = sdpws(SDPWS_2021_EQ.unblockedFactor, "unblocked shear wall adjustment factor C_ub by stud spacing and intermediate nail spacing");
const CITE_ASPECT_LIMIT = sdpws(SDPWS_2021_EQ.table433, "maximum shear wall aspect ratio h/b = 3.5 (blocked WSP) or 2.0 (unblocked WSP)");
const CITE_ASPECT_SINGLE = sdpws(SDPWS_2021_EQ.aspectFactor, "aspect ratio factor 1.25 - 0.125(h/b) for 2.0 < h/b <= 3.5");
const CITE_ASPECT_LINE = sdpws(SDPWS_2021_EQ.lineDistribution, "aspect ratio factor 2b/h for multi-segment wall line capacity-proportional shear distribution");
const CITE_DEFLECTION = sdpws(SDPWS_2021_EQ.deflection, "three-term deflection delta_sw = 8vh^3/(EAb) + vh/(1000Ga) + h*Delta_a/b");
const CITE_UNBLOCKED_DEFL = sdpws(SDPWS_2021_EQ.unblockedDeflection, "unblocked shear wall deflection substitutes v / C_ub in flexural and shear terms");
const CITE_EDGE_FRAMING = sdpws(SDPWS_2021_EQ.edgeFraming, "3x nominal framing (or fastened double 2x) required at adjoining panel edges for high capacity or tight edge nailing");
const CITE_ANCHORS = sdpws(SDPWS_2021_EQ.anchorBolts, "sill plate anchor bolt shear spacing, minimum 2 bolts per segment, and 3x3x0.229 in plate washer requirements");
const CITE_OVERTURNING = statics("overturning", "M_ot = V*h + M_top about compression toe; M_r = gamma_D * w_D * b^2 / 2000; T_HD = max(0, (M_ot - M_r) / b_eff)");
const CITE_CHORD = statics("compression chord", "C_chord = M_ot / b_eff + gamma_D_comp * w_D * b / 2000 (1.0 ASD / 1.2 LRFD)");
const CITE_DRIFT_AMP = asce("§12.8.6 Eq. 12.8-15", "seismic design deflection delta_design = (C_d / I_e) * delta_sw");

export type WoodShearWallBasis = "ASD" | "LRFD";
export type WoodShearWallLoadType = "seismic" | "wind";
export type WoodShearWallPanelGrade = "structural_i" | "sheathing";
export type WoodShearWallNailSize = "6d_common" | "8d_common" | "10d_common";
export type WoodShearWallHoldDownFace = "inside" | "outside" | "centered";
export type WoodShearWallAspectMethod = "sdpws_4_3_3_2" | "two_b_over_h";

export const woodShearWallSegmentSchema = z
  .object({
    /** Full-height shear wall segment identifier (e.g. "SW-1"). Must be unique along the wall line. */
    id: z.string().trim().min(1, "Give each shear wall segment a non-empty id").max(60),
    /** Full-height sheathed segment length b, ft. */
    length_ft: z.number().finite().positive().max(500),
    /** Shear wall segment height h, ft. */
    height_ft: z.number().finite().positive().max(100),
    /** Effective compression-toe to hold-down centerline moment arm b_eff, ft (<= length_ft). Defaults to length_ft with a note. */
    hold_down_arm_ft: z.number().finite().positive().max(500).optional(),
    /** Optional unfactored service uniform dead load w_D on top of the segment, plf. */
    dead_load_plf: z.number().finite().min(0).max(1e5).optional(),
    /** Optional superimposed overturning moment at top of segment (from upper stories), kip-ft, matching design basis. */
    m_top_kip_ft: z.number().finite().min(0).max(1e6).optional(),
    /** Optional per-segment chord end-post area A, in² (overrides wall-line chord_area_in2). */
    chord_area_in2: z.number().finite().positive().max(500).optional(),
    /** Optional per-segment chord modulus of elasticity E, psi (overrides wall-line chord_e_psi). */
    chord_e_psi: z.number().finite().positive().max(5_000_000).optional(),
    /** Optional per-segment anchorage vertical elongation & slip Delta_a, in (overrides wall-line delta_a_in). */
    delta_a_in: z.number().finite().min(0).max(4).optional(),
    /** Optional per-segment hold-down tension capacity, kip (overrides wall-line hold_down_capacity_kip). */
    hold_down_capacity_kip: sourced(z.number().finite().positive().max(1e6)).optional(),
  })
  .strict();

export const woodShearWallInputSchema = z
  .object({
    /** Design basis: ASD or LRFD (SDPWS-2021 §4.1.4). Inputs v_demand_kip, m_top_kip_ft, and capacities must match this basis. */
    basis: z.enum(["ASD", "LRFD"]),
    /** Lateral load type: seismic or wind (SDPWS-2021 §4.1.4). */
    load_type: z.enum(["seismic", "wind"]),
    /** Wood structural panel grade: Structural I or Sheathing. */
    panel_grade: z.enum(["structural_i", "sheathing"]),
    /** Nominal panel thickness, inches (e.g. 0.375 for 3/8", 0.4375 for 7/16", 0.46875 for 15/32", 0.59375 for 19/32"). */
    panel_thickness_in: z.number().finite().positive().max(1.5),
    /** Common nail designation from Table 4.3A: 6d_common, 8d_common, or 10d_common. */
    nail_size: z.enum(["6d_common", "8d_common", "10d_common"]),
    /** Panel edge nail spacing, inches (<= 6 in; unblocked requires 6 in per §4.3.7.1(1)). */
    edge_nail_spacing_in: z.number().finite().positive().max(6),
    /** Intermediate/field framing nail spacing, inches (<= 12 in; default 12). */
    field_nail_spacing_in: z.number().finite().positive().max(12).default(12),
    /** Stud center-to-center spacing, inches (<= 24 in; default 16). */
    stud_spacing_in: z.number().finite().positive().max(24).default(16),
    /** Whether panel edges are blocked (true) or unblocked (false, uses Table 4.3.5.3 C_ub). Default true. */
    blocked: z.boolean().default(true),
    /** Number of identically sheathed faces: 1 (single-sided) or 2 (double-sided blocked per §4.3.5.4.1). Default 1. */
    sheathing_sides: z.union([z.literal(1), z.literal(2)]).default(1),
    /** Optional hold-down mounting face on end post (Table 4.3A Footnote 10: 0.92 factor for 10d common nails with inside hold-down). */
    hold_down_face: z.enum(["inside", "outside", "centered"]).optional(),
    /** Framing lumber specific gravity G from NDS Table 12.3.3A (e.g. 0.50 DF-L/SP, 0.43 Hem-Fir, 0.42 SPF). */
    specific_gravity: sourced(z.number().finite().min(0.3).max(0.8)),
    /** Single-face nominal unit shear capacity v_n from AWC SDPWS-2021 Table 4.3A, plf. For unblocked walls, enter blocked v_n for 24 in o.c. studs & 6 in edge nailing (§4.3.5.3). */
    nominal_unit_shear_plf: sourced(z.number().finite().positive().max(5000)),
    /** Optional single-face apparent shear stiffness G_a from AWC SDPWS-2021 Table 4.3A, kips/in. Required for Eq. 4.3-1 deflection. */
    apparent_shear_stiffness_kips_in: sourced(z.number().finite().positive().max(500)).optional(),
    /** Applied lateral shear demand V along the shear wall line, kip (matching basis). */
    v_demand_kip: z.number().finite().positive().max(1e6),
    /** Sourced S_DS (g) for Ev when a seismic wall has dead load. */
    sds: sourced(z.number().finite().min(0).max(10)).optional(),
    /** Strength-level line shear for seismic drift, independent of the ASD strength check. */
    drift_shear_kip: sourced(z.number().finite().positive().max(1e6)).optional(),
    /** Stabilizing dead-load factor before Ev, e.g. 0.6 ASD or 0.9 LRFD. */
    dead_load_factor: sourced(z.number().finite().min(0).max(2)).optional(),
    /** Optional wall-line default hold-down tension capacity, kip (matching basis). */
    hold_down_capacity_kip: sourced(z.number().finite().positive().max(1e6)).optional(),
    /** Optional single sill plate anchor bolt shear capacity, kip (matching basis). */
    anchor_bolt_capacity_kip: sourced(z.number().finite().positive().max(1e5)).optional(),
    /** Optional wall-line default chord end-post area A, in² (for Eq. 4.3-1 deflection). */
    chord_area_in2: z.number().finite().positive().max(500).optional(),
    /** Optional wall-line default chord modulus of elasticity E, psi (for Eq. 4.3-1 deflection). */
    chord_e_psi: z.number().finite().positive().max(5_000_000).optional(),
    /** Optional wall-line default hold-down anchorage vertical slip & elongation Delta_a, in (for Eq. 4.3-1 deflection). */
    delta_a_in: z.number().finite().min(0).max(4).optional(),
    /** Optional ASCE 7-22 Table 12.2-1 deflection amplification factor C_d (seismic load_type only). */
    cd: sourced(z.number().finite().positive().max(20)).optional(),
    /** Optional ASCE 7-22 Table 1.5-2 seismic importance factor I_e (requires cd; defaults to 1.0 when cd is given). */
    ie: sourced(z.number().finite().positive().max(3)).optional(),
    /** Optional allowable drift ratio Delta_a / h (e.g. 0.025 or 0.020 seismic, 0.0025 wind). */
    allowable_drift_ratio: sourced(z.number().finite().positive().max(0.25)).optional(),
    /** Optional aspect ratio factor method for 2.0 < h/b <= 3.5. Defaults to sdpws_4_3_3_2 (1.25 - 0.125 h/b) for a single segment, or two_b_over_h (2b/h) for multi-segment lines (§4.3.5.5.1 Exception 1). */
    aspect_ratio_method: z.enum(["sdpws_4_3_3_2", "two_b_over_h"]).optional(),
    /** Full-height sheathed shear wall segments along the wall line (1 to 20). */
    segments: z.array(woodShearWallSegmentSchema).min(1, "Give at least one shear wall segment").max(20),
  })
  .strict()
  .superRefine((i, ctx) => {
    const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
    if (!i.blocked && i.sheathing_sides === 2) {
      bad(["sheathing_sides"], "Double-sided unblocked wood structural panel shear walls are not covered here; use blocked sheathing on both faces or evaluate one face.");
    }
    if (!i.blocked && Math.abs(i.edge_nail_spacing_in - 6) > 1e-9) {
      bad(["edge_nail_spacing_in"], "Unblocked wood structural panel shear walls require 6 in panel edge nailing along supported edges (SDPWS-2021 §4.3.7.1(1)).");
    }
    if (!i.blocked && unblockedFactor(i.stud_spacing_in, i.field_nail_spacing_in) === null) {
      bad(["stud_spacing_in"], "SDPWS-2021 Table 4.3.5.3 provides unblocked factors only for stud spacing <= 24 in and intermediate nail spacing <= 12 in.");
    }
    if (i.load_type === "seismic") {
      if (!i.sds && i.segments.some(s => (s.dead_load_plf ?? 0) > 0)) {
        ctx.addIssue({ code: "custom", path: ["sds"], message: "Supply sds for the vertical seismic load on the hold-down and chord." });
      }
      if (i.allowable_drift_ratio && !i.cd) {
        ctx.addIssue({ code: "custom", path: ["cd"], message: "Supply cd before comparing seismic drift with its limit." });
      }
      if (i.basis === "ASD" && i.cd && !i.drift_shear_kip) {
        ctx.addIssue({ code: "custom", path: ["drift_shear_kip"], message: "Supply strength-level drift_shear_kip before applying Cd to an ASD wall." });
      }
    }
    if (i.cd && i.load_type !== "seismic") {
      bad(["cd"], "Deflection amplification factor C_d (ASCE 7-22 §12.8.6) applies only to seismic load_type.");
    }
    if (i.ie && !i.cd) {
      bad(["ie"], "Supply cd alongside ie when amplifying seismic deflection per ASCE 7-22 §12.8.6.");
    }
    const seen = new Set<string>();
    let hasSlender = false;
    i.segments.forEach((seg, idx) => {
      const norm = seg.id.toLowerCase();
      if (seen.has(norm)) bad(["segments", idx, "id"], `Duplicate segment id "${seg.id}": give each segment a distinct id.`);
      seen.add(norm);
      if (seg.hold_down_arm_ft !== undefined && seg.hold_down_arm_ft > seg.length_ft) {
        bad(["segments", idx, "hold_down_arm_ft"], `Segment "${seg.id}" hold_down_arm_ft (${seg.hold_down_arm_ft} ft) cannot exceed length_ft (${seg.length_ft} ft).`);
      }
      if (seg.height_ft / seg.length_ft > 2.0 + 1e-9) hasSlender = true;
    });
    if (i.segments.length > 1 && hasSlender && i.aspect_ratio_method === "sdpws_4_3_3_2") {
      bad(
        ["aspect_ratio_method"],
        "Multi-segment shear wall lines distributing lateral force in proportion to design capacity must use aspect_ratio_method \"two_b_over_h\" (2b/h) per SDPWS-2021 §4.3.5.5.1 Exception 1.",
      );
    }
  });

export type WoodShearWallSegmentInput = z.input<typeof woodShearWallSegmentSchema>;
export type WoodShearWallInput = z.input<typeof woodShearWallInputSchema>;
export type WoodShearWallParsed = z.output<typeof woodShearWallInputSchema>;

export interface WoodShearWallSegmentResult {
  readonly index: number;
  readonly id: string;
  readonly lengthFt: number;
  readonly heightFt: number;
  readonly aspectRatio: number;
  readonly maxAspectRatio: number;
  readonly aspectRatioPass: boolean;
  /** Aspect ratio reduction factor C_ar (1.0 for h/b <= 2.0; 1.25 - 0.125(h/b) or 2b/h for 2.0 < h/b <= 3.5; null when h/b exceeds Table 4.3.3 limit). */
  readonly aspectFactor: number | null;
  readonly aspectFactorSection: string | null;
  /** Effective length b_eff_shear = b * C_ar used for capacity-proportional line shear distribution (0 when aspect ratio fails). */
  readonly effectiveLengthFt: number;
  /** Design unit shear capacity (ASD v_allow or LRFD phi*v_n), plf, or null when aspect ratio fails. */
  readonly designCapacityPlf: number | null;
  /** Lateral shear force carried by this segment V_i, kip, or null when all segments fail aspect ratio. */
  readonly shearKip: number | null;
  /** Induced unit shear v_i = 1000 * V_i / b_i, plf, or null when shearKip is null. */
  readonly unitShearPlf: number | null;
  /** Shear utilization v_i / v_cap_i, or null when aspect ratio fails. */
  readonly shearUtilization: number | null;
  /** True only for a verified shear pass, including a known mounting face for 10d nails. */
  readonly shearPass: boolean;
  /** Overturning moment M_ot = V_i * h_i + M_top, kip-ft, or null when shearKip is null. */
  readonly overturningMomentKipFt: number | null;
  /** Resisting dead-load counter-moment M_r = gamma_D * w_D * b^2 / 2000, kip-ft, or null when dead_load_plf omitted. */
  readonly resistingMomentKipFt: number | null;
  readonly holdDownArmFt: number;
  readonly holdDownArmAssumedFull: boolean;
  /** Net hold-down tension T_HD = max(0, (M_ot - M_r) / b_eff), kip, or null when shearKip is null. */
  readonly holdDownTensionKip: number | null;
  /** Compression chord force C_chord = M_ot / b_eff + gamma_D_comp * w_D * b / 2000, kip, or null when shearKip is null. */
  readonly chordCompressionKip: number | null;
  readonly holdDownUtilization: number | null;
  readonly holdDownPass: boolean | null;
  /** Required maximum sill plate anchor bolt spacing, in, or null when anchor_bolt_capacity_kip omitted or shearKip is null. */
  readonly requiredAnchorSpacingIn: number | null;
  /** Minimum required sill anchor bolts on this segment (at least 2 per IBC §2308.3.1 / SDPWS §4.3.6.4.3), or null when not checked. */
  readonly requiredAnchorCount: number | null;
  /** Eq. 4.3-1 Term 1: flexural deflection 8*v*h^3/(E*A*b), in, or null if deflection inputs missing / aspect ratio fails. */
  readonly deflectionBendIn: number | null;
  /** Eq. 4.3-1 Term 2: shear + nail slip deflection v*h/(1000*G_a), in, or null. */
  readonly deflectionShearIn: number | null;
  /** Eq. 4.3-1 Term 3: anchorage elongation/slip deflection h*Delta_a/b, in, or null. */
  readonly deflectionAnchIn: number | null;
  /** Total elastic shear wall deflection delta_sw (sum of 3 terms), in, or null. */
  readonly deflectionTotalIn: number | null;
  /** Design deflection delta_design = (C_d / I_e) * delta_sw when C_d given, else delta_sw, in, or null. */
  readonly designDeflectionIn: number | null;
  /** Design drift ratio delta_design / (12 * h), or null. */
  readonly driftRatio: number | null;
  readonly allowableDriftIn: number | null;
  readonly driftUtilization: number | null;
  readonly driftPass: boolean | null;
  readonly deflectionMissing: readonly string[];
}

export interface WoodShearWallResult {
  readonly basis: WoodShearWallBasis;
  readonly loadType: WoodShearWallLoadType;
  readonly panelGrade: WoodShearWallPanelGrade;
  readonly panelThicknessIn: number;
  readonly nailSize: WoodShearWallNailSize;
  readonly edgeNailSpacingIn: number;
  readonly fieldNailSpacingIn: number;
  readonly studSpacingIn: number;
  readonly blocked: boolean;
  readonly sheathingSides: 1 | 2;
  readonly specificGravity: number;
  readonly cgFactor: number;
  readonly tenDFactor: number;
  readonly cubFactor: number;
  readonly designFactorValue: number;
  readonly designFactorLabel: string;
  readonly maxAspectRatio: number;
  readonly aspectRatioMethod: WoodShearWallAspectMethod;
  /** Single-face tabulated nominal unit shear v_n from Table 4.3A, plf. */
  readonly nominalUnitShearPlf: number;
  /** Adjusted nominal unit shear across all sheathed faces before aspect ratio & §4.1.4 design factor, plf. */
  readonly adjustedNominalPlf: number;
  /** Base design unit shear capacity (before per-segment aspect ratio factor C_ar), plf. */
  readonly baseDesignCapacityPlf: number;
  /** Total apparent shear stiffness G_a across all sheathed faces (sides * G_a), kips/in, or null if omitted. */
  readonly totalGaKipsIn: number | null;
  readonly deadLoadFactor: number;
  readonly deadLoadFactorDefaulted: boolean;
  readonly chordCompDeadFactor: number;
  readonly driftAmplificationFactor: number;
  readonly totalLengthFt: number;
  readonly totalEffectiveLengthFt: number;
  readonly vDemandKip: number;
  readonly maxShearUtilization: number | null;
  readonly maxHoldDownTensionKip: number | null;
  readonly maxHoldDownUtilization: number | null;
  readonly maxChordCompressionKip: number | null;
  readonly maxDesignDeflectionIn: number | null;
  readonly maxDriftRatio: number | null;
  readonly maxDriftUtilization: number | null;
  readonly aspectRatioPasses: boolean;
  readonly shearPasses: boolean;
  readonly holdDownPasses: boolean | null;
  readonly driftPasses: boolean | null;
  /** True when aspect ratio, shear, and every supplied optional check (hold-down, drift) pass; false if any evaluated check fails. */
  readonly passes: boolean;
  readonly segments: readonly WoodShearWallSegmentResult[];
}

/** The unreduced 10d capacity can rule out a pass but cannot confirm one without the hold-down face. */
export function woodShearStatus(i: WoodShearWallParsed, utilization: number | null): "PASS" | "OPEN" | "FAIL" {
  if (utilization === null) return "OPEN";
  if (utilization > 1.0 + 1e-12) return "FAIL";
  return i.nail_size === "10d_common" && i.hold_down_face === undefined ? "OPEN" : "PASS";
}

/** Pure ANSI/AWC SDPWS-2021 Chapter 4 wood shear wall solver (US units: ft, in, lb, kip, plf, psi, kips/in). */
export function woodShearWall(i: WoodShearWallParsed): WoodShearWallResult {
  const sg = gravityFactor(i.specific_gravity.value, "Table 4.3A");
  const cgFactor = sg.value;
  const tenDFactor = i.nail_size === "10d_common" && i.hold_down_face === "inside" ? 0.92 : 1.0;
  const ub = i.blocked ? null : unblockedFactor(i.stud_spacing_in, i.field_nail_spacing_in);
  const cubFactor = ub ? ub.value : 1.0;
  const df = designFactor(i.basis === "ASD" ? "asd" : "strength", i.load_type);
  const maxAspectRatio = wallAspectLimit(i.blocked);

  const sharesLine = i.segments.length > 1;
  const aspectRatioMethod: WoodShearWallAspectMethod = i.aspect_ratio_method ?? (sharesLine ? "two_b_over_h" : "sdpws_4_3_3_2");
  const useTwoBOverH = aspectRatioMethod === "two_b_over_h";

  const adjustedNominalPlf = i.nominal_unit_shear_plf.value * i.sheathing_sides * cgFactor * tenDFactor * cubFactor;
  const baseDesignCapacityPlf = adjustedNominalPlf * df.value;
  const totalGaKipsIn = i.apparent_shear_stiffness_kips_in ? i.apparent_shear_stiffness_kips_in.value * i.sheathing_sides : null;

  const deadLoadFactorDefaulted = i.dead_load_factor === undefined;
  // Ev = 0.2 S_DS D. Earthquake effects enter ASD combinations at 0.7.
  const ev = i.load_type === "seismic" ? (i.basis === "ASD" ? 0.14 : 0.2) * (i.sds?.value ?? 0) : 0;
  const deadLoadFactor = (i.dead_load_factor?.value ?? (i.basis === "ASD" ? 0.6 : 0.9)) - ev;
  const chordCompDeadFactor = (i.basis === "ASD" ? 1.0 : 1.2) + ev;
  const driftAmplificationFactor = i.cd ? i.cd.value / (i.ie ? i.ie.value : 1.0) : 1.0;

  if (![adjustedNominalPlf, baseDesignCapacityPlf, driftAmplificationFactor].every((n) => Number.isFinite(n) && n > 0)) {
    throw new CalcRangeError();
  }

  // First pass: aspect ratio check, aspect ratio factor C_ar, and effective shear length per segment.
  const pre = i.segments.map((seg) => {
    const aspectRatio = seg.height_ft / seg.length_ft;
    const aspectRatioPass = aspectRatio <= maxAspectRatio + 1e-9;
    let cAr: number | null = null;
    let cArSection: string | null = null;
    if (aspectRatioPass) {
      const af = aspectFactor(aspectRatio, useTwoBOverH);
      cAr = af ? af.value : 1.0;
      cArSection = af ? af.section : null;
    }
    const effectiveLengthFt = aspectRatioPass && cAr !== null ? seg.length_ft * cAr : 0;
    const designCapacityPlf = aspectRatioPass && cAr !== null ? baseDesignCapacityPlf * cAr : null;
    return { seg, aspectRatio, aspectRatioPass, cAr, cArSection, effectiveLengthFt, designCapacityPlf };
  });

  const totalLengthFt = pre.reduce((acc, p) => acc + p.seg.length_ft, 0);
  const totalEffectiveLengthFt = pre.reduce((acc, p) => acc + p.effectiveLengthFt, 0);

  // Second pass: force distribution, overturning, hold-down, anchors, and Eq. 4.3-1 deflection.
  const segments: WoodShearWallSegmentResult[] = pre.map((p, idx) => {
    const { seg, aspectRatio, aspectRatioPass, cAr, cArSection, effectiveLengthFt, designCapacityPlf } = p;
    const holdDownArmAssumedFull = seg.hold_down_arm_ft === undefined;
    const holdDownArmFt = seg.hold_down_arm_ft ?? seg.length_ft;

    let shearKip: number | null = null;
    let unitShearPlf: number | null = null;
    let shearUtilization: number | null = null;
    let shearPass = false;

    if (aspectRatioPass && designCapacityPlf !== null && totalEffectiveLengthFt > 0) {
      shearKip = i.v_demand_kip * (effectiveLengthFt / totalEffectiveLengthFt);
      unitShearPlf = (shearKip * 1000) / seg.length_ft;
      shearUtilization = unitShearPlf / designCapacityPlf;
      if (![shearKip, unitShearPlf, shearUtilization].every((n) => Number.isFinite(n) && n >= 0)) {
        throw new CalcRangeError();
      }
      shearPass = woodShearStatus(i, shearUtilization) === "PASS";
    }

    let overturningMomentKipFt: number | null = null;
    let resistingMomentKipFt: number | null = null;
    let holdDownTensionKip: number | null = null;
    let chordCompressionKip: number | null = null;
    let holdDownUtilization: number | null = null;
    let holdDownPass: boolean | null = null;
    let requiredAnchorSpacingIn: number | null = null;
    let requiredAnchorCount: number | null = null;

    const hdCap = seg.hold_down_capacity_kip ?? i.hold_down_capacity_kip;
    if (shearKip !== null && unitShearPlf !== null) {
      const mTop = seg.m_top_kip_ft ?? 0;
      overturningMomentKipFt = shearKip * seg.height_ft + mTop;
      resistingMomentKipFt = seg.dead_load_plf !== undefined ? (deadLoadFactor * seg.dead_load_plf * seg.length_ft * seg.length_ft) / 2000 : null;
      const netMoment = overturningMomentKipFt - (resistingMomentKipFt ?? 0);
      holdDownTensionKip = Math.max(0, netMoment / holdDownArmFt);
      const chordDeadKip = seg.dead_load_plf !== undefined ? (chordCompDeadFactor * seg.dead_load_plf * seg.length_ft) / 2000 : 0;
      chordCompressionKip = overturningMomentKipFt / holdDownArmFt + chordDeadKip;

      if (hdCap) {
        holdDownUtilization = holdDownTensionKip / hdCap.value;
        holdDownPass = holdDownUtilization <= 1.0 + 1e-12;
      }

      if (i.anchor_bolt_capacity_kip && unitShearPlf > 0) {
        requiredAnchorSpacingIn = (12 * i.anchor_bolt_capacity_kip.value * 1000) / unitShearPlf;
        requiredAnchorCount = Math.max(2, Math.ceil(shearKip / i.anchor_bolt_capacity_kip.value));
      }
    }

    // Eq. 4.3-1 three-term deflection.
    const chordA = seg.chord_area_in2 ?? i.chord_area_in2;
    const chordE = seg.chord_e_psi ?? i.chord_e_psi;
    const deltaA = seg.delta_a_in ?? i.delta_a_in;
    const deflectionMissing: string[] = [];
    if (totalGaKipsIn === null) deflectionMissing.push("apparent_shear_stiffness_kips_in (G_a)");
    if (chordA === undefined) deflectionMissing.push("chord_area_in2 (A)");
    if (chordE === undefined) deflectionMissing.push("chord_e_psi (E)");
    if (deltaA === undefined) deflectionMissing.push("delta_a_in (Delta_a)");

    let deflectionBendIn: number | null = null;
    let deflectionShearIn: number | null = null;
    let deflectionAnchIn: number | null = null;
    let deflectionTotalIn: number | null = null;
    let designDeflectionIn: number | null = null;
    let driftRatio: number | null = null;
    let allowableDriftIn: number | null = null;
    let driftUtilization: number | null = null;
    let driftPass: boolean | null = null;

    if (aspectRatioPass && unitShearPlf !== null && deflectionMissing.length === 0 && totalGaKipsIn !== null && chordA !== undefined && chordE !== undefined && deltaA !== undefined) {
      // SDPWS-2021 §4.3.4.3: for unblocked walls, divide induced unit shear v by C_ub in bending & shear terms.
      const driftShear = i.drift_shear_kip?.value ?? i.v_demand_kip;
      const vDefl = unitShearPlf * (driftShear / i.v_demand_kip) / cubFactor;
      deflectionBendIn = (8 * vDefl * seg.height_ft ** 3) / (chordE * chordA * seg.length_ft);
      deflectionShearIn = (vDefl * seg.height_ft) / (1000 * totalGaKipsIn);
      deflectionAnchIn = (seg.height_ft * deltaA) / seg.length_ft;
      deflectionTotalIn = deflectionBendIn + deflectionShearIn + deflectionAnchIn;
      designDeflectionIn = deflectionTotalIn * driftAmplificationFactor;
      const heightIn = seg.height_ft * 12;
      driftRatio = designDeflectionIn / heightIn;

      if (![deflectionBendIn, deflectionShearIn, deflectionAnchIn, deflectionTotalIn, designDeflectionIn, driftRatio].every((n) => Number.isFinite(n) && n >= 0)) {
        throw new CalcRangeError();
      }

      if (i.allowable_drift_ratio) {
        allowableDriftIn = i.allowable_drift_ratio.value * heightIn;
        driftUtilization = designDeflectionIn / allowableDriftIn;
        driftPass = designDeflectionIn <= allowableDriftIn + 1e-12;
      }
    }

    return {
      index: idx + 1,
      id: seg.id,
      lengthFt: seg.length_ft,
      heightFt: seg.height_ft,
      aspectRatio,
      maxAspectRatio,
      aspectRatioPass,
      aspectFactor: cAr,
      aspectFactorSection: cArSection,
      effectiveLengthFt,
      designCapacityPlf,
      shearKip,
      unitShearPlf,
      shearUtilization,
      shearPass,
      overturningMomentKipFt,
      resistingMomentKipFt,
      holdDownArmFt,
      holdDownArmAssumedFull,
      holdDownTensionKip,
      chordCompressionKip,
      holdDownUtilization,
      holdDownPass,
      requiredAnchorSpacingIn,
      requiredAnchorCount,
      deflectionBendIn,
      deflectionShearIn,
      deflectionAnchIn,
      deflectionTotalIn,
      designDeflectionIn,
      driftRatio,
      allowableDriftIn,
      driftUtilization,
      driftPass,
      deflectionMissing,
    };
  });

  const maxOf = (vals: readonly (number | null)[]): number | null => {
    const nums = vals.filter((v): v is number => v !== null);
    return nums.length > 0 ? Math.max(...nums) : null;
  };
  const allStrict = (vals: readonly (number | null)[]): number | null =>
    vals.every((v): v is number => v !== null) && vals.length > 0 ? Math.max(...vals) : null;

  const aspectRatioPasses = segments.every((s) => s.aspectRatioPass);
  const shearPasses = aspectRatioPasses && segments.every((s) => s.shearPass);
  const anyHdFailed = segments.some((s) => s.holdDownPass === false);
  const allHdChecked = segments.every((s) => s.holdDownPass !== null);
  const holdDownPasses: boolean | null = anyHdFailed ? false : allHdChecked ? true : null;

  const anyDriftFailed = segments.some((s) => s.driftPass === false);
  const allDriftChecked = segments.every((s) => s.driftPass !== null);
  const driftPasses: boolean | null = anyDriftFailed ? false : allDriftChecked ? true : null;

  const passes = aspectRatioPasses && shearPasses && holdDownPasses === true && (i.allowable_drift_ratio ? driftPasses === true : true);

  return {
    basis: i.basis,
    loadType: i.load_type,
    panelGrade: i.panel_grade,
    panelThicknessIn: i.panel_thickness_in,
    nailSize: i.nail_size,
    edgeNailSpacingIn: i.edge_nail_spacing_in,
    fieldNailSpacingIn: i.field_nail_spacing_in,
    studSpacingIn: i.stud_spacing_in,
    blocked: i.blocked,
    sheathingSides: i.sheathing_sides,
    specificGravity: i.specific_gravity.value,
    cgFactor,
    tenDFactor,
    cubFactor,
    designFactorValue: df.value,
    designFactorLabel: df.name,
    maxAspectRatio,
    aspectRatioMethod,
    nominalUnitShearPlf: i.nominal_unit_shear_plf.value,
    adjustedNominalPlf,
    baseDesignCapacityPlf,
    totalGaKipsIn,
    deadLoadFactor,
    deadLoadFactorDefaulted,
    chordCompDeadFactor,
    driftAmplificationFactor,
    totalLengthFt,
    totalEffectiveLengthFt,
    vDemandKip: i.v_demand_kip,
    maxShearUtilization: allStrict(segments.map((s) => s.shearUtilization)),
    maxHoldDownTensionKip: maxOf(segments.map((s) => s.holdDownTensionKip)),
    maxHoldDownUtilization: allStrict(segments.map((s) => s.holdDownUtilization)),
    maxChordCompressionKip: maxOf(segments.map((s) => s.chordCompressionKip)),
    maxDesignDeflectionIn: maxOf(segments.map((s) => s.designDeflectionIn)),
    maxDriftRatio: maxOf(segments.map((s) => s.driftRatio)),
    maxDriftUtilization: allStrict(segments.map((s) => s.driftUtilization)),
    aspectRatioPasses,
    shearPasses,
    holdDownPasses,
    driftPasses,
    passes,
    segments,
  };
}

type Output = CalcOutput<WoodShearWallResult>;

export function runWoodShearWall(i: WoodShearWallParsed): Output {
  const r = woodShearWall(i);
  const vnCite = givenCite("v_n (Table 4.3A)", i.nominal_unit_shear_plf, "code");
  const sgCite = givenCite("G (NDS Table 12.3.3A)", i.specific_gravity, "code");
  const gaCite = i.apparent_shear_stiffness_kips_in ? givenCite("G_a (Table 4.3A)", i.apparent_shear_stiffness_kips_in, "code") : null;
  const deadFactorCite: CalcCitation = i.dead_load_factor
    ? givenCite("gamma_D", i.dead_load_factor, "code")
    : asce(i.basis === "ASD" ? "§2.4.1" : "§2.3.1", `${i.basis} stabilizing dead load factor (gamma_D = ${r.deadLoadFactor})`);
  const lineHdCapCite = i.hold_down_capacity_kip ? givenCite("T_hd_cap", i.hold_down_capacity_kip, "design_criteria") : null;
  const boltCapCite = i.anchor_bolt_capacity_kip ? givenCite("V_bolt_cap", i.anchor_bolt_capacity_kip, "design_criteria") : null;
  const cdCite = i.cd ? givenCite("C_d", i.cd, "code") : null;
  const ieCite = i.ie ? givenCite("I_e", i.ie, "code") : null;
  const allowDriftCite = i.allowable_drift_ratio ? givenCite("Delta_a/h", i.allowable_drift_ratio, "code") : null;

  const capBaseCites: CalcCitation[] = [
    vnCite,
    CITE_SG,
    sgCite,
    CITE_DESIGN_FACTOR,
    ...(r.sheathingSides === 2 ? [CITE_DOUBLE_SIDED] : []),
    ...(!r.blocked ? [CITE_UNBLOCKED] : []),
    ...(r.tenDFactor < 1 ? [CITE_TEN_D] : []),
  ];

  const values: CalcValueRow[] = [
    { key: "cg_factor", label: "Specific gravity adjustment factor C_G", value: roundTo(r.cgFactor, 4), unit: "ratio", cite: [CITE_SG, sgCite] },
    { key: "cub_factor", label: "Unblocked shear wall factor C_ub", value: roundTo(r.cubFactor, 4), unit: "ratio", cite: [CITE_UNBLOCKED] },
    { key: "design_factor", label: `SDPWS-2021 §4.1.4 factor (${r.designFactorLabel})`, value: roundTo(r.designFactorValue, 4), unit: "ratio", cite: [CITE_DESIGN_FACTOR] },
    { key: "adjusted_nominal_plf", label: "Adjusted nominal unit shear v_n,adj (before C_ar)", value: roundTo(r.adjustedNominalPlf, 2), unit: "plf", cite: capBaseCites },
    { key: "base_design_capacity_plf", label: `Base design unit shear capacity (${r.basis})`, value: roundTo(r.baseDesignCapacityPlf, 2), unit: "plf", cite: capBaseCites },
    {
      key: "total_ga_kips_in",
      label: "Total apparent shear stiffness G_a (kips/in)",
      value: r.totalGaKipsIn !== null ? roundTo(r.totalGaKipsIn, 3) : null,
      unit: null,
      cite: gaCite ? [gaCite, ...(r.sheathingSides === 2 ? [CITE_DOUBLE_SIDED] : [])] : [CITE_DEFLECTION],
    },
    { key: "total_length_ft", label: "Total full-height wall length sum(b)", value: roundTo(r.totalLengthFt, 3), unit: "ft", cite: [CITE_ASPECT_LIMIT] },
    { key: "total_effective_length_ft", label: "Total effective length sum(b * C_ar)", value: roundTo(r.totalEffectiveLengthFt, 4), unit: "ft", cite: [CITE_ASPECT_LIMIT, r.aspectRatioMethod === "two_b_over_h" ? CITE_ASPECT_LINE : CITE_ASPECT_SINGLE] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Nominal & base design unit shear capacity (SDPWS-2021 Table 4.3A & §4.1.4)",
      detail: `v_n = ${r.nominalUnitShearPlf} plf x ${r.sheathingSides} side(s) x C_G ${roundTo(r.cgFactor, 4)}${r.tenDFactor < 1 ? ` x 0.92 (10d inside HD)` : ""}${!r.blocked ? ` x C_ub ${roundTo(r.cubFactor, 2)}` : ""} = ${roundTo(r.adjustedNominalPlf, 2)} plf; ${r.designFactorLabel} => base ${r.basis} capacity = ${roundTo(r.baseDesignCapacityPlf, 2)} plf`,
      cite: capBaseCites,
    },
  ];

  const issues: CalcIssueRow[] = [];
  const missingDead: string[] = [];
  const assumedArm: string[] = [];
  const missingHdCap: string[] = [];
  const missingDeflSegs: string[] = [];
  const allHdCapCites: CalcCitation[] = [];

  for (const s of r.segments) {
    const inputSeg = i.segments[s.index - 1];
    const p = `seg_${s.index}`;
    const arCite = s.aspectFactorSection === "4.3.5.5.1 exception 1" ? CITE_ASPECT_LINE : CITE_ASPECT_SINGLE;
    const segCapCites = [...capBaseCites, CITE_ASPECT_LIMIT, ...(s.aspectFactor !== null && s.aspectFactor < 1 ? [arCite] : [])];
    const segHdCapCite = inputSeg?.hold_down_capacity_kip ? givenCite(`T_hd_cap (${s.id})`, inputSeg.hold_down_capacity_kip, "design_criteria") : lineHdCapCite;
    if (segHdCapCite) allHdCapCites.push(segHdCapCite);
    else missingHdCap.push(s.id);
    if (inputSeg?.dead_load_plf === undefined) missingDead.push(s.id);
    if (s.holdDownArmAssumedFull) assumedArm.push(s.id);
    if (s.deflectionMissing.length > 0) missingDeflSegs.push(`${s.id} (missing ${s.deflectionMissing.join(", ")})`);

    const deflCites: CalcCitation[] = [
      CITE_DEFLECTION,
      ...(gaCite ? [gaCite] : []),
      ...(!r.blocked ? [CITE_UNBLOCKED_DEFL] : []),
      ...(cdCite ? [CITE_DRIFT_AMP, cdCite] : []),
      ...(ieCite ? [ieCite] : []),
    ];

    values.push(
      { key: `${p}_aspect_ratio`, label: `${s.id} aspect ratio h/b`, value: roundTo(s.aspectRatio, 4), unit: "ratio", cite: [CITE_ASPECT_LIMIT] },
      { key: `${p}_aspect_ratio_pass`, label: `${s.id} aspect ratio <= ${s.maxAspectRatio}:1`, value: s.aspectRatioPass, unit: null, cite: [CITE_ASPECT_LIMIT] },
      { key: `${p}_aspect_factor`, label: `${s.id} aspect ratio factor C_ar`, value: s.aspectFactor !== null ? roundTo(s.aspectFactor, 4) : null, unit: s.aspectFactor !== null ? "ratio" : null, cite: [CITE_ASPECT_LIMIT, arCite] },
      { key: `${p}_design_capacity_plf`, label: `${s.id} design unit shear capacity`, value: s.designCapacityPlf !== null ? roundTo(s.designCapacityPlf, 2) : null, unit: s.designCapacityPlf !== null ? "plf" : null, cite: segCapCites },
      { key: `${p}_shear_kip`, label: `${s.id} lateral shear V`, value: s.shearKip !== null ? roundTo(s.shearKip, 3) : null, unit: s.shearKip !== null ? "kip" : null, cite: segCapCites },
      { key: `${p}_unit_shear_plf`, label: `${s.id} unit shear demand v`, value: s.unitShearPlf !== null ? roundTo(s.unitShearPlf, 2) : null, unit: s.unitShearPlf !== null ? "plf" : null, cite: segCapCites },
      { key: `${p}_shear_utilization`, label: `${s.id} shear utilization`, value: s.shearUtilization !== null ? roundTo(s.shearUtilization, 4) : null, unit: s.shearUtilization !== null ? "ratio" : null, cite: segCapCites },
      { key: `${p}_overturning_moment_kip_ft`, label: `${s.id} overturning moment M_ot`, value: s.overturningMomentKipFt !== null ? roundTo(s.overturningMomentKipFt, 2) : null, unit: s.overturningMomentKipFt !== null ? "kip.ft" : null, cite: [CITE_OVERTURNING] },
      { key: `${p}_resisting_moment_kip_ft`, label: `${s.id} dead-load counter-moment M_r`, value: s.resistingMomentKipFt !== null ? roundTo(s.resistingMomentKipFt, 2) : null, unit: s.resistingMomentKipFt !== null ? "kip.ft" : null, cite: [CITE_OVERTURNING, deadFactorCite] },
      { key: `${p}_hold_down_tension_kip`, label: `${s.id} net hold-down tension T_HD`, value: s.holdDownTensionKip !== null ? roundTo(s.holdDownTensionKip, 3) : null, unit: s.holdDownTensionKip !== null ? "kip" : null, cite: [CITE_OVERTURNING, deadFactorCite] },
      { key: `${p}_chord_compression_kip`, label: `${s.id} compression chord force C_chord`, value: s.chordCompressionKip !== null ? roundTo(s.chordCompressionKip, 3) : null, unit: s.chordCompressionKip !== null ? "kip" : null, cite: [CITE_CHORD] },
      { key: `${p}_hold_down_utilization`, label: `${s.id} hold-down utilization`, value: s.holdDownUtilization !== null ? roundTo(s.holdDownUtilization, 4) : null, unit: s.holdDownUtilization !== null ? "ratio" : null, cite: segHdCapCite ? [CITE_OVERTURNING, segHdCapCite] : [CITE_OVERTURNING] },
      { key: `${p}_anchor_spacing_in`, label: `${s.id} max sill anchor bolt spacing`, value: s.requiredAnchorSpacingIn !== null ? roundTo(s.requiredAnchorSpacingIn, 2) : null, unit: s.requiredAnchorSpacingIn !== null ? "in" : null, cite: boltCapCite ? [CITE_ANCHORS, boltCapCite] : [CITE_ANCHORS] },
      { key: `${p}_anchor_count`, label: `${s.id} min sill anchor bolt count`, value: s.requiredAnchorCount, unit: s.requiredAnchorCount !== null ? "ea" : null, cite: boltCapCite ? [CITE_ANCHORS, boltCapCite] : [CITE_ANCHORS] },
      { key: `${p}_deflection_bend_in`, label: `${s.id} flexural deflection 8vh^3/(EAb)`, value: s.deflectionBendIn !== null ? roundTo(s.deflectionBendIn, 4) : null, unit: s.deflectionBendIn !== null ? "in" : null, cite: deflCites },
      { key: `${p}_deflection_shear_in`, label: `${s.id} shear/nail-slip deflection vh/(1000Ga)`, value: s.deflectionShearIn !== null ? roundTo(s.deflectionShearIn, 4) : null, unit: s.deflectionShearIn !== null ? "in" : null, cite: deflCites },
      { key: `${p}_deflection_anch_in`, label: `${s.id} anchorage deflection h*Delta_a/b`, value: s.deflectionAnchIn !== null ? roundTo(s.deflectionAnchIn, 4) : null, unit: s.deflectionAnchIn !== null ? "in" : null, cite: deflCites },
      { key: `${p}_deflection_total_in`, label: `${s.id} elastic deflection delta_sw`, value: s.deflectionTotalIn !== null ? roundTo(s.deflectionTotalIn, 4) : null, unit: s.deflectionTotalIn !== null ? "in" : null, cite: deflCites },
      { key: `${p}_design_deflection_in`, label: `${s.id} design deflection`, value: s.designDeflectionIn !== null ? roundTo(s.designDeflectionIn, 4) : null, unit: s.designDeflectionIn !== null ? "in" : null, cite: deflCites },
      { key: `${p}_drift_ratio`, label: `${s.id} design drift ratio`, value: s.driftRatio !== null ? roundTo(s.driftRatio, 6) : null, unit: s.driftRatio !== null ? "ratio" : null, cite: deflCites },
      { key: `${p}_drift_utilization`, label: `${s.id} drift utilization`, value: s.driftUtilization !== null ? roundTo(s.driftUtilization, 4) : null, unit: s.driftUtilization !== null ? "ratio" : null, cite: allowDriftCite ? [...deflCites, allowDriftCite] : deflCites },
    );

    if (!s.aspectRatioPass) {
      steps.push({
        label: `Segment ${s.id} (b = ${s.lengthFt} ft, h = ${s.heightFt} ft) — FAIL-CLOSED`,
        detail: `h/b = ${roundTo(s.aspectRatio, 3)} > ${s.maxAspectRatio}:1 maximum (${r.blocked ? "blocked" : "unblocked"} WSP, SDPWS-2021 Table 4.3.3). Capacity not permitted.`,
        cite: [CITE_ASPECT_LIMIT],
      });
      issues.push({
        severity: "error",
        message: `Segment "${s.id}" aspect ratio h/b = ${roundTo(s.aspectRatio, 3)} exceeds SDPWS-2021 Table 4.3.3 maximum of ${s.maxAspectRatio}:1 for ${r.blocked ? "blocked" : "unblocked"} wood structural panel shear walls (fail-closed: capacity not permitted).`,
        cite: [CITE_ASPECT_LIMIT],
      });
    } else {
      const shearStatus = woodShearStatus(i, s.shearUtilization);
      const deflDetail =
        s.deflectionTotalIn !== null && s.designDeflectionIn !== null && s.driftRatio !== null
          ? `; Eq. 4.3-1 delta_sw = ${roundTo(s.deflectionBendIn ?? 0, 4)} + ${roundTo(s.deflectionShearIn ?? 0, 4)} + ${roundTo(s.deflectionAnchIn ?? 0, 4)} = ${roundTo(s.deflectionTotalIn, 4)} in${r.driftAmplificationFactor !== 1 ? ` (x ${roundTo(r.driftAmplificationFactor, 3)} = ${roundTo(s.designDeflectionIn, 4)} in)` : ""}; drift = ${roundTo(s.driftRatio, 5)}${s.driftUtilization !== null ? ` (util = ${roundTo(s.driftUtilization, 4)} ${s.driftPass ? "PASS" : "FAIL"})` : ""}`
          : "; deflection not checked";
      steps.push({
        label: `Segment ${s.id} (b = ${s.lengthFt} ft, h = ${s.heightFt} ft, h/b = ${roundTo(s.aspectRatio, 2)})`,
        detail: `C_ar = ${roundTo(s.aspectFactor ?? 1, 4)}, V = ${roundTo(s.shearKip ?? 0, 3)} kip, v = ${roundTo(s.unitShearPlf ?? 0, 2)} plf vs cap ${roundTo(s.designCapacityPlf ?? 0, 2)} plf (util = ${roundTo(s.shearUtilization ?? 0, 4)} ${shearStatus}); M_ot = ${roundTo(s.overturningMomentKipFt ?? 0, 2)} kip-ft, T_HD = ${roundTo(s.holdDownTensionKip ?? 0, 3)} kip, C_chord = ${roundTo(s.chordCompressionKip ?? 0, 3)} kip${deflDetail}`,
        cite: [...segCapCites, CITE_OVERTURNING, ...deflCites],
      });

      if (shearStatus === "FAIL" && s.unitShearPlf !== null && s.designCapacityPlf !== null && s.shearUtilization !== null) {
        issues.push({
          severity: "error",
          message: `Segment "${s.id}" unit shear v = ${roundTo(s.unitShearPlf, 2)} plf exceeds ${r.basis} design capacity ${roundTo(s.designCapacityPlf, 2)} plf (utilization = ${roundTo(s.shearUtilization, 4)}).`,
          cite: segCapCites,
        });
      }
      if (s.holdDownPass === false && s.holdDownTensionKip !== null && s.holdDownUtilization !== null) {
        issues.push({
          severity: "error",
          message: `Segment "${s.id}" net hold-down tension T_HD = ${roundTo(s.holdDownTensionKip, 3)} kip exceeds hold-down capacity (utilization = ${roundTo(s.holdDownUtilization, 4)}).`,
          cite: segHdCapCite ? [CITE_OVERTURNING, segHdCapCite] : [CITE_OVERTURNING],
        });
      }
      if (s.driftPass === false && s.designDeflectionIn !== null && s.allowableDriftIn !== null && s.driftUtilization !== null) {
        issues.push({
          severity: "error",
          message: `Segment "${s.id}" design deflection ${roundTo(s.designDeflectionIn, 4)} in exceeds allowable drift ${roundTo(s.allowableDriftIn, 4)} in (utilization = ${roundTo(s.driftUtilization, 4)}).`,
          cite: allowDriftCite ? [...deflCites, allowDriftCite] : deflCites,
        });
      }
      if (!r.blocked && s.heightFt > 16 + 1e-6) {
        issues.push({
          severity: "warning",
          message: `Unblocked segment "${s.id}" height (${s.heightFt} ft) exceeds the 16 ft maximum of SDPWS-2021 §4.3.5.3.`,
          cite: [CITE_UNBLOCKED],
        });
      }
    }
  }

  values.push(
    { key: "max_shear_utilization", label: "Maximum shear utilization", value: r.maxShearUtilization !== null ? roundTo(r.maxShearUtilization, 4) : null, unit: r.maxShearUtilization !== null ? "ratio" : null, cite: capBaseCites },
    { key: "max_hold_down_tension_kip", label: "Maximum net hold-down tension T_HD", value: r.maxHoldDownTensionKip !== null ? roundTo(r.maxHoldDownTensionKip, 3) : null, unit: r.maxHoldDownTensionKip !== null ? "kip" : null, cite: [CITE_OVERTURNING, deadFactorCite] },
    { key: "max_hold_down_utilization", label: "Maximum hold-down utilization", value: r.maxHoldDownUtilization !== null ? roundTo(r.maxHoldDownUtilization, 4) : null, unit: r.maxHoldDownUtilization !== null ? "ratio" : null, cite: [CITE_OVERTURNING, ...allHdCapCites] },
    { key: "max_chord_compression_kip", label: "Maximum compression chord force C_chord", value: r.maxChordCompressionKip !== null ? roundTo(r.maxChordCompressionKip, 3) : null, unit: r.maxChordCompressionKip !== null ? "kip" : null, cite: [CITE_CHORD] },
    { key: "max_design_deflection_in", label: "Maximum design deflection", value: r.maxDesignDeflectionIn !== null ? roundTo(r.maxDesignDeflectionIn, 4) : null, unit: r.maxDesignDeflectionIn !== null ? "in" : null, cite: [CITE_DEFLECTION] },
    { key: "max_drift_ratio", label: "Maximum design drift ratio", value: r.maxDriftRatio !== null ? roundTo(r.maxDriftRatio, 6) : null, unit: r.maxDriftRatio !== null ? "ratio" : null, cite: [CITE_DEFLECTION] },
    { key: "max_drift_utilization", label: "Maximum drift utilization", value: r.maxDriftUtilization !== null ? roundTo(r.maxDriftUtilization, 4) : null, unit: r.maxDriftUtilization !== null ? "ratio" : null, cite: allowDriftCite ? [CITE_DEFLECTION, allowDriftCite] : [CITE_DEFLECTION] },
    { key: "aspect_ratio_passes", label: "All segments within Table 4.3.3 aspect ratio limit", value: r.aspectRatioPasses, unit: null, cite: [CITE_ASPECT_LIMIT] },
    { key: "shear_passes", label: "All segments within design unit shear capacity", value: r.shearPasses, unit: null, cite: capBaseCites },
    { key: "hold_down_passes", label: "All segments within hold-down tension capacity", value: r.holdDownPasses, unit: null, cite: [CITE_OVERTURNING, ...allHdCapCites] },
    { key: "drift_passes", label: "All segments within allowable drift limit", value: r.driftPasses, unit: null, cite: allowDriftCite ? [CITE_DEFLECTION, allowDriftCite] : [CITE_DEFLECTION] },
    { key: "passes", label: "Overall wood shear wall check passes (all evaluated criteria)", value: r.passes, unit: null, cite: [...capBaseCites, CITE_ASPECT_LIMIT] },
  );

  // Construction & detailing requirements from SDPWS-2021.
  if (r.sheathingSides === 2 && r.edgeNailSpacingIn < 6 - 1e-9) {
    issues.push({
      severity: "info",
      message: "Double-sided sheathing with edge nail spacing < 6 in requires panel joints offset on different studs OR 3x nominal framing (or fastened double 2x) with staggered nails at adjoining panel edges (SDPWS-2021 Table 4.3A Footnote 6).",
      cite: [CITE_DOUBLE_SIDED, CITE_EDGE_FRAMING],
    });
  }
  const needs3x =
    r.edgeNailSpacingIn <= 2 + 1e-9 ||
    (r.nailSize === "10d_common" && r.edgeNailSpacingIn <= 3 + 1e-9) ||
    r.nominalUnitShearPlf > 980;
  if (needs3x) {
    issues.push({
      severity: "info",
      message: "High-capacity / tight-nailing framing note (SDPWS-2021 §4.3.7.1(5)): 3x nominal framing (or two 2x members fastened together) with staggered nails is required at adjoining panel edges when edge nails <= 2 in, 10d common <= 3 in, or nominal v_n > 980 plf (350 plf ASD seismic / 490 plf LRFD seismic) in SDC D–F.",
      cite: [CITE_EDGE_FRAMING],
    });
  }
  if (r.nailSize === "10d_common" && i.hold_down_face === undefined) {
    issues.push({
      severity: "warning",
      message: "10d common nails specified without hold_down_face: SDPWS-2021 Table 4.3A Footnote 10 requires multiplying v_n by 0.92 if hold-downs are mounted on the inside face of end posts. The value shown is unreduced. State hold_down_face before the wall can pass.",
      cite: [CITE_TEN_D],
    });
  }
  if (i.drift_shear_kip) {
    issues.push({
      severity: "info",
      message: `Deflection uses a separate ${i.drift_shear_kip.value} kip line shear. Use anchorage displacement at that load.`,
      cite: [CITE_DRIFT_AMP],
    });
  }
  if (i.sds && i.load_type === "seismic") {
    issues.push({ severity: "info", message: `Vertical earthquake effect at S_DS = ${i.sds.value} g reduces stabilizing gravity and increases chord compression.`,
      cite: [asce("§12.4.2.2", "Ev = 0.2 S_DS D"), givenCite("S_DS", i.sds, "design_criteria")] });
  }
  if (missingDead.length > 0) {
    issues.push(notChecked(`dead_load_plf omitted on ${missingDead.join(", ")}, so no stabilizing dead-load counter-moment M_r is credited.`));
  } else if (r.deadLoadFactorDefaulted) {
    issues.push({
      severity: "info",
      message: `Stabilizing dead-load factor defaulted explicitly to gamma_D = ${r.deadLoadFactor} (${r.basis} per ASCE 7-22 ${r.basis === "ASD" ? "§2.4.1" : "§2.3.1"}).`,
      cite: [deadFactorCite],
    });
  }
  if (assumedArm.length > 0) {
    issues.push(notChecked(`hold_down_arm_ft omitted on ${assumedArm.join(", ")}; full segment length b was used, which can slightly understate hold-down tension.`));
  }
  if (missingHdCap.length > 0) {
    issues.push(notChecked(`hold_down_capacity_kip omitted on ${missingHdCap.join(", ")}, so hold-down utilization is null.`));
  }
  if (!i.anchor_bolt_capacity_kip) {
    issues.push(notChecked("anchor_bolt_capacity_kip omitted, so sill anchor bolt spacing and count are null."));
  }
  if (missingDeflSegs.length > 0) {
    issues.push(notChecked(`SDPWS-2021 Eq. 4.3-1 deflection not computed for ${missingDeflSegs.join("; ")}.`));
  } else if (!i.allowable_drift_ratio) {
    issues.push(notChecked("allowable_drift_ratio omitted, so drift utilization and drift_passes are null."));
  }

  issues.push({ severity: "info", message: WOOD_SHEAR_WALL_SCOPE_NOTE, cite: [CITE_DESIGN_FACTOR, CITE_DEFLECTION] });
  issues.push({ severity: "info", message: WOOD_SHEAR_WALL_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const WOOD_SHEAR_WALL_EXAMPLE: WoodShearWallInput = {
  basis: "ASD",
  load_type: "seismic",
  panel_grade: "structural_i",
  panel_thickness_in: 0.46875,
  nail_size: "8d_common",
  edge_nail_spacing_in: 4,
  field_nail_spacing_in: 12,
  stud_spacing_in: 16,
  blocked: true,
  sheathing_sides: 1,
  specific_gravity: { value: 0.5, source: "NDS Table 12.3.3A, Douglas Fir-Larch (example G = 0.50)" },
  nominal_unit_shear_plf: { value: 1205, source: "AWC SDPWS-2021 Table 4.3A, 15/32 in Structural I, 8d common @ 4 in o.c. (example value)" },
  apparent_shear_stiffness_kips_in: { value: 22, source: "AWC SDPWS-2021 Table 4.3A, 15/32 in Structural I, 8d common @ 4 in o.c. (example G_a)" },
  v_demand_kip: 2.8,
  sds: { value: 1, source: "Illustrative site spectrum" },
  cd: { value: 6.5, source: "Illustrative wood system" },
  drift_shear_kip: { value: 4, source: "Illustrative strength-level seismic shear" },
  hold_down_capacity_kip: { value: 4.5, source: "Project hold-down allowable tension capacity (example value)" },
  anchor_bolt_capacity_kip: { value: 1.2, source: "NDS dowel bearing / sill anchor bolt ASD shear capacity (example value)" },
  chord_area_in2: 16.5,
  chord_e_psi: 1_600_000,
  delta_a_in: 0.08,
  allowable_drift_ratio: { value: 0.02, source: "ASCE 7-22 Table 12.12-1 (example 0.020 h_sx)" },
  segments: [
    { id: "SW-1", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 },
  ],
};

export const WOOD_SHEAR_WALL_CALC = defineCalc({
  id: WOOD_SHEAR_WALL_CALC_ID,
  version: WOOD_SHEAR_WALL_CALC_VERSION,
  domain: "struct",
  title: "Wood structural panel shear wall design (AWC SDPWS-2021 Ch. 4)",
  summary:
    "ANSI/AWC SDPWS-2021 Chapter 4 wood structural panel shear wall design: §4.1.4 ASD (wind / 2.0, seismic / 2.8) and LRFD (wind x 0.80, seismic x 0.50) conversion of sourced Table 4.3A nominal unit shear v_n, framing specific gravity factor C_G = min(1, 1 - (0.50 - G)), double-sided sheathing (§4.3.5.4.1), unblocked factor C_ub (Table 4.3.5.3), Table 4.3.3 fail-closed aspect ratio limits (3.5:1 blocked, 2.0:1 unblocked), §4.3.3.2 / §4.3.5.5.1 aspect ratio reductions (1.25 - 0.125 h/b or 2b/h), overturning, hold-down tension, compression chord, sill anchor bolt spacing/count, and §4.3.2 Eq. 4.3-1 three-term deflection.",
  codeFamily: null,
  needsModel: false,
  input: woodShearWallInputSchema,
  example: WOOD_SHEAR_WALL_EXAMPLE,
  references: WOOD_SHEAR_WALL_REFERENCES,
  run: (input) => runWoodShearWall(input),
});
