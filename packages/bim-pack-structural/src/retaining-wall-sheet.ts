// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetStep, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { passes } from "./aci-concrete";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  RETAINING_WALL_CANTILEVER_CALC_ID,
  RETAINING_WALL_SCOPE_NOTE,
  retainingWallCantileverInputSchema,
  runRetainingWallCantilever,
  type ConcreteSectionDesign,
  type RetainingWallCantileverInput,
} from "./retaining-wall-cantilever";

/**
 * `struct.retaining_wall_cantilever` as a live calculation block on a sheet
 * (`CALC_SHEET_POINT`). Reads nothing from the model: flat block options carry
 * the geometry, soil, surcharge, concrete and optional reinforcement inputs,
 * and both `CALC_POINT` and `CALC_SHEET_POINT` validate and solve through the
 * exact same Zod schema and pure solver so script and sheet outputs cannot
 * diverge.
 */

export const RETAINING_WALL_CANTILEVER_SHEET_ID = RETAINING_WALL_CANTILEVER_CALC_ID;

export const RETAINING_WALL_SOURCED_KEYS = ["ka_override", "equivalent_fluid_pressure_pcf"] as const;
export const RETAINING_WALL_PLAIN_KEYS = [
  "mark",
  "stem_height_ft",
  "stem_top_thickness_in",
  "stem_bottom_thickness_in",
  "footing_thickness_in",
  "toe_length_ft",
  "heel_length_ft",
  "toe_soil_depth_ft",
  "shear_key_depth_in",
  "shear_key_width_in",
  "backfill_slope_deg",
  "soil_unit_weight_pcf",
  "soil_friction_deg",
  "include_passive_resistance",
  "base_soil_friction_deg",
  "passive_depth_reduction_ft",
  "passive_reduction_factor",
  "base_friction_coeff",
  "allowable_bearing_psf",
  "surcharge_psf",
  "fs_overturning_min",
  "fs_sliding_min",
  "fc_psi",
  "fy_psi",
  "lambda",
  "concrete_unit_weight_pcf",
  "stem_cover_in",
  "footing_bottom_cover_in",
  "footing_top_cover_in",
  "stem_bar_size",
  "stem_bar_spacing_in",
  "heel_bar_size",
  "heel_bar_spacing_in",
  "toe_bar_size",
  "toe_bar_spacing_in",
] as const;

const KNOWN = new Set<string>([
  ...RETAINING_WALL_PLAIN_KEYS,
  ...RETAINING_WALL_SOURCED_KEYS,
  ...RETAINING_WALL_SOURCED_KEYS.map((k) => `${k}_source`),
  "useBuiltinFallback",
]);

const fmt = (v: number, places: number) => roundTo(v, places).toLocaleString("en-US", { maximumFractionDigits: places });
// Strip any pipe characters so the calc-sheet renderer's " | " column separator can never split a cell.
const text = (s: string) => printableCalcText(s).replace(/\|/g, "/").replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "");

const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 3): CalcSheetInput => ({
  key,
  label: text(label),
  unit,
  bind: { from: "typed", value },
  basis: text(basis),
  maximumFractionDigits,
});

/** Build flat `CalcBlockSpec` options for `struct.retaining_wall_cantilever`. */
export function retainingWallCantileverSheetOptions(inputs: RetainingWallCantileverInput): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const key of RETAINING_WALL_PLAIN_KEYS) {
    const val = inputs[key];
    if (val !== undefined) out[key] = val;
  }
  if (inputs.ka_override !== undefined) {
    out.ka_override = inputs.ka_override.value;
    out.ka_override_source = inputs.ka_override.source;
  }
  if (inputs.equivalent_fluid_pressure_pcf !== undefined) {
    out.equivalent_fluid_pressure_pcf = inputs.equivalent_fluid_pressure_pcf.value;
    out.equivalent_fluid_pressure_pcf_source = inputs.equivalent_fluid_pressure_pcf.source;
  }
  return out;
}

/** Parse flat sheet options into the calc's input shape. Unknown keys are refused fail-closed. */
export function retainingWallCantileverInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The cantilever retaining wall block doesn't take ${unknown.join(", ")}. Check the retaining wall geometry, soil and reinforcement option names.`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const key of RETAINING_WALL_PLAIN_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  for (const key of RETAINING_WALL_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  return { inputs };
}

function sectionSummaryRow(sec: ConcreteSectionDesign): readonly string[] {
  const mu = fmt(sec.muLbFt / 1000, 2);
  const phiMn = sec.phiMnLbFt === null ? "Not checked" : fmt(sec.phiMnLbFt / 1000, 2);
  const asReq = sec.asReqIn2 === null ? "Exceeds" : fmt(sec.asReqIn2, 3);
  const asProv = sec.asProvIn2 === null ? "—" : `${fmt(sec.asProvIn2, 3)} (${sec.barSize}@${fmt(sec.barSpacingIn ?? 0, 0)})`;
  const shear = `${fmt(sec.vuLb / 1000, 2)} / ${sec.phiVcLb === null ? "—" : fmt(sec.phiVcLb / 1000, 2)}`;
  return [text(sec.label), fmt(sec.dIn, 2), mu, phiMn, `${asReq} / ${asProv}`, shear, sec.passes ? "PASS" : sec.asProvIn2 === null && sec.asReqIn2 !== null ? "INCOMPLETE" : "FAIL"];
}

export function retainingWallCantileverSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = retainingWallCantileverInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = retainingWallCantileverInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The cantilever retaining wall block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runRetainingWallCantilever>["detail"];
  try {
    r = runRetainingWallCantilever(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const stemDesc =
    i.stem_top_thickness_in === i.stem_bottom_thickness_in
      ? `${fmt(i.stem_bottom_thickness_in, 1)} in uniform`
      : `${fmt(i.stem_top_thickness_in, 1)} to ${fmt(i.stem_bottom_thickness_in, 1)} in tapered`;
  const kaBasisText =
    i.ka_override !== undefined
      ? `Given K_a (${i.ka_override.source})`
      : i.equivalent_fluid_pressure_pcf !== undefined
        ? `EFP ${i.equivalent_fluid_pressure_pcf.value} pcf / ${i.soil_unit_weight_pcf} pcf (${i.equivalent_fluid_pressure_pcf.source})`
        : `Rankine (phi=${fmt(i.soil_friction_deg, 1)} deg, beta=${fmt(i.backfill_slope_deg, 1)} deg)`;

  const inputs: CalcSheetInput[] = [
    typed("h_stem", "Stem height H_stem", "ft", i.stem_height_ft, `${stemDesc}, footing ${fmt(i.footing_thickness_in, 1)} in`, 2),
    typed("b_base", "Footing base width B", "ft", r.baseWidthFt, `Toe ${fmt(i.toe_length_ft, 2)} + stem ${fmt(i.stem_bottom_thickness_in / 12, 2)} + heel ${fmt(i.heel_length_ft, 2)} ft`, 2),
    typed("ka", "Active earth coeff K_a", "1", r.ka, kaBasisText, 4),
    typed("mr", "Resisting moment M_R", "kip.ft", r.resistingMomentLbFt / 1000, `Sum(V) = ${fmt(r.totalVerticalLb / 1000, 2)} kip/ft (surcharge excluded)`, 2),
    typed("mo", "Overturning moment M_O", "kip.ft", r.overturningMomentLbFt / 1000, `P_ah = ${fmt(r.paHorizontalLb / 1000, 2)}, P_qh = ${fmt(r.pqHorizontalLb / 1000, 2)} kip/ft`, 2),
    typed("fr", "Sliding resistance F_R", "kip", (i.base_friction_coeff * r.totalVerticalLb + r.passiveForceLb) / 1000, `mu=${fmt(i.base_friction_coeff, 2)}, P_p=${fmt(r.passiveForceLb / 1000, 2)} kip/ft`, 2),
    typed("fd", "Horizontal driving F_D", "kip", r.drivingForceLb / 1000, `gamma=${fmt(i.soil_unit_weight_pcf, 0)} pcf, q_s=${fmt(i.surcharge_psf, 0)} psf`, 2),
    typed("bearing_v", "Loaded bearing reaction", "kip", r.bearingVerticalLb / 1000, "Includes surcharge on heel", 3),
    typed("key_thrust", "Key driving force", "kip", r.keyThrustLb / 1000, "Active pressure below footing", 3),
    typed("q_allow", "Allowable bearing q_a", "psf", i.allowable_bearing_psf, `f'c=${fmt(i.fc_psi, 0)} psi, fy=${fmt(i.fy_psi, 0)} psi`, 0),
  ];

  const steps: CalcSheetStep[] = [
    { key: "fs_overturning", label: "Overturning safety factor FS_OT = M_R / M_O", formula: "{mr} / {mo}", unit: "1" },
    { key: "fs_sliding", label: "Sliding safety factor FS_SL = F_R / F_D", formula: "{fr} / {fd}", unit: "1" },
  ];

  const findCheck = (key: string) => r.checks.find((c) => c.key === key) ?? { key, label: key, utilisation: Infinity, cite: [], words: "" };
  const otCheck = findCheck("overturning");
  const slCheck = findCheck("sliding");
  const eccCheck = findCheck("eccentricity");
  const bearCheck = findCheck("bearing");

  const stabilityRows: readonly (readonly string[])[] = [
    ["Overturning (IBC 1807.2.3)", `FS = ${fmt(r.fsOverturning, 2)}`, `Min ${fmt(i.fs_overturning_min, 2)}`, fmt(otCheck.utilisation, 3), passes(otCheck) ? "PASS" : "FAIL"],
    ["Sliding (IBC 1807.2.3)", `FS = ${fmt(r.fsSliding, 2)}`, `Min ${fmt(i.fs_sliding_min, 2)}`, fmt(slCheck.utilisation, 3), passes(slCheck) ? "PASS" : "FAIL"],
    [
      "Eccentricity (middle third)",
      `abs(e) = ${fmt(Math.abs(r.eccentricityFt), 3)} ft`,
      `B/6 = ${fmt(r.eccentricityLimitFt, 3)} ft`,
      fmt(eccCheck.utilisation, 3),
      passes(eccCheck) ? "PASS" : "FAIL",
    ],
    [
      `Bearing (${r.bearingDistribution.replace("_", " ")})`,
      r.qMaxPsf === null ? "Unstable" : `${fmt(r.qMaxPsf, 0)} psf`,
      `${fmt(i.allowable_bearing_psf, 0)} psf`,
      Number.isFinite(bearCheck.utilisation) ? fmt(bearCheck.utilisation, 3) : "inf",
      passes(bearCheck) ? "PASS" : "FAIL",
    ],
  ];

  const sections: NonNullable<CalcSheetSpec["sections"]>[number][] = [
    {
      title: "Global external stability (Service / ASD, per 1 ft strip)",
      headers: ["Check", "Actual", "Limit", "Ratio", "Status"],
      rows: stabilityRows,
    },
    {
      title: "ACI 318-19 structural concrete checks (LRFD, per 1 ft strip)",
      headers: ["Section", "d (in)", "Mu (kip.ft)", "phi Mn", "As req / prov (in2)", "Vu / phi Vc (kip)", "Status"],
      rows: [sectionSummaryRow(r.stem), sectionSummaryRow(r.heel), sectionSummaryRow(r.toe)],
    },
  ];

  const worst = r.checks.reduce((a, b) => (b.utilisation > a.utilisation ? b : a));
  const resultKey = passes(otCheck) && !passes(slCheck) ? "fs_sliding" : "fs_overturning";
  const statusWord = r.passes ? "PASS" : !r.factoredBearingStable ? "FAIL (factored contact lost)"
    : r.checks.every(passes) && [r.stem, r.heel, r.toe].some(s => s.asProvIn2 === null) ? "INCOMPLETE (missing bars)" : "FAIL";
  const governingText = text(`${worst.label} (${Number.isFinite(worst.utilisation) ? `${Math.round(worst.utilisation * 100)}%` : "exceeded"})`);

  return {
    template: RETAINING_WALL_CANTILEVER_SHEET_ID,
    title: text(`Cantilever retaining wall (ACI 318-19 / ASCE 7-22) — ${r.mark} [${statusWord}]`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: "IBC 1807.2.3", edition: "2021", note: `Overturning FS >= ${fmt(i.fs_overturning_min, 2)}, sliding FS >= ${fmt(i.fs_sliding_min, 2)}` },
      { section: "ASCE/SEI 7 2.3.1", edition: "7-22", note: "LRFD 1.6H lateral earth, 1.4D / 1.2D / 0.9D dead, 1.6L live surcharge" },
      { section: "ACI 318 9.6.1 / 11.6.1 / 13.3 / 21.2.2 / 22.5.5.1", edition: "2019", note: "Stem, heel and toe flexure (strain-based phi) and one-way shear with size-effect lambda_s" },
      { section: "Bearing", note: r.qToePsf === null ? "Resultant outside base (unstable)" : `q_toe = ${fmt(r.qToePsf, 0)} psf, q_heel = ${fmt(r.qHeelPsf ?? 0, 0)} psf (${r.bearingDistribution.replace("_", " ")})` },
      { section: "Passive resistance", note: i.include_passive_resistance ? `Included: K_p = ${fmt(r.kp ?? 0, 3)}, H_p,eff = ${fmt(r.passiveEffectiveDepthFt, 2)} ft, factor ${fmt(i.passive_reduction_factor, 2)}` : "Neglected (conservative)" },
      { section: "Overall", note: `${statusWord}; governing check: ${governingText}` },
      { section: "Scope", note: text(RETAINING_WALL_SCOPE_NOTE) },
    ],
    sections,
    result: { key: resultKey, label: `${statusWord} — ${resultKey === "fs_sliding" ? "Sliding FS_SL" : "Overturning FS_OT"} (governing: ${governingText})` },
  };
}

export const RETAINING_WALL_CANTILEVER_SHEET: CalcSheetTemplateRow = {
  id: RETAINING_WALL_CANTILEVER_SHEET_ID,
  label: "Cantilever retaining wall (ACI 318-19 / ASCE 7-22)",
  discipline: "structure",
  build: (_model, request) => retainingWallCantileverSheetSpec(request),
  additionalReads: () => () => false,
};
