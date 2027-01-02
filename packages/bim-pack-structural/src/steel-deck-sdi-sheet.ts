// SPDX-License-Identifier: Apache-2.0
import type {
  CalcSheetBuildRequest,
  CalcSheetInput,
  CalcSheetSpec,
  CalcSheetTemplateRow,
} from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  STEEL_DECK_SDI_CALC_ID,
  STEEL_DECK_SDI_INPUTS_NOTE,
  STEEL_DECK_SDI_SCOPE_NOTE,
  runSteelDeckSdi,
  steelDeckSdiInputSchema,
  type SteelDeckSdiInput,
} from "./steel-deck-sdi";

/**
 * `struct.steel_deck_sdi` as a live calculation block on a sheet (ANSI/SDI C-2017).
 * All options are flat scalars so sheet blocks persist exact, deterministic
 * parameters for deck profile, gage, slab geometry, construction & superimposed
 * loads, and optional custom deck property overrides.
 */

export const STEEL_DECK_SDI_SHEET_ID = STEEL_DECK_SDI_CALC_ID;

export const STEEL_DECK_SDI_STRING_KEYS = [
  "mark",
  "deck_source",
  "deck_profile",
  "concrete_type",
  "span_condition",
  "design_method",
] as const;

export const STEEL_DECK_SDI_NUMBER_KEYS = [
  "gage",
  "fy_ksi",
  "es_ksi",
  "slab_total_depth_in",
  "unit_weight_pcf",
  "fc_psi",
  "span_ft",
  "construction_uniform_psf",
  "construction_line_plf",
  "sdl_psf",
  "ll_psf",
  "deflection_limit_ratio",
] as const;

export const STEEL_DECK_SDI_CUSTOM_KEYS = [
  "rib_depth_in",
  "t_in",
  "w_deck_psf",
  "as_in2_ft",
  "ip_in4_ft",
  "sp_in3_ft",
  "sn_in3_ft",
  "ysb_in",
  "vn_kip_ft",
  "flute_fill_ratio",
] as const;

const KNOWN = new Set<string>([
  ...STEEL_DECK_SDI_STRING_KEYS,
  ...STEEL_DECK_SDI_NUMBER_KEYS,
  ...STEEL_DECK_SDI_CUSTOM_KEYS.map((k) => `custom_${k}`),
  "useBuiltinFallback",
]);

const fmt = (v: number, places = 2) =>
  roundTo(v, places).toLocaleString("en-US", {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });

/** Clean sheet text: printable glyphs and never a pipe character (`|`) in cell text. */
const text = (s: string) =>
  printableCalcText(s)
    .replace(/\|/g, "/")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/§/g, "");

/** Convert typed `SteelDeckSdiInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function steelDeckSdiSheetOptions(
  input: SteelDeckSdiInput,
): { readonly options: Record<string, string | number> } | { readonly refused: string } {
  const parsed = steelDeckSdiInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The composite steel deck block's inputs aren't valid: ${first ? `${first.path.join(".") || "inputs"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  const options: Record<string, string | number> = {
    deck_profile: i.deck_profile,
    gage: i.gage,
    fy_ksi: i.fy_ksi,
    es_ksi: i.es_ksi,
    slab_total_depth_in: i.slab_total_depth_in,
    concrete_type: i.concrete_type,
    fc_psi: i.fc_psi,
    span_ft: i.span_ft,
    span_condition: i.span_condition,
    design_method: i.design_method,
    construction_uniform_psf: i.construction_uniform_psf,
    construction_line_plf: i.construction_line_plf,
    sdl_psf: i.sdl_psf,
    ll_psf: i.ll_psf,
    deflection_limit_ratio: i.deflection_limit_ratio,
  };
  if (i.deck_source !== undefined) options.deck_source = i.deck_source;
  if (i.mark !== undefined) options.mark = i.mark;
  if (i.unit_weight_pcf !== undefined) options.unit_weight_pcf = i.unit_weight_pcf;
  if (i.custom_deck !== undefined) {
    for (const k of STEEL_DECK_SDI_CUSTOM_KEYS) {
      const val = i.custom_deck[k];
      if (val !== undefined) options[`custom_${k}`] = val;
    }
  }
  return { options };
}

/** Rebuild structured `struct.steel_deck_sdi` calc inputs from flat sheet block options. */
export function steelDeckSdiInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The composite steel deck block doesn't take ${unknown.join(", ")}: give deck_profile, gage, slab_total_depth_in, span_ft, and optional concrete_type, unit_weight_pcf, fc_psi, span_condition, design_method, fy_ksi, es_ksi, construction_uniform_psf, construction_line_plf, sdl_psf, ll_psf, deflection_limit_ratio, custom_* overrides, mark`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const k of STEEL_DECK_SDI_STRING_KEYS) {
    if (opts[k] !== undefined) inputs[k] = opts[k];
  }
  for (const k of STEEL_DECK_SDI_NUMBER_KEYS) {
    if (opts[k] !== undefined) inputs[k] = opts[k];
  }
  const custom: Record<string, unknown> = {};
  for (const k of STEEL_DECK_SDI_CUSTOM_KEYS) {
    const val = opts[`custom_${k}`];
    if (val !== undefined) custom[k] = val;
  }
  if (Object.keys(custom).length > 0) inputs.custom_deck = custom;
  return { inputs };
}

export function steelDeckSdiSheetSpec(
  request: CalcSheetBuildRequest,
): CalcSheetSpec | { readonly refused: string } {
  const read = steelDeckSdiInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = steelDeckSdiInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The composite steel deck block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runSteelDeckSdi>["detail"];
  try {
    r = runSteelDeckSdi(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark =
    typeof request.options?.mark === "string" && request.options.mark.trim()
      ? request.options.mark.trim()
      : i.mark;
  const typed = (
    key: string,
    label: string,
    unit: string,
    value: number,
    basis: string,
    maximumFractionDigits = 20,
  ): CalcSheetInput => ({
    key,
    label: text(label),
    unit,
    bind: { from: "typed", value },
    basis: text(basis),
    maximumFractionDigits,
  });

  const inputs: CalcSheetInput[] = [
    typed(
      "h_total",
      "Total slab depth h",
      "in",
      r.slabTotalDepthIn,
      `${r.deckProfile} ${r.gage} ga (h_r = ${r.deckProperties.rib_depth_in} in, t = ${r.deckProperties.t_in} in, Fy = ${r.fyKsi} ksi)`,
      2,
    ),
    typed(
      "h_c",
      "Concrete topping h_c",
      "in",
      roundTo(r.toppingThicknessIn, 3),
      `${r.concreteType === "light_weight" ? "LWC" : "NWC"} ${r.unitWeightPcf} pcf, f'c = ${r.fcPsi} psi (min 2.0 in per SDI 2.4)`,
      2,
    ),
    typed(
      "span",
      "Deck span L",
      "ft",
      r.spanFt,
      `${r.spanCondition}-span continuity, ${r.designMethod} basis`,
      2,
    ),
    typed(
      "w_d",
      "Construction dead load w_D",
      "psf",
      roundTo(r.constructionDeadPsf, 2),
      `Deck ${r.deckProperties.w_deck_psf} psf + wet concrete ${fmt(r.wetConcretePsf, 2)} psf (h_eq = ${fmt(r.equivalentConcreteDepthIn, 2)} in)`,
      2,
    ),
    typed(
      "m1_dem",
      "Stage 1 pos. moment demand (per ft)",
      "kip.ft",
      roundTo(r.stage1PosMomentDemandKipFt, 4),
      `Governed by ${r.stage1PosGoverningLoad.replace(/_/g, " ")} (${i.construction_uniform_psf} psf / ${i.construction_line_plf} plf)`,
      3,
    ),
    typed(
      "m1_cap",
      "Stage 1 pos. moment capacity (per ft)",
      "kip.ft",
      roundTo(r.stage1PosMomentCapacityKipFt, 4),
      `Bare deck S_p = ${r.deckProperties.sp_in3_ft} in3/ft (${r.designMethod})`,
      3,
    ),
    typed(
      "m2_dem",
      "Stage 2 composite moment demand (per ft)",
      "kip.ft",
      roundTo(r.compositeMomentDemandKipFt, 4),
      `Total gravity (SDL ${r.sdlPsf} psf + LL ${r.llPsf} psf, simple span)`,
      3,
    ),
    typed(
      "m2_cap",
      "Stage 2 composite moment capacity (per ft)",
      "kip.ft",
      roundTo(r.compositeDesignMomentKipFt, 4),
      `M_n = ${fmt(r.compositeMnKipFt, 3)} kip-ft/ft (${r.compositeFlexureMode.replace(/_/g, " ")}, ${r.designMethod})`,
      3,
    ),
    typed(
      "id_comp",
      "Composite inertia I_d (per ft)",
      "in4",
      roundTo(r.idIn4Ft, 2),
      `I_cr = ${fmt(r.icrIn4Ft, 2)}, I_u = ${fmt(r.iuIn4Ft, 2)} in4/ft (concrete eq., E_c = ${fmt(r.ecKsi, 0)} ksi, n = ${fmt(r.modularRatioN, 2)})`,
      2,
    ),
  ];

  const withinLimit = r.deckSource && i.construction_uniform_psf >= 20 && i.construction_line_plf >= 150 ? "PASS" : "UNVERIFIED";
  const stage1Rows: string[][] = [
    [
      "Positive bending (M+)",
      `${fmt(r.stage1PosMomentDemandKipFt, 3)} kip-ft/ft`,
      `${fmt(r.stage1PosMomentCapacityKipFt, 3)} kip-ft/ft`,
      fmt(r.stage1PosMomentUtilization, 3),
      r.stage1PosMomentOk ? withinLimit : "FAIL",
    ],
    [
      "Negative bending (M-)",
      r.spanCondition === "single" ? "n/a (1-span)" : `${fmt(r.stage1NegMomentDemandKipFt, 3)} kip-ft/ft`,
      r.spanCondition === "single" ? "n/a" : `${fmt(r.stage1NegMomentCapacityKipFt, 3)} kip-ft/ft`,
      r.spanCondition === "single" ? "n/a" : fmt(r.stage1NegMomentUtilization, 3),
      r.stage1NegMomentOk ? withinLimit : "FAIL",
    ],
    [
      "Bare deck web shear (V)",
      `${fmt(r.stage1ShearDemandKipFt, 3)} kip/ft`,
      `${fmt(r.stage1ShearCapacityKipFt, 3)} kip/ft`,
      fmt(r.stage1ShearUtilization, 3),
      r.stage1ShearOk ? withinLimit : "FAIL",
    ],
    [
      "Wet-concrete deflection",
      `${fmt(r.stage1WetDeflectionIn, 3)} in`,
      `${fmt(r.stage1WetDeflectionLimitIn, 3)} in (min L/180, 0.75)`,
      fmt(r.stage1WetDeflectionUtilization, 3),
      r.stage1WetDeflectionOk ? withinLimit : "FAIL",
    ],
    [
      "Unshored span limit",
      `L = ${fmt(r.spanFt, 2)} ft`,
      `L_max = ${fmt(r.maxUnshoredSpanFt, 2)} ft (${r.governingUnshoredLimit.replace(/_/g, " ")})`,
      r.shoringRequired ? "SHORING REQ" : withinLimit === "PASS" ? "UNSHORED" : "VERIFY",
      r.shoringRequired ? "FAIL" : withinLimit,
    ],
  ];

  const stage2Rows: string[][] = [
    [
      "Composite flexure (M)",
      `${fmt(r.compositeMomentDemandKipFt, 3)} kip-ft/ft`,
      `${fmt(r.compositeDesignMomentKipFt, 3)} kip-ft/ft (sup. cap ${fmt(r.superimposedCapacityPsf, 0)} psf)`,
      fmt(r.compositeMomentUtilization, 3),
      r.compositeMomentOk ? withinLimit : "FAIL",
    ],
    [
      "Vertical concrete shear",
      `${fmt(r.compositeShearDemandKipFt, 3)} kip/ft`,
      `${fmt(r.compositeDesignShearKipFt, 3)} kip/ft (Vc = ${fmt(r.compositeVcKipFt, 2)})`,
      fmt(r.compositeShearUtilization, 3),
      r.compositeShearOk ? withinLimit : "FAIL",
    ],
    [
      `Live-load deflection (L/${r.deflectionLimitRatio})`,
      `${fmt(r.liveLoadDeflectionIn, 4)} in`,
      `${fmt(r.liveLoadDeflectionLimitIn, 4)} in (I_d = ${fmt(r.idIn4Ft, 1)} in4/ft)`,
      fmt(r.liveLoadDeflectionUtilization, 3),
      r.liveLoadDeflectionOk ? withinLimit : "FAIL",
    ],
    [
      "Min topping (SDI 2.4)",
      `h_c = ${fmt(r.toppingThicknessIn, 2)} in`,
      "2.00 in minimum above flutes",
      r.fcMinOk ? `f'c ${r.fcPsi} psi OK` : `f'c ${r.fcPsi} < 3000`,
      r.toppingOk && r.fcMinOk ? withinLimit : "FAIL",
    ],
  ];

  const summaryRows: string[][] = [
    [
      text(mark ?? `${r.deckProfile} ${r.gage} ga`),
      `${fmt(r.shrinkageSteelMinIn2Ft, 4)} in2/ft -> ${r.recommendedWwr}`,
      r.shoringRequired ? `Shoring required (L_max = ${fmt(r.maxUnshoredSpanFt, 2)} ft)` : `Unshored OK (L_max = ${fmt(r.maxUnshoredSpanFt, 2)} ft)`,
      r.failedChecks.length === 0 ? "All checks satisfied" : text(`Failed: ${r.failedChecks.join(", ")}`),
      r.status,
    ],
  ];

  return {
    template: STEEL_DECK_SDI_SHEET_ID,
    title: text(`Composite steel deck slab (ANSI/SDI C-2017)${mark ? ` - ${mark}` : ""}`),
    inputs,
    lookups: [],
    steps: [
      { key: "stage1_dc", label: "Stage 1 positive bending D/C", formula: "{m1_dem} / {m1_cap}", unit: "1" },
      { key: "stage2_dc", label: "Stage 2 composite flexure D/C", formula: "{m2_dem} / {m2_cap}", unit: "1" },
      { key: "as_st_min", label: "Shrinkage/temp steel A_s,min = 0.00075 x 12 x h_c (per ft)", formula: "0.00075 * 12 * {h_c}", unit: "in2" },
    ],
    checks: [],
    citations: [
      { section: "ANSI/SDI C-2017 2.4 & AISI S100", edition: "2017", note: text("Unshored construction bending, web shear, wet-concrete deflection <= min(L/180, 0.75 in), and min 2.0 in topping") },
      { section: "ANSI/SDI C-2017 2.3, App. 1 & ACI 318-19", edition: "2017/2019", note: text("Composite I_d = (I_u + I_cr)/2, flexural strength M_n, vertical shear V_c, live-load deflection, and 0.00075 A_topping WWR") },
      { section: "Basis", note: text(r.deckSource ? `Deck properties: ${r.deckSource}` : STEEL_DECK_SDI_INPUTS_NOTE) },
      { section: "Not checked here", note: text(STEEL_DECK_SDI_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "Stage 1: Non-composite unshored construction (SDI C-2017 2.4)",
        headers: ["Check", "Demand", "Capacity / Limit", "Ratio / Note", "Status"],
        rows: stage1Rows.map((row) => row.map(text)),
      },
      {
        title: "Stage 2: Hardened composite slab (SDI C-2017 2.3 & App. 1)",
        headers: ["Check", "Demand / Provided", "Capacity / Limit", "Ratio / Note", "Status"],
        rows: stage2Rows.map((row) => row.map(text)),
      },
      {
        title: "Shrinkage WWR & governing deck status",
        headers: ["Mark / Deck", "Shrinkage & Temp WWR", "Shoring", "Summary", "Status"],
        rows: summaryRows.map((row) => row.map(text)),
      },
    ],
    result: { key: "stage2_dc", label: `Governing status: ${r.status} (Composite Flexure D/C)` },
  };
}

export const STEEL_DECK_SDI_SHEET: CalcSheetTemplateRow = {
  id: STEEL_DECK_SDI_SHEET_ID,
  label: "Composite steel floor deck slab (ANSI/SDI C-2017)",
  discipline: "structure",
  build: (_model, request) => steelDeckSdiSheetSpec(request),
  additionalReads: () => () => false,
};
