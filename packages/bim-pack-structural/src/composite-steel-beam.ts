// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { to } from "@permitzip/bim-units";
import { z } from "zod";
import { CalcRangeError, givenCite, notChecked, roundTo, sourced, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { COMPOSITE_STEEL_BEAM_CALC_ID, COMPOSITE_STEEL_BEAM_CALC_VERSION } from "./composite-steel-beam-id";
import { COMPOSITE_STEEL_BEAM_REFERENCES } from "./composite-steel-beam-references";
import { WIDE_FLANGE_SECTIONS, sectionById } from "./sections";

/**
 * `struct.composite_steel_beam`: AISC 360-22 Chapter I composite steel beam
 * with steel headed stud anchors (LRFD).
 *
 * Covers simply supported rolled wide-flange (W-shape) beams acting compositely
 * with a solid concrete slab or concrete slab on formed steel deck (ribs
 * perpendicular or parallel to the steel beam):
 * - Effective slab width b_eff per AISC 360-22 §I3.1a (symmetric or asymmetric
 *   bay spacings and optional slab edge overhang distances).
 * - Concrete modulus E_c = w_c^1.5 * sqrt(f'_c) ksi per §I2.1a.
 * - Steel headed stud anchor nominal strength Q_n per §I8.2a Eq. I8-1 with
 *   explicit R_g and R_p determination (or sourced overrides).
 * - Exact plastic stress distribution (§I3.2a) solving all three PNA regimes
 *   (in concrete slab, in steel top flange, or in steel web) for full and
 *   partial composite action (phi_b = 0.90), plus bare-steel unshored
 *   construction flexural check (continuously braced top flange, §F2.1).
 * - Steel web shear strength per §I4 / §G2.1 (phi_v = 1.00 for rolled W-shapes
 *   with h/t_w <= 2.24*sqrt(E/F_y), else phi_v = 0.90 with C_v1 per §G2.1(b)).
 * - Serviceability & elastic deflections per Commentary §I3.2: transformed I_tr,
 *   effective I_eff, lower-bound I_LB (AISC Manual Table 3-20 / Eq. C-I3-1),
 *   construction wet-concrete deflection on bare I_x, live-load deflection vs
 *   L/360 (configurable), and post-composite deflection vs L/240 (configurable).
 */

export { COMPOSITE_STEEL_BEAM_CALC_ID, COMPOSITE_STEEL_BEAM_CALC_VERSION } from "./composite-steel-beam-id";

export const COMPOSITE_DECK_ORIENTATIONS = ["solid_slab", "perpendicular", "parallel"] as const;
export type CompositeDeckOrientation = (typeof COMPOSITE_DECK_ORIENTATIONS)[number];

export const DEFLECTION_INERTIA_BASES = ["lower_bound", "reduced_effective", "effective"] as const;
export type DeflectionInertiaBasis = (typeof DEFLECTION_INERTIA_BASES)[number];

export type PnaLocation = "concrete_slab" | "steel_top_flange" | "steel_web";

const aisc = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "ANSI/AISC 360",
  edition: "2022",
  clause,
  detail,
  text: `AISC 360-22 ${clause}: ${detail}`,
});

export const AISC_360_22_COMP = Object.freeze({
  effWidth: aisc("§I3.1a", "effective slab width b_eff = sum of min(L/8, s/2, edge) on each side"),
  ec: aisc("§I2.1a", "concrete modulus of elasticity E_c = w_c^1.5 * sqrt(f'_c) ksi"),
  studStrength: aisc("§I8.2a, Eq. I8-1", "steel headed stud anchor nominal strength Q_n = min(0.5*A_sa*sqrt(f'_c*E_c), R_g*R_p*A_sa*F_u)"),
  deckLimits: aisc("§I3.2c", "composite beam with formed steel deck dimensional limits"),
  plasticFlexure: aisc("§I3.2a", "positive flexural strength by plastic stress distribution (phi_b = 0.90) for compact webs h/t_w <= 3.76*sqrt(E/F_y)"),
  bareFlexure: aisc("§F2.1", "bare steel plastic yielding flexural strength phi_b*M_p (continuously braced top flange during construction)"),
  shearG21a: aisc("§I4, §G2.1(a)", "rolled I-shape web shear strength with h/t_w <= 2.24*sqrt(E/F_y) (phi_v = 1.00, C_v1 = 1.0)"),
  shearG21b: aisc("§I4, §G2.1(b)", "web shear strength of unstiffened I-shape (phi_v = 0.90, k_v = 5.34)"),
  deflection: aisc("Commentary §I3.2", "composite serviceability deflection using transformed I_tr, effective I_eff, and lower-bound I_LB (AISC Manual Table 3-20)"),
  minComposite: aisc("Commentary §I3.2d", "minimum degree of composite action (25% recommended; 50% for spans over 30 ft)"),
  lrfdCombos: {
    source: "code",
    code: "ASCE/SEI 7",
    edition: "7-22",
    clause: "§2.3.1",
    detail: "basic gravity LRFD load combinations max(1.4D, 1.2D + 1.6L)",
    text: "ASCE 7-22 §2.3.1: basic gravity LRFD load combinations max(1.4D, 1.2D + 1.6L)",
  } satisfies CalcCitation,
});

export const COMPOSITE_STEEL_BEAM_SCOPE_NOTE =
  "Positive flexure of a simply supported composite W-shape beam (LRFD). Not checked: negative bending, continuous spans, lateral-torsional buckling of an unbraced bare steel beam during construction (§F2.2), concrete slab transverse reinforcement / longitudinal shear splitting, web openings, stud spacing minimums/maximums (§I8.2d), long-term concrete creep magnification, and floor vibration.";

const AVAILABLE_W_SHAPES = WIDE_FLANGE_SECTIONS.map((s) => s.id).join(", ");

/** Explicit W-shape properties when supplying a section not in the built-in catalogue. */
export const customWideFlangePropsSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    d_in: z.number().finite().positive().max(100),
    bf_in: z.number().finite().positive().max(60),
    tf_in: z.number().finite().positive().max(10),
    tw_in: z.number().finite().positive().max(10),
    area_in2: z.number().finite().positive().max(500),
    ix_in4: z.number().finite().positive().max(500_000),
    zx_in3: z.number().finite().positive().max(50_000).optional(),
    h_tw: z.number().finite().positive().max(300).optional(),
    weight_plf: z.number().finite().positive().max(2000).optional(),
    source: z.string().trim().min(3, "Say where these section properties came from").max(200),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.d_in <= 2 * s.tf_in) {
      ctx.addIssue({ code: "custom", path: ["d_in"], message: "Section depth d_in must exceed 2 * tf_in" });
    }
    const twoFlanges = 2 * s.bf_in * s.tf_in;
    if (s.area_in2 <= twoFlanges) {
      ctx.addIssue({ code: "custom", path: ["area_in2"], message: `Section area_in2 (${s.area_in2}) must exceed 2 * bf_in * tf_in (${roundTo(twoFlanges, 3)}) so web area is positive` });
    }
    if (s.tw_in > s.bf_in) {
      ctx.addIssue({ code: "custom", path: ["tw_in"], message: "Web thickness tw_in cannot exceed flange width bf_in" });
    }
  });
export type CustomWideFlangeProps = z.output<typeof customWideFlangePropsSchema>;

export const compositeSteelBeamInputSchema = z
  .object({
    mark: z.string().trim().min(1).max(80).optional(),
    /** Rolled W-shape designation from the Structural catalogue (e.g. "W16X26"). Mutually exclusive with section_props. */
    section: z.string().trim().min(1).max(40).optional(),
    /** Explicit W-shape properties with source. Mutually exclusive with section. */
    section_props: customWideFlangePropsSchema.optional(),
    /** Simply supported beam span L, ft. */
    span_ft: z.number().finite().positive().max(200),
    /** Symmetric center-to-center spacing to adjacent beams on both sides, ft. */
    beam_spacing_ft: z.number().finite().positive().max(100).optional(),
    /** Center-to-center beam spacing on the left side, ft (overrides beam_spacing_ft on left). */
    beam_spacing_left_ft: z.number().finite().positive().max(100).optional(),
    /** Center-to-center beam spacing on the right side, ft (overrides beam_spacing_ft on right). */
    beam_spacing_right_ft: z.number().finite().positive().max(100).optional(),
    /** Distance from beam centerline to slab edge on the left side, ft (for edge/spandrel beams). */
    edge_distance_left_ft: z.number().finite().min(0).max(50).optional(),
    /** Distance from beam centerline to slab edge on the right side, ft (for edge/spandrel beams). */
    edge_distance_right_ft: z.number().finite().min(0).max(50).optional(),
    /** Steel specified minimum yield stress F_y, ksi (default 50 ksi for ASTM A992). */
    fy_ksi: z.number().finite().positive().max(100).default(50),
    /** Steel modulus of elasticity E_s, ksi (default 29,000 ksi). */
    es_ksi: z.number().finite().positive().max(50_000).default(29_000),
    /** Specified concrete compressive strength f'_c, ksi (e.g. 4.0 ksi). */
    fc_ksi: z.number().finite().positive().max(15),
    /** Concrete unit weight w_c, pcf (default 145 pcf normalweight; 90–160 pcf). */
    wc_pcf: z.number().finite().min(90).max(160).default(145),
    /** Total slab depth t_slab from bottom of deck/slab to top of concrete, in. */
    slab_depth_in: z.number().finite().positive().max(36),
    /** Formed steel deck orientation relative to the steel beam. */
    deck_orientation: z.enum(COMPOSITE_DECK_ORIENTATIONS).default("solid_slab"),
    /** Nominal metal deck rib depth h_r, in (0 for solid_slab; required > 0 for decked slabs). */
    deck_depth_in: z.number().finite().min(0).max(12).default(0),
    /** Average metal deck concrete rib width w_r, in (required > 0 for decked slabs). */
    deck_rib_width_in: z.number().finite().positive().max(24).optional(),
    /** Confirm the stud welds lie directly over the web (I8.1 diameter exception). */
    studs_over_web: z.boolean().default(false),
    /** Confirm separate top-flange bracing for parallel deck during construction. */
    construction_bracing_confirmed: z.boolean().default(false),
    /** Usable transverse deck ribs between the support and point of maximum moment. */
    ribs_per_half_span: z.number().int().positive().max(1000).optional(),
    /** Headed stud shank diameter d_sa, in (default 0.75 in). */
    stud_diameter_in: z.number().finite().positive().max(2).default(0.75),
    /** Headed stud tensile strength F_u, ksi (default 65 ksi for AWS D1.1 Type B). */
    stud_fu_ksi: z.number().finite().positive().max(120).default(65),
    /** Total number of headed studs per half-span (between max moment and zero moment). Mutually exclusive with stud_spacing_in. */
    studs_per_half_span: z.number().int().positive().max(500).optional(),
    /** Uniform longitudinal stud/rib spacing along beam, in. Used with studs_per_rib to compute studs per half-span. */
    stud_spacing_in: z.number().finite().positive().max(120).optional(),
    /** Number of headed studs placed in a single deck rib N_r (default 1). */
    studs_per_rib: z.number().int().min(1).max(4).default(1),
    /** Distance from stud shank edge to deck web at mid-height of rib, in (for perpendicular deck R_p: >= 2.0 in gives 0.75, < 2.0 in gives 0.60). */
    e_mid_ht_in: z.number().finite().min(0).max(24).optional(),
    /** Optional explicit R_g override with its source. */
    rg_override: sourced(z.number().finite().positive().max(1)).optional(),
    /** Optional explicit R_p override with its source. */
    rp_override: sourced(z.number().finite().positive().max(1)).optional(),
    /** Service unshored construction dead load (wet concrete + deck + steel beam), plf. */
    dead_construction_plf: z.number().finite().min(0).max(50_000).optional(),
    /** Service construction live load during wet concrete placement, plf (default 0). */
    construction_live_plf: z.number().finite().min(0).max(50_000).default(0),
    /** Service post-composite superimposed dead load, plf (default 0). */
    superimposed_dead_plf: z.number().finite().min(0).max(50_000).default(0),
    /** Service post-composite live load, plf. */
    live_plf: z.number().finite().min(0).max(50_000).optional(),
    /** Factored positive composite bending moment demand M_u, kip·ft (optional if service loads given). */
    mu_kip_ft: z.number().finite().min(0).max(100_000).optional(),
    /** Factored vertical shear demand V_u, kip (optional if service loads given). */
    vu_kip: z.number().finite().min(0).max(10_000).optional(),
    /** Factored construction-stage moment demand on bare steel M_u,const, kip·ft (optional). */
    mu_const_kip_ft: z.number().finite().min(0).max(100_000).optional(),
    /** Project limit L/N on net construction dead-load deflection. No code limit is assumed. */
    construction_deflection_limit: z.number().finite().positive().max(2000).optional(),
    /** Specified upward camber, in. No camber credit unless provided. */
    camber_in: z.number().finite().nonnegative().max(48).default(0),
    /** Live-load deflection limit denominator L/N (default 360 for L/360). */
    live_deflection_limit: z.number().finite().positive().max(2000).default(360),
    /** Post-composite total deflection limit denominator L/N (default 240 for L/240). */
    total_deflection_limit: z.number().finite().positive().max(2000).default(240),
    /** Composite moment of inertia used for serviceability deflection checks (default lower_bound per AISC Manual Table 3-20). */
    deflection_inertia_basis: z.enum(DEFLECTION_INERTIA_BASES).default("lower_bound"),
  })
  .strict()
  .superRefine((i, ctx) => {
    if ((i.section === undefined) === (i.section_props === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["section"],
        message: `Give either a catalogue section (${AVAILABLE_W_SHAPES}) or explicit section_props, not both or neither.`,
      });
    } else if (i.section !== undefined && !sectionById(i.section)) {
      ctx.addIssue({
        code: "custom",
        path: ["section"],
        message: `"${i.section}" is not in the Structural W-shape catalogue (${AVAILABLE_W_SHAPES}). Choose a listed W-shape or supply explicit section_props with source.`,
      });
    }

    const hasLeft = i.beam_spacing_left_ft !== undefined || i.edge_distance_left_ft !== undefined || i.beam_spacing_ft !== undefined;
    const hasRight = i.beam_spacing_right_ft !== undefined || i.edge_distance_right_ft !== undefined || i.beam_spacing_ft !== undefined;
    if (!hasLeft || !hasRight) {
      ctx.addIssue({
        code: "custom",
        path: ["beam_spacing_ft"],
        message: "Define slab tributary width on both sides via beam_spacing_ft, or per-side beam_spacing_left_ft / beam_spacing_right_ft and/or edge_distance_left_ft / edge_distance_right_ft.",
      });
    }

    if (i.deck_orientation === "solid_slab") {
      if (i.deck_depth_in > 0) {
        ctx.addIssue({ code: "custom", path: ["deck_depth_in"], message: "deck_depth_in must be 0 when deck_orientation is solid_slab." });
      }
    } else {
      if (i.deck_depth_in <= 0) {
        ctx.addIssue({ code: "custom", path: ["deck_depth_in"], message: `deck_depth_in must be greater than 0 when deck_orientation is "${i.deck_orientation}".` });
      }
      if (i.deck_rib_width_in === undefined) {
        ctx.addIssue({ code: "custom", path: ["deck_rib_width_in"], message: `deck_rib_width_in is required when deck_orientation is "${i.deck_orientation}".` });
      }
    }

    if (i.slab_depth_in <= i.deck_depth_in) {
      ctx.addIssue({
        code: "custom",
        path: ["slab_depth_in"],
        message: `Total slab_depth_in (${i.slab_depth_in} in) must be greater than deck_depth_in (${i.deck_depth_in} in) so concrete thickness above deck t_c > 0.`,
      });
    }

    if ((i.studs_per_half_span === undefined) === (i.stud_spacing_in === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["studs_per_half_span"],
        message: "Give either studs_per_half_span or stud_spacing_in (with studs_per_rib), not both or neither.",
      });
    }

    if (i.stud_spacing_in !== undefined) {
      const halfSpanIn = i.span_ft * 6;
      const ribs = Math.floor(halfSpanIn / i.stud_spacing_in);
      if (ribs < 1) {
        ctx.addIssue({
          code: "custom",
          path: ["stud_spacing_in"],
          message: `stud_spacing_in (${i.stud_spacing_in} in) exceeds half-span (${roundTo(halfSpanIn, 2)} in), giving 0 studs per half-span.`,
        });
      }
    }

    const hasServiceLoad = i.dead_construction_plf !== undefined || i.live_plf !== undefined || i.superimposed_dead_plf > 0;
    if (i.mu_kip_ft === undefined && !hasServiceLoad) {
      ctx.addIssue({
        code: "custom",
        path: ["mu_kip_ft"],
        message: "Give either factored moment mu_kip_ft or service loads (dead_construction_plf and/or live_plf).",
      });
    }
  });

export type CompositeSteelBeamInput = z.input<typeof compositeSteelBeamInputSchema>;
export type CompositeSteelBeamParsed = z.output<typeof compositeSteelBeamInputSchema>;

export interface ResolvedSteelSection {
  readonly name: string;
  readonly dIn: number;
  readonly bfIn: number;
  readonly tfIn: number;
  readonly twIn: number;
  readonly areaIn2: number;
  readonly ixIn4: number;
  readonly zxIn3: number;
  readonly zxBasis: "stated" | "geometric";
  readonly hTw: number;
  readonly hTwBasis: "stated" | "conservative_d_minus_2tf";
  readonly weightPlf: number | null;
  readonly source: string;
}

export interface CompositeSteelBeamResult {
  readonly section: ResolvedSteelSection;
  readonly spanFt: number;
  readonly bEffLeftIn: number;
  readonly bEffRightIn: number;
  readonly bEffIn: number;
  readonly tcIn: number;
  readonly hrIn: number;
  readonly ecKsi: number;
  readonly modularRatio: number;
  readonly asaIn2: number;
  readonly rg: number;
  readonly rgBasis: string;
  readonly rp: number;
  readonly rpBasis: string;
  readonly qnConcreteKip: number;
  readonly qnSteelKip: number;
  readonly qnKip: number;
  readonly studsPerHalfSpan: number;
  readonly sumQnKip: number;
  readonly vcPrimeKip: number;
  readonly vsPrimeKip: number;
  readonly fullCompositeShearKip: number;
  readonly governingCKip: number;
  readonly compositeActionPct: number;
  readonly isFullComposite: boolean;
  readonly aIn: number;
  readonly y2In: number;
  readonly pnaLocation: PnaLocation;
  /** Depth of PNA from top of concrete slab, in. */
  readonly yPnaFromTopSlabIn: number;
  /** Depth of PNA from top of steel beam, in (0 when PNA is in concrete slab). */
  readonly yPnaFromTopSteelIn: number;
  readonly cSteelKip: number;
  readonly mnKipFt: number;
  readonly phiB: number;
  readonly phiMnKipFt: number;
  readonly mpBareKipFt: number;
  readonly phiMpBareKipFt: number;
  readonly phiV: number;
  readonly cv1: number;
  readonly shearClause: "G2.1(a)" | "G2.1(b)";
  readonly vnKip: number;
  readonly phiVnKip: number;
  readonly muKipFt: number;
  readonly muBasis: "given" | "asce7_lrfd";
  readonly vuKip: number | null;
  readonly vuBasis: "given" | "asce7_lrfd" | "not_given";
  readonly muConstKipFt: number | null;
  readonly muConstBasis: "given" | "asce7_lrfd" | "not_given";
  readonly flexureUtil: number;
  readonly shearUtil: number | null;
  readonly constructionFlexureUtil: number | null;
  readonly iTrIn4: number;
  readonly iEffIn4: number;
  readonly iLbIn4: number;
  readonly iDeflectionIn4: number;
  readonly deflectionInertiaBasis: DeflectionInertiaBasis;
  readonly deltaConstNetIn: number | null;
  readonly deltaConstLimitIn: number | null;
  readonly constructionDeflectionUtil: number | null;
  readonly status: "PASS" | "FAIL" | "INCOMPLETE";
  readonly violations: readonly string[];
  readonly deltaConstIn: number | null;
  readonly deltaLiveIn: number | null;
  readonly deltaLiveLimitIn: number;
  readonly liveDeflectionUtil: number | null;
  readonly deltaPostTotalIn: number | null;
  readonly deltaPostTotalLimitIn: number;
  readonly totalDeflectionUtil: number | null;
  readonly passes: boolean;
  readonly governingCheck: string;
  readonly maxUtil: number;
  readonly webCompactForPlastic: boolean;
  readonly hTwPlasticLimit: number;
  readonly warnings: readonly string[];
}

function resolveSection(i: CompositeSteelBeamParsed): ResolvedSteelSection {
  if (i.section !== undefined) {
    const row = sectionById(i.section);
    if (!row) throw new Error(`Unknown W-shape section "${i.section}".`);
    const dIn = to(row.depth, "in");
    const bfIn = to(row.flangeWidth, "in");
    const tfIn = to(row.flangeThickness, "in");
    const twIn = to(row.webThickness, "in");
    const areaIn2 = to(row.area, "in2");
    const ixIn4 = to(row.ix, "in4");
    const weightPlf = to(row.weight, "plf");
    const hw = dIn - 2 * tfIn;
    const awNet = areaIn2 - 2 * bfIn * tfIn;
    const zxIn3 = bfIn * tfIn * (dIn - tfIn) + (awNet * hw) / 4;
    return {
      name: row.id,
      dIn,
      bfIn,
      tfIn,
      twIn,
      areaIn2,
      ixIn4,
      zxIn3,
      zxBasis: "geometric",
      hTw: hw / twIn,
      hTwBasis: "conservative_d_minus_2tf",
      weightPlf,
      source: `${row.source} (${row.id})`,
    };
  }
  const s = i.section_props;
  if (!s) throw new Error("Either section or section_props is required.");
  const hw = s.d_in - 2 * s.tf_in;
  const awNet = s.area_in2 - 2 * s.bf_in * s.tf_in;
  const zxGeom = s.bf_in * s.tf_in * (s.d_in - s.tf_in) + (awNet * hw) / 4;
  return {
    name: s.name,
    dIn: s.d_in,
    bfIn: s.bf_in,
    tfIn: s.tf_in,
    twIn: s.tw_in,
    areaIn2: s.area_in2,
    ixIn4: s.ix_in4,
    zxIn3: s.zx_in3 ?? zxGeom,
    zxBasis: s.zx_in3 !== undefined ? "stated" : "geometric",
    hTw: s.h_tw ?? hw / s.tw_in,
    hTwBasis: s.h_tw !== undefined ? "stated" : "conservative_d_minus_2tf",
    weightPlf: s.weight_plf ?? null,
    source: s.source,
  };
}

/** Pure deterministic AISC 360-22 Chapter I composite beam solver. */
export function compositeSteelBeam(i: CompositeSteelBeamParsed): CompositeSteelBeamResult {
  const sec = resolveSection(i);
  const warnings: string[] = [];
  const violations: string[] = [];

  // 1. Effective slab width per side (AISC 360-22 §I3.1a)
  const eighthSpanFt = i.span_ft / 8;
  const leftCandidates: number[] = [eighthSpanFt];
  const leftSpacing = i.beam_spacing_left_ft ?? i.beam_spacing_ft;
  if (leftSpacing !== undefined) leftCandidates.push(leftSpacing / 2);
  if (i.edge_distance_left_ft !== undefined) leftCandidates.push(i.edge_distance_left_ft);
  const bEffLeftIn = Math.min(...leftCandidates) * 12;

  const rightCandidates: number[] = [eighthSpanFt];
  const rightSpacing = i.beam_spacing_right_ft ?? i.beam_spacing_ft;
  if (rightSpacing !== undefined) rightCandidates.push(rightSpacing / 2);
  if (i.edge_distance_right_ft !== undefined) rightCandidates.push(i.edge_distance_right_ft);
  const bEffRightIn = Math.min(...rightCandidates) * 12;

  const bEffIn = bEffLeftIn + bEffRightIn;
  if (!Number.isFinite(bEffIn) || bEffIn <= 0) {
    throw new CalcRangeError();
  }

  // 2. Concrete & metal deck geometry (AISC §I2.1a, §I3.2c)
  const hrIn = i.deck_orientation === "solid_slab" ? 0 : i.deck_depth_in;
  const tcIn = i.slab_depth_in - hrIn;
  const ecKsi = i.wc_pcf ** 1.5 * Math.sqrt(i.fc_ksi);
  const modularRatio = i.es_ksi / ecKsi;

  if (i.fc_ksi < 3.0) violations.push(`Concrete f'_c = ${i.fc_ksi} ksi is below the AISC 360-22 §I1.3 minimum of 3.0 ksi.`);
  if (i.wc_pcf >= 135 && i.fc_ksi > 10.0) violations.push(`Normalweight concrete f'_c = ${i.fc_ksi} ksi exceeds the AISC 360-22 §I1.3 upper limit of 10.0 ksi.`);
  if (i.wc_pcf < 135 && i.fc_ksi > 6.0) violations.push(`Lightweight concrete f'_c = ${i.fc_ksi} ksi exceeds the AISC 360-22 §I1.3 upper limit of 6.0 ksi.`);

  if (i.deck_orientation !== "solid_slab") {
    if (hrIn > 3.0) violations.push(`Deck rib depth h_r = ${hrIn} in exceeds the AISC 360-22 §I3.2c(1) limit of 3.0 in.`);
    if ((i.deck_rib_width_in ?? 0) < 2.0) violations.push(`Deck average rib width w_r = ${i.deck_rib_width_in} in is below the AISC 360-22 §I3.2c(1) minimum of 2.0 in.`);
    if (tcIn < 2.0) violations.push(`Concrete thickness above deck t_c = ${roundTo(tcIn, 2)} in is below the AISC 360-22 §I3.2c(1) minimum of 2.0 in.`);
    if (i.stud_diameter_in > 0.75) violations.push(`Headed stud diameter d_sa = ${i.stud_diameter_in} in exceeds the AISC 360-22 §I3.2c(2) limit of 0.75 in for formed steel deck.`);
  }
  if (i.stud_diameter_in > 2.5 * sec.tfIn && !i.studs_over_web) {
    violations.push(`Stud diameter d_sa = ${i.stud_diameter_in} in exceeds 2.5 * t_f (${roundTo(2.5 * sec.tfIn, 3)} in); AISC 360-22 §I8.1 requires studs to be welded directly over the web.`);
  }

  // 3. Headed stud anchor strength Q_n (AISC 360-22 §I8.2a Eq. I8-1)
  const asaIn2 = (Math.PI / 4) * i.stud_diameter_in * i.stud_diameter_in;
  let rg: number;
  let rgBasis: string;
  if (i.rg_override !== undefined) {
    rg = i.rg_override.value;
    rgBasis = `Explicit override (${i.rg_override.source})`;
  } else if (i.deck_orientation === "solid_slab") {
    rg = 1.0;
    rgBasis = "AISC §I8.2a: solid slab (no deck), R_g = 1.0";
  } else if (i.deck_orientation === "perpendicular") {
    if (i.studs_per_rib === 1) {
      rg = 1.0;
      rgBasis = "AISC §I8.2a: perpendicular deck, 1 stud per rib";
    } else if (i.studs_per_rib === 2) {
      rg = 0.85;
      rgBasis = "AISC §I8.2a: perpendicular deck, 2 studs per rib";
    } else {
      rg = 0.7;
      rgBasis = `AISC §I8.2a: perpendicular deck, ${i.studs_per_rib} studs per rib (>= 3)`;
    }
  } else {
    const ratio = (i.deck_rib_width_in ?? 0) / hrIn;
    if (ratio >= 1.5) {
      rg = 1.0;
      rgBasis = `AISC §I8.2a: parallel deck, w_r/h_r = ${roundTo(ratio, 2)} >= 1.5`;
    } else {
      rg = 0.85;
      rgBasis = `AISC §I8.2a: parallel deck, w_r/h_r = ${roundTo(ratio, 2)} < 1.5`;
    }
  }

  let rp: number;
  let rpBasis: string;
  if (i.rp_override !== undefined) {
    rp = i.rp_override.value;
    rpBasis = `Explicit override (${i.rp_override.source})`;
  } else if (i.deck_orientation === "solid_slab") {
    rp = 0.75;
    rpBasis = "AISC §I8.2a: solid slab (welded directly to steel), R_p = 0.75";
  } else if (i.deck_orientation === "parallel") {
    rp = 0.75;
    rpBasis = "AISC §I8.2a: parallel deck ribs, R_p = 0.75";
  } else if (i.e_mid_ht_in !== undefined) {
    if (i.e_mid_ht_in >= 2.0) {
      rp = 0.75;
      rpBasis = `AISC §I8.2a: perpendicular deck, strong position e_mid-ht = ${i.e_mid_ht_in} in >= 2.0 in`;
    } else {
      rp = 0.6;
      rpBasis = `AISC §I8.2a: perpendicular deck, weak position e_mid-ht = ${i.e_mid_ht_in} in < 2.0 in`;
    }
  } else {
    rp = 0.6;
    rpBasis = "AISC §I8.2a: perpendicular deck, conservative weak position (e_mid_ht_in not given)";
    warnings.push("e_mid_ht_in was not given for perpendicular metal deck; conservative weak-position R_p = 0.60 was used.");
  }

  const qnConcreteKip = 0.5 * asaIn2 * Math.sqrt(i.fc_ksi * ecKsi);
  const qnSteelKip = rg * rp * asaIn2 * i.stud_fu_ksi;
  const qnKip = Math.min(qnConcreteKip, qnSteelKip);

  const studsPerHalfSpan = i.studs_per_half_span ?? i.studs_per_rib * Math.floor((i.span_ft * 6) / (i.stud_spacing_in ?? 1));
  const missingRibCount = i.deck_orientation === "perpendicular" && i.studs_per_half_span !== undefined && i.ribs_per_half_span === undefined;
  if (missingRibCount) warnings.push("Give ribs_per_half_span to verify that the specified studs fit the transverse deck.");
  if (i.deck_orientation === "perpendicular" && i.ribs_per_half_span !== undefined && studsPerHalfSpan > i.ribs_per_half_span * i.studs_per_rib) {
    violations.push("Stud count exceeds the available deck ribs at the specified studs_per_rib. Revise the layout and recalculate the group reduction.");
  }
  if (i.deck_orientation === "parallel" && !i.construction_bracing_confirmed) warnings.push("Verify continuous construction bracing independently. Parallel deck alone does not establish top-flange restraint.");
  const sumQnKip = studsPerHalfSpan * qnKip;

  // 4. Web compactness check for plastic stress distribution (AISC §I3.2a)
  const hTwPlasticLimit = 3.76 * Math.sqrt(i.es_ksi / i.fy_ksi);
  const webCompactForPlastic = sec.hTw <= hTwPlasticLimit;

  // 5. Horizontal shear forces & exact 3-regime PNA solver (AISC §I3.2a)
  const vcPrimeKip = 0.85 * i.fc_ksi * bEffIn * tcIn;
  const vsPrimeKip = sec.areaIn2 * i.fy_ksi;
  const fullCompositeShearKip = Math.min(vcPrimeKip, vsPrimeKip);
  const governingCKip = Math.min(vcPrimeKip, vsPrimeKip, sumQnKip);
  const compositeActionPct = Math.min(100, (sumQnKip / fullCompositeShearKip) * 100);
  const isFullComposite = sumQnKip >= fullCompositeShearKip - 1e-9;

  if (compositeActionPct < 25) {
    warnings.push(`Partial composite action is ${roundTo(compositeActionPct, 1)}% (< 25% minimum recommended by AISC 360-22 Commentary §I3.2d).`);
  } else if (i.span_ft > 30 && compositeActionPct < 50) {
    warnings.push(`Partial composite action is ${roundTo(compositeActionPct, 1)}% on a ${i.span_ft} ft span (> 30 ft); AISC Commentary §I3.2d recommends at least 50% composite action.`);
  }

  const aIn = governingCKip / (0.85 * i.fc_ksi * bEffIn);
  const y2In = i.slab_depth_in - aIn / 2;

  const cSteelKip = Math.max(0, (vsPrimeKip - governingCKip) / 2);
  const pfKip = sec.bfIn * sec.tfIn * i.fy_ksi;

  let pnaLocation: PnaLocation;
  let yPnaFromTopSteelIn: number;
  let yPnaFromTopSlabIn: number;
  let mnKipIn: number;

  if (cSteelKip <= 1e-9) {
    // Regime 1: PNA in concrete slab (entire steel section in tension)
    pnaLocation = "concrete_slab";
    yPnaFromTopSteelIn = 0;
    yPnaFromTopSlabIn = aIn;
    mnKipIn = governingCKip * (y2In + sec.dIn / 2);
  } else if (cSteelKip <= pfKip + 1e-9) {
    // Regime 2: PNA in steel top flange
    pnaLocation = "steel_top_flange";
    yPnaFromTopSteelIn = Math.min(sec.tfIn, cSteelKip / (sec.bfIn * i.fy_ksi));
    yPnaFromTopSlabIn = i.slab_depth_in + yPnaFromTopSteelIn;
    mnKipIn = governingCKip * y2In + vsPrimeKip * (sec.dIn / 2) - cSteelKip * yPnaFromTopSteelIn;
  } else {
    // Regime 3: PNA in steel web
    pnaLocation = "steel_web";
    const pwcKip = cSteelKip - pfKip;
    const hwIn = sec.dIn - 2 * sec.tfIn;
    const awNetIn2 = sec.areaIn2 - 2 * sec.bfIn * sec.tfIn;
    const twEffIn = awNetIn2 / hwIn;
    const ywIn = Math.min(hwIn / 2, pwcKip / (twEffIn * i.fy_ksi));
    yPnaFromTopSteelIn = sec.tfIn + ywIn;
    yPnaFromTopSlabIn = i.slab_depth_in + yPnaFromTopSteelIn;
    // Exact moment about top of steel beam: C*Y2 + Py*(d/2) - 2*(Pf*(tf/2) + Pwc*(tf + yw/2))
    const steelCompMomentKipIn = 2 * (pfKip * (sec.tfIn / 2) + pwcKip * (sec.tfIn + ywIn / 2));
    mnKipIn = governingCKip * y2In + vsPrimeKip * (sec.dIn / 2) - steelCompMomentKipIn;
  }

  const mnKipFt = mnKipIn / 12;
  const phiB = 0.9;
  const phiMnKipFt = phiB * mnKipFt;

  // Bare steel plastic moment (unshored construction, continuously braced top flange, AISC §F2.1)
  const mpBareKipFt = (i.fy_ksi * sec.zxIn3) / 12;
  const phiMpBareKipFt = phiB * mpBareKipFt;

  // 6. Web shear strength (AISC 360-22 §I4 / §G2.1)
  const awShearIn2 = sec.dIn * sec.twIn;
  const g21aLimit = 2.24 * Math.sqrt(i.es_ksi / i.fy_ksi);
  const kv = 5.34;
  const g21bLimit = 1.1 * Math.sqrt((kv * i.es_ksi) / i.fy_ksi);
  let phiV: number;
  let cv1: number;
  let shearClause: "G2.1(a)" | "G2.1(b)";
  if (sec.hTw <= g21aLimit) {
    phiV = 1.0;
    cv1 = 1.0;
    shearClause = "G2.1(a)";
  } else {
    phiV = 0.9;
    shearClause = "G2.1(b)";
    cv1 = sec.hTw <= g21bLimit ? 1.0 : g21bLimit / sec.hTw;
  }
  const vnKip = 0.6 * i.fy_ksi * awShearIn2 * cv1;
  const phiVnKip = phiV * vnKip;

  // 7. Demands (factored composite, construction stage, and serviceability)
  const hasServiceLoads = i.dead_construction_plf !== undefined || i.live_plf !== undefined || i.superimposed_dead_plf > 0;
  const wDeadTotalPlf = (i.dead_construction_plf ?? 0) + i.superimposed_dead_plf;
  const wLivePlf = i.live_plf ?? 0;
  const wuPlf = Math.max(1.4 * wDeadTotalPlf, 1.2 * wDeadTotalPlf + 1.6 * wLivePlf);

  const muBasis: "given" | "asce7_lrfd" = i.mu_kip_ft !== undefined ? "given" : "asce7_lrfd";
  const muKipFt = i.mu_kip_ft ?? (wuPlf * i.span_ft * i.span_ft) / 8000;

  let vuKip: number | null;
  let vuBasis: "given" | "asce7_lrfd" | "not_given";
  if (i.vu_kip !== undefined) {
    vuKip = i.vu_kip;
    vuBasis = "given";
  } else if (hasServiceLoads) {
    vuKip = (wuPlf * i.span_ft) / 2000;
    vuBasis = "asce7_lrfd";
  } else {
    vuKip = null;
    vuBasis = "not_given";
  }

  let muConstKipFt: number | null;
  let muConstBasis: "given" | "asce7_lrfd" | "not_given";
  if (i.mu_const_kip_ft !== undefined) {
    muConstKipFt = i.mu_const_kip_ft;
    muConstBasis = "given";
  } else if (i.dead_construction_plf !== undefined) {
    const wuConstPlf = Math.max(1.4 * i.dead_construction_plf, 1.2 * i.dead_construction_plf + 1.6 * i.construction_live_plf);
    muConstKipFt = (wuConstPlf * i.span_ft * i.span_ft) / 8000;
    muConstBasis = "asce7_lrfd";
  } else {
    muConstKipFt = null;
    muConstBasis = "not_given";
  }

  const flexureUtil = muKipFt / phiMnKipFt;
  const shearUtil = vuKip !== null ? vuKip / phiVnKip : null;
  const constructionFlexureUtil = muConstKipFt !== null ? muConstKipFt / phiMpBareKipFt : null;

  // 8. Composite moments of inertia & deflections (AISC Commentary §I3.2)
  const acTrIn2 = (bEffIn / modularRatio) * tcIn;
  const ysIn = sec.dIn / 2;
  const ycIn = sec.dIn + hrIn + tcIn / 2;
  const yBarTrIn = (sec.areaIn2 * ysIn + acTrIn2 * ycIn) / (sec.areaIn2 + acTrIn2);
  const icTrIn4 = ((bEffIn / modularRatio) * tcIn ** 3) / 12;
  const iTrIn4 = sec.ixIn4 + sec.areaIn2 * (yBarTrIn - ysIn) ** 2 + icTrIn4 + acTrIn2 * (ycIn - yBarTrIn) ** 2;

  const partialRatio = Math.min(1, sumQnKip / fullCompositeShearKip);
  const iEffIn4 = sec.ixIn4 + Math.sqrt(partialRatio) * (iTrIn4 - sec.ixIn4);

  // Lower-bound moment of inertia I_LB (AISC Manual Table 3-20 / Commentary Eq. C-I3-1)
  const aEqConcreteIn2 = governingCKip / i.fy_ksi;
  const yEnaIn = (sec.areaIn2 * ysIn + aEqConcreteIn2 * (sec.dIn + y2In)) / (sec.areaIn2 + aEqConcreteIn2);
  const iLbIn4 = sec.ixIn4 + sec.areaIn2 * (yEnaIn - ysIn) ** 2 + aEqConcreteIn2 * (sec.dIn + y2In - yEnaIn) ** 2;

  const iDeflectionIn4 =
    i.deflection_inertia_basis === "lower_bound"
      ? iLbIn4
      : i.deflection_inertia_basis === "reduced_effective"
        ? 0.75 * iEffIn4
        : iEffIn4;

  // Simple-span uniform load elastic deflection: delta = 5 * w * L^4 / (384 * E * I) = 0.0225 * w_plf * L_ft^4 / (E_ksi * I_in4)
  const deflCoeff = (0.0225 * i.span_ft ** 4) / i.es_ksi;
  const deltaConstIn = i.dead_construction_plf !== undefined ? (deflCoeff * i.dead_construction_plf) / sec.ixIn4 : null;
  const deltaConstNetIn = deltaConstIn === null ? null : Math.abs(deltaConstIn - i.camber_in);
  const deltaConstLimitIn = i.construction_deflection_limit === undefined ? null : i.span_ft * 12 / i.construction_deflection_limit;
  const constructionDeflectionUtil = deltaConstNetIn === null || deltaConstLimitIn === null ? null : deltaConstNetIn / deltaConstLimitIn;
  if (constructionDeflectionUtil === null) warnings.push("Construction deflection unchecked. Supply dead_construction_plf including self-weight and a project construction_deflection_limit (L/N).");
  if (i.deflection_inertia_basis === "effective") warnings.push("Unreduced effective inertia is for comparison. Verify deflection with reduced effective or lower-bound inertia.");
  const deltaLiveIn = i.live_plf !== undefined ? (deflCoeff * i.live_plf) / iDeflectionIn4 : null;
  const deltaLiveLimitIn = (i.span_ft * 12) / i.live_deflection_limit;
  const liveDeflectionUtil = deltaLiveIn !== null ? deltaLiveIn / deltaLiveLimitIn : null;

  const deltaPostTotalIn = i.live_plf !== undefined ? (deflCoeff * (i.superimposed_dead_plf + i.live_plf)) / iDeflectionIn4 : null;
  const deltaPostTotalLimitIn = (i.span_ft * 12) / i.total_deflection_limit;
  const totalDeflectionUtil = deltaPostTotalIn !== null ? deltaPostTotalIn / deltaPostTotalLimitIn : null;

  const checkCandidates: readonly (readonly [string, number])[] = [
    ["composite_flexure", flexureUtil],
    ...(constructionDeflectionUtil !== null ? ([["construction_deflection", constructionDeflectionUtil]] as const) : []),
    ...(shearUtil !== null ? ([["web_shear", shearUtil]] as const) : []),
    ...(constructionFlexureUtil !== null ? ([["construction_flexure", constructionFlexureUtil]] as const) : []),
    ...(liveDeflectionUtil !== null ? ([["live_deflection", liveDeflectionUtil]] as const) : []),
    ...(totalDeflectionUtil !== null ? ([["post_composite_deflection", totalDeflectionUtil]] as const) : []),
  ];

  let governingCheck = "composite_flexure";
  let maxUtil = flexureUtil;
  for (const [name, u] of checkCandidates) {
    if (u > maxUtil) {
      maxUtil = u;
      governingCheck = name;
    }
  }
  const failed = !webCompactForPlastic || maxUtil > 1.0 + 1e-9 || violations.length > 0;
  const incomplete = missingRibCount || constructionDeflectionUtil === null || compositeActionPct < 25 ||
    i.deflection_inertia_basis === "effective" || (i.deck_orientation === "parallel" && !i.construction_bracing_confirmed);
  const status = failed ? "FAIL" : incomplete ? "INCOMPLETE" : "PASS";
  const passes = status === "PASS";

  if (![bEffIn, ecKsi, qnKip, phiMnKipFt, phiVnKip, iTrIn4, iEffIn4, iLbIn4, maxUtil].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new CalcRangeError();
  }

  return {
    section: sec,
    spanFt: i.span_ft,
    bEffLeftIn,
    bEffRightIn,
    bEffIn,
    tcIn,
    hrIn,
    ecKsi,
    modularRatio,
    asaIn2,
    rg,
    rgBasis,
    rp,
    rpBasis,
    qnConcreteKip,
    qnSteelKip,
    qnKip,
    studsPerHalfSpan,
    sumQnKip,
    vcPrimeKip,
    vsPrimeKip,
    fullCompositeShearKip,
    governingCKip,
    compositeActionPct,
    isFullComposite,
    aIn,
    y2In,
    pnaLocation,
    yPnaFromTopSlabIn,
    yPnaFromTopSteelIn,
    cSteelKip,
    mnKipFt,
    phiB,
    phiMnKipFt,
    mpBareKipFt,
    phiMpBareKipFt,
    phiV,
    cv1,
    shearClause,
    vnKip,
    phiVnKip,
    muKipFt,
    muBasis,
    vuKip,
    vuBasis,
    muConstKipFt,
    muConstBasis,
    flexureUtil,
    shearUtil,
    constructionFlexureUtil,
    iTrIn4,
    iEffIn4,
    iLbIn4,
    iDeflectionIn4,
    deflectionInertiaBasis: i.deflection_inertia_basis,
    deltaConstIn,
    deltaConstNetIn,
    deltaConstLimitIn,
    constructionDeflectionUtil,
    status,
    violations,
    deltaLiveIn,
    deltaLiveLimitIn,
    liveDeflectionUtil,
    deltaPostTotalIn,
    deltaPostTotalLimitIn,
    totalDeflectionUtil,
    passes,
    governingCheck,
    maxUtil,
    webCompactForPlastic,
    hTwPlasticLimit,
    warnings,
  };
}

type Output = CalcOutput<CompositeSteelBeamResult>;

export function runCompositeSteelBeam(i: CompositeSteelBeamParsed): Output {
  const r = compositeSteelBeam(i);

  const secCite: CalcCitation = {
    source: "method",
    code: "Steel section properties",
    edition: null,
    clause: r.section.source,
    detail: `${r.section.name}: d=${r.section.dIn} in, bf=${r.section.bfIn} in, tf=${r.section.tfIn} in, tw=${r.section.twIn} in, A=${r.section.areaIn2} in2, Ix=${r.section.ixIn4} in4`,
    text: `Steel section ${r.section.name} (${r.section.source})`,
  };
  const studCites: CalcCitation[] = [
    AISC_360_22_COMP.studStrength,
    ...(i.rg_override ? [givenCite("R_g", i.rg_override, "code")] : []),
    ...(i.rp_override ? [givenCite("R_p", i.rp_override, "code")] : []),
  ];
  const shearCite = r.shearClause === "G2.1(a)" ? AISC_360_22_COMP.shearG21a : AISC_360_22_COMP.shearG21b;
  const loadCites = r.muBasis === "asce7_lrfd" ? [AISC_360_22_COMP.lrfdCombos] : [AISC_360_22_COMP.plasticFlexure];

  const values: CalcValueRow[] = [
    { key: "section", label: "Steel W-shape section", value: r.section.name, unit: null, cite: [secCite] },
    { key: "b_eff", label: "Effective slab width b_eff", value: roundTo(r.bEffIn, 2), unit: "in", cite: [AISC_360_22_COMP.effWidth] },
    { key: "t_c", label: "Concrete thickness above deck t_c", value: roundTo(r.tcIn, 3), unit: "in", cite: [AISC_360_22_COMP.deckLimits] },
    { key: "e_c", label: "Concrete modulus E_c", value: roundTo(r.ecKsi, 1), unit: "ksi", cite: [AISC_360_22_COMP.ec] },
    { key: "modular_ratio", label: "Modular ratio n = E_s / E_c", value: roundTo(r.modularRatio, 3), unit: "ratio", cite: [AISC_360_22_COMP.ec] },
    { key: "r_g", label: "Stud group factor R_g", value: roundTo(r.rg, 3), unit: "ratio", cite: studCites },
    { key: "r_p", label: "Stud position factor R_p", value: roundTo(r.rp, 3), unit: "ratio", cite: studCites },
    { key: "q_n", label: "Single headed stud strength Q_n", value: roundTo(r.qnKip, 2), unit: "kip", cite: studCites },
    { key: "studs_per_half_span", label: "Studs per half-span", value: r.studsPerHalfSpan, unit: null, cite: studCites },
    { key: "sum_q_n", label: "Total stud shear transfer ΣQ_n", value: roundTo(r.sumQnKip, 2), unit: "kip", cite: studCites },
    { key: "c_governing", label: "Governing horizontal compression C", value: roundTo(r.governingCKip, 2), unit: "kip", cite: [AISC_360_22_COMP.plasticFlexure, ...studCites] },
    { key: "composite_action_pct", label: "Degree of composite action", value: roundTo(r.compositeActionPct, 2), unit: "%", cite: [AISC_360_22_COMP.plasticFlexure, AISC_360_22_COMP.minComposite] },
    { key: "pna_location", label: "Plastic neutral axis (PNA) regime", value: r.pnaLocation, unit: null, cite: [AISC_360_22_COMP.plasticFlexure] },
    { key: "y_pna_from_top_slab", label: "PNA depth from top of concrete slab", value: roundTo(r.yPnaFromTopSlabIn, 3), unit: "in", cite: [AISC_360_22_COMP.plasticFlexure] },
    { key: "y_pna_from_top_steel", label: "PNA depth from top of steel beam", value: roundTo(r.yPnaFromTopSteelIn, 3), unit: "in", cite: [AISC_360_22_COMP.plasticFlexure] },
    { key: "a_stress_block", label: "Concrete compression block depth a", value: roundTo(r.aIn, 3), unit: "in", cite: [AISC_360_22_COMP.plasticFlexure] },
    { key: "m_n", label: "Nominal composite flexural strength M_n", value: roundTo(r.mnKipFt, 2), unit: "kip.ft", cite: [AISC_360_22_COMP.plasticFlexure, secCite] },
    { key: "phi_m_n", label: "Design composite flexural strength φ_b·M_n", value: roundTo(r.phiMnKipFt, 2), unit: "kip.ft", cite: [AISC_360_22_COMP.plasticFlexure, secCite] },
    { key: "m_u", label: "Factored composite flexural demand M_u", value: roundTo(r.muKipFt, 2), unit: "kip.ft", cite: loadCites },
    { key: "flexure_utilization", label: "Composite flexure D/C (M_u / φ_b·M_n)", value: roundTo(r.flexureUtil, 4), unit: "ratio", cite: [AISC_360_22_COMP.plasticFlexure] },
    { key: "phi_m_p_bare", label: "Design bare-steel flexural strength φ_b·M_p", value: roundTo(r.phiMpBareKipFt, 2), unit: "kip.ft", cite: [AISC_360_22_COMP.bareFlexure, secCite] },
    { key: "m_u_const", label: "Factored construction flexural demand M_u,const", value: r.muConstKipFt === null ? null : roundTo(r.muConstKipFt, 2), unit: r.muConstKipFt === null ? null : "kip.ft", cite: [AISC_360_22_COMP.bareFlexure] },
    { key: "construction_flexure_utilization", label: "Construction flexure D/C (M_u,const / φ_b·M_p)", value: r.constructionFlexureUtil === null ? null : roundTo(r.constructionFlexureUtil, 4), unit: r.constructionFlexureUtil === null ? null : "ratio", cite: [AISC_360_22_COMP.bareFlexure] },
    { key: "phi_v", label: "Shear resistance factor φ_v", value: r.phiV, unit: "ratio", cite: [shearCite] },
    { key: "phi_v_n", label: "Design web shear strength φ_v·V_n", value: roundTo(r.phiVnKip, 2), unit: "kip", cite: [shearCite, secCite] },
    { key: "v_u", label: "Factored shear demand V_u", value: r.vuKip === null ? null : roundTo(r.vuKip, 2), unit: r.vuKip === null ? null : "kip", cite: [shearCite] },
    { key: "shear_utilization", label: "Web shear D/C (V_u / φ_v·V_n)", value: r.shearUtil === null ? null : roundTo(r.shearUtil, 4), unit: r.shearUtil === null ? null : "ratio", cite: [shearCite] },
    { key: "i_tr", label: "Transformed moment of inertia I_tr", value: roundTo(r.iTrIn4, 1), unit: "in4", cite: [AISC_360_22_COMP.deflection, secCite] },
    { key: "i_eff", label: "Effective moment of inertia I_eff", value: roundTo(r.iEffIn4, 1), unit: "in4", cite: [AISC_360_22_COMP.deflection, secCite] },
    { key: "i_lb", label: "Lower-bound moment of inertia I_LB", value: roundTo(r.iLbIn4, 1), unit: "in4", cite: [AISC_360_22_COMP.deflection, secCite] },
    { key: "i_deflection", label: `Composite deflection inertia (${r.deflectionInertiaBasis})`, value: roundTo(r.iDeflectionIn4, 1), unit: "in4", cite: [AISC_360_22_COMP.deflection] },
    { key: "delta_const", label: "Wet-concrete construction dead deflection Δ_const", value: r.deltaConstIn === null ? null : roundTo(r.deltaConstIn, 3), unit: r.deltaConstIn === null ? null : "in", cite: [AISC_360_22_COMP.deflection, secCite] },
    { key: "delta_const_net", label: "Magnitude of construction deflection after camber", value: r.deltaConstNetIn === null ? null : roundTo(r.deltaConstNetIn, 3), unit: r.deltaConstNetIn === null ? null : "in", cite: [AISC_360_22_COMP.deflection] },
    { key: "construction_deflection_utilization", label: "Construction deflection D/C", value: r.constructionDeflectionUtil === null ? null : roundTo(r.constructionDeflectionUtil, 4), unit: r.constructionDeflectionUtil === null ? null : "ratio", cite: [AISC_360_22_COMP.deflection] },
    { key: "status", label: "Overall status", value: r.status, unit: null, cite: [AISC_360_22_COMP.deckLimits] },
    { key: "delta_live", label: "Composite live-load deflection Δ_L", value: r.deltaLiveIn === null ? null : roundTo(r.deltaLiveIn, 3), unit: r.deltaLiveIn === null ? null : "in", cite: [AISC_360_22_COMP.deflection] },
    { key: "delta_live_limit", label: `Live-load deflection limit (L/${i.live_deflection_limit})`, value: roundTo(r.deltaLiveLimitIn, 3), unit: "in", cite: [AISC_360_22_COMP.deflection] },
    { key: "live_deflection_utilization", label: "Live-load deflection D/C (Δ_L / limit)", value: r.liveDeflectionUtil === null ? null : roundTo(r.liveDeflectionUtil, 4), unit: r.liveDeflectionUtil === null ? null : "ratio", cite: [AISC_360_22_COMP.deflection] },
    { key: "delta_post_total", label: "Post-composite total deflection Δ_post (D2 + L)", value: r.deltaPostTotalIn === null ? null : roundTo(r.deltaPostTotalIn, 3), unit: r.deltaPostTotalIn === null ? null : "in", cite: [AISC_360_22_COMP.deflection] },
    { key: "delta_post_total_limit", label: `Post-composite deflection limit (L/${i.total_deflection_limit})`, value: roundTo(r.deltaPostTotalLimitIn, 3), unit: "in", cite: [AISC_360_22_COMP.deflection] },
    { key: "total_deflection_utilization", label: "Post-composite deflection D/C (Δ_post / limit)", value: r.totalDeflectionUtil === null ? null : roundTo(r.totalDeflectionUtil, 4), unit: r.totalDeflectionUtil === null ? null : "ratio", cite: [AISC_360_22_COMP.deflection] },
    { key: "max_utilization", label: "Governing D/C utilization", value: roundTo(r.maxUtil, 4), unit: "ratio", cite: [AISC_360_22_COMP.plasticFlexure, shearCite, AISC_360_22_COMP.deflection] },
    { key: "governing_check", label: "Governing check", value: r.governingCheck, unit: null, cite: [AISC_360_22_COMP.plasticFlexure, shearCite, AISC_360_22_COMP.deflection] },
    { key: "passes", label: "All checked limit states pass", value: r.passes, unit: null, cite: [AISC_360_22_COMP.plasticFlexure, shearCite, AISC_360_22_COMP.deflection] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Effective slab width",
      detail: `b_eff = ${roundTo(r.bEffLeftIn, 2)} in (left) + ${roundTo(r.bEffRightIn, 2)} in (right) = ${roundTo(r.bEffIn, 2)} in; t_c = ${i.slab_depth_in} - ${r.hrIn} = ${roundTo(r.tcIn, 3)} in; E_c = ${i.wc_pcf}^1.5 × √${i.fc_ksi} = ${roundTo(r.ecKsi, 1)} ksi (n = ${roundTo(r.modularRatio, 3)})`,
      cite: [AISC_360_22_COMP.effWidth, AISC_360_22_COMP.ec],
    },
    {
      label: "Headed stud capacity",
      detail: `A_sa = ${roundTo(r.asaIn2, 4)} in²; R_g = ${r.rg}, R_p = ${r.rp}; Q_n = min(${roundTo(r.qnConcreteKip, 2)}, ${roundTo(r.qnSteelKip, 2)}) = ${roundTo(r.qnKip, 2)} kip; ΣQ_n = ${r.studsPerHalfSpan} × ${roundTo(r.qnKip, 2)} = ${roundTo(r.sumQnKip, 2)} kip`,
      cite: studCites,
    },
    {
      label: "Composite action & PNA",
      detail: `V'_c = ${roundTo(r.vcPrimeKip, 1)} kip, V'_s = ${roundTo(r.vsPrimeKip, 1)} kip, ΣQ_n = ${roundTo(r.sumQnKip, 1)} kip → C = ${roundTo(r.governingCKip, 2)} kip (${roundTo(r.compositeActionPct, 1)}% composite); a = ${roundTo(r.aIn, 3)} in, Y2 = ${roundTo(r.y2In, 3)} in; PNA in ${r.pnaLocation.replace(/_/g, " ")} at ${roundTo(r.yPnaFromTopSlabIn, 3)} in below top of slab`,
      cite: [AISC_360_22_COMP.plasticFlexure],
    },
    {
      label: "Flexural strength (LRFD)",
      detail: `M_n = ${roundTo(r.mnKipFt, 2)} kip·ft → φ_b·M_n = 0.90 × ${roundTo(r.mnKipFt, 2)} = ${roundTo(r.phiMnKipFt, 2)} kip·ft vs M_u = ${roundTo(r.muKipFt, 2)} kip·ft (D/C = ${roundTo(r.flexureUtil, 3)}); bare steel φ_b·M_p = ${roundTo(r.phiMpBareKipFt, 2)} kip·ft`,
      cite: [AISC_360_22_COMP.plasticFlexure, AISC_360_22_COMP.bareFlexure],
    },
    {
      label: "Web shear strength (LRFD)",
      detail: `${r.section.name}: h/t_w = ${roundTo(r.section.hTw, 2)} (${r.shearClause}: φ_v = ${r.phiV.toFixed(2)}, C_v1 = ${roundTo(r.cv1, 3)}); φ_v·V_n = ${roundTo(r.phiVnKip, 2)} kip${r.vuKip !== null && r.shearUtil !== null ? ` vs V_u = ${roundTo(r.vuKip, 2)} kip (D/C = ${roundTo(r.shearUtil, 3)})` : " (V_u not given)"}`,
      cite: [shearCite],
    },
    {
      label: "Composite stiffness & deflection",
      detail: `I_x = ${roundTo(r.section.ixIn4, 1)}, I_tr = ${roundTo(r.iTrIn4, 1)}, I_eff = ${roundTo(r.iEffIn4, 1)}, I_LB = ${roundTo(r.iLbIn4, 1)} in⁴ (using ${r.deflectionInertiaBasis}: ${roundTo(r.iDeflectionIn4, 1)} in⁴)${r.deltaLiveIn !== null ? `; Δ_L = ${roundTo(r.deltaLiveIn, 3)} in vs L/${i.live_deflection_limit} = ${roundTo(r.deltaLiveLimitIn, 3)} in` : ""}`,
      cite: [AISC_360_22_COMP.deflection],
    },
  ];

  const issues: CalcIssueRow[] = [];

  if (!r.webCompactForPlastic) {
    issues.push({
      severity: "error",
      message: `Web slenderness h/t_w = ${roundTo(r.section.hTw, 2)} exceeds the AISC 360-22 §I3.2a plastic stress distribution limit 3.76·√(E/F_y) = ${roundTo(r.hTwPlasticLimit, 2)}; first-yield elastic analysis is required instead of plastic stress distribution.`,
      cite: [AISC_360_22_COMP.plasticFlexure],
    });
  }
  if (r.flexureUtil > 1.0 + 1e-9) {
    issues.push({
      severity: "error",
      message: `Composite flexure fails: M_u = ${roundTo(r.muKipFt, 2)} kip·ft exceeds φ_b·M_n = ${roundTo(r.phiMnKipFt, 2)} kip·ft (D/C = ${roundTo(r.flexureUtil, 3)}).`,
      cite: [AISC_360_22_COMP.plasticFlexure],
    });
  }
  if (r.muConstKipFt !== null && r.constructionFlexureUtil !== null && r.constructionFlexureUtil > 1.0 + 1e-9) {
    issues.push({
      severity: "error",
      message: `Construction bare-steel flexure fails: M_u,const = ${roundTo(r.muConstKipFt, 2)} kip·ft exceeds φ_b·M_p = ${roundTo(r.phiMpBareKipFt, 2)} kip·ft (D/C = ${roundTo(r.constructionFlexureUtil, 3)}).`,
      cite: [AISC_360_22_COMP.bareFlexure],
    });
  }
  if (r.vuKip !== null && r.shearUtil !== null && r.shearUtil > 1.0 + 1e-9) {
    issues.push({
      severity: "error",
      message: `Web shear fails: V_u = ${roundTo(r.vuKip, 2)} kip exceeds φ_v·V_n = ${roundTo(r.phiVnKip, 2)} kip (D/C = ${roundTo(r.shearUtil, 3)}).`,
      cite: [shearCite],
    });
  }
  if (r.deltaLiveIn !== null && r.liveDeflectionUtil !== null && r.liveDeflectionUtil > 1.0 + 1e-9) {
    issues.push({
      severity: "error",
      message: `Live-load deflection fails: Δ_L = ${roundTo(r.deltaLiveIn, 3)} in exceeds L/${i.live_deflection_limit} = ${roundTo(r.deltaLiveLimitIn, 3)} in (D/C = ${roundTo(r.liveDeflectionUtil, 3)}).`,
      cite: [AISC_360_22_COMP.deflection],
    });
  }
  if (r.deltaPostTotalIn !== null && r.totalDeflectionUtil !== null && r.totalDeflectionUtil > 1.0 + 1e-9) {
    issues.push({
      severity: "error",
      message: `Post-composite deflection fails: Δ_post = ${roundTo(r.deltaPostTotalIn, 3)} in exceeds L/${i.total_deflection_limit} = ${roundTo(r.deltaPostTotalLimitIn, 3)} in (D/C = ${roundTo(r.totalDeflectionUtil, 3)}).`,
      cite: [AISC_360_22_COMP.deflection],
    });
  }

  if (r.constructionDeflectionUtil !== null && r.constructionDeflectionUtil > 1 + 1e-9) {
    issues.push({ severity: "error", message: "Construction dead-load deflection after camber exceeds the project limit.", cite: [AISC_360_22_COMP.deflection] });
  }
  for (const v of r.violations) {
    issues.push({ severity: "error", message: v, cite: [AISC_360_22_COMP.deckLimits] });
  }
  for (const w of r.warnings) {
    issues.push({ severity: "warning", message: w, cite: [AISC_360_22_COMP.deckLimits, AISC_360_22_COMP.minComposite] });
  }
  if (r.vuKip === null) issues.push(notChecked("vu_kip and service loads were not given, so web shear utilization is not checked."));
  if (r.muConstKipFt === null) issues.push(notChecked("dead_construction_plf and mu_const_kip_ft were not given, so unshored construction-stage flexure is not checked."));
  if (r.deltaLiveIn === null) issues.push(notChecked("live_plf was not given, so composite live-load and post-composite deflections are not checked."));

  issues.push({ severity: "info", message: COMPOSITE_STEEL_BEAM_SCOPE_NOTE, cite: [AISC_360_22_COMP.plasticFlexure] });

  return { values, steps, issues, detail: r };
}

export const COMPOSITE_STEEL_BEAM_EXAMPLE: CompositeSteelBeamInput = {
  mark: "B-101",
  section: "W16X26",
  span_ft: 30,
  beam_spacing_ft: 10,
  fy_ksi: 50,
  fc_ksi: 4.0,
  wc_pcf: 145,
  slab_depth_in: 4.5,
  deck_orientation: "solid_slab",
  stud_diameter_in: 0.75,
  stud_fu_ksi: 65,
  studs_per_half_span: 20,
  dead_construction_plf: 600,
  construction_deflection_limit: 240,
  construction_live_plf: 200,
  superimposed_dead_plf: 150,
  live_plf: 800,
};

export const COMPOSITE_STEEL_BEAM_CALC = defineCalc({
  id: COMPOSITE_STEEL_BEAM_CALC_ID,
  version: COMPOSITE_STEEL_BEAM_CALC_VERSION,
  domain: "struct",
  title: "Composite steel beam with headed stud anchors (AISC 360-22 Ch. I)",
  summary:
    "LRFD composite steel W-shape beam check per AISC 360-22 Chapter I: effective slab width (§I3.1a), headed stud anchor strength Q_n with R_g/R_p (§I8.2a), full/partial composite plastic stress distribution across all 3 PNA regimes (§I3.2a, phi_b = 0.90), bare-steel unshored construction flexure (§F2.1), web shear (§I4/§G2.1), and serviceability deflections via I_tr, I_eff, and lower-bound I_LB (Commentary §I3.2).",
  codeFamily: null,
  needsModel: false,
  input: compositeSteelBeamInputSchema,
  example: COMPOSITE_STEEL_BEAM_EXAMPLE,
  references: COMPOSITE_STEEL_BEAM_REFERENCES,
  run: (input) => runCompositeSteelBeam(input),
});
