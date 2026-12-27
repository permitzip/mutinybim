// SPDX-License-Identifier: Apache-2.0
import type { ModelState } from "@permitzip/bim-kernel";
import type { CalcSheetBuildRequest, CalcSheetSpec, CalcSheetTableSection, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import {
  MEASURED_ENERGY_FUELS,
  MEASURED_ENERGY_UNIT_KWH,
  compareMeasuredEnergyInModel,
  readReadingSource,
  measuredFuelOf,
  measuredUnitOf,
  type MeasuredEnergyComparison,
  type MeasuredReading,
  type MeasuredSeries,
} from "./measured-energy";

/**
 * Measured energy against predicted as a live calculation block (#2297),
 * which the Mechanical add-on contributes to `CALC_SHEET_POINT`. The block's
 * options hold one measured series: `meter` (a label) or `meterElement` (a
 * meter in the model), `fuel`, `unit`, optional `scope`, `source` and
 * `digest`, then each reading under its month (`"2026-01": 41200`) with an
 * optional `"2026-01 source"` and `"2026-01 digest"` of its own.
 *
 * The prediction is the model's analytical annual estimate, read each time
 * the sheet is drawn, so an edit to a window or a unit reprints it and an
 * undo prints it as before; so does an edit to the meter element. It reads
 * the whole model, so the template says so (`readsWholeModel`). A series for
 * an EnergyPlus run's results goes through `thermal.compareMeasured`.
 */

export const MEASURED_ENERGY_SHEET_ID = "mech.measured_energy_comparison";
const SERIES_KEYS = ["meter", "meterElement", "fuel", "unit", "scope", "source", "digest", "measuredYear"] as const;
const MONTH_OPTION = /^(\d{4}-\d{2})(?: (source|digest))?$/;
const BAR_WIDTH = 12;
const NOT_COMPARED = "not compared";

const cell = (text: string): string => text.replace(/\s*\|\s*/g, " / ").replace(/\s+/g, " ").trim();
const num = (v: number, digits: number): string => v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (v: number | null): string => (v === null ? "—" : `${v > 0 ? "+" : ""}${num(v, 1)}`);
const fuelWords = (fuel: string): string => fuel.replace(/_/g, " ");

/** The block's options as one measured series; anything it can't read is thrown with the option named. */
export function readMeasuredEnergyBlockOptions(options: Readonly<Record<string, unknown>> | undefined): MeasuredSeries {
  const o = options ?? {};
  const unknown = Object.keys(o).filter((k) => !(SERIES_KEYS as readonly string[]).includes(k) && !MONTH_OPTION.test(k));
  if (unknown.length > 0) {
    throw new Error(`Not options of this block: ${unknown.join(", ")}. It takes ${SERIES_KEYS.join(", ")}, and each month as "YYYY-MM" with optional "YYYY-MM source" and "YYYY-MM digest".`);
  }
  const meter = o.meter;
  const element = o.meterElement;
  if ((meter === undefined) === (element === undefined)) throw new Error("Give one of meter (a label) or meterElement (a meter in the model).");
  const meterId = element ?? meter;
  if (typeof meterId !== "string" || !meterId.trim()) throw new Error("Give a meter label or meter element id.");
  if (o.scope !== undefined && typeof o.scope !== "string") throw new Error("Give the meter scope as text.");
  const sourceOf = (where: string, ref: unknown, digest: unknown) => {
    const source = readReadingSource(where, digest !== undefined ? { ref, digest } : ref);
    return source.digest === undefined ? source.ref : source;
  };
  const months: Record<string, MeasuredReading> = {};
  for (const key of Object.keys(o).sort()) {
    const m = MONTH_OPTION.exec(key);
    if (!m || m[2] !== undefined) continue;
    const month = m[1] as string;
    const src = o[`${month} source`];
    const digest = o[`${month} digest`];
    const value = o[key];
    if (value !== null && typeof value !== "number") throw new Error(`${month} must be a number or null.`);
    months[month] = src === undefined && digest === undefined ? value : { value, source: sourceOf(month, src, digest) };
  }
  for (const key of Object.keys(o)) {
    const m = MONTH_OPTION.exec(key);
    if (m && m[2] !== undefined && o[m[1] as string] === undefined) throw new Error(`"${key}" has no reading: give "${m[1]}" too.`);
  }
  if (o.measuredYear !== undefined) {
    if (typeof o.measuredYear !== "string" || !/^\d{4}$/.test(o.measuredYear)) throw new Error("measuredYear must be a four-digit calendar year.");
    if (Object.keys(months).some((month) => !month.startsWith(o.measuredYear + "-"))) throw new Error("Compare one calendar year at a time.");
    // Keep an explicit missing month as the date anchor for a year without readings.
    if (!Object.keys(months).length) months[`${o.measuredYear}-01`] = null;
  }
  return {
    meter: element === undefined ? meterId : { element: meterId },
    fuel: measuredFuelOf("meter", o.fuel),
    unit: measuredUnitOf("meter", o.unit),
    ...(o.scope !== undefined ? { scope: o.scope } : {}),
    ...(o.source !== undefined || o.digest !== undefined ? { source: sourceOf("meter", o.source, o.digest) } : {}),
    months,
  };
}

/** One measured series as block options; refuses what a block option can't hold. */
export function measuredEnergyBlockOptions(series: MeasuredSeries): Record<string, string | number> {
  if (!series || typeof series !== "object") throw new Error("Give one measured series: { meter, fuel, unit, months, scope?, source? }.");
  const out: Record<string, string | number> = {};
  const meter: unknown = series.meter;
  if (typeof meter === "string") out.meter = meter;
  else if (meter && typeof meter === "object" && typeof Reflect.get(meter, "element") === "string") out.meterElement = Reflect.get(meter, "element") as string;
  else throw new Error("meter is a label or { element } naming a meter in the model.");
  if (!(MEASURED_ENERGY_FUELS as readonly string[]).includes(series.fuel)) throw new Error(`fuel is one of ${MEASURED_ENERGY_FUELS.join(", ")}.`);
  if (!(series.unit in MEASURED_ENERGY_UNIT_KWH)) throw new Error(`unit is one of ${Object.keys(MEASURED_ENERGY_UNIT_KWH).join(", ")}.`);
  out.fuel = series.fuel;
  out.unit = series.unit;
  if (series.scope !== undefined) out.scope = series.scope;
  if (series.source !== undefined) {
    const s = readReadingSource("the series", series.source);
    out.source = s.ref;
    if (s.digest) out.digest = s.digest;
  }
  if (!series.months || typeof series.months !== "object") throw new Error("months is an object of \"YYYY-MM\" readings.");
  let measuredYear: string | undefined;
  let hasReading = false;
  for (const [month, reading] of Object.entries(series.months)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`month "${month}" is not a calendar month; write it as YYYY-MM.`);
    const year = month.slice(0, 4);
    if (measuredYear !== undefined && measuredYear !== year) throw new Error("Compare one calendar year at a time.");
    measuredYear = year;
    const value = reading !== null && typeof reading === "object" ? reading.value : reading;
    // A block holds only readings; a month with no reading is left out and printed as skipped.
    if (value === null || value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`month ${month} must be a finite number or null.`);
    out[month] = value;
    hasReading = true;
    if (reading !== null && typeof reading === "object" && reading.source !== undefined) {
      const s = readReadingSource(`month ${month}`, reading.source);
      out[`${month} source`] = s.ref;
      if (s.digest) out[`${month} digest`] = s.digest;
    }
  }
  if (!hasReading && measuredYear) out.measuredYear = measuredYear;
  return out;
}

function bar(value: number, max: number, glyph: string): string {
  if (max <= 0 || value <= 0) return "";
  return glyph.repeat(Math.max(1, Math.round((value / max) * BAR_WIDTH)));
}

function sections(cmp: MeasuredEnergyComparison): CalcSheetTableSection[] {
  const fuel = cmp.meters[0]?.fuel ?? "electricity";
  const byMonth = new Map(cmp.months.map((m) => [m.month, m]));
  const skippedBy = new Map<string, string[]>();
  for (const s of cmp.skippedMonths) skippedBy.set(s.month, [...(skippedBy.get(s.month) ?? []), s.reason]);
  const withheld = cmp.withheld.find((w) => w.fuel === fuel);
  const max = Math.max(0, ...cmp.months.flatMap((m) => [m.predictedKwh, m.measuredKwh]));
  const keys = Array.from({ length: 12 }, (_, i) => `${cmp.measuredYear}-${String(i + 1).padStart(2, "0")}`);
  const monthly: string[][] = keys.map((key) => {
    const row = byMonth.get(key);
    if (row) return [key, num(row.predictedKwh, 0), num(row.measuredKwh, 0), num(row.differenceKwh, 0), pct(row.percent), `${bar(row.predictedKwh, max, "=")} / ${bar(row.measuredKwh, max, "#")}`];
    return [key, "—", NOT_COMPARED, "—", "—", ""];
  });
  // One row per source: a year of readings from one export prints once, with its months.
  const bySource = new Map<string, { ref: string; digest?: string; months: string[] }>();
  for (const m of cmp.months) {
    for (const src of m.sources) {
      const k = `${src.ref}\u0000${src.digest ?? ""}`;
      const at = bySource.get(k) ?? { ref: src.ref, ...(src.digest ? { digest: src.digest } : {}), months: [] };
      at.months.push(m.month.slice(5));
      bySource.set(k, at);
    }
  }
  const total = cmp.annual.find((a) => a.fuel === fuel);
  const meter = cmp.meters[0];
  const meterWords = meter ? (meter.element ? ("missing" in meter.element ? `${meter.element.id} (not in the model)` : `${meter.element.label} (model element ${meter.element.id})`) : `${meter.label} (not a model element)`) : "—";
  return [
    { title: `${fuelWords(fuel)} by month, kWh (difference is measured less predicted)`, headers: ["Month", "Predicted", "Measured", "Difference", "%", "Bars: = predicted / # measured"], rows: withheld ? [] : monthly },
    {
      title: "Months compared",
      headers: ["Fuel", "Predicted", "Measured", "Difference", "%", "Months"],
      rows: total ? [[fuelWords(fuel), num(total.predictedKwh, 0), num(total.measuredKwh, 0), num(total.differenceKwh, 0), pct(total.percent), `${total.monthsCompared} of 12${total.fullYear ? "" : " (part year)"}`]] : [],
    },
    {
      title: "Basis",
      headers: ["Item", "Value"],
      rows: [
        ["Predicted", cell(cmp.predicted.run)],
        ["Prediction weather", cell(cmp.predicted.weatherFile)],
        ["Measured year", String(cmp.measuredYear)],
        ["Weather check", cmp.weatherMismatch ? `differs: ${cmp.predicted.weatherYear === "typical" ? "typical year" : String(cmp.predicted.weatherYear)} against ${cmp.measuredYear} readings, not adjusted` : "same year"],
        ["Meter", cell(meterWords)],
        ["Meter measures / prediction covers", cell(`${meter?.scope ?? "—"} / ${cmp.predicted.scope}`)],
        ["Unit given", cell(meter ? `${meter.unit}, shown in kWh` : "—")],
      ],
    },
    { title: "Not compared, and why", headers: ["Month", "Why"], rows: [...(withheld ? [["every month", cell(withheld.reason)]] : []), ...[...skippedBy].map(([k, why]) => [k, cell(why.join("; "))])] },
    { title: `Source of every reading compared (${cmp.measuredYear} months)`, headers: ["Months", "Source", "Digest"], rows: [...bySource.values()].map((v) => [v.months.join(", "), cell(v.ref), v.digest ? `${v.digest.slice(0, 22)}…` : "—"]) },
    { title: "Notes", headers: ["#", "Note"], rows: cmp.notes.map((n, i) => [String(i + 1), cell(n)]) },
  ];
}

/** The sheet's spec for the series against the model as it stands. */
export function measuredEnergySheetSpec(model: ModelState, request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  let cmp: MeasuredEnergyComparison & { readonly reads: readonly string[] };
  try {
    const series = readMeasuredEnergyBlockOptions(request.options);
    cmp = compareMeasuredEnergyInModel(model, { predicted: "model_estimate", measured: [series] });
  } catch (err) {
    return { refused: err instanceof Error ? err.message : String(err) };
  }
  const compared = cmp.months.length;
  return {
    template: MEASURED_ENERGY_SHEET_ID,
    title: "Measured against predicted energy",
    inputs: [{ key: "months", label: "Months compared", unit: "1", bind: { from: "typed", value: compared }, basis: "months with a reading, its source and a predicted value" }],
    lookups: [],
    steps: [],
    checks: [],
    citations: [{ section: "Predicted: the analytical annual estimate of thermal.compareScenarios. Measured: the readings on this block, each with its source." }],
    sections: sections(cmp),
    result: { key: "months", label: "Months compared" },
    reads: cmp.reads as CalcSheetSpec["reads"],
  };
}

export const MEASURED_ENERGY_SHEET: CalcSheetTemplateRow = {
  id: MEASURED_ENERGY_SHEET_ID,
  label: "Measured against predicted energy",
  discipline: "mechanical",
  readsWholeModel: true,
  build: measuredEnergySheetSpec,
};
