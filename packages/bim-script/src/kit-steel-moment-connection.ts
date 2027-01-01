// SPDX-License-Identifier: Apache-2.0
import {
  STEEL_MOMENT_CONNECTION_CALC_ID,
  STEEL_MOMENT_CONNECTION_OPTION_KEYS,
  type SteelMomentConnectionInput,
  type SteelMomentConnectionResult,
} from "@permitzip/bim-pack-structural";
import { optionPieces } from "@permitzip/bim-kernel/calc-sheets";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

/**
 * `structural.steelMomentConnection` and `structural.steelMomentConnectionSheetOptions`:
 * ergonomic script helpers for AISC 360-22 Chapter J10 (LRFD) steel beam-to-column
 * welded-flange moment connection checks and live calculation sheet blocks.
 */

export type SteelMomentConnectionSpec = SteelMomentConnectionInput;

export interface SteelMomentConnectionCheckResult {
  readonly calc: typeof STEEL_MOMENT_CONNECTION_CALC_ID;
  readonly status: "PASS" | "FAIL";
  readonly governingDcr: number;
  readonly governingLimitState: string;
  readonly continuityPlateRequired: boolean;
  readonly minContinuityPlateThicknessIn: number;
  readonly doublerPlateRequired: boolean;
  readonly minDoublerPlateThicknessIn: number;
  readonly detail: SteelMomentConnectionResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

const SPEC_KEYS = knownOptionKeys<SteelMomentConnectionSpec>({
  mark: true,
  catalogue: true,
  continuity_clip_in: true,
  beam_section: true,
  column_section: true,
  fy_beam_ksi: true,
  fy_column_ksi: true,
  e_ksi: true,
  column_location: true,
  beam_side: true,
  at_column_top: true,
  distance_to_end_in: true,
  story_height_ft: true,
  pu_column_kip: true,
  mu_kip_ft: true,
  mu2_kip_ft: true,
  use_beam_plastic_moment: true,
  ry: true,
  weld_leg_in: true,
  bearing_length_in: true,
  panel_zone_inelastic: true,
  continuity_plate_thickness_in: true,
  continuity_plate_fy_ksi: true,
  doubler_plate_thickness_in: true,
  doubler_plate_fy_ksi: true,
});

/**
 * Run `struct.steel_moment_connection` (AISC 360-22 Chapter J10, LRFD) through
 * `ctx.calc` and return a typed summary alongside the full calculation run.
 */
function steelMomentConnection(ctx: ScriptContext, spec: SteelMomentConnectionSpec): SteelMomentConnectionCheckResult {
  assertKnownOptions(spec, SPEC_KEYS, "structural.steelMomentConnection");
  const calculation = ctx.calc({ calc: STEEL_MOMENT_CONNECTION_CALC_ID, inputs: spec });
  if (!calculation.ok) {
    throw new ScriptRunError(`structural.steelMomentConnection: ${calculation.reason}`);
  }
  const detail = calculation.run.detail as SteelMomentConnectionResult;
  return {
    calc: STEEL_MOMENT_CONNECTION_CALC_ID,
    status: detail.overallStatus,
    governingDcr: detail.governingDcr,
    governingLimitState: detail.governingLimitState,
    continuityPlateRequired: detail.continuityPlate.required,
    minContinuityPlateThicknessIn: detail.continuityPlate.minThicknessIn,
    doublerPlateRequired: detail.doublerPlate.required,
    minDoublerPlateThicknessIn: detail.doublerPlate.minThicknessIn,
    detail,
    calculation,
  };
}

/**
 * Convert typed `SteelMomentConnectionSpec` inputs into flat scalar options for
 * `documents.placeCalcBlock(ctx, sheet, "struct.steel_moment_connection", at, { title, options })`.
 */
function steelMomentConnectionSheetOptions(spec: SteelMomentConnectionSpec): Record<string, string | number | boolean> {
  assertKnownOptions(spec, SPEC_KEYS, "structural.steelMomentConnectionSheetOptions");
  const out: Record<string, string | number | boolean> = {};
  for (const key of STEEL_MOMENT_CONNECTION_OPTION_KEYS) {
    const val = spec[key];
    if (typeof val === "object") Object.assign(out, optionPieces("catalogue_", JSON.stringify(val)));
    else if (val !== undefined) out[key] = val;
  }
  return out;
}

export const steelMomentConnectionKit = {
  steelMomentConnection,
  steelMomentConnectionSheetOptions,
};
