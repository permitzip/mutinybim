// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetStep, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  ACI_ANCHOR_BOLT_CALC_ID,
  ACI_ANCHOR_BOLT_SCOPE_NOTE,
  ANCHOR_STEEL_GRADES,
  aciAnchorBoltInputSchema,
  runAciAnchorBolt,
  type AciAnchorBoltInput,
  type ShearLimitState,
  type TensionLimitState,
} from "./aci-anchor-bolt";

/**
 * `struct.anchor_bolt_aci318` as a live calculation block on a sheet (#76).
 * Reads nothing from the model: its flat options carry the exact fields of
 * `aciAnchorBoltInputSchema` plus optional `mark`. Validates and solves through
 * the exact same schema and solver as `CALC_POINT` so script and sheet outputs
 * cannot diverge. Sanitizes `|` in all rendered text for clean table output.
 */

export const ACI_ANCHOR_BOLT_SHEET_ID = ACI_ANCHOR_BOLT_CALC_ID;

export const ACI_ANCHOR_BOLT_OPTION_KEYS = [
  "steel_grade",
  "d_a_in",
  "a_se_n_in2",
  "a_se_v_in2",
  "a_brg_in2",
  "f_uta_ksi",
  "f_ya_ksi",
  "ductile",
  "fc_psi",
  "lambda_a",
  "cracked",
  "condition",
  "edge_reinforcement",
  "nx",
  "ny",
  "sx_in",
  "sy_in",
  "n_shear",
  "h_ef_in",
  "h_a_in",
  "c_a1_in",
  "c_a2_in",
  "c_a1_neg_in",
  "c_a2_neg_in",
  "e_nx_in",
  "e_ny_in",
  "e_vy_in",
  "grout_pad",
  "seismic",
  "n_ua_kip",
  "v_ua_kip",
] as const;

const KNOWN = new Set<string>([...ACI_ANCHOR_BOLT_OPTION_KEYS, "mark", "useBuiltinFallback"]);

const fmt = (v: number, places: number) => roundTo(v, places).toLocaleString("en-US", { maximumFractionDigits: places });
const text = (s: string) => printableCalcText(s).replace(/\|/g, "/").replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/§/g, "");
const typed = (key: string, label: string, unit: string, value: number, basis: string, maximumFractionDigits = 20): CalcSheetInput => ({
  key,
  label: text(label),
  unit,
  bind: { from: "typed", value },
  basis: text(basis),
  maximumFractionDigits,
});

const TENSION_MODE_LABEL: Readonly<Record<TensionLimitState, string>> = {
  steel_tension: "Steel tension (17.6.1)",
  concrete_breakout_tension: "Concrete breakout (17.6.2)",
  concrete_pullout: "Concrete pullout (17.6.3)",
  side_face_blowout: "Side-face blowout (17.6.4)",
};

const SHEAR_MODE_LABEL: Readonly<Record<ShearLimitState, string>> = {
  steel_shear: "Steel shear (17.7.1)",
  concrete_breakout_shear: "Concrete breakout (17.7.2)",
  concrete_pryout: "Concrete pryout (17.7.3)",
};

/** Build flat `CalcBlockSpec` options for `struct.anchor_bolt_aci318`. */
export function aciAnchorBoltSheetOptions(inputs: AciAnchorBoltInput, mark?: string): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const key of ACI_ANCHOR_BOLT_OPTION_KEYS) {
    const val = inputs[key];
    if (val !== undefined) out[key] = val;
  }
  if (mark !== undefined) out.mark = mark;
  return out;
}

/** Parse flat sheet options into the calc's input shape. Unknown options are refused, never dropped. */
export function aciAnchorBoltInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The ACI 318-19 anchor bolt block doesn't take ${unknown.join(", ")}: supply ACI 318-19 Chapter 17 anchor options (d_a_in, fc_psi, h_ef_in, h_a_in, c_a1_in, c_a2_in, etc.).`,
    };
  }
  const inputs: Record<string, unknown> = {};
  for (const key of ACI_ANCHOR_BOLT_OPTION_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  return { inputs };
}

export function aciAnchorBoltSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = aciAnchorBoltInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = aciAnchorBoltInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The ACI 318-19 anchor bolt block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runAciAnchorBolt>["detail"];
  try {
    r = runAciAnchorBolt(i).detail;
  } catch (error) {
    if (error instanceof CalcRangeError) return { refused: error.message };
    throw error;
  }

  const mark = typeof request.options?.mark === "string" && request.options.mark.trim() ? text(request.options.mark.trim()) : null;
  const gradeLabel = r.steelGrade ? ANCHOR_STEEL_GRADES[r.steelGrade].label : `Custom (${r.ductile ? "ductile" : "brittle"})`;

  const inputs: CalcSheetInput[] = [
    typed("anchor_count", "Anchor group count n (nx x ny)", "1", r.anchorCount, `${r.nx} x ${r.ny} headed anchors, d_a = ${fmt(r.daIn, 3)} in, ${gradeLabel}`, 0),
    typed(
      "f_uta_eff",
      "Effective steel tensile strength f_uta",
      "ksi",
      r.fUtaEffKsi,
      r.fUtaCapped ? `Capped from ${fmt(r.fUtaInputKsi, 1)} ksi to min(1.9 f_ya, 125 ksi), f_ya = ${fmt(r.fYaKsi, 1)} ksi` : `f_ya = ${fmt(r.fYaKsi, 1)} ksi (${r.ductile ? "ductile" : "brittle"})`,
      2,
    ),
    typed(
      "fc_eff",
      "Concrete compressive strength f'c (effective)",
      "psi",
      r.fcEffPsi,
      `${r.fcCapped ? `Input ${r.fcPsi} psi capped at 10,000 psi (17.3.1); ` : ""}lambda_a = ${fmt(r.lambdaA, 2)}, ${r.cracked ? "cracked" : "uncracked"}, Cond. ${r.condition}${r.seismic ? ", seismic 0.75x concrete" : ""}`,
      0,
    ),
    typed(
      "h_ef_eff",
      "Effective embedment depth h'_ef",
      "in",
      r.hEfEffIn,
      r.narrowHefReduced ? `Reduced from h_ef = ${fmt(r.hEfIn, 2)} in (17.6.2.1.2 narrow section); h_a = ${fmt(r.hAIn, 2)} in` : `Member thickness h_a = ${fmt(r.hAIn, 2)} in; c_a1 = ${fmt(r.cA1In, 2)} in, c_a2 = ${fmt(r.cA2In, 2)} in`,
      3,
    ),
    typed("n_ua", "Factored tension demand N_ua", "kip", r.nUaKip, `Group tension. Elastic peak = ${fmt(r.peakTensionKip, 2)} kip/anchor`, 3),
    typed("v_ua", "Factored shear demand V_ua", "kip", r.vUaKip, `Factored shear demand${r.groutPad ? " (grout pad 0.80x on V_sa)" : ""}`, 3),
    typed("phi_n_n", "Governing design tension capacity phi N_n", "kip", r.phiNNKip, TENSION_MODE_LABEL[r.governingTensionMode], 3),
    typed("phi_v_n", "Governing design shear capacity phi V_n", "kip", r.phiVNKip, SHEAR_MODE_LABEL[r.governingShearMode], 3),
  ];

  const steps: CalcSheetStep[] = [
    { key: "tension_ratio", label: "Tension utilization r_N = N_ua / (phi N_n)", formula: "{n_ua} / {phi_n_n}", unit: "1" },
    { key: "shear_ratio", label: "Shear utilization r_V = V_ua / (phi V_n)", formula: "{v_ua} / {phi_v_n}", unit: "1" },
    { key: "trilinear_sum", label: "Combined sum r_N + r_V (ACI 318-19 17.8 limit 1.20 when both > 0.20)", formula: "{tension_ratio} + {shear_ratio}", unit: "1" },
    {
      key: "governing_util",
      label: r.interactionApplies ? "Governing utilization max(r_N, r_V, (r_N + r_V) / 1.2)" : "Governing utilization max(r_N, r_V) (independent <= 0.20)",
      formula: r.interactionApplies
        ? "max({tension_ratio}, {shear_ratio}, ({tension_ratio} + {shear_ratio}) / 1.2)"
        : "max({tension_ratio}, {shear_ratio})",
      unit: "1",
    },
  ];

  const sections: NonNullable<CalcSheetSpec["sections"]>[number][] = [
    {
      title: "Tension Limit States (ACI 318-19 17.6)",
      headers: ["Limit State", "Nominal (kip)", "phi", "Seis.", "Design (kip)", "Status"],
      rows: [
        [
          "Steel tension (17.6.1)",
          fmt(r.nSaGroupKip, 2),
          fmt(r.phiSteelTension, 2),
          "1.00",
          fmt(r.phiNSaKip, 2),
          r.governingTensionMode === "steel_tension" ? "GOVERNS" : "—",
        ],
        [
          "Concrete breakout (17.6.2)",
          fmt(r.nCbgKip, 2),
          fmt(r.phiBreakoutTension, 2),
          fmt(r.seismicConcreteFactor, 2),
          fmt(r.phiNCbgKip, 2),
          r.governingTensionMode === "concrete_breakout_tension" ? "GOVERNS" : "—",
        ],
        [
          "Concrete pullout (17.6.3)",
          fmt(r.nPnGroupKip, 2),
          fmt(r.phiPullout, 2),
          fmt(r.seismicConcreteFactor, 2),
          fmt(r.phiNPnKip, 2),
          r.governingTensionMode === "concrete_pullout" ? "GOVERNS" : "—",
        ],
        [
          "Side-face blowout (17.6.4)",
          r.nSbgKip !== null ? fmt(r.nSbgKip, 2) : "N/A",
          fmt(r.phiSideFace, 2),
          fmt(r.seismicConcreteFactor, 2),
          r.phiNSbgKip !== null ? fmt(r.phiNSbgKip, 2) : "N/A",
          r.sideFaceBlowoutStatus === "not_applicable" ? "Not applicable" : r.governingTensionMode === "side_face_blowout" ? "GOVERNS" : "—",
        ],
      ],
    },
    {
      title: "Shear Limit States (ACI 318-19 17.7)",
      headers: ["Limit State", "Nominal (kip)", "phi", "Seis.", "Design (kip)", "Status"],
      rows: [
        [
          r.groutPad ? "Steel shear (17.7.1, 0.80 grout)" : "Steel shear (17.7.1)",
          fmt(r.vSaGroupKip, 2),
          fmt(r.phiSteelShear, 2),
          "1.00",
          fmt(r.phiVSaKip, 2),
          r.governingShearMode === "steel_shear" ? "GOVERNS" : "—",
        ],
        [
          "Concrete breakout (17.7.2)",
          fmt(r.vCbgKip, 2),
          fmt(r.phiBreakoutShear, 2),
          fmt(r.seismicConcreteFactor, 2),
          fmt(r.phiVCbgKip, 2),
          r.governingShearMode === "concrete_breakout_shear" ? "GOVERNS" : "—",
        ],
        [
          `Concrete pryout (17.7.3, k_cp=${fmt(r.kCp, 1)})`,
          fmt(r.vCpgKip, 2),
          fmt(r.phiPryout, 2),
          fmt(r.seismicConcreteFactor, 2),
          fmt(r.phiVCpgKip, 2),
          r.governingShearMode === "concrete_pryout" ? "GOVERNS" : "—",
        ],
      ],
    },
    {
      title: "Combined Tension-Shear Interaction (ACI 318-19 17.8)",
      headers: ["Check", "Demand / Term", "Limit", "Utilization", "Result"],
      rows: [
        ["Tension", `${fmt(r.nUaKip, 2)} / ${fmt(r.phiNNKip, 2)} kip`, "1.000", fmt(r.tensionUtilization, 3), r.tensionUtilization <= 1 + 1e-12 ? "PASS" : "FAIL"],
        ["Shear", `${fmt(r.vUaKip, 2)} / ${fmt(r.phiVNKip, 2)} kip`, "1.000", fmt(r.shearUtilization, 3), r.shearUtilization <= 1 + 1e-12 ? "PASS" : "FAIL"],
        [
          "Trilinear (17.8.3)",
          r.interactionApplies ? `${fmt(r.tensionUtilization, 3)} + ${fmt(r.shearUtilization, 3)} = ${fmt(r.trilinearSum, 3)}` : "Independent (<= 0.20)",
          r.interactionApplies ? "1.200" : "1.000",
          fmt(r.trilinearUtilization, 3),
          r.status,
        ],
        [
          "5/3 Power-law (ref.)",
          `r_N^(5/3) + r_V^(5/3) = ${fmt(r.power53Value, 3)}`,
          "1.000",
          fmt(r.power53Value, 3),
          r.power53Pass ? "PASS" : "FAIL",
        ],
      ],
    },
  ];

  const overallWord = r.status === "INCOMPLETE"
    ? (r.partialContact ? "INCOMPLETE: verify plate contact and anchor forces" : "INCOMPLETE: verify seismic anchorage under 17.10")
    : r.passes
    ? `PASS (governing utilization = ${fmt(r.overallUtilization, 3)} <= 1.000)`
    : `FAIL (governing utilization = ${fmt(r.overallUtilization, 3)} > 1.000)`;

  return {
    template: ACI_ANCHOR_BOLT_SHEET_ID,
    title: text(`Concrete Anchor Bolt Design (ACI 318-19 Ch. 17)${mark ? ` — ${mark}` : ""}`),
    inputs,
    lookups: [],
    steps,
    checks: [],
    citations: [
      {
        section: "ACI 318-19 17.6",
        edition: "318-19",
        note: text(`Tension: A_Nc=${fmt(r.aNcIn2, 1)} / A_Nco=${fmt(r.aNcoIn2, 1)} in2, N_b=${fmt(r.nBKip, 2)} kip, psi_ec,N=${fmt(r.psiEcN, 3)}, psi_ed,N=${fmt(r.psiEdN, 3)}, psi_c,N=${fmt(r.psiCN, 2)}; governs: ${TENSION_MODE_LABEL[r.governingTensionMode]}`),
      },
      {
        section: "ACI 318-19 17.7",
        edition: "318-19",
        note: text(`Shear: A_Vc=${fmt(r.aVcIn2, 1)} / A_Vco=${fmt(r.aVcoIn2, 1)} in2, V_b=${fmt(r.vBKip, 2)} kip, psi_ed,V=${fmt(r.psiEdV, 3)}, psi_c,V=${fmt(r.psiCV, 2)}, psi_h,V=${fmt(r.psiHV, 3)}; governs: ${SHEAR_MODE_LABEL[r.governingShearMode]}`),
      },
      {
        section: "ACI 318-19 17.8",
        edition: "318-19",
        note: text(`Summary: ${overallWord}; 5/3 power-law = ${fmt(r.power53Value, 3)}`),
      },
      ...(r.seismic
        ? [
            {
              section: "ACI 318-19 17.10.5.4",
              edition: "318-19",
              note: "Seismic flag active: 0.75 nonductile concrete capacity reduction factor applied; verify SDC C-F ductility/overstrength attachment requirements separately.",
            },
          ]
        : []),
      ...(r.fcCapped
        ? [
            {
              section: "ACI 318-19 17.3.1",
              edition: "318-19",
              note: `f'c = ${r.fcPsi} psi > 10,000 psi capped to sqrt(f'c) = 100 psi for concrete breakout, pullout and side-face blowout.`,
            },
          ]
        : []),
      { section: "Scope", note: text(ACI_ANCHOR_BOLT_SCOPE_NOTE) },
    ],
    sections,
    result: { key: "governing_util", label: `Overall utilization (${r.status})` },
  };
}

export const ACI_ANCHOR_BOLT_SHEET: CalcSheetTemplateRow = {
  id: ACI_ANCHOR_BOLT_SHEET_ID,
  label: "Concrete anchor bolt tension, shear & interaction (ACI 318-19 Ch. 17)",
  discipline: "structure",
  build: (_model, request) => aciAnchorBoltSheetSpec(request),
  // Every input is on the block: no element edit changes what it prints.
  additionalReads: () => () => false,
};
