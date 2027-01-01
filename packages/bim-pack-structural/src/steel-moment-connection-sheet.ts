// SPDX-License-Identifier: Apache-2.0
import { readOptionPieces } from "@permitzip/bim-kernel/calc-sheets";
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  STEEL_MOMENT_CONNECTION_CALC_ID,
  STEEL_MOMENT_CONNECTION_SCOPE_NOTE,
  runSteelMomentConnection,
  steelMomentConnectionInputSchema,
} from "./steel-moment-connection";

/**
 * `struct.steel_moment_connection` as a live calculation block on a sheet.
 * Flat scalar options map directly to the calc inputs. Produces a compact,
 * print-safe table layout with zero pipe (`|`) characters inside cell text.
 */

export const STEEL_MOMENT_CONNECTION_SHEET_ID = STEEL_MOMENT_CONNECTION_CALC_ID;

export const STEEL_MOMENT_CONNECTION_OPTION_KEYS = [
  "mark",
  "beam_section",
  "column_section",
  "fy_beam_ksi",
  "fy_column_ksi",
  "e_ksi",
  "column_location",
  "beam_side",
  "at_column_top",
  "distance_to_end_in",
  "story_height_ft",
  "pu_column_kip",
  "mu_kip_ft",
  "mu2_kip_ft",
  "use_beam_plastic_moment",
  "ry",
  "weld_leg_in",
  "bearing_length_in",
  "panel_zone_inelastic",
  "catalogue",
  "continuity_clip_in",
  "continuity_plate_thickness_in",
  "continuity_plate_fy_ksi",
  "doubler_plate_thickness_in",
  "doubler_plate_fy_ksi",
] as const;

const KNOWN = new Set<string>([...STEEL_MOMENT_CONNECTION_OPTION_KEYS, "useBuiltinFallback"]);

const fmt = (v: number, places = 2): string =>
  Number.isFinite(v)
    ? roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places })
    : "inf";

const cleanText = (s: string): string =>
  printableCalcText(s)
    .replace(/\|/g, "/")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "Sec. ")
    .replace(/×/g, "x")
    .replace(/·/g, "*");

/** Parse flat sheet block options into `struct.steel_moment_connection` inputs. Refuses unknown options. */
export function steelMomentConnectionInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k) && !/^catalogue_\d+$/.test(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The steel moment connection block doesn't take ${unknown.join(", ")}. Allowed options: ${STEEL_MOMENT_CONNECTION_OPTION_KEYS.join(", ")}.`,
    };
  }
  const pieces = readOptionPieces(opts, "catalogue_");
  if (pieces !== null && typeof pieces !== "string") return pieces;
  if (pieces !== null && opts.catalogue !== undefined) return { refused: "Give only one steel catalogue." };
  const catalogue = pieces ?? opts.catalogue;
  const inputs: Record<string, unknown> = {};
  for (const key of STEEL_MOMENT_CONNECTION_OPTION_KEYS) {
    if (key === "catalogue" && typeof catalogue === "string") {
      try { inputs.catalogue = JSON.parse(catalogue); }
      catch { return { refused: "Invalid serialized project steel catalogue." }; }
    } else if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  return { inputs };
}

export function steelMomentConnectionSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = steelMomentConnectionInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = steelMomentConnectionInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The steel moment connection block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runSteelMomentConnection>["detail"];
  try {
    r = runSteelMomentConnection(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 3): CalcSheetInput => ({
    key,
    label: cleanText(label),
    unit,
    bind: { from: "typed", value },
    basis: cleanText(basis),
    maximumFractionDigits,
  });

  const configWords = `${r.columnLocation}, ${r.beamSide.replace("_", "-")}${r.atColumnTop ? ", at column top" : ""}${r.distanceToEndIn !== null ? `, end dist ${fmt(r.distanceToEndIn, 2)} in` : ""}`;
  const inputs: CalcSheetInput[] = [
    typed("mu1", "Primary moment Mu1", "kip.ft", r.mu1KipFt, `${r.beam.id} (db=${r.beam.d} in, tfb=${r.beam.tf} in, Fy=${r.fyBeamKsi} ksi); ${r.momentBasis}`, 2),
    ...(r.beamSide === "two_sided" ? [typed("mu2", "Opposing moment Mu2", "kip.ft", r.mu2KipFt, `Two-sided framing into ${r.column.id}`, 2)] : []),
    typed("lever_arm", "Beam flange lever arm (db - tfb)", "in", r.beam.d - r.beam.tf, `${r.beam.d} - ${r.beam.tf} in; beam phi*Mp = ${fmt(r.beamPhiMpKipFt, 1)} kip-ft (DCR ${fmt(r.beamFlexuralDcr, 3)})`, 3),
    typed("story_h", "Column story height H", "ft", r.storyHeightFt, `${r.column.id} (dc=${r.column.d}, tfc=${r.column.tf}, twc=${r.column.tw}, kdes=${r.column.kdes} in, Fy=${r.fyColumnKsi} ksi); ${configWords}`, 2),
    typed("pu_col", "Column axial compression Pr", "kip", r.puColumnKip, `Py = ${fmt(r.columnPyKip, 1)} kip, Pr/Pc = ${fmt(r.axialRatioPrOverPc, 3)} (${r.panelZoneInelastic ? "inelastic" : "elastic"} panel zone)`, 1),
    typed("gov_dcr_val", "Governing effective DCR", "1", Number.isFinite(r.governingDcr) ? roundTo(r.governingDcr, 3) : 999, `${r.governingLimitState} - OVERALL ${r.overallStatus}`, 3),
  ];

  const steps: CalcSheetSpec["steps"][number][] = [
    {
      key: "puf",
      label: "Beam flange force Puf = 12 * Mu1 / (db - tfb)",
      formula: "12 * {mu1} / {lever_arm}",
      unit: "kip",
    },
    {
      key: "vcol",
      label: r.beamSide === "two_sided" ? "Column shear Vc = (Mu1 + Mu2) / H" : "Column shear Vc = Mu1 / H",
      formula: r.beamSide === "two_sided" ? "({mu1} + {mu2}) / {story_h}" : "{mu1} / {story_h}",
      unit: "kip",
    },
    {
      key: "vpz",
      label: r.beamSide === "two_sided" ? "Panel-zone shear Vpz = 12*(Mu1+Mu2)/(db-tfb) - Vc" : "Panel-zone shear Vpz = Puf - Vc",
      formula: r.beamSide === "two_sided" ? "max(0, 12 * ({mu1} + {mu2}) / {lever_arm} - {vcol})" : "max(0, {puf} - {vcol})",
      unit: "kip",
    },
  ];

  const allChecks = [r.checks.j10_1, r.checks.j10_2, r.checks.j10_3, r.checks.j10_5, r.checks.j10_6];
  const checkRows = allChecks.map((ck) => [
    cleanText(ck.name),
    cleanText(`${ck.clause} (${ck.equation})`),
    ck.applicable ? fmt(ck.demandKip, 1) : "--",
    fmt(ck.effectivePhiRnKip, 1),
    ck.applicable ? fmt(ck.effectiveDcr, 3) : "--",
    ck.status,
  ]);

  const cp = r.continuityPlate;
  const dp = r.doublerPlate;
  const plateRows: string[][] = [
    [
      `Continuity plates (pair) ${fmt(cp.contactWidthIn, 3)} in contact per side`,
      cp.required ? "YES" : "NO",
      cp.required ? fmt(cp.minThicknessIn, 3) : "--",
      cp.providedThicknessIn !== null ? fmt(cp.providedThicknessIn, 3) : "none",
      cp.providedWidthToThickness !== null
        ? `${fmt(cp.providedWidthToThickness, 2)} <= ${fmt(cp.slendernessLimit, 2)}`
        : `limit ${fmt(cp.slendernessLimit, 2)}`,
      cp.status.replace(/_/g, " "),
    ],
    [
      "Web doubler plate",
      dp.required ? "YES" : "NO",
      dp.required ? fmt(dp.minThicknessIn, 3) : "--",
      dp.providedThicknessIn !== null ? fmt(dp.providedThicknessIn, 3) : "none",
      `f_ax = ${fmt(dp.axialFactor, 3)}, Cv1 = ${dp.providedThicknessIn ? fmt(dp.shearBucklingFactor, 3) : "--"}`,
      dp.status.replace(/_/g, " "),
    ],
  ];

  const titleSuffix = i.mark ? ` - ${i.mark}` : ` - ${r.beam.id} to ${r.column.id}`;
  return {
    template: STEEL_MOMENT_CONNECTION_SHEET_ID,
    title: cleanText(`Steel moment connection (AISC 360-22 J10)${titleSuffix}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: "AISC 360-22 J10.1 to J10.6", edition: "2022", note: "Flange local bending, web local yielding, web crippling, web compression buckling, and panel-zone shear (LRFD)" },
      { section: "AISC 360-22 J10.8 and Table B4.1a", edition: "2022", note: "Continuity plate width-to-thickness bs/ts <= 0.56*sqrt(E/Fyst), minimum thickness, and web doubler plate sizing" },
      { section: "AISC Manual Table 1-1", edition: "16th", note: cleanText(`Rolled W-shapes: ${r.beam.id} beam, ${r.column.id} column; lb = ${fmt(r.bearingLengthIn, 3)} in, hc = ${fmt(r.clearWebHeightHcIn, 2)} in`) },
      { section: "Sections", note: i.catalogue ? "Property-verified project W sections" : "Stock W dimensions. Verify before use." },
      { section: "Detailing", note: "J10.5 reinforcement must extend the full web depth. Verify shop clips, flange plates, welds and web connection." },
      { section: "Overall Status", note: cleanText(`${r.overallStatus} (governing: ${r.governingLimitState}, DCR = ${fmt(r.governingDcr, 3)}; beam flexure DCR = ${fmt(r.beamFlexuralDcr, 3)})`) },
      { section: "Scope", note: cleanText(STEEL_MOMENT_CONNECTION_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "AISC 360-22 J10 Limit State Checks (LRFD)",
        headers: ["Limit State", "Clause / Eq.", "Demand (kip)", "phi Rn (kip)", "DCR", "Status"],
        rows: checkRows,
      },
      {
        title: "Continuity and Web Doubler Plate Summary (J10.8)",
        headers: ["Plate", "Req.", "Min t (in)", "Prov. t (in)", "Slenderness / Axial", "Status"],
        rows: plateRows,
      },
    ],
    result: { key: "gov_dcr_val", label: cleanText(`Overall ${r.overallStatus} - Governing DCR`) },
  };
}

export const STEEL_MOMENT_CONNECTION_SHEET: CalcSheetTemplateRow = {
  id: STEEL_MOMENT_CONNECTION_SHEET_ID,
  label: "Steel moment connection (AISC 360-22 J10)",
  discipline: "structure",
  build: (_model, request) => steelMomentConnectionSheetSpec(request),
  additionalReads: () => () => false,
};
