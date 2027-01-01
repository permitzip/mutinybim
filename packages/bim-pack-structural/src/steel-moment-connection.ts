// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { CalcRangeError, roundTo, type CalcCitation, type CalcIssueRow, type CalcStepRow, type CalcValueRow } from "./calc-inputs";
import { STEEL_MOMENT_CONNECTION_CALC_ID, STEEL_MOMENT_CONNECTION_CALC_VERSION } from "./steel-moment-connection-id";
import { STEEL_MOMENT_CONNECTION_REFERENCES } from "./steel-moment-connection-references";
import { lookupTableSchema } from "@permitzip/bim-kernel/policy";
import { steelCatalogueFromLookupTable } from "./steel-catalogue/lookup-table";
import { lookupSteelWShape, verifiedConnectionShape, type SteelWShape } from "./steel-w-shapes";

/**
 * `struct.steel_moment_connection`: AISC 360-22 Chapter J10 (LRFD) welded-flange
 * steel beam-to-column moment connection check.
 *
 * Evaluates all five AISC 360-22 Section J10 concentrated-force and panel-zone
 * limit states on a rolled W-shape column receiving one or two rolled W-shape
 * beams, plus transverse continuity plate and web doubler plate sizing and
 * verification per Section J10.8 and Table B4.1a:
 *
 *   1. Flange Local Bending      (J10.1, Eq. J10-1,   phi = 0.90)
 *   2. Web Local Yielding        (J10.2, Eq. J10-2/3, phi = 1.00)
 *   3. Web Local Crippling       (J10.3, Eq. J10-4/5, phi = 0.75)
 *   4. Web Compression Buckling  (J10.5, Eq. J10-8,   phi = 0.90, two-sided)
 *   5. Web Panel-Zone Shear      (J10.6, Eq. J10-9..12, phi = 0.90)
 *
 * Supports optional capacity-design demand (`use_beam_plastic_moment` with
 * optional `ry` per AISC 358/341), distance-to-member-end reductions
 * (`at_column_top` or explicit `distance_to_end_in`), elastic vs. inelastic
 * panel-zone capacity (`panel_zone_inelastic`), column axial load reduction
 * (`pu_column_kip`), and verification of caller-supplied continuity plates
 * and web doubler plates.
 */

export { STEEL_MOMENT_CONNECTION_CALC_ID, STEEL_MOMENT_CONNECTION_CALC_VERSION } from "./steel-moment-connection-id";

const aisc = (clause: string, detail: string): CalcCitation => ({
  source: "code",
  code: "AISC 360",
  edition: "2022",
  clause,
  detail,
  text: `ANSI/AISC 360-22 ${clause}: ${detail}`,
});

export const AISC_J10_CITES = Object.freeze({
  flangeForce: aisc("Chapter J10", "Beam flange force Puf = Mu / (db - tfb) and column story shear Vc = Sum(Mu) / H"),
  beamFlexure: aisc("F2 / AISC 358", "Beam plastic flexural strength phi_b*Mp = 0.90*Fyb*Zxb and CJP flange weld demand"),
  j10_1: aisc("J10.1, Eq. J10-1", "Flange local bending Rn = 6.25*Fyc*tfc^2 (halved within 10*tfc of end; phi = 0.90)"),
  j10_2: aisc("J10.2, Eq. J10-2 / J10-3", "Web local yielding Rn = Fyc*twc*(5*kdes + lb) interior or Fyc*twc*(2.5*kdes + lb) within dc of end (phi = 1.00)"),
  j10_3: aisc("J10.3, Eq. J10-4 / J10-5", "Web local crippling interior (>= dc/2) or near end (< dc/2, lb/dc <= 0.2 or > 0.2; phi = 0.75)"),
  j10_5: aisc("J10.5, Eq. J10-8", "Web compression buckling Rn = 24*twc^3*sqrt(E*Fyc)/hc for opposing compression forces (halved within dc/2 of end; phi = 0.90)"),
  j10_6: aisc("J10.6, Eq. J10-9 to J10-12", "Web panel-zone shear (elastic J10-9/10 or inelastic J10-11/12 with Pr/Pc axial reduction; phi = 0.90)"),
  j10_8: aisc("J10.8 / Table B4.1a", "Transverse continuity plate and web doubler plate sizing, minimum thickness, and width-to-thickness limit bs/ts <= 0.56*sqrt(E/Fyst)"),
  sections: {
    source: "method" as const,
    code: "AISC Steel Construction Manual",
    edition: "16th",
    clause: "Table 1-1",
    detail: "Rolled W-shape dimensions and properties",
    text: "AISC Steel Construction Manual, 16th Ed., Table 1-1 (rolled W-shape dimensions)",
  },
});

export const STEEL_MOMENT_CONNECTION_SCOPE_NOTE =
  "Checks AISC 360-22 J10.1, J10.2, J10.3, J10.5, J10.6 and J10.8 plate proportions (LRFD). J10.5 reinforcement must extend the full web depth. Verify the shop clip and bearing contact. Check beam flange plates and welds, beam web shear connection, continuity plate weld sizing, doubler plate weld/plug-weld spacing, beam-to-column weak-axis framing, and full AISC 341/358 seismic detailing separately.";

function sections(i: { beam_section: string; column_section: string; catalogue?: z.output<typeof lookupTableSchema> }) {
  if (i.catalogue === undefined) {
    return { beam: lookupSteelWShape(i.beam_section), column: lookupSteelWShape(i.column_section) };
  }
  try {
    const catalogue = steelCatalogueFromLookupTable(i.catalogue);
    return {
      beam: verifiedConnectionShape(catalogue, i.beam_section),
      column: verifiedConnectionShape(catalogue, i.column_section),
    };
  } catch {
    return { beam: null, column: null };
  }
}

export const steelMomentConnectionInputSchema = z
  .object({
    /** Optional connection mark or grid label (e.g. "MC-1", "Grid B-2"). */
    mark: z.string().trim().min(1).max(80).optional(),
    /** Explicit project SteelCatalogue, requiring property-level verification on both rows. */
    catalogue: lookupTableSchema.optional(),
    /** Clip at each web/flange corner, measured along flange. Must clear the root. */
    continuity_clip_in: z.number().finite().positive().max(20).optional(),
    /** Rolled W-shape beam designation (e.g. "W18X50", "W24X76"). */
    beam_section: z.string().trim().min(2, "Give a rolled W-shape beam section (e.g. W18X50)").max(40),
    /** Rolled W-shape column designation (e.g. "W14X132", "W14X61"). */
    column_section: z.string().trim().min(2, "Give a rolled W-shape column section (e.g. W14X132)").max(40),
    /** Beam steel specified minimum yield stress Fyb, ksi (default 50 ksi). */
    fy_beam_ksi: z.number().finite().positive().max(120).default(50),
    /** Column steel specified minimum yield stress Fyc, ksi (default 50 ksi). */
    fy_column_ksi: z.number().finite().positive().max(120).default(50),
    /** Steel modulus of elasticity E, ksi (default 29,000 ksi per AISC 360-22). */
    e_ksi: z.number().finite().min(25000).max(35000).default(29000),
    /** Exterior or interior column location. */
    column_location: z.enum(["interior", "exterior"]).default("exterior"),
    /** Beam framing on one side or both opposing flanges of the column. */
    beam_side: z.enum(["one_sided", "two_sided"]).default("one_sided"),
    /** True when the beam frames near the top/end of the column (applies J10 end-distance reductions). */
    at_column_top: z.boolean().default(false),
    /** Optional explicit distance from column end to concentrated flange force, in. Overrides at_column_top when given. */
    distance_to_end_in: z.number().finite().min(0).max(500).optional(),
    /** Column story height H between inflection points for column shear Vc = Sum(Mu) / H, ft. */
    story_height_ft: z.number().finite().positive().max(200),
    /** Factored column axial compression Pr = Pu_col, kip (default 0). Used in J10.6 axial reduction. */
    pu_column_kip: z.number().finite().min(0).max(1e6).default(0),
    /** Primary beam factored moment Mu1 at column face, kip-ft. Required unless use_beam_plastic_moment is true. */
    mu_kip_ft: z.number().finite().positive().max(1e6).optional(),
    /** Opposing beam factored moment Mu2 for two-sided connections, kip-ft (defaults to Mu1 when two_sided and omitted). */
    mu2_kip_ft: z.number().finite().min(0).max(1e6).optional(),
    /** Compute demand from beam plastic moment: Fyb*Zxb (if ry omitted) or 1.1*Ry*Fyb*Zxb (if ry provided). */
    use_beam_plastic_moment: z.boolean().default(false),
    /** Expected yield stress ratio Ry (e.g. 1.1 for A992 per AISC 341 Table A3.1). Used with use_beam_plastic_moment. */
    ry: z.number().finite().min(1.0).max(2.0).optional(),
    /** Optional reinforcing fillet weld leg size added to beam flange thickness (lb = tfb + 2*w), in. */
    weld_leg_in: z.number().finite().min(0).max(4).optional(),
    /** Optional explicit bearing length lb, in. Cannot be combined with weld_leg_in. */
    bearing_length_in: z.number().finite().positive().max(48).optional(),
    /** True when panel-zone deformation is considered in frame stability (AISC Eq. J10-11/12); false for elastic (Eq. J10-9/10). */
    panel_zone_inelastic: z.boolean().default(false),
    /** Optional caller-supplied thickness of each full-width transverse continuity plate (pair), in. */
    continuity_plate_thickness_in: z.number().finite().positive().max(6).optional(),
    /** Optional continuity plate yield stress Fyst, ksi (defaults to fy_column_ksi). */
    continuity_plate_fy_ksi: z.number().finite().positive().max(120).optional(),
    /** Thickness of one full-depth web doubler plate (do not sum independent plates), in. */
    doubler_plate_thickness_in: z.number().finite().positive().max(6).optional(),
    /** Optional web doubler plate yield stress Fydp, ksi (defaults to fy_column_ksi). */
    doubler_plate_fy_ksi: z.number().finite().positive().max(120).optional(),
  })
  .strict()
  .superRefine((i, ctx) => {
    const { beam, column } = sections(i);
    if (i.catalogue && (!beam || !column)) {
      ctx.addIssue({ code: "custom", path: ["catalogue"], message: "Give verified rolled W properties for both members, including kdes. The project table cannot fall back to stock shapes." });
      return;
    }
    if (column && i.continuity_clip_in !== undefined &&
        (i.continuity_clip_in < column.kdes - column.tf - 1e-9 || i.continuity_clip_in >= (column.bf - column.tw) / 2)) {
      ctx.addIssue({ code: "custom", path: ["continuity_clip_in"], message: "Clip must clear the column root and leave positive bearing width." });
    }
    if (!beam) {
      ctx.addIssue({ code: "custom", path: ["beam_section"], message: `Unknown rolled W-shape beam_section "${i.beam_section}". Use a standard AISC W-shape (e.g. W18X50, W21X62, W24X76).` });
    }
    if (!column) {
      ctx.addIssue({ code: "custom", path: ["column_section"], message: `Unknown rolled W-shape column_section "${i.column_section}". Use a standard AISC W-shape (e.g. W14X61, W14X90, W14X132).` });
    }
    if (i.beam_side === "two_sided" && i.column_location === "exterior") {
      ctx.addIssue({ code: "custom", path: ["beam_side"], message: `beam_side "two_sided" requires column_location "interior" (an exterior column frames on one side).` });
    }
    if (i.beam_side === "one_sided" && i.mu2_kip_ft !== undefined && i.mu2_kip_ft > 0) {
      ctx.addIssue({ code: "custom", path: ["mu2_kip_ft"], message: `mu2_kip_ft applies only when beam_side is "two_sided".` });
    }
    if (i.use_beam_plastic_moment && i.mu_kip_ft !== undefined) {
      ctx.addIssue({ code: "custom", path: ["mu_kip_ft"], message: `Give either mu_kip_ft or use_beam_plastic_moment: true, not both.` });
    }
    if (!i.use_beam_plastic_moment && i.mu_kip_ft === undefined) {
      ctx.addIssue({ code: "custom", path: ["mu_kip_ft"], message: `Give factored beam moment mu_kip_ft (kip-ft), or set use_beam_plastic_moment: true.` });
    }
    if (!i.use_beam_plastic_moment && i.ry !== undefined) {
      ctx.addIssue({ code: "custom", path: ["ry"], message: `ry applies only when use_beam_plastic_moment is true.` });
    }
    if (i.weld_leg_in !== undefined && i.bearing_length_in !== undefined) {
      ctx.addIssue({ code: "custom", path: ["bearing_length_in"], message: `Give either weld_leg_in or bearing_length_in, not both.` });
    }
  });

export type SteelMomentConnectionInput = z.input<typeof steelMomentConnectionInputSchema>;
type ParsedInput = z.output<typeof steelMomentConnectionInputSchema>;

export interface MomentConnectionLimitCheck {
  readonly id: "j10_1" | "j10_2" | "j10_3" | "j10_5" | "j10_6";
  readonly name: string;
  readonly clause: string;
  readonly equation: string;
  readonly phi: number;
  readonly applicable: boolean;
  readonly endReduced: boolean;
  readonly demandKip: number;
  readonly nominalRnKip: number;
  readonly phiRnKip: number;
  readonly bareDcr: number;
  readonly barePass: boolean;
  readonly effectivePhiRnKip: number;
  readonly effectiveDcr: number;
  readonly effectivePass: boolean;
  readonly status: "PASS" | "FAIL" | "N/A";
  readonly note: string;
}

export interface ContinuityPlateSummary {
  readonly required: boolean;
  readonly tensionRequired: boolean;
  readonly compressionRequired: boolean;
  readonly governingDeficitKip: number;
  readonly fyKsi: number;
  readonly widthPerSideIn: number;
  readonly contactWidthIn: number;
  readonly requiredAreaIn2: number;
  readonly slendernessLimit: number;
  readonly minThicknessIn: number;
  readonly providedThicknessIn: number | null;
  readonly providedWidthToThickness: number | null;
  readonly slendernessOk: boolean | null;
  readonly minThicknessOk: boolean | null;
  readonly addedCapacityKip: number;
  readonly status: "NOT_REQUIRED" | "REQUIRED_NOT_PROVIDED" | "PASS" | "FAIL";
}

export interface DoublerPlateSummary {
  readonly required: boolean;
  readonly deficitKip: number;
  readonly fyKsi: number;
  readonly axialFactor: number;
  readonly shearBucklingFactor: number;
  readonly minThicknessIn: number;
  readonly providedThicknessIn: number | null;
  readonly addedCapacityKip: number;
  readonly status: "NOT_REQUIRED" | "REQUIRED_NOT_PROVIDED" | "PASS" | "FAIL";
}

export interface SteelMomentConnectionResult {
  readonly beam: SteelWShape;
  readonly column: SteelWShape;
  readonly columnLocation: "interior" | "exterior";
  readonly beamSide: "one_sided" | "two_sided";
  readonly atColumnTop: boolean;
  readonly distanceToEndIn: number | null;
  readonly bearingLengthIn: number;
  readonly clearWebHeightHcIn: number;
  readonly fyBeamKsi: number;
  readonly fyColumnKsi: number;
  readonly eKsi: number;
  readonly storyHeightFt: number;
  readonly puColumnKip: number;
  readonly columnPyKip: number;
  readonly axialRatioPrOverPc: number;
  readonly momentBasis: string;
  readonly mu1KipFt: number;
  readonly mu2KipFt: number;
  readonly beamPhiMpKipFt: number;
  readonly beamFlexuralDcr: number;
  readonly flangeForce1Kip: number;
  readonly flangeForce2Kip: number;
  readonly flangeForceKip: number;
  readonly columnShearKip: number;
  readonly panelZoneShearKip: number;
  readonly panelZoneInelastic: boolean;
  readonly checks: {
    readonly j10_1: MomentConnectionLimitCheck;
    readonly j10_2: MomentConnectionLimitCheck;
    readonly j10_3: MomentConnectionLimitCheck;
    readonly j10_5: MomentConnectionLimitCheck;
    readonly j10_6: MomentConnectionLimitCheck;
  };
  readonly continuityPlate: ContinuityPlateSummary;
  readonly doublerPlate: DoublerPlateSummary;
  readonly governingDcr: number;
  readonly governingLimitState: string;
  readonly overallStatus: "PASS" | "FAIL";
}

/** Core AISC 360-22 Chapter J10 (LRFD) calculation on validated inputs. */
export function steelMomentConnection(i: ParsedInput): SteelMomentConnectionResult {
  const { beam, column } = sections(i);
  if (!beam || !column) throw new CalcRangeError();

  const E = i.e_ksi;
  const Fyb = i.fy_beam_ksi;
  const Fyc = i.fy_column_ksi;
  const leverArmIn = beam.d - beam.tf;
  const hc = column.d - 2 * column.kdes;
  if (!(leverArmIn > 0 && hc > 0)) throw new CalcRangeError();

  const lb = i.bearing_length_in ?? (beam.tf + 2 * (i.weld_leg_in ?? 0));

  // Beam moments and flange forces
  const beamMpKipFt = (Fyb * beam.Zx) / 12;
  const beamPhiMpKipFt = 0.9 * beamMpKipFt;
  let mu1KipFt: number;
  let momentBasis: string;
  if (i.use_beam_plastic_moment) {
    if (i.ry !== undefined) {
      mu1KipFt = 1.1 * i.ry * beamMpKipFt;
      momentBasis = `1.1 * Ry * Fyb * Zxb (Ry = ${i.ry})`;
    } else {
      mu1KipFt = beamMpKipFt;
      momentBasis = "Fyb * Zxb (beam plastic moment)";
    }
  } else {
    if (i.mu_kip_ft === undefined) throw new CalcRangeError();
    mu1KipFt = i.mu_kip_ft;
    momentBasis = "Given factored moment Mu";
  }
  const mu2KipFt = i.beam_side === "two_sided" ? (i.mu2_kip_ft ?? mu1KipFt) : 0;

  const flangeForce1Kip = (12 * mu1KipFt) / leverArmIn;
  const flangeForce2Kip = (12 * mu2KipFt) / leverArmIn;
  const flangeForceKip = Math.max(flangeForce1Kip, flangeForce2Kip);
  const columnShearKip = (mu1KipFt + mu2KipFt) / i.story_height_ft;
  const panelZoneShearKip = Math.max(0, flangeForce1Kip + flangeForce2Kip - columnShearKip);
  const beamFlexuralDcr = Math.max(mu1KipFt, mu2KipFt) / beamPhiMpKipFt;

  // End-distance evaluation per AISC 360-22 J10.1, J10.2, J10.3, J10.5
  const dist = i.distance_to_end_in;
  const endJ10_1 = dist !== undefined ? dist < 10 * column.tf : i.at_column_top;
  const endJ10_2 = dist !== undefined ? dist <= column.d : i.at_column_top;
  const endJ10_3 = dist !== undefined ? dist < column.d / 2 : i.at_column_top;
  const endJ10_5 = dist !== undefined ? dist < column.d / 2 : i.at_column_top;

  // 1. Flange Local Bending (J10.1, Eq. J10-1, phi = 0.90)
  const j10_1Applicable = beam.bf >= 0.15 * column.bf;
  const j10_1RnBase = 6.25 * Fyc * column.tf * column.tf;
  const j10_1Rn = endJ10_1 ? 0.5 * j10_1RnBase : j10_1RnBase;
  const j10_1PhiRn = 0.9 * j10_1Rn;
  const j10_1BareDcr = j10_1Applicable ? flangeForceKip / j10_1PhiRn : 0;
  const j10_1BarePass = !j10_1Applicable || flangeForceKip <= j10_1PhiRn;

  // 2. Web Local Yielding (J10.2, Eq. J10-2 / J10-3, phi = 1.00)
  const j10_2Eq = endJ10_2 ? "Eq. J10-3" : "Eq. J10-2";
  const j10_2Rn = Fyc * column.tw * ((endJ10_2 ? 2.5 : 5.0) * column.kdes + lb);
  const j10_2PhiRn = 1.0 * j10_2Rn;
  const j10_2BareDcr = flangeForceKip / j10_2PhiRn;
  const j10_2BarePass = flangeForceKip <= j10_2PhiRn;

  // 3. Web Local Crippling (J10.3, Eq. J10-4 / J10-5a / J10-5b, phi = 0.75)
  const lbOverDc = lb / column.d;
  const twOverTf15 = (column.tw / column.tf) ** 1.5;
  const rootTerm = Math.sqrt((E * Fyc * column.tf) / column.tw);
  let j10_3Eq: string;
  let j10_3Rn: number;
  if (!endJ10_3) {
    j10_3Eq = "Eq. J10-4";
    j10_3Rn = 0.8 * column.tw * column.tw * (1 + 3 * lbOverDc * twOverTf15) * rootTerm;
  } else if (lbOverDc <= 0.2) {
    j10_3Eq = "Eq. J10-5a";
    j10_3Rn = 0.4 * column.tw * column.tw * (1 + 3 * lbOverDc * twOverTf15) * rootTerm;
  } else {
    j10_3Eq = "Eq. J10-5b";
    j10_3Rn = 0.4 * column.tw * column.tw * (1 + (4 * lbOverDc - 0.2) * twOverTf15) * rootTerm;
  }
  const j10_3PhiRn = 0.75 * j10_3Rn;
  const j10_3BareDcr = flangeForceKip / j10_3PhiRn;
  const j10_3BarePass = flangeForceKip <= j10_3PhiRn;

  // 4. Web Compression Buckling (J10.5, Eq. J10-8, phi = 0.90, opposing two-sided compression)
  const j10_5Applicable = i.beam_side === "two_sided" && flangeForce2Kip > 0;
  const j10_5RnBase = (24 * column.tw ** 3 * Math.sqrt(E * Fyc)) / hc;
  const j10_5Rn = endJ10_5 ? 0.5 * j10_5RnBase : j10_5RnBase;
  const j10_5PhiRn = 0.9 * j10_5Rn;
  const j10_5Demand = j10_5Applicable ? flangeForceKip : 0;
  const j10_5BareDcr = j10_5Applicable ? j10_5Demand / j10_5PhiRn : 0;
  const j10_5BarePass = !j10_5Applicable || j10_5Demand <= j10_5PhiRn;

  // 5. Web Panel-Zone Shear (J10.6, Eq. J10-9..J10-12, phi = 0.90)
  const columnPyKip = Fyc * column.A;
  const axialRatio = i.pu_column_kip / columnPyKip;
  const flangeContribution = 1 + (3 * column.bf * column.tf * column.tf) / (beam.d * column.d * column.tw);
  let j10_6Eq: string;
  let axialFactor: number;
  let j10_6Rn: number;
  if (!i.panel_zone_inelastic) {
    if (axialRatio <= 0.4) {
      j10_6Eq = "Eq. J10-9";
      axialFactor = 1.0;
    } else {
      j10_6Eq = "Eq. J10-10";
      axialFactor = Math.max(0, 1.4 - axialRatio);
    }
    j10_6Rn = 0.6 * Fyc * column.d * column.tw * axialFactor;
  } else {
    if (axialRatio <= 0.75) {
      j10_6Eq = "Eq. J10-11";
      axialFactor = 1.0;
    } else {
      j10_6Eq = "Eq. J10-12";
      axialFactor = Math.max(0, 1.9 - 1.2 * axialRatio);
    }
    j10_6Rn = 0.6 * Fyc * column.d * column.tw * flangeContribution * axialFactor;
  }
  const j10_6PhiRn = 0.9 * j10_6Rn;
  const j10_6BareDcr = j10_6PhiRn > 0 ? panelZoneShearKip / j10_6PhiRn : Number.POSITIVE_INFINITY;
  const j10_6BarePass = panelZoneShearKip <= j10_6PhiRn;

  // Continuity Plate Sizing & Verification (AISC J10.8 & Table B4.1a)
  const tensionDeficit = Math.max(0, j10_1Applicable ? flangeForceKip - j10_1PhiRn : 0, flangeForceKip - j10_2PhiRn);
  const compressionDeficit = Math.max(
    0,
    flangeForceKip - j10_2PhiRn,
    flangeForceKip - j10_3PhiRn,
    j10_5Applicable ? j10_5Demand - j10_5PhiRn : 0,
  );
  const tensionRequired = tensionDeficit > 0;
  const compressionRequired = compressionDeficit > 0;
  const continuityRequired = tensionRequired || compressionRequired;
  const governingStiffDeficit = Math.max(tensionDeficit, compressionDeficit);
  const fyst = i.continuity_plate_fy_ksi ?? Fyc;
  const bs = (column.bf - column.tw) / 2;
  if (!(bs > 0)) throw new CalcRangeError();
  // Deduct the corner cutout from flange contact, not the projecting
  // width used to check local buckling. Verify the actual shop clip.
  const contactWidthIn = bs - (i.continuity_clip_in ?? (column.kdes - column.tf));
  if (!(contactWidthIn > 0)) throw new CalcRangeError();
  const slendernessLimit = 0.56 * Math.sqrt(E / fyst);
  const requiredStiffArea = continuityRequired ? governingStiffDeficit / (0.9 * fyst) : 0;
  const minContinuityThickness = continuityRequired
    ? Math.max(beam.tf / 2, bs / 16, bs / slendernessLimit, requiredStiffArea / (2 * contactWidthIn))
    : 0;

  const providedCpT = i.continuity_plate_thickness_in ?? null;
  const cpAddedCap = providedCpT !== null ? 0.9 * fyst * (2 * contactWidthIn * providedCpT) : 0;
  const cpWidthToThickness = providedCpT !== null ? bs / providedCpT : null;
  const cpSlendernessOk = cpWidthToThickness !== null ? cpWidthToThickness <= slendernessLimit : null;
  const cpMinThickOk = providedCpT !== null ? providedCpT >= minContinuityThickness - 1e-9 : null;
  let cpStatus: ContinuityPlateSummary["status"];
  if (!continuityRequired && providedCpT === null) {
    cpStatus = "NOT_REQUIRED";
  } else if (continuityRequired && providedCpT === null) {
    cpStatus = "REQUIRED_NOT_PROVIDED";
  } else {
    cpStatus = cpSlendernessOk && cpMinThickOk ? "PASS" : "FAIL";
  }

  // Doubler Plate Sizing & Verification (AISC J10.6 / J10.8)
  const doublerRequired = !j10_6BarePass;
  const doublerDeficit = Math.max(0, panelZoneShearKip - j10_6PhiRn);
  const fydp = i.doubler_plate_fy_ksi ?? Fyc;
  const doublerRate = 0.9 * 0.6 * fydp * column.d * axialFactor;
  // G2.1, unstiffened plate shear buckling, kv = 5.34. No credit
  // for transverse restraint from the backing web or tension field action.
  // Cv1 = min(1, t/t0). Invert the reduced capacity when t < t0.
  const t0 = hc / (1.10 * Math.sqrt(5.34 * E / fydp));
  const yieldThickness = doublerRequired
    ? (doublerRate > 0 ? doublerDeficit / doublerRate : Number.POSITIVE_INFINITY) : 0;
  const minDoublerThickness = Math.max(yieldThickness, Math.sqrt(t0 * yieldThickness));
  const providedDpT = i.doubler_plate_thickness_in ?? null;
  const shearBucklingFactor = providedDpT === null ? 0 : Math.min(1, providedDpT / t0);
  const dpAddedCap = providedDpT !== null ? doublerRate * providedDpT * shearBucklingFactor : 0;
  let dpStatus: DoublerPlateSummary["status"];
  if (!doublerRequired && providedDpT === null) {
    dpStatus = "NOT_REQUIRED";
  } else if (doublerRequired && providedDpT === null) {
    dpStatus = "REQUIRED_NOT_PROVIDED";
  } else {
    dpStatus = j10_6PhiRn + dpAddedCap >= panelZoneShearKip - 1e-9 ? "PASS" : "FAIL";
  }

  // Effective capacities after verified plates (if continuity plate fails slenderness/min-thickness, do not credit it as passing!)
  const cpCredited = providedCpT !== null && cpSlendernessOk === true && providedCpT >= Math.max(beam.tf / 2, bs / 16) - 1e-9 ? cpAddedCap : 0;
  const mkCheck = (
    id: MomentConnectionLimitCheck["id"],
    name: string,
    clause: string,
    equation: string,
    phi: number,
    applicable: boolean,
    endReduced: boolean,
    demandKip: number,
    nominalRnKip: number,
    phiRnKip: number,
    bareDcr: number,
    barePass: boolean,
    addedCap: number,
    note: string,
  ): MomentConnectionLimitCheck => {
    const effectivePhiRnKip = phiRnKip + addedCap;
    const effectiveDcr = !applicable ? 0 : effectivePhiRnKip > 0 ? demandKip / effectivePhiRnKip : Number.POSITIVE_INFINITY;
    const effectivePass = !applicable || demandKip <= effectivePhiRnKip + 1e-9;
    const status: MomentConnectionLimitCheck["status"] = !applicable ? "N/A" : effectivePass ? "PASS" : "FAIL";
    return {
      id,
      name,
      clause,
      equation,
      phi,
      applicable,
      endReduced,
      demandKip,
      nominalRnKip,
      phiRnKip,
      bareDcr,
      barePass,
      effectivePhiRnKip,
      effectiveDcr,
      effectivePass,
      status,
      note,
    };
  };

  const checks = {
    j10_1: mkCheck(
      "j10_1",
      "Flange Local Bending",
      "J10.1",
      endJ10_1 ? "0.5 x Eq. J10-1" : "Eq. J10-1",
      0.9,
      j10_1Applicable,
      endJ10_1,
      j10_1Applicable ? flangeForceKip : 0,
      j10_1Rn,
      j10_1PhiRn,
      j10_1BareDcr,
      j10_1BarePass,
      cpCredited,
      !j10_1Applicable
        ? "bfb < 0.15*bfc: Eq. J10-1 not required per J10.1"
        : endJ10_1
          ? "Reduced 50% (within 10*tfc of column end)"
          : "Interior along column (>= 10*tfc from end)",
    ),
    j10_2: mkCheck(
      "j10_2",
      "Web Local Yielding",
      "J10.2",
      j10_2Eq,
      1.0,
      true,
      endJ10_2,
      flangeForceKip,
      j10_2Rn,
      j10_2PhiRn,
      j10_2BareDcr,
      j10_2BarePass,
      cpCredited,
      endJ10_2 ? "Near column end (<= dc): 2.5*kdes + lb" : "Interior (> dc from end): 5*kdes + lb",
    ),
    j10_3: mkCheck(
      "j10_3",
      "Web Local Crippling",
      "J10.3",
      j10_3Eq,
      0.75,
      true,
      endJ10_3,
      flangeForceKip,
      j10_3Rn,
      j10_3PhiRn,
      j10_3BareDcr,
      j10_3BarePass,
      cpCredited,
      endJ10_3
        ? `Near column end (< dc/2), lb/dc = ${roundTo(lbOverDc, 3)} (${lbOverDc <= 0.2 ? "<= 0.2" : "> 0.2"})`
        : "Interior (>= dc/2 from end)",
    ),
    j10_5: mkCheck(
      "j10_5",
      "Web Compression Buckling",
      "J10.5",
      endJ10_5 ? "0.5 x Eq. J10-8" : "Eq. J10-8",
      0.9,
      j10_5Applicable,
      endJ10_5,
      j10_5Demand,
      j10_5Rn,
      j10_5PhiRn,
      j10_5BareDcr,
      j10_5BarePass,
      cpCredited,
      !j10_5Applicable
        ? "One-sided framing (opposing compression pair absent)"
        : endJ10_5
          ? "Two-sided opposing compression, reduced 50% (< dc/2 from end)"
          : "Two-sided opposing compression (>= dc/2 from end)",
    ),
    j10_6: mkCheck(
      "j10_6",
      "Web Panel-Zone Shear",
      "J10.6",
      j10_6Eq,
      0.9,
      true,
      false,
      panelZoneShearKip,
      j10_6Rn,
      j10_6PhiRn,
      j10_6BareDcr,
      j10_6BarePass,
      dpAddedCap,
      `${i.panel_zone_inelastic ? "Inelastic" : "Elastic"} limit, Pr/Pc = ${roundTo(axialRatio, 3)}`,
    ),
  };

  const allChecks = [checks.j10_1, checks.j10_2, checks.j10_3, checks.j10_5, checks.j10_6];
  const applicableChecks = allChecks.filter((c) => c.applicable);
  let governing = checks.j10_2;
  for (const c of applicableChecks) {
    if (c.effectiveDcr > governing.effectiveDcr) governing = c;
  }

  const platesOk =
    (cpStatus === "NOT_REQUIRED" || cpStatus === "PASS") &&
    (dpStatus === "NOT_REQUIRED" || dpStatus === "PASS");
  const allChecksPass = applicableChecks.every((c) => c.effectivePass);
  // Capacity-design Mp or 1.1RyMp sizes the connection. It is not
  // an applied beam demand. Any explicit opposite-side Mu still is.
  const appliedDcr = Math.max(i.mu_kip_ft ?? 0, i.mu2_kip_ft ?? 0) / beamPhiMpKipFt;
  const overallStatus: "PASS" | "FAIL" = allChecksPass && platesOk && appliedDcr <= 1 + 1e-9 ? "PASS" : "FAIL";

  const finiteValues = [
    flangeForceKip,
    columnShearKip,
    panelZoneShearKip,
    j10_1PhiRn,
    j10_2PhiRn,
    j10_3PhiRn,
    j10_5PhiRn,
    j10_6PhiRn,
    beamPhiMpKipFt,
  ];
  if (!finiteValues.every((n) => Number.isFinite(n))) throw new CalcRangeError();

  return {
    beam,
    column,
    columnLocation: i.column_location,
    beamSide: i.beam_side,
    atColumnTop: i.at_column_top,
    distanceToEndIn: dist ?? null,
    bearingLengthIn: lb,
    clearWebHeightHcIn: hc,
    fyBeamKsi: Fyb,
    fyColumnKsi: Fyc,
    eKsi: E,
    storyHeightFt: i.story_height_ft,
    puColumnKip: i.pu_column_kip,
    columnPyKip,
    axialRatioPrOverPc: axialRatio,
    momentBasis,
    mu1KipFt,
    mu2KipFt,
    beamPhiMpKipFt,
    beamFlexuralDcr,
    flangeForce1Kip,
    flangeForce2Kip,
    flangeForceKip,
    columnShearKip,
    panelZoneShearKip,
    panelZoneInelastic: i.panel_zone_inelastic,
    checks,
    continuityPlate: {
      required: continuityRequired,
      tensionRequired,
      compressionRequired,
      governingDeficitKip: governingStiffDeficit,
      fyKsi: fyst,
      widthPerSideIn: bs,
      contactWidthIn,
      requiredAreaIn2: requiredStiffArea,
      slendernessLimit,
      minThicknessIn: minContinuityThickness,
      providedThicknessIn: providedCpT,
      providedWidthToThickness: cpWidthToThickness,
      slendernessOk: cpSlendernessOk,
      minThicknessOk: cpMinThickOk,
      addedCapacityKip: cpAddedCap,
      status: cpStatus,
    },
    doublerPlate: {
      required: doublerRequired,
      deficitKip: doublerDeficit,
      fyKsi: fydp,
      axialFactor,
      shearBucklingFactor,
      minThicknessIn: minDoublerThickness,
      providedThicknessIn: providedDpT,
      addedCapacityKip: dpAddedCap,
      status: dpStatus,
    },
    governingDcr: Math.max(appliedDcr, governing.effectiveDcr),
    governingLimitState: appliedDcr > governing.effectiveDcr ? "Beam flexure (F)" : `${governing.name} (${governing.clause})`,
    overallStatus,
  };
}

/** Run the AISC 360-22 Chapter J10 moment connection calc and produce structured values, steps, issues, and detail. */
export function runSteelMomentConnection(i: ParsedInput): CalcOutput<SteelMomentConnectionResult> {
  const r = steelMomentConnection(i);
  const c = AISC_J10_CITES;

  const r2 = (v: number) => (Number.isFinite(v) ? roundTo(v, 2) : null);
  const r3 = (v: number) => (Number.isFinite(v) ? roundTo(v, 3) : null);

  const values: CalcValueRow[] = [
    { key: "beam_section", label: "Beam W-shape", value: r.beam.id, unit: null, cite: [c.sections] },
    { key: "column_section", label: "Column W-shape", value: r.column.id, unit: null, cite: [c.sections] },
    { key: "mu1_kip_ft", label: "Primary beam design moment Mu1", value: roundTo(r.mu1KipFt, 2), unit: "kip.ft", cite: [c.flangeForce] },
    { key: "mu2_kip_ft", label: "Opposing beam design moment Mu2", value: roundTo(r.mu2KipFt, 2), unit: "kip.ft", cite: [c.flangeForce] },
    { key: "beam_phi_mp_kip_ft", label: "Beam flexural design strength phi*Mp", value: roundTo(r.beamPhiMpKipFt, 2), unit: "kip.ft", cite: [c.beamFlexure, c.sections] },
    { key: "beam_flexural_dcr", label: "Beam flexural / CJP flange demand ratio Mu / (phi*Mp)", value: roundTo(r.beamFlexuralDcr, 3), unit: "ratio", cite: [c.beamFlexure] },
    { key: "flange_force_kip", label: "Governing beam flange force Puf", value: roundTo(r.flangeForceKip, 2), unit: "kip", cite: [c.flangeForce, c.sections] },
    { key: "column_shear_kip", label: "Column story shear Vc = Sum(Mu) / H", value: roundTo(r.columnShearKip, 2), unit: "kip", cite: [c.flangeForce] },
    { key: "panel_zone_shear_kip", label: "Panel-zone shear demand Vpz", value: roundTo(r.panelZoneShearKip, 2), unit: "kip", cite: [c.j10_6] },
    { key: "j10_1_phi_rn_kip", label: "J10.1 Flange local bending phi*Rn (bare)", value: roundTo(r.checks.j10_1.phiRnKip, 2), unit: "kip", cite: [c.j10_1, c.sections] },
    { key: "j10_1_dcr", label: "J10.1 Flange local bending DCR (bare)", value: roundTo(r.checks.j10_1.bareDcr, 3), unit: "ratio", cite: [c.j10_1] },
    { key: "j10_1_effective_phi_rn_kip", label: "J10.1 Flange local bending phi*Rn (effective)", value: roundTo(r.checks.j10_1.effectivePhiRnKip, 2), unit: "kip", cite: [c.j10_1, c.j10_8] },
    { key: "j10_2_phi_rn_kip", label: "J10.2 Web local yielding phi*Rn (bare)", value: roundTo(r.checks.j10_2.phiRnKip, 2), unit: "kip", cite: [c.j10_2, c.sections] },
    { key: "j10_2_dcr", label: "J10.2 Web local yielding DCR (bare)", value: roundTo(r.checks.j10_2.bareDcr, 3), unit: "ratio", cite: [c.j10_2] },
    { key: "j10_3_phi_rn_kip", label: "J10.3 Web local crippling phi*Rn (bare)", value: roundTo(r.checks.j10_3.phiRnKip, 2), unit: "kip", cite: [c.j10_3, c.sections] },
    { key: "j10_3_dcr", label: "J10.3 Web local crippling DCR (bare)", value: roundTo(r.checks.j10_3.bareDcr, 3), unit: "ratio", cite: [c.j10_3] },
    { key: "j10_5_phi_rn_kip", label: "J10.5 Web compression buckling phi*Rn (bare)", value: roundTo(r.checks.j10_5.phiRnKip, 2), unit: "kip", cite: [c.j10_5, c.sections] },
    { key: "j10_5_dcr", label: "J10.5 Web compression buckling DCR (bare)", value: r.checks.j10_5.applicable ? roundTo(r.checks.j10_5.bareDcr, 3) : null, unit: "ratio", cite: [c.j10_5] },
    { key: "j10_6_phi_rn_kip", label: "J10.6 Panel-zone shear phi*Rn (bare)", value: roundTo(r.checks.j10_6.phiRnKip, 2), unit: "kip", cite: [c.j10_6, c.sections] },
    { key: "j10_6_dcr", label: "J10.6 Panel-zone shear DCR (bare)", value: r3(r.checks.j10_6.bareDcr), unit: "ratio", cite: [c.j10_6] },
    { key: "j10_6_effective_phi_rn_kip", label: "J10.6 Panel-zone shear phi*Rn (effective)", value: roundTo(r.checks.j10_6.effectivePhiRnKip, 2), unit: "kip", cite: [c.j10_6, c.j10_8] },
    { key: "continuity_plate_required", label: "Continuity plates required (J10.1/J10.2/J10.3/J10.5)", value: r.continuityPlate.required, unit: null, cite: [c.j10_8] },
    { key: "min_continuity_plate_thickness_in", label: "Minimum continuity plate thickness (pair)", value: roundTo(r.continuityPlate.minThicknessIn, 3), unit: "in", cite: [c.j10_8] },
    { key: "doubler_plate_required", label: "Web doubler plate required (J10.6)", value: r.doublerPlate.required, unit: null, cite: [c.j10_6, c.j10_8] },
    { key: "min_doubler_plate_thickness_in", label: "Minimum web doubler plate thickness", value: r3(r.doublerPlate.minThicknessIn), unit: "in", cite: [c.j10_6, c.j10_8] },
    { key: "governing_dcr", label: "Governing effective DCR", value: r3(r.governingDcr), unit: "ratio", cite: [c.j10_1, c.j10_2, c.j10_3, c.j10_5, c.j10_6] },
    { key: "governing_limit_state", label: "Governing limit state", value: r.governingLimitState, unit: null, cite: [c.j10_1, c.j10_2, c.j10_3, c.j10_5, c.j10_6] },
    { key: "overall_status", label: "Overall connection status", value: r.overallStatus, unit: null, cite: [c.j10_1, c.j10_2, c.j10_3, c.j10_5, c.j10_6, c.j10_8] },
  ];

  const steps: CalcStepRow[] = [
    {
      label: "Member geometry and flange force",
      detail: `${r.beam.id} (db=${r.beam.d} in, bfb=${r.beam.bf} in, tfb=${r.beam.tf} in, Zxb=${r.beam.Zx} in^3) into ${r.column.id} (dc=${r.column.d} in, bfc=${r.column.bf} in, tfc=${r.column.tf} in, twc=${r.column.tw} in, kdes=${r.column.kdes} in, Ac=${r.column.A} in^2). ${r.momentBasis}: Mu1=${roundTo(r.mu1KipFt, 2)} kip-ft${r.beamSide === "two_sided" ? `, Mu2=${roundTo(r.mu2KipFt, 2)} kip-ft` : ""}; Puf=${roundTo(r.flangeForceKip, 2)} kip; Vc=${roundTo(r.columnShearKip, 2)} kip; Vpz=${roundTo(r.panelZoneShearKip, 2)} kip.`,
      cite: [c.flangeForce, c.sections],
    },
    {
      label: `J10.1 Flange local bending (${r.checks.j10_1.equation})`,
      detail: `${r.checks.j10_1.note}. phi*Rn = ${roundTo(r.checks.j10_1.phiRnKip, 2)} kip vs Puf = ${roundTo(r.checks.j10_1.demandKip, 2)} kip -> bare DCR = ${roundTo(r.checks.j10_1.bareDcr, 3)} (${r.checks.j10_1.status}).`,
      cite: [c.j10_1],
    },
    {
      label: `J10.2 Web local yielding (${r.checks.j10_2.equation})`,
      detail: `${r.checks.j10_2.note}, lb = ${roundTo(r.bearingLengthIn, 3)} in. phi*Rn = ${roundTo(r.checks.j10_2.phiRnKip, 2)} kip vs Puf = ${roundTo(r.checks.j10_2.demandKip, 2)} kip -> bare DCR = ${roundTo(r.checks.j10_2.bareDcr, 3)} (${r.checks.j10_2.status}).`,
      cite: [c.j10_2],
    },
    {
      label: `J10.3 Web local crippling (${r.checks.j10_3.equation})`,
      detail: `${r.checks.j10_3.note}. phi*Rn = ${roundTo(r.checks.j10_3.phiRnKip, 2)} kip vs Puf = ${roundTo(r.checks.j10_3.demandKip, 2)} kip -> bare DCR = ${roundTo(r.checks.j10_3.bareDcr, 3)} (${r.checks.j10_3.status}).`,
      cite: [c.j10_3],
    },
    {
      label: `J10.5 Web compression buckling (${r.checks.j10_5.equation})`,
      detail: `${r.checks.j10_5.note}. hc = ${roundTo(r.clearWebHeightHcIn, 2)} in, phi*Rn = ${roundTo(r.checks.j10_5.phiRnKip, 2)} kip${r.checks.j10_5.applicable ? ` vs Puf = ${roundTo(r.checks.j10_5.demandKip, 2)} kip -> bare DCR = ${roundTo(r.checks.j10_5.bareDcr, 3)}` : " (not applicable for one-sided framing)"}.`,
      cite: [c.j10_5],
    },
    {
      label: `J10.6 Web panel-zone shear (${r.checks.j10_6.equation})`,
      detail: `${r.checks.j10_6.note} (Pu=${roundTo(r.puColumnKip, 1)} kip, Py=${roundTo(r.columnPyKip, 1)} kip). Bare phi*Rn = ${roundTo(r.checks.j10_6.phiRnKip, 2)} kip vs Vpz = ${roundTo(r.panelZoneShearKip, 2)} kip -> bare DCR = ${r3(r.checks.j10_6.bareDcr) ?? "inf"} (${r.checks.j10_6.status}).`,
      cite: [c.j10_6],
    },
    {
      label: "J10.8 Continuity plate and web doubler plate summary",
      detail: `Net flange contact ${roundTo(r.continuityPlate.contactWidthIn, 4)} in per side. Doubler G2.1 Cv1 = ${r.doublerPlate.providedThicknessIn ? roundTo(r.doublerPlate.shearBucklingFactor, 3) : "N/A"}. Continuity plates: ${r.continuityPlate.required ? `REQUIRED (deficit ${roundTo(r.continuityPlate.governingDeficitKip, 2)} kip, min t = ${roundTo(r.continuityPlate.minThicknessIn, 3)} in, bs = ${roundTo(r.continuityPlate.widthPerSideIn, 3)} in, bs/ts limit = ${roundTo(r.continuityPlate.slendernessLimit, 2)})` : "not required"}${r.continuityPlate.providedThicknessIn !== null ? `; provided t = ${r.continuityPlate.providedThicknessIn} in (${r.continuityPlate.status})` : ""}. Doubler plate: ${r.doublerPlate.required ? `REQUIRED (deficit ${roundTo(r.doublerPlate.deficitKip, 2)} kip, min t = ${r3(r.doublerPlate.minThicknessIn) ?? "inf"} in)` : "not required"}${r.doublerPlate.providedThicknessIn !== null ? `; provided t = ${r.doublerPlate.providedThicknessIn} in (${r.doublerPlate.status})` : ""}.`,
      cite: [c.j10_8],
    },
  ];

  const issues: CalcIssueRow[] = [];
  if (!i.catalogue) issues.push({
    severity: "warning",
    message: "Stock W dimensions have no project verification. Supply catalogue to require verified beam and column properties.",
    cite: [],
  });
  if (r.continuityPlate.status === "REQUIRED_NOT_PROVIDED") {
    issues.push({
      severity: "warning",
      message: `Transverse continuity plates are required (min thickness ${roundTo(r.continuityPlate.minThicknessIn, 3)} in. per side, Fy = ${r.continuityPlate.fyKsi} ksi, bs = ${roundTo(r.continuityPlate.widthPerSideIn, 3)} in.). Supply continuity_plate_thickness_in to verify.`,
      cite: [c.j10_8],
    });
  } else if (r.continuityPlate.status === "FAIL") {
    issues.push({
      severity: "warning",
      message: `Provided continuity plate thickness (${r.continuityPlate.providedThicknessIn} in.) fails AISC J10.8 / Table B4.1a (min required ${roundTo(r.continuityPlate.minThicknessIn, 3)} in., bs/ts = ${r2(r.continuityPlate.providedWidthToThickness ?? 0)} vs limit ${roundTo(r.continuityPlate.slendernessLimit, 2)}).`,
      cite: [c.j10_8],
    });
  }
  if (r.doublerPlate.status === "REQUIRED_NOT_PROVIDED") {
    issues.push({
      severity: "warning",
      message: `Column web doubler plate is required for panel-zone shear (min thickness ${r3(r.doublerPlate.minThicknessIn) ?? "N/A"} in., Fy = ${r.doublerPlate.fyKsi} ksi). Supply doubler_plate_thickness_in to verify.`,
      cite: [c.j10_6, c.j10_8],
    });
  } else if (r.doublerPlate.status === "FAIL") {
    issues.push({
      severity: "warning",
      message: `Provided web doubler plate thickness (${r.doublerPlate.providedThicknessIn} in.) is insufficient for panel-zone shear (min required ${r3(r.doublerPlate.minThicknessIn) ?? "N/A"} in.).`,
      cite: [c.j10_6, c.j10_8],
    });
  }
  if (r.axialRatioPrOverPc > 0.9) {
    issues.push({
      severity: "warning",
      message: `Column axial demand Pr/Py = ${roundTo(r.axialRatioPrOverPc, 3)} exceeds 0.90; verify column axial-flexural stability per AISC 360-22 Chapter H.`,
      cite: [c.j10_6],
    });
  }
  if (Math.max(i.mu_kip_ft ?? 0, i.mu2_kip_ft ?? 0) > r.beamPhiMpKipFt * (1 + 1e-9)) {
    issues.push({
      severity: "error",
      message: `Factored beam moment exceeds phi_b*Mp (DCR = ${roundTo(r.beamFlexuralDcr, 3)}); verify beam flexural strength per AISC 360-22 Chapter F.`,
      cite: [c.beamFlexure],
    });
  }
  if (i.use_beam_plastic_moment) {
    issues.push({
      severity: "info",
      message: `Capacity-design demand used (${r.momentBasis}). Confirm AISC 341/358 prequalified connection detailing, weld access holes, and continuity/doubler weld requirements separately.`,
      cite: [c.beamFlexure],
    });
  }

  return { values, steps, issues, detail: r };
}

export const STEEL_MOMENT_CONNECTION_EXAMPLE: SteelMomentConnectionInput = {
  mark: "MC-1",
  beam_section: "W18X50",
  column_section: "W14X132",
  fy_beam_ksi: 50,
  fy_column_ksi: 50,
  e_ksi: 29000,
  column_location: "exterior",
  beam_side: "one_sided",
  at_column_top: false,
  story_height_ft: 14,
  pu_column_kip: 250,
  mu_kip_ft: 280,
  panel_zone_inelastic: false,
};

export const STEEL_MOMENT_CONNECTION_CALC = defineCalc({
  id: STEEL_MOMENT_CONNECTION_CALC_ID,
  version: STEEL_MOMENT_CONNECTION_CALC_VERSION,
  domain: "struct",
  title: "Steel beam-to-column moment connection (AISC 360-22 Ch. J10)",
  summary:
    "Checks a welded-flange rolled W-shape beam-to-column moment connection per AISC 360-22 Chapter J10 (LRFD): flange local bending (J10.1), web local yielding (J10.2), web local crippling (J10.3), web compression buckling (J10.5), web panel-zone shear (J10.6 elastic/inelastic with Pr/Pc axial reduction), and continuity plate / web doubler plate sizing and verification (J10.8).",
  codeFamily: null,
  needsModel: false,
  input: steelMomentConnectionInputSchema,
  example: STEEL_MOMENT_CONNECTION_EXAMPLE,
  references: STEEL_MOMENT_CONNECTION_REFERENCES,
  run: (input) => runSteelMomentConnection(input),
});
