// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  AISC360_22_SHEAR_TAB_EQ as EQ,
  STEEL_SHEAR_TAB_CALC_ID,
  STEEL_SHEAR_TAB_INPUTS_NOTE,
  STEEL_SHEAR_TAB_SCOPE_NOTE,
  runSteelShearTab,
  steelShearTabInputSchema,
  type SteelShearTabInput,
  type SteelShearTabLimitCheck,
} from "./steel-shear-tab";

/**
 * `struct.steel_shear_tab` as a live calculation block on a sheet.
 * Every material/fastener stress comes with its source (`<key>` and `<key>_source`);
 * unknown options are refused, never dropped. Prints every checked AISC 360-22
 * Chapter J limit state, marks the governing state, flags unchecked optional
 * limit states explicitly as "NOT CHECKED", and prints conventional shear tab
 * ductility/eccentricity notes.
 */

export const STEEL_SHEAR_TAB_SHEET_ID = STEEL_SHEAR_TAB_CALC_ID;

/** Inputs given as `{ value, source }`: on the block, `<key>` and `<key>_source`. */
export const STEEL_SHEAR_TAB_SOURCED_KEYS = [
  "bolt_fnv_ksi",
  "plate_fy_ksi",
  "plate_fu_ksi",
  "weld_fexx_ksi",
  "beam_fy_ksi",
  "beam_fu_ksi",
] as const;

/** Plain scalar inputs on the block. */
export const STEEL_SHEAR_TAB_PLAIN_KEYS = [
  "basis",
  "shear_kip",
  "bolt_count",
  "bolt_diameter_in",
  "hole_diameter_in",
  "bolt_spacing_in",
  "edge_vertical_in",
  "edge_horizontal_in",
  "eccentricity_in",
  "plate_thickness_in",
  "plate_length_in",
  "deformation_considered",
  "weld_size_in",
  "beam_web_thickness_in",
  "beam_edge_vertical_in",
  "beam_edge_horizontal_in",
] as const;

const KNOWN = new Set<string>([
  ...STEEL_SHEAR_TAB_SOURCED_KEYS,
  ...STEEL_SHEAR_TAB_SOURCED_KEYS.map((k) => `${k}_source`),
  ...STEEL_SHEAR_TAB_PLAIN_KEYS,
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) => roundTo(v, places).toLocaleString("en-US", { maximumFractionDigits: places });
const text = (s: string) => printableCalcText(s).replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "");

/** Flatten structured `SteelShearTabInput` (plus optional `mark`) into calc block options. */
export function steelShearTabSheetOptions(spec: SteelShearTabInput & { readonly mark?: string }): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (spec.mark !== undefined && spec.mark.trim() !== "") out.mark = spec.mark.trim();
  const srcRecord = spec as Readonly<Record<string, unknown>>;
  for (const key of STEEL_SHEAR_TAB_SOURCED_KEYS) {
    const raw = srcRecord[key];
    if (raw === undefined) continue;
    if (raw && typeof raw === "object" && "value" in raw && "source" in raw) {
      const s = raw as { readonly value: unknown; readonly source: unknown };
      if (typeof s.value === "number") out[key] = s.value;
      if (typeof s.source === "string") out[`${key}_source`] = s.source;
    }
  }
  for (const key of STEEL_SHEAR_TAB_PLAIN_KEYS) {
    const raw = srcRecord[key];
    if (raw !== undefined && (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean")) {
      out[key] = raw;
    }
  }
  return out;
}

/** Reconstruct `steelShearTabInputSchema` inputs from flat block options. Unknown options are refused. */
export function steelShearTabInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The steel shear tab block doesn't take ${unknown.join(", ")}: give ${STEEL_SHEAR_TAB_SOURCED_KEYS.join(", ")} each with a <key>_source, and ${STEEL_SHEAR_TAB_PLAIN_KEYS.join(", ")}`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const key of STEEL_SHEAR_TAB_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  for (const key of STEEL_SHEAR_TAB_PLAIN_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  return { inputs };
}

export function steelShearTabSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = steelShearTabInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = steelShearTabInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The steel shear tab block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let out: ReturnType<typeof runSteelShearTab>;
  try {
    out = runSteelShearTab(i);
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }
  const r = out.detail;
  const mark = request.options?.mark;
  const basisTag = r.basis === "lrfd" ? "LRFD" : "ASD";
  const capHeader = r.basis === "lrfd" ? "phi Rn (kip)" : "Rn / Omega (kip)";
  const factorHeader = r.basis === "lrfd" ? "phi" : "Omega";

  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 4): CalcSheetInput => ({
    key,
    label: text(label),
    unit,
    bind: { from: "typed", value },
    basis: text(basis),
    maximumFractionDigits,
  });
  const given = (key: string, label: string, unit: string, { value, source }: Sourced) =>
    typed(key, label, unit, value, roundTo(value, 3) === value ? source : `Given ${value} (${source})`);

  const inputs: CalcSheetInput[] = [
    typed("shear_demand", r.basis === "lrfd" ? "Required shear Vu" : "Required shear Va", "kip", r.shearKip, `${basisTag}, typed on the block`, 2),
    typed("bolt_count", "Bolt count n (single row)", "1", r.boltCount, "Typed on the block", 0),
    typed("bolt_diameter", "Bolt diameter db", "in", r.boltDiameterIn, `Ab = ${fmt(r.boltAreaIn2, 4)} in2`, 4),
    given("bolt_fnv", "Bolt nominal shear stress Fnv", "ksi", i.bolt_fnv_ksi),
    typed("hole_diameter", "Hole diameter dh", "in", r.holeDiameterIn, r.holeDiameterDefaulted ? "Table J3.3 default standard hole" : "Typed on the block", 4),
    typed("bolt_spacing", "Vertical bolt spacing s", "in", i.bolt_spacing_in, "Typed on the block", 3),
    typed("edge_vertical", "Vertical edge distance lev", "in", i.edge_vertical_in, "Typed on the block", 3),
    typed("edge_horizontal", "Horizontal edge distance leh", "in", i.edge_horizontal_in, `Conventional minimum 2 db = ${fmt(r.minHorizontalEdgeIn, 3)} in`, 3),
    ...(i.eccentricity_in !== undefined ? [typed("eccentricity", "Weld-to-bolt eccentricity a", "in", i.eccentricity_in, r.conventionalEccentricityOk ? "Conventional limit a <= 3.5 in OK" : "Exceeds 3.5 in conventional limit", 3)] : []),
    typed("plate_thickness", "Plate thickness tp", "in", i.plate_thickness_in, `Conventional maximum ${fmt(r.plateDuctilityLimitIn, 4)} in (plate or beam web)`, 4),
    typed("plate_length", "Plate length Lp", "in", i.plate_length_in, `Minimum (n-1)s + 2lev = ${fmt((r.boltCount - 1) * i.bolt_spacing_in + 2 * i.edge_vertical_in, 3)} in`, 3),
    given("plate_fy", "Plate yield stress Fy", "ksi", i.plate_fy_ksi),
    given("plate_fu", "Plate tensile strength Fu", "ksi", i.plate_fu_ksi),
    ...(i.weld_size_in !== undefined && i.weld_fexx_ksi !== undefined
      ? [
          typed("weld_size", "Double-sided fillet weld leg w", "in", i.weld_size_in, `te = 0.707 w = ${fmt(0.707 * i.weld_size_in, 4)} in`, 4),
          given("weld_fexx", "Weld electrode FEXX", "ksi", i.weld_fexx_ksi),
        ]
      : []),
    ...(i.beam_web_thickness_in !== undefined && i.beam_fu_ksi !== undefined
      ? [
          typed("beam_web_thickness", "Beam web thickness tw", "in", i.beam_web_thickness_in, i.beam_edge_vertical_in !== undefined ? `Coped lev = ${i.beam_edge_vertical_in} in` : "Uncoped beam web", 4),
          given("beam_fu", "Beam web tensile strength Fu", "ksi", i.beam_fu_ksi),
        ]
      : []),
    typed("governing_available", `Governing shear capacity (${basisTag})`, "kip", r.governingAvailableKip, `${r.governingLimitStateLabel} governs`, 2),
  ];

  const checkRow = (c: SteelShearTabLimitCheck): readonly string[] => [
    text(c.label),
    text(c.clause),
    fmt(c.nominalKip, 2),
    (r.basis === "lrfd" ? c.phi : c.omega).toFixed(2),
    fmt(c.availableKip, 2),
    fmt(c.utilization, 3),
    c.limitState === r.governingLimitState ? (`GOVERNS (${r.status})`) : c.passes ? "OK" : "FAIL",
  ];

  const limitRows: (readonly string[])[] = [
    checkRow(r.boltShear),
    checkRow(r.plateBearing),
    checkRow(r.plateShearYielding),
    checkRow(r.plateShearRupture),
    checkRow(r.plateBlockShear),
    r.weldShear
      ? checkRow(r.weldShear)
      : ["Double-sided fillet weld shear", `J2.4, Eq. ${EQ.filletWeld}`, "--", "--", "NOT CHECKED", "--", "weld omitted"],
    r.beamWebBearing
      ? checkRow(r.beamWebBearing)
      : ["Beam web bolt bearing and tearout", r.deformationConsidered ? `J3.11a(1), Eq. ${EQ.bearingDeform}` : `J3.11a(1), Eq. ${EQ.bearingNoDeform}`, "--", "--", "NOT CHECKED", "--", "beam web omitted"],
  ];

  const noteRows: (readonly string[])[] = [
    [r.designEccentricityIn === null ? "IC bolt group C" : `IC bolt group C at e = ${fmt(r.designEccentricityIn, 3)} in`, r.boltCoefficient === null ? "Concentric upper bound" : fmt(r.boltCoefficient, 5), r.status],
    ["Maximum thickness (plate or web)", `tp ${fmt(i.plate_thickness_in, 4)}${i.beam_web_thickness_in === undefined ? "" : `, tw ${fmt(i.beam_web_thickness_in, 4)}`} in vs ${fmt(r.plateDuctilityLimitIn, 4)} in`, r.plateDuctilityOk ? "OK" : "EXCEEDS LIMIT"],
    ["Horizontal edge distance (leh >= 2 db)", `plate ${fmt(i.edge_horizontal_in, 3)}, web ${i.beam_edge_horizontal_in === undefined ? "not given" : fmt(i.beam_edge_horizontal_in, 3)} vs ${fmt(r.minHorizontalEdgeIn, 3)} in`, r.horizontalEdgeOk ? (i.beam_edge_horizontal_in === undefined ? "PLATE OK" : "OK") : "TOO SHORT"],
    ["Conventional eccentricity (a <= 3.5 in)", i.eccentricity_in !== undefined ? `${fmt(i.eccentricity_in, 3)} in vs 3.500 in` : "not given", r.conventionalEccentricityOk === null ? "NOT CHECKED" : r.conventionalEccentricityOk ? "OK" : "EXTENDED REQ'D"],
    ["Conventional bolt count (2 <= n <= 12)", `${r.boltCount} bolts`, r.conventionalBoltCountOk ? "OK" : "EXTENDED REQ'D"],
    ...(r.weldShear
      ? [["Weld / base-metal balance", `min tp = ${fmt(r.weldShear.minPlateThicknessForWeldIn, 4)} in`, r.weldShear.plateThicknessMeetsWeldBaseMetal && r.weldShear.weldExceedsPlateShearYield ? "OK" : "REVIEW"]]
      : []),
    ...out.issues
      .filter((issue) => issue.severity === "warning" || issue.severity === "error")
      .map((issue) => [issue.severity.toUpperCase(), text(issue.message), ""]),
  ];

  return {
    template: STEEL_SHEAR_TAB_SHEET_ID,
    title: text(`Steel single-plate shear connection (${basisTag})${typeof mark === "string" && mark.trim() ? ` — ${mark.trim()}` : ""}`),
    inputs,
    lookups: [],
    steps: [
      { key: "utilization", label: "Demand / capacity ratio V / R_avail", formula: "{shear_demand} / {governing_available}", unit: "1" },
    ],
    checks: [],
    citations: [
      { section: `AISC 360-22 J3.7 (Eq. ${EQ.boltShear}), J3.11 (Eq. ${r.deformationConsidered ? EQ.bearingDeform : EQ.bearingNoDeform})`, edition: "360-22", note: "Bolt shear and bolt bearing/tearout" },
      { section: `AISC 360-22 J4.2 (Eq. ${EQ.plateShearYield}, ${EQ.plateShearRupture}), J4.3 (Eq. ${EQ.plateBlockShear}), B4.3b`, edition: "360-22", note: "Plate shear yielding, shear rupture, and block shear rupture" },
      { section: `AISC 360-22 J2.4 (Eq. ${EQ.filletWeld}) and AISC Manual Part 10`, edition: "360-22", note: "Double-sided fillet weld shear and conventional shear tab ductility/configuration limits" },
      { section: "Scope", note: text(STEEL_SHEAR_TAB_SCOPE_NOTE) },
      { section: "Basis", note: text(STEEL_SHEAR_TAB_INPUTS_NOTE) },
    ],
    sections: [
      {
        title: `Limit states (${basisTag})`,
        headers: ["Limit state", "Clause", "Rn (kip)", factorHeader, capHeader, "V / R", "Status"],
        rows: limitRows,
      },
      {
        title: "Configuration checks and warnings",
        headers: ["Item", "Detail", "Status"],
        rows: noteRows,
      },
    ],
    result: { key: "governing_available", label: `Governing available shear (${basisTag}, ${text(r.governingLimitStateLabel)})` },
  };
}

export const STEEL_SHEAR_TAB_SHEET: CalcSheetTemplateRow = {
  id: STEEL_SHEAR_TAB_SHEET_ID,
  label: "Steel shear tab connection (AISC 360-22 Ch. J)",
  discipline: "structure",
  build: (_model, request) => steelShearTabSheetSpec(request),
  additionalReads: () => () => false,
};
