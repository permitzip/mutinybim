// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  ECCENTRIC_WELD_GROUP_CALC_ID,
  ECCENTRIC_WELD_GROUP_INPUTS_NOTE,
  ECCENTRIC_WELD_GROUP_SCOPE_NOTE,
  eccentricWeldGroupInputSchema,
  runEccentricWeldGroup,
  type EccentricWeldGroupInput,
} from "./eccentric-weld-group";

/**
 * `struct.eccentric_weld_group` as a live calculation block on a sheet
 * (AISC Steel Construction Manual 16th Ed. Part 8 / AISC 360-22 §J2.4).
 * All options are flat scalars (`string | number`) so sheet blocks store exact,
 * deterministic inputs for both preset patterns and custom segment arrays.
 */

export const ECCENTRIC_WELD_GROUP_SHEET_ID = ECCENTRIC_WELD_GROUP_CALC_ID;

const SEGMENTS_CHUNK_LIMIT = 400;

export const ECCENTRIC_WELD_NUMBER_KEYS = [
  "l_in",
  "kl_in",
  "weld_size_sixteenths",
  "pu_kips",
  "load_angle_deg",
  "eccentricity_x_in",
  "eccentricity_y_in",
] as const;

export const ECCENTRIC_WELD_STRING_KEYS = ["mark", "shape", "electrode", "design_method"] as const;

export const ECCENTRIC_WELD_BASE_METAL_KEYS = ["bm_t_min_in", "bm_fu_ksi", "bm_fy_ksi", "bm_double_sided"] as const;

const KNOWN_FIXED = new Set<string>([
  ...ECCENTRIC_WELD_NUMBER_KEYS,
  ...ECCENTRIC_WELD_STRING_KEYS,
  ...ECCENTRIC_WELD_BASE_METAL_KEYS,
  "segments_json",
  "segments_json_chunks",
  "useBuiltinFallback",
]);

function isKnownOptionKey(key: string): boolean {
  if (KNOWN_FIXED.has(key)) return true;
  return /^segments_json_\d+$/.test(key);
}

const fmt = (v: number, places = 2) =>
  roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });

/** Clean printable sheet text with no pipe (`|`) characters or unsupported glyphs. */
const text = (s: string) =>
  printableCalcText(s)
    .replace(/\|/g, "/")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "");

/** Convert typed `EccentricWeldGroupInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function eccentricWeldGroupSheetOptions(
  input: EccentricWeldGroupInput,
): { readonly options: Record<string, string | number> } | { readonly refused: string } {
  const parsed = eccentricWeldGroupInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The eccentric weld group block's inputs aren't valid: ${first ? `${first.path.join(".") || "inputs"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  const options: Record<string, string | number> = {
    weld_size_sixteenths: i.weld_size_sixteenths,
    electrode: i.electrode,
    pu_kips: i.pu_kips,
    load_angle_deg: i.load_angle_deg,
    eccentricity_x_in: i.eccentricity_x_in,
    eccentricity_y_in: i.eccentricity_y_in,
    design_method: i.design_method,
  };
  if (i.mark !== undefined) options.mark = i.mark;
  if (i.segments !== undefined) {
    options.shape = "custom";
    const encoded = JSON.stringify(i.segments);
    if (encoded.length <= SEGMENTS_CHUNK_LIMIT) {
      options.segments_json = encoded;
    } else {
      const chunks = Math.ceil(encoded.length / SEGMENTS_CHUNK_LIMIT);
      options.segments_json_chunks = chunks;
      for (let idx = 0; idx < chunks; idx++) {
        options[`segments_json_${idx}`] = encoded.slice(idx * SEGMENTS_CHUNK_LIMIT, (idx + 1) * SEGMENTS_CHUNK_LIMIT);
      }
    }
  } else {
    options.shape = i.shape as string;
    if (i.l_in !== undefined) options.l_in = i.l_in;
    if (i.kl_in !== undefined) options.kl_in = i.kl_in;
  }
  if (i.base_metal !== undefined) {
    options.bm_t_min_in = i.base_metal.t_min_in;
    options.bm_fu_ksi = i.base_metal.fu_ksi;
    options.bm_fy_ksi = i.base_metal.fy_ksi;
    options.bm_double_sided = i.base_metal.double_sided ? "true" : "false";
  }
  return { options };
}

/** Rebuild structured `struct.eccentric_weld_group` calc inputs from flat sheet block options. */
export function eccentricWeldGroupInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !isKnownOptionKey(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The eccentric weld group block doesn't take ${unknown.join(", ")}: give shape, l_in/kl_in (or segments_json), weld_size_sixteenths, electrode, pu_kips, load_angle_deg, eccentricity_x_in, eccentricity_y_in, design_method, and optional bm_t_min_in, bm_fu_ksi, bm_fy_ksi, bm_double_sided, mark`,
    };
  }

  const inputs: Record<string, unknown> = {};
  for (const key of ECCENTRIC_WELD_STRING_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  for (const key of ECCENTRIC_WELD_NUMBER_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }

  // Decode segments JSON (single string or chunked)
  let rawSegmentsJson: string | undefined;
  if (typeof opts.segments_json === "string") {
    rawSegmentsJson = opts.segments_json;
  } else if (typeof opts.segments_json_chunks === "number" && Number.isInteger(opts.segments_json_chunks) && opts.segments_json_chunks > 0) {
    let joined = "";
    for (let idx = 0; idx < opts.segments_json_chunks; idx++) {
      const part = opts[`segments_json_${idx}`];
      if (typeof part !== "string") {
        return { refused: `The eccentric weld group block is missing segments_json_${idx}` };
      }
      joined += part;
    }
    rawSegmentsJson = joined;
  }
  if (rawSegmentsJson !== undefined) {
    try {
      inputs.segments = JSON.parse(rawSegmentsJson);
    } catch {
      return { refused: "The eccentric weld group block's segments_json is not valid JSON" };
    }
  }

  const hasAnyBm = ECCENTRIC_WELD_BASE_METAL_KEYS.some((k) => opts[k] !== undefined);
  if (hasAnyBm) {
    const bm: Record<string, unknown> = {
      t_min_in: opts.bm_t_min_in,
      fu_ksi: opts.bm_fu_ksi,
      fy_ksi: opts.bm_fy_ksi,
    };
    if (opts.bm_double_sided !== undefined) {
      if (opts.bm_double_sided === "true" || opts.bm_double_sided === 1 || opts.bm_double_sided === true) {
        bm.double_sided = true;
      } else if (opts.bm_double_sided === "false" || opts.bm_double_sided === 0 || opts.bm_double_sided === false) {
        bm.double_sided = false;
      } else {
        bm.double_sided = opts.bm_double_sided;
      }
    }
    inputs.base_metal = bm;
  }

  return { inputs };
}

export function eccentricWeldGroupSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = eccentricWeldGroupInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = eccentricWeldGroupInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The eccentric weld group block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runEccentricWeldGroup>["detail"];
  try {
    r = runEccentricWeldGroup(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = typeof request.options?.mark === "string" && request.options.mark.trim() ? request.options.mark.trim() : i.mark;
  const availSym = r.designMethod === "LRFD" ? "phi Rn" : "Rn/Omega";
  const demandSym = r.designMethod === "LRFD" ? "Pu" : "Pa";

  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 20): CalcSheetInput => ({
    key,
    label: text(label),
    unit,
    bind: { from: "typed", value },
    basis: text(basis),
    maximumFractionDigits,
  });

  const inputs: CalcSheetInput[] = [
    typed("l_ref", "Reference length l", "in", roundTo(r.referenceLengthIn, 3), `${r.shapeLabel}; L_total = ${fmt(r.lTotalIn, 2)} in`, 3),
    typed("ip", "Polar inertia Ip", "in3", roundTo(r.ipIn3, 2), `CG = (${fmt(r.cgXIn, 2)}, ${fmt(r.cgYIn, 2)}) in`, 2),
    typed("d_weld", "Fillet weld size D", "1", r.weldSizeSixteenths, `${r.weldSizeSixteenths}/16 in (${fmt(r.weldSizeIn, 4)} in); te = ${fmt(r.effectiveThroatIn, 4)} in`, 0),
    typed("c1", "Electrode factor C1", "1", roundTo(r.c1Electrode, 4), `${r.electrode} (FEXX = ${r.fExxKsi} ksi, Table 8-3)`, 4),
    typed("c_icr", "ICR coefficient C_icr", "1", roundTo(r.cIcr, 4), r.isConcentric ? "Concentric loading" : `IC = (${fmt(r.icXIn ?? 0, 2)}, ${fmt(r.icYIn ?? 0, 2)}) in, Eq. J2-5`, 4),
    typed("rn_el", "Elastic nominal Rn", "kip", roundTo(r.rnElasticKips, 2), `f_max = ${fmt(r.fMaxKipIn, 3)} kip/in (conservative baseline)`, 2),
    typed("pu", `Applied demand ${demandSym}`, "kip", r.puKips, `Angle = ${r.loadAngleDeg} deg, ex = ${r.eccentricityXIn} in, ey = ${r.eccentricityYIn} in`),
  ];

  const capacityRows: string[][] = [
    [
      "ICR Method (AISC Part 8 + Eq. J2-5)",
      `C_icr = ${fmt(r.cIcr, 4)}, Rn = ${fmt(r.rnIcrKips, 2)} kip`,
      `${availSym} = ${fmt(r.phiRnIcrKips, 2)} kip (${r.designMethod})`,
      fmt(r.utilization, 3),
      r.weldCapacityOk ? "PASS" : "FAIL",
    ],
    [
      "Elastic Vector Baseline (no dir. inc.)",
      `f_max = ${fmt(r.fMaxKipIn, 3)} kip/in, Rn = ${fmt(r.rnElasticKips, 2)} kip`,
      `${availSym} = ${fmt(r.phiRnElasticKips, 2)} kip (ICR/El = ${fmt(r.icrToElasticRatio, 2)}x)`,
      fmt(r.elasticUtilization, 3),
      r.elasticUtilization <= 1.0 + 1e-9 ? "PASS" : "INFO",
    ],
    [
      "Required weld size (ICR strength)",
      `Provided D = ${r.weldSizeSixteenths}/16 in`,
      `Required D_req = ${r.dReqSixteenths}/16 in (exact ${fmt(r.dReqExactSixteenths, 2)})`,
      `${r.weldSizeSixteenths}/${r.dReqSixteenths || 1}`,
      r.weldCapacityOk ? "PASS" : "FAIL",
    ],
  ];

  const baseMetalRows: string[][] = r.baseMetal
    ? [
        [
          "Min fillet weld size (Table J2.4)",
          `w = ${r.weldSizeSixteenths}/16 in (${fmt(r.weldSizeIn, 4)} in)`,
          `w_min = ${r.baseMetal.minWeldSizeSixteenths}/16 in for t_min = ${fmt(r.baseMetal.tMinIn, 3)} in`,
          r.baseMetal.minWeldSizeOk ? "OK" : "UNDERSIZED",
          r.baseMetal.minWeldSizeOk ? "PASS" : "FAIL",
        ],
        [
          "Max edge weld size (J2.2b)",
          `w = ${fmt(r.weldSizeIn, 4)} in`,
          `w_max = ${fmt(r.baseMetal.maxWeldSizeIn, 4)} in (t_min = ${fmt(r.baseMetal.tMinIn, 3)} in)`,
          r.baseMetal.maxWeldSizeOk ? "OK" : "OVERSIZED",
          r.baseMetal.maxWeldSizeOk ? "PASS" : "FAIL",
        ],
        [
          `Base metal shear (J4.2, ${r.baseMetal.governingState.replace("_", " ")})`,
          `q_u = ${fmt(r.baseMetal.peakDemandKipIn, 3)} kip/in`,
          `q_avail = ${fmt(r.baseMetal.availShearKipIn, 3)} kip/in (t_eff = ${fmt(r.baseMetal.tEffIn, 3)} in)`,
          fmt(r.baseMetal.shearUtilization, 3),
          r.baseMetal.shearOk ? "PASS" : "FAIL",
        ],
      ]
    : [
        [
          "Base metal checks (Table J2.4 / J4.2)",
          "Not supplied",
          "Supply base_metal (t_min_in, fu_ksi, fy_ksi) to check limits",
          "n/a",
          "NOT CHECKED",
        ],
      ];

  const governingRows: string[][] = [
    [
      text(mark ?? "Weld Group"),
      text(r.shapeLabel),
      `${demandSym} = ${fmt(r.puKips, 2)} kip vs ${availSym},icr = ${fmt(r.phiRnIcrKips, 2)} kip`,
      r.failedChecks.length === 0 ? "All checks satisfied" : text(`Failed: ${r.failedChecks.join(", ")}`),
      r.status.toUpperCase(),
    ],
  ];

  const availFormula =
    r.designMethod === "LRFD" ? "0.75 * {rn_icr}" : "{rn_icr} / 2";
  const availElasticFormula =
    r.designMethod === "LRFD" ? "0.75 * {rn_el}" : "{rn_el} / 2";

  return {
    template: ECCENTRIC_WELD_GROUP_SHEET_ID,
    title: text(`AISC 360-22 Eccentric Fillet Weld Group${mark ? ` - ${mark}` : ""}`),
    inputs,
    lookups: [],
    steps: [
      { key: "rn_icr", label: "Nominal ICR capacity Rn = C_icr x C1 x D x l", formula: "{c_icr} * {c1} * {d_weld} * {l_ref}", unit: "kip" },
      { key: "avail_icr", label: `Available ICR capacity ${availSym},icr`, formula: availFormula, unit: "kip" },
      { key: "avail_el", label: `Available elastic baseline ${availSym},elastic`, formula: availElasticFormula, unit: "kip" },
      { key: "icr_dc", label: `Governing ICR utilization ${demandSym} / ${availSym},icr`, formula: "{pu} / {avail_icr}", unit: "1" },
    ],
    checks: [],
    citations: [
      { section: "AISC 360-22 J2.4, Table J2.5, Eq. J2-5", edition: "2022", note: text("Fillet weld strength, phi = 0.75 (LRFD) / Omega = 2.00 (ASD), directional strength increase") },
      { section: "AISC Steel Construction Manual Part 8", edition: "16th Ed.", note: text("Instantaneous Center of Rotation (Lesik & Kennedy 1990) and Elastic Vector Method") },
      { section: "AISC 360-22 Table J2.4, J2.2b, J4.2", edition: "2022", note: text("Minimum/maximum fillet weld sizes and base metal shear yielding/rupture checks") },
      { section: "Basis", note: text(ECCENTRIC_WELD_GROUP_INPUTS_NOTE) },
      { section: "Not checked here", note: text(ECCENTRIC_WELD_GROUP_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "ICR vs Elastic Vector capacity comparison (AISC Manual Part 8)",
        headers: ["Method / Check", "Demand / Nominal", "Available Capacity", "D/C Ratio", "Status"],
        rows: capacityRows.map((row) => row.map(text)),
      },
      {
        title: "Base metal & fillet weld size limits (AISC 360-22)",
        headers: ["Check", "Provided / Demand", "Code Limit / Capacity", "Ratio / Note", "Status"],
        rows: baseMetalRows.map((row) => row.map(text)),
      },
      {
        title: "Governing weld group status",
        headers: ["Mark", "Configuration", "Demand vs ICR Capacity", "Summary", "Status"],
        rows: governingRows.map((row) => row.map(text)),
      },
    ],
    result: { key: "icr_dc", label: `Governing status: ${r.status.toUpperCase()} (ICR D/C)` },
  };
}

export const ECCENTRIC_WELD_GROUP_SHEET: CalcSheetTemplateRow = {
  id: ECCENTRIC_WELD_GROUP_SHEET_ID,
  label: "AISC 360-22 eccentric fillet weld group (ICR & elastic)",
  discipline: "structure",
  build: (_model, request) => eccentricWeldGroupSheetSpec(request),
  additionalReads: () => () => false,
};
