// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  RC_CORBEL_BRACKET_CALC_ID,
  RC_CORBEL_BRACKET_INPUTS_NOTE,
  RC_CORBEL_BRACKET_SCOPE_NOTE,
  rcCorbelBracketInputSchema,
  runRcCorbelBracket,
  type RcCorbelBracketInput,
} from "./rc-corbel-bracket";

/**
 * `struct.rc_corbel_bracket` as a live calculation block on a sheet (ACI 318-19 §16.5).
 * All options are flat scalars so sheet blocks store exact, deterministic parameters.
 */

export const RC_CORBEL_BRACKET_SHEET_ID = RC_CORBEL_BRACKET_CALC_ID;

export const RC_CORBEL_BRACKET_NUMBER_FIELDS = [
  "width_in",
  "depth_at_face_in",
  "effective_depth_in",
  "cover_to_tie_centroid_in",
  "depth_at_outer_bearing_in",
  "shear_span_in",
  "bearing_plate_width_in",
  "bearing_plate_length_in",
  "confinement_area_in2",
  "fc_psi",
  "fy_psi",
  "vu_kips",
  "nuc_kips",
  "provided_asc_in2",
  "provided_ah_in2",
] as const;

export const RC_CORBEL_BRACKET_STRING_FIELDS = [
  "mark",
  "concrete_type",
  "interface_condition",
  "primary_bar_size",
  "design_criteria_source",
] as const;

export const RC_CORBEL_BRACKET_BOOL_FIELDS = ["special_provisions_prevent_tension"] as const;

const KNOWN_FIELDS = new Set<string>([
  ...RC_CORBEL_BRACKET_NUMBER_FIELDS,
  ...RC_CORBEL_BRACKET_STRING_FIELDS,
  ...RC_CORBEL_BRACKET_BOOL_FIELDS,
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) =>
  roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });

/** Clean sheet text: printable glyphs, single-line, never a pipe character (`|`) inside table cells. */
const cleanText = (s: string) =>
  printableCalcText(s)
    .replace(/\|/g, ";")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "");

/** Convert typed `RcCorbelBracketInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function rcCorbelBracketSheetOptions(
  input: RcCorbelBracketInput,
): { readonly options: Record<string, string | number | boolean> } | { readonly refused: string } {
  const parsed = rcCorbelBracketInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The RC corbel block's inputs aren't valid: ${first ? `${first.path.join(".") || "inputs"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  const options: Record<string, string | number | boolean> = {
    width_in: i.width_in,
    depth_at_face_in: i.depth_at_face_in,
    depth_at_outer_bearing_in: i.depth_at_outer_bearing_in,
    shear_span_in: i.shear_span_in,
    bearing_plate_width_in: i.bearing_plate_width_in,
    bearing_plate_length_in: i.bearing_plate_length_in,
    fc_psi: i.fc_psi,
    fy_psi: i.fy_psi,
    concrete_type: i.concrete_type,
    interface_condition: i.interface_condition,
    vu_kips: i.vu_kips,
    nuc_kips: i.nuc_kips,
    special_provisions_prevent_tension: i.special_provisions_prevent_tension,
  };
  if (i.mark !== undefined) options.mark = i.mark;
  if (i.effective_depth_in !== undefined) options.effective_depth_in = i.effective_depth_in;
  if (i.cover_to_tie_centroid_in !== undefined) options.cover_to_tie_centroid_in = i.cover_to_tie_centroid_in;
  if (i.confinement_area_in2 !== undefined) options.confinement_area_in2 = i.confinement_area_in2;
  if (i.provided_asc_in2 !== undefined) options.provided_asc_in2 = i.provided_asc_in2;
  if (i.provided_ah_in2 !== undefined) options.provided_ah_in2 = i.provided_ah_in2;
  if (i.primary_bar_size !== undefined) options.primary_bar_size = i.primary_bar_size;
  if (i.design_criteria_source !== undefined) options.design_criteria_source = i.design_criteria_source;
  return { options };
}

/** Rebuild structured `struct.rc_corbel_bracket` calc inputs from flat sheet block options. */
export function rcCorbelBracketInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN_FIELDS.has(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The RC corbel block doesn't take ${unknown.join(", ")}: give width_in, depth_at_face_in, depth_at_outer_bearing_in, shear_span_in, bearing_plate_width_in, bearing_plate_length_in, fc_psi, fy_psi, vu_kips, and optional effective_depth_in, cover_to_tie_centroid_in, confinement_area_in2, concrete_type, interface_condition, nuc_kips, special_provisions_prevent_tension, provided_asc_in2, provided_ah_in2, primary_bar_size, design_criteria_source, mark`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const field of RC_CORBEL_BRACKET_NUMBER_FIELDS) {
    if (opts[field] !== undefined) inputs[field] = opts[field];
  }
  for (const field of RC_CORBEL_BRACKET_STRING_FIELDS) {
    if (opts[field] !== undefined) inputs[field] = opts[field];
  }
  for (const field of RC_CORBEL_BRACKET_BOOL_FIELDS) {
    if (opts[field] !== undefined) inputs[field] = opts[field];
  }
  return { inputs };
}

export function rcCorbelBracketSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = rcCorbelBracketInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = rcCorbelBracketInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The RC corbel block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runRcCorbelBracket>["detail"];
  try {
    r = runRcCorbelBracket(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = typeof request.options?.mark === "string" && request.options.mark.trim() ? request.options.mark.trim() : i.mark;
  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 20): CalcSheetInput => ({
    key,
    label: cleanText(label),
    unit,
    bind: { from: "typed", value },
    basis: cleanText(basis),
    maximumFractionDigits,
  });

  const concreteDesc = `${r.concreteType.replace(/_/g, " ")}, ${r.interfaceCondition.replace(/_/g, " ")} (lambda = ${fmt(r.lambda, 2)}, mu = ${fmt(r.muFriction, 2)})`;

  const inputs: CalcSheetInput[] = [
    typed("width_in", "Corbel width b", "in", r.widthIn, `h = ${fmt(r.depthAtFaceIn, 2)} in, h_outer = ${fmt(r.depthAtOuterBearingIn, 2)} in`),
    typed("eff_depth", "Effective depth d", "in", roundTo(r.effectiveDepthIn, 3), `av = ${fmt(r.shearSpanIn, 2)} in (av/d = ${fmt(r.avOverD, 3)})`, 3),
    typed("fc_psi", "Concrete f'c", "psi", r.fcPsi, concreteDesc),
    typed("fy_psi", "Steel fy", "psi", r.fyPsi, r.fyShearFrictionCapped ? "Shear-friction capped at 60,000 psi (22.9.1.4)" : "ACI 318-19 22.9.1.4"),
    typed("vu_kips", "Factored shear Vu", "kip", r.vuKips, "Typed factored vertical demand"),
    typed("nuc_kips", "Design tension Nuc", "kip", roundTo(r.nucDesignKips, 2), r.nucMinGoverned ? `Raised from ${fmt(r.nucInputKips, 2)} to 0.2 Vu (16.5.3.5)` : "Factored horizontal tension", 2),
    typed("mu_inkip", "Factored moment Mu", "kip.in", roundTo(r.muFactoredInKips, 2), "Vu*av + Nuc*(h - d) (16.5.3.4)", 2),
    typed("phi_vn_max", "Design shear cap phi*Vn,max", "kip", roundTo(r.phiVnMaxKips, 2), `phi = 0.75; ${r.shearCapRule}`, 2),
    typed("asc_req", "Required primary steel Asc", "in2", roundTo(r.ascReqIn2, 3), `Governs: ${r.ascGoverning.replace(/_/g, " ")}`, 3),
    typed("ah_req", "Required closed stirrups Ah", "in2", roundTo(r.ahReqIn2, 3), `Upper (2/3)d = ${fmt(r.stirrupZoneDepthIn, 2)} in`, 3),
    typed("phi_bn", "Design bearing strength phi*Bn", "kip", roundTo(r.phiBnKips, 2), `Plate ${fmt(r.bearingPlateWidthIn, 1)}x${fmt(r.bearingPlateLengthIn, 1)} in, phi = 0.65`, 2),
  ];

  const applicabilityRows: string[][] = [
    [
      "Shear span ratio (16.5.1.1)",
      `av / d = ${fmt(r.avOverD, 3)}`,
      "<= 1.000",
      fmt(r.avOverD, 3),
      r.avOverDOk ? "PASS" : "FAIL",
    ],
    [
      "Outer edge depth (16.5.2.2)",
      `h_outer = ${fmt(r.depthAtOuterBearingIn, 2)} in`,
      `>= 0.5d = ${fmt(r.outerDepthMinIn, 2)} in`,
      fmt(r.outerDepthMinIn / r.depthAtOuterBearingIn, 3),
      r.outerDepthOk ? "PASS" : "FAIL",
    ],
    [
      "Tension limit (16.5.1.1, 16.5.3.5)",
      `Nuc = ${fmt(r.nucDesignKips, 2)} kips`,
      `0.2 Vu (${fmt(r.nucMinRequiredKips, 2)}) <= Nuc <= Vu (${fmt(r.vuKips, 2)})`,
      fmt(r.nucDesignKips / r.vuKips, 3),
      r.nucLimitOk ? "PASS" : "FAIL",
    ],
    [
      "Max shear cap (16.5.2.4)",
      `Vu = ${fmt(r.vuKips, 2)} kips`,
      `phi Vn,max = ${fmt(r.phiVnMaxKips, 2)} kips`,
      fmt(r.shearCapUtilization, 3),
      r.shearCapOk ? "PASS" : "FAIL",
    ],
    [
      "Bearing plate stress (22.8.3.2)",
      `Vu = ${fmt(r.vuKips, 2)} kips (${fmt(r.bearingStressAppliedPsi, 0)} psi)`,
      `phi Bn = ${fmt(r.phiBnKips, 2)} kips (${fmt(r.bearingStressCapacityPsi, 0)} psi)`,
      fmt(r.bearingUtilization, 3),
      r.bearingOk ? "PASS" : "FAIL",
    ],
  ];

  const steelRows: string[][] = [
    [
      "Shear-friction Avf (22.9.4.2)",
      `Avf = ${fmt(r.avfIn2, 3)} in2`,
      `mu = ${fmt(r.muFriction, 2)}, fy = ${fmt(r.fyShearFrictionPsi, 0)} psi`,
      "n/a",
      "INFO",
    ],
    [
      "Flexural steel Af (16.5.4.2)",
      r.afIn2 !== null ? `Af = ${fmt(r.afIn2, 3)} in2` : "Concrete compression exceeded",
      `Mu = ${fmt(r.muFactoredInKips, 1)} in-kips, phi = 0.75`,
      "n/a",
      r.flexureSectionOk ? "PASS" : "FAIL",
    ],
    [
      "Direct tension An (16.5.4.3)",
      `An = ${fmt(r.anIn2, 3)} in2`,
      `Nuc = ${fmt(r.nucDesignKips, 2)} kips, phi = 0.75`,
      "n/a",
      "INFO",
    ],
    [
      "Primary steel Asc (16.5.5.1)",
      r.providedAscIn2 !== null ? `Prov = ${fmt(r.providedAscIn2, 3)} in2` : `Rec: ${r.recommendedPrimaryBars}`,
      `Req = ${fmt(r.ascReqIn2, 3)} in2 (min ${fmt(r.ascMinIn2, 3)})`,
      r.primarySteelUtilization !== null ? fmt(r.primarySteelUtilization, 3) : "Auto",
      r.ascAutoRecommended ? "REQUIRED" : r.primarySteelOk ? "PASS" : "FAIL",
    ],
    [
      "Closed stirrups Ah (16.5.5.2)",
      r.providedAhIn2 !== null ? `Prov = ${fmt(r.providedAhIn2, 3)} in2` : `Rec: ${r.recommendedStirrups}`,
      `Req = ${fmt(r.ahReqIn2, 3)} in2 in upper ${fmt(r.stirrupZoneDepthIn, 2)} in`,
      r.stirrupSteelUtilization !== null ? fmt(r.stirrupSteelUtilization, 3) : "Auto",
      r.ahAutoRecommended ? "REQUIRED" : r.stirrupSteelOk ? "PASS" : "FAIL",
    ],
  ];

  const detailingRows: string[][] = [
    [
      cleanText(mark ?? "Corbel"),
      `${fmt(r.widthIn, 1)}x${fmt(r.depthAtFaceIn, 1)} in (d=${fmt(r.effectiveDepthIn, 1)}, h_out=${fmt(r.depthAtOuterBearingIn, 1)})`,
      `Shear D/C ${fmt(r.shearCapUtilization, 3)}; Bearing D/C ${fmt(r.bearingUtilization, 3)}`,
      r.failedChecks.length === 0
        ? `Front anchor required (16.5.6.3); rear ld = ${fmt(r.developmentLengthStraightIn, 1)} in (${r.primaryBarSizeForLd})`
        : cleanText(`Failed: ${r.failedChecks.join(", ")}`),
      r.status,
    ],
  ];

  return {
    template: RC_CORBEL_BRACKET_SHEET_ID,
    title: cleanText(`ACI 318-19 RC corbel design${mark ? ` - ${mark}` : ""}`),
    inputs,
    lookups: [],
    steps: [
      { key: "shear_cap_dc", label: "Shear cap utilization Vu / (phi*Vn,max)", formula: "{vu_kips} / {phi_vn_max}", unit: "1" },
      { key: "bearing_dc", label: "Bearing plate utilization Vu / (phi*Bn)", formula: "{vu_kips} / {phi_bn}", unit: "1" },
    ],
    checks: [],
    citations: [
      {
        section: "ACI 318-19 16.5, 22.9",
        edition: "2019",
        note: cleanText("Brackets and corbels (phi = 0.75), shear-friction Avf, flexure Af, tension An, primary steel Asc, closed horizontal ties Ah, and maximum shear cap"),
      },
      {
        section: "ACI 318-19 22.8.3.2, 25.4.2.4",
        edition: "2019",
        note: cleanText("Bearing plate concrete stress (phi = 0.65), front positive bar anchorage (16.5.6.3), and rear column development length ld"),
      },
      { section: "Basis", note: cleanText(i.design_criteria_source ?? RC_CORBEL_BRACKET_INPUTS_NOTE) },
      { section: "Not checked here", note: cleanText(RC_CORBEL_BRACKET_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "Applicability, shear cap, and bearing checks (ACI 318-19)",
        headers: ["Check", "Demand / Geometry", "Capacity / Limit", "Ratio", "Status"],
        rows: applicabilityRows.map((row) => row.map(cleanText)),
      },
      {
        title: "Reinforcement design summary (ACI 318-19 16.5.4 - 16.5.5)",
        headers: ["Reinforcement", "Required / Provided", "Basis / Zone", "D/C Ratio", "Status"],
        rows: steelRows.map((row) => row.map(cleanText)),
      },
      {
        title: "Governing corbel status and detailing",
        headers: ["Mark", "Dimensions", "Governing Utilization", "Detailing / Summary", "Status"],
        rows: detailingRows.map((row) => row.map(cleanText)),
      },
    ],
    result: { key: "shear_cap_dc", label: `Governing status: ${r.status} (Shear Cap D/C)` },
  };
}

export const RC_CORBEL_BRACKET_SHEET: CalcSheetTemplateRow = {
  id: RC_CORBEL_BRACKET_SHEET_ID,
  label: "ACI 318-19 RC corbel & bracket design",
  discipline: "structure",
  build: (_model, request) => rcCorbelBracketSheetSpec(request),
  additionalReads: () => () => false,
};
