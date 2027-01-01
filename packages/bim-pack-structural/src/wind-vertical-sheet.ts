// SPDX-License-Identifier: Apache-2.0
import { CALC_OPTION_LENGTH, optionPieces, readOptionPieces, type CalcSheetBuildRequest, type CalcSheetInput, type CalcSheetSpec, type CalcSheetStep, type CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  ASCE7_22_WIND_VERTICAL_EQ as EQ,
  WIND_VERTICAL_CALC_ID,
  WIND_VERTICAL_INPUTS_NOTE,
  WIND_VERTICAL_SCOPE_NOTE,
  runWindVerticalDistribution,
  windCaseMoments,
  windVerticalInputSchema,
  type WindVerticalInput,
} from "./wind-vertical";

/**
 * `struct.wind_vertical` as a live calculation block on a sheet (#2318).
 * Reads nothing from the model: its flat options carry the sourced wind
 * parameters (`v_mph`, `kd`, `kzt`, optional `ke`, `g`, `cp_windward`,
 * `cp_leeward` each with `<key>_source`, plus `exposure` + `exposure_source`,
 * `width_ft`, optional `min_pressure_psf`, optional `parapet_height_ft` +
 * `parapet_gcpn` + `parapet_gcpn_source`), and `levels_json` (or chunked
 * `levels_json_0`, ... via kernel `optionPieces`). Validates and solves through
 * the exact same schema and solver as `CALC_POINT` so script and sheet outputs
 * cannot diverge.
 */

export const WIND_VERTICAL_SHEET_ID = WIND_VERTICAL_CALC_ID;
export const WIND_VERTICAL_SOURCED_NUMBER_KEYS = ["v_mph", "kd", "kzt", "ke", "g", "cp_windward", "cp_leeward"] as const;
const KNOWN = new Set<string>([
  ...WIND_VERTICAL_SOURCED_NUMBER_KEYS,
  ...WIND_VERTICAL_SOURCED_NUMBER_KEYS.map((k) => `${k}_source`),
  "exposure",
  "exposure_source",
  "width_ft",
  "min_pressure_psf",
  "parapet_height_ft",
  "parapet_gcpn",
  "parapet_gcpn_source",
  "levels_json",
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places: number) => roundTo(v, places).toLocaleString("en-US", { maximumFractionDigits: places });
const text = (s: string) => printableCalcText(s).replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/±/g, "+/-").replace(/§/g, "");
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

/** Build flat `CalcBlockSpec` options for `struct.wind_vertical`, chunking `levels_json` when longer than `CALC_OPTION_LENGTH`. */
export function windVerticalSheetOptions(inputs: WindVerticalInput, mark?: string): Record<string, string | number> {
  const out: Record<string, string | number> = {
    v_mph: inputs.v_mph.value,
    v_mph_source: inputs.v_mph.source,
    exposure: inputs.exposure.value,
    exposure_source: inputs.exposure.source,
    kd: inputs.kd.value,
    kd_source: inputs.kd.source,
    kzt: inputs.kzt.value,
    kzt_source: inputs.kzt.source,
    ...(inputs.ke ? { ke: inputs.ke.value, ke_source: inputs.ke.source } : {}),
    g: inputs.g.value,
    g_source: inputs.g.source,
    cp_windward: inputs.cp_windward.value,
    cp_windward_source: inputs.cp_windward.source,
    cp_leeward: inputs.cp_leeward.value,
    cp_leeward_source: inputs.cp_leeward.source,
    width_ft: inputs.width_ft,
    ...(inputs.min_pressure_psf !== undefined ? { min_pressure_psf: inputs.min_pressure_psf } : {}),
    ...(inputs.parapet
      ? {
          parapet_height_ft: inputs.parapet.height_ft,
          parapet_gcpn: inputs.parapet.gcpn.value,
          parapet_gcpn_source: inputs.parapet.gcpn.source,
        }
      : {}),
    ...(mark !== undefined ? { mark } : {}),
  };
  const encoded = JSON.stringify(inputs.levels);
  if (encoded.length <= CALC_OPTION_LENGTH) out.levels_json = encoded;
  else Object.assign(out, optionPieces("levels_json_", encoded));
  return out;
}

/** Parse flat sheet options into the calc's input shape. Unknown or conflicting options are refused, never dropped. */
export function windVerticalInputsFromOptions(options: Readonly<Record<string, unknown>> | undefined): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k) && !/^levels_json_\d+$/.test(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The wind vertical distribution block doesn't take ${unknown.join(", ")}: give ${WIND_VERTICAL_SOURCED_NUMBER_KEYS.join(", ")}, exposure (each with <key>_source), width_ft, optional min_pressure_psf, optional parapet_height_ft/parapet_gcpn/parapet_gcpn_source, and levels_json (or levels_json_0, ...)`,
    };
  }
  const pieces = readOptionPieces(opts, "levels_json_");
  if (pieces !== null && typeof pieces === "object" && "refused" in pieces) return pieces;
  if (pieces !== null && opts.levels_json !== undefined) return { refused: "Provide either levels_json or its numbered pieces, not both." };
  const rawLevels = pieces ?? (typeof opts.levels_json === "string" ? opts.levels_json : null);
  if (rawLevels === null) return { refused: "The wind vertical distribution block requires levels_json (or levels_json_0, ...)" };
  let levels: unknown;
  try {
    levels = JSON.parse(rawLevels);
  } catch {
    return { refused: "The wind vertical distribution block's levels_json is not valid JSON" };
  }
  const inputs: Record<string, unknown> = { levels };
  for (const key of WIND_VERTICAL_SOURCED_NUMBER_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  if (opts.exposure !== undefined || opts.exposure_source !== undefined) {
    inputs.exposure = { value: opts.exposure, source: opts.exposure_source };
  }
  if (opts.width_ft !== undefined) inputs.width_ft = opts.width_ft;
  if (opts.min_pressure_psf !== undefined) inputs.min_pressure_psf = opts.min_pressure_psf;
  if (opts.parapet_height_ft !== undefined || opts.parapet_gcpn !== undefined || opts.parapet_gcpn_source !== undefined) {
    inputs.parapet = {
      height_ft: opts.parapet_height_ft,
      gcpn: { value: opts.parapet_gcpn, source: opts.parapet_gcpn_source },
    };
  }
  return { inputs };
}

export function windVerticalSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = windVerticalInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = windVerticalInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { refused: `The wind vertical distribution block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}` };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runWindVerticalDistribution>["detail"];
  try {
    r = runWindVerticalDistribution(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const moments = windCaseMoments(r);
  const mark = request.options?.mark;
  const inputs: CalcSheetInput[] = [
    given("v_mph", "Basic wind speed V", "mph", i.v_mph),
    given("kd", "Directionality factor Kd", "1", i.kd),
    given("kzt", "Topographic factor Kzt", "1", i.kzt),
    i.ke
      ? given("ke", "Ground elevation factor Ke", "1", i.ke)
      : typed("ke", "Ground elevation factor Ke", "1", 1.0, "Not checked: Ke omitted; conservative 1.0 per ASCE 7-22 26.9"),
    typed("kh", `Exposure coeff. Kh (Exp. ${r.exposure} at h = ${r.meanRoofHeightFt} ft)`, "1", r.kh, `Table 26.10-1 Note 1; exposure source: ${r.exposureSource}`, 4),
    given("g", "Gust-effect factor G", "1", i.g),
    given("cp_w", "Windward Cp", "1", i.cp_windward),
    given("cp_l", "Leeward Cp", "1", i.cp_leeward),
    typed("width_ft", "Building width B (default)", "ft", r.defaultWidthFt, r.levels.some((l) => l.widthOverridden) ? "Default width; setback overrides noted in table" : "Uniform tributary width normal to wind", 2),
    ...r.levels.map((lvl) =>
      typed(
        `f_${lvl.index}`,
        `Level ${lvl.index} (${lvl.name}) base shear case force F_${lvl.index}`,
        "kip",
        r.governsMinimum ? lvl.minForceKip : lvl.directionalForceKip,
        `z = ${lvl.elevationFt} ft, h_trib = ${fmt(lvl.tributaryHeightFt, 2)} ft, w = ${fmt(r.governsMinimum ? lvl.minLineLoadPlf : lvl.directionalLineLoadPlf, 2)} plf`,
        2,
      ),
    ),
    typed("m_base_val", "Base shear case overturning moment M_base", "kip.ft", r.baseOverturningMomentKipFt, r.parapet ? `Includes parapet force ${fmt(r.parapet.forceKip, 2)} kip at z = ${fmt(r.parapet.centroidElevationFt, 2)} ft` : "Sum of F_i x h_i above z = 0", 2),
  ];

  const shearSumFormula = r.levels.map((lvl) => `{f_${lvl.index}}`).join(" + ");
  const steps: CalcSheetStep[] = [
    { key: "qh", label: `Velocity pressure qh (Eq. ${EQ.velocityPressure})`, formula: "0.00256 * {kh} * {kzt} * {ke} * {v_mph} * {v_mph}", unit: "psf" },
    { key: "base_shear", label: r.governsMinimum ? `Governing base shear V_base (${r.minPressurePsf} psf min, 27.1.5)` : "Governing base shear V_base = sum(F_i)", formula: shearSumFormula, unit: "kip" },
    { key: "effective_height", label: "Base shear case resultant height h_eff = M_base / V_base", formula: "{m_base_val} / {base_shear}", unit: "ft" },
  ];

  // Structural lateral tables display Roof at top down to Base at bottom.
  const topDown = [...r.levels].reverse();
  const sections: NonNullable<CalcSheetSpec["sections"]>[number][] = [
    {
      title: `Vertical distribution to diaphragms (ASCE 7-22 Ch. 27 MWFRS${r.governsMinimum ? ` — ${r.minPressurePsf} psf min governs base shear` : ""})`,
      headers: ["Level", "z (ft)", "h_trib (ft)", "B (ft)", "p_w / p_l (psf)", "p_net (psf)", "w max (plf)", "F max (kip)", "V_i (kip)", "M_i (kip.ft)"],
      rows: [
        ...topDown.map((lvl) => [
          text(lvl.name),
          fmt(lvl.elevationFt, 2),
          fmt(lvl.tributaryHeightFt, 2),
          fmt(lvl.widthFt, 1),
          `${fmt(lvl.pWindwardPsf, 2)} / ${fmt(lvl.pLeewardPsf, 2)}`,
          fmt(lvl.pNetPsf, 2),
          fmt(lvl.lineLoadPlf, 1),
          fmt(lvl.forceKip, 2),
          fmt(lvl.storyShearKip, 2),
          fmt(lvl.overturningMomentKipFt, 2),
        ]),
        [
          "Base (sum)",
          "0",
          "—",
          "—",
          `V_calc ${fmt(r.calculatedBaseShearKip, 2)}`,
          `V_min ${fmt(r.minimumWallShearKip, 2)}`,
          r.governsMinimum ? "27.1.5 min" : "Directional",
          fmt(r.baseShearKip, 2),
          fmt(r.baseShearKip, 2),
          fmt(r.baseOverturningMomentKipFt, 2),
        ],
      ],
    },
  ];

  if (r.parapet) {
    sections.push({
      title: `Roof parapet load (ASCE 7-22 27.3.4, Eq. ${EQ.parapetPressure})`,
      headers: ["h_p (ft)", "Top z_p (ft)", "Kz(z_p)", "qp (psf)", "GCpn", "p_p (psf)", "F_p dir (kip)", "F_p used (kip)", "Centroid (ft)"],
      rows: [
        [
          fmt(r.parapet.heightFt, 2),
          fmt(r.parapet.topElevationFt, 2),
          fmt(r.parapet.kz, 4),
          fmt(r.parapet.qpPsf, 2),
          fmt(r.parapet.gcpn, 2),
          fmt(r.parapet.pressurePsf, 2),
          fmt(r.parapet.directionalForceKip, 2),
          fmt(r.parapet.forceKip, 2),
          fmt(r.parapet.centroidElevationFt, 2),
        ],
      ],
    });
  }

  return {
    template: WIND_VERTICAL_SHEET_ID,
    title: text(`Wind vertical distribution to diaphragms (ASCE 7-22 Ch. 27)${typeof mark === "string" && mark.trim() ? ` — ${mark.trim()}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: `ASCE/SEI 7 26.10.2, Eq. ${EQ.velocityPressure}`, edition: "7-22", note: `Velocity pressure qz = 0.00256 Kz Kzt Ke V^2 (Exposure ${r.exposure}, Table 26.10-1 Note 1)` },
      { section: `ASCE/SEI 7 27.3.1, Eq. ${EQ.designPressure}`, edition: "7-22", note: "Net lateral wall pressure p_net = Kd G (qz Cp_w - qh Cp_l); internal +/-GCpi cancels between opposite walls" },
      ...(r.parapet
        ? [{ section: `ASCE/SEI 7 27.3.4, Eq. ${EQ.parapetPressure}`, edition: "7-22", note: text(`Parapet p_p = Kd qp GCpn (GCpn = ${r.parapet.gcpn}; source: ${r.parapet.gcpnSource}); force delivered to roof at centroid z = ${fmt(r.parapet.centroidElevationFt, 2)} ft`) }]
        : []),
      {
        section: "ASCE/SEI 7 27.1.5",
        edition: "7-22",
        note: `Minimum wall load (${r.minPressurePsf} psf): V_min = ${fmt(r.minimumWallShearKip, 2)} kip vs V_calc = ${fmt(r.calculatedBaseShearKip, 2)} kip => ${r.governsMinimum ? "minimum governs shear" : "directional governs shear"}`,
      },
      { section: "Base moments", note: text(`Directional ${fmt(moments.directional, 2)} kip.ft, minimum wall load ${fmt(moments.minimum, 2)} kip.ft. Story shear and moments use the larger base shear case.`) },
      ...(moments.mixed ? [{ section: "Check both cases", note: "Use the larger force at each diaphragm. These maxima are not simultaneous. Check both overturning moments." }] : []),
      { section: "Exposure source", note: text(`Exposure ${r.exposure}: ${r.exposureSource}`) },
      { section: "Basis", note: text(WIND_VERTICAL_INPUTS_NOTE) },
      { section: "Not checked here", note: text(WIND_VERTICAL_SCOPE_NOTE) },
    ],
    sections,
    result: { key: "base_shear", label: "Governing wind base shear V_base" },
  };
}

export const WIND_VERTICAL_SHEET: CalcSheetTemplateRow = {
  id: WIND_VERTICAL_SHEET_ID,
  label: "Wind vertical distribution to diaphragms (ASCE 7-22 Ch. 27)",
  discipline: "structure",
  build: (_model, request) => windVerticalSheetSpec(request),
  // Every input is on the block: no element edit changes what it prints.
  additionalReads: () => () => false,
};
