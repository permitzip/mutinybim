// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  AISC_DG1_FACTORS,
  STEEL_BASE_PLATE_CALC_ID,
  STEEL_BASE_PLATE_INPUTS_NOTE,
  STEEL_BASE_PLATE_SCOPE_NOTE,
  runSteelBasePlate,
  steelBasePlateInputSchema,
  type SteelBasePlateInput,
} from "./steel-base-plate";

/**
 * `struct.steel_base_plate` as a live calculation block on a sheet.
 * Flat options mirror the calc input with `<key>_source` beside each sourced
 * material strength (`plate_fy_ksi`, `concrete_fc_ksi`). Unknown options or
 * invalid geometry/equilibrium inputs are refused cleanly.
 */

export const STEEL_BASE_PLATE_SHEET_ID = STEEL_BASE_PLATE_CALC_ID;

export const STEEL_BASE_PLATE_SOURCED_KEYS = ["plate_fy_ksi", "concrete_fc_ksi", "anchor_group_available_kip"] as const;
export const STEEL_BASE_PLATE_NUMBER_KEYS = [
  "column_d_in",
  "column_bf_in",
  "plate_n_in",
  "plate_b_in",
  "plate_thickness_in",
  "support_area_a2_in2",
  "axial_kip",
  "moment_kip_ft",
  "anchor_edge_distance_in",
] as const;

const KNOWN = new Set<string>([
  ...STEEL_BASE_PLATE_SOURCED_KEYS,
  ...STEEL_BASE_PLATE_SOURCED_KEYS.map((k) => `${k}_source`),
  ...STEEL_BASE_PLATE_NUMBER_KEYS,
  "basis",
  "section",
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) =>
  roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
const text = (s: string) => printableCalcText(s).replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "Sec. ");

/** Serialize structured calc inputs (+ optional mark) into flat sheet block options. */
export function steelBasePlateSheetOptions(
  input: SteelBasePlateInput,
  mark?: string,
): Record<string, string | number> {
  const out: Record<string, string | number> = {
    plate_n_in: input.plate_n_in,
    plate_b_in: input.plate_b_in,
    plate_thickness_in: input.plate_thickness_in,
    plate_fy_ksi: input.plate_fy_ksi.value,
    plate_fy_ksi_source: input.plate_fy_ksi.source,
    concrete_fc_ksi: input.concrete_fc_ksi.value,
    concrete_fc_ksi_source: input.concrete_fc_ksi.source,
    axial_kip: input.axial_kip,
  };
  if (input.basis !== undefined) out.basis = input.basis;
  if (input.section !== undefined) out.section = input.section;
  if (input.column_d_in !== undefined) out.column_d_in = input.column_d_in;
  if (input.column_bf_in !== undefined) out.column_bf_in = input.column_bf_in;
  if (input.support_area_a2_in2 !== undefined) out.support_area_a2_in2 = input.support_area_a2_in2;
  if (input.moment_kip_ft !== undefined) out.moment_kip_ft = input.moment_kip_ft;
  if (input.anchor_group_available_kip) {
    out.anchor_group_available_kip = input.anchor_group_available_kip.value;
    out.anchor_group_available_kip_source = input.anchor_group_available_kip.source;
  }
  if (input.anchor_edge_distance_in !== undefined) out.anchor_edge_distance_in = input.anchor_edge_distance_in;
  if (mark !== undefined && mark.trim()) out.mark = mark.trim();
  return out;
}

export function steelBasePlateInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The steel base plate block doesn't take ${unknown.join(", ")}: give plate_n_in, plate_b_in, plate_thickness_in, plate_fy_ksi + plate_fy_ksi_source, concrete_fc_ksi + concrete_fc_ksi_source, axial_kip, section or column_d_in + column_bf_in, and optional basis, support_area_a2_in2, moment_kip_ft, anchor_edge_distance_in, mark`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const key of STEEL_BASE_PLATE_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  for (const key of STEEL_BASE_PLATE_NUMBER_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  if (opts.basis !== undefined) inputs.basis = opts.basis;
  if (opts.section !== undefined) inputs.section = opts.section;
  return { inputs };
}

export function steelBasePlateSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = steelBasePlateInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = steelBasePlateInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The steel base plate block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runSteelBasePlate>["detail"];
  try {
    r = runSteelBasePlate(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = request.options?.mark;
  const basisUpper = r.basis.toUpperCase();
  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 20): CalcSheetInput => ({
    key,
    label: text(label),
    unit,
    bind: { from: "typed", value },
    basis: text(basis),
    maximumFractionDigits,
  });
  const given = (key: string, label: string, unit: string, { value, source }: Sourced) =>
    typed(key, label, unit, value, roundTo(value, 3) === value ? source : `Given ${value} (${source})`);

  const colBasis = r.columnSection
    ? `${r.columnSection} (${r.columnSource})`
    : "Explicit column dimensions";

  const inputs: CalcSheetInput[] = [
    typed("d", "Column depth d", "in", r.columnDIn, colBasis, 3),
    typed("bf", "Column flange width bf", "in", r.columnBfIn, colBasis, 3),
    typed("n_plate", "Base plate length N", "in", r.plateNIn, "Typed on the block", 3),
    typed("b_plate", "Base plate width B", "in", r.plateBIn, "Typed on the block", 3),
    typed("tp", "Supplied plate thickness tp", "in", r.plateThicknessIn, "Typed on the block", 3),
    ...(i.anchor_group_available_kip ? [given("anchor_group_available", "Available group tension", "kip", i.anchor_group_available_kip)] : []),
    given("fy", "Plate yield strength Fy", "ksi", i.plate_fy_ksi),
    given("fc", "Concrete strength f'c", "ksi", i.concrete_fc_ksi),
    typed("a2", "Concrete support area A2", "in2", r.supportAreaA2In2, r.supportAreaDefaulted ? "Omitted: defaulted conservatively to A2 = A1" : "Typed on the block", 2),
    typed("conf", "Confinement factor min(sqrt(A2/A1), 2)", "1", r.confinementFactor, r.confinementCapped ? "Capped at 2.0 per AISC 360-22 Eq. J8-2" : "sqrt(A2/A1) per AISC 360-22 Eq. J8-2", 4),
    typed("p_req", `Axial compression ${r.basis === "lrfd" ? "Pu" : "Pa"} (${basisUpper})`, "kip", r.axialKip, "Typed on the block", 2),
    ...(r.momentKipFt > 0
      ? [typed("m_req", `Strong-axis moment ${r.basis === "lrfd" ? "Mu" : "Ma"} (${basisUpper})`, "kip.ft", r.momentKipFt, "Typed on the block", 2)]
      : []),
    ...(r.anchorEdgeDistanceIn !== null && r.anchorCenterlineDistanceFIn !== null
      ? [typed("d_edge", "Anchor edge distance d_edge", "in", r.anchorEdgeDistanceIn, `f = N/2 - d_edge = ${fmt(r.anchorCenterlineDistanceFIn, 3)} in`, 3)]
      : []),
    typed("t_req", "Governing required plate thickness t_req", "in", r.requiredThicknessIn, `AISC DG1 (${r.regime.replace("_", " ")}, ${basisUpper})`, 3),
  ];

  const pcFormula =
    r.basis === "lrfd"
      ? `{pp} * ${AISC_DG1_FACTORS.lrfd.phiC}`
      : `{pp} / ${AISC_DG1_FACTORS.asd.omegaC}`;

  const steps: CalcSheetSpec["steps"] = [
    { key: "a1", label: "Plate area A1 = B x N", formula: "{b_plate} * {n_plate}", unit: "in2" },
    { key: "pp", label: "Nominal bearing Pp = 0.85 x f'c x A1 x conf", formula: "0.85 * {fc} * {a1} * {conf}", unit: "kip" },
    { key: "pc", label: `Available bearing Pc (${basisUpper})`, formula: pcFormula, unit: "kip" },
    { key: "fp_max", label: "Max available bearing stress fp,max = Pc / A1", formula: "{pc} / {a1}", unit: "ksi" },
    { key: "m_cant", label: "Cantilever m = (N - 0.95 x d) / 2", formula: "({n_plate} - 0.95 * {d}) / 2", unit: "in" },
    { key: "n_cant", label: "Cantilever n = (B - 0.80 x bf) / 2", formula: "({b_plate} - 0.80 * {bf}) / 2", unit: "in" },
    { key: "t_util", label: "Plate flexural utilization (t_req / tp)^2", formula: "({t_req} / {tp}) * ({t_req} / {tp})", unit: "1" },
  ];

  const regimeLabel =
    r.regime === "concentric"
      ? "Concentric axial compression"
      : r.regime === "small_moment"
        ? "Small-moment eccentric (e <= e_crit, no anchor tension)"
        : "Large-moment eccentric (e > e_crit, anchor tension required)";

  const checkRows: string[][] = [
    [
      "Concrete bearing (AISC Sec. J8)",
      `fp = ${fmt(r.actualBearingStressKsi, 3)} ksi`,
      `fp,max = ${fmt(r.maxBearingStressKsi, 3)} ksi`,
      fmt(r.bearingUtilization, 3),
      r.bearingPasses ? "PASS" : "FAIL",
    ],
    [
      "Base plate flexure (AISC DG1)",
      `t_req = ${fmt(r.requiredThicknessIn, 3)} in`,
      `tp = ${fmt(r.plateThicknessIn, 3)} in`,
      fmt(r.plateThicknessUtilization, 3),
      r.plateThicknessPasses ? "PASS" : "FAIL",
    ],
  ];

  if (r.regime === "large_moment") {
    checkRows.push([
      "Anchor rod tension (verify ACI 318 Ch. 17)",
      `${r.basis === "lrfd" ? "Tu" : "Ta"} = ${fmt(r.anchorTensionKip, 2)} kip`,
      i.anchor_group_available_kip ? `${fmt(i.anchor_group_available_kip.value, 2)} kip` : "Separate anchor check required",
      r.anchorUtilization === null ? "not checked" : fmt(r.anchorUtilization, 3),
      r.anchorUtilization === null ? "INCOMPLETE" : r.anchorUtilization <= 1 + 1e-9 ? "PASS" : "FAIL",
    ]);
  }

  return {
    template: STEEL_BASE_PLATE_SHEET_ID,
    title: text(`Steel column base plate (${basisUpper})${typeof mark === "string" && mark.trim() ? ` - ${mark.trim()}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: "AISC 360-22 Sec. J8", edition: "2022", note: `Concrete bearing Pp = 0.85 f'c A1 min(sqrt(A2/A1), 2.0); ${r.basis === "lrfd" ? "phi_c = 0.65, phi_b = 0.90" : "Omega_c = 2.31, Omega_b = 1.67"}` },
      { section: "AISC Design Guide 1", edition: "3rd Ed.", note: `${regimeLabel}; e = ${fmt(r.eccentricityIn, 3)} in, e_crit = ${fmt(r.criticalEccentricityIn, 3)} in, Y = ${fmt(r.bearingLengthYIn, 3)} in` },
      ...(r.regime === "large_moment"
        ? [{ section: "Anchor rods (ACI 318 Ch. 17)", note: `Required tension ${r.basis === "lrfd" ? "Tu" : "Ta"} = ${fmt(r.anchorTensionKip, 2)} kip (t_req,bearing = ${fmt(r.requiredThicknessBearingIn, 3)} in, t_req,tension = ${fmt(r.requiredThicknessTensionIn, 3)} in). Verify anchor steel & concrete breakout separately.` }]
        : []),
      { section: "Basis", note: text(STEEL_BASE_PLATE_INPUTS_NOTE) },
      { section: "Not checked here", note: text(STEEL_BASE_PLATE_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: `Design summary (${r.status.toUpperCase()})`,
        headers: ["Check", "Demand", "Capacity", "D/C ratio", "Status"],
        rows: checkRows,
      },
    ],
    result: { key: "t_util", label: `Governing plate flexural D/C (${r.status.toUpperCase()}, t_req = ${fmt(r.requiredThicknessIn, 3)} in)` },
  };
}

export const STEEL_BASE_PLATE_SHEET: CalcSheetTemplateRow = {
  id: STEEL_BASE_PLATE_SHEET_ID,
  label: "Steel column base plate bearing and flexure (AISC DG1 / J8)",
  discipline: "structure",
  build: (_model, request) => steelBasePlateSheetSpec(request),
  additionalReads: () => () => false,
};
