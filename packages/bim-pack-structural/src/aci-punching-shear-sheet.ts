import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  ACI_PUNCHING_SHEAR_CALC_ID,
  ACI_PUNCHING_SHEAR_INPUTS_NOTE,
  ACI_PUNCHING_SHEAR_SCOPE_NOTE,
  aciPunchingShearInputSchema,
  runAciPunchingShear,
  type AciPunchingShearInput,
} from "./aci-punching-shear";

/**
 * `struct.aci_punching_shear` as a live calculation block on a sheet.
 * Options are flat scalars so sheet blocks serialize cleanly:
 * `column_location`, `c1_in`, `c2_in`, `d_in`, optional `edge_offset_in`,
 * `fc_psi` + `fc_psi_source`, optional `lambda`, `vu_kip`, optional `mu_kip_ft`,
 * optional `is_isolated_footing`, optional `mark`.
 * Unknown options or missing `fc_psi_source` are refused.
 */

export const ACI_PUNCHING_SHEAR_SHEET_ID = ACI_PUNCHING_SHEAR_CALC_ID;

export const ACI_PUNCHING_SHEAR_SOURCED_KEYS = ["fc_psi"] as const;
export const ACI_PUNCHING_SHEAR_NUMBER_KEYS = ["c1_in", "c2_in", "d_in", "edge_offset_in", "lambda", "vu_kip", "mu_kip_ft"] as const;
const KNOWN = new Set<string>([
  "column_location",
  ...ACI_PUNCHING_SHEAR_SOURCED_KEYS,
  ...ACI_PUNCHING_SHEAR_SOURCED_KEYS.map((k) => `${k}_source`),
  ...ACI_PUNCHING_SHEAR_NUMBER_KEYS,
  "is_isolated_footing",
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) => roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
/** Standard-font safe text with no pipe separators inside sheet cells. */
const text = (s: string) => printableCalcText(s).replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "").replace(/\|/g, "/");

/** Convert flat sheet block options into `struct.aci_punching_shear` inputs, refusing unknown keys. */
export function aciPunchingShearInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The ACI punching shear block doesn't take ${unknown.join(", ")}: give column_location, c1_in, c2_in, d_in, fc_psi with fc_psi_source, vu_kip, and optional edge_offset_in, lambda, mu_kip_ft, is_isolated_footing, mark`,
    };
  }
  const inputs: Record<string, unknown> = {};
  if (opts.mark !== undefined) inputs.mark = opts.mark;
  if (opts.column_location !== undefined) inputs.column_location = opts.column_location;
  for (const key of ACI_PUNCHING_SHEAR_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  for (const key of ACI_PUNCHING_SHEAR_NUMBER_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  if (opts.is_isolated_footing !== undefined) inputs.is_isolated_footing = opts.is_isolated_footing;
  return { inputs };
}

/** Serialize validated `AciPunchingShearInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function aciPunchingShearSheetOptions(input: AciPunchingShearInput): Readonly<Record<string, string | number | boolean>> {
  const parsed = aciPunchingShearInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(`Invalid ACI punching shear block options: ${first ? `${first.path.join(".") || "input"}: ${first.message}` : "check inputs"}`);
  }
  const v = parsed.data;
  const out: Record<string, string | number | boolean> = {
    column_location: v.column_location,
    c1_in: v.c1_in,
    c2_in: v.c2_in,
    d_in: v.d_in,
    fc_psi: v.fc_psi.value,
    fc_psi_source: v.fc_psi.source,
    lambda: v.lambda,
    vu_kip: v.vu_kip,
  };
  if (v.mark !== undefined) out.mark = v.mark;
  if (v.edge_offset_in !== undefined) out.edge_offset_in = v.edge_offset_in;
  if (v.mu_kip_ft !== undefined) out.mu_kip_ft = v.mu_kip_ft;
  if (v.is_isolated_footing) out.is_isolated_footing = true;
  return out;
}

export function aciPunchingShearSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = aciPunchingShearInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = aciPunchingShearInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The ACI punching shear block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runAciPunchingShear>["detail"];
  try {
    r = runAciPunchingShear(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = typeof request.options?.mark === "string" && request.options.mark.trim() ? request.options.mark.trim() : null;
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

  const b0Formula = r.columnLocation === "interior" ? "2 * ({b1} + {b2})" : r.columnLocation === "edge" ? "2 * {b1} + {b2}" : "{b1} + {b2}";
  const b0Label = r.columnLocation === "interior" ? "Critical perimeter b0 = 2(b1 + b2)" : r.columnLocation === "edge" ? "Critical perimeter b0 = 2 b1 + b2" : "Critical perimeter b0 = b1 + b2";

  const inputs: CalcSheetInput[] = [
    typed("c1", "Column dimension c1 (parallel to Mu)", "in", r.c1In, `Typed on the block (${r.columnLocation}, alpha_s = ${r.alphaS})`),
    typed("c2", "Column dimension c2 (perp to Mu)", "in", r.c2In, "Typed on the block"),
    typed("d", "Average effective depth d", "in", r.dIn, "Typed on the block"),
    ...(r.columnLocation === "edge" && r.edgeOffsetIn > 0 ? [typed("edge_offset", "Free-edge overhang e", "in", r.edgeOffsetIn, "Typed on the block (<= d/2)")] : []),
    given("fc", "Concrete strength f'c", "psi", i.fc_psi),
    typed("lambda", "Lightweight factor lambda", "1", r.lambda, r.lambda === 1 ? "Normalweight concrete (Table 19.2.4.2)" : "Lightweight concrete (Table 19.2.4.2)", 3),
    typed("vu", "Factored direct shear Vu", "kip", r.vuKip, "Typed on the block"),
    typed("mu", "Factored unbalanced moment Mu", "kip.ft", r.muKipFt, r.missingMoment ? "Missing Mu about critical section centroid" : r.momentApplied ? "About critical section centroid, perp to c1" : "Concentric shear (Mu = 0)"),
    typed("b1", "Critical section side b1", "in", r.b1In, r.columnLocation === "interior" ? "c1 + d (22.6.4.1)" : r.columnLocation === "edge" ? "c1 + d/2 + e (22.6.4.1)" : "c1 + d/2 (22.6.4.1)", 3),
    typed("b2", "Critical section side b2", "in", r.b2In, r.columnLocation === "corner" ? "c2 + d/2 (22.6.4.1)" : "c2 + d (22.6.4.1)", 3),
    typed("vc", "Governing nominal shear stress vc", "psi", r.vcPsi, `Table 22.6.5.2 Eq. (${r.governingVcEquation}) governs; lambda_s = ${fmt(r.lambdaS, 4)}`, 4),
    ...(r.momentApplied
      ? [
          typed("gamma_v", "Eccentric shear fraction gamma_v", "1", r.gammaV, "1 - 1 / (1 + (2/3) sqrt(b1/b2)) (8.4.4.2.2)", 4),
          typed("c_ab", "Centroid distance c_AB", "in", r.cAbIn, "Centroid to interior face AB", 3),
          typed("jc", "Polar moment property Jc", "in4", r.jcIn4, `R8.4.4.2.3 (${r.columnLocation} critical section)`, 2),
        ]
      : []),
  ];

  const steps: CalcSheetSpec["steps"] = [
    { key: "b0", label: b0Label, formula: b0Formula, unit: "in" },
    { key: "ac", label: "Critical section area Ac = b0 x d", formula: "{b0} * {d}", unit: "in2" },
    { key: "phi_vc", label: "Design shear stress capacity phi vc = 0.75 vc", formula: "0.75 * {vc}", unit: "psi" },
    { key: "phi_Vc_kip", label: "Concentric shear capacity phi Vc = phi vc x Ac / 1000", formula: "{phi_vc} * {ac} / 1000", unit: "kip" },
    { key: "vu_direct", label: "Direct shear stress vu_direct = Vu x 1000 / Ac", formula: "{vu} * 1000 / {ac}", unit: "psi" },
    ...(r.momentApplied
      ? [
          { key: "vu_moment", label: "Moment shear stress vu_moment = gamma_v Mu c_AB / Jc", formula: "{gamma_v} * {mu} * 12000 * {c_ab} / {jc}", unit: "psi" },
          { key: "vu_max", label: "Maximum interior-face stress vu_max", formula: "{vu_direct} + {vu_moment}", unit: "psi" },
        ]
      : [{ key: "vu_max", label: "Maximum factored shear stress vu_max (concentric)", formula: "{vu_direct}", unit: "psi" }]),
    {
      key: "utilization",
      label: r.freeEdgeReversalGoverns ? "Utilization (free-edge reversal governs)" : "Punching shear utilization vu_max / phi vc",
      formula: r.freeEdgeReversalGoverns ? `${roundTo(r.vuGoverningPsi, 6)} / {phi_vc}` : "{vu_max} / {phi_vc}",
      unit: "1",
    },
  ];

  const eqRow = (eq: "a" | "b" | "c", expr: string, val: number) => [
    `Eq. (${eq})`,
    text(expr),
    `${fmt(val, 2)} psi`,
    r.governingVcEquation === eq ? "GOVERNS" : "",
  ];

  const stressRows: string[][] = [
    ["Direct shear stress vu_direct", `${fmt(r.vuDirectPsi, 2)} psi`, "Vu / (b0 x d)"],
    ["Moment shear stress vu_moment", `${fmt(r.vuMomentAbPsi, 2)} psi`, r.momentApplied ? `gamma_v = ${fmt(r.gammaV, 4)}, Mu = ${fmt(r.muKipFt, 2)} kip-ft` : r.missingMoment ? "Mu NOT CHECKED" : "Mu = 0 (concentric)"],
    ["Interior face stress vu_max", `${fmt(r.vuMaxPsi, 2)} psi`, `c_AB = ${fmt(r.cAbIn, 3)} in, Jc = ${fmt(r.jcIn4, 1)} in4`],
    ["Opposite / free-edge stress vu_min", `${fmt(r.vuMinPsi, 2)} psi`, `c_CD = ${fmt(r.cCdIn, 3)} in`],
    ["Design capacity phi vc (phi = 0.75)", `${fmt(r.phiVcPsi, 2)} psi`, `phi Vc = ${fmt(r.phiVcKip, 2)} kip`],
    ["Utilization and status", `${fmt(r.utilization, 3)} (${r.status})`, r.status === "NOT CHECKED" ? "Enter Mu at critical section centroid" : r.status === "PASS" ? "Within unreinforced concrete limit" : "Exceeds phi vc; revise depth or add shear reinf"],
  ];

  const citations: CalcSheetSpec["citations"] = [
    { section: "ACI 318-19 22.6.4, Table 22.6.5.2, 22.5.5.1.3", edition: "2019", note: "Critical section at d/2, three-equation vc, and size-effect factor lambda_s" },
    { section: "ACI 318-19 8.4.4.2, R8.4.4.2.3, Table 21.2.1", edition: "2019", note: "Eccentric moment transfer gamma_v, Jc, and strength reduction phi = 0.75" },
    ...(r.minimumSlabSteelTriggered ? [{ section: "ACI 318-19 8.6.1.2", note: "Direct shear triggers a separate minimum slab flexural steel check." }] : []),
    ...(r.sqrtFcCapped ? [{ section: "ACI 318-19 22.6.3.1", edition: "2019", note: `sqrt(f'c) capped at 100 psi for f'c = ${r.fcPsi} psi` }] : []),
    ...(r.status === "FAIL"
      ? [{ section: "Remediation (FAIL)", note: "Increase slab thickness h, add drop panel or column capital, or design shear studs/stirrups per ACI 318-19 22.6.6-22.6.8 (outside this unreinforced-concrete check's scope)." }]
      : []),
    { section: "Basis", note: text(ACI_PUNCHING_SHEAR_INPUTS_NOTE) },
    { section: "Not checked here", note: text(ACI_PUNCHING_SHEAR_SCOPE_NOTE) },
  ];

  return {
    template: ACI_PUNCHING_SHEAR_SHEET_ID,
    title: text(`ACI 318-19 two-way punching shear${mark ? ` — ${mark}` : ` — ${r.mark}`}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations,
    sections: [
      {
        title: "Critical section and material parameters",
        headers: ["Parameter", "Value", "Basis"],
        rows: [
          ["Location and alpha_s", `${r.columnLocation} (alpha_s = ${r.alphaS})`, "ACI 318-19 22.6.5.3"],
          ["Critical sides b1, b2, b0", `${fmt(r.b1In, 2)}, ${fmt(r.b2In, 2)}, ${fmt(r.b0In, 2)} in`, `Ac = ${fmt(r.criticalAreaIn2, 2)} in2 at d = ${fmt(r.dIn, 2)} in`],
          ["Aspect ratio beta", fmt(r.beta, 3), `max(${fmt(r.c1In, 2)}, ${fmt(r.c2In, 2)}) / min`],
          ["Concrete sqrt(f'c), lambda, lambda_s", `${fmt(r.sqrtFcEffectivePsi, 2)} psi, ${fmt(r.lambda, 2)}, ${fmt(r.lambdaS, 4)}`, r.sqrtFcCapped ? "sqrt(f'c) capped at 100 psi (22.6.3.1)" : r.sizeEffectApplied ? "Table 22.6.5.2 with 22.5.5.1.3 lambda_s" : "Isolated footing 13.2.6.2 (lambda_s = 1.0)"],
          ["Moment transfer gamma_v, Jc", `${fmt(r.gammaV, 4)}, ${fmt(r.jcIn4, 1)} in4`, `c_AB = ${fmt(r.cAbIn, 3)} in, c_CD = ${fmt(r.cCdIn, 3)} in`],
        ],
      },
      {
        title: "Concrete shear strength (ACI 318-19 Table 22.6.5.2)",
        headers: ["Equation", "Expression", "vc", "Status"],
        rows: [
          eqRow("a", "4 lambda_s lambda sqrt(f'c)", r.vcEqAPsi),
          eqRow("b", "(2 + 4 / beta) lambda_s lambda sqrt(f'c)", r.vcEqBPsi),
          eqRow("c", "(2 + alpha_s d / b0) lambda_s lambda sqrt(f'c)", r.vcEqCPsi),
        ],
      },
      {
        title: "Factored shear stress and utilization",
        headers: ["Item", "Value", "Notes"],
        rows: stressRows,
      },
    ],
    result: { key: "utilization", label: `Punching shear D/C (${r.status})` },
  };
}

export const ACI_PUNCHING_SHEAR_SHEET: CalcSheetTemplateRow = {
  id: ACI_PUNCHING_SHEAR_SHEET_ID,
  label: "ACI 318-19 two-way punching shear",
  discipline: "structure",
  build: (_model, request) => aciPunchingShearSheetSpec(request),
  additionalReads: () => () => false,
};
