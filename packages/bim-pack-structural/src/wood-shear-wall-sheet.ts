// SPDX-License-Identifier: Apache-2.0
import { CALC_OPTION_LENGTH, optionPieces, readOptionPieces, type CalcSheetBuildRequest, type CalcSheetInput, type CalcSheetSpec, type CalcSheetStep, type CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  SDPWS_2021_EQ as EQ,
  WOOD_SHEAR_WALL_CALC_ID,
  WOOD_SHEAR_WALL_INPUTS_NOTE,
  WOOD_SHEAR_WALL_SCOPE_NOTE,
  runWoodShearWall,
  woodShearStatus,
  woodShearWallInputSchema,
  type WoodShearWallInput,
} from "./wood-shear-wall";

/**
 * `struct.wood_shear_wall` as a live calculation block on a sheet (#76).
 * Reads nothing from the model: its flat options carry assembly metadata,
 * sourced SDPWS-2021 table inputs (`<key>` + `<key>_source`), demand/chord
 * values, and `segments_json` (or chunked `segments_json_0`, ... via kernel
 * `optionPieces`). Validates and solves through the exact same schema and
 * solver as `CALC_POINT` so script and sheet outputs cannot diverge.
 */

export const WOOD_SHEAR_WALL_SHEET_ID = WOOD_SHEAR_WALL_CALC_ID;

export const WOOD_SHEAR_WALL_SOURCED_KEYS = [
  "specific_gravity",
  "nominal_unit_shear_plf",
  "apparent_shear_stiffness_kips_in",
  "dead_load_factor",
  "sds",
  "drift_shear_kip",
  "hold_down_capacity_kip",
  "anchor_bolt_capacity_kip",
  "cd",
  "ie",
  "allowable_drift_ratio",
] as const;

export const WOOD_SHEAR_WALL_PLAIN_KEYS = [
  "basis",
  "load_type",
  "panel_grade",
  "panel_thickness_in",
  "nail_size",
  "edge_nail_spacing_in",
  "field_nail_spacing_in",
  "stud_spacing_in",
  "blocked",
  "sheathing_sides",
  "hold_down_face",
  "v_demand_kip",
  "chord_area_in2",
  "chord_e_psi",
  "delta_a_in",
  "aspect_ratio_method",
] as const;

const KNOWN = new Set<string>([
  ...WOOD_SHEAR_WALL_SOURCED_KEYS,
  ...WOOD_SHEAR_WALL_SOURCED_KEYS.map((k) => `${k}_source`),
  ...WOOD_SHEAR_WALL_PLAIN_KEYS,
  "segments_json",
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places: number) => roundTo(v, places).toLocaleString("en-US", { maximumFractionDigits: places });
/** Sanitize text for sheet blocks: keep ASCII operators and strip pipe characters that break table cells. */
const text = (s: string) =>
  printableCalcText(s)
    .replace(/\|/g, "/")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "");

const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 20): CalcSheetInput => ({
  key,
  label: text(label),
  unit,
  bind: { from: "typed", value },
  basis: text(basis),
  maximumFractionDigits,
});

const given = (key: string, label: string, unit: string, { value, source }: Sourced) =>
  typed(key, label, unit, value, roundTo(value, 4) === value ? source : `Given ${value} (${source})`);

/** Build flat `CalcBlockSpec` options for `struct.wood_shear_wall`, chunking `segments_json` when longer than `CALC_OPTION_LENGTH`. */
export function woodShearWallSheetOptions(inputs: WoodShearWallInput, mark?: string): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {
    basis: inputs.basis,
    load_type: inputs.load_type,
    panel_grade: inputs.panel_grade,
    panel_thickness_in: inputs.panel_thickness_in,
    nail_size: inputs.nail_size,
    edge_nail_spacing_in: inputs.edge_nail_spacing_in,
    ...(inputs.field_nail_spacing_in !== undefined ? { field_nail_spacing_in: inputs.field_nail_spacing_in } : {}),
    ...(inputs.stud_spacing_in !== undefined ? { stud_spacing_in: inputs.stud_spacing_in } : {}),
    ...(inputs.blocked !== undefined ? { blocked: inputs.blocked } : {}),
    ...(inputs.sheathing_sides !== undefined ? { sheathing_sides: inputs.sheathing_sides } : {}),
    ...(inputs.hold_down_face !== undefined ? { hold_down_face: inputs.hold_down_face } : {}),
    v_demand_kip: inputs.v_demand_kip,
    ...(inputs.chord_area_in2 !== undefined ? { chord_area_in2: inputs.chord_area_in2 } : {}),
    ...(inputs.chord_e_psi !== undefined ? { chord_e_psi: inputs.chord_e_psi } : {}),
    ...(inputs.delta_a_in !== undefined ? { delta_a_in: inputs.delta_a_in } : {}),
    ...(inputs.aspect_ratio_method !== undefined ? { aspect_ratio_method: inputs.aspect_ratio_method } : {}),
    specific_gravity: inputs.specific_gravity.value,
    specific_gravity_source: inputs.specific_gravity.source,
    nominal_unit_shear_plf: inputs.nominal_unit_shear_plf.value,
    nominal_unit_shear_plf_source: inputs.nominal_unit_shear_plf.source,
    ...(inputs.apparent_shear_stiffness_kips_in
      ? {
          apparent_shear_stiffness_kips_in: inputs.apparent_shear_stiffness_kips_in.value,
          apparent_shear_stiffness_kips_in_source: inputs.apparent_shear_stiffness_kips_in.source,
        }
      : {}),
    ...(inputs.sds ? { sds: inputs.sds.value, sds_source: inputs.sds.source } : {}),
    ...(inputs.drift_shear_kip ? { drift_shear_kip: inputs.drift_shear_kip.value, drift_shear_kip_source: inputs.drift_shear_kip.source } : {}),
    ...(inputs.dead_load_factor ? { dead_load_factor: inputs.dead_load_factor.value, dead_load_factor_source: inputs.dead_load_factor.source } : {}),
    ...(inputs.hold_down_capacity_kip ? { hold_down_capacity_kip: inputs.hold_down_capacity_kip.value, hold_down_capacity_kip_source: inputs.hold_down_capacity_kip.source } : {}),
    ...(inputs.anchor_bolt_capacity_kip ? { anchor_bolt_capacity_kip: inputs.anchor_bolt_capacity_kip.value, anchor_bolt_capacity_kip_source: inputs.anchor_bolt_capacity_kip.source } : {}),
    ...(inputs.cd ? { cd: inputs.cd.value, cd_source: inputs.cd.source } : {}),
    ...(inputs.ie ? { ie: inputs.ie.value, ie_source: inputs.ie.source } : {}),
    ...(inputs.allowable_drift_ratio ? { allowable_drift_ratio: inputs.allowable_drift_ratio.value, allowable_drift_ratio_source: inputs.allowable_drift_ratio.source } : {}),
    ...(mark !== undefined ? { mark } : {}),
  };
  const encoded = JSON.stringify(inputs.segments);
  if (encoded.length <= CALC_OPTION_LENGTH) out.segments_json = encoded;
  else Object.assign(out, optionPieces("segments_json_", encoded));
  return out;
}

/** Parse flat sheet options into the calc's input shape. Unknown or conflicting options are refused, never dropped. */
export function woodShearWallInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k) && !/^segments_json_\d+$/.test(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The wood shear wall block doesn't take ${unknown.join(", ")}: pass valid struct.wood_shear_wall options and segments_json (or segments_json_0, ...).`,
    };
  }
  const pieces = readOptionPieces(opts, "segments_json_");
  if (pieces !== null && typeof pieces === "object" && "refused" in pieces) return pieces;
  if (pieces !== null && opts.segments_json !== undefined) return { refused: "Provide either segments_json or its numbered pieces, not both." };
  const rawSegments = pieces ?? (typeof opts.segments_json === "string" ? opts.segments_json : null);
  if (rawSegments === null) return { refused: "The wood shear wall block requires segments_json (or segments_json_0, ...)." };

  let segments: unknown;
  try {
    segments = JSON.parse(rawSegments);
  } catch {
    return { refused: "The wood shear wall block's segments_json is not valid JSON." };
  }

  const inputs: Record<string, unknown> = { segments };
  for (const key of WOOD_SHEAR_WALL_PLAIN_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  for (const key of WOOD_SHEAR_WALL_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  return { inputs };
}

export function woodShearWallSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = woodShearWallInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = woodShearWallInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { refused: `The wood shear wall block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}` };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runWoodShearWall>["detail"];
  try {
    r = runWoodShearWall(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = request.options?.mark;
  const assemblyNote = `${r.panelThicknessIn} in ${r.panelGrade === "structural_i" ? "Structural I" : "Sheathing"}, ${r.nailSize.replace("_", " ")} @ ${r.edgeNailSpacingIn} in edge / ${r.fieldNailSpacingIn} in field, studs @ ${r.studSpacingIn} in, ${r.blocked ? "blocked" : "unblocked"}, ${r.sheathingSides} side(s)`;

  const shearStatus = woodShearStatus(i, r.maxShearUtilization);
  const missingFace = i.nail_size === "10d_common" && i.hold_down_face === undefined;
  const inputs: CalcSheetInput[] = [
    given("v_n", "Tabulated single-face nominal unit shear v_n", "plf", i.nominal_unit_shear_plf),
    given("g", "Framing specific gravity G", "1", i.specific_gravity),
    typed("sides", "Identically sheathed faces", "1", r.sheathingSides, assemblyNote, 0),
    typed("c_g", "Specific gravity factor C_G = min(1, 1 - (0.50 - G))", "1", r.cgFactor, `SDPWS-2021 ${EQ.table43A} Footnote on G`, 4),
    typed("c_ub", "Unblocked shear wall factor C_ub", "1", r.cubFactor, r.blocked ? "Blocked wall (C_ub = 1.0)" : `SDPWS-2021 ${EQ.unblockedFactor} (${r.studSpacingIn} in studs, ${r.fieldNailSpacingIn} in field)`, 4),
    typed("c_10d", "10d inside hold-down factor", "1", r.tenDFactor, r.tenDFactor < 1 ? `SDPWS-2021 ${EQ.table43A} Footnote 10 (inside hold-down)` : missingFace ? "Face missing. Unreduced value for comparison only." : "Not reduced (1.0)", 4),
    ...(i.sds ? [typed("sds", "S_DS used for Ev", "g", i.sds.value, i.sds.source)] : []),
    ...(i.drift_shear_kip ? [typed("drift_v", "Drift shear", "kip", i.drift_shear_kip.value, i.drift_shear_kip.source)] : []),
    typed("design_factor", `Design conversion factor (${r.basis} ${r.loadType})`, "1", r.designFactorValue, `SDPWS-2021 ${EQ.designFactor} (${r.designFactorLabel})`, 6),
    typed("v_demand", `Applied wall-line shear V (${r.basis} ${r.loadType})`, "kip", r.vDemandKip, `Across ${r.segments.length} full-height segment(s), sum(b) = ${fmt(r.totalLengthFt, 2)} ft`, 3),
    ...(i.apparent_shear_stiffness_kips_in ? [given("g_a_single", "Single-face apparent shear stiffness G_a (kips/in)", "1", i.apparent_shear_stiffness_kips_in)] : []),
    ...(r.maxShearUtilization !== null ? [typed("max_shear_util", "Governing shear utilization v / v_cap", "1", r.maxShearUtilization, shearStatus === "OPEN" ? "Face missing" : r.shearPasses ? "PASS (<= 1.00)" : "FAIL (> 1.00)", 4)] : []),
    ...(r.maxDesignDeflectionIn !== null ? [typed("max_defl_in", "Peak design shear wall deflection", "in", r.maxDesignDeflectionIn, r.driftAmplificationFactor !== 1 ? `Includes C_d/I_e = ${fmt(r.driftAmplificationFactor, 3)}` : "Unamplified Eq. 4.3-1", 4)] : []),
  ];

  const steps: CalcSheetStep[] = [
    { key: "v_n_adj", label: "Adjusted nominal unit shear v_n,adj = v_n * sides * C_G * C_ub * C_10d", formula: "{v_n} * {sides} * {c_g} * {c_ub} * {c_10d}", unit: "plf" },
    { key: "base_cap", label: `Base ${r.basis} design unit shear capacity (before C_ar)`, formula: "{v_n_adj} * {design_factor}", unit: "plf" },
    ...(r.maxShearUtilization !== null
      ? [{ key: "gov_shear_util_pct", label: "Governing shear utilization (%)", formula: "{max_shear_util} * 100", unit: "%" }]
      : []),
  ];

  const sections: NonNullable<CalcSheetSpec["sections"]>[number][] = [
    {
      title: `Shear, overturning, hold-down & sill anchor bolts (SDPWS-2021 ${EQ.designFactor}, ${EQ.table433})`,
      headers: ["Seg", "b x h (ft)", "h/b", "C_ar", "v (plf)", "Cap (plf)", "Shear", "T_HD (kip)", "C_ch (kip)", "Anchors"],
      rows: r.segments.map((s) => [
        text(s.id),
        `${fmt(s.lengthFt, 2)} x ${fmt(s.heightFt, 2)}`,
        `${fmt(s.aspectRatio, 2)}${s.aspectRatioPass ? "" : " NG"}`,
        s.aspectFactor !== null ? fmt(s.aspectFactor, 3) : "FAIL",
        s.unitShearPlf !== null ? fmt(s.unitShearPlf, 1) : "—",
        s.designCapacityPlf !== null ? fmt(s.designCapacityPlf, 1) : "N/P",
        s.aspectRatioPass && s.shearUtilization !== null ? `${fmt(s.shearUtilization, 3)} ${woodShearStatus(i, s.shearUtilization)}` : "FAIL h/b",
        s.holdDownTensionKip !== null
          ? s.holdDownUtilization !== null
            ? `${fmt(s.holdDownTensionKip, 2)} (${fmt(s.holdDownUtilization, 2)} ${s.holdDownPass ? "OK" : "NG"})`
            : fmt(s.holdDownTensionKip, 2)
          : "—",
        s.chordCompressionKip !== null ? fmt(s.chordCompressionKip, 2) : "—",
        s.requiredAnchorSpacingIn !== null && s.requiredAnchorCount !== null
          ? `${s.requiredAnchorCount} @ <=${fmt(s.requiredAnchorSpacingIn, 1)} in`
          : "N/C",
      ]),
    },
    {
      title: `Three-term shear wall deflection & drift (SDPWS-2021 ${EQ.deflection})`,
      headers: ["Seg", "Bend (in)", "Shear (in)", "Anch (in)", "delta_sw (in)", "Design (in)", "Drift ratio", "Allow (in)", "Check"],
      rows: r.segments.map((s) => [
        text(s.id),
        s.deflectionBendIn !== null ? fmt(s.deflectionBendIn, 4) : "N/C",
        s.deflectionShearIn !== null ? fmt(s.deflectionShearIn, 4) : "N/C",
        s.deflectionAnchIn !== null ? fmt(s.deflectionAnchIn, 4) : "N/C",
        s.deflectionTotalIn !== null ? fmt(s.deflectionTotalIn, 4) : "N/C",
        s.designDeflectionIn !== null ? fmt(s.designDeflectionIn, 4) : "N/C",
        s.driftRatio !== null ? fmt(s.driftRatio, 5) : "N/C",
        s.allowableDriftIn !== null ? fmt(s.allowableDriftIn, 3) : "N/C",
        s.driftPass === null || s.driftUtilization === null ? "Not checked" : `${fmt(s.driftUtilization, 3)} ${s.driftPass ? "PASS" : "FAIL"}`,
      ]),
    },
  ];

  // An invalid aspect ratio leaves the line maximum unknown. Other segments may still be overloaded.
  const shearExceeded = r.segments.some((s) => woodShearStatus(i, s.shearUtilization) === "FAIL");
  const overallWord = r.passes
    ? `PASS (${r.basis} ${r.loadType}; shear${r.holdDownPasses === true ? ", hold-down" : ""}${r.driftPasses === true ? ", drift" : ""} within limits)`
    : r.aspectRatioPasses && !shearExceeded && r.holdDownPasses !== false && r.driftPasses !== false
    ? missingFace ? "INCOMPLETE (state the hold-down face for 10d common nails)" : "INCOMPLETE (supply missing hold-down or drift inputs)"
    : `FAIL (${[!r.aspectRatioPasses ? "aspect ratio > Table 4.3.3 limit" : null, shearExceeded ? "unit shear exceeded" : null, r.holdDownPasses === false ? "hold-down capacity exceeded" : null, r.driftPasses === false ? "allowable drift exceeded" : null].filter(Boolean).join("; ")})`;

  return {
    template: WOOD_SHEAR_WALL_SHEET_ID,
    title: text(`Wood structural panel shear wall design (SDPWS-2021 Ch. 4)${typeof mark === "string" && mark.trim() ? ` — ${mark.trim()}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: `ANSI/AWC SDPWS ${EQ.designFactor} & ${EQ.table43A}`, edition: "2021", note: text(`Assembly: ${assemblyNote}; ${r.designFactorLabel}; C_G = ${fmt(r.cgFactor, 3)}`) },
      { section: `ANSI/AWC SDPWS ${EQ.table433}, ${EQ.aspectFactor} & ${EQ.lineDistribution}`, edition: "2021", note: text(`Max h/b = ${r.maxAspectRatio}:1; aspect factor method: ${r.aspectRatioMethod === "two_b_over_h" ? "2b/h" : "1.25 - 0.125(h/b)"}`) },
      { section: `ANSI/AWC SDPWS ${EQ.deflection}`, edition: "2021", note: text(`delta_sw = 8vh^3/(EAb) + vh/(1000Ga) + h*Delta_a/b${!r.blocked ? " (unblocked: v/C_ub per 4.3.4.3)" : ""}${r.driftAmplificationFactor !== 1 ? `; seismic C_d/I_e = ${fmt(r.driftAmplificationFactor, 3)}` : ""}`) },
      { section: "Summary", note: text(overallWord) },
      { section: "Basis", note: text(WOOD_SHEAR_WALL_INPUTS_NOTE) },
      { section: "Not checked here", note: text(WOOD_SHEAR_WALL_SCOPE_NOTE) },
    ],
    sections,
    result: r.maxShearUtilization !== null
      ? { key: "gov_shear_util_pct", label: `Governing ${r.basis} shear utilization (%)` }
      : { key: "base_cap", label: `Base ${r.basis} design unit shear capacity (plf)` },
  };
}

export const WOOD_SHEAR_WALL_SHEET: CalcSheetTemplateRow = {
  id: WOOD_SHEAR_WALL_SHEET_ID,
  label: "Wood structural panel shear wall design (AWC SDPWS-2021 Ch. 4)",
  discipline: "structure",
  build: (_model, request) => woodShearWallSheetSpec(request),
  // Every input is on the block: no element edit changes what it prints.
  additionalReads: () => () => false,
};
