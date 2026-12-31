// SPDX-License-Identifier: Apache-2.0
import type { CalcSheetBuildRequest, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { CalcRangeError, roundTo, type Sourced } from "./calc-inputs";
import { printableCalcText } from "./calc-words";
import {
  RC_SHEAR_WALL_CALC_ID,
  RC_SHEAR_WALL_INPUTS_NOTE,
  RC_SHEAR_WALL_SCOPE_NOTE,
  rcShearWallInputSchema,
  runRcShearWall,
  type RcShearWallInput,
} from "./rc-shear-wall";

/**
 * `struct.rc_shear_wall` as a live calculation block on a sheet (ACI 318-19).
 * All options are flat scalars so sheet blocks store exact, deterministic
 * parameters (`fc_psi` + `fc_psi_source`, `fy_psi` + `fy_psi_source`, wall
 * geometry, distributed and boundary reinforcement, Pu, Vu, Mu, optional
 * `delta_u_over_hw`, and base sliding `friction_mu`).
 */

export const RC_SHEAR_WALL_SHEET_ID = RC_SHEAR_WALL_CALC_ID;

export const RC_SHEAR_WALL_SOURCED_KEYS = ["fc_psi", "fy_psi"] as const;
export const RC_SHEAR_WALL_NUMBER_KEYS = [
  "lw_in",
  "h_in",
  "hw_in",
  "h_story_in",
  "lambda",
  "curtains",
  "rho_t",
  "s_t_in",
  "rho_l",
  "s_l_in",
  "as_boundary_in2",
  "lbe_in",
  "cover_in",
  "pu_kip",
  "vu_kip",
  "mu_kip_ft",
  "delta_u_over_hw",
  "friction_mu",
] as const;

const TRANSVERSE_BAR_KEYS = ["transverse_bar_size", "transverse_spacing_in"] as const;
const LONGITUDINAL_BAR_KEYS = ["longitudinal_bar_size", "longitudinal_spacing_in"] as const;
const BOUNDARY_BAR_KEYS = ["boundary_bar_count", "boundary_bar_size"] as const;
const FLAG_AND_ENUM_KEYS = ["category", "vu_amplified", "shear_cap_mode", "flexure_controlled_shear", "check_sliding"] as const;

const KNOWN = new Set<string>([
  ...RC_SHEAR_WALL_SOURCED_KEYS,
  ...RC_SHEAR_WALL_SOURCED_KEYS.map((k) => `${k}_source`),
  ...RC_SHEAR_WALL_NUMBER_KEYS,
  ...TRANSVERSE_BAR_KEYS,
  ...LONGITUDINAL_BAR_KEYS,
  ...BOUNDARY_BAR_KEYS,
  ...FLAG_AND_ENUM_KEYS,
  "mark",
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

/** Convert typed `RcShearWallInput` into flat scalar block options for `documents.placeCalcBlock`. */
export function rcShearWallSheetOptions(
  input: RcShearWallInput,
): { readonly options: Record<string, string | number | boolean> } | { readonly refused: string } {
  const parsed = rcShearWallInputSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The RC shear wall block's inputs aren't valid: ${first ? `${first.path.join(".") || "inputs"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  const options: Record<string, string | number | boolean> = {
    category: i.category,
    lw_in: i.lw_in,
    h_in: i.h_in,
    hw_in: i.hw_in,
    fc_psi: i.fc_psi.value,
    fc_psi_source: i.fc_psi.source,
    fy_psi: i.fy_psi.value,
    fy_psi_source: i.fy_psi.source,
    lambda: i.lambda,
    curtains: i.curtains,
    lbe_in: i.lbe_in,
    cover_in: i.cover_in,
    pu_kip: i.pu_kip,
    vu_kip: i.vu_kip,
    mu_kip_ft: i.mu_kip_ft,
    flexure_controlled_shear: i.flexure_controlled_shear,
    shear_cap_mode: i.shear_cap_mode,
    friction_mu: i.friction_mu,
    check_sliding: i.check_sliding,
  };
  if (i.mark !== undefined) options.mark = i.mark;
  if (i.h_story_in !== undefined) options.h_story_in = i.h_story_in;
  if (i.rho_t !== undefined) options.rho_t = i.rho_t;
  if (i.s_t_in !== undefined) options.s_t_in = i.s_t_in;
  if (i.transverse_bars !== undefined) {
    options.transverse_bar_size = i.transverse_bars.bar_size;
    options.transverse_spacing_in = i.transverse_bars.spacing_in;
  }
  if (i.rho_l !== undefined) options.rho_l = i.rho_l;
  if (i.s_l_in !== undefined) options.s_l_in = i.s_l_in;
  if (i.longitudinal_bars !== undefined) {
    options.longitudinal_bar_size = i.longitudinal_bars.bar_size;
    options.longitudinal_spacing_in = i.longitudinal_bars.spacing_in;
  }
  if (i.as_boundary_in2 !== undefined) options.as_boundary_in2 = i.as_boundary_in2;
  if (i.boundary_bars !== undefined) {
    options.boundary_bar_count = i.boundary_bars.count;
    options.boundary_bar_size = i.boundary_bars.bar_size;
  }
  if (i.vu_amplified !== undefined) options.vu_amplified = i.vu_amplified;
  if (i.delta_u_over_hw !== undefined) options.delta_u_over_hw = i.delta_u_over_hw;
  return { options };
}

/** Rebuild structured `struct.rc_shear_wall` calc inputs from flat sheet block options. */
export function rcShearWallInputsFromOptions(
  options: Readonly<Record<string, unknown>> | undefined,
): { readonly inputs: Record<string, unknown> } | { readonly refused: string } {
  const opts = options ?? {};
  const unknown = Object.keys(opts)
    .filter((k) => !KNOWN.has(k))
    .sort();
  if (unknown.length > 0) {
    return {
      refused: `The RC shear wall block doesn't take ${unknown.join(", ")}: give category, lw_in, h_in, hw_in, fc_psi/fc_psi_source, fy_psi/fy_psi_source, rho_t or transverse_bar_size/transverse_spacing_in, rho_l or longitudinal_bar_size/longitudinal_spacing_in, pu_kip, vu_kip, mu_kip_ft, and optional curtains, h_story_in, lambda, s_t_in, s_l_in, as_boundary_in2 or boundary_bar_count/boundary_bar_size, lbe_in, cover_in, delta_u_over_hw, flexure_controlled_shear, shear_cap_mode, friction_mu, check_sliding, mark`,
    };
  }
  const inputs: Record<string, unknown> = {};
  if (opts.mark !== undefined) inputs.mark = opts.mark;
  for (const key of FLAG_AND_ENUM_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  for (const key of RC_SHEAR_WALL_SOURCED_KEYS) {
    const value = opts[key];
    const source = opts[`${key}_source`];
    if (value === undefined && source === undefined) continue;
    inputs[key] = { value, source };
  }
  for (const key of RC_SHEAR_WALL_NUMBER_KEYS) {
    if (opts[key] !== undefined) inputs[key] = opts[key];
  }
  if (opts.transverse_bar_size !== undefined || opts.transverse_spacing_in !== undefined) {
    inputs.transverse_bars = {
      bar_size: opts.transverse_bar_size,
      spacing_in: opts.transverse_spacing_in,
    };
  }
  if (opts.longitudinal_bar_size !== undefined || opts.longitudinal_spacing_in !== undefined) {
    inputs.longitudinal_bars = {
      bar_size: opts.longitudinal_bar_size,
      spacing_in: opts.longitudinal_spacing_in,
    };
  }
  if (opts.boundary_bar_count !== undefined || opts.boundary_bar_size !== undefined) {
    inputs.boundary_bars = {
      count: opts.boundary_bar_count,
      bar_size: opts.boundary_bar_size,
    };
  }
  return { inputs };
}

export function rcShearWallSheetSpec(request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const read = rcShearWallInputsFromOptions(request.options);
  if ("refused" in read) return read;
  const parsed = rcShearWallInputSchema.safeParse(read.inputs);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      refused: `The RC shear wall block's options aren't complete: ${first ? `${first.path.join(".") || "options"}: ${first.message}` : "check them"}`,
    };
  }
  const i = parsed.data;
  let r: ReturnType<typeof runRcShearWall>["detail"];
  try {
    r = runRcShearWall(i).detail;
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

  const wallDesc = `${r.category === "special" ? "Special (18.10)" : "Ordinary (Ch. 11)"} wall, lw=${fmt(r.lwIn, 1)} in, h=${fmt(r.hIn, 1)} in, hw=${fmt(r.hwIn, 1)} in`;
  const sbeSummary =
    r.sbeStatus === "not_applicable"
      ? "Not applicable (ordinary)"
      : r.sbeStatus === "required"
        ? `REQUIRED (lbe,req=${fmt(r.lbeReqIn ?? 0, 1)} in vs ${fmt(r.lbeIn, 1)} in)`
        : "Not required";

  const inputs: CalcSheetInput[] = [
    typed("lw", "Wall length lw", "in", r.lwIn, `${wallDesc}; hw/lw = ${fmt(r.hwOverLw, 2)}, alpha_c = ${fmt(r.alphaC, 2)}`),
    typed("h", "Wall thickness h", "in", r.hIn, `Acv = ${fmt(r.acvIn2, 0)} in2; ${r.curtains} curtain(s)`),
    given("fc", "Concrete f'c", "psi", i.fc_psi),
    given("fy", "Steel fy", "psi", i.fy_psi),
    typed("pu", "Factored axial Pu", "kip", r.puKip, r.puKip < 0 ? "Net tension / uplift" : "Compression positive"),
    typed("vu", "Factored shear Vu", "kip", r.vuKip, r.category === "ordinary" ? "Typed in-plane shear demand" : r.shearDemandConfirmed ? "Amplified Ve supplied" : "Ve amplification unconfirmed"),
    typed("mu", "Factored moment Mu", "kip.ft", r.muKipFt, "Typed in-plane moment demand"),
    typed("phi_v", "Shear factor phi_v", "1", roundTo(r.phiShear, 2), r.phiShearBasis, 2),
    typed("vn", "Nominal shear Vn", "kip", roundTo(r.vnKip, 2), r.vnCapped ? `Capped at ${r.shearCapMode} limit (${fmt(r.vnMaxGoverningKip, 1)} kip)` : `Acv(alpha_c*lambda*sqrt(f'c)+rho_t*fy)`, 2),
    typed("phi_f", "Flexure factor phi_f", "1", roundTo(r.phiFlexure, 4), `c=${fmt(r.cIn, 2)} in, eps_t=${fmt(r.epsT, 4)} (${r.ductilityClass.replace(/_/g, " ")})`, 4),
    typed("mn", "Nominal moment Mn", "kip.ft", roundTo(r.mnKipFt, 2), `As,be=${fmt(r.asBoundaryEachIn2, 2)} in2/end, As,web=${fmt(r.asWebVertIn2, 2)} in2`, 2),
    typed("phi_vn_sf", "Base sliding phi Vn,sf", "kip", roundTo(r.phiVnSlidingKip, 2), `mu=${r.frictionMu}, Avf=${fmt(r.avfIn2, 2)} in2, clamp=${fmt(r.clampingKip, 1)} kip`, 2),
  ];

  const shearAndWebRows: string[][] = [
    [
      "In-plane shear (11.5.4/18.10.4)",
      `Vu = ${fmt(r.vuKip, 2)} kip`,
      `phi_v Vn = ${fmt(r.phiVnKip, 2)} kip (phi_v=${fmt(r.phiShear, 2)})`,
      fmt(r.shearUtilization, 3),
      r.shearOk ? (r.shearDemandConfirmed ? "PASS" : "NOT CHECKED") : "FAIL",
    ],
    [
      "Shear caps (18.10.4.4)",
      `Vn,raw = ${fmt(r.vnRawKip, 2)} kip`,
      `10: ${fmt(r.vnMaxSingleKip, 1)} / 8: ${fmt(r.vnMaxGroupKip, 1)} kip`,
      r.vnCapped ? "CAPPED" : fmt(r.vnRawKip / r.vnMaxGoverningKip, 3),
      r.vnCapped ? "WARN" : "PASS",
    ],
    [
      "Web steel rho_t / rho_l",
      `${fmt(r.rhoT, 4)} / ${fmt(r.rhoL, 4)}`,
      `min ${fmt(r.rhoMin, 4)}${r.category === "special" && r.hwOverLw <= 2 ? ", rho_l>=rho_t" : ""}`,
      `${r.curtains} curtain(s)`,
      r.rhoTOk && r.rhoLOk && r.squatRhoLOk && r.curtainsOk ? "PASS" : "FAIL",
    ],
    [
      "Base sliding (22.9)",
      `Vu = ${fmt(r.vuKip, 2)} kip`,
      `phi Vn,sf = ${fmt(r.phiVnSlidingKip, 2)} kip (mu=${r.frictionMu})`,
      r.slidingUtilization !== null ? fmt(r.slidingUtilization, 3) : ">1.0",
      r.checkSliding ? (r.slidingOk ? "PASS" : "FAIL") : "INFO",
    ],
  ];

  const flexureAndSbeRows: string[][] = [
    [
      "Axial-flexural P-M (22.4)",
      `Mu = ${fmt(r.muKipFt, 1)} kip-ft`,
      `phi_f Mn = ${fmt(r.phiMnKipFt, 1)} kip-ft (phi_f=${fmt(r.phiFlexure, 3)})`,
      r.flexureUtilization !== null ? fmt(r.flexureUtilization, 3) : ">1.0",
      r.flexureOk ? "PASS" : "FAIL",
    ],
    [
      "Axial load bounds (22.4.2)",
      `Pu = ${fmt(r.puKip, 1)} kip`,
      `[${fmt(r.phiPnTensionKip, 1)}, ${fmt(r.phiPnMaxKip, 1)}] kip`,
      r.ductilityClass.replace(/_/g, " "),
      r.axialOk ? "PASS" : "FAIL",
    ],
    [
      "SBE stress check (18.10.6.3)",
      `sigma_max = ${fmt(r.sigmaMaxPsi, 1)} psi`,
      `0.2 f'c = ${fmt(r.sbeStressLimitPsi, 1)} psi`,
      fmt(r.sbeStressRatio, 3),
      r.category === "ordinary" ? "n/a" : r.sbeStressTriggered ? "TRIGGER" : "OK",
    ],
    [
      "SBE displacement (18.10.6.2)",
      `c = ${fmt(r.cIn, 2)} in`,
      r.cLimitIn !== null ? `c_limit = ${fmt(r.cLimitIn, 2)} in (du/hw=${r.deltaUOverHw})` : "du/hw not given",
      text(sbeSummary),
      r.sbeLengthOk ? (r.sbeStatus === "required" ? "DETAIL" : "OK") : "FAIL",
    ],
  ];

  const governingRows: string[][] = [
    [
      text(mark ?? "RC Shear Wall"),
      text(wallDesc),
      `Shear ${fmt(r.shearUtilization, 3)}, Flexure ${r.flexureUtilization !== null ? fmt(r.flexureUtilization, 3) : ">1.0"}`,
      r.status === "NOT CHECKED" ? "Confirm amplified Ve (§18.10.3)" : r.failedChecks.length === 0 ? "All checks satisfied" : text(`Failed: ${r.failedChecks.join(", ")}`),
      r.status,
    ],
  ];

  return {
    template: RC_SHEAR_WALL_SHEET_ID,
    title: text(`ACI 318-19 RC shear wall check${mark ? ` - ${mark}` : ""}`),
    inputs,
    lookups: [],
    steps: [
      { key: "phi_vn", label: "Design in-plane shear phi_v Vn = phi_v x Vn", formula: "{phi_v} * {vn}", unit: "kip" },
      { key: "shear_dc", label: "In-plane shear utilization Vu / phi_v Vn", formula: "{vu} / {phi_vn}", unit: "1" },
      { key: "phi_mn", label: "Design flexural strength phi_f Mn = phi_f x Mn", formula: "{phi_f} * {mn}", unit: "kip.ft" },
      { key: "flexure_dc", label: "Flexural utilization Mu / phi_f Mn", formula: "{mu} / {phi_mn}", unit: "1" },
    ],
    checks: [],
    citations: [
      { section: "ACI 318-19 Ch. 11, 18.10.2, 18.10.4, 21.2.4.1", edition: "2019", note: text("Wall aspect ratio alpha_c, minimum distributed web steel, two-curtain limits, in-plane shear Vn and caps") },
      { section: "ACI 318-19 11.5.2, 22.2, 22.4, Table 21.2.2", edition: "2019", note: text("In-plane axial-flexural P-M strain compatibility with boundary and distributed web vertical steel") },
      { section: "ACI 318-19 18.10.6.2, 18.10.6.3, 18.10.6.4, 22.9", edition: "2019", note: text("Special Boundary Element triggers, required lbe, and base construction-joint shear friction") },
      { section: "Basis", note: text(RC_SHEAR_WALL_INPUTS_NOTE) },
      { section: "Not checked here", note: text(RC_SHEAR_WALL_SCOPE_NOTE) },
    ],
    sections: [
      {
        title: "In-plane shear, web reinforcement & base sliding (ACI 318-19)",
        headers: ["Check", "Demand / Provided", "Capacity / Limit", "Ratio / Info", "Status"],
        rows: shearAndWebRows.map((row) => row.map(text)),
      },
      {
        title: "Axial-flexural (P-M) & Special Boundary Elements (ACI 318-19)",
        headers: ["Check", "Demand / Provided", "Capacity / Limit", "Ratio / Note", "Status"],
        rows: flexureAndSbeRows.map((row) => row.map(text)),
      },
      {
        title: "Governing shear wall status",
        headers: ["Mark", "Wall Geometry", "Demand / Capacity", "Summary", "Status"],
        rows: governingRows.map((row) => row.map(text)),
      },
    ],
    result: { key: "shear_dc", label: `Governing status: ${r.status} (Shear D/C)` },
  };
}

export const RC_SHEAR_WALL_SHEET: CalcSheetTemplateRow = {
  id: RC_SHEAR_WALL_SHEET_ID,
  label: "ACI 318-19 RC structural shear wall (Ch. 11 & 18.10)",
  discipline: "structure",
  build: (_model, request) => rcShearWallSheetSpec(request),
  additionalReads: () => () => false,
};
