// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { lookupTableSchema } from "@permitzip/bim-kernel/policy";
import { z } from "zod";
import { CalcRangeError, roundTo, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { steelCatalogueFromLookupTable } from "./steel-catalogue/lookup-table";
import type { SteelCatalogue } from "./steel-catalogue/catalogue";
import type { SteelPropertyKey, SteelShape } from "./steel-catalogue";
import { f2Ltb, f4Ltb } from "./w-beam-strength";
import { W_COLUMN_STRENGTH_CALC_ID, W_COLUMN_STRENGTH_CALC_VERSION } from "./w-column-id";
import { W_COLUMN_REFERENCES } from "./w-column-references";

/**
 * `struct.w_column_strength`: AISC 360-22 wide-flange (doubly-symmetric I-shape)
 * steel column compression strength (Chapter E: Sections E3, E4, E7, Table B4.1a)
 * and optional combined axial compression + biaxial flexure interaction
 * (Chapter H: Section H1.1, Eq. H1-1a & H1-1b, with Chapter F flexural strengths
 * F2/F3/F4 major-axis and F6 minor-axis).
 *
 * Supports both LRFD (phi_c = 0.90, phi_b = 0.90) and ASD (Omega_c = 1.67,
 * Omega_b = 1.67). Accepts either an explicit property-verified `SteelCatalogue`
 * lookup table + `designation`, or explicit doubly-symmetric I-section properties
 * (`section`); fails closed on unknown designations, unverified/missing required
 * properties, or invalid geometry.
 */

export { W_COLUMN_STRENGTH_CALC_ID, W_COLUMN_STRENGTH_CALC_VERSION } from "./w-column-id";

export const PHI_C = 0.90;
export const OMEGA_C = 1.67;
export const PHI_B = 0.90;
export const OMEGA_B = 1.67;
export const DEFAULT_STEEL_E_KSI = 29000;
export const DEFAULT_STEEL_G_KSI = 11200;
export const DEFAULT_STEEL_FY_KSI = 50;

export const AISC360_22_COL_EQ = {
  /** Local stability for compression. */
  localStability: "Table B4.1a",
  /** Flexural buckling nominal strength Pn = Fcr Ag. */
  pnNonslender: "E3-1",
  /** Inelastic buckling Fcr = 0.658^(Fy/Fe) * Fy. */
  fcrInelastic: "E3-2",
  /** Elastic buckling Fcr = 0.877 * Fe. */
  fcrElastic: "E3-3",
  /** Elastic flexural buckling stress Fe = pi^2 E / (Lc/r)^2. */
  feFlexural: "E3-4",
  /** Elastic torsional buckling stress for doubly-symmetric members. */
  feTorsional: "E4-2",
  /** Nominal compressive strength with slender elements Pn = Fcr Ae. */
  pnSlender: "E7-1",
  /** Effective width of slender element in compression. */
  beSlender: "E7-3",
  /** Elastic local buckling stress Fel = (c2 * lambda_r / lambda)^2 * Fy. */
  felSlender: "E7-5",
  /** Combined axial + flexure when Pr/Pc >= 0.2. */
  h1_1a: "H1-1a",
  /** Combined axial + flexure when Pr/Pc < 0.2. */
  h1_1b: "H1-1b",
} as const;

const aisc = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "AISC 360",
  edition: "2022",
  clause,
  detail,
  text: `ANSI/AISC 360-22 ${clause}: ${detail}`,
});

export const W_COLUMN_SECOND_ORDER_NOTE =
  "Required strengths Pr, Mrx and Mry are caller-supplied second-order demands (or first-order demands amplified externally per AISC 360-22 Chapter C / Appendix 8). This calculation does not compute B1/B2 amplification factors, direct analysis stiffness reductions, or load combinations.";

export const W_COLUMN_SCOPE_NOTE =
  "Doubly-symmetric rolled or built-up I-sections (Table B4.1a Cases 1, 2 and 5) under axial compression and optional biaxial flexure. Shear (Chapter G), web crippling/local concentrated forces (J10), base plates/splices, and composite columns (Chapter I) are not checked.";

export const wColumnSectionInputSchema = z
  .object({
    /** Fabrication route. Use built_up for welded plate sections even if their label resembles a rolled shape. */
    fabrication: z.enum(["rolled", "built_up"]).optional(),
    /** Section designation label (e.g. "W14X90", "Custom I-14x14.5"). */
    designation: z.string().trim().min(1).max(120),
    /** Where the section properties came from (e.g. "AISC Steel Construction Manual, 16th Ed., Table 1-1"). */
    source: z.string().trim().min(3).max(200).optional(),
    /** Gross cross-sectional area Ag, in^2. */
    a_in2: z.number().finite().positive().max(10000),
    /** Overall depth d, in. */
    d_in: z.number().finite().positive().max(200),
    /** Flange width bf, in. */
    bf_in: z.number().finite().positive().max(200),
    /** Flange thickness tf, in. */
    tf_in: z.number().finite().positive().max(50),
    /** Web thickness tw, in. */
    tw_in: z.number().finite().positive().max(50),
    /** Clear distance between flanges less fillets h, in. Derived from h_tw * tw, d - 2*kdes, or d - 2*tf when omitted. */
    h_in: z.number().finite().positive().max(200).optional(),
    /** Design fillet distance kdes, in. Used to derive h = d - 2*kdes if h_in and h_tw are omitted, and required for F4 noncompact-web flexure. */
    kdes_in: z.number().finite().positive().max(50).optional(),
    /** Optional tabulated flange slenderness bf/(2*tf). Defaults to bf_in / (2 * tf_in). */
    bf_2tf: z.number().finite().positive().max(500).optional(),
    /** Optional tabulated web slenderness h/tw. Defaults to h / tw_in. */
    h_tw: z.number().finite().positive().max(1000).optional(),
    /** Strong-axis moment of inertia Ix, in^4. */
    ix_in4: z.number().finite().positive().max(1e9),
    /** Weak-axis moment of inertia Iy, in^4. */
    iy_in4: z.number().finite().positive().max(1e9),
    /** Strong-axis radius of gyration rx, in. Defaults to sqrt(Ix / A). */
    rx_in: z.number().finite().positive().max(200).optional(),
    /** Weak-axis radius of gyration ry, in. Defaults to sqrt(Iy / A). */
    ry_in: z.number().finite().positive().max(200).optional(),
    /** Strong-axis elastic section modulus Sx, in^3. Required when mux_kip_ft > 0. */
    sx_in3: z.number().finite().positive().max(1e7).optional(),
    /** Weak-axis elastic section modulus Sy, in^3. Required when muy_kip_ft > 0. */
    sy_in3: z.number().finite().positive().max(1e7).optional(),
    /** Strong-axis plastic section modulus Zx, in^3. Required when mux_kip_ft > 0. */
    zx_in3: z.number().finite().positive().max(1e7).optional(),
    /** Weak-axis plastic section modulus Zy, in^3. Required when muy_kip_ft > 0. */
    zy_in3: z.number().finite().positive().max(1e7).optional(),
    /** Torsional constant J, in^4. */
    j_in4: z.number().finite().positive().max(1e7),
    /** Warping constant Cw, in^6. */
    cw_in6: z.number().finite().positive().max(1e11),
    /** Effective radius of gyration rts, in (AISC Eq. F2-7). Derived as sqrt(sqrt(Iy * Cw) / Sx) when omitted. */
    rts_in: z.number().finite().positive().max(200).optional(),
    /** Distance between flange centroids ho, in. Defaults to d_in - tf_in. */
    ho_in: z.number().finite().positive().max(200).optional(),
  })
  .strict();

export type WColumnSectionInput = z.input<typeof wColumnSectionInputSchema>;

export const wColumnStrengthInputSchema = z
  .object({
    /** Optional member mark (e.g. "C-1"). */
    mark: z.string().trim().min(1).max(80).optional(),
    /** Design method: LRFD (phi_c = phi_b = 0.90) or ASD (Omega_c = Omega_b = 1.67). */
    design_basis: z.enum(["LRFD", "ASD"]).default("LRFD"),
    /** Explicit doubly-symmetric I-section properties. Provide either `section` OR (`designation` + `catalogue`). */
    section: wColumnSectionInputSchema.optional(),
    /** Rolled W-shape designation looked up in `catalogue` (e.g. "W14X90"). */
    designation: z.string().trim().min(1).max(120).optional(),
    /** Explicit property-verified steel catalogue lookup table (same format as struct.w_beam_strength). */
    catalogue: lookupTableSchema.optional(),
    /** Specified minimum yield stress Fy, ksi (default 50 ksi, ASTM A992). */
    fy_ksi: z.number().finite().positive().max(150).default(DEFAULT_STEEL_FY_KSI),
    /** Modulus of elasticity E, ksi (default 29,000 ksi). */
    e_ksi: z.number().finite().positive().max(50000).default(DEFAULT_STEEL_E_KSI),
    /** Shear modulus G, ksi (defaults to 11,200 ksi for E = 29,000 ksi, else E / 2.6). */
    g_ksi: z.number().finite().positive().max(25000).optional(),
    /** Unbraced length for strong-axis (x-axis) flexural buckling Lx, ft. */
    lx_ft: z.number().finite().positive().max(500),
    /** Unbraced length for weak-axis (y-axis) flexural buckling Ly, ft. */
    ly_ft: z.number().finite().positive().max(500),
    /** Unbraced length for torsional buckling Lz, ft (defaults to ly_ft). */
    lz_ft: z.number().finite().positive().max(500).optional(),
    /** Effective length factor about strong x-axis Kx (default 1.0). */
    kx: z.number().finite().positive().max(10).default(1.0),
    /** Effective length factor about weak y-axis Ky (default 1.0). */
    ky: z.number().finite().positive().max(10).default(1.0),
    /** Effective length factor for torsional buckling Kz (defaults to ky). */
    kz: z.number().finite().positive().max(10).optional(),
    /** Unbraced length for lateral-torsional buckling Lb, ft (defaults to ly_ft). */
    lb_ft: z.number().finite().positive().max(500).optional(),
    /** Lateral-torsional buckling modification factor Cb (AISC F1-1, default 1.0; range [1.0, 5.0]). */
    cb: z.number().finite().min(1).max(5).default(1.0),
    /** Required compressive axial strength Pr (Pu for LRFD, Pa for ASD), kip. */
    pr_kip: z.number().finite().min(0).max(1e6),
    /** Optional required second-order major-axis moment Mrx (Mux for LRFD, Max for ASD), kip-ft. */
    mux_kip_ft: z.number().finite().min(0).max(1e7).default(0),
    /** Optional required second-order minor-axis moment Mry (Muy for LRFD, May for ASD), kip-ft. */
    muy_kip_ft: z.number().finite().min(0).max(1e7).default(0),
  })
  .strict()
  .superRefine((i, ctx) => {
    const hasSection = i.section !== undefined;
    const hasCatalogue = i.catalogue !== undefined || i.designation !== undefined;
    if (!hasSection && !hasCatalogue) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["section"],
        message: "Supply either explicit `section` properties or both `designation` and a property-verified `catalogue`.",
      });
    }
    if (hasSection && hasCatalogue) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["section"],
        message: "Supply either `section` OR (`designation` + `catalogue`), not both.",
      });
    }
    if (hasCatalogue && (!i.designation || !i.catalogue)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [i.designation ? "catalogue" : "designation"],
        message: "Catalogue lookup requires both `designation` and a property-verified `catalogue` lookup table.",
      });
    }
  });

export type WColumnStrengthInput = z.input<typeof wColumnStrengthInputSchema>;
type ParsedInput = z.output<typeof wColumnStrengthInputSchema>;

export type BucklingMode = "strong_axis_x" | "weak_axis_y" | "torsional_z";
export type BucklingRegime = "inelastic" | "elastic";
export type InteractionEquation = "E1_pure_compression" | "H1-1a" | "H1-1b";
export type CompressionElementClass = "nonslender" | "slender";
export type FlexureElementClass = "compact" | "noncompact" | "slender";

export interface ResolvedWColumnSection {
  readonly fabrication: "rolled" | "built_up" | "unspecified";
  readonly designation: string;
  readonly source: string;
  readonly a_in2: number;
  readonly d_in: number;
  readonly bf_in: number;
  readonly tf_in: number;
  readonly tw_in: number;
  readonly h_in: number;
  readonly kdes_in: number | null;
  readonly bf_2tf: number;
  readonly h_tw: number;
  readonly ix_in4: number;
  readonly iy_in4: number;
  readonly rx_in: number;
  readonly ry_in: number;
  readonly sx_in3: number | null;
  readonly sy_in3: number | null;
  readonly zx_in3: number | null;
  readonly zy_in3: number | null;
  readonly j_in4: number;
  readonly cw_in6: number;
  readonly rts_in: number | null;
  readonly ho_in: number;
  readonly hBasis: string;
  readonly extraCitations: readonly CalcCitation[];
}

export interface WColumnElementStability {
  readonly lambdaF: number;
  readonly lambdaRf: number;
  readonly flangeClass: CompressionElementClass;
  readonly lambdaW: number;
  readonly lambdaRw: number;
  readonly webClass: CompressionElementClass;
  readonly slenderApplied: boolean;
  /** Effective half-flange width b_ef (in), equal to bf/2 when not reduced. */
  readonly befIn: number;
  /** Effective web clear height h_e (in), equal to h when not reduced. */
  readonly heIn: number;
  /** Effective area Ae (in^2) per AISC Section E7 (equals Ag when no element is reduced). */
  readonly aeIn2: number;
  readonly agIn2: number;
  readonly felFlangeKsi: number | null;
  readonly felWebKsi: number | null;
}

export interface WColumnFlexureAxisResult {
  readonly demandKipFt: number;
  readonly nominalKipFt: number;
  readonly availableKipFt: number;
  readonly utilization: number;
  readonly governingLimitState: string;
  readonly clause: string;
  readonly flangeClass: FlexureElementClass;
  readonly webClass?: "compact" | "noncompact";
  readonly lpFt?: number;
  readonly lrFt?: number;
}

export interface WColumnStrengthResult {
  readonly mark: string;
  readonly designation: string;
  readonly sectionSource: string;
  readonly designBasis: "LRFD" | "ASD";
  readonly fyKsi: number;
  readonly eKsi: number;
  readonly gKsi: number;
  readonly lcRx: number;
  readonly lcRy: number;
  readonly maxSlenderness: number;
  readonly slendernessOver200: boolean;
  readonly feXKsi: number;
  readonly feYKsi: number;
  readonly feZKsi: number;
  readonly feKsi: number;
  readonly governingBucklingMode: BucklingMode;
  readonly fyOverFe: number;
  readonly bucklingRegime: BucklingRegime;
  readonly fcrKsi: number;
  readonly localStability: WColumnElementStability;
  readonly pnKip: number;
  readonly pcKip: number;
  readonly prKip: number;
  readonly axialRatio: number;
  readonly flexureX: WColumnFlexureAxisResult | null;
  readonly flexureY: WColumnFlexureAxisResult | null;
  readonly interactionEquation: InteractionEquation;
  readonly interactionDcr: number;
  readonly passes: boolean;
}

function available(nominal: number, basis: "LRFD" | "ASD", phi: number, omega: number): number {
  return basis === "LRFD" ? phi * nominal : nominal / omega;
}

function propertyCitation(catalogue: SteelCatalogue, shape: SteelShape, key: SteelPropertyKey): CalcCitation {
  const value = catalogue.value(shape, key);
  const evidence = value?.verification?.evidence;
  return {
    source: "method",
    code: catalogue.source.publication,
    edition: catalogue.source.release,
    clause: `${shape.id} ${key}`,
    ...(evidence ? { detail: `Property-specific evidence: ${evidence.method}, ${evidence.checkedBy}, ${evidence.checkedAt}, ${evidence.reference}, ${evidence.location}` } : {}),
    text: `${catalogue.source.publication} ${catalogue.source.release}: ${shape.id} ${key}`,
  };
}

function resolveSectionFromCatalogue(
  input: ParsedInput,
  catalogueTable: NonNullable<ParsedInput["catalogue"]>,
  designation: string,
): { readonly ok: true; readonly section: ResolvedWColumnSection } | { readonly ok: false; readonly message: string } {
  let catalogue: SteelCatalogue;
  try {
    catalogue = steelCatalogueFromLookupTable(catalogueTable);
  } catch (error) {
    return { ok: false, message: `The supplied steel catalogue was refused: ${error instanceof Error ? error.message : String(error)}` };
  }
  const found = catalogue.find(designation);
  if (!found.ok) return { ok: false, message: found.message };
  const shape = found.shape;
  if (shape.family !== "W") return { ok: false, message: `${shape.id} is a ${shape.family} shape; struct.w_column_strength supports rolled W shapes or explicit doubly-symmetric I-sections.` };

  const required = new Set<SteelPropertyKey>(["A", "d", "bf", "tf", "tw", "bf_2tf", "h_tw", "Ix", "Iy", "rx", "ry", "J", "Cw"]);
  if (input.mux_kip_ft > 0) {
    for (const key of ["Sx", "Zx", "rts", "ho"] as const) required.add(key);
  }
  if (input.muy_kip_ft > 0) {
    for (const key of ["Sy", "Zy"] as const) required.add(key);
  }
  const req = catalogue.require(shape.id, [...required], { verified: true });
  if (!req.ok) return { ok: false, message: req.message };

  const mustPos = (key: SteelPropertyKey, v: number | null): number => {
    if (v === null || !Number.isFinite(v) || v <= 0) throw new Error(`${shape.id} has missing or non-positive ${key}.`);
    return v;
  };
  const optPos = (key: SteelPropertyKey, v: number | null): number | null =>
    catalogue.value(shape, key)?.verified && v !== null && Number.isFinite(v) && v > 0 ? v : null;

  try {
    const a_in2 = mustPos("A", catalogue.valueIn(shape, "A", "in2"));
    const d_in = mustPos("d", catalogue.valueIn(shape, "d", "in"));
    const bf_in = mustPos("bf", catalogue.valueIn(shape, "bf", "in"));
    const tf_in = mustPos("tf", catalogue.valueIn(shape, "tf", "in"));
    const tw_in = mustPos("tw", catalogue.valueIn(shape, "tw", "in"));
    const bf_2tf = mustPos("bf_2tf", catalogue.valueIn(shape, "bf_2tf", "1"));
    const h_tw = mustPos("h_tw", catalogue.valueIn(shape, "h_tw", "1"));
    const ix_in4 = mustPos("Ix", catalogue.valueIn(shape, "Ix", "in4"));
    const iy_in4 = mustPos("Iy", catalogue.valueIn(shape, "Iy", "in4"));
    const rx_in = mustPos("rx", catalogue.valueIn(shape, "rx", "in"));
    const ry_in = mustPos("ry", catalogue.valueIn(shape, "ry", "in"));
    const j_in4 = mustPos("J", catalogue.valueIn(shape, "J", "in4"));
    const cw_in6 = mustPos("Cw", catalogue.valueIn(shape, "Cw", "in6"));
    const kdes_in = optPos("kdes", catalogue.valueIn(shape, "kdes", "in"));
    const sx_in3 = optPos("Sx", catalogue.valueIn(shape, "Sx", "in3"));
    const sy_in3 = optPos("Sy", catalogue.valueIn(shape, "Sy", "in3"));
    const zx_in3 = optPos("Zx", catalogue.valueIn(shape, "Zx", "in3"));
    const zy_in3 = optPos("Zy", catalogue.valueIn(shape, "Zy", "in3"));
    const rts_in = optPos("rts", catalogue.valueIn(shape, "rts", "in"));
    const ho_in = optPos("ho", catalogue.valueIn(shape, "ho", "in")) ?? d_in - tf_in;
    const h_in = h_tw * tw_in;

    const geoErr = validateGeometry(shape.id, { d_in, bf_in, tf_in, tw_in, h_in, sx_in3, zx_in3, sy_in3, zy_in3 });
    if (geoErr) return { ok: false, message: geoErr };

    const citedKeys = [...required, ...(kdes_in !== null ? (["kdes"] as const) : [])];
    return {
      ok: true,
      section: {
        fabrication: "rolled",
        designation: shape.id,
        source: `${catalogue.source.publication} ${catalogue.source.release}`,
        a_in2, d_in, bf_in, tf_in, tw_in, h_in, kdes_in, bf_2tf, h_tw,
        ix_in4, iy_in4, rx_in, ry_in, sx_in3, sy_in3, zx_in3, zy_in3, j_in4, cw_in6, rts_in, ho_in,
        hBasis: "h = (h/tw) * tw from verified catalogue",
        extraCitations: citedKeys.map((k) => propertyCitation(catalogue, shape, k)),
      },
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

function validateGeometry(
  designation: string,
  g: {
    d_in: number; bf_in: number; tf_in: number; tw_in: number; h_in: number;
    sx_in3: number | null; zx_in3: number | null; sy_in3: number | null; zy_in3: number | null;
  },
): string | null {
  if (2 * g.tf_in >= g.d_in) return `${designation}: 2*tf (${(2 * g.tf_in).toFixed(3)} in) must be less than overall depth d (${g.d_in} in).`;
  if (g.tw_in >= g.bf_in) return `${designation}: web thickness tw (${g.tw_in} in) must be less than flange width bf (${g.bf_in} in).`;
  if (!(g.h_in > 0 && g.h_in <= g.d_in - 2 * g.tf_in + 1e-6)) {
    return `${designation}: clear web height h (${g.h_in.toFixed(3)} in) must be positive and not exceed d - 2*tf (${(g.d_in - 2 * g.tf_in).toFixed(3)} in).`;
  }
  if (g.sx_in3 !== null && g.zx_in3 !== null && g.zx_in3 < g.sx_in3) {
    return `${designation}: plastic modulus Zx (${g.zx_in3}) must be at least elastic modulus Sx (${g.sx_in3}).`;
  }
  if (g.sy_in3 !== null && g.zy_in3 !== null && g.zy_in3 < g.sy_in3) {
    return `${designation}: plastic modulus Zy (${g.zy_in3}) must be at least elastic modulus Sy (${g.sy_in3}).`;
  }
  return null;
}

function resolveSectionFromInput(input: ParsedInput): { readonly ok: true; readonly section: ResolvedWColumnSection } | { readonly ok: false; readonly message: string } {
  if (input.catalogue && input.designation) return resolveSectionFromCatalogue(input, input.catalogue, input.designation);
  const s = input.section;
  if (!s) return { ok: false, message: "No section properties or steel catalogue supplied." };

  let h_in: number;
  let hBasis: string;
  if (s.h_in !== undefined) {
    h_in = s.h_in;
    hBasis = "explicit h_in";
  } else if (s.h_tw !== undefined) {
    h_in = s.h_tw * s.tw_in;
    hBasis = "derived h = (h/tw) * tw";
  } else if (s.kdes_in !== undefined) {
    h_in = s.d_in - 2 * s.kdes_in;
    hBasis = "derived h = d - 2*kdes";
  } else {
    h_in = s.d_in - 2 * s.tf_in;
    hBasis = "derived h = d - 2*tf (no fillet deduction)";
  }

  const bf_2tf = s.bf_2tf ?? s.bf_in / (2 * s.tf_in);
  const h_tw = s.h_tw ?? h_in / s.tw_in;
  const rx_in = s.rx_in ?? Math.sqrt(s.ix_in4 / s.a_in2);
  const ry_in = s.ry_in ?? Math.sqrt(s.iy_in4 / s.a_in2);
  // Permit the rounding of tabulated radii, never a different section.
  if (Math.abs(rx_in / Math.sqrt(s.ix_in4 / s.a_in2) - 1) > 0.01 ||
      Math.abs(ry_in / Math.sqrt(s.iy_in4 / s.a_in2) - 1) > 0.01) {
    return { ok: false, message: `${s.designation}: rx_in and ry_in must agree with sqrt(I/A) to within 1% or be omitted.` };
  }
  const ho_in = s.ho_in ?? s.d_in - s.tf_in;
  const sx_in3 = s.sx_in3 ?? null;
  const sy_in3 = s.sy_in3 ?? null;
  const zx_in3 = s.zx_in3 ?? null;
  const zy_in3 = s.zy_in3 ?? null;
  const rts_in = s.rts_in ?? (sx_in3 !== null ? Math.sqrt(Math.sqrt(s.iy_in4 * s.cw_in6) / sx_in3) : null);

  if (input.mux_kip_ft > 0 && (sx_in3 === null || zx_in3 === null)) {
    return { ok: false, message: `${s.designation}: major-axis bending (mux_kip_ft > 0) requires explicit sx_in3 and zx_in3.` };
  }
  if (input.muy_kip_ft > 0 && (sy_in3 === null || zy_in3 === null)) {
    return { ok: false, message: `${s.designation}: minor-axis bending (muy_kip_ft > 0) requires explicit sy_in3 and zy_in3.` };
  }

  const geoErr = validateGeometry(s.designation, {
    d_in: s.d_in, bf_in: s.bf_in, tf_in: s.tf_in, tw_in: s.tw_in, h_in,
    sx_in3, zx_in3, sy_in3, zy_in3,
  });
  if (geoErr) return { ok: false, message: geoErr };

  const source = s.source ?? "Explicit doubly-symmetric I-section properties supplied by caller";
  return {
    ok: true,
    section: {
      fabrication: s.fabrication ?? "unspecified",
      designation: s.designation,
      source,
      a_in2: s.a_in2, d_in: s.d_in, bf_in: s.bf_in, tf_in: s.tf_in, tw_in: s.tw_in,
      h_in, kdes_in: s.kdes_in ?? null, bf_2tf, h_tw,
      ix_in4: s.ix_in4, iy_in4: s.iy_in4, rx_in, ry_in,
      sx_in3, sy_in3, zx_in3, zy_in3, j_in4: s.j_in4, cw_in6: s.cw_in6, rts_in, ho_in,
      hBasis,
      extraCitations: [{
        source: "design_criteria",
        code: "Section properties",
        edition: null,
        clause: s.designation,
        detail: source,
        text: `${s.designation} properties (${source})`,
      }],
    },
  };
}

/** Table B4.1. If fabrication is unknown use the more restrictive
 * limit, never infer the fabrication route from a user-editable label. */
function flangeLimit(sec: ResolvedWColumnSection, rootEFy: number, bending: boolean): number {
  const kc = Math.max(0.35, Math.min(0.76, 4 / Math.sqrt(sec.h_tw)));
  const rolled = (bending ? 1 : 0.56) * rootEFy;
  // Doubly symmetric I sections: FL = 0.70 Fy.
  const builtUp = (bending ? 0.95 * Math.sqrt(kc / 0.70) : 0.64 * Math.sqrt(kc)) * rootEFy;
  return sec.fabrication === "rolled" ? rolled : sec.fabrication === "built_up" ? builtUp : Math.min(rolled, builtUp);
}

/** Major-axis flexural strength per AISC 360-22 F2, F3, or F4, reusing `f2Ltb` / `f4Ltb` from `w-beam-strength.ts`. */
function computeMajorAxisFlexure(
  sec: ResolvedWColumnSection,
  basis: "LRFD" | "ASD",
  E: number,
  Fy: number,
  lbIn: number,
  Cb: number,
  demandKipFt: number,
): WColumnFlexureAxisResult {
  if (sec.sx_in3 === null || sec.zx_in3 === null || sec.rts_in === null) {
    throw new Error(`${sec.designation}: major-axis flexure requires Sx, Zx and rts.`);
  }
  const Sx = sec.sx_in3;
  const Zx = sec.zx_in3;
  const rootEFy = Math.sqrt(E / Fy);
  const lambdaPf = 0.38 * rootEFy;
  const lambdaRf = flangeLimit(sec, rootEFy, true);
  const lambdaPw = 3.76 * rootEFy;
  const lambdaRw = 5.70 * rootEFy;

  if (sec.h_tw > lambdaRw) {
    throw new Error(`${sec.designation}: web is slender in flexure (h/tw = ${sec.h_tw.toFixed(2)} > lambda_rw = ${lambdaRw.toFixed(2)}); AISC 360-22 Section F5 is outside this check.`);
  }
  const webClass: "compact" | "noncompact" = sec.h_tw <= lambdaPw ? "compact" : "noncompact";
  const flangeClass: FlexureElementClass = sec.bf_2tf <= lambdaPf ? "compact" : sec.bf_2tf <= lambdaRf ? "noncompact" : "slender";
  const checks: { limitState: string; clause: string; nominalKipFt: number }[] = [];

  let lpIn: number;
  let lrIn: number;
  if (webClass === "noncompact") {
    const hc = sec.h_in;
    const rt = sec.bf_in / Math.sqrt(12 * (1 + (hc * sec.tw_in) / (6 * sec.bf_in * sec.tf_in)));
    const Iyc = (sec.bf_in ** 3 * sec.tf_in) / 12;
    const ratio = Iyc / sec.iy_in4;
    const Mp = Math.min(Fy * Zx, 1.6 * Fy * Sx);
    const Myc = Fy * Sx;
    const Rpc = ratio <= 0.23
      ? 1.0
      : Math.min(Mp / Myc - (Mp / Myc - 1) * ((sec.h_tw - lambdaPw) / (lambdaRw - lambdaPw)), Mp / Myc);
    const yieldNom = Rpc * Myc;
    const FL = 0.7 * Fy;
    checks.push({ limitState: "compression flange yielding", clause: "F4.1, F4-1", nominalKipFt: yieldNom / 12 });
    const ltb = f4Ltb(E, Fy, Sx, Myc, Rpc, FL, rt, ratio > 0.23 ? sec.j_in4 : 0, sec.ho_in, lbIn, Cb);
    lpIn = ltb.Lp;
    lrIn = ltb.Lr;
    if (lbIn > lpIn) {
      checks.push({ limitState: "lateral-torsional buckling", clause: ltb.fcr === null ? "F4.2(b), F4-2" : "F4.2(c), F4-3", nominalKipFt: ltb.nominal / 12 });
    }
    if (flangeClass === "noncompact") {
      const flb = yieldNom - (yieldNom - FL * Sx) * ((sec.bf_2tf - lambdaPf) / (lambdaRf - lambdaPf));
      checks.push({ limitState: "compression-flange local buckling", clause: "F4.3, F4-13", nominalKipFt: flb / 12 });
    } else if (flangeClass === "slender") {
      const kc = Math.max(0.35, Math.min(0.76, 4 / Math.sqrt(sec.h_tw)));
      const flb = (0.9 * E * kc * Sx) / sec.bf_2tf ** 2;
      checks.push({ limitState: "compression-flange local buckling", clause: "F4.3, F4-14", nominalKipFt: flb / 12 });
    }
  } else {
    const Mp = Fy * Zx;
    checks.push({ limitState: "flexural yielding", clause: "F2.1, F2-1", nominalKipFt: Mp / 12 });
    const ltb = f2Ltb(E, Fy, Sx, Mp, sec.ry_in, sec.rts_in, sec.j_in4, sec.ho_in, lbIn, Cb);
    lpIn = ltb.Lp;
    lrIn = ltb.Lr;
    if (lbIn > lpIn) {
      checks.push({
        limitState: "lateral-torsional buckling",
        clause: ltb.fcr === null ? "F2.2(b), F2-2" : "F2.2(c), F2-3",
        nominalKipFt: ltb.nominal / 12,
      });
    }
    if (flangeClass === "noncompact") {
      const flb = Mp - (Mp - 0.7 * Fy * Sx) * ((sec.bf_2tf - lambdaPf) / (lambdaRf - lambdaPf));
      checks.push({ limitState: "compression-flange local buckling", clause: "F3.2(a), F3-1", nominalKipFt: flb / 12 });
    } else if (flangeClass === "slender") {
      const kc = Math.max(0.35, Math.min(0.76, 4 / Math.sqrt(sec.h_tw)));
      const flb = (0.9 * E * kc * Sx) / sec.bf_2tf ** 2;
      checks.push({ limitState: "compression-flange local buckling", clause: "F3.2(b), F3-2", nominalKipFt: flb / 12 });
    }
  }

  const governing = [...checks].sort((a, b) => a.nominalKipFt - b.nominalKipFt)[0];
  if (!governing) throw new CalcRangeError();
  const availableKipFt = available(governing.nominalKipFt, basis, PHI_B, OMEGA_B);
  if (!Number.isFinite(availableKipFt) || availableKipFt <= 0) throw new CalcRangeError();
  return {
    demandKipFt,
    nominalKipFt: governing.nominalKipFt,
    availableKipFt,
    utilization: demandKipFt / availableKipFt,
    governingLimitState: governing.limitState,
    clause: governing.clause,
    flangeClass,
    webClass,
    lpFt: lpIn / 12,
    lrFt: lrIn / 12,
  };
}

/** Minor-axis flexural strength per AISC 360-22 Section F6. */
function computeMinorAxisFlexure(
  sec: ResolvedWColumnSection,
  basis: "LRFD" | "ASD",
  E: number,
  Fy: number,
  demandKipFt: number,
): WColumnFlexureAxisResult {
  if (sec.sy_in3 === null || sec.zy_in3 === null) {
    throw new Error(`${sec.designation}: minor-axis flexure requires Sy and Zy.`);
  }
  const Sy = sec.sy_in3;
  const Zy = sec.zy_in3;
  const rootEFy = Math.sqrt(E / Fy);
  const lambdaPf = 0.38 * rootEFy;
  const lambdaRf = 1.0 * rootEFy;
  const flangeClass: FlexureElementClass = sec.bf_2tf <= lambdaPf ? "compact" : sec.bf_2tf <= lambdaRf ? "noncompact" : "slender";
  const Mpy = Math.min(Fy * Zy, 1.6 * Fy * Sy);

  let nominalKipIn = Mpy;
  let governingLimitState = "minor-axis flexural yielding";
  let clause = "F6.1, F6-1";

  if (flangeClass === "noncompact") {
    const flb = Mpy - (Mpy - 0.7 * Fy * Sy) * ((sec.bf_2tf - lambdaPf) / (lambdaRf - lambdaPf));
    if (flb < nominalKipIn) {
      nominalKipIn = flb;
      governingLimitState = "minor-axis flange local buckling";
      clause = "F6.2(a), F6-2";
    }
  } else if (flangeClass === "slender") {
    const fcr = (0.70 * E) / sec.bf_2tf ** 2;
    const flb = fcr * Sy;
    if (flb < nominalKipIn) {
      nominalKipIn = flb;
      governingLimitState = "minor-axis flange local buckling";
      clause = "F6.2(b), F6-3 & F6-4";
    }
  }

  const nominalKipFt = nominalKipIn / 12;
  const availableKipFt = available(nominalKipFt, basis, PHI_B, OMEGA_B);
  if (!Number.isFinite(availableKipFt) || availableKipFt <= 0) throw new CalcRangeError();
  return {
    demandKipFt,
    nominalKipFt,
    availableKipFt,
    utilization: demandKipFt / availableKipFt,
    governingLimitState,
    clause,
    flangeClass,
  };
}

/** Pure AISC 360-22 Chapter E + Chapter H1-1 calculation on parsed inputs. */
export function wColumnStrength(input: ParsedInput): { readonly section: ResolvedWColumnSection; readonly result: WColumnStrengthResult } {
  const resolved = resolveSectionFromInput(input);
  if (!resolved.ok) throw new Error(resolved.message);
  const sec = resolved.section;

  const E = input.e_ksi;
  const Fy = input.fy_ksi;
  const G = input.g_ksi ?? (E === DEFAULT_STEEL_E_KSI ? DEFAULT_STEEL_G_KSI : E / 2.6);

  // 1. Local stability limits for uniform compression (Table B4.1a, Cases 1, 2 & 5)
  const rootEFy = Math.sqrt(E / Fy);
  const lambdaRf = flangeLimit(sec, rootEFy, false);
  const lambdaRw = 1.49 * rootEFy;
  const flangeClass: CompressionElementClass = sec.bf_2tf <= lambdaRf ? "nonslender" : "slender";
  const webClass: CompressionElementClass = sec.h_tw <= lambdaRw ? "nonslender" : "slender";

  // 2. Effective slenderness & elastic flexural buckling (Section E3)
  const lcxIn = input.kx * input.lx_ft * 12;
  const lcyIn = input.ky * input.ly_ft * 12;
  const kz = input.kz ?? input.ky;
  const lzFt = input.lz_ft ?? input.ly_ft;
  const lczIn = kz * lzFt * 12;

  const lcRx = lcxIn / sec.rx_in;
  const lcRy = lcyIn / sec.ry_in;
  const maxSlenderness = Math.max(lcRx, lcRy);
  const slendernessOver200 = maxSlenderness > 200;

  const feXKsi = (Math.PI ** 2 * E) / (lcRx * lcRx);
  const feYKsi = (Math.PI ** 2 * E) / (lcRy * lcRy);

  // 3. Elastic torsional buckling (Section E4, Eq. E4-2)
  const feZKsi = ((Math.PI ** 2 * E * sec.cw_in6) / (lczIn * lczIn) + G * sec.j_in4) / (sec.ix_in4 + sec.iy_in4);

  let feKsi = feYKsi;
  let governingBucklingMode: BucklingMode = "weak_axis_y";
  if (feXKsi < feKsi) {
    feKsi = feXKsi;
    governingBucklingMode = "strong_axis_x";
  }
  if (feZKsi < feKsi) {
    feKsi = feZKsi;
    governingBucklingMode = "torsional_z";
  }

  // 4. Critical buckling stress Fcr (Eq. E3-2 / E3-3)
  const fyOverFe = Fy / feKsi;
  const bucklingRegime: BucklingRegime = fyOverFe <= 2.25 ? "inelastic" : "elastic";
  const fcrKsi = bucklingRegime === "inelastic" ? 0.658 ** fyOverFe * Fy : 0.877 * feKsi;

  // 5. Section E7 effective area for slender elements (Table E7.1, Eq. E7-2 through E7-5)
  const sqrtFyFcr = Math.sqrt(Fy / fcrKsi);
  const halfBf = sec.bf_in / 2;
  let befIn = halfBf;
  let felFlangeKsi: number | null = null;
  let flangeReduction = 0;
  if (flangeClass === "slender" && sec.bf_2tf > lambdaRf * sqrtFyFcr) {
    // Table E7.1: unstiffened elements c1 = 0.22, c2 = 1.49
    felFlangeKsi = (1.49 * (lambdaRf / sec.bf_2tf)) ** 2 * Fy;
    const ratioF = Math.sqrt(felFlangeKsi / fcrKsi);
    befIn = Math.min(halfBf, halfBf * (1 - 0.22 * ratioF) * ratioF);
    flangeReduction = 4 * (halfBf - befIn) * sec.tf_in;
  }

  let heIn = sec.h_in;
  let felWebKsi: number | null = null;
  let webReduction = 0;
  if (webClass === "slender" && sec.h_tw > lambdaRw * sqrtFyFcr) {
    // Table E7.1: stiffened elements (except HSS walls) c1 = 0.18, c2 = 1.31
    felWebKsi = (1.31 * (lambdaRw / sec.h_tw)) ** 2 * Fy;
    const ratioW = Math.sqrt(felWebKsi / fcrKsi);
    heIn = Math.min(sec.h_in, sec.h_in * (1 - 0.18 * ratioW) * ratioW);
    webReduction = (sec.h_in - heIn) * sec.tw_in;
  }

  const aeIn2 = sec.a_in2 - flangeReduction - webReduction;
  if (!Number.isFinite(aeIn2) || aeIn2 <= 0) {
    throw new Error(`${sec.designation}: Section E7 effective area Ae is non-positive (${aeIn2.toFixed(3)} in^2); check section dimensions.`);
  }
  const slenderApplied = flangeReduction > 0 || webReduction > 0;

  // 6. Nominal & available compressive strength (E3-1 / E7-1)
  const pnKip = fcrKsi * aeIn2;
  const pcKip = available(pnKip, input.design_basis, PHI_C, OMEGA_C);
  const axialRatio = input.pr_kip / pcKip;

  // 7. Optional combined axial compression + biaxial flexure (Section H1.1)
  const lbFt = input.lb_ft ?? input.ly_ft;
  const lbIn = lbFt * 12;
  const flexureX = input.mux_kip_ft > 0 ? computeMajorAxisFlexure(sec, input.design_basis, E, Fy, lbIn, input.cb, input.mux_kip_ft) : null;
  const flexureY = input.muy_kip_ft > 0 ? computeMinorAxisFlexure(sec, input.design_basis, E, Fy, input.muy_kip_ft) : null;

  let interactionEquation: InteractionEquation = "E1_pure_compression";
  let interactionDcr = axialRatio;
  if (flexureX !== null || flexureY !== null) {
    const mxRatio = flexureX?.utilization ?? 0;
    const myRatio = flexureY?.utilization ?? 0;
    if (axialRatio >= 0.2) {
      interactionEquation = "H1-1a";
      interactionDcr = axialRatio + (8 / 9) * (mxRatio + myRatio);
    } else {
      interactionEquation = "H1-1b";
      interactionDcr = axialRatio / 2 + (mxRatio + myRatio);
    }
  }

  if (![feXKsi, feYKsi, feZKsi, fcrKsi, pnKip, pcKip, axialRatio, interactionDcr].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new CalcRangeError();
  }

  return {
    section: sec,
    result: {
      mark: input.mark ?? sec.designation,
      designation: sec.designation,
      sectionSource: sec.source,
      designBasis: input.design_basis,
      fyKsi: Fy,
      eKsi: E,
      gKsi: G,
      lcRx,
      lcRy,
      maxSlenderness,
      slendernessOver200,
      feXKsi,
      feYKsi,
      feZKsi,
      feKsi,
      governingBucklingMode,
      fyOverFe,
      bucklingRegime,
      fcrKsi,
      localStability: {
        lambdaF: sec.bf_2tf,
        lambdaRf,
        flangeClass,
        lambdaW: sec.h_tw,
        lambdaRw,
        webClass,
        slenderApplied,
        befIn,
        heIn,
        aeIn2,
        agIn2: sec.a_in2,
        felFlangeKsi,
        felWebKsi,
      },
      pnKip,
      pcKip,
      prKip: input.pr_kip,
      axialRatio,
      flexureX,
      flexureY,
      interactionEquation,
      interactionDcr,
      passes: interactionDcr <= 1.0,
    },
  };
}

const CITE_B4 = aisc("Table B4.1a", "width-to-thickness limits for compression elements");
const CITE_E2 = aisc("Section E2", "effective slenderness Lc/r (User Note recommends Lc/r <= 200)");
const CITE_E3 = aisc("Section E3, Eq. E3-1 to E3-4", "flexural buckling of members without slender elements");
const CITE_E4 = aisc("Section E4, Eq. E4-2", "torsional buckling of doubly-symmetric compression members");
const CITE_E7 = aisc("Section E7, Table E7.1, Eq. E7-1 to E7-5", "members with slender elements in compression");
const CITE_F2 = aisc("Chapter F (F2–F4)", "major-axis flexural strength of doubly-symmetric I-shapes");
const CITE_F6 = aisc("Section F6", "minor-axis flexural strength of I-shapes");
const CITE_H1 = aisc("Section H1.1, Eq. H1-1a & H1-1b", "combined axial compression and flexure");

type Output = CalcOutput<WColumnStrengthResult>;

export function runWColumnStrength(input: ParsedInput): Output {
  const { section, result: r } = wColumnStrength(input);
  const secCites = section.extraCitations;
  const compFactorLabel = r.designBasis === "LRFD" ? "phi_c Pn" : "Pn / Omega_c";
  const flexXLabel = r.designBasis === "LRFD" ? "phi_b Mnx" : "Mnx / Omega_b";
  const flexYLabel = r.designBasis === "LRFD" ? "phi_b Mny" : "Mny / Omega_b";
  const compCites = r.localStability.slenderApplied ? [CITE_E3, CITE_E4, CITE_E7, ...secCites] : [CITE_E3, CITE_E4, ...secCites];

  const values: CalcValueRow[] = [
    { key: "designation", label: "Section designation", value: r.designation, unit: null, cite: secCites },
    { key: "design_basis", label: "Design basis", value: r.designBasis, unit: null, cite: [CITE_E3] },
    { key: "flange_class", label: "Flange compression class", value: r.localStability.flangeClass, unit: null, cite: [CITE_B4, ...secCites] },
    { key: "web_class", label: "Web compression class", value: r.localStability.webClass, unit: null, cite: [CITE_B4, ...secCites] },
    { key: "lc_rx", label: "Strong-axis slenderness (Lc/r)x", value: roundTo(r.lcRx, 2), unit: "1", cite: [CITE_E2, CITE_E3] },
    { key: "lc_ry", label: "Weak-axis slenderness (Lc/r)y", value: roundTo(r.lcRy, 2), unit: "1", cite: [CITE_E2, CITE_E3] },
    { key: "fe_x", label: "Elastic flexural buckling stress Fe,x", value: roundTo(r.feXKsi, 3), unit: "ksi", cite: [CITE_E3, ...secCites] },
    { key: "fe_y", label: "Elastic flexural buckling stress Fe,y", value: roundTo(r.feYKsi, 3), unit: "ksi", cite: [CITE_E3, ...secCites] },
    { key: "fe_z", label: "Elastic torsional buckling stress Fe,z", value: roundTo(r.feZKsi, 3), unit: "ksi", cite: [CITE_E4, ...secCites] },
    { key: "fe", label: "Governing elastic buckling stress Fe", value: roundTo(r.feKsi, 3), unit: "ksi", cite: [CITE_E3, CITE_E4] },
    { key: "governing_buckling_mode", label: "Governing buckling mode", value: r.governingBucklingMode, unit: null, cite: [CITE_E3, CITE_E4] },
    { key: "buckling_regime", label: "Buckling regime", value: r.bucklingRegime, unit: null, cite: [CITE_E3] },
    { key: "fcr", label: "Critical buckling stress Fcr", value: roundTo(r.fcrKsi, 3), unit: "ksi", cite: [CITE_E3] },
    { key: "ae", label: "Effective area Ae", value: roundTo(r.localStability.aeIn2, 3), unit: "in2", cite: r.localStability.slenderApplied ? [CITE_E7, ...secCites] : [CITE_B4, ...secCites] },
    { key: "pn", label: "Nominal compressive strength Pn", value: roundTo(r.pnKip, 2), unit: "kip", cite: compCites },
    { key: "pc", label: `Available compressive strength Pc (${compFactorLabel})`, value: roundTo(r.pcKip, 2), unit: "kip", cite: compCites },
    { key: "axial_ratio", label: "Axial demand / capacity (Pr / Pc)", value: roundTo(r.axialRatio, 4), unit: "ratio", cite: compCites },
    { key: "mcx", label: `Available major-axis flexural strength Mcx (${flexXLabel})`, value: r.flexureX ? roundTo(r.flexureX.availableKipFt, 2) : null, unit: r.flexureX ? "kip.ft" : null, cite: [CITE_F2, ...secCites] },
    { key: "mcy", label: `Available minor-axis flexural strength Mcy (${flexYLabel})`, value: r.flexureY ? roundTo(r.flexureY.availableKipFt, 2) : null, unit: r.flexureY ? "kip.ft" : null, cite: [CITE_F6, ...secCites] },
    { key: "interaction_equation", label: "Governing interaction equation", value: r.interactionEquation, unit: null, cite: r.interactionEquation === "E1_pure_compression" ? [CITE_E3] : [CITE_H1] },
    { key: "interaction_dcr", label: "Governing demand / capacity ratio", value: roundTo(r.interactionDcr, 4), unit: "ratio", cite: r.interactionEquation === "E1_pure_compression" ? compCites : [CITE_H1, ...compCites] },
    { key: "passes", label: "Column strength check passes", value: r.passes, unit: null, cite: r.interactionEquation === "E1_pure_compression" ? compCites : [CITE_H1, ...compCites] },
  ];

  const ls = r.localStability;
  const steps: CalcStepRow[] = [
    {
      label: "Local stability (Table B4.1a)",
      detail: `Fabrication: ${section.fabrication === "unspecified" ? "more restrictive of rolled and built-up" : section.fabrication}. Flange bf/(2tf) = ${roundTo(ls.lambdaF, 2)} vs lambda_rf = ${roundTo(ls.lambdaRf, 2)} (${ls.flangeClass}); web h/tw = ${roundTo(ls.lambdaW, 2)} (${section.hBasis}) vs lambda_rw = ${roundTo(ls.lambdaRw, 2)} (${ls.webClass}).`,
      cite: [CITE_B4, ...secCites],
    },
    {
      label: "Elastic buckling stresses (E3 & E4)",
      detail: `(Lc/r)x = ${roundTo(r.lcRx, 2)} -> Fe,x = ${roundTo(r.feXKsi, 2)} ksi; (Lc/r)y = ${roundTo(r.lcRy, 2)} -> Fe,y = ${roundTo(r.feYKsi, 2)} ksi; torsional Fe,z = ${roundTo(r.feZKsi, 2)} ksi. Governing: ${r.governingBucklingMode} (Fe = ${roundTo(r.feKsi, 3)} ksi).`,
      cite: [CITE_E3, CITE_E4],
    },
    {
      label: "Critical stress & compressive strength",
      detail: `Fy/Fe = ${roundTo(r.fyOverFe, 4)} (${r.bucklingRegime === "inelastic" ? "Eq. E3-2 inelastic" : "Eq. E3-3 elastic"}) -> Fcr = ${roundTo(r.fcrKsi, 3)} ksi. ${ls.slenderApplied ? `Section E7 effective area Ae = ${roundTo(ls.aeIn2, 3)} in2 (Ag = ${roundTo(ls.agIn2, 3)} in2)` : `Nonslender / unreduced area Ae = Ag = ${roundTo(ls.aeIn2, 3)} in2`}. Pn = ${roundTo(r.pnKip, 2)} kip; Pc (${compFactorLabel}) = ${roundTo(r.pcKip, 2)} kip; Pr/Pc = ${roundTo(r.axialRatio, 4)}.`,
      cite: compCites,
    },
  ];
  if (r.flexureX) {
    steps.push({
      label: "Major-axis flexure (Chapter F)",
      detail: `AISC ${r.flexureX.clause} (${r.flexureX.governingLimitState}): Mnx = ${roundTo(r.flexureX.nominalKipFt, 2)} kip-ft, Mcx = ${roundTo(r.flexureX.availableKipFt, 2)} kip-ft; Mrx/Mcx = ${roundTo(r.flexureX.utilization, 4)} (Lp = ${roundTo(r.flexureX.lpFt ?? 0, 2)} ft, Lr = ${roundTo(r.flexureX.lrFt ?? 0, 2)} ft, Cb = ${input.cb}).`,
      cite: [CITE_F2],
    });
  }
  if (r.flexureY) {
    steps.push({
      label: "Minor-axis flexure (Section F6)",
      detail: `AISC ${r.flexureY.clause} (${r.flexureY.governingLimitState}): Mny = ${roundTo(r.flexureY.nominalKipFt, 2)} kip-ft, Mcy = ${roundTo(r.flexureY.availableKipFt, 2)} kip-ft; Mry/Mcy = ${roundTo(r.flexureY.utilization, 4)}.`,
      cite: [CITE_F6],
    });
  }
  if (r.interactionEquation !== "E1_pure_compression") {
    steps.push({
      label: `Combined axial + flexure (${r.interactionEquation})`,
      detail: r.interactionEquation === "H1-1a"
        ? `Pr/Pc = ${roundTo(r.axialRatio, 4)} >= 0.2 -> Eq. H1-1a: ${roundTo(r.axialRatio, 4)} + (8/9)*(${roundTo(r.flexureX?.utilization ?? 0, 4)} + ${roundTo(r.flexureY?.utilization ?? 0, 4)}) = ${roundTo(r.interactionDcr, 4)} (${r.passes ? "PASS" : "FAIL"}).`
        : `Pr/Pc = ${roundTo(r.axialRatio, 4)} < 0.2 -> Eq. H1-1b: ${roundTo(r.axialRatio, 4)}/2 + (${roundTo(r.flexureX?.utilization ?? 0, 4)} + ${roundTo(r.flexureY?.utilization ?? 0, 4)}) = ${roundTo(r.interactionDcr, 4)} (${r.passes ? "PASS" : "FAIL"}).`,
      cite: [CITE_H1],
    });
  }

  const issues: CalcIssueRow[] = [];
  if (r.slendernessOver200) {
    issues.push({
      severity: "warning",
      message: `Maximum effective slenderness Lc/r = ${roundTo(r.maxSlenderness, 1)} exceeds 200 (AISC 360-22 Section E2 User Note recommends Lc/r <= 200 for compression members).`,
      cite: [CITE_E2],
    });
  }
  if (ls.slenderApplied) {
    issues.push({
      severity: "info",
      message: `Slender compression element reduction applied per AISC 360-22 Section E7: Ae = ${roundTo(ls.aeIn2, 3)} in2 (${roundTo((ls.aeIn2 / ls.agIn2) * 100, 1)}% of Ag = ${roundTo(ls.agIn2, 3)} in2).`,
      cite: [CITE_E7],
    });
  }
  if (!r.passes) {
    issues.push({
      severity: "error",
      message: `${r.mark} (${r.designation}) exceeds available strength: ${r.interactionEquation} DCR = ${roundTo(r.interactionDcr, 4)} > 1.0000.`,
      cite: r.interactionEquation === "E1_pure_compression" ? compCites : [CITE_H1],
    });
  }
  issues.push({ severity: "info", message: W_COLUMN_SECOND_ORDER_NOTE, cite: [CITE_H1] });
  issues.push({ severity: "info", message: W_COLUMN_SCOPE_NOTE, cite: [] });

  return { values, steps, issues, detail: r };
}

export const W_COLUMN_EXAMPLE: WColumnStrengthInput = {
  mark: "C-1",
  design_basis: "LRFD",
  section: {
    designation: "W14X90",
    fabrication: "rolled",
    source: "Example W14x90 section properties (verify against AISC Manual 16th Ed., Table 1-1)",
    a_in2: 26.5,
    d_in: 14.0,
    bf_in: 14.5,
    tf_in: 0.71,
    tw_in: 0.44,
    bf_2tf: 10.2,
    h_tw: 25.9,
    ix_in4: 999,
    iy_in4: 362,
    rx_in: 6.14,
    ry_in: 3.7,
    sx_in3: 143,
    sy_in3: 49.9,
    zx_in3: 157,
    zy_in3: 75.6,
    j_in4: 4.06,
    cw_in6: 16000,
    rts_in: 4.11,
    ho_in: 13.3,
  },
  fy_ksi: 50,
  e_ksi: 29000,
  lx_ft: 14,
  ly_ft: 14,
  kx: 1.0,
  ky: 1.0,
  pr_kip: 400,
  mux_kip_ft: 200,
  muy_kip_ft: 50,
  cb: 1.0,
};

export const W_COLUMN_STRENGTH_CALC = defineCalc({
  id: W_COLUMN_STRENGTH_CALC_ID,
  version: W_COLUMN_STRENGTH_CALC_VERSION,
  domain: "struct",
  title: "Wide-flange steel column compression & combined axial-flexure (AISC 360-22 Ch. E & H1-1)",
  summary:
    "AISC 360-22 wide-flange steel column compression (Table B4.1a local stability, Sections E3 flexural buckling, E4 torsional buckling, E7 slender-element reduction) and optional combined axial + biaxial flexure interaction (Eq. H1-1a / H1-1b with Ch. F flexural strengths) in LRFD or ASD.",
  codeFamily: null,
  needsModel: false,
  input: wColumnStrengthInputSchema,
  example: W_COLUMN_EXAMPLE,
  references: W_COLUMN_REFERENCES,
  run: (input) => runWColumnStrength(input),
});
