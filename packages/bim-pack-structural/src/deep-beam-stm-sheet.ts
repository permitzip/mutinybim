// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  DEEP_BEAM_STM_CALC_ID,
  DEEP_BEAM_STM_INPUTS_NOTE,
  DEEP_BEAM_STM_SCOPE_NOTE,
  deepBeamStmInputSchema,
  runDeepBeamStm,
  type DeepBeamStmInput,
} from "./deep-beam-stm";

/**
 * `struct.deep_beam_stm` as a live calculation block on a structural sheet
 * (ACI 318-19 Chapter 23 Strut-and-Tie Method & §9.9 Deep Beams).
 * All options are flat scalars; cell text never contains pipe (`|`) glyphs.
 */

export const DEEP_BEAM_STM_SHEET_ID = DEEP_BEAM_STM_CALC_ID;

export const DEEP_BEAM_STM_NUMBER_KEYS = [
  "width_in",
  "depth_in",
  "clear_span_in",
  "center_span_in",
  "shear_span_in",
  "left_shear_span_in",
  "right_shear_span_in",
  "load_bearing_length_in",
  "support_bearing_length_in",
  "tie_centroid_from_bottom_in",
  "top_node_height_in",
  "fc_psi",
  "fy_psi",
  "lambda_concrete",
  "beta_c",
  "factored_point_load_kips",
  "concrete_unit_weight_pcf",
  "vertical_legs",
  "vertical_spacing_in",
  "vertical_steel_area_in2",
  "horizontal_legs",
  "horizontal_spacing_in",
  "horizontal_steel_area_in2",
  "provided_tie_area_in2",
  "tie_bar_count",
  "support_overhang_in",
  "end_cover_in",
  "hook_spacing_in",
  "hook_side_cover_in",
] as const;

export const DEEP_BEAM_STM_STRING_KEYS = [
  "mark",
  "load_configuration",
  "vertical_bar_size",
  "horizontal_bar_size",
  "tie_bar_size",
] as const;

export const DEEP_BEAM_STM_BOOL_KEYS = ["include_self_weight"] as const;

const KNOWN = new Set<string>([
  ...DEEP_BEAM_STM_NUMBER_KEYS,
  ...DEEP_BEAM_STM_STRING_KEYS,
  ...DEEP_BEAM_STM_BOOL_KEYS,
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) =>
  roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });

/** Clean sheet text: printable single-line glyphs and NEVER a pipe character (`|`) inside table cells. */
const text = (s: string) =>
  printableCalcText(s)
    .replace(/\|/g, ";")
    .replace(/\r?\n/g, " ")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "Sec. ");

/** Convert typed `DeepBeamStmInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function deepBeamStmSheetOptions(
  input: DeepBeamStmInput,
): { readonly options: Record<string, string | number | boolean> } | { readonly refused: string } {
  const parsed = deepBeamStmInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The deep beam STM block's inputs aren't valid: ${first ? `${first.path.join(".") || "inputs"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  const options: Record<string, string | number | boolean> = {
    width_in: i.width_in,
    depth_in: i.depth_in,
    load_configuration: i.load_configuration,
    load_bearing_length_in: i.load_bearing_length_in,
    support_bearing_length_in: i.support_bearing_length_in,
    tie_centroid_from_bottom_in: i.tie_centroid_from_bottom_in,
    fc_psi: i.fc_psi,
    fy_psi: i.fy_psi,
    lambda_concrete: i.lambda_concrete,
    beta_c: i.beta_c,
    factored_point_load_kips: i.factored_point_load_kips,
    include_self_weight: i.include_self_weight,
    concrete_unit_weight_pcf: i.concrete_unit_weight_pcf,
    vertical_legs: i.vertical_legs,
    horizontal_legs: i.horizontal_legs,
    tie_bar_size: i.tie_bar_size,
    support_overhang_in: i.support_overhang_in,
    end_cover_in: i.end_cover_in,
  };
  if (i.hook_spacing_in !== undefined) options.hook_spacing_in = i.hook_spacing_in;
  if (i.hook_side_cover_in !== undefined) options.hook_side_cover_in = i.hook_side_cover_in;
  if (i.mark !== undefined) options.mark = i.mark;
  if (i.clear_span_in !== undefined) options.clear_span_in = i.clear_span_in;
  if (i.center_span_in !== undefined) options.center_span_in = i.center_span_in;
  if (i.shear_span_in !== undefined) options.shear_span_in = i.shear_span_in;
  if (i.left_shear_span_in !== undefined) options.left_shear_span_in = i.left_shear_span_in;
  if (i.right_shear_span_in !== undefined) options.right_shear_span_in = i.right_shear_span_in;
  if (i.top_node_height_in !== undefined) options.top_node_height_in = i.top_node_height_in;
  if (i.vertical_bar_size !== undefined) options.vertical_bar_size = i.vertical_bar_size;
  if (i.vertical_spacing_in !== undefined) options.vertical_spacing_in = i.vertical_spacing_in;
  if (i.vertical_steel_area_in2 !== undefined) options.vertical_steel_area_in2 = i.vertical_steel_area_in2;
  if (i.horizontal_bar_size !== undefined) options.horizontal_bar_size = i.horizontal_bar_size;
  if (i.horizontal_spacing_in !== undefined) options.horizontal_spacing_in = i.horizontal_spacing_in;
  if (i.horizontal_steel_area_in2 !== undefined) options.horizontal_steel_area_in2 = i.horizontal_steel_area_in2;
  if (i.provided_tie_area_in2 !== undefined) options.provided_tie_area_in2 = i.provided_tie_area_in2;
  if (i.tie_bar_count !== undefined) options.tie_bar_count = i.tie_bar_count;
  return { options };
}

/** Rebuild structured `struct.deep_beam_stm` calc inputs from flat sheet block options. */
export function deepBeamStmInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The deep beam STM block doesn't take ${unknown.join(", ")}: give width_in, depth_in, shear_span_in (or left_shear_span_in + right_shear_span_in), load_bearing_length_in, support_bearing_length_in, tie_centroid_from_bottom_in, fc_psi, factored_point_load_kips, and optional geometry, grid, tie, and anchorage inputs.`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const key of [...DEEP_BEAM_STM_STRING_KEYS, ...DEEP_BEAM_STM_NUMBER_KEYS, ...DEEP_BEAM_STM_BOOL_KEYS]) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  return { inputs };
}

export function deepBeamStmSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = deepBeamStmInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = deepBeamStmInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The deep beam STM block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runDeepBeamStm>["detail"];
  try {
    r = runDeepBeamStm(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = typeof request.options?.mark === "string" && request.options.mark.trim() ? request.options.mark.trim() : r.mark;
  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 2): CalcSheetInput => ({
    key,
    label: text(label),
    unit,
    bind: { from: "typed", value },
    basis: text(basis),
    maximumFractionDigits,
  });

  const inputs: CalcSheetInput[] = [
    typed("bw", "Beam width bw", "in", r.widthIn, `h = ${r.depthIn} in, d = ${fmt(r.effectiveDepthIn, 1)} in, ln = ${fmt(r.clearSpanIn, 1)} in`),
    typed("jd", "Internal lever arm jd", "in", roundTo(r.leverArmIn, 2), `ws = ${fmt(r.topNodeHeightIn, 2)} in (${r.topNodeHeightSource}), wt = ${fmt(r.tieWidthIn, 1)} in`),
    typed("a_span", "Governing shear span a", "in", roundTo(r.governingShearSpanIn, 2), `${r.loadConfiguration}; min theta = ${fmt(r.strutAngleDeg, 2)} deg (${r.strutAngleOk ? "OK" : "FAIL < 25 deg"})`),
    typed("vu_kip", "Factored design shear Vu", "kip", roundTo(r.designShearKips, 2), `Pu = ${fmt(r.factoredPointLoadKips, 1)} kip; self-weight shear = ${fmt(r.selfWeightShearKips, 2)} kip`),
    typed("vn_cap", "Max shear capacity phi*Vn,max", "kip", roundTo(r.maxShearCapacityKips, 2), `ACI 318-19 9.9.2.1; f'c = ${r.fcPsi} psi, phi = ${r.phi}`),
    typed("fu_strut", "Diagonal strut force Fu,strut", "kip", roundTo(r.diagonalStrutForceKips, 2), `beta_s = ${fmt(r.betaS, 2)}, ws,ctrl = ${fmt(r.controllingStrutWidthIn, 2)} in (${r.controllingStrutEnd})`),
    typed("fns_cap", "Diagonal strut capacity phi*Fns", "kip", roundTo(r.diagonalStrutCapacityKips, 2), `fce,strut = ${fmt(r.strutFcePsi, 0)} psi, beta_c = ${r.betaC}`),
    typed("fu_tie", "Bottom tie tension Fu,tie", "kip", roundTo(r.tensionTieForceKips, 2), `As,req = ${fmt(r.requiredTieAreaIn2, 2)} in2; As,prov = ${fmt(r.providedTieAreaIn2, 2)} in2 (${r.tieSteelBasis})`),
    typed("fnt_cap", "Tension tie capacity phi*Fnt", "kip", roundTo(r.tieCapacityKips, 2), `fy = ${r.fyPsi} psi; suggested ${r.suggestedTieLayout}`),
  ];

  const trussRows: string[][] = [
    [
      "Deep-beam class (9.9.1.1)",
      `ln/h = ${fmt(r.clearSpanToDepthRatio, 2)}, a/h = ${fmt(r.shearSpanToDepthRatio, 2)}`,
      "ln/h <= 4.0 or a/h <= 2.0",
      r.isDeepBeam ? "Deep beam" : "Slender",
      r.isDeepBeam ? "STM" : "CHECK",
    ],
    [
      "Max shear cap (9.9.2.1)",
      `Vu = ${fmt(r.designShearKips, 1)} kip`,
      `phi*Vn,max = ${fmt(r.maxShearCapacityKips, 1)} kip`,
      fmt(r.shearCapDc, 3),
      r.shearCapOk ? "PASS" : "FAIL",
    ],
    [
      "Strut angle (23.2.7)",
      `L/R = ${fmt(r.sides.left.strutAngleDeg, 2)} / ${fmt(r.sides.right.strutAngleDeg, 2)} deg`,
      "theta >= 25.00 deg",
      fmt(r.strutAngleDc, 3),
      r.strutAngleOk ? "PASS" : "FAIL",
    ],
    [
      "Crack-control grid (23.5)",
      `rho_v = ${fmt(r.verticalSteelRatio, 4)}, rho_h = ${fmt(r.horizontalSteelRatio, 4)}`,
      `min 0.0025; s <= ${fmt(r.maxGridSpacingIn, 1)} in; beta_s=${fmt(r.betaS, 2)}`,
      r.crackControlDc !== null ? fmt(r.crackControlDc, 3) : "NONE",
      r.crackControlOk ? "PASS" : "FAIL",
    ],
  ];

  const capacityRows: string[][] = [
    ...(["left", "right"] as const).map((end) => {
      const side = r.sides[end];
      return [
        `${end} strut and nodes`,
        `CCC ${fmt(side.cccNode.governingDc, 3)}, CCT ${fmt(side.cctNode.governingDc, 3)}`,
        `Strut ${fmt(side.diagonalStrutForceKips, 1)} / ${fmt(side.diagonalStrutCapacityKips, 1)} kip`,
        fmt(side.diagonalStrutDc, 3),
        side.cccNode.ok && side.cctNode.ok && side.diagonalStrutDc <= 1 + 1e-6 ? "PASS" : "FAIL",
      ];
    }),
    [
      "Top CCC node (beta_n=1.0)",
      `brg ${fmt(r.cccNode.bearingDc, 3)}, back ${fmt(r.cccNode.backDc, 3)}, str ${fmt(r.cccNode.strutDc, 3)}`,
      `fce = ${fmt(r.cccFcePsi, 0)} psi; ws,top = ${fmt(r.cccNode.strutWidthIn, 2)} in`,
      fmt(r.cccNode.governingDc, 3),
      r.cccNode.ok ? "PASS" : "FAIL",
    ],
    [
      "Bottom CCT node (beta_n=0.80)",
      `brg ${fmt(r.cctNode.bearingDc, 3)}, back ${fmt(r.cctNode.backDc, 3)}, str ${fmt(r.cctNode.strutDc, 3)}`,
      `fce = ${fmt(r.cctFcePsi, 0)} psi; ws,bot = ${fmt(r.cctNode.strutWidthIn, 2)} in`,
      fmt(r.cctNode.governingDc, 3),
      r.cctNode.ok ? "PASS" : "FAIL",
    ],
    [
      "Diagonal bottle strut (23.4)",
      `Fu = ${fmt(r.diagonalStrutForceKips, 1)} kip`,
      `phi*Fns = ${fmt(r.diagonalStrutCapacityKips, 1)} kip (ws=${fmt(r.controllingStrutWidthIn, 2)} in)`,
      fmt(r.diagonalStrutDc, 3),
      r.diagonalStrutOk ? "PASS" : "FAIL",
    ],
    [
      "Bottom tension tie (23.7)",
      `Fu = ${fmt(r.tensionTieForceKips, 1)} kip (As,req=${fmt(r.requiredTieAreaIn2, 2)} in2)`,
      `phi*Fnt = ${fmt(r.tieCapacityKips, 1)} kip (As=${fmt(r.providedTieAreaIn2, 2)} in2)`,
      fmt(r.tensionTieDc, 3),
      r.tensionTieOk ? "PASS" : "FAIL",
    ],
    [
      "Tie anchorage (23.8 / 25.4.3)",
      `Available ${fmt(r.anchorageAvailableIn, 2)} in; psi_r ${r.hookPsiR}, psi_o ${r.hookPsiO}`,
      `ldh(${r.tieBarSize}) = ${fmt(r.hookDevelopmentIn, 2)} in; ld = ${fmt(r.straightDevelopmentIn, 1)} in`,
      r.hookAnchorageDc !== null ? fmt(r.hookAnchorageDc, 3) : "n/a",
      r.anchorageMode === "straight_ok" ? "STRAIGHT" : r.anchorageMode === "hooks_required_ok" ? "HOOKS OK" : "FAIL",
    ],
  ];

  const governingRows: string[][] = [
    [
      text(mark ?? "Deep Beam"),
      text(`${r.widthIn}x${r.depthIn} in, a=${fmt(r.governingShearSpanIn, 1)} in, f'c=${r.fcPsi} psi`),
      `Governing: ${r.governingCheck} (DC = ${fmt(r.governingDc, 3)})`,
      r.failedChecks.length === 0 ? "All STM checks satisfied" : text(`Failed: ${r.failedChecks.join(", ")}`),
      r.status,
    ],
  ];

  return {
    template: DEEP_BEAM_STM_SHEET_ID,
    title: text(`ACI 318-19 deep beam STM check${mark ? ` - ${mark}` : ""}`),
    inputs,
    lookups: [],
    steps: [
      { key: "shear_cap_ratio", label: "Deep-beam shear cap ratio Vu / (phi * Vn,max)", formula: "{vu_kip} / {vn_cap}", unit: "1" },
      { key: "strut_ratio", label: "Diagonal bottle-shaped strut D/C = Fu,strut / (phi * Fns)", formula: "{fu_strut} / {fns_cap}", unit: "1" },
      { key: "tie_ratio", label: "Bottom tension tie D/C = Fu,tie / (phi * Fnt)", formula: "{fu_tie} / {fnt_cap}", unit: "1" },
    ],
    checks: [],
    citations: [
      { section: "ACI 318-19 Sec. 9.9.1.1, 9.9.2.1, 9.9.3.1", edition: "2019", note: text("Deep beam classification, maximum shear cap phi*10*sqrt(f'c)*bw*d, and minimum distributed steel") },
      { section: "ACI 318-19 Ch. 23, Tables 23.4.3 & 23.9.2", edition: "2019", note: text("Strut angle >= 25 deg, bottle-shaped strut beta_s (0.75 vs 0.40), CCC/CCT nodal zone strengths, and tension ties") },
      { section: "ACI 318-19 Sec. 23.8.2 & 25.4.3", edition: "2019", note: text("Extended nodal zone tie anchorage vs standard 90-degree hook development length ldh") },
      { section: "Basis", note: text(DEEP_BEAM_STM_INPUTS_NOTE) },
      { section: "Not checked here", note: text(DEEP_BEAM_STM_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "Deep-beam geometry, shear cap, and crack-control grid",
        headers: ["Check", "Demand / Computed", "Capacity / Limit", "D/C / Mode", "Status"],
        rows: trussRows.map((row) => row.map(text)),
      },
      {
        title: "Nodal zones, diagonal strut, bottom tie, and anchorage",
        headers: ["Element / Node", "Demand / Faces", "Strength / Detailing", "D/C Ratio", "Status"],
        rows: capacityRows.map((row) => row.map(text)),
      },
      {
        title: "Governing deep-beam STM summary",
        headers: ["Mark", "Section & Concrete", "Governing Check", "Summary", "Status"],
        rows: governingRows.map((row) => row.map(text)),
      },
    ],
    result: { key: "strut_ratio", label: `Governing status: ${r.status} (${r.governingCheck}, DC ${fmt(r.governingDc, 3)})` },
  };
}

export const DEEP_BEAM_STM_SHEET: CalcSheetTemplateRow = {
  id: DEEP_BEAM_STM_SHEET_ID,
  label: "ACI 318-19 deep beam & transfer girder strut-and-tie (STM)",
  discipline: "structure",
  build: (_model, request) => deepBeamStmSheetSpec(request),
  additionalReads: () => () => false,
};
