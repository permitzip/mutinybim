// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { CalcRangeError, givenCite, roundTo, sourced, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { STEEL_TENSION_GUSSET_CALC_ID, STEEL_TENSION_GUSSET_CALC_VERSION } from "./steel-tension-gusset-id";
import { STEEL_TENSION_GUSSET_REFERENCES } from "./steel-tension-gusset-references";

/**
 * `struct.steel_tension_gusset`: AISC 360-22 Chapters D, E & J + AISC Manual
 * Part 9 LRFD design check for concentric steel tension braces and gusset
 * plates — bolted or welded connections (#76).
 *
 * Evaluates:
 * 1. Optional brace slenderness preference L/r <= 300 (§D1 User Note)
 * 2. Brace tensile yielding (§D2(a), Eq. D2-1, φ = 0.90)
 * 3. Brace tensile rupture with shear lag U (§D2(b), Eq. D2-2, Table D3.1, §B4.3b, φ = 0.75)
 * 4. Brace block shear rupture (§J4.3, Eq. J4-5, φ = 0.75)
 * 5. Fastener strength:
 *    - Bolted: bolt shear (§J3.6, Table J3.2, φ = 0.75), bolt bearing & tearout
 *      on brace and gusset (§J3.10, Eq. J3-6a, φ = 0.75), and per-bolt combined
 *      group capacity
 *    - Welded: fillet weld shear (§J2.4, Table J2.5, φ = 0.75) and base-metal
 *      shear yielding/rupture along weld toes on brace and gusset (§J4.2)
 * 6. Gusset plate Whitmore section yielding (§J4.1(a), φ = 0.90), rupture
 *    (§J4.1(b), φ = 0.75), and gusset block shear (§J4.3, φ = 0.75)
 * 7. Optional gusset compression buckling under reversible compression demand
 *    using Thornton effective width & average unbraced length (§J4.4 & §E3, φ = 0.90)
 */

export { STEEL_TENSION_GUSSET_CALC_ID, STEEL_TENSION_GUSSET_CALC_VERSION } from "./steel-tension-gusset-id";

const aisc = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "AISC 360",
  edition: "2022",
  clause,
  detail,
  text: `AISC 360-22 ${clause}: ${detail}`,
});

const aiscManual = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "AISC Steel Construction Manual",
  edition: "16th Ed.",
  clause,
  detail,
  text: `AISC Manual 16th Ed. ${clause}: ${detail}`,
});

export const STEEL_TENSION_GUSSET_INPUTS_NOTE =
  "Inputs taken as given (LRFD, US customary units: in, ft, ksi, kip): brace section properties (Ag, t_brace, x_bar, optional L and r_min), material strengths (Fy, Fu), factored demands (Tu, optional Pu_comp), fastener/weld layout, and gusset geometry come from the project's structural design; verify each input against section tables and fabrication drawings, and compare against hand calculations (four reference cases ship with this calc).";

export const AISC_360_22_TENSION_GUSSET_EQ = {
  slenderness: "§D1 User Note",
  braceYield: "§D2(a), Eq. D2-1",
  braceRupture: "§D2(b), Eq. D2-2",
  netArea: "§B4.3b & §D3.2",
  shearLag: "§D3.3, Table D3.1",
  blockShear: "§J4.3, Eq. J4-5",
  boltShear: "§J3.6, Eq. J3-1 & Table J3.2",
  boltBearing: "§J3.10, Eq. J3-6a",
  weldShear: "§J2.4, Table J2.5",
  baseMetalShear: "§J4.2, Eq. J4-3 & J4-4",
  whitmoreYield: "§J4.1(a), Eq. J4-1",
  whitmoreRupture: "§J4.1(b), Eq. J4-2",
  whitmoreWidth: "Part 9 (Whitmore 30 deg spread)",
  gussetCompYield: "§J4.4(a), Eq. J4-6",
  gussetCompBuckling: "§J4.4(b) & §E3, Eq. E3-2 to E3-4",
} as const;
const EQ = AISC_360_22_TENSION_GUSSET_EQ;

export const CITE_SLENDERNESS = aisc(EQ.slenderness, "recommended tension member slenderness L/r <= 300");
export const CITE_BRACE_YIELD = aisc(EQ.braceYield, "tensile yielding phi*Pn = 0.90*Fy*Ag");
export const CITE_BRACE_RUPTURE = aisc(EQ.braceRupture, "tensile rupture phi*Pn = 0.75*Fu*Ae, Ae = U*An");
export const CITE_NET_AREA = aisc(EQ.netArea, "net area with +1/16 in hole damage allowance (dh + 1/16)");
export const CITE_SHEAR_LAG = aisc(EQ.shearLag, "shear lag factor U");
export const CITE_BLOCK_SHEAR = aisc(EQ.blockShear, "block shear rupture Rn = min(0.60*Fu*Anv, 0.60*Fy*Agv) + Ubs*Fu*Ant, phi = 0.75");
export const CITE_BOLT_SHEAR = aisc(EQ.boltShear, "bolt shear strength phi*Rn = 0.75*n_b*n_planes*Fnv*Ab");
export const CITE_BOLT_BEARING = aisc(EQ.boltBearing, "bolt bearing and tearout rn = min(1.2*lc*t*Fu, 2.4*db*t*Fu), phi = 0.75");
export const CITE_WELD_SHEAR = aisc(EQ.weldShear, "fillet weld shear phi*Rn = 0.75*0.60*FEXX*(0.707*w)*L_total");
export const CITE_BASE_METAL_SHEAR = aisc(EQ.baseMetalShear, "base metal shear yielding (phi = 1.00) and shear rupture (phi = 0.75)");
export const CITE_WHITMORE_WIDTH = aiscManual(EQ.whitmoreWidth, "Whitmore effective width lw = w_outer + 2*l*tan(30 deg)");
export const CITE_WHITMORE_YIELD = aisc(EQ.whitmoreYield, "affected element tensile yielding phi*Rn = 0.90*Fy*Agw");
export const CITE_WHITMORE_RUPTURE = aisc(EQ.whitmoreRupture, "affected element tensile rupture phi*Rn = 0.75*Fu*Anw");
export const CITE_GUSSET_COMP_YIELD = aisc(EQ.gussetCompYield, "compression element yielding for KL/r <= 25, phi*Pn = 0.90*Fy*Agw");
export const CITE_GUSSET_COMP_BUCKLING = aisc(EQ.gussetCompBuckling, "Thornton gusset flexural buckling for KL/r > 25, phi*Pn = 0.90*Fcr*Agw");

export const STEEL_E_KSI = 29000;
export const STD_HOLE_CLEARANCE_IN = 1 / 16;
export const HOLE_DAMAGE_ALLOWANCE_IN = 1 / 16;
export const WELD_THROAT_FACTOR = 0.707;
export const TAN_30_DEG = Math.tan(Math.PI / 6);

/** AISC 360-22 Table J3.2 nominal shear stress F_nv (ksi) for standard ASTM F3125 bolt grades. */
export const BOLT_GRADE_FNV_KSI = {
  "A325-N": 54,
  "A325-X": 68,
  "A490-N": 68,
  "A490-X": 84,
} as const;
export type BoltGrade = keyof typeof BOLT_GRADE_FNV_KSI;

const BOLTED_ONLY_KEYS = [
  "d_bolt_in",
  "d_hole_in",
  "bolt_grade",
  "fnv_ksi",
  "n_shear_planes",
  "n_rows",
  "n_lines",
  "s_in",
  "g_in",
  "le_in",
  "lv_in",
  "gusset_le_in",
  "gusset_lv_in",
  "brace_block_shear_mode",
] as const;

const WELDED_ONLY_KEYS = [
  "weld_size_in",
  "fexx_ksi",
  "weld_length_in",
  "n_weld_lines",
  "weld_width_in",
  "weld_sides",
] as const;

export const steelTensionGussetInputSchema = z
  .object({
    /** Fastener mode: "bolted" or "welded". */
    connection_type: z.enum(["bolted", "welded"]),
    /** Factored tension demand Tu (kip, LRFD). */
    tu_kip: z.number().finite().positive().max(1e6),
    /** Optional factored compression demand Pu (kip, LRFD) for reversible brace / Thornton gusset buckling. */
    pu_comp_kip: z.number().finite().min(0).max(1e6).optional(),
    /** Governing nominal Chapter E compressive strength of this brace including its slenderness and restraint. */
    brace_pn_kip: sourced(z.number().finite().positive()).optional(),

    // Brace properties
    /** Brace gross cross-sectional area Ag (in^2). */
    ag_in2: z.number().finite().positive().max(1e4),
    /** Thickness of a single connected brace leg/wall t_brace (in). */
    t_brace_in: z.number().finite().positive().max(24),
    /** Connection eccentricity x_bar from plane of connection to brace centroid (in, >= 0). */
    x_bar_in: z.number().finite().min(0).max(100),
    /** Brace yield stress Fy (ksi). */
    fy_brace_ksi: z.number().finite().positive().max(200),
    /** Brace tensile strength Fu (ksi). */
    fu_brace_ksi: z.number().finite().positive().max(250),
    /** Optional brace unbraced length L (ft) for AISC §D1 slenderness L/r <= 300 check. Pair with r_min_in. */
    length_ft: z.number().finite().positive().max(500).optional(),
    /** Optional brace minimum radius of gyration r_min (in) for §D1 check. Pair with length_ft. */
    r_min_in: z.number().finite().positive().max(100).optional(),
    /** Optional explicit shear lag factor U override with citation source (e.g. AISC Table D3.1 Case 7/8). */
    u_override: sourced(z.number().finite().positive().max(1)).optional(),
    /** Block shear tension stress uniformity factor U_bs (§J4.3): 1.0 (uniform, default) or 0.5 (non-uniform). */
    u_bs: z.union([z.literal(1), z.literal(0.5)]).optional(),
    /** Bolted multi-line brace block shear pattern: "symmetric_two_plane" (default for n_lines >= 2) or "single_edge_plane". */
    brace_block_shear_mode: z.enum(["symmetric_two_plane", "single_edge_plane"]).optional(),

    // Gusset plate properties
    /** Gusset plate thickness t_g (in). */
    t_gusset_in: z.number().finite().positive().max(24),
    /** Gusset yield stress Fy (ksi). */
    fy_gusset_ksi: z.number().finite().positive().max(200),
    /** Gusset tensile strength Fu (ksi). */
    fu_gusset_ksi: z.number().finite().positive().max(250),
    /** Optional maximum available gusset width perpendicular to brace axis (in) that truncates the 30 deg Whitmore spread. */
    gusset_max_width_in: z.number().finite().positive().max(500).optional(),
    /** Optional gusset end distance parallel to load (in); defaults to le_in for bolted connections. */
    gusset_le_in: z.number().finite().positive().max(100).optional(),
    /** Optional gusset free edge distance perpendicular to load (in) for single-line bolted gusset block shear. */
    gusset_lv_in: z.number().finite().positive().max(100).optional(),
    /** Optional direct Thornton average unbraced gusset length L_avg (in) for compression buckling. Mutually exclusive with thornton_l1/l2/l3. */
    whitmore_buckling_length_in: z.number().finite().positive().max(500).optional(),
    /** Optional Thornton unbraced length L1 at left Whitmore edge (in). Supply with L2 and L3. */
    thornton_l1_in: z.number().finite().positive().max(500).optional(),
    /** Optional Thornton unbraced length L2 at centerline (in). Supply with L1 and L3. */
    thornton_l2_in: z.number().finite().positive().max(500).optional(),
    /** Optional Thornton unbraced length L3 at right Whitmore edge (in). Supply with L1 and L2. */
    thornton_l3_in: z.number().finite().positive().max(500).optional(),
    /** Effective length factor K for gusset compression buckling (required when pu_comp_kip > 0; e.g. 0.65 braced or 1.2 sway). */
    k_gusset: z.number().finite().positive().max(3).optional(),

    // Bolted connection inputs
    /** Bolt nominal diameter d_b (in). */
    d_bolt_in: z.number().finite().positive().max(4).optional(),
    /** Optional bolt hole diameter d_h (in); defaults to d_bolt_in + 1/16 in. Net area always adds +1/16 in per §B4.3b. */
    d_hole_in: z.number().finite().positive().max(5).optional(),
    /** Optional ASTM F3125 bolt grade for Table J3.2 Fnv lookup ("A325-N", "A325-X", "A490-N", "A490-X"). Mutually exclusive with fnv_ksi. */
    bolt_grade: z.enum(["A325-N", "A325-X", "A490-N", "A490-X"]).optional(),
    /** Optional explicit bolt nominal shear stress Fnv (ksi). Mutually exclusive with bolt_grade. */
    fnv_ksi: z.number().finite().positive().max(200).optional(),
    /** Number of shear planes per bolt (1 = single shear / 1 brace ply, 2 = double shear / 2 brace plies straddling gusset). */
    n_shear_planes: z.union([z.literal(1), z.literal(2)]).optional(),
    /** Number of bolt rows parallel to brace load (>= 2 so connection length l = (n_rows - 1)*s > 0). */
    n_rows: z.number().int().min(2).max(50).optional(),
    /** Number of bolt gage lines perpendicular to brace load (>= 1). */
    n_lines: z.number().int().min(1).max(20).optional(),
    /** Bolt pitch spacing s parallel to load (in). */
    s_in: z.number().finite().positive().max(100).optional(),
    /** Bolt gage spacing g perpendicular to load (in); required when n_lines >= 2. */
    g_in: z.number().finite().positive().max(100).optional(),
    /** Brace end distance l_e parallel to load (in). */
    le_in: z.number().finite().positive().max(100).optional(),
    /** Brace edge distance l_v perpendicular to load (in). */
    lv_in: z.number().finite().positive().max(100).optional(),

    // Welded connection inputs
    /** Fillet weld leg size w (in, e.g. 0.25 for 1/4 in, 0.3125 for 5/16 in). */
    weld_size_in: z.number().finite().positive().max(4).optional(),
    /** Weld electrode classification strength F_EXX (ksi, e.g. 70, 80). */
    fexx_ksi: z.number().finite().positive().max(200).optional(),
    /** Longitudinal fillet weld length l per weld line (in). */
    weld_length_in: z.number().finite().positive().max(200).optional(),
    /** Number of longitudinal fillet weld lines (e.g. 2 for single plate/angle, 4 for slotted HSS or double angle). */
    n_weld_lines: z.number().int().min(2).max(20).optional(),
    /** Transverse distance w between longitudinal weld lines perpendicular to load (in). */
    weld_width_in: z.number().finite().positive().max(200).optional(),
    /** Number of gusset faces welded (1 = single-sided, 2 = double-sided). Defaults to 2 when n_weld_lines >= 4 and even, else 1. */
    weld_sides: z.union([z.literal(1), z.literal(2)]).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    if (i.fu_brace_ksi < i.fy_brace_ksi) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fu_brace_ksi"],
        message: `Brace Fu (${i.fu_brace_ksi} ksi) cannot be less than Fy (${i.fy_brace_ksi} ksi).`,
      });
    }
    if (i.fu_gusset_ksi < i.fy_gusset_ksi) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fu_gusset_ksi"],
        message: `Gusset Fu (${i.fu_gusset_ksi} ksi) cannot be less than Fy (${i.fy_gusset_ksi} ksi).`,
      });
    }

    // Slenderness pairing
    if ((i.length_ft === undefined) !== (i.r_min_in === undefined)) {
      const missing = i.length_ft === undefined ? "length_ft" : "r_min_in";
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [missing],
        message: `Brace slenderness check (§D1) requires both length_ft and r_min_in; supply both or omit both.`,
      });
    }

    // Thornton / compression buckling pairing
    const hasL123 = [i.thornton_l1_in, i.thornton_l2_in, i.thornton_l3_in];
    const l123Count = hasL123.filter((v) => v !== undefined).length;
    if (l123Count > 0 && l123Count < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["thornton_l1_in"],
        message: "Provide all three Thornton lengths (thornton_l1_in, thornton_l2_in, thornton_l3_in) or use whitmore_buckling_length_in.",
      });
    }
    if (l123Count > 0 && i.whitmore_buckling_length_in !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["whitmore_buckling_length_in"],
        message: "Provide either whitmore_buckling_length_in OR thornton_l1_in/l2/l3, not both.",
      });
    }
    const puComp = i.pu_comp_kip ?? 0;
    if (puComp > 0) {
      if (!i.brace_pn_kip || i.brace_pn_kip.value > i.ag_in2 * i.fy_brace_ksi) {
        ctx.addIssue({ code: "custom", path: ["brace_pn_kip"], message:
          "Give the governing AISC Chapter E nominal compression strength Pn of the brace and its source. Pn cannot exceed Ag × Fy." });
      }
      if (i.whitmore_buckling_length_in === undefined && l123Count !== 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["whitmore_buckling_length_in"],
          message: "Gusset compression buckling check (pu_comp_kip > 0) requires whitmore_buckling_length_in or thornton_l1_in/l2/l3.",
        });
      }
      if (i.k_gusset === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["k_gusset"],
          message: "Gusset compression buckling check (pu_comp_kip > 0) requires explicit effective length factor k_gusset (e.g. 0.65 braced or 1.2 sway-unbraced).",
        });
      }
    }

    if (i.connection_type === "bolted") {
      for (const k of WELDED_ONLY_KEYS) {
        if (i[k] !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [k],
            message: `${k} is only valid when connection_type is "welded".`,
          });
        }
      }
      const requiredBolted = ["d_bolt_in", "n_shear_planes", "n_rows", "n_lines", "s_in", "le_in", "lv_in"] as const;
      for (const k of requiredBolted) {
        if (i[k] === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [k],
            message: `${k} is required when connection_type is "bolted".`,
          });
        }
      }
      if (i.bolt_grade === undefined && i.fnv_ksi === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["bolt_grade"],
          message: 'Bolted connection requires either bolt_grade ("A325-N" | "A325-X" | "A490-N" | "A490-X") or explicit fnv_ksi.',
        });
      }
      if (i.bolt_grade !== undefined && i.fnv_ksi !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fnv_ksi"],
          message: "Provide either bolt_grade or explicit fnv_ksi, not both.",
        });
      }
      if (i.n_lines !== undefined && i.n_lines >= 2 && i.g_in === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["g_in"],
          message: "g_in (bolt gage spacing perpendicular to load) is required when n_lines >= 2.",
        });
      }

      if (
        i.d_bolt_in !== undefined &&
        i.n_shear_planes !== undefined &&
        i.n_rows !== undefined &&
        i.n_lines !== undefined &&
        i.s_in !== undefined &&
        i.le_in !== undefined &&
        i.lv_in !== undefined
      ) {
        const dHole = i.d_hole_in ?? i.d_bolt_in + STD_HOLE_CLEARANCE_IN;
        const dHoleEff = dHole + HOLE_DAMAGE_ALLOWANCE_IN;

        if (i.d_hole_in !== undefined && i.d_hole_in < i.d_bolt_in) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["d_hole_in"],
            message: `d_hole_in (${i.d_hole_in} in) cannot be smaller than bolt diameter d_bolt_in (${i.d_bolt_in} in).`,
          });
        }
        if (i.le_in <= dHole / 2) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["le_in"],
            message: `Brace end distance le_in (${i.le_in} in) must exceed d_hole/2 (${roundTo(dHole / 2, 4)} in) for positive end clear distance lc.`,
          });
        }
        const gussetLe = i.gusset_le_in ?? i.le_in;
        if (gussetLe <= dHole / 2) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["gusset_le_in"],
            message: `Gusset end distance gusset_le_in (${gussetLe} in) must exceed d_hole/2 (${roundTo(dHole / 2, 4)} in).`,
          });
        }
        if (i.s_in <= dHoleEff) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["s_in"],
            message: `Bolt pitch s_in (${i.s_in} in) must exceed effective hole diameter d_hole + 1/16 (${roundTo(dHoleEff, 4)} in).`,
          });
        }
        if (i.lv_in <= 0.5 * dHoleEff) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["lv_in"],
            message: `Brace edge distance lv_in (${i.lv_in} in) must exceed 0.5*(d_hole + 1/16) (${roundTo(0.5 * dHoleEff, 4)} in).`,
          });
        }
        if (i.gusset_lv_in !== undefined && i.gusset_lv_in <= 0.5 * dHoleEff) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["gusset_lv_in"],
            message: `Gusset edge distance gusset_lv_in (${i.gusset_lv_in} in) must exceed 0.5*(d_hole + 1/16) (${roundTo(0.5 * dHoleEff, 4)} in).`,
          });
        }
        if (i.n_lines >= 2 && i.g_in !== undefined && i.g_in <= dHoleEff) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["g_in"],
            message: `Bolt gage g_in (${i.g_in} in) must exceed effective hole diameter d_hole + 1/16 (${roundTo(dHoleEff, 4)} in).`,
          });
        }
        const connLen = (i.n_rows - 1) * i.s_in;
        if (connLen <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["n_rows"],
            message: "Connection length l = (n_rows - 1) * s_in must be strictly positive.",
          });
        } else if (i.u_override === undefined && i.x_bar_in >= connLen) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["x_bar_in"],
            message: `Connection eccentricity x_bar_in (${i.x_bar_in} in) must be less than connection length l (${roundTo(connLen, 4)} in) so shear lag U = 1 - x_bar/l > 0, or supply u_override.`,
          });
        }
        const anBrace = i.ag_in2 - i.n_shear_planes * i.n_lines * dHoleEff * i.t_brace_in;
        if (anBrace <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ag_in2"],
            message: `Brace net area An (${roundTo(anBrace, 4)} in^2) is <= 0 after deducting ${i.n_shear_planes} ply x ${i.n_lines} line(s) of ${roundTo(dHoleEff, 4)} in holes.`,
          });
        }
        const lNv = connLen + i.le_in - (i.n_rows - 0.5) * dHoleEff;
        if (lNv <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["le_in"],
            message: `Brace net block-shear length Lnv (${roundTo(lNv, 4)} in) is <= 0; increase spacing s_in or end distance le_in.`,
          });
        }
        const lNvGusset = connLen + gussetLe - (i.n_rows - 0.5) * dHoleEff;
        if (lNvGusset <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["gusset_le_in"],
            message: `Gusset net block-shear length Lnv (${roundTo(lNvGusset, 4)} in) is <= 0; increase spacing s_in or gusset_le_in.`,
          });
        }
        const wOuter = (i.n_lines - 1) * (i.g_in ?? 0);
        const lwRaw = wOuter + 2 * connLen * TAN_30_DEG;
        const lw = i.gusset_max_width_in !== undefined ? Math.min(lwRaw, i.gusset_max_width_in) : lwRaw;
        const anwGusset = (lw - i.n_lines * dHoleEff) * i.t_gusset_in;
        if (anwGusset <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["gusset_max_width_in"],
            message: `Gusset net Whitmore area Anw (${roundTo(anwGusset, 4)} in^2) is <= 0 after bolt hole deduction.`,
          });
        }
      }
    } else {
      for (const k of BOLTED_ONLY_KEYS) {
        if (i[k] !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [k],
            message: `${k} is only valid when connection_type is "bolted".`,
          });
        }
      }
      const requiredWelded = ["weld_size_in", "fexx_ksi", "weld_length_in", "n_weld_lines", "weld_width_in"] as const;
      for (const k of requiredWelded) {
        if (i[k] === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [k],
            message: `${k} is required when connection_type is "welded".`,
          });
        }
      }
      if (i.n_weld_lines !== undefined && i.weld_sides !== undefined && i.n_weld_lines % i.weld_sides !== 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["weld_sides"],
          message: `n_weld_lines (${i.n_weld_lines}) must be divisible by weld_sides (${i.weld_sides}).`,
        });
      }
      if (i.weld_length_in !== undefined && i.u_override === undefined && i.x_bar_in >= i.weld_length_in) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["x_bar_in"],
          message: `Connection eccentricity x_bar_in (${i.x_bar_in} in) must be less than weld_length_in (${i.weld_length_in} in) so shear lag U = 1 - x_bar/l > 0, or supply u_override.`,
        });
      }
    }
  });

export type SteelTensionGussetInput = z.input<typeof steelTensionGussetInputSchema>;

export type LimitStateCheckStatus = "checked" | "not_checked" | "not_applicable";

export type ShearLagBasis = "override" | "table_d3_1_case_1" | "table_d3_1_case_2" | "table_d3_1_case_4";

export type GussetBucklingRegime = "not_checked" | "yielding_j4_4a" | "inelastic_buckling_e3_2" | "elastic_buckling_e3_3";

export interface TensionGussetCheckRow {
  readonly id: string;
  readonly label: string;
  readonly clause: string;
  readonly phi: number | null;
  readonly rnKip: number | null;
  readonly phiRnKip: number | null;
  readonly demandKip: number | null;
  readonly dcr: number | null;
  readonly status: LimitStateCheckStatus;
  readonly passes: boolean | null;
}

export interface SteelTensionGussetResult {
  readonly connectionType: "bolted" | "welded";
  readonly tuKip: number;
  readonly puCompKip: number;
  readonly connectionLengthIn: number;
  readonly slendernessRatio: number | null;
  readonly slendernessOk: boolean | null;
  readonly braceAgIn2: number;
  readonly braceAnIn2: number;
  readonly shearLagU: number;
  readonly shearLagBasis: ShearLagBasis;
  readonly braceAeIn2: number;
  readonly dHoleIn: number | null;
  readonly dHoleEffIn: number | null;
  readonly fnvKsi: number | null;
  readonly totalBolts: number | null;
  readonly totalWeldLengthIn: number | null;
  readonly gussetWeldShearPlanes: number | null;
  readonly whitmoreOuterWidthIn: number;
  readonly whitmoreWidthRawIn: number;
  readonly whitmoreWidthIn: number;
  readonly whitmoreTruncated: boolean;
  readonly gussetAgwIn2: number;
  readonly gussetAnwIn2: number;
  readonly thorntonLengthIn: number | null;
  readonly kGusset: number | null;
  readonly gussetRgIn: number | null;
  readonly gussetKlOverR: number | null;
  readonly gussetFeKsi: number | null;
  readonly gussetFcrKsi: number | null;
  readonly gussetBucklingRegime: GussetBucklingRegime;
  readonly braceYieldPhiPnKip: number;
  readonly braceRupturePhiPnKip: number;
  readonly braceBlockShearPhiRnKip: number;
  readonly fastenerGoverningPhiRnKip: number;
  readonly boltShearPhiRnKip: number | null;
  readonly braceBearingPhiRnKip: number | null;
  readonly gussetBearingPhiRnKip: number | null;
  readonly boltGroupCombinedPhiRnKip: number | null;
  readonly filletWeldPhiRnKip: number | null;
  readonly braceBaseMetalPhiRnKip: number | null;
  readonly gussetBaseMetalPhiRnKip: number | null;
  readonly gussetWhitmoreYieldPhiRnKip: number;
  readonly gussetWhitmoreRupturePhiRnKip: number;
  readonly gussetBlockShearPhiRnKip: number | null;
  readonly gussetCompPhiPnKip: number | null;
  readonly governingCheckId: string;
  readonly governingCheckLabel: string;
  readonly governingPhiRnKip: number;
  readonly governingDcr: number;
  readonly passes: boolean;
  readonly checks: readonly TensionGussetCheckRow[];
}

function checkFinite(...nums: number[]): void {
  if (!nums.every((n) => Number.isFinite(n))) throw new CalcRangeError();
}

function req<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) {
    throw new RangeError(`Missing required ${label}`);
  }
  return value;
}

/** Pure AISC 360-22 Chapters D, E & J LRFD arithmetic (US customary units: in, ft, ksi, kip). */
export function steelTensionGusset(i: z.output<typeof steelTensionGussetInputSchema>): SteelTensionGussetResult {
  const tu = i.tu_kip;
  const puComp = i.pu_comp_kip ?? 0;
  const uBs = i.u_bs ?? 1.0;

  // 1. Optional §D1 slenderness
  let slendernessRatio: number | null = null;
  let slendernessOk: boolean | null = null;
  if (i.length_ft !== undefined && i.r_min_in !== undefined) {
    slendernessRatio = (i.length_ft * 12) / i.r_min_in;
    checkFinite(slendernessRatio);
    slendernessOk = slendernessRatio <= 300 + 1e-12;
  }

  // Connection geometry & net area
  let connectionLengthIn: number;
  let braceAnIn2: number;
  let whitmoreOuterWidthIn: number;
  let dHoleIn: number | null = null;
  let dHoleEffIn: number | null = null;
  let fnvKsi: number | null = null;
  let totalBolts: number | null = null;
  let totalWeldLengthIn: number | null = null;
  let gussetWeldShearPlanes: number | null = null;

  if (i.connection_type === "bolted") {
    const dBolt = req(i.d_bolt_in, "d_bolt_in");
    dHoleIn = i.d_hole_in ?? dBolt + STD_HOLE_CLEARANCE_IN;
    dHoleEffIn = dHoleIn + HOLE_DAMAGE_ALLOWANCE_IN;
    fnvKsi = i.fnv_ksi ?? BOLT_GRADE_FNV_KSI[req(i.bolt_grade, "bolt_grade")];
    const nPlanes = req(i.n_shear_planes, "n_shear_planes");
    const nRows = req(i.n_rows, "n_rows");
    const nLines = req(i.n_lines, "n_lines");
    const s = req(i.s_in, "s_in");
    const g = i.g_in ?? 0;
    totalBolts = nRows * nLines;
    connectionLengthIn = (nRows - 1) * s;
    braceAnIn2 = i.ag_in2 - nPlanes * nLines * dHoleEffIn * i.t_brace_in;
    whitmoreOuterWidthIn = (nLines - 1) * g;
  } else {
    connectionLengthIn = req(i.weld_length_in, "weld_length_in");
    braceAnIn2 = i.ag_in2;
    whitmoreOuterWidthIn = req(i.weld_width_in, "weld_width_in");
    const nWeldLines = req(i.n_weld_lines, "n_weld_lines");
    const weldSides = i.weld_sides ?? (nWeldLines >= 4 && nWeldLines % 2 === 0 ? 2 : 1);
    totalWeldLengthIn = nWeldLines * connectionLengthIn;
    gussetWeldShearPlanes = nWeldLines / weldSides;
  }

  // Shear lag factor U (AISC 360-22 Table D3.1)
  let shearLagU: number;
  let shearLagBasis: ShearLagBasis;
  if (i.u_override !== undefined) {
    shearLagU = i.u_override.value;
    shearLagBasis = "override";
  } else if (i.x_bar_in > 0) {
    shearLagU = Math.min(1.0, 1 - i.x_bar_in / connectionLengthIn);
    shearLagBasis = "table_d3_1_case_2";
  } else if (i.connection_type === "bolted") {
    shearLagU = 1.0;
    shearLagBasis = "table_d3_1_case_1";
  } else {
    const l = connectionLengthIn;
    const w = req(i.weld_width_in, "weld_width_in");
    shearLagU = (3 * l * l) / (3 * l * l + w * w);
    shearLagBasis = "table_d3_1_case_4";
  }

  const braceAeIn2 = shearLagU * braceAnIn2;
  checkFinite(connectionLengthIn, braceAnIn2, shearLagU, braceAeIn2);

  // Limit State 1: Brace Tensile Yielding (§D2(a), φ = 0.90)
  const braceYieldRn = i.fy_brace_ksi * i.ag_in2;
  const braceYieldPhiPnKip = 0.9 * braceYieldRn;

  // Limit State 2: Brace Tensile Rupture (§D2(b), φ = 0.75)
  const braceRuptureRn = i.fu_brace_ksi * braceAeIn2;
  const braceRupturePhiPnKip = 0.75 * braceRuptureRn;

  // Limit State 3: Brace Block Shear (§J4.3, Eq. J4-5, φ = 0.75)
  let braceBlockShearRn: number;
  if (i.connection_type === "bolted") {
    const nPlies = req(i.n_shear_planes, "n_shear_planes");
    const nRows = req(i.n_rows, "n_rows");
    const nLines = req(i.n_lines, "n_lines");
    const s = req(i.s_in, "s_in");
    const g = i.g_in ?? 0;
    const le = req(i.le_in, "le_in");
    const lv = req(i.lv_in, "lv_in");
    const dHoleEff = req(dHoleEffIn, "dHoleEffIn");
    const mode = i.brace_block_shear_mode ?? (nLines >= 2 ? "symmetric_two_plane" : "single_edge_plane");
    const lGv = (nRows - 1) * s + le;
    const lNv = lGv - (nRows - 0.5) * dHoleEff;
    let aGv: number;
    let aNv: number;
    let aNt: number;
    if (mode === "single_edge_plane") {
      aGv = nPlies * lGv * i.t_brace_in;
      aNv = nPlies * lNv * i.t_brace_in;
      const lNt = lv + (nLines - 1) * g - (nLines - 0.5) * dHoleEff;
      aNt = nPlies * lNt * i.t_brace_in;
    } else {
      aGv = nPlies * 2 * lGv * i.t_brace_in;
      aNv = nPlies * 2 * lNv * i.t_brace_in;
      const lNtCenter = (nLines - 1) * (req(i.g_in, "g_in") - dHoleEff);
      const lNtOuter = 2 * (lv - 0.5 * dHoleEff);
      aNt = nPlies * Math.min(lNtCenter, lNtOuter) * i.t_brace_in;
    }
    braceBlockShearRn = Math.min(0.6 * i.fu_brace_ksi * aNv, 0.6 * i.fy_brace_ksi * aGv) + uBs * i.fu_brace_ksi * aNt;
  } else {
    const nWeldLines = req(i.n_weld_lines, "n_weld_lines");
    const weldSides = i.weld_sides ?? (nWeldLines >= 4 && nWeldLines % 2 === 0 ? 2 : 1);
    const l = req(i.weld_length_in, "weld_length_in");
    const w = req(i.weld_width_in, "weld_width_in");
    const aGv = weldSides * 2 * l * i.t_brace_in;
    const aNv = aGv;
    const aNt = weldSides * w * i.t_brace_in;
    braceBlockShearRn = Math.min(0.6 * i.fu_brace_ksi * aNv, 0.6 * i.fy_brace_ksi * aGv) + uBs * i.fu_brace_ksi * aNt;
  }
  const braceBlockShearPhiRnKip = 0.75 * braceBlockShearRn;
  checkFinite(braceYieldPhiPnKip, braceRupturePhiPnKip, braceBlockShearPhiRnKip);

  // Limit State 4: Fastener Strength (Bolted or Welded)
  const fastenerDemand = Math.max(tu, puComp);
  let boltShearRn: number | null = null;
  let boltShearPhiRnKip: number | null = null;
  let braceBearingRn: number | null = null;
  let braceBearingPhiRnKip: number | null = null;
  let gussetBearingRn: number | null = null;
  let gussetBearingPhiRnKip: number | null = null;
  let boltGroupCombinedRn: number | null = null;
  let boltGroupCombinedPhiRnKip: number | null = null;

  let filletWeldRn: number | null = null;
  let filletWeldPhiRnKip: number | null = null;
  let braceBaseMetalPhiRnKip: number | null = null;
  let gussetBaseMetalPhiRnKip: number | null = null;
  let fastenerGoverningPhiRnKip: number;

  const checks: TensionGussetCheckRow[] = [
    {
      id: "brace_tensile_yielding",
      label: "Brace tensile yielding",
      clause: EQ.braceYield,
      phi: 0.9,
      rnKip: braceYieldRn,
      phiRnKip: braceYieldPhiPnKip,
      demandKip: tu,
      dcr: tu / braceYieldPhiPnKip,
      status: "checked",
      passes: tu <= braceYieldPhiPnKip + 1e-12,
    },
    {
      id: "brace_tensile_rupture",
      label: "Brace tensile rupture",
      clause: EQ.braceRupture,
      phi: 0.75,
      rnKip: braceRuptureRn,
      phiRnKip: braceRupturePhiPnKip,
      demandKip: tu,
      dcr: tu / braceRupturePhiPnKip,
      status: "checked",
      passes: tu <= braceRupturePhiPnKip + 1e-12,
    },
    {
      id: "brace_block_shear",
      label: "Brace block shear rupture",
      clause: EQ.blockShear,
      phi: 0.75,
      rnKip: braceBlockShearRn,
      phiRnKip: braceBlockShearPhiRnKip,
      demandKip: tu,
      dcr: tu / braceBlockShearPhiRnKip,
      status: "checked",
      passes: tu <= braceBlockShearPhiRnKip + 1e-12,
    },
  ];

  if (i.connection_type === "bolted") {
    const dBolt = req(i.d_bolt_in, "d_bolt_in");
    const dHole = req(dHoleIn, "dHoleIn");
    const nPlanes = req(i.n_shear_planes, "n_shear_planes");
    const nRows = req(i.n_rows, "n_rows");
    const nLines = req(i.n_lines, "n_lines");
    const s = req(i.s_in, "s_in");
    const leBrace = req(i.le_in, "le_in");
    const leGusset = i.gusset_le_in ?? leBrace;

    const ab = (Math.PI * dBolt * dBolt) / 4;
    const rnvPerBolt = nPlanes * req(fnvKsi, "fnvKsi") * ab;
    boltShearRn = req(totalBolts, "totalBolts") * rnvPerBolt;
    boltShearPhiRnKip = 0.75 * boltShearRn;

    const lcEndBrace = leBrace - dHole / 2;
    const lcEndGusset = leGusset - dHole / 2;
    const lcInt = s - dHole;

    const rnEndBraceBolt = nPlanes * Math.min(1.2 * lcEndBrace * i.t_brace_in * i.fu_brace_ksi, 2.4 * dBolt * i.t_brace_in * i.fu_brace_ksi);
    const rnIntBraceBolt = nPlanes * Math.min(1.2 * lcInt * i.t_brace_in * i.fu_brace_ksi, 2.4 * dBolt * i.t_brace_in * i.fu_brace_ksi);
    braceBearingRn = nLines * (rnEndBraceBolt + (nRows - 1) * rnIntBraceBolt);
    braceBearingPhiRnKip = 0.75 * braceBearingRn;

    const rnEndGussetBolt = Math.min(1.2 * lcEndGusset * i.t_gusset_in * i.fu_gusset_ksi, 2.4 * dBolt * i.t_gusset_in * i.fu_gusset_ksi);
    const rnIntGussetBolt = Math.min(1.2 * lcInt * i.t_gusset_in * i.fu_gusset_ksi, 2.4 * dBolt * i.t_gusset_in * i.fu_gusset_ksi);
    gussetBearingRn = nLines * (rnEndGussetBolt + (nRows - 1) * rnIntGussetBolt);
    gussetBearingPhiRnKip = 0.75 * gussetBearingRn;

    const rnRow1 = Math.min(rnvPerBolt, rnEndBraceBolt, rnIntGussetBolt);
    const rnRowLast = Math.min(rnvPerBolt, rnIntBraceBolt, rnEndGussetBolt);
    const rnRowMid = Math.min(rnvPerBolt, rnIntBraceBolt, rnIntGussetBolt);
    boltGroupCombinedRn = nLines * (rnRow1 + rnRowLast + (nRows - 2) * rnRowMid);
    boltGroupCombinedPhiRnKip = 0.75 * boltGroupCombinedRn;
    fastenerGoverningPhiRnKip = boltGroupCombinedPhiRnKip;

    checkFinite(boltShearPhiRnKip, braceBearingPhiRnKip, gussetBearingPhiRnKip, boltGroupCombinedPhiRnKip);

    checks.push(
      {
        id: "bolt_shear",
        label: "Bolt shear",
        clause: EQ.boltShear,
        phi: 0.75,
        rnKip: boltShearRn,
        phiRnKip: boltShearPhiRnKip,
        demandKip: fastenerDemand,
        dcr: fastenerDemand / boltShearPhiRnKip,
        status: "checked",
        passes: fastenerDemand <= boltShearPhiRnKip + 1e-12,
      },
      {
        id: "brace_bolt_bearing",
        label: "Brace bolt bearing & tearout",
        clause: EQ.boltBearing,
        phi: 0.75,
        rnKip: braceBearingRn,
        phiRnKip: braceBearingPhiRnKip,
        demandKip: fastenerDemand,
        dcr: fastenerDemand / braceBearingPhiRnKip,
        status: "checked",
        passes: fastenerDemand <= braceBearingPhiRnKip + 1e-12,
      },
      {
        id: "gusset_bolt_bearing",
        label: "Gusset bolt bearing & tearout",
        clause: EQ.boltBearing,
        phi: 0.75,
        rnKip: gussetBearingRn,
        phiRnKip: gussetBearingPhiRnKip,
        demandKip: fastenerDemand,
        dcr: fastenerDemand / gussetBearingPhiRnKip,
        status: "checked",
        passes: fastenerDemand <= gussetBearingPhiRnKip + 1e-12,
      },
      {
        id: "bolt_group_combined",
        label: "Bolt group combined shear/bearing",
        clause: "§J3.6 & §J3.10",
        phi: 0.75,
        rnKip: boltGroupCombinedRn,
        phiRnKip: boltGroupCombinedPhiRnKip,
        demandKip: fastenerDemand,
        dcr: fastenerDemand / boltGroupCombinedPhiRnKip,
        status: "checked",
        passes: fastenerDemand <= boltGroupCombinedPhiRnKip + 1e-12,
      },
    );
  } else {
    const wSize = req(i.weld_size_in, "weld_size_in");
    const fexx = req(i.fexx_ksi, "fexx_ksi");
    const l = req(i.weld_length_in, "weld_length_in");
    const nWeldLines = req(i.n_weld_lines, "n_weld_lines");

    filletWeldRn = 0.6 * fexx * (WELD_THROAT_FACTOR * wSize) * req(totalWeldLengthIn, "totalWeldLengthIn");
    filletWeldPhiRnKip = 0.75 * filletWeldRn;

    const aBmBrace = nWeldLines * l * i.t_brace_in;
    const phiBmBraceYield = 1.0 * 0.6 * i.fy_brace_ksi * aBmBrace;
    const phiBmBraceRupture = 0.75 * 0.6 * i.fu_brace_ksi * aBmBrace;
    const braceBmYieldGov = phiBmBraceYield <= phiBmBraceRupture;
    braceBaseMetalPhiRnKip = Math.min(phiBmBraceYield, phiBmBraceRupture);

    const aBmGusset = req(gussetWeldShearPlanes, "gussetWeldShearPlanes") * l * i.t_gusset_in;
    const phiBmGussetYield = 1.0 * 0.6 * i.fy_gusset_ksi * aBmGusset;
    const phiBmGussetRupture = 0.75 * 0.6 * i.fu_gusset_ksi * aBmGusset;
    const gussetBmYieldGov = phiBmGussetYield <= phiBmGussetRupture;
    gussetBaseMetalPhiRnKip = Math.min(phiBmGussetYield, phiBmGussetRupture);

    fastenerGoverningPhiRnKip = Math.min(filletWeldPhiRnKip, braceBaseMetalPhiRnKip, gussetBaseMetalPhiRnKip);
    checkFinite(filletWeldPhiRnKip, braceBaseMetalPhiRnKip, gussetBaseMetalPhiRnKip);

    checks.push(
      {
        id: "fillet_weld_shear",
        label: "Fillet weld shear",
        clause: EQ.weldShear,
        phi: 0.75,
        rnKip: filletWeldRn,
        phiRnKip: filletWeldPhiRnKip,
        demandKip: fastenerDemand,
        dcr: fastenerDemand / filletWeldPhiRnKip,
        status: "checked",
        passes: fastenerDemand <= filletWeldPhiRnKip + 1e-12,
      },
      {
        id: "brace_base_metal_shear",
        label: braceBmYieldGov ? "Brace base metal shear yielding" : "Brace base metal shear rupture",
        clause: braceBmYieldGov ? "§J4.2(a), Eq. J4-3" : "§J4.2(b), Eq. J4-4",
        phi: braceBmYieldGov ? 1.0 : 0.75,
        rnKip: braceBmYieldGov ? 0.6 * i.fy_brace_ksi * aBmBrace : 0.6 * i.fu_brace_ksi * aBmBrace,
        phiRnKip: braceBaseMetalPhiRnKip,
        demandKip: fastenerDemand,
        dcr: fastenerDemand / braceBaseMetalPhiRnKip,
        status: "checked",
        passes: fastenerDemand <= braceBaseMetalPhiRnKip + 1e-12,
      },
      {
        id: "gusset_base_metal_shear",
        label: gussetBmYieldGov ? "Gusset base metal shear yielding" : "Gusset base metal shear rupture",
        clause: gussetBmYieldGov ? "§J4.2(a), Eq. J4-3" : "§J4.2(b), Eq. J4-4",
        phi: gussetBmYieldGov ? 1.0 : 0.75,
        rnKip: gussetBmYieldGov ? 0.6 * i.fy_gusset_ksi * aBmGusset : 0.6 * i.fu_gusset_ksi * aBmGusset,
        phiRnKip: gussetBaseMetalPhiRnKip,
        demandKip: fastenerDemand,
        dcr: fastenerDemand / gussetBaseMetalPhiRnKip,
        status: "checked",
        passes: fastenerDemand <= gussetBaseMetalPhiRnKip + 1e-12,
      },
    );
  }

  // Limit State 5: Gusset Plate Whitmore Section Yielding, Rupture & Block Shear
  const whitmoreWidthRawIn = whitmoreOuterWidthIn + 2 * connectionLengthIn * TAN_30_DEG;
  const whitmoreTruncated = i.gusset_max_width_in !== undefined && i.gusset_max_width_in < whitmoreWidthRawIn;
  const whitmoreWidthIn = whitmoreTruncated && i.gusset_max_width_in !== undefined ? i.gusset_max_width_in : whitmoreWidthRawIn;
  const gussetAgwIn2 = whitmoreWidthIn * i.t_gusset_in;
  const gussetAnwIn2 =
    i.connection_type === "bolted"
      ? (whitmoreWidthIn - req(i.n_lines, "n_lines") * req(dHoleEffIn, "dHoleEffIn")) * i.t_gusset_in
      : gussetAgwIn2;

  const gussetWhitmoreYieldRn = i.fy_gusset_ksi * gussetAgwIn2;
  const gussetWhitmoreYieldPhiRnKip = 0.9 * gussetWhitmoreYieldRn;

  const gussetWhitmoreRuptureRn = i.fu_gusset_ksi * gussetAnwIn2;
  const gussetWhitmoreRupturePhiRnKip = 0.75 * gussetWhitmoreRuptureRn;

  checkFinite(whitmoreWidthRawIn, whitmoreWidthIn, gussetAgwIn2, gussetAnwIn2, gussetWhitmoreYieldPhiRnKip, gussetWhitmoreRupturePhiRnKip);

  checks.push(
    {
      id: "gusset_whitmore_yielding",
      label: "Gusset Whitmore yielding",
      clause: EQ.whitmoreYield,
      phi: 0.9,
      rnKip: gussetWhitmoreYieldRn,
      phiRnKip: gussetWhitmoreYieldPhiRnKip,
      demandKip: tu,
      dcr: tu / gussetWhitmoreYieldPhiRnKip,
      status: "checked",
      passes: tu <= gussetWhitmoreYieldPhiRnKip + 1e-12,
    },
    {
      id: "gusset_whitmore_rupture",
      label: "Gusset Whitmore rupture",
      clause: EQ.whitmoreRupture,
      phi: 0.75,
      rnKip: gussetWhitmoreRuptureRn,
      phiRnKip: gussetWhitmoreRupturePhiRnKip,
      demandKip: tu,
      dcr: tu / gussetWhitmoreRupturePhiRnKip,
      status: "checked",
      passes: tu <= gussetWhitmoreRupturePhiRnKip + 1e-12,
    },
  );

  // Gusset block shear (§J4.3)
  let gussetBlockShearRn: number | null = null;
  let gussetBlockShearPhiRnKip: number | null = null;
  if (i.connection_type === "bolted") {
    const nRows = req(i.n_rows, "n_rows");
    const nLines = req(i.n_lines, "n_lines");
    const s = req(i.s_in, "s_in");
    const leGusset = i.gusset_le_in ?? req(i.le_in, "le_in");
    const dHoleEff = req(dHoleEffIn, "dHoleEffIn");
    const lGvG = (nRows - 1) * s + leGusset;
    const lNvG = lGvG - (nRows - 0.5) * dHoleEff;
    if (nLines >= 2) {
      const aGvG = 2 * lGvG * i.t_gusset_in;
      const aNvG = 2 * lNvG * i.t_gusset_in;
      const aNtG = (nLines - 1) * (req(i.g_in, "g_in") - dHoleEff) * i.t_gusset_in;
      gussetBlockShearRn = Math.min(0.6 * i.fu_gusset_ksi * aNvG, 0.6 * i.fy_gusset_ksi * aGvG) + uBs * i.fu_gusset_ksi * aNtG;
      gussetBlockShearPhiRnKip = 0.75 * gussetBlockShearRn;
    } else if (i.gusset_lv_in !== undefined) {
      const aGvG = lGvG * i.t_gusset_in;
      const aNvG = lNvG * i.t_gusset_in;
      const aNtG = (i.gusset_lv_in - 0.5 * dHoleEff) * i.t_gusset_in;
      gussetBlockShearRn = Math.min(0.6 * i.fu_gusset_ksi * aNvG, 0.6 * i.fy_gusset_ksi * aGvG) + uBs * i.fu_gusset_ksi * aNtG;
      gussetBlockShearPhiRnKip = 0.75 * gussetBlockShearRn;
    }
  } else {
    const l = req(i.weld_length_in, "weld_length_in");
    const w = req(i.weld_width_in, "weld_width_in");
    const aGvG = 2 * l * i.t_gusset_in;
    const aNvG = aGvG;
    const aNtG = w * i.t_gusset_in;
    gussetBlockShearRn = Math.min(0.6 * i.fu_gusset_ksi * aNvG, 0.6 * i.fy_gusset_ksi * aGvG) + uBs * i.fu_gusset_ksi * aNtG;
    gussetBlockShearPhiRnKip = 0.75 * gussetBlockShearRn;
  }

  if (gussetBlockShearRn !== null && gussetBlockShearPhiRnKip !== null) {
    checkFinite(gussetBlockShearRn, gussetBlockShearPhiRnKip);
    checks.push({
      id: "gusset_block_shear",
      label: "Gusset block shear rupture",
      clause: EQ.blockShear,
      phi: 0.75,
      rnKip: gussetBlockShearRn,
      phiRnKip: gussetBlockShearPhiRnKip,
      demandKip: tu,
      dcr: tu / gussetBlockShearPhiRnKip,
      status: "checked",
      passes: tu <= gussetBlockShearPhiRnKip + 1e-12,
    });
  } else {
    checks.push({
      id: "gusset_block_shear",
      label: "Gusset block shear rupture",
      clause: EQ.blockShear,
      phi: 0.75,
      rnKip: null,
      phiRnKip: null,
      demandKip: tu,
      dcr: null,
      status: "not_applicable",
      passes: null,
    });
  }

  // Limit State 6: Gusset Compression Buckling (Thornton Method / AISC §J4.4 & §E3, φ = 0.90)
  let thorntonLengthIn: number | null = null;
  let kGusset: number | null = null;
  let gussetRgIn: number | null = null;
  let gussetKlOverR: number | null = null;
  let gussetFeKsi: number | null = null;
  let gussetFcrKsi: number | null = null;
  let gussetBucklingRegime: GussetBucklingRegime = "not_checked";
  let gussetCompPn: number | null = null;
  let gussetCompPhiPnKip: number | null = null;

  if (puComp > 0) {
    const pn = req(i.brace_pn_kip, "brace_pn_kip").value;
    const strength = 0.9 * pn;
    checks.push({
      id: "brace_compression", label: "Brace compression", clause: "AISC 360-22 §E1",
      phi: 0.9, rnKip: pn, phiRnKip: strength, demandKip: puComp, dcr: puComp / strength,
      status: "checked", passes: puComp <= strength,
    });
    thorntonLengthIn =
      i.whitmore_buckling_length_in !== undefined
        ? i.whitmore_buckling_length_in
        : (req(i.thornton_l1_in, "thornton_l1_in") + req(i.thornton_l2_in, "thornton_l2_in") + req(i.thornton_l3_in, "thornton_l3_in")) / 3;
    kGusset = req(i.k_gusset, "k_gusset");
    gussetRgIn = i.t_gusset_in / Math.sqrt(12);
    gussetKlOverR = (kGusset * thorntonLengthIn) / gussetRgIn;

    if (gussetKlOverR <= 25 + 1e-12) {
      gussetBucklingRegime = "yielding_j4_4a";
      gussetFeKsi = null;
      gussetFcrKsi = i.fy_gusset_ksi;
    } else {
      gussetFeKsi = (Math.PI * Math.PI * STEEL_E_KSI) / (gussetKlOverR * gussetKlOverR);
      const fyOverFe = i.fy_gusset_ksi / gussetFeKsi;
      if (fyOverFe <= 2.25) {
        gussetBucklingRegime = "inelastic_buckling_e3_2";
        gussetFcrKsi = 0.658 ** fyOverFe * i.fy_gusset_ksi;
      } else {
        gussetBucklingRegime = "elastic_buckling_e3_3";
        gussetFcrKsi = 0.877 * gussetFeKsi;
      }
    }
    gussetCompPn = gussetFcrKsi * gussetAgwIn2;
    gussetCompPhiPnKip = 0.9 * gussetCompPn;
    checkFinite(thorntonLengthIn, gussetRgIn, gussetKlOverR, gussetFcrKsi, gussetCompPn, gussetCompPhiPnKip);

    checks.push({
      id: "gusset_compression_buckling",
      label:
        gussetBucklingRegime === "yielding_j4_4a"
          ? "Gusset compression yielding (Thornton)"
          : "Gusset compression buckling (Thornton)",
      clause: gussetBucklingRegime === "yielding_j4_4a" ? EQ.gussetCompYield : EQ.gussetCompBuckling,
      phi: 0.9,
      rnKip: gussetCompPn,
      phiRnKip: gussetCompPhiPnKip,
      demandKip: puComp,
      dcr: puComp / gussetCompPhiPnKip,
      status: "checked",
      passes: puComp <= gussetCompPhiPnKip + 1e-12,
    });
  } else {
    checks.push({
      id: "gusset_compression_buckling",
      label: "Gusset compression buckling (Thornton)",
      clause: EQ.gussetCompBuckling,
      phi: 0.9,
      rnKip: null,
      phiRnKip: null,
      demandKip: null,
      dcr: null,
      status: "not_checked",
      passes: null,
    });
  }

  // Governing limit state: highest DCR among all checked limit states
  const checkedRows = checks.filter((c): c is TensionGussetCheckRow & { dcr: number; phiRnKip: number } => c.status === "checked" && c.dcr !== null && c.phiRnKip !== null);
  let governing = req(checkedRows[0], "checkedRows[0]");
  for (const row of checkedRows) {
    if (row.dcr > governing.dcr) governing = row;
  }
  const passes = checkedRows.every((c) => c.passes === true);

  return {
    connectionType: i.connection_type,
    tuKip: tu,
    puCompKip: puComp,
    connectionLengthIn,
    slendernessRatio,
    slendernessOk,
    braceAgIn2: i.ag_in2,
    braceAnIn2,
    shearLagU,
    shearLagBasis,
    braceAeIn2,
    dHoleIn,
    dHoleEffIn,
    fnvKsi,
    totalBolts,
    totalWeldLengthIn,
    gussetWeldShearPlanes,
    whitmoreOuterWidthIn,
    whitmoreWidthRawIn,
    whitmoreWidthIn,
    whitmoreTruncated,
    gussetAgwIn2,
    gussetAnwIn2,
    thorntonLengthIn,
    kGusset,
    gussetRgIn,
    gussetKlOverR,
    gussetFeKsi,
    gussetFcrKsi,
    gussetBucklingRegime,
    braceYieldPhiPnKip,
    braceRupturePhiPnKip,
    braceBlockShearPhiRnKip,
    fastenerGoverningPhiRnKip,
    boltShearPhiRnKip,
    braceBearingPhiRnKip,
    gussetBearingPhiRnKip,
    boltGroupCombinedPhiRnKip,
    filletWeldPhiRnKip,
    braceBaseMetalPhiRnKip,
    gussetBaseMetalPhiRnKip,
    gussetWhitmoreYieldPhiRnKip,
    gussetWhitmoreRupturePhiRnKip,
    gussetBlockShearPhiRnKip,
    gussetCompPhiPnKip,
    governingCheckId: governing.id,
    governingCheckLabel: governing.label,
    governingPhiRnKip: governing.phiRnKip,
    governingDcr: governing.dcr,
    passes,
    checks,
  };
}

type Output = CalcOutput<SteelTensionGussetResult>;

export function runSteelTensionGusset(i: z.output<typeof steelTensionGussetInputSchema>): Output {
  const r = steelTensionGusset(i);
  const uCite: CalcCitation = i.u_override ? givenCite("U", i.u_override, "code") : CITE_SHEAR_LAG;

  const compressionCites = [aisc("§E1", "Brace compression strength = 0.90 Pn"),
    ...(i.brace_pn_kip ? [givenCite("Pn", i.brace_pn_kip, "design_criteria")] : [])];
  const values: CalcValueRow[] = [
    { key: "connection_length_in", label: "Connection length l", value: roundTo(r.connectionLengthIn, 4), unit: "in", cite: [CITE_SHEAR_LAG, CITE_WHITMORE_WIDTH] },
    { key: "brace_an_in2", label: "Brace net area An", value: roundTo(r.braceAnIn2, 4), unit: "in2", cite: [CITE_NET_AREA] },
    { key: "shear_lag_u", label: "Shear lag factor U", value: roundTo(r.shearLagU, 4), unit: "ratio", cite: [uCite] },
    { key: "brace_ae_in2", label: "Brace effective net area Ae", value: roundTo(r.braceAeIn2, 4), unit: "in2", cite: [CITE_BRACE_RUPTURE, uCite] },
    { key: "slenderness_ratio", label: "Brace slenderness ratio L/r", value: r.slendernessRatio !== null ? roundTo(r.slendernessRatio, 2) : null, unit: r.slendernessRatio !== null ? "ratio" : null, cite: [CITE_SLENDERNESS] },
    { key: "slenderness_ok", label: "Brace slenderness L/r <= 300", value: r.slendernessOk, unit: null, cite: [CITE_SLENDERNESS] },
    { key: "brace_compression_phi_pn_kip", label: "Brace compression phi*Pn",
      value: i.brace_pn_kip ? roundTo(i.brace_pn_kip.value * 0.9, 2) : null,
      unit: i.brace_pn_kip ? "kip" : null, cite: compressionCites },
    { key: "brace_yield_phi_pn_kip", label: "Brace tensile yielding phi*Pn", value: roundTo(r.braceYieldPhiPnKip, 2), unit: "kip", cite: [CITE_BRACE_YIELD] },
    { key: "brace_rupture_phi_pn_kip", label: "Brace tensile rupture phi*Pn", value: roundTo(r.braceRupturePhiPnKip, 2), unit: "kip", cite: [CITE_BRACE_RUPTURE, CITE_NET_AREA, uCite] },
    { key: "brace_block_shear_phi_rn_kip", label: "Brace block shear phi*Rn", value: roundTo(r.braceBlockShearPhiRnKip, 2), unit: "kip", cite: [CITE_BLOCK_SHEAR] },
    { key: "fastener_governing_phi_rn_kip", label: "Governing fastener strength phi*Rn", value: roundTo(r.fastenerGoverningPhiRnKip, 2), unit: "kip", cite: r.connectionType === "bolted" ? [CITE_BOLT_SHEAR, CITE_BOLT_BEARING] : [CITE_WELD_SHEAR, CITE_BASE_METAL_SHEAR] },
    { key: "bolt_shear_phi_rn_kip", label: "Bolt shear phi*Rn", value: r.boltShearPhiRnKip !== null ? roundTo(r.boltShearPhiRnKip, 2) : null, unit: r.boltShearPhiRnKip !== null ? "kip" : null, cite: [CITE_BOLT_SHEAR] },
    { key: "brace_bearing_phi_rn_kip", label: "Brace bolt bearing & tearout phi*Rn", value: r.braceBearingPhiRnKip !== null ? roundTo(r.braceBearingPhiRnKip, 2) : null, unit: r.braceBearingPhiRnKip !== null ? "kip" : null, cite: [CITE_BOLT_BEARING] },
    { key: "gusset_bearing_phi_rn_kip", label: "Gusset bolt bearing & tearout phi*Rn", value: r.gussetBearingPhiRnKip !== null ? roundTo(r.gussetBearingPhiRnKip, 2) : null, unit: r.gussetBearingPhiRnKip !== null ? "kip" : null, cite: [CITE_BOLT_BEARING] },
    { key: "bolt_group_combined_phi_rn_kip", label: "Bolt group combined phi*Rn", value: r.boltGroupCombinedPhiRnKip !== null ? roundTo(r.boltGroupCombinedPhiRnKip, 2) : null, unit: r.boltGroupCombinedPhiRnKip !== null ? "kip" : null, cite: [CITE_BOLT_SHEAR, CITE_BOLT_BEARING] },
    { key: "fillet_weld_phi_rn_kip", label: "Fillet weld shear phi*Rn", value: r.filletWeldPhiRnKip !== null ? roundTo(r.filletWeldPhiRnKip, 2) : null, unit: r.filletWeldPhiRnKip !== null ? "kip" : null, cite: [CITE_WELD_SHEAR] },
    { key: "brace_base_metal_phi_rn_kip", label: "Brace base metal shear phi*Rn", value: r.braceBaseMetalPhiRnKip !== null ? roundTo(r.braceBaseMetalPhiRnKip, 2) : null, unit: r.braceBaseMetalPhiRnKip !== null ? "kip" : null, cite: [CITE_BASE_METAL_SHEAR] },
    { key: "gusset_base_metal_phi_rn_kip", label: "Gusset base metal shear phi*Rn", value: r.gussetBaseMetalPhiRnKip !== null ? roundTo(r.gussetBaseMetalPhiRnKip, 2) : null, unit: r.gussetBaseMetalPhiRnKip !== null ? "kip" : null, cite: [CITE_BASE_METAL_SHEAR] },
    { key: "whitmore_width_in", label: "Whitmore effective width lw", value: roundTo(r.whitmoreWidthIn, 4), unit: "in", cite: [CITE_WHITMORE_WIDTH] },
    { key: "gusset_agw_in2", label: "Gusset gross Whitmore area Agw", value: roundTo(r.gussetAgwIn2, 4), unit: "in2", cite: [CITE_WHITMORE_WIDTH, CITE_WHITMORE_YIELD] },
    { key: "gusset_anw_in2", label: "Gusset net Whitmore area Anw", value: roundTo(r.gussetAnwIn2, 4), unit: "in2", cite: [CITE_WHITMORE_WIDTH, CITE_WHITMORE_RUPTURE] },
    { key: "gusset_whitmore_yield_phi_rn_kip", label: "Gusset Whitmore yielding phi*Rn", value: roundTo(r.gussetWhitmoreYieldPhiRnKip, 2), unit: "kip", cite: [CITE_WHITMORE_YIELD] },
    { key: "gusset_whitmore_rupture_phi_rn_kip", label: "Gusset Whitmore rupture phi*Rn", value: roundTo(r.gussetWhitmoreRupturePhiRnKip, 2), unit: "kip", cite: [CITE_WHITMORE_RUPTURE] },
    { key: "gusset_block_shear_phi_rn_kip", label: "Gusset block shear phi*Rn", value: r.gussetBlockShearPhiRnKip !== null ? roundTo(r.gussetBlockShearPhiRnKip, 2) : null, unit: r.gussetBlockShearPhiRnKip !== null ? "kip" : null, cite: [CITE_BLOCK_SHEAR] },
    { key: "gusset_kl_over_r", label: "Gusset compression slenderness KL/rg", value: r.gussetKlOverR !== null ? roundTo(r.gussetKlOverR, 2) : null, unit: r.gussetKlOverR !== null ? "ratio" : null, cite: [CITE_GUSSET_COMP_BUCKLING] },
    { key: "gusset_fcr_ksi", label: "Gusset critical buckling stress Fcr", value: r.gussetFcrKsi !== null ? roundTo(r.gussetFcrKsi, 2) : null, unit: r.gussetFcrKsi !== null ? "ksi" : null, cite: r.gussetBucklingRegime === "yielding_j4_4a" ? [CITE_GUSSET_COMP_YIELD] : [CITE_GUSSET_COMP_BUCKLING] },
    { key: "gusset_comp_phi_pn_kip", label: "Gusset compression buckling phi*Pn", value: r.gussetCompPhiPnKip !== null ? roundTo(r.gussetCompPhiPnKip, 2) : null, unit: r.gussetCompPhiPnKip !== null ? "kip" : null, cite: r.gussetBucklingRegime === "yielding_j4_4a" ? [CITE_GUSSET_COMP_YIELD] : [CITE_GUSSET_COMP_BUCKLING] },
    { key: "governing_limit_state", label: "Governing limit state", value: r.governingCheckId, unit: null, cite: [CITE_BRACE_YIELD, CITE_BRACE_RUPTURE, CITE_BLOCK_SHEAR, CITE_WHITMORE_YIELD] },
    { key: "governing_phi_rn_kip", label: "Governing available strength phi*Rn", value: roundTo(r.governingPhiRnKip, 2), unit: "kip", cite: [CITE_BRACE_YIELD, CITE_BRACE_RUPTURE, CITE_BLOCK_SHEAR, CITE_WHITMORE_YIELD] },
    { key: "governing_dcr", label: "Governing demand-to-capacity ratio", value: roundTo(r.governingDcr, 4), unit: "ratio", cite: [CITE_BRACE_YIELD, CITE_BRACE_RUPTURE, CITE_BLOCK_SHEAR, CITE_WHITMORE_YIELD] },
    { key: "passes", label: "All checked limit states pass", value: r.passes, unit: null, cite: [CITE_BRACE_YIELD, CITE_BRACE_RUPTURE, CITE_BLOCK_SHEAR, CITE_WHITMORE_YIELD] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Brace gross yielding & net rupture (AISC 360-22 §D2, §D3)",
      detail: `Ag = ${roundTo(r.braceAgIn2, 4)} in^2, An = ${roundTo(r.braceAnIn2, 4)} in^2, l = ${roundTo(r.connectionLengthIn, 3)} in, U = ${roundTo(r.shearLagU, 4)} (${r.shearLagBasis}), Ae = ${roundTo(r.braceAeIn2, 4)} in^2 => phi*Pn(yield) = ${roundTo(r.braceYieldPhiPnKip, 2)} kip, phi*Pn(rupture) = ${roundTo(r.braceRupturePhiPnKip, 2)} kip`,
      cite: [CITE_BRACE_YIELD, CITE_BRACE_RUPTURE, CITE_NET_AREA, uCite],
    },
    {
      label: "Brace block shear rupture (AISC 360-22 §J4.3, Eq. J4-5)",
      detail: `Ubs = ${i.u_bs ?? 1.0} => phi*Rn = ${roundTo(r.braceBlockShearPhiRnKip, 2)} kip vs Tu = ${roundTo(r.tuKip, 2)} kip (DCR = ${roundTo(r.tuKip / r.braceBlockShearPhiRnKip, 4)})`,
      cite: [CITE_BLOCK_SHEAR],
    },
    r.connectionType === "bolted"
      ? {
          label: "Bolted fastener strength (AISC 360-22 §J3.6 & §J3.10)",
          detail: `${r.totalBolts ?? 0} bolts (${i.n_rows ?? 0} rows x ${i.n_lines ?? 0} lines, ${i.n_shear_planes ?? 0} shear plane(s), Fnv = ${r.fnvKsi ?? 0} ksi, dh = ${roundTo(r.dHoleIn ?? 0, 4)} in): bolt shear = ${roundTo(r.boltShearPhiRnKip ?? 0, 2)} kip, brace bearing = ${roundTo(r.braceBearingPhiRnKip ?? 0, 2)} kip, gusset bearing = ${roundTo(r.gussetBearingPhiRnKip ?? 0, 2)} kip, combined bolt-by-bolt = ${roundTo(r.boltGroupCombinedPhiRnKip ?? 0, 2)} kip`,
          cite: [CITE_BOLT_SHEAR, CITE_BOLT_BEARING],
        }
      : {
          label: "Welded connection & base metal shear (AISC 360-22 §J2.4 & §J4.2)",
          detail: `${i.n_weld_lines ?? 0} welds x ${roundTo(i.weld_length_in ?? 0, 2)} in = ${roundTo(r.totalWeldLengthIn ?? 0, 2)} in total, w = ${roundTo(i.weld_size_in ?? 0, 4)} in, FEXX = ${i.fexx_ksi ?? 0} ksi (${r.gussetWeldShearPlanes ?? 0} gusset through-thickness shear planes): weld shear = ${roundTo(r.filletWeldPhiRnKip ?? 0, 2)} kip, brace base metal = ${roundTo(r.braceBaseMetalPhiRnKip ?? 0, 2)} kip, gusset base metal = ${roundTo(r.gussetBaseMetalPhiRnKip ?? 0, 2)} kip`,
          cite: [CITE_WELD_SHEAR, CITE_BASE_METAL_SHEAR],
        },
    {
      label: "Gusset Whitmore section & block shear (AISC Manual Part 9, §J4.1, §J4.3)",
      detail: `lw = ${roundTo(r.whitmoreOuterWidthIn, 3)} + 2*${roundTo(r.connectionLengthIn, 3)}*tan(30 deg) = ${roundTo(r.whitmoreWidthRawIn, 3)} in${r.whitmoreTruncated ? ` (truncated to ${roundTo(r.whitmoreWidthIn, 3)} in)` : ""}; Agw = ${roundTo(r.gussetAgwIn2, 3)} in^2, Anw = ${roundTo(r.gussetAnwIn2, 3)} in^2 => Whitmore yield = ${roundTo(r.gussetWhitmoreYieldPhiRnKip, 2)} kip, Whitmore rupture = ${roundTo(r.gussetWhitmoreRupturePhiRnKip, 2)} kip${r.gussetBlockShearPhiRnKip !== null ? `, gusset block shear = ${roundTo(r.gussetBlockShearPhiRnKip, 2)} kip` : ", gusset block shear N/A (single bolt line without gusset_lv_in)"}`,
      cite: [CITE_WHITMORE_WIDTH, CITE_WHITMORE_YIELD, CITE_WHITMORE_RUPTURE, CITE_BLOCK_SHEAR],
    },
  ];

  if (r.puCompKip > 0 && r.gussetCompPhiPnKip !== null && r.gussetKlOverR !== null && r.gussetFcrKsi !== null && r.thorntonLengthIn !== null && r.gussetRgIn !== null) {
    steps.push({
      label: "Gusset compression buckling — Thornton method (AISC 360-22 §J4.4 & §E3)",
      detail: `L_avg = ${roundTo(r.thorntonLengthIn, 3)} in, K = ${r.kGusset ?? 0}, rg = ${roundTo(r.gussetRgIn, 4)} in, KL/rg = ${roundTo(r.gussetKlOverR, 2)} (${r.gussetBucklingRegime}) => Fcr = ${roundTo(r.gussetFcrKsi, 2)} ksi, phi*Pn = ${roundTo(r.gussetCompPhiPnKip, 2)} kip vs Pu = ${roundTo(r.puCompKip, 2)} kip (DCR = ${roundTo(r.puCompKip / r.gussetCompPhiPnKip, 4)})`,
      cite: r.gussetBucklingRegime === "yielding_j4_4a" ? [CITE_GUSSET_COMP_YIELD] : [CITE_GUSSET_COMP_BUCKLING],
    });
  }

  const issues: CalcIssueRow[] = [];

  if (r.slendernessRatio !== null && r.slendernessOk === false) {
    issues.push({
      severity: "warning",
      message: `Brace slenderness ratio L/r = ${roundTo(r.slendernessRatio, 2)} exceeds the AISC 360-22 §D1 User Note recommended limit of 300.`,
      cite: [CITE_SLENDERNESS],
    });
  }

  if (r.connectionType === "bolted" && i.d_hole_in === undefined && i.d_bolt_in !== undefined && i.d_bolt_in >= 1.0 && r.dHoleIn !== null) {
    issues.push({
      severity: "info",
      message: `Standard hole diameter defaulted to d_bolt + 1/16 = ${roundTo(r.dHoleIn, 4)} in; AISC 360-22 Table J3.3 specifies d_bolt + 1/8 in for bolt diameters >= 1 in (pass d_hole_in explicitly if oversized/Table J3.3 1/8 in clearance applies).`,
      cite: [CITE_NET_AREA],
    });
  }

  for (const row of r.checks) {
    if (row.status === "checked" && row.passes === false && row.phiRnKip !== null && row.demandKip !== null && row.dcr !== null) {
      issues.push({
        severity: "error",
        message: `${row.label} (${row.clause}) FAILS: demand ${roundTo(row.demandKip, 2)} kip exceeds phi*Rn = ${roundTo(row.phiRnKip, 2)} kip (DCR = ${roundTo(row.dcr, 4)}).`,
        cite: row.id === "brace_compression" ? compressionCites : [CITE_BRACE_YIELD],
      });
    }
  }

  if (r.puCompKip === 0) {
    issues.push({
      severity: "info",
      message: "Gusset compression buckling (Thornton method, §J4.4 & §E3) not checked because pu_comp_kip was omitted or 0. Supply pu_comp_kip, k_gusset, and whitmore_buckling_length_in (or thornton_l1/l2/l3) for reversible braces.",
      cite: [],
    });
  }

  if (r.connectionType === "bolted" && i.n_lines === 1 && i.gusset_lv_in === undefined) {
    issues.push({
      severity: "info",
      message: "Single-line bolted gusset block shear marked N/A (governed by individual bolt tearout §J3.10 unless gusset_lv_in edge distance is supplied).",
      cite: [],
    });
  }

  issues.push({
    severity: "info",
    message:
      "Scope: AISC 360-22 Ch. D, E & J LRFD brace tension, fasteners/welds, Whitmore gusset tension/block shear, and optional Thornton gusset compression buckling. Gusset-to-beam/column interface welds/bolts (Uniform Force Method), seismic SCBF special ductility rules (AISC 341), coped beam web stability, and slip-critical serviceability are not checked here.",
    cite: [],
  });
  issues.push({ severity: "info", message: STEEL_TENSION_GUSSET_INPUTS_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const STEEL_TENSION_GUSSET_EXAMPLE: SteelTensionGussetInput = {
  connection_type: "bolted",
  tu_kip: 110,
  ag_in2: 5.72,
  t_brace_in: 0.375,
  x_bar_in: 1.13,
  fy_brace_ksi: 36,
  fu_brace_ksi: 58,
  length_ft: 16,
  r_min_in: 1.23,
  t_gusset_in: 0.5,
  fy_gusset_ksi: 50,
  fu_gusset_ksi: 65,
  d_bolt_in: 0.75,
  bolt_grade: "A325-N",
  n_shear_planes: 2,
  n_rows: 4,
  n_lines: 1,
  s_in: 3.0,
  le_in: 1.5,
  lv_in: 1.5,
};

export const STEEL_TENSION_GUSSET_CALC = defineCalc({
  id: STEEL_TENSION_GUSSET_CALC_ID,
  version: STEEL_TENSION_GUSSET_CALC_VERSION,
  domain: "struct",
  title: "Steel tension brace & gusset plate (AISC 360-22 Ch. D & J, LRFD)",
  summary:
    "AISC 360-22 Chapters D, E & J and AISC Manual Part 9 LRFD design check for bolted or welded steel tension braces and gusset plates: optional §D1 slenderness (L/r <= 300), brace tensile yielding (§D2(a)), brace tensile rupture with shear lag U and §B4.3b net area (§D2(b), Table D3.1), brace block shear (§J4.3), bolt shear & bearing/tearout (§J3.6, §J3.10) or fillet weld & base-metal shear (§J2.4, §J4.2), gusset Whitmore section yielding/rupture & block shear (§J4.1, §J4.3), and optional Thornton gusset compression buckling (§J4.4, §E3).",
  codeFamily: null,
  needsModel: false,
  input: steelTensionGussetInputSchema,
  example: STEEL_TENSION_GUSSET_EXAMPLE,
  references: STEEL_TENSION_GUSSET_REFERENCES,
  run: (input) => runSteelTensionGusset(input),
});
