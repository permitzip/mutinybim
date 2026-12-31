// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTableSection, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  ASCE7_22_SNOW_EQ as EQ,
  ASCE7_SNOW_INPUTS_NOTE,
  ASCE7_SNOW_LOADS_CALC_ID,
  ASCE7_SNOW_SCOPE_NOTE,
  asce7SnowLoadsInputSchema,
  runAsce7SnowLoads,
  type Asce7SnowLoadsInput,
} from "./asce7-snow-loads";

/**
 * `struct.asce7_snow_loads` as a live calculation block on a sheet (ASCE 7-22 Ch. 7).
 * All options are flat scalars (`pg_psf` + `pg_psf_source`, categorical terrain/exposure/thermal,
 * slope/pitch, optional gable/step drift & capacity fields) so sheet blocks store exact,
 * deterministic parameters. Unknown options are refused upfront.
 */

export const ASCE7_SNOW_LOADS_SHEET_ID = ASCE7_SNOW_LOADS_CALC_ID;

export const ASCE7_SNOW_SOURCED_KEYS = ["pg_psf", "heated_ct", "winter_wind_parameter_w2", "provided_capacity_psf"] as const;
export const ASCE7_SNOW_SCALAR_KEYS = [
  "risk_category",
  "terrain_category",
  "roof_exposure",
  "thermal_condition",
  "roof_geometry",
  "roof_slope_deg",
  "roof_pitch_in_per_ft",
  "surface_type",
  "warm_slippery_qualified",
  "eave_to_ridge_ft",
  "simple_prismatic_members",
  "step_height_ft",
  "upper_roof_fetch_ft",
  "lower_roof_fetch_ft",
] as const;

const KNOWN_OPTIONS = new Set<string>([
  ...ASCE7_SNOW_SOURCED_KEYS,
  ...ASCE7_SNOW_SOURCED_KEYS.map((k) => `${k}_source`),
  ...ASCE7_SNOW_SCALAR_KEYS,
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) =>
  roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });

const text = (s: string) =>
  printableCalcText(s)
    .replace(/\|/g, "/")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "");

/** Convert typed `Asce7SnowLoadsInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function asce7SnowLoadsSheetOptions(
  input: Asce7SnowLoadsInput,
): { readonly options: Record<string, string | number | boolean> } | { readonly refused: string } {
  const parsed = asce7SnowLoadsInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The ASCE 7-22 snow load block's inputs aren't valid: ${first ? `${first.path.join(".") || "inputs"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  const options: Record<string, string | number | boolean> = {
    pg_psf: i.pg_psf.value,
    pg_psf_source: i.pg_psf.source,
    risk_category: i.risk_category,
    terrain_category: i.terrain_category,
    roof_exposure: i.roof_exposure,
    thermal_condition: i.thermal_condition,
    roof_geometry: i.roof_geometry,
    surface_type: i.surface_type,
  };
  if (i.heated_ct !== undefined) {
    options.heated_ct = i.heated_ct.value;
    options.heated_ct_source = i.heated_ct.source;
  }
  if (i.mark !== undefined) options.mark = i.mark;
  if (i.roof_slope_deg !== undefined) options.roof_slope_deg = i.roof_slope_deg;
  if (i.roof_pitch_in_per_ft !== undefined) options.roof_pitch_in_per_ft = i.roof_pitch_in_per_ft;
  if (i.warm_slippery_qualified !== undefined) options.warm_slippery_qualified = i.warm_slippery_qualified;
  if (i.eave_to_ridge_ft !== undefined) options.eave_to_ridge_ft = i.eave_to_ridge_ft;
  if (i.simple_prismatic_members !== undefined) options.simple_prismatic_members = i.simple_prismatic_members;
  if (i.winter_wind_parameter_w2 !== undefined) {
    options.winter_wind_parameter_w2 = i.winter_wind_parameter_w2.value;
    options.winter_wind_parameter_w2_source = i.winter_wind_parameter_w2.source;
  }
  if (i.step_height_ft !== undefined) options.step_height_ft = i.step_height_ft;
  if (i.upper_roof_fetch_ft !== undefined) options.upper_roof_fetch_ft = i.upper_roof_fetch_ft;
  if (i.lower_roof_fetch_ft !== undefined) options.lower_roof_fetch_ft = i.lower_roof_fetch_ft;
  if (i.provided_capacity_psf !== undefined) {
    options.provided_capacity_psf = i.provided_capacity_psf.value;
    options.provided_capacity_psf_source = i.provided_capacity_psf.source;
  }
  return { options };
}

/** Rebuild structured `struct.asce7_snow_loads` calc inputs from flat sheet block options. */
export function asce7SnowLoadsInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN_OPTIONS.has(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The ASCE 7-22 snow load block doesn't take ${unknown.join(", ")}: give pg_psf/pg_psf_source, risk_category, terrain_category, roof_exposure, thermal_condition, heated_ct/ heated_ct_source for heated roofs, and optional roof_geometry, roof_slope_deg or roof_pitch_in_per_ft, surface_type, warm_slippery_qualified, eave_to_ridge_ft, simple_prismatic_members, winter_wind_parameter_w2/winter_wind_parameter_w2_source, step_height_ft, upper_roof_fetch_ft, lower_roof_fetch_ft, provided_capacity_psf/provided_capacity_psf_source, mark`,
    };
  }
  const inputs: Record<string, unknown> = {};
  if (opts.mark !== undefined) inputs.mark = opts.mark;
  for (const key of ASCE7_SNOW_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  for (const key of ASCE7_SNOW_SCALAR_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  return { inputs };
}

export function asce7SnowLoadsSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = asce7SnowLoadsInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = asce7SnowLoadsInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The ASCE 7-22 snow load block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runAsce7SnowLoads>["detail"];
  try {
    r = runAsce7SnowLoads(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = typeof request.options?.mark === "string" && request.options.mark.trim() ? request.options.mark.trim() : i.mark;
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
    given("pg", `Ground snow pg (RC ${r.riskCategory}, no Is)`, "psf", i.pg_psf),
    typed("ce", "Exposure factor Ce", "1", r.ce, `Table 7.3-1: Terrain ${r.terrainCategory}, ${r.roofExposure.replace(/_/g, " ")}`, 2),
    i.heated_ct ? given("ct", "Heated roof thermal factor Ct", "1", i.heated_ct) : typed("ct", "Thermal factor Ct", "1", r.ct, `Table 7.3-2: ${r.thermalCondition.replace(/_/g, " ")}`, 2),
    typed("cs", "Slope factor Cs", "1", roundTo(r.cs, 4), `${roundTo(r.roofSlopeDeg, 2)} deg (${roundTo(r.roofPitchInPerFt, 2)}/12), ${r.csCurve}`, 4),
    typed("gamma", "Snow density gamma", "lb/ft3", roundTo(r.gammaPcf, 2), `Eq. ${EQ.snowDensity}: min(0.13 pg + 14, 30)`, 2),
  ];
  if (r.w2Used !== null) {
    inputs.push(
      i.winter_wind_parameter_w2
        ? given("w2", "Winter wind parameter W2", "1", i.winter_wind_parameter_w2)
        : typed("w2", "Winter wind parameter W2", "1", r.w2Used, "Not checked: W2 omitted; conservative 0.70 per Fig. 7.6-1", 2),
    );
  }
  if (i.provided_capacity_psf !== undefined) {
    inputs.push(given("cap", "Provided roof snow capacity", "psf", i.provided_capacity_psf));
  }

  const uniformRows: string[][] = [
    ["Flat roof snow pf (Eq. 7.3-1)", `${fmt(r.pfPsf, 2)} psf`, `0.7 x ${r.ce} x ${r.ct} x ${r.pgPsf} (RC ${r.riskCategory}, no Is)`],
    ["Sloped roof snow ps (Eq. 7.4-1)", `${fmt(r.psPsf, 2)} psf`, `Cs = ${fmt(r.cs, 4)} x pf (balanced depth hb = ${fmt(r.hbFt, 3)} ft)`],
    [
      "Low-slope minimum pm (Table 7.3-4)",
      r.pmPsf !== null ? `${fmt(r.pmPsf, 2)} psf` : "n/a (slope > 15 deg)",
      r.pmPsf !== null ? `Separate uniform case: min(pg, ${r.pmCapPsf} psf RC ${r.riskCategory} cap)` : "Applies to roofs <= 15 deg",
    ],
    [
      "Rain-on-snow surcharge (7.10)",
      r.rainOnSnowApplies ? `+${fmt(r.rainOnSnowPsf, 2)} psf` : r.rainOnSnowChecked ? "0.00 psf" : "Not checked",
      r.rainOnSnowApplies
        ? `Balanced + rain = ${fmt(r.balancedWithRainPsf, 2)} psf`
        : r.rainOnSnowChecked
          ? `Not triggered (pg ${r.pgPsf <= r.pmCapPsf ? "slope >= W/50" : `> ${r.pmCapPsf} psf`})`
          : "Give eave_to_ridge_ft (W) to check slope < W/50",
    ],
    ["Governing uniform snow load", `${fmt(r.uniformGoverningPsf, 2)} psf`, "max(ps + rain, pm)"],
  ];

  const sections: CalcSheetTableSection[] = [
    {
      title: "Balanced, minimum, and rain-on-snow summary (ASCE 7-22)",
      headers: ["Load Component", "Value", "Basis / Clause"],
      rows: uniformRows.map((row) => row.map(text)),
    },
  ];

  if (r.unbalancedGable.applicable && r.unbalancedGable.checked) {
    const g = r.unbalancedGable;
    sections.push({
      title: "Unbalanced gable roof snow loads (ASCE 7-22 7.6.1)",
      headers: ["Side / Parameter", "Value", "Notes"],
      rows: [
        ["Windward load", `${fmt(g.windwardPsf ?? 0, 2)} psf`, g.mode === "narrow_prismatic" ? "Narrow roof (W <= 20 ft): unloaded" : "0.3 x ps"],
        [
          "Leeward peak load",
          `${fmt(g.leewardPeakPsf ?? 0, 2)} psf`,
          g.mode === "narrow_prismatic"
            ? "Narrow roof (W <= 20 ft): uniform pg"
            : `ps + surcharge ${fmt(g.leewardSurchargePsf ?? 0, 2)} psf (hd = ${fmt(g.hdGableFt ?? 0, 3)} ft)`,
        ],
        ["Leeward surcharge width", `${fmt(g.surchargeWidthFt ?? 0, 2)} ft`, g.mode === "narrow_prismatic" ? "Full eave-to-ridge W" : "min(8/3 hd sqrt(S), W)"],
      ].map((row) => row.map(text)),
    });
  }

  if (r.stepDrift.evaluated) {
    const d = r.stepDrift;
    const driftRows: string[][] = d.applicable
      ? [
          ["Clear height hc = hr - hb", `${fmt(d.clearHeightHcFt ?? 0, 3)} ft`, `hr = ${fmt(d.stepHeightFt ?? 0, 2)} ft, hc/hb = ${fmt(d.hcOverHb ?? 0, 2)} >= 0.2`],
          ["Leeward raw hd,lee (Eq. 7.6-1)", d.hdLeeRawFt !== null ? `${fmt(d.hdLeeRawFt, 3)} ft` : "n/a", i.upper_roof_fetch_ft !== undefined ? `lu = ${i.upper_roof_fetch_ft} ft, pd = ${fmt(d.pdLeePsf ?? 0, 2)} psf` : "upper_roof_fetch_ft omitted"],
          ["Windward raw hd,wind (7.7.2/7.8)", d.hdWindRawFt !== null ? `${fmt(d.hdWindRawFt, 3)} ft` : "n/a", i.lower_roof_fetch_ft !== undefined ? `ll = ${i.lower_roof_fetch_ft} ft (0.75x), pd = ${fmt(d.pdWindPsf ?? 0, 2)} psf` : "lower_roof_fetch_ft omitted"],
          ["Governing drift height hd", `${fmt(d.hdFt ?? 0, 3)} ft`, `${d.governingDirection} governs${d.clippedByHc ? " (clipped to hc)" : ""}`],
          ["Drift surcharge pd = hd x gamma", `${fmt(d.pdPsf ?? 0, 2)} psf`, `Drift width wd = ${fmt(d.wdFt ?? 0, 2)} ft`],
          ["Peak total load ps + pd", `${fmt(d.totalPeakPsf ?? 0, 2)} psf`, "Triangular drift surcharge + balanced ps"],
        ]
      : [
          ["Step / parapet drift", "Not required", d.skipReason ?? "hc/hb < 0.2"],
          ["Peak total load", `${fmt(r.psPsf, 2)} psf`, "Balanced snow load ps only"],
        ];
    sections.push({
      title: "Roof step / parapet snow drift (ASCE 7-22 7.7 & 7.8)",
      headers: ["Parameter", "Value", "Basis"],
      rows: driftRows.map((row) => row.map(text)),
    });
  }

  sections.push({
    title: "Governing roof snow load and capacity check",
    headers: ["Zone / Mark", "Governing Load", "Governing Case", "Utilization", "Status"],
    rows: [
      [
        text(mark ?? "Roof Zone"),
        `${fmt(r.governingPsf, 2)} psf`,
        text(r.governingCase.replace(/_/g, " ")),
        r.utilization !== null ? fmt(r.utilization, 3) : "n/a",
        r.status.toUpperCase(),
      ],
    ],
  });

  const steps: CalcSheetSpec["steps"] = [
    { key: "pf", label: `Flat roof snow pf (Eq. ${EQ.flatRoof})`, formula: "0.7 * {ce} * {ct} * {pg}", unit: "psf" },
    { key: "ps", label: `Balanced sloped snow ps (Eq. ${EQ.slopedRoof})`, formula: "{cs} * {pf}", unit: "psf" },
    { key: "hb", label: "Balanced snow depth hb = ps / gamma", formula: "{ps} / {gamma}", unit: "ft" },
  ];

  return {
    template: ASCE7_SNOW_LOADS_SHEET_ID,
    title: text(`ASCE 7-22 roof snow & drift loads${mark ? ` - ${mark}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: `ASCE/SEI 7 7.3, Eq. ${EQ.flatRoof}, Tables 7.3-1, 7.3-2, 7.3-4`, edition: "7-22", note: "Flat roof snow load pf = 0.7 Ce Ct pg (no Is) and low-slope minimum pm" },
      { section: `ASCE/SEI 7 7.4, Eq. ${EQ.slopedRoof}, Fig. 7.4-1 & 7.10`, edition: "7-22", note: "Sloped roof factor Cs, ps = Cs pf, and +8 psf strength-level rain-on-snow surcharge" },
      { section: `ASCE/SEI 7 7.6.1, 7.7, 7.8, Eq. ${EQ.driftHeight} & Eq. ${EQ.snowDensity}`, edition: "7-22", note: "Snow density gamma, unbalanced gable loads, and W2-based leeward/windward snow drifts" },
      { section: "Basis", note: text(ASCE7_SNOW_INPUTS_NOTE) },
      { section: "Not checked here", note: text(ASCE7_SNOW_SCOPE_NOTE) },
    ],
    sections,
    result: { key: "ps", label: `Governing snow: ${fmt(r.governingPsf, 2)} psf (${r.status.toUpperCase()})` },
  };
}

export const ASCE7_SNOW_LOADS_SHEET: CalcSheetTemplateRow = {
  id: ASCE7_SNOW_LOADS_SHEET_ID,
  label: "Roof snow and drift loads (ASCE 7-22 Ch. 7)",
  discipline: "structure",
  build: (_model, request) => asce7SnowLoadsSheetSpec(request),
  additionalReads: () => () => false,
};
