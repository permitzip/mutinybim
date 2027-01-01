// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetStep, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  AISC_360_22_TENSION_GUSSET_EQ as EQ,
  STEEL_TENSION_GUSSET_CALC_ID,
  STEEL_TENSION_GUSSET_INPUTS_NOTE,
  runSteelTensionGusset,
  steelTensionGussetInputSchema,
  type SteelTensionGussetInput,
} from "./steel-tension-gusset";

/**
 * `struct.steel_tension_gusset` as a live calculation block on a sheet (#76).
 * Reads nothing from the model: flat options map 1:1 to the calc schema (with
 * optional `u_override` + `u_override_source` for sourced shear lag override).
 * Validates and solves through the exact same schema and solver as `CALC_POINT`
 * so script and sheet results can never diverge.
 */

export const STEEL_TENSION_GUSSET_SHEET_ID = STEEL_TENSION_GUSSET_CALC_ID;

export const STEEL_TENSION_GUSSET_PLAIN_KEYS = [
  "connection_type",
  "tu_kip",
  "pu_comp_kip",
  "ag_in2",
  "t_brace_in",
  "x_bar_in",
  "fy_brace_ksi",
  "fu_brace_ksi",
  "length_ft",
  "r_min_in",
  "u_bs",
  "brace_block_shear_mode",
  "t_gusset_in",
  "fy_gusset_ksi",
  "fu_gusset_ksi",
  "gusset_max_width_in",
  "gusset_le_in",
  "gusset_lv_in",
  "whitmore_buckling_length_in",
  "thornton_l1_in",
  "thornton_l2_in",
  "thornton_l3_in",
  "k_gusset",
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
  "weld_size_in",
  "fexx_ksi",
  "weld_length_in",
  "n_weld_lines",
  "weld_width_in",
  "weld_sides",
] as const;

const KNOWN = new Set<string>([
  ...STEEL_TENSION_GUSSET_PLAIN_KEYS,
  "u_override",
  "u_override_source",
  "brace_pn_kip",
  "brace_pn_kip_source",
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places: number) => roundTo(v, places).toLocaleString("en-US", { maximumFractionDigits: places });
const text = (s: string) => printableCalcText(s).replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "").replace(/\|/g, "/");
const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 4): CalcSheetInput => ({
  key,
  label: text(label),
  unit,
  bind: { from: "typed", value },
  basis: text(basis),
  maximumFractionDigits,
});
const given = (key: string, label: string, unit: string, { value, source }: Sourced) =>
  typed(key, label, unit, value, roundTo(value, 4) === value ? source : `Given ${value} (${source})`);

/** Build flat `CalcBlockSpec` options for `struct.steel_tension_gusset`. */
export function steelTensionGussetSheetOptions(inputs: SteelTensionGussetInput, mark?: string): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const key of STEEL_TENSION_GUSSET_PLAIN_KEYS) {
    const v = inputs[key];
    if (v !== undefined) out[key] = v;
  }
  if (inputs.brace_pn_kip) {
    out.brace_pn_kip = inputs.brace_pn_kip.value;
    out.brace_pn_kip_source = inputs.brace_pn_kip.source;
  }
  if (inputs.u_override !== undefined) {
    out.u_override = inputs.u_override.value;
    out.u_override_source = inputs.u_override.source;
  }
  if (mark !== undefined) out.mark = mark;
  return out;
}

/** Parse flat sheet options into the calc's input shape. Unknown options are refused, never dropped. */
export function steelTensionGussetInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The steel tension gusset block doesn't take ${unknown.join(", ")}.`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const key of STEEL_TENSION_GUSSET_PLAIN_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  if (opts.brace_pn_kip !== undefined || opts.brace_pn_kip_source !== undefined) {
    inputs.brace_pn_kip = { value: opts.brace_pn_kip, source: opts.brace_pn_kip_source };
  }
  if (opts.u_override !== undefined || opts.u_override_source !== undefined) {
    inputs.u_override = { value: opts.u_override, source: opts.u_override_source };
  }
  return { inputs };
}

export function steelTensionGussetSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = steelTensionGussetInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = steelTensionGussetInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The steel tension gusset block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runSteelTensionGusset>["detail"];
  try {
    r = runSteelTensionGusset(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = request.options?.mark;
  const inputs: CalcSheetInput[] = [
    typed("tu_kip", "Factored tension demand Tu", "kip", r.tuKip, "LRFD tension demand", 2),
    ...(i.brace_pn_kip ? [given("brace_pn_kip", "Brace compression Pn", "kip", i.brace_pn_kip)] : []),
    ...(r.puCompKip > 0 ? [typed("pu_comp_kip", "Factored compression demand Pu", "kip", r.puCompKip, "LRFD compression demand (Thornton)", 2)] : []),
    typed("ag_in2", "Brace gross area Ag", "in2", r.braceAgIn2, `Fy = ${i.fy_brace_ksi} ksi, Fu = ${i.fu_brace_ksi} ksi, t = ${i.t_brace_in} in`, 3),
    typed("an_in2", "Brace net area An", "in2", r.braceAnIn2, r.connectionType === "bolted" ? `dh_eff = ${fmt(r.dHoleEffIn ?? 0, 4)} in (B4.3b)` : "Welded (An = Ag)", 3),
    i.u_override
      ? given("shear_lag_u", "Shear lag factor U", "1", i.u_override)
      : typed("shear_lag_u", "Shear lag factor U", "1", r.shearLagU, `l = ${fmt(r.connectionLengthIn, 2)} in, x_bar = ${fmt(i.x_bar_in, 3)} in (${r.shearLagBasis})`, 4),
    typed("whitmore_width_in", "Gusset Whitmore width lw", "in", r.whitmoreWidthIn, `t_g = ${i.t_gusset_in} in, Fy = ${i.fy_gusset_ksi} ksi, Fu = ${i.fu_gusset_ksi} ksi${r.whitmoreTruncated ? " (truncated)" : ""}`, 3),
    typed("governing_phi_rn", "Governing available strength phi*Rn", "kip", r.governingPhiRnKip, text(r.governingCheckLabel), 2),
    typed("governing_dcr", "Governing demand-to-capacity ratio", "1", r.governingDcr, r.passes ? "PASS (DCR <= 1.00)" : "FAIL (DCR > 1.00)", 4),
  ];

  const steps: CalcSheetStep[] = [
    { key: "brace_ae", label: "Brace effective net area Ae = U * An", formula: "{shear_lag_u} * {an_in2}", unit: "in2" },
    { key: "peak_dcr", label: "Governing demand-to-capacity ratio (DCR)", formula: "{governing_dcr}", unit: "1" },
  ];

  const connSummaryRows: string[][] =
    r.connectionType === "bolted"
      ? [
          ["Mode", `Bolted (${i.bolt_grade ?? `Fnv ${r.fnvKsi ?? 0} ksi`}, d = ${fmt(i.d_bolt_in ?? 0, 4)} in)`],
          ["Pattern", `${i.n_rows ?? 0} rows x ${i.n_lines ?? 0} line(s), ${i.n_shear_planes ?? 0} shear plane(s), l = ${fmt(r.connectionLengthIn, 2)} in`],
          ["Detailing", `s = ${fmt(i.s_in ?? 0, 2)} in, le = ${fmt(i.le_in ?? 0, 2)} in, lv = ${fmt(i.lv_in ?? 0, 2)} in${i.g_in ? `, g = ${fmt(i.g_in, 2)} in` : ""}`],
          ["Slenderness", r.slendernessRatio !== null ? `L/r = ${fmt(r.slendernessRatio, 1)} (${r.slendernessOk ? "OK <= 300" : "WARN > 300"})` : "Not checked"],
        ]
      : [
          ["Mode", `Welded (FEXX = ${i.fexx_ksi ?? 0} ksi, w = ${fmt(i.weld_size_in ?? 0, 4)} in)`],
          ["Pattern", `${i.n_weld_lines ?? 0} lines x ${fmt(i.weld_length_in ?? 0, 2)} in = ${fmt(r.totalWeldLengthIn ?? 0, 1)} in total, width = ${fmt(i.weld_width_in ?? 0, 2)} in`],
          ["Gusset planes", `${r.gussetWeldShearPlanes ?? 0} through-thickness shear plane(s), lw = ${fmt(r.whitmoreWidthIn, 2)} in`],
          ["Slenderness", r.slendernessRatio !== null ? `L/r = ${fmt(r.slendernessRatio, 1)} (${r.slendernessOk ? "OK <= 300" : "WARN > 300"})` : "Not checked"],
        ];

  const sections: NonNullable<CalcSheetSpec["sections"]>[number][] = [
    {
      title: "Connection & geometry summary",
      headers: ["Item", "Value"],
      rows: connSummaryRows,
    },
    {
      title: "AISC 360-22 Chapters D, E & J limit state checks (LRFD)",
      headers: ["Limit state", "Clause", "phi", "phi*Rn (kip)", "Demand (kip)", "DCR", "Status"],
      rows: r.checks.map((c) => [
        text(c.label),
        text(c.clause),
        c.phi !== null ? fmt(c.phi, 2) : "—",
        c.phiRnKip !== null ? fmt(c.phiRnKip, 1) : "—",
        c.demandKip !== null ? fmt(c.demandKip, 1) : "—",
        c.dcr !== null ? fmt(c.dcr, 3) : "—",
        c.status === "checked" ? (c.passes ? "PASS" : "FAIL") : c.status === "not_applicable" ? "N/A" : "N/C",
      ]),
    },
  ];

  const overallWord = r.passes
    ? `PASS — governing: ${text(r.governingCheckLabel)} (phi*Rn = ${fmt(r.governingPhiRnKip, 1)} kip, DCR = ${fmt(r.governingDcr, 3)})`
    : `FAIL — governing: ${text(r.governingCheckLabel)} (phi*Rn = ${fmt(r.governingPhiRnKip, 1)} kip, DCR = ${fmt(r.governingDcr, 3)})`;

  return {
    template: STEEL_TENSION_GUSSET_SHEET_ID,
    title: text(`Steel tension brace & gusset plate (AISC 360-22 Ch. D & J)${typeof mark === "string" && mark.trim() ? ` — ${mark.trim()}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: `AISC 360-22 ${text(EQ.braceYield)}, ${text(EQ.braceRupture)}`, edition: "2022", note: `Brace yielding phi*Pn = ${fmt(r.braceYieldPhiPnKip, 1)} kip; rupture phi*Pn = ${fmt(r.braceRupturePhiPnKip, 1)} kip (U = ${fmt(r.shearLagU, 4)})` },
      { section: `AISC 360-22 ${text(EQ.blockShear)}`, edition: "2022", note: `Brace block shear = ${fmt(r.braceBlockShearPhiRnKip, 1)} kip${r.gussetBlockShearPhiRnKip !== null ? `; gusset block shear = ${fmt(r.gussetBlockShearPhiRnKip, 1)} kip` : ""}` },
      { section: `AISC 360-22 ${text(EQ.whitmoreYield)}, ${text(EQ.whitmoreRupture)}`, edition: "2022", note: `Whitmore lw = ${fmt(r.whitmoreWidthIn, 2)} in; yield = ${fmt(r.gussetWhitmoreYieldPhiRnKip, 1)} kip, rupture = ${fmt(r.gussetWhitmoreRupturePhiRnKip, 1)} kip` },
      ...(r.puCompKip > 0 && r.gussetCompPhiPnKip !== null && r.gussetKlOverR !== null && r.thorntonLengthIn !== null && r.gussetFcrKsi !== null
        ? [{ section: `AISC 360-22 ${text(EQ.gussetCompBuckling)}`, edition: "2022", note: `Thornton L_avg = ${fmt(r.thorntonLengthIn, 2)} in, KL/rg = ${fmt(r.gussetKlOverR, 1)}, Fcr = ${fmt(r.gussetFcrKsi, 2)} ksi, phi*Pn = ${fmt(r.gussetCompPhiPnKip, 1)} kip` }]
        : []),
      { section: "Summary", note: overallWord },
      { section: "Basis", note: text(STEEL_TENSION_GUSSET_INPUTS_NOTE) },
      { section: "Not checked here", note: "gusset-to-beam/column interface welds or bolts (Uniform Force Method), AISC 341 seismic SCBF ductility rules, and slip-critical serviceability" },
    ],
    sections,
    result: { key: "peak_dcr", label: "Governing demand-to-capacity ratio (DCR)" },
  };
}

export const STEEL_TENSION_GUSSET_SHEET: CalcSheetTemplateRow = {
  id: STEEL_TENSION_GUSSET_SHEET_ID,
  label: "Steel tension brace & gusset plate (AISC 360-22 Ch. D & J)",
  discipline: "structure",
  build: (_model, request) => steelTensionGussetSheetSpec(request),
  // Every input is on the block: no element edit changes what it prints.
  additionalReads: () => () => false,
};
