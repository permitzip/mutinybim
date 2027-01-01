// SPDX-License-Identifier: Apache-2.0
import {
  CALC_OPTION_LENGTH,
  optionPieces,
  readOptionPieces,
  type CalcSheetBuildRequest,
  type CalcSheetInput,
  type CalcSheetSpec,
  type CalcSheetStep,
  type CalcSheetTemplateRow,
} from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  OMEGA_C,
  PHI_C,
  W_COLUMN_SCOPE_NOTE,
  W_COLUMN_SECOND_ORDER_NOTE,
  W_COLUMN_STRENGTH_CALC_ID,
  runWColumnStrength,
  wColumnStrengthInputSchema,
  type WColumnSectionInput,
  type WColumnStrengthInput,
} from "./w-column";

/**
 * `struct.w_column_strength` as a live calculation sheet block on a drawing
 * sheet. Shares the exact `wColumnStrengthInputSchema` and `runWColumnStrength`
 * solver with `CALC_POINT` so script checks and printed blocks never diverge.
 */

export const W_COLUMN_SHEET_ID = W_COLUMN_STRENGTH_CALC_ID;

export const W_COLUMN_SCALAR_KEYS = [
  "design_basis",
  "fy_ksi",
  "e_ksi",
  "g_ksi",
  "lx_ft",
  "ly_ft",
  "lz_ft",
  "kx",
  "ky",
  "kz",
  "lb_ft",
  "cb",
  "pr_kip",
  "mux_kip_ft",
  "muy_kip_ft",
] as const;

const KNOWN = new Set<string>([...W_COLUMN_SCALAR_KEYS, "section_json", "mark", "useBuiltinFallback"]);

const fmt = (v: number, places = 2) => roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
const text = (s: string) =>
  printableCalcText(s)
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "")
    .replace(/Ω/g, "Omega ")
    .replace(/π/g, "pi");

/** Build flat `CalcBlockSpec` options for `struct.w_column_strength`, chunking `section_json` if longer than `CALC_OPTION_LENGTH`. */
export function wColumnSheetOptions(input: Omit<WColumnStrengthInput, "catalogue" | "designation"> & { readonly section: WColumnSectionInput }): Record<string, string | number> {
  const out: Record<string, string | number> = {
    lx_ft: input.lx_ft,
    ly_ft: input.ly_ft,
    pr_kip: input.pr_kip,
    ...(input.design_basis !== undefined ? { design_basis: input.design_basis } : {}),
    ...(input.fy_ksi !== undefined ? { fy_ksi: input.fy_ksi } : {}),
    ...(input.e_ksi !== undefined ? { e_ksi: input.e_ksi } : {}),
    ...(input.g_ksi !== undefined ? { g_ksi: input.g_ksi } : {}),
    ...(input.lz_ft !== undefined ? { lz_ft: input.lz_ft } : {}),
    ...(input.kx !== undefined ? { kx: input.kx } : {}),
    ...(input.ky !== undefined ? { ky: input.ky } : {}),
    ...(input.kz !== undefined ? { kz: input.kz } : {}),
    ...(input.lb_ft !== undefined ? { lb_ft: input.lb_ft } : {}),
    ...(input.cb !== undefined ? { cb: input.cb } : {}),
    ...(input.mux_kip_ft !== undefined ? { mux_kip_ft: input.mux_kip_ft } : {}),
    ...(input.muy_kip_ft !== undefined ? { muy_kip_ft: input.muy_kip_ft } : {}),
    ...(input.mark !== undefined ? { mark: input.mark } : {}),
  };
  const encoded = JSON.stringify(input.section);
  if (encoded.length <= CALC_OPTION_LENGTH) out.section_json = encoded;
  else Object.assign(out, optionPieces("section_json_", encoded));
  return out;
}

/** Decode flat block options back into `wColumnStrengthInputSchema` inputs; refuse unknown options. */
export function wColumnInputsFromOptions(options: Readonly<Record<string, unknown>> | undefined): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k) && !/^section_json_\d+$/.test(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The steel column block doesn't take ${unknown.join(", ")}: give section_json (or section_json_0, ...), mark, and ${W_COLUMN_SCALAR_KEYS.join(", ")}`,
    };
  }
  const pieces = readOptionPieces(opts, "section_json_");
  if (pieces !== null && typeof pieces === "object" && "refused" in pieces) return pieces;
  if (pieces !== null && opts.section_json !== undefined) return { refused: "Provide either section_json or its numbered pieces, not both." };
  const rawSection = pieces ?? (typeof opts.section_json === "string" ? opts.section_json : null);
  if (rawSection === null) return { refused: "The steel column block requires section_json (or section_json_0, ...)." };
  let section: unknown;
  try {
    section = JSON.parse(rawSection);
  } catch {
    return { refused: "The steel column block's section_json is not valid JSON." };
  }
  const inputs: Record<string, unknown> = { section };
  for (const key of W_COLUMN_SCALAR_KEYS) if (opts[key] !== undefined) inputs[key] = opts[key];
  if (opts.mark !== undefined) inputs.mark = opts.mark;
  return { inputs };
}

export function wColumnSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = wColumnInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = wColumnStrengthInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The steel column block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runWColumnStrength>["detail"];
  try {
    r = runWColumnStrength(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    return { refused: error instanceof Error ? error.message : String(error) };
  }

  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 4): CalcSheetInput => ({
    key,
    label: text(label),
    unit,
    bind: { from: "typed", value },
    basis: text(basis),
    maximumFractionDigits,
  });

  const ls = r.localStability;
  const inputs: CalcSheetInput[] = [
    typed("fy", "Steel yield stress Fy", "ksi", r.fyKsi, "Specified minimum yield stress"),
    typed("e", "Modulus of elasticity E", "ksi", r.eKsi, "Steel elastic modulus"),
    typed("ag", "Gross area Ag", "in2", ls.agIn2, `${r.designation} (${r.sectionSource})`, 3),
    typed("ae", "Effective area Ae", "in2", ls.aeIn2, ls.slenderApplied ? "Reduced per AISC 360-22 Section E7" : "Nonslender / unreduced (Ae = Ag)", 3),
    typed("fcr", "Critical buckling stress Fcr", "ksi", r.fcrKsi, `${r.bucklingRegime === "inelastic" ? "Eq. E3-2 inelastic" : "Eq. E3-3 elastic"}; ${r.governingBucklingMode.replace(/_/g, " ")} (Fe = ${fmt(r.feKsi, 2)} ksi)`, 4),
    typed("pr", r.designBasis === "LRFD" ? "Required axial compression Pu" : "Required axial compression Pa", "kip", r.prKip, "Caller-supplied second-order demand", 2),
  ];

  if (r.flexureX) {
    inputs.push(
      typed("mrx", r.designBasis === "LRFD" ? "Required major-axis moment Mux" : "Required major-axis moment Max", "kip.ft", r.flexureX.demandKipFt, "Caller-supplied second-order demand", 2),
      typed("mcx", r.designBasis === "LRFD" ? "Available major-axis flexure phi_b Mnx" : "Available major-axis flexure Mnx/Omega_b", "kip.ft", r.flexureX.availableKipFt, `AISC ${r.flexureX.clause} (${r.flexureX.governingLimitState})`, 2),
    );
  }
  if (r.flexureY) {
    inputs.push(
      typed("mry", r.designBasis === "LRFD" ? "Required minor-axis moment Muy" : "Required minor-axis moment May", "kip.ft", r.flexureY.demandKipFt, "Caller-supplied second-order demand", 2),
      typed("mcy", r.designBasis === "LRFD" ? "Available minor-axis flexure phi_b Mny" : "Available minor-axis flexure Mny/Omega_b", "kip.ft", r.flexureY.availableKipFt, `AISC ${r.flexureY.clause} (${r.flexureY.governingLimitState})`, 2),
    );
  }

  const steps: CalcSheetStep[] = [
    { key: "pn", label: ls.slenderApplied ? "Nominal compressive strength Pn = Fcr x Ae (Eq. E7-1)" : "Nominal compressive strength Pn = Fcr x Ag (Eq. E3-1)", formula: "{fcr} * {ae}", unit: "kip" },
    {
      key: "pc",
      label: r.designBasis === "LRFD" ? `Available compressive strength Pc = ${PHI_C} x Pn` : `Available compressive strength Pc = Pn / ${OMEGA_C}`,
      formula: r.designBasis === "LRFD" ? `{pn} * ${PHI_C}` : `{pn} / ${OMEGA_C}`,
      unit: "kip",
    },
    { key: "axial_ratio", label: "Axial compression ratio Pr / Pc", formula: "{pr} / {pc}", unit: "1" },
  ];

  let resultKey = "axial_ratio";
  let resultLabel = `Axial compression DCR (${r.passes ? "PASS" : "FAIL"})`;
  if (r.flexureX || r.flexureY) {
    const momentTerms = [
      ...(r.flexureX ? ["{mrx} / {mcx}"] : []),
      ...(r.flexureY ? ["{mry} / {mcy}"] : []),
    ].join(" + ");
    if (r.interactionEquation === "H1-1a") {
      steps.push({
        key: "interaction_dcr",
        label: "Combined interaction DCR (Eq. H1-1a, Pr/Pc >= 0.2)",
        formula: `{pr} / {pc} + (8 / 9) * (${momentTerms})`,
        unit: "1",
      });
    } else {
      steps.push({
        key: "interaction_dcr",
        label: "Combined interaction DCR (Eq. H1-1b, Pr/Pc < 0.2)",
        formula: `{pr} / (2 * {pc}) + (${momentTerms})`,
        unit: "1",
      });
    }
    resultKey = "interaction_dcr";
    resultLabel = `${r.interactionEquation} interaction DCR (${r.passes ? "PASS" : "FAIL"})`;
  }

  const bucklingRows: string[][] = [
    ["Strong axis (x)", fmt(r.lcRx, 2), `${fmt(r.feXKsi, 2)} ksi`, r.governingBucklingMode === "strong_axis_x" ? "GOVERNS" : ""],
    ["Weak axis (y)", fmt(r.lcRy, 2), `${fmt(r.feYKsi, 2)} ksi`, r.governingBucklingMode === "weak_axis_y" ? "GOVERNS" : ""],
    ["Torsional (z, Eq. E4-2)", "--", `${fmt(r.feZKsi, 2)} ksi`, r.governingBucklingMode === "torsional_z" ? "GOVERNS" : ""],
  ];

  const stabilityRows: string[][] = [
    ["Flange bf/(2tf)", fmt(ls.lambdaF, 2), fmt(ls.lambdaRf, 2), ls.flangeClass, ls.felFlangeKsi !== null ? `bef = ${fmt(ls.befIn, 3)} in` : "Unreduced"],
    ["Web h/tw", fmt(ls.lambdaW, 2), fmt(ls.lambdaRw, 2), ls.webClass, ls.felWebKsi !== null ? `he = ${fmt(ls.heIn, 3)} in` : "Unreduced"],
  ];

  const titleMark = i.mark ? ` - ${i.mark}` : "";
  return {
    template: W_COLUMN_SHEET_ID,
    title: text(`Steel W-column ${r.designation} (${r.designBasis})${titleMark}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: "AISC 360-22 Table B4.1a, E3, E4, E7", edition: "2022", note: "Compression local stability, flexural/torsional buckling and slender-element reduction" },
      ...(r.flexureX || r.flexureY
        ? [{ section: `AISC 360-22 Ch. F & ${r.interactionEquation}`, edition: "2022", note: `Combined axial + flexure (${r.passes ? "PASS" : "FAIL"}, DCR = ${fmt(r.interactionDcr, 4)})` }]
        : [{ section: "AISC 360-22 Section E1", edition: "2022", note: `Pure axial compression (${r.passes ? "PASS" : "FAIL"}, Pr/Pc = ${fmt(r.axialRatio, 4)})` }]),
      ...(r.slendernessOver200 ? [{ section: "AISC 360-22 Section E2 User Note", edition: "2022", note: `Warning: max Lc/r = ${fmt(r.maxSlenderness, 1)} exceeds 200` }] : []),
      { section: "Second-order basis", note: text(W_COLUMN_SECOND_ORDER_NOTE) },
      { section: "Scope", note: text(W_COLUMN_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "Buckling modes (AISC 360-22 Sections E3 & E4)",
        headers: ["Mode", "Lc/r", "Fe", "Status"],
        rows: bucklingRows,
      },
      {
        title: "Compression local stability (Table B4.1a & Section E7)",
        headers: ["Element", "lambda", "lambda_r", "Class", "E7 effective width"],
        rows: stabilityRows,
      },
    ],
    result: { key: resultKey, label: text(resultLabel) },
  };
}

export const W_COLUMN_SHEET: CalcSheetTemplateRow = {
  id: W_COLUMN_SHEET_ID,
  label: "Wide-flange steel column strength (AISC 360-22 Ch. E & H1-1)",
  discipline: "structure",
  build: (_model, request) => wColumnSheetSpec(request),
  additionalReads: () => () => false,
};
