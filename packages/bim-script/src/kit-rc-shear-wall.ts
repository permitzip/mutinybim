// SPDX-License-Identifier: Apache-2.0
import {
  RC_SHEAR_WALL_CALC_ID,
  RC_SHEAR_WALL_SHEET_ID,
  rcShearWallSheetOptions,
  type BarSize,
  type RcShearWallCategory,
  type RcShearWallDuctilityClass,
  type RcShearWallOutputItem,
  type RcShearWallResult,
  type RcShearWallSbeMethod,
  type RcShearWallSbeStatus,
  type RcShearWallShearCapMode,
  type RcShearWallStatus,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  RcShearWallCategory,
  RcShearWallDuctilityClass,
  RcShearWallOutputItem,
  RcShearWallResult,
  RcShearWallSbeMethod,
  RcShearWallSbeStatus,
  RcShearWallShearCapMode,
  RcShearWallStatus,
};

export type RcShearWallBarSize = BarSize;

export interface RcShearWallSourcedValue {
  readonly value: number;
  readonly source: string;
}

export interface RcShearWallWebBarsSpec {
  readonly bar_size: RcShearWallBarSize;
  readonly spacing_in: number;
}

export interface RcShearWallBoundaryBarsSpec {
  readonly count: number;
  readonly bar_size: RcShearWallBarSize;
}

export interface RcShearWallCheckSpec {
  readonly mark?: string;
  readonly category: RcShearWallCategory;
  readonly lw_in: number;
  readonly h_in: number;
  readonly hw_in: number;
  readonly h_story_in?: number;
  readonly fc_psi: RcShearWallSourcedValue;
  readonly fy_psi: RcShearWallSourcedValue;
  readonly lambda?: number;
  readonly curtains?: 1 | 2;
  readonly rho_t?: number;
  readonly s_t_in?: number;
  readonly transverse_bars?: RcShearWallWebBarsSpec;
  readonly rho_l?: number;
  readonly s_l_in?: number;
  readonly longitudinal_bars?: RcShearWallWebBarsSpec;
  readonly as_boundary_in2?: number;
  readonly boundary_bars?: RcShearWallBoundaryBarsSpec;
  readonly lbe_in?: number;
  readonly cover_in?: number;
  readonly pu_kip: number;
  /** For special walls confirm the supplied shear is amplified Ve per §18.10.3. */
  readonly vu_amplified?: boolean;
  readonly vu_kip: number;
  readonly mu_kip_ft: number;
  readonly delta_u_over_hw?: number;
  readonly flexure_controlled_shear?: boolean;
  readonly shear_cap_mode?: RcShearWallShearCapMode;
  readonly friction_mu?: number;
  readonly check_sliding?: boolean;
}

export interface RcShearWallCheckResult {
  readonly calc: "struct.rc_shear_wall";
  readonly status: RcShearWallStatus;
  readonly detail: RcShearWallResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface RcShearWallBlockResult {
  readonly template: "struct.rc_shear_wall";
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const RC_SHEAR_WALL_SPEC_KEYS = knownOptionKeys<RcShearWallCheckSpec>({
  mark: true,
  category: true,
  lw_in: true,
  h_in: true,
  hw_in: true,
  h_story_in: true,
  fc_psi: true,
  fy_psi: true,
  lambda: true,
  curtains: true,
  rho_t: true,
  s_t_in: true,
  transverse_bars: true,
  rho_l: true,
  s_l_in: true,
  longitudinal_bars: true,
  as_boundary_in2: true,
  boundary_bars: true,
  lbe_in: true,
  cover_in: true,
  pu_kip: true,
  vu_amplified: true,
  vu_kip: true,
  mu_kip_ft: true,
  delta_u_over_hw: true,
  flexure_controlled_shear: true,
  shear_cap_mode: true,
  friction_mu: true,
  check_sliding: true,
});

const SOURCED_KEYS = knownOptionKeys<RcShearWallSourcedValue>({ value: true, source: true });
const WEB_BARS_KEYS = knownOptionKeys<RcShearWallWebBarsSpec>({ bar_size: true, spacing_in: true });
const BOUNDARY_BARS_KEYS = knownOptionKeys<RcShearWallBoundaryBarsSpec>({ count: true, bar_size: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertRcShearWallSpec(spec: RcShearWallCheckSpec, label: string): void {
  if (!isRecord(spec)) throw new ScriptRunError(`${label} requires a specification object.`);
  assertKnownOptions(spec, RC_SHEAR_WALL_SPEC_KEYS, label);
  if (isRecord(spec.fc_psi)) assertKnownOptions(spec.fc_psi, SOURCED_KEYS, `${label} fc_psi`);
  if (isRecord(spec.fy_psi)) assertKnownOptions(spec.fy_psi, SOURCED_KEYS, `${label} fy_psi`);
  if (isRecord(spec.transverse_bars)) assertKnownOptions(spec.transverse_bars, WEB_BARS_KEYS, `${label} transverse_bars`);
  if (isRecord(spec.longitudinal_bars)) assertKnownOptions(spec.longitudinal_bars, WEB_BARS_KEYS, `${label} longitudinal_bars`);
  if (isRecord(spec.boundary_bars)) assertKnownOptions(spec.boundary_bars, BOUNDARY_BARS_KEYS, `${label} boundary_bars`);
}

/**
 * Check a reinforced concrete ordinary (Ch. 11) or special (§18.10) structural shear
 * wall per ACI 318-19 (`struct.rc_shear_wall`): aspect ratio αc, minimum distributed
 * reinforcement & curtains, in-plane shear with 10/8·Acv·√f'c caps, exact
 * strain-compatibility P-M axial-flexural strength, §18.10.6.2/§18.10.6.3 Special
 * Boundary Element triggers, and §22.9 base sliding shear friction. Read-only.
 */
function rcShearWallCheck(ctx: ScriptContext, spec: RcShearWallCheckSpec): RcShearWallCheckResult {
  assertRcShearWallSpec(spec, "structural.rcShearWallCheck");
  const calculation = ctx.calc({ calc: RC_SHEAR_WALL_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`struct.rc_shear_wall did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as RcShearWallResult;
  return { calc: RC_SHEAR_WALL_CALC_ID, status: detail.status, detail, calculation };
}

/**
 * Build a live `struct.rc_shear_wall` calculation sheet block spec (`{ template, options }`)
 * to pass directly into `documents.placeCalcBlock(ctx, sheet, block.template, at, { options: block.options })`.
 */
function rcShearWallBlock(spec: RcShearWallCheckSpec): RcShearWallBlockResult {
  assertRcShearWallSpec(spec, "structural.rcShearWallBlock");
  const built = rcShearWallSheetOptions(spec);
  if ("refused" in built) throw new ScriptRunError(`structural.rcShearWallBlock: ${built.refused}`);
  return { template: RC_SHEAR_WALL_SHEET_ID, options: built.options };
}

export const rcShearWall = Object.freeze({ rcShearWallCheck, rcShearWallBlock });
