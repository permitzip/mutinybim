// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetStep, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  COMPOSITE_STEEL_BEAM_CALC_ID,
  COMPOSITE_STEEL_BEAM_SCOPE_NOTE,
  compositeSteelBeamInputSchema,
  runCompositeSteelBeam,
} from "./composite-steel-beam";

/**
 * `struct.composite_steel_beam` as a live calculation block on a sheet
 * (`CALC_SHEET_POINT`). Flat block options map directly to the calc's Zod
 * schema and pure solver so script and sheet outputs cannot diverge.
 */

export const COMPOSITE_STEEL_BEAM_SHEET_ID = COMPOSITE_STEEL_BEAM_CALC_ID;

export const COMPOSITE_STEEL_BEAM_PLAIN_KEYS = [
  "section",
  "span_ft",
  "beam_spacing_ft",
  "beam_spacing_left_ft",
  "beam_spacing_right_ft",
  "edge_distance_left_ft",
  "edge_distance_right_ft",
  "fy_ksi",
  "es_ksi",
  "fc_ksi",
  "wc_pcf",
  "slab_depth_in",
  "deck_orientation",
  "deck_depth_in",
  "deck_rib_width_in",
  "stud_diameter_in",
  "stud_fu_ksi",
  "studs_per_half_span",
  "stud_spacing_in",
  "studs_over_web",
  "construction_bracing_confirmed",
  "ribs_per_half_span",
  "construction_deflection_limit",
  "camber_in",
  "studs_per_rib",
  "e_mid_ht_in",
  "dead_construction_plf",
  "construction_live_plf",
  "superimposed_dead_plf",
  "live_plf",
  "mu_kip_ft",
  "vu_kip",
  "mu_const_kip_ft",
  "live_deflection_limit",
  "total_deflection_limit",
  "deflection_inertia_basis",
] as const;

export const COMPOSITE_STEEL_BEAM_CUSTOM_SECTION_KEYS = [
  "section_name",
  "d_in",
  "bf_in",
  "tf_in",
  "tw_in",
  "area_in2",
  "ix_in4",
  "zx_in3",
  "h_tw",
  "weight_plf",
  "section_source",
] as const;

export const COMPOSITE_STEEL_BEAM_SOURCED_KEYS = ["rg_override", "rp_override"] as const;

const KNOWN = new Set<string>([
  ...COMPOSITE_STEEL_BEAM_PLAIN_KEYS,
  ...COMPOSITE_STEEL_BEAM_CUSTOM_SECTION_KEYS,
  ...COMPOSITE_STEEL_BEAM_SOURCED_KEYS,
  ...COMPOSITE_STEEL_BEAM_SOURCED_KEYS.map((k) => `${k}_source`),
  "mark",
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) => roundTo(v, places).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
// Strip "|" so no cell text can ever split table columns on BLOCK_TABLE_SEPARATOR.
const text = (s: string) => printableCalcText(s).replace(/\|/g, "/").replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "");

export function compositeSteelBeamInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts).filter((k) => !KNOWN.has(k)).sort();
  if (unknown.length > 0) {
    return {
      refused: `The composite steel beam block doesn't take ${unknown.join(", ")}. Give section (or custom section_name/d_in/bf_in/tf_in/tw_in/area_in2/ix_in4/section_source), span_ft, spacing, fc_ksi, slab_depth_in, stud inputs, and loads.`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const key of COMPOSITE_STEEL_BEAM_PLAIN_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  if (typeof opts.mark === "string" && opts.mark.trim()) inputs.mark = opts.mark.trim();

  for (const key of COMPOSITE_STEEL_BEAM_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }

  const hasCustom = COMPOSITE_STEEL_BEAM_CUSTOM_SECTION_KEYS.some((k) => opts[k] !== undefined);
  if (hasCustom) {
    const sp: Record<string, unknown> = {};
    if (opts.section_name !== undefined) sp.name = opts.section_name;
    if (opts.d_in !== undefined) sp.d_in = opts.d_in;
    if (opts.bf_in !== undefined) sp.bf_in = opts.bf_in;
    if (opts.tf_in !== undefined) sp.tf_in = opts.tf_in;
    if (opts.tw_in !== undefined) sp.tw_in = opts.tw_in;
    if (opts.area_in2 !== undefined) sp.area_in2 = opts.area_in2;
    if (opts.ix_in4 !== undefined) sp.ix_in4 = opts.ix_in4;
    if (opts.zx_in3 !== undefined) sp.zx_in3 = opts.zx_in3;
    if (opts.h_tw !== undefined) sp.h_tw = opts.h_tw;
    if (opts.weight_plf !== undefined) sp.weight_plf = opts.weight_plf;
    if (opts.section_source !== undefined) sp.source = opts.section_source;
    inputs.section_props = sp;
  }
  return { inputs };
}

function statusWord(util: number | null): string {
  if (util === null) return "NOT CHECKED";
  return util <= 1.0 + 1e-9 ? "PASS" : "FAIL";
}

export function compositeSteelBeamSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = compositeSteelBeamInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = compositeSteelBeamInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The composite steel beam block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runCompositeSteelBeam>["detail"];
  try {
    r = runCompositeSteelBeam(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = request.options?.mark;
  const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 3): CalcSheetInput => ({
    key,
    label: text(label),
    unit,
    bind: { from: "typed", value },
    basis: text(basis),
    maximumFractionDigits,
  });

  const deckLabel =
    i.deck_orientation === "solid_slab"
      ? `Solid slab, t_c = ${fmt(r.tcIn, 2)} in`
      : `${i.deck_orientation} deck h_r = ${fmt(r.hrIn, 2)} in, w_r = ${fmt(i.deck_rib_width_in ?? 0, 2)} in, t_c = ${fmt(r.tcIn, 2)} in`;

  const inputs: CalcSheetInput[] = [
    typed("span", "Span L", "ft", r.spanFt, `${r.section.name} (d=${fmt(r.section.dIn, 2)} in, A=${fmt(r.section.areaIn2, 2)} in2, Ix=${fmt(r.section.ixIn4, 0)} in4)`),
    typed("b_eff", "Effective slab width b_eff", "in", r.bEffIn, `I3.1a: ${fmt(r.bEffLeftIn, 1)} in left + ${fmt(r.bEffRightIn, 1)} in right`, 2),
    typed("t_slab", "Total slab depth t_slab", "in", i.slab_depth_in, deckLabel, 2),
    typed("fc", "Concrete f'c", "ksi", i.fc_ksi, `w_c = ${i.wc_pcf} pcf, E_c = ${fmt(r.ecKsi, 1)} ksi, n = ${fmt(r.modularRatio, 2)}`, 2),
    typed("fy", "Steel yield F_y", "ksi", i.fy_ksi, `E_s = ${i.es_ksi} ksi`, 1),
    typed("studs", "Studs per half-span", "1", r.studsPerHalfSpan, `d_sa = ${i.stud_diameter_in} in, F_u = ${i.stud_fu_ksi} ksi, R_g = ${r.rg}, R_p = ${r.rp}`, 0),
    typed("qn", "Single stud strength Q_n", "kip", r.qnKip, `Eq. I8-1: min(${fmt(r.qnConcreteKip, 2)}, ${fmt(r.qnSteelKip, 2)}) kip`, 2),
    typed("mn", "Nominal composite M_n", "kip.ft", r.mnKipFt, `PNA in ${r.pnaLocation.replace(/_/g, " ")}, ${fmt(r.compositeActionPct, 1)}% composite`, 2),
    typed("phi_b", "Flexure factor phi_b", "1", r.phiB, "AISC 360-22 I3.2a (LRFD)", 2),
    typed("vn", "Nominal web shear V_n", "kip", r.vnKip, `AISC 360-22 ${r.shearClause}, h/t_w = ${fmt(r.section.hTw, 1)}, C_v1 = ${fmt(r.cv1, 2)}`, 2),
    typed("phi_v", "Shear factor phi_v", "1", r.phiV, `AISC 360-22 ${r.shearClause}`, 2),
  ];

  const steps: CalcSheetStep[] = [
    { key: "sum_qn", label: "Total stud shear transfer Sum Q_n", formula: "{studs} * {qn}", unit: "kip" },
    { key: "phi_mn", label: "Design flexural strength phi_b M_n", formula: "{phi_b} * {mn}", unit: "kip.ft" },
    { key: "phi_vn", label: "Design shear strength phi_v V_n", formula: "{phi_v} * {vn}", unit: "kip" },
  ];

  const studSectionRows: string[][] = [
    ["Concrete capacity V'c", `${fmt(r.vcPrimeKip, 1)} kip`, `0.85 x ${i.fc_ksi} x ${fmt(r.bEffIn, 1)} x ${fmt(r.tcIn, 2)}`],
    ["Steel yield capacity V's", `${fmt(r.vsPrimeKip, 1)} kip`, `${fmt(r.section.areaIn2, 2)} in2 x ${i.fy_ksi} ksi`],
    ["Stud capacity Sum Q_n", `${fmt(r.sumQnKip, 1)} kip`, `${r.studsPerHalfSpan} studs x ${fmt(r.qnKip, 2)} kip`],
    ["Governing C / Composite %", `${fmt(r.governingCKip, 1)} kip (${fmt(r.compositeActionPct, 1)}%)`, r.isFullComposite ? "Full composite" : "Partial composite"],
    ["Plastic neutral axis (PNA)", `${fmt(r.yPnaFromTopSlabIn, 2)} in from top`, `${r.pnaLocation.replace(/_/g, " ")}, a = ${fmt(r.aIn, 2)} in`],
  ];

  const strengthRows: string[][] = [
    [
      "Composite flexure",
      `${fmt(r.muKipFt, 1)} kip.ft`,
      `${fmt(r.phiMnKipFt, 1)} kip.ft`,
      fmt(r.flexureUtil, 3),
      r.webCompactForPlastic ? statusWord(r.flexureUtil) : "FAIL (slender web)",
    ],
    [
      "Construction flexure",
      r.muConstKipFt !== null ? `${fmt(r.muConstKipFt, 1)} kip.ft` : "not given",
      `${fmt(r.phiMpBareKipFt, 1)} kip.ft`,
      r.constructionFlexureUtil !== null ? fmt(r.constructionFlexureUtil, 3) : "—",
      statusWord(r.constructionFlexureUtil),
    ],
    [
      "Web shear (steel)",
      r.vuKip !== null ? `${fmt(r.vuKip, 1)} kip` : "not given",
      `${fmt(r.phiVnKip, 1)} kip`,
      r.shearUtil !== null ? fmt(r.shearUtil, 3) : "—",
      statusWord(r.shearUtil),
    ],
  ];

  const deflectionRows: string[][] = [
    [
      `Wet (camber ${i.camber_in} in)`,
      `${fmt(r.section.ixIn4, 0)} (Ix)`,
      r.deltaConstIn !== null ? `${fmt(r.deltaConstIn, 3)} in` : "not given",
      r.deltaConstLimitIn !== null ? `net ≤ ${fmt(r.deltaConstLimitIn, 3)} in` : "not given",
      statusWord(r.constructionDeflectionUtil),
    ],
    [
      `Live load (L/${i.live_deflection_limit})`,
      `${fmt(r.iDeflectionIn4, 0)} (${r.deflectionInertiaBasis === "lower_bound" ? "I_LB" : r.deflectionInertiaBasis === "reduced_effective" ? "0.75 I_eff" : "I_eff"})`,
      r.deltaLiveIn !== null ? `${fmt(r.deltaLiveIn, 3)} in` : "not given",
      `${fmt(r.deltaLiveLimitIn, 3)} in`,
      statusWord(r.liveDeflectionUtil),
    ],
    [
      `Post-composite (L/${i.total_deflection_limit})`,
      `${fmt(r.iDeflectionIn4, 0)} (I_tr=${fmt(r.iTrIn4, 0)})`,
      r.deltaPostTotalIn !== null ? `${fmt(r.deltaPostTotalIn, 3)} in` : "not given",
      `${fmt(r.deltaPostTotalLimitIn, 3)} in`,
      statusWord(r.totalDeflectionUtil),
    ],
  ];

  const titleSuffix = typeof mark === "string" && mark.trim() ? ` — ${mark.trim()} (${r.section.name})` : ` — ${r.section.name}`;

  return {
    template: COMPOSITE_STEEL_BEAM_SHEET_ID,
    title: text(`Composite steel beam (AISC 360-22 Ch. I)${titleSuffix}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      { section: "AISC 360-22 I3.1a & I3.2a", edition: "2022", note: "Effective slab width and plastic stress distribution (phi_b = 0.90)" },
      { section: "AISC 360-22 I8.2a Eq. I8-1", edition: "2022", note: text(`Headed stud strength Q_n; R_g (${r.rgBasis}); R_p (${r.rpBasis})`) },
      { section: `AISC 360-22 I4 & ${r.shearClause}`, edition: "2022", note: `Steel web shear strength (phi_v = ${r.phiV.toFixed(2)})` },
      { section: "AISC 360-22 Commentary I3.2", edition: "2022", note: `Serviceability inertia: I_tr = ${fmt(r.iTrIn4, 0)}, I_eff = ${fmt(r.iEffIn4, 0)}, I_LB = ${fmt(r.iLbIn4, 0)} in4` },
      { section: "Overall status", note: `${r.status} (governing: ${r.governingCheck.replace(/_/g, " ")}, D/C = ${fmt(r.maxUtil, 3)})` },
      ...(r.violations.length ? [{ section: "Failed limits", note: text(r.violations.join(" ")) }] : []),
      ...(r.warnings.length > 0 ? [{ section: "Warnings", note: text(r.warnings.join("; ")) }] : []),
      { section: "Scope", note: text(COMPOSITE_STEEL_BEAM_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "Composite action & PNA",
        headers: ["Quantity", "Value", "Basis"],
        rows: studSectionRows.map((row) => row.map(text)),
      },
      {
        title: "Strength checks (LRFD)",
        headers: ["Limit state", "Demand", "Capacity", "D/C", "Status"],
        rows: strengthRows.map((row) => row.map(text)),
      },
      {
        title: "Serviceability & deflection",
        headers: ["Load case", "Inertia (in4)", "Defl.", "Limit", "Status"],
        rows: deflectionRows.map((row) => row.map(text)),
      },
    ],
    result: { key: "phi_mn", label: `Design flexural strength phi_b M_n (${r.status})` },
  };
}

export const COMPOSITE_STEEL_BEAM_SHEET: CalcSheetTemplateRow = {
  id: COMPOSITE_STEEL_BEAM_SHEET_ID,
  label: "Composite steel beam (AISC 360-22 Ch. I)",
  discipline: "structure",
  build: (_model, request) => compositeSteelBeamSheetSpec(request),
  additionalReads: () => () => false,
};
