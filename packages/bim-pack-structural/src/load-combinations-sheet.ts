// SPDX-License-Identifier: Apache-2.0
import type {
  CalcSheetBuildRequest,
  CalcSheetInput,
  CalcSheetSpec,
  CalcSheetStep,
  CalcSheetTemplateRow,
} from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  LOAD_COMBINATIONS_CALC_ID,
  LOAD_COMBINATIONS_INPUTS_NOTE,
  LOAD_COMBINATIONS_SCOPE_NOTE,
  LOAD_EFFECT_CASE_KEYS,
  LOAD_EFFECT_CASE_LABELS,
  loadCombinationsInputSchema,
  runLoadCombinations,
  type EvaluatedLoadCombination,
  type LoadCombinationMethodResult,
  type LoadCombinationsInput,
  type LoadEffectCaseKey,
} from "./load-combinations";

/**
 * `struct.load_combinations` as a live calculation block on a sheet (#2318).
 * Reads nothing from the model: its flat options carry `unit`, optional
 * `method`, `mark`, `reversible_wind`, `live_factor_in_companion`,
 * `snow_factor_in_seismic`, `earth_factor_max` / `earth_factor_min`, sourced
 * seismic parameters (`sds`, `rho`, `omega0` with `<key>_source`), and sourced
 * load cases (`D`, `L`, `Lr`, `S`, `R`, `W`, `Eh`, `F`, `H` each with
 * `<key>_source`). Validates and solves through the exact same schema and
 * solver as `CALC_POINT` so script and sheet outputs cannot diverge.
 */

export const LOAD_COMBINATIONS_SHEET_ID = LOAD_COMBINATIONS_CALC_ID;
export const LOAD_COMBINATIONS_SEISMIC_SOURCED_KEYS = ["sds", "rho", "omega0"] as const;
const KNOWN = new Set<string>([
  "method",
  "unit",
  "mark",
  "reversible_wind",
  "live_factor_in_companion",
  "snow_factor_in_seismic",
  "earth_factor_max",
  "earth_factor_min",
  "useBuiltinFallback",
  ...LOAD_EFFECT_CASE_KEYS,
  ...LOAD_EFFECT_CASE_KEYS.map((k) => `${k}_source`),
  ...LOAD_COMBINATIONS_SEISMIC_SOURCED_KEYS,
  ...LOAD_COMBINATIONS_SEISMIC_SOURCED_KEYS.map((k) => `${k}_source`),
]);

const fmt = (v: number, places = 2) => roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
const text = (s: string) => printableCalcText(s).replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "");
const keyForCase = (k: LoadEffectCaseKey): string => `load_${k.toLowerCase()}`;

function formulaForCombination(combo: EvaluatedLoadCombination): string {
  if (combo.terms.length === 0) return "0";
  let out = "";
  for (const t of combo.terms) {
    const absFactor = Math.abs(t.factor);
    const termExpr = `${absFactor} * {${keyForCase(t.loadCase)}}`;
    if (!out) {
      out = t.factor < 0 ? `-${termExpr}` : termExpr;
    } else {
      out += t.factor < 0 ? ` - ${termExpr}` : ` + ${termExpr}`;
    }
  }
  return out;
}

/** Build flat `CalcBlockSpec` options for `struct.load_combinations`. */
export function loadCombinationsSheetOptions(inputs: LoadCombinationsInput, mark?: string): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {
    unit: inputs.unit,
    ...(inputs.method !== undefined ? { method: inputs.method } : {}),
    ...(inputs.reversible_wind !== undefined ? { reversible_wind: inputs.reversible_wind } : {}),
    ...(inputs.live_factor_in_companion !== undefined ? { live_factor_in_companion: inputs.live_factor_in_companion } : {}),
    ...(inputs.snow_factor_in_seismic !== undefined ? { snow_factor_in_seismic: inputs.snow_factor_in_seismic } : {}),
    ...(inputs.earth_factor !== undefined ? { earth_factor_max: inputs.earth_factor.max, earth_factor_min: inputs.earth_factor.min } : {}),
    ...(inputs.sds !== undefined ? { sds: inputs.sds.value, sds_source: inputs.sds.source } : {}),
    ...(inputs.rho !== undefined ? { rho: inputs.rho.value, rho_source: inputs.rho.source } : {}),
    ...(inputs.omega0 !== undefined ? { omega0: inputs.omega0.value, omega0_source: inputs.omega0.source } : {}),
    ...(mark !== undefined ? { mark } : {}),
  };
  for (const k of LOAD_EFFECT_CASE_KEYS) {
    const item = inputs.loads[k];
    if (item !== undefined) {
      out[k] = item.value;
      out[`${k}_source`] = item.source;
    }
  }
  return out;
}

/** Parse flat sheet options into the calc's input shape. Unknown options are refused, never dropped. */
export function loadCombinationsInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The load combinations block doesn't take ${unknown.join(", ")}: give unit, optional method ("LRFD" | "ASD" | "both"), load cases (${LOAD_EFFECT_CASE_KEYS.join(", ")}) each with <case>_source, and optional sds/rho/omega0 with <key>_source.`,
    };
  }
  const loads: Record<string, unknown> = {};
  for (const k of LOAD_EFFECT_CASE_KEYS) {
    const value = opts[k];
    const source = opts[`${k}_source`];
    if (value === undefined && source === undefined) continue;
    loads[k] = { value, source };
  }
  const inputs: Record<string, unknown> = { loads };
  if (opts.method !== undefined) inputs.method = opts.method;
  if (opts.unit !== undefined) inputs.unit = opts.unit;
  if (opts.reversible_wind !== undefined) inputs.reversible_wind = opts.reversible_wind;
  if (opts.live_factor_in_companion !== undefined) inputs.live_factor_in_companion = opts.live_factor_in_companion;
  if (opts.snow_factor_in_seismic !== undefined) inputs.snow_factor_in_seismic = opts.snow_factor_in_seismic;
  if (opts.earth_factor_max !== undefined || opts.earth_factor_min !== undefined) {
    inputs.earth_factor = { max: opts.earth_factor_max, min: opts.earth_factor_min };
  }
  for (const key of LOAD_COMBINATIONS_SEISMIC_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  return { inputs };
}

export function loadCombinationsSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = loadCombinationsInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = loadCombinationsInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The load combinations block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runLoadCombinations>["detail"];
  try {
    r = runLoadCombinations(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = request.options?.mark;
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

  const inputs: CalcSheetInput[] = [
    ...r.activeCases.map((k) => given(keyForCase(k), `${k} — ${LOAD_EFFECT_CASE_LABELS[k]}`, r.unit, i.loads[k] as Sourced)),
    ...(i.sds ? [given("sds", "Design spectral acceleration S_DS (g)", "1", i.sds)] : []),
    ...(i.rho ? [given("rho", "Redundancy factor rho", "1", i.rho)] : []),
    ...(i.omega0 ? [given("omega0", "Overstrength factor Omega_0", "1", i.omega0)] : []),
  ];

  const findCombo = (m: LoadCombinationMethodResult, id: string): EvaluatedLoadCombination => {
    const found = m.combinations.find((c) => c.id === id);
    if (!found) throw new CalcRangeError();
    return found;
  };

  const steps: CalcSheetStep[] = [];
  const envelopeRows: string[][] = [];
  const sections: NonNullable<CalcSheetSpec["sections"]>[number][] = [];

  const addMethod = (m: LoadCombinationMethodResult, prefix: "lrfd" | "asd") => {
    const maxCombo = findCombo(m, m.envelope.governingMax.id);
    const minCombo = findCombo(m, m.envelope.governingMin.id);
    steps.push(
      {
        key: `${prefix}_governing_max`,
        label: `${m.method} governing max (${maxCombo.id}: ${text(maxCombo.equation)})`,
        formula: formulaForCombination(maxCombo),
        unit: r.unit,
      },
      {
        key: `${prefix}_governing_min`,
        label: `${m.method} governing min (${minCombo.id}: ${text(minCombo.equation)})`,
        formula: formulaForCombination(minCombo),
        unit: r.unit,
      },
    );
    envelopeRows.push([
      m.method,
      "Basic / Seismic",
      `${fmt(m.envelope.governingMax.value)} ${r.unit} (${maxCombo.id}: ${text(maxCombo.equation)})`,
      `${fmt(m.envelope.governingMin.value)} ${r.unit} (${minCombo.id}: ${text(minCombo.equation)})`,
      m.envelope.hasReversal ? "Yes" : "No",
    ]);

    if (m.overstrengthEnvelope) {
      const oMax = findCombo(m, m.overstrengthEnvelope.governingMax.id);
      const oMin = findCombo(m, m.overstrengthEnvelope.governingMin.id);
      steps.push(
        {
          key: `${prefix}_overstrength_max`,
          label: `${m.method} overstrength max (${oMax.id}: ${text(oMax.equation)})`,
          formula: formulaForCombination(oMax),
          unit: r.unit,
        },
        {
          key: `${prefix}_overstrength_min`,
          label: `${m.method} overstrength min (${oMin.id}: ${text(oMin.equation)})`,
          formula: formulaForCombination(oMin),
          unit: r.unit,
        },
      );
      envelopeRows.push([
        m.method,
        `Overstrength (Omega_0 = ${r.omega0})`,
        `${fmt(m.overstrengthEnvelope.governingMax.value)} ${r.unit} (${oMax.id}: ${text(oMax.equation)})`,
        `${fmt(m.overstrengthEnvelope.governingMin.value)} ${r.unit} (${oMin.id}: ${text(oMin.equation)})`,
        m.overstrengthEnvelope.hasReversal ? "Yes" : "No",
      ]);
    }
  };

  if (r.lrfd) addMethod(r.lrfd, "lrfd");
  if (r.asd) addMethod(r.asd, "asd");

  sections.push({
    title: "Controlling load combination envelope",
    headers: ["Method", "Category", `Governing max (${r.unit})`, `Governing min (${r.unit})`, "Reversal"],
    rows: envelopeRows,
  });

  if (r.lrfd) {
    sections.push({
      title: "LRFD combinations evaluated (ASCE 7-22 2.3.1 / 2.3.6)",
      headers: ["ID", "Clause", "Category", "Equation", `Factored (${r.unit})`],
      rows: r.lrfd.combinations.map((c) => [c.id, text(c.clause), c.category, text(c.equation), fmt(c.value, 2)]),
    });
  }
  if (r.asd) {
    sections.push({
      title: "ASD combinations evaluated (ASCE 7-22 2.4.1 / 2.4.5)",
      headers: ["ID", "Clause", "Category", "Equation", `Combined (${r.unit})`],
      rows: r.asd.combinations.map((c) => [c.id, text(c.clause), c.category, text(c.equation), fmt(c.value, 2)]),
    });
  }

  const primaryResult = r.lrfd
    ? { key: "lrfd_governing_max", label: `Governing LRFD maximum (${r.unit})` }
    : { key: "asd_governing_max", label: `Governing ASD maximum (${r.unit})` };

  const citations: CalcSheetSpec["citations"][number][] = [
    ...(r.lrfd ? [{ section: "ASCE/SEI 7 2.3.1 & 2.3.6", edition: "7-22", note: `Strength design (LRFD) combinations; companion live factor f1 = ${r.liveFactorInCompanion}; seismic snow factor f2 = ${r.snowFactorInSeismicLrfd}` }] : []),
    ...(r.asd ? [{ section: "ASCE/SEI 7 2.4.1 & 2.4.5", edition: "7-22", note: `Allowable stress design (ASD) combinations; seismic snow factor = ${r.snowFactorInSeismicAsd}` }] : []),
    ...(i.loads.H !== undefined && i.earth_factor === undefined
      ? [{ section: "ASCE/SEI 7 2.3.1 & 2.4.1", edition: "7-22", note: "Resisting H assumes permanent earth pressure. For removable pressure set the minimum factor to zero." }]
      : []),
    ...(i.loads.Eh !== undefined
      ? [
          {
            section: "ASCE/SEI 7 12.4.2.2 & 12.3.4",
            edition: "7-22",
            note: `Vertical seismic Ev = 0.2 x ${r.sds} x D included; redundancy rho = ${r.rho}${r.rhoDefaulted ? " (defaulted; verify 12.3.4)" : ""}`,
          },
        ]
      : []),
    ...(r.omega0 !== null
      ? [{ section: "ASCE/SEI 7 12.4.3", edition: "7-22", note: `Seismic overstrength combinations evaluated separately with Omega_0 = ${r.omega0}` }]
      : i.loads.Eh !== undefined
        ? [{ section: "ASCE/SEI 7 12.4.3", edition: "7-22", note: "Not checked: omega0 omitted so seismic overstrength combinations were not evaluated" }]
        : []),
    { section: "Basis", note: text(LOAD_COMBINATIONS_INPUTS_NOTE) },
    { section: "Not checked here", note: text(LOAD_COMBINATIONS_SCOPE_NOTE) },
  ];

  return {
    template: LOAD_COMBINATIONS_SHEET_ID,
    title: text(`ASCE 7-22 load combinations (${r.method === "both" ? "LRFD & ASD" : r.method})${typeof mark === "string" && mark.trim() ? ` — ${mark.trim()}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations,
    sections,
    result: primaryResult,
  };
}

export const LOAD_COMBINATIONS_SHEET: CalcSheetTemplateRow = {
  id: LOAD_COMBINATIONS_SHEET_ID,
  label: "Load combinations envelope — LRFD & ASD (ASCE 7-22 2.3 / 2.4)",
  discipline: "structure",
  build: (_model, request) => loadCombinationsSheetSpec(request),
  // Every input is on the block: no element edit changes what it prints.
  additionalReads: () => () => false,
};
