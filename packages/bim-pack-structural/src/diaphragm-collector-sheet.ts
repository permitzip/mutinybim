// SPDX-License-Identifier: Apache-2.0
import { CALC_OPTION_LENGTH, optionPieces, readOptionPieces, type CalcSheetBuildRequest, type CalcSheetInput, type CalcSheetSpec, type CalcSheetStep, type CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  ASCE7_22_COLLECTOR_REF,
  DIAPHRAGM_COLLECTOR_CALC_ID,
  DIAPHRAGM_COLLECTOR_INPUTS_NOTE,
  DIAPHRAGM_COLLECTOR_SCOPE_NOTE,
  diaphragmCollectorInputSchema,
  runDiaphragmCollector,
  type DiaphragmCollectorInput,
} from "./diaphragm-collector";

/**
 * `struct.asce7_diaphragm_collector` as a live calculation block on a sheet
 * (#76 / #2318). Reads nothing from the model: its flat options carry
 * `line_length_ft`, `diaphragm_reaction_kip` (+ `_source`), `segments_json`
 * (or chunked `segments_json_0`, ... via kernel `optionPieces`), optional
 * `omega0` (+ `_source`), `load_case`, `collector_capacity_kip` (+ `_source`),
 * `chord_span_ft`, `diaphragm_depth_ft`, `chord_capacity_kip` (+ `_source`),
 * `load_basis`, and `mark`. Validates and solves through the exact same schema
 * and solver as `CALC_POINT` so script and sheet outputs cannot diverge.
 */

export const DIAPHRAGM_COLLECTOR_SHEET_ID = DIAPHRAGM_COLLECTOR_CALC_ID;

export const DIAPHRAGM_COLLECTOR_SOURCED_KEYS = [
  "diaphragm_reaction_kip",
  "omega0",
  "fpx_collector_kip",
  "collector_capacity_kip",
  "chord_capacity_kip",
] as const;

export const DIAPHRAGM_COLLECTOR_PLAIN_KEYS = [
  "line_length_ft",
  "load_case",
  "chord_span_ft",
  "diaphragm_depth_ft",
  "load_basis",
  "sdc",
  "chord_support",
] as const;

const KNOWN = new Set<string>([
  ...DIAPHRAGM_COLLECTOR_SOURCED_KEYS,
  ...DIAPHRAGM_COLLECTOR_SOURCED_KEYS.map((k) => `${k}_source`),
  ...DIAPHRAGM_COLLECTOR_PLAIN_KEYS,
  "segments_json",
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) => roundTo(v, places).toLocaleString("en-US", { maximumFractionDigits: places });
const text = (s: string) => printableCalcText(s).replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "").replace(/\|/g, "/");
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

/** Build flat `CalcBlockSpec` options for `struct.asce7_diaphragm_collector`, chunking `segments_json` when longer than `CALC_OPTION_LENGTH`. */
export function diaphragmCollectorSheetOptions(inputs: DiaphragmCollectorInput, mark?: string): Record<string, string | number> {
  const out: Record<string, string | number> = {
    line_length_ft: inputs.line_length_ft,
    diaphragm_reaction_kip: inputs.diaphragm_reaction_kip.value,
    diaphragm_reaction_kip_source: inputs.diaphragm_reaction_kip.source,
    ...(inputs.sdc ? { sdc: inputs.sdc } : {}),
    ...(inputs.chord_support ? { chord_support: inputs.chord_support } : {}),
    ...(inputs.fpx_collector_kip ? { fpx_collector_kip: inputs.fpx_collector_kip.value, fpx_collector_kip_source: inputs.fpx_collector_kip.source } : {}),
    ...(inputs.omega0 ? { omega0: inputs.omega0.value, omega0_source: inputs.omega0.source } : {}),
    ...(inputs.load_case !== undefined ? { load_case: inputs.load_case } : {}),
    ...(inputs.collector_capacity_kip
      ? { collector_capacity_kip: inputs.collector_capacity_kip.value, collector_capacity_kip_source: inputs.collector_capacity_kip.source }
      : {}),
    ...(inputs.chord_span_ft !== undefined ? { chord_span_ft: inputs.chord_span_ft } : {}),
    ...(inputs.diaphragm_depth_ft !== undefined ? { diaphragm_depth_ft: inputs.diaphragm_depth_ft } : {}),
    ...(inputs.chord_capacity_kip
      ? { chord_capacity_kip: inputs.chord_capacity_kip.value, chord_capacity_kip_source: inputs.chord_capacity_kip.source }
      : {}),
    ...(inputs.load_basis !== undefined ? { load_basis: inputs.load_basis } : {}),
    ...(mark !== undefined ? { mark } : {}),
  };
  const encoded = JSON.stringify(inputs.segments);
  if (encoded.length <= CALC_OPTION_LENGTH) out.segments_json = encoded;
  else Object.assign(out, optionPieces("segments_json_", encoded));
  return out;
}

/** Parse flat sheet options into the calc's input shape. Unknown or conflicting options are refused, never dropped. */
export function diaphragmCollectorInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k) && !/^segments_json_\d+$/.test(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The diaphragm collector block doesn't take ${unknown.join(", ")}: give line_length_ft, diaphragm_reaction_kip (with diaphragm_reaction_kip_source), segments_json (or segments_json_0, ...), and optional omega0, collector_capacity_kip, chord_span_ft, diaphragm_depth_ft, chord_capacity_kip (each sourced key with <key>_source), load_case, load_basis and mark`,
    };
  }
  const pieces = readOptionPieces(opts, "segments_json_");
  if (pieces !== null && typeof pieces === "object" && "refused" in pieces) return pieces;
  if (pieces !== null && opts.segments_json !== undefined) return { refused: "Provide either segments_json or its numbered pieces, not both." };
  const rawSegments = pieces ?? (typeof opts.segments_json === "string" ? opts.segments_json : null);
  if (rawSegments === null) return { refused: "The diaphragm collector block requires segments_json (or segments_json_0, ...)" };
  let segments: unknown;
  try {
    segments = JSON.parse(rawSegments);
  } catch {
    return { refused: "The diaphragm collector block's segments_json is not valid JSON" };
  }

  const inputs: Record<string, unknown> = { segments };
  for (const key of DIAPHRAGM_COLLECTOR_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  for (const key of DIAPHRAGM_COLLECTOR_PLAIN_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  return { inputs };
}

export function diaphragmCollectorSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = diaphragmCollectorInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = diaphragmCollectorInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The diaphragm collector block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runDiaphragmCollector>["detail"];
  try {
    r = runDiaphragmCollector(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = request.options?.mark;
  const inputs: CalcSheetInput[] = [
    typed("l_line", "Collector line length L_line", "ft", i.line_length_ft, "Typed on the block", 3),
    given("v_line", "Diaphragm line reaction V_line", "kip", i.diaphragm_reaction_kip),
    typed("l_w", "Total resisting segment length L_w", "ft", r.totalResistingLengthFt, `Sum of ${r.segments.length} resisting segment(s)`, 3),
    typed("f_base", "Peak base collector axial force F_c,max", "kip", r.peakCollectorForceKip, `From axial force diagram at x = ${fmt(r.peakCollectorStationFt, 2)} ft (+/-)`, 3),
    ...(i.fpx_collector_kip ? [given("fpx", "Factored collector envelope from Fpx", "kip", i.fpx_collector_kip)] : []),
    ...(i.omega0 ? [given("omega0", "Overstrength factor Omega_0", "1", i.omega0)] : []),
    ...(i.collector_capacity_kip ? [given("c_avail", "Collector axial capacity C_avail", "kip", i.collector_capacity_kip)] : []),
    ...(r.chordChecked && r.chordSpanFt !== null && r.diaphragmDepthFt !== null
      ? [
          typed("chord_span", "Diaphragm chord span L", "ft", r.chordSpanFt, "Typed on the block", 3),
          typed("chord_depth", "Diaphragm depth d", "ft", r.diaphragmDepthFt, r.diaphragmDepthExplicit ? "Typed on the block" : "Defaulted to line_length_ft", 3),
        ]
      : []),
    ...(i.chord_capacity_kip ? [given("c_chord", "Chord axial capacity C_chord", "kip", i.chord_capacity_kip)] : []),
  ];

  const steps: CalcSheetStep[] = [
    { key: "v_d", label: "Diaphragm unit shear v_d = V_line / L_line", formula: "{v_line} / {l_line}", unit: "klf" },
    { key: "v_w", label: "Resisting segment unit shear v_w = V_line / L_w", formula: "{v_line} / {l_w}", unit: "klf" },
    { key: "f_gov", label: `${r.missingCriteria.length ? "Partial" : "Governing"} collector force (${r.governingBasis})`,
      formula: r.governingBasis === "fpx" ? "{fpx}" : r.omega0Applied ? "{omega0} * {f_base}" : "{f_base}", unit: "kip" },
    ...(r.collectorUtilization !== null
      ? [{ key: "collector_dc", label: "Collector axial utilization F_c,gov / C_avail", formula: "{f_gov} / {c_avail}", unit: "1" }]
      : []),
    ...(r.chordChecked
      ? [
          { key: "chord_moment", label: "Diaphragm bending moment", formula: i.chord_support === "cantilever" ? "{v_line} * {chord_span} / 2" : "{v_line} * {chord_span} / 4", unit: "kip.ft" },
          { key: "chord_force", label: "Diaphragm chord force T_c = C_c = M_u / d", formula: "{chord_moment} / {chord_depth}", unit: "kip" },
          ...(r.chordUtilization !== null
            ? [{ key: "chord_dc", label: "Chord axial utilization T_c / C_chord", formula: "{chord_force} / {c_chord}", unit: "1" }]
            : []),
        ]
      : []),
  ];

  const utilRows: string[][] = [
    [
      `Collector axial force (${r.governingBasis})`,
      `${fmt(r.governingCollectorForceKip, 2)} kip (+/-)`,
      i.collector_capacity_kip ? `${fmt(i.collector_capacity_kip.value, 2)} kip` : "not checked: collector_capacity_kip not given",
      r.collectorUtilization !== null ? `${fmt(r.collectorUtilization, 3)} (${r.collectorPasses ? "PASS" : "FAIL"})` : "not checked",
    ],
    ...(r.chordChecked
      ? [
          [
            "Diaphragm chord force T_c = C_c",
            `${fmt(r.chordForceKip ?? 0, 2)} kip`,
            i.chord_capacity_kip ? `${fmt(i.chord_capacity_kip.value, 2)} kip` : "not checked: chord_capacity_kip not given",
            r.chordUtilization !== null ? `${fmt(r.chordUtilization, 3)} (${r.chordPasses ? "PASS" : "FAIL"})` : "not checked",
          ],
        ]
      : []),
  ];

  const sections: NonNullable<CalcSheetSpec["sections"]>[number][] = [
    {
      title: "Collector axial force diagram F(x) (ASCE 7-22 12.10.2)",
      headers: ["Station", "x (ft)", "Location", "Base F(x) (kip)", "Mag F(x) (kip)", "Omega_0 Mag (kip)"],
      rows: r.stations.map((st) => [
        String(st.index),
        fmt(st.xFt, 2),
        text(st.label),
        fmt(st.axialForceKip, 2),
        fmt(st.absAxialForceKip, 2),
        st.absAxialForceOmega0Kip !== null ? fmt(st.absAxialForceOmega0Kip, 2) : "not checked",
      ]),
    },
    {
      title: "Vertical resisting segments and drag transfer",
      headers: ["Segment", "Start (ft)", "End (ft)", "L (ft)", "v_w (klf)", "Reaction R (kip)", "Peak Drag (kip)", "Omega_0 Drag (kip)"],
      rows: r.segments.map((seg) => [
        text(seg.id),
        fmt(seg.startFt, 2),
        fmt(seg.endFt, 2),
        fmt(seg.lengthFt, 2),
        fmt(seg.unitShearKlf, 3),
        fmt(seg.reactionKip, 2),
        fmt(seg.peakDragForceKip, 2),
        seg.peakDragForceOmega0Kip !== null ? fmt(seg.peakDragForceOmega0Kip, 2) : "not checked",
      ]),
    },
    {
      title: "Capacity utilization summary",
      headers: ["Demand", "Value", "Capacity", "D/C ratio"],
      rows: utilRows,
    },
  ];

  return {
    template: DIAPHRAGM_COLLECTOR_SHEET_ID,
    title: text(`Diaphragm collector and chord forces (ASCE 7-22 12.10.2)${typeof mark === "string" && mark.trim() ? ` — ${mark.trim()}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: `ASCE/SEI 7 ${text(ASCE7_22_COLLECTOR_REF.collectors)}`, edition: "7-22", note: `Collector axial force diagram integrating v_d = ${fmt(r.diaphragmUnitShearKlf, 3)} klf and v_w = ${fmt(r.wallUnitShearKlf, 3)} klf; equilibrium F(${fmt(r.lineLengthFt, 2)} ft) = ${fmt(r.equilibriumResidualKip, 4)} kip` },
      {
        section: `ASCE/SEI 7 ${text(ASCE7_22_COLLECTOR_REF.overstrength)}`,
        edition: "7-22",
        note: r.omega0Applied && i.omega0
          ? `Seismic overstrength factor Omega_0 = ${r.omega0Value} applied (${text(i.omega0.source)}); peak F_c,Omega0 = ${fmt(r.peakCollectorOmega0Kip ?? 0, 2)} kip (+/-)`
          : r.loadCase === "wind"
            ? "Not checked: load_case is wind (seismic overstrength factor Omega_0 not applied)"
            : "Not checked: omega0 was not given (peak_collector_omega0_kip is null)",
      },
      ...(r.chordChecked
        ? [
            {
              section: `ASCE/SEI 7 ${text(ASCE7_22_COLLECTOR_REF.chords)}`,
              edition: "7-22",
              note: `${i.chord_support === "cantilever" ? "Cantilever" : "Simple-span"} diaphragm moment M_u = ${fmt(r.chordMomentKipFt ?? 0, 2)} kip.ft, chord force T_c = C_c = ${fmt(r.chordForceKip ?? 0, 2)} kip (d = ${fmt(r.diaphragmDepthFt ?? 0, 2)} ft)`,
            },
          ]
        : []),
      ...(i.sdc ? [{ section: "Seismic design category", note: i.sdc }] : []),
      ...(r.missingCriteria.length ? [{ section: "Incomplete comparison", note: `Provide ${r.missingCriteria.join(", ")}` }] : []),
      ...(i.load_basis ? [{ section: "Load basis", note: `${i.load_basis} (no load-factor conversion applied)` }] : []),
      { section: "Load case", note: i.load_case },
      { section: "Basis", note: text(DIAPHRAGM_COLLECTOR_INPUTS_NOTE) },
      { section: "Not checked here", note: text(DIAPHRAGM_COLLECTOR_SCOPE_NOTE) },
    ],
    sections,
    result: {
      key: "f_gov",
      label: `${r.missingCriteria.length ? "Partial" : "Governing"} force (${r.governingBasis})`,
    },
  };
}

export const DIAPHRAGM_COLLECTOR_SHEET: CalcSheetTemplateRow = {
  id: DIAPHRAGM_COLLECTOR_SHEET_ID,
  label: "Diaphragm collector and chord forces (ASCE 7-22 12.10.2)",
  discipline: "structure",
  build: (_model, request) => diaphragmCollectorSheetSpec(request),
  // Every input is on the block: no element edit changes what it prints.
  additionalReads: () => () => false,
};
