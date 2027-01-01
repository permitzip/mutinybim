// SPDX-License-Identifier: Apache-2.0
import {
  CALC_OPTION_LENGTH,
  optionPieces,
  readOptionPieces,
  type CalcSheetBuildRequest,
  type CalcSheetInput,
  type CalcSheetSpec,
  type CalcSheetTemplateRow,
} from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  ECCENTRIC_BOLT_GROUP_CALC_ID,
  ECCENTRIC_BOLT_GROUP_INPUTS_NOTE,
  ECCENTRIC_BOLT_GROUP_SCOPE_NOTE,
  eccentricBoltGroupInputSchema,
  runEccentricBoltGroup,
  type EccentricBoltGroupInput,
} from "./eccentric-bolt-group";

/**
 * `struct.eccentric_bolt_group` as a live calculation block on a sheet
 * (AISC 16th Ed. Manual Part 7 & AISC 360-22 Chapter J).
 * All options are flat scalars (`grid_*` or `bolts_json` / `bolts_json_0`, ...),
 * validated and solved through the exact same schema and solver as `CALC_POINT`.
 */

export const ECCENTRIC_BOLT_GROUP_SHEET_ID = ECCENTRIC_BOLT_GROUP_CALC_ID;

const GRID_KEYS = ["grid_rows", "grid_cols", "grid_pitch_in", "grid_gage_in"] as const;
const SLIP_KEYS = ["slip_mu_class", "slip_hole_type", "slip_du", "slip_hf"] as const;
const BEARING_KEYS = [
  "plate_t_in",
  "plate_fu_ksi",
  "plate_lc_edge_in",
  "plate_lc_spacing_in",
  "plate_deformation_considered",
] as const;

const KNOWN = new Set<string>([
  "mark",
  ...GRID_KEYS,
  "bolts_json",
  "bolt_diameter_in",
  "bolt_grade",
  "shear_planes",
  ...SLIP_KEYS,
  ...BEARING_KEYS,
  "pu_kips",
  "load_angle_deg",
  "eccentricity_x_in",
  "eccentricity_y_in",
  "design_method",
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) =>
  roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });

/** Clean sheet text: printable glyphs and never a pipe character (`|`) in cell text. */
const text = (s: string) =>
  printableCalcText(s)
    .replace(/\|/g, "/")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "");

/** Convert typed `EccentricBoltGroupInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function eccentricBoltGroupSheetOptions(
  input: EccentricBoltGroupInput,
): { readonly options: Record<string, string | number> } | { readonly refused: string } {
  const parsed = eccentricBoltGroupInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The eccentric bolt group block's inputs aren't valid: ${first ? `${first.path.join(".") || "inputs"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  const options: Record<string, string | number> = {
    bolt_diameter_in: i.bolt_diameter_in,
    bolt_grade: i.bolt_grade,
    shear_planes: i.shear_planes,
    pu_kips: i.pu_kips,
    load_angle_deg: i.load_angle_deg,
    eccentricity_x_in: i.eccentricity_x_in,
    eccentricity_y_in: i.eccentricity_y_in,
    design_method: i.design_method,
  };
  if (i.mark !== undefined) options.mark = i.mark;
  if (i.grid !== undefined) {
    options.grid_rows = i.grid.rows;
    options.grid_cols = i.grid.cols;
    if (i.grid.pitch_in !== undefined) options.grid_pitch_in = i.grid.pitch_in;
    if (i.grid.gage_in !== undefined) options.grid_gage_in = i.grid.gage_in;
  }
  if (i.bolts !== undefined) {
    const encoded = JSON.stringify(i.bolts);
    if (encoded.length <= CALC_OPTION_LENGTH) options.bolts_json = encoded;
    else Object.assign(options, optionPieces("bolts_json_", encoded));
  }
  if (i.slip_critical !== undefined) {
    options.slip_mu_class = i.slip_critical.mu_class;
    options.slip_hole_type = i.slip_critical.hole_type;
    options.slip_du = i.slip_critical.du;
    options.slip_hf = i.slip_critical.hf;
  }
  if (i.plate_bearing !== undefined) {
    options.plate_t_in = i.plate_bearing.t_in;
    options.plate_fu_ksi = i.plate_bearing.fu_ksi;
    if (i.plate_bearing.lc_edge_in !== undefined) options.plate_lc_edge_in = i.plate_bearing.lc_edge_in;
    if (i.plate_bearing.lc_spacing_in !== undefined) options.plate_lc_spacing_in = i.plate_bearing.lc_spacing_in;
    options.plate_deformation_considered = i.plate_bearing.deformation_considered ? "true" : "false";
  }
  return { options };
}

/** Rebuild structured `struct.eccentric_bolt_group` calc inputs from flat sheet block options. */
export function eccentricBoltGroupInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k) && !/^bolts_json_\d+$/.test(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The eccentric bolt group block doesn't take ${unknown.join(", ")}: give grid_rows/grid_cols/grid_pitch_in/grid_gage_in or bolts_json, bolt_diameter_in, bolt_grade, shear_planes, pu_kips, load_angle_deg, eccentricity_x_in, eccentricity_y_in, design_method, and optional slip_* or plate_* fields`,
    };
  }

  const inputs: Record<string, unknown> = {};
  if (opts.mark !== undefined) inputs.mark = opts.mark;
  for (const key of [
    "bolt_diameter_in",
    "bolt_grade",
    "shear_planes",
    "pu_kips",
    "load_angle_deg",
    "eccentricity_x_in",
    "eccentricity_y_in",
    "design_method",
  ] as const) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }

  const hasGrid = GRID_KEYS.some((k) => opts[k] !== undefined);
  if (hasGrid) {
    const grid: Record<string, unknown> = {
      rows: opts.grid_rows,
      cols: opts.grid_cols,
    };
    if (opts.grid_pitch_in !== undefined) grid.pitch_in = opts.grid_pitch_in;
    if (opts.grid_gage_in !== undefined) grid.gage_in = opts.grid_gage_in;
    inputs.grid = grid;
  }

  const pieces = readOptionPieces(opts, "bolts_json_");
  if (pieces !== null && typeof pieces === "object" && "refused" in pieces) return pieces;
  if (pieces !== null && opts.bolts_json !== undefined) {
    return { refused: "Provide either bolts_json or its numbered pieces, not both." };
  }
  const rawBolts = pieces ?? (typeof opts.bolts_json === "string" ? opts.bolts_json : null);
  if (rawBolts !== null) {
    try {
      inputs.bolts = JSON.parse(rawBolts);
    } catch {
      return { refused: "The eccentric bolt group block's bolts_json is not valid JSON" };
    }
  }

  const hasSlip = SLIP_KEYS.some((k) => opts[k] !== undefined);
  if (hasSlip) {
    const sc: Record<string, unknown> = {
      mu_class: opts.slip_mu_class,
      hole_type: opts.slip_hole_type,
    };
    if (opts.slip_du !== undefined) sc.du = opts.slip_du;
    if (opts.slip_hf !== undefined) sc.hf = opts.slip_hf;
    inputs.slip_critical = sc;
  }

  const hasBearing = BEARING_KEYS.some((k) => opts[k] !== undefined);
  if (hasBearing) {
    const pb: Record<string, unknown> = {
      t_in: opts.plate_t_in,
      fu_ksi: opts.plate_fu_ksi,
    };
    if (opts.plate_lc_edge_in !== undefined) pb.lc_edge_in = opts.plate_lc_edge_in;
    if (opts.plate_lc_spacing_in !== undefined) pb.lc_spacing_in = opts.plate_lc_spacing_in;
    if (opts.plate_deformation_considered !== undefined) {
      if (opts.plate_deformation_considered === "true" || opts.plate_deformation_considered === true) {
        pb.deformation_considered = true;
      } else if (opts.plate_deformation_considered === "false" || opts.plate_deformation_considered === false) {
        pb.deformation_considered = false;
      } else {
        return { refused: "plate_deformation_considered must be true or false" };
      }
    }
    inputs.plate_bearing = pb;
  }

  return { inputs };
}

export function eccentricBoltGroupSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = eccentricBoltGroupInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = eccentricBoltGroupInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The eccentric bolt group block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runEccentricBoltGroup>["detail"];
  try {
    r = runEccentricBoltGroup(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = typeof request.options?.mark === "string" && request.options.mark.trim() ? request.options.mark.trim() : i.mark;
  const capSym = r.designMethod === "LRFD" ? "phi Rn" : "Rn / Omega";
  const singleSym = r.designMethod === "LRFD" ? "phi rn" : "rn / Omega";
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
    typed("n_bolts", "Bolt count n", "1", r.boltCount, `${r.patternLabel}; Jp = ${fmt(r.polarInertiaIn2, 2)} in2`, 0),
    typed("db", "Bolt diameter db", "in", r.boltDiameterIn, `${r.boltGrade}, ${r.shearPlanes} shear plane${r.shearPlanes > 1 ? "s" : ""}, Fnv = ${r.fnvKsi} ksi`, 3),
    typed("e_perp", "Perpendicular eccentricity e", "in", roundTo(r.eccentricityPerpIn, 3), `ex = ${fmt(r.eccentricityXIn, 2)} in, ey = ${fmt(r.eccentricityYIn, 2)} in, angle = ${fmt(r.loadAngleDeg, 1)} deg`, 3),
    typed("pu", `Applied load ${demandSym}`, "kip", r.puKips, `${r.designMethod} load at ${fmt(r.loadAngleDeg, 1)} deg from vertical`, 2),
    typed("single_avail", `Governing single-bolt ${singleSym}`, "kip", roundTo(r.singleBoltAvailKips, 3), `Governing state: ${r.governingLimitState.replace(/_/g, " ")}`, 3),
    typed("c_icr", "ICR coefficient C_icr", "1", roundTo(r.cIcr, 4), r.r0In !== null ? `Crawford & Kulak (1971), r0 = ${fmt(r.r0In, 3)} in` : "Concentric (e = 0)", 4),
    typed("c_elastic", "Elastic coefficient C_elastic", "1", roundTo(r.cElastic, 4), `Elastic vector method (Jp = ${fmt(r.polarInertiaIn2, 2)} in2)`, 4),
  ];

  const singleBoltRows: string[][] = [
    [
      "Bolt shear (J3.7, T.J3.2)",
      `${fmt(r.rnShearKips, 2)} kip`,
      `${fmt(r.availShearKips, 3)} kip`,
      r.governingLimitState === "bolt_shear" ? "GOVERNS" : "checked",
    ],
    [
      "Plate bearing / tearout (J3.11)",
      r.rnBearingGoverningKips !== null ? `${fmt(r.rnBearingGoverningKips, 2)} kip` : "not requested",
      r.availBearingKips !== null ? `${fmt(r.availBearingKips, 3)} kip` : "n/a",
      r.governingLimitState === "plate_bearing" || r.governingLimitState === "plate_tearout"
        ? `GOVERNS (${r.governingLimitState.replace("plate_", "")})`
        : r.availBearingKips !== null
          ? "checked"
          : "n/a",
    ],
    [
      "Slip-critical (J3.9, T.J3.1)",
      r.rnSlipKips !== null ? `${fmt(r.rnSlipKips, 2)} kip` : "not requested",
      r.availSlipKips !== null ? `${fmt(r.availSlipKips, 3)} kip` : "n/a",
      r.governingLimitState === "slip_critical" ? "GOVERNS" : r.availSlipKips !== null ? "checked" : "n/a",
    ],
  ];

  const comparisonRows: string[][] = [
    [
      "Instantaneous Center (ICR)",
      fmt(r.cIcr, 4),
      `${fmt(r.groupAvailIcrKips, 2)} kip`,
      fmt(r.utilizationIcr, 3),
      r.passesIcr ? "PASS" : "FAIL",
    ],
    [
      "Elastic Vector Method",
      fmt(r.cElastic, 4),
      `${fmt(r.groupAvailElasticKips, 2)} kip`,
      fmt(r.utilizationElastic, 3),
      r.passesElastic ? "PASS" : "EXCEEDS (conservative)",
    ],
  ];

  const governingRows: string[][] = [
    [
      text(mark ?? "Bolt Group"),
      text(`${r.boltCount} - ${r.boltDiameterIn} in ${r.boltGrade}`),
      `Bolt #${r.criticalBoltNumber} (${fmt(r.criticalBoltCoordsIn.x_in, 2)}, ${fmt(r.criticalBoltCoordsIn.y_in, 2)}) in, Re,max = ${fmt(r.maxElasticBoltForceKips, 2)} kip`,
      `ICR/Elastic = ${fmt(r.icrToElasticRatio, 3)}, D/C = ${fmt(r.utilizationIcr, 3)}`,
      r.status,
    ],
  ];

  return {
    template: ECCENTRIC_BOLT_GROUP_SHEET_ID,
    title: text(`AISC 360-22 eccentric bolt group (${r.designMethod})${mark ? ` - ${mark}` : ""}`),
    inputs,
    lookups: [],
    steps: [
      { key: "cap_icr", label: `Group ICR capacity ${capSym},icr = C_icr x ${singleSym}`, formula: "{c_icr} * {single_avail}", unit: "kip" },
      { key: "util_icr", label: `ICR utilization ${demandSym} / (${capSym},icr)`, formula: "{pu} / {cap_icr}", unit: "1" },
      { key: "cap_elastic", label: `Group elastic capacity ${capSym},elastic = C_elastic x ${singleSym}`, formula: "{c_elastic} * {single_avail}", unit: "kip" },
      { key: "icr_ratio", label: "ICR-to-elastic ratio C_icr / C_elastic", formula: "{c_icr} / {c_elastic}", unit: "1" },
    ],
    checks: [],
    citations: [
      { section: "AISC Manual 16th Ed. Part 7 (Tables 7-6 to 7-13)", edition: "16th Ed.", note: text("Instantaneous Center of Rotation (Crawford & Kulak 1971) and Elastic Vector Method") },
      { section: "ANSI/AISC 360-22 J3.7, J3.9, J3.11, Tables J3.1 & J3.2", edition: "2022", note: text("Single-bolt shear, slip-critical pretension, and plate bearing/tearout strengths") },
      { section: "Basis", note: text(ECCENTRIC_BOLT_GROUP_INPUTS_NOTE) },
      { section: "Not checked here", note: text(ECCENTRIC_BOLT_GROUP_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: `Single-bolt available strength (${r.designMethod})`,
        headers: ["Limit State", "Nominal rn", `Available ${singleSym}`, "Role"],
        rows: singleBoltRows.map((row) => row.map(text)),
      },
      {
        title: "Bolt group method comparison (ICR vs. Elastic Vector)",
        headers: ["Method", "Coeff. C", `Group ${capSym}`, "D/C Ratio", "Status"],
        rows: comparisonRows.map((row) => row.map(text)),
      },
      {
        title: "Governing connection status",
        headers: ["Mark", "Fasteners", "Critical Bolt (Elastic)", "Summary", "Status"],
        rows: governingRows.map((row) => row.map(text)),
      },
    ],
    result: { key: "util_icr", label: `Governing status: ${r.status} (ICR D/C)` },
  };
}

export const ECCENTRIC_BOLT_GROUP_SHEET: CalcSheetTemplateRow = {
  id: ECCENTRIC_BOLT_GROUP_SHEET_ID,
  label: "AISC 360-22 eccentric bolt group (ICR & elastic vector)",
  discipline: "structure",
  build: (_model, request) => eccentricBoltGroupSheetSpec(request),
  additionalReads: () => () => false,
};
