// SPDX-License-Identifier: Apache-2.0
import {
  ASCE7_SNOW_LOADS_CALC_ID,
  ASCE7_SNOW_LOADS_SHEET_ID,
  asce7SnowLoadsSheetOptions,
  type Asce7SnowLoadsResult,
  type SnowCapacityStatus,
  type SnowGoverningCase,
  type SnowRiskCategory,
  type SnowRoofExposure,
  type SnowRoofGeometry,
  type SnowStepDriftResult,
  type SnowSurfaceType,
  type SnowTerrainCategory,
  type SnowThermalCondition,
  type SnowUnbalancedGableResult,
} from "@permitzip/bim-pack-structural";
import { ScriptRunError, type ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  Asce7SnowLoadsResult,
  SnowCapacityStatus,
  SnowGoverningCase,
  SnowRiskCategory,
  SnowRoofExposure,
  SnowRoofGeometry,
  SnowStepDriftResult,
  SnowSurfaceType,
  SnowTerrainCategory,
  SnowThermalCondition,
  SnowUnbalancedGableResult,
};

export interface SnowLoadsSourcedValue {
  readonly value: number;
  readonly source: string;
}

export interface Asce7SnowLoadsSpec {
  readonly mark?: string;
  readonly pg_psf: SnowLoadsSourcedValue;
  readonly risk_category: SnowRiskCategory;
  readonly terrain_category: SnowTerrainCategory;
  readonly roof_exposure: SnowRoofExposure;
  readonly thermal_condition: SnowThermalCondition;
  /** Required only when heated. Source the factor from the roof insulation and ventilation. */
  readonly heated_ct?: SnowLoadsSourcedValue;
  readonly roof_geometry?: SnowRoofGeometry;
  readonly roof_slope_deg?: number;
  readonly roof_pitch_in_per_ft?: number;
  readonly surface_type?: SnowSurfaceType;
  readonly warm_slippery_qualified?: boolean;
  readonly eave_to_ridge_ft?: number;
  readonly simple_prismatic_members?: boolean;
  readonly winter_wind_parameter_w2?: SnowLoadsSourcedValue;
  readonly step_height_ft?: number;
  readonly upper_roof_fetch_ft?: number;
  readonly lower_roof_fetch_ft?: number;
  readonly provided_capacity_psf?: SnowLoadsSourcedValue;
}

export interface Asce7SnowLoadsCheckResult {
  readonly calc: "struct.asce7_snow_loads";
  readonly status: SnowCapacityStatus;
  readonly governingPsf: number;
  readonly governingCase: SnowGoverningCase;
  readonly detail: Asce7SnowLoadsResult;
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface Asce7SnowLoadsBlockResult {
  readonly template: "struct.asce7_snow_loads";
  readonly title: string;
  readonly options: Readonly<Record<string, string | number | boolean>>;
}

const ALLOWED_OPTIONS = knownOptionKeys<Asce7SnowLoadsSpec>({
  mark: true,
  pg_psf: true,
  risk_category: true,
  terrain_category: true,
  roof_exposure: true,
  thermal_condition: true,
  heated_ct: true,
  roof_geometry: true,
  roof_slope_deg: true,
  roof_pitch_in_per_ft: true,
  surface_type: true,
  warm_slippery_qualified: true,
  eave_to_ridge_ft: true,
  simple_prismatic_members: true,
  winter_wind_parameter_w2: true,
  step_height_ft: true,
  upper_roof_fetch_ft: true,
  lower_roof_fetch_ft: true,
  provided_capacity_psf: true,
});

const SOURCED_OPTIONS = knownOptionKeys<SnowLoadsSourcedValue>({ value: true, source: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertSnowLoadsSpec(spec: Asce7SnowLoadsSpec, label: string): void {
  if (!isRecord(spec)) throw new ScriptRunError(`${label} requires a specification object.`);
  assertKnownOptions(spec, ALLOWED_OPTIONS, label);
  if (isRecord(spec.pg_psf)) assertKnownOptions(spec.pg_psf, SOURCED_OPTIONS, `${label} pg_psf`);
  if (isRecord(spec.winter_wind_parameter_w2)) {
    assertKnownOptions(spec.winter_wind_parameter_w2, SOURCED_OPTIONS, `${label} winter_wind_parameter_w2`);
  }
  if (isRecord(spec.heated_ct)) assertKnownOptions(spec.heated_ct, SOURCED_OPTIONS, `${label} heated_ct`);
  if (isRecord(spec.provided_capacity_psf)) {
    assertKnownOptions(spec.provided_capacity_psf, SOURCED_OPTIONS, `${label} provided_capacity_psf`);
  }
}

/**
 * Compute ASCE/SEI 7-22 Chapter 7 roof snow and drift loads (`struct.asce7_snow_loads`):
 * flat roof pf (Eq. 7.3-1, reliability-targeted pg without Is), low-slope minimum pm
 * (Table 7.3-4), sloped roof ps (Fig. 7.4-1), §7.10 rain-on-snow (+8 psf), §7.6.1
 * unbalanced gable loads, and §7.7–§7.8 leeward/windward step & parapet drifts using
 * winter wind parameter W2 (Eq. 7.6-1). Read-only.
 */
function asce7SnowLoadsCheck(ctx: ScriptContext, spec: Asce7SnowLoadsSpec): Asce7SnowLoadsCheckResult {
  assertSnowLoadsSpec(spec, "structural.asce7SnowLoadsCheck");
  const calculation = ctx.calc({ calc: ASCE7_SNOW_LOADS_CALC_ID, inputs: spec });
  if (!calculation.ok) throw new ScriptRunError(`${ASCE7_SNOW_LOADS_CALC_ID} did not run: ${calculation.reason}`);
  const detail = calculation.run.detail as Asce7SnowLoadsResult;
  return {
    calc: ASCE7_SNOW_LOADS_CALC_ID,
    status: detail.status,
    governingPsf: detail.governingPsf,
    governingCase: detail.governingCase,
    detail,
    calculation,
  };
}

/**
 * Build a live `struct.asce7_snow_loads` calculation sheet block spec (`{ template, title, options }`)
 * to pass directly into `documents.placeCalcBlock`.
 */
function asce7SnowLoadsBlock(spec: Asce7SnowLoadsSpec): Asce7SnowLoadsBlockResult {
  assertSnowLoadsSpec(spec, "structural.asce7SnowLoadsBlock");
  const built = asce7SnowLoadsSheetOptions(spec);
  if ("refused" in built) throw new ScriptRunError(`structural.asce7SnowLoadsBlock: ${built.refused}`);
  const cleanMark = typeof spec.mark === "string" && spec.mark.trim() ? spec.mark.trim() : undefined;
  const title = cleanMark
    ? `ROOF SNOW & DRIFT LOADS (ASCE 7-22 CH. 7) — ${cleanMark.toUpperCase()}`
    : "ROOF SNOW & DRIFT LOADS (ASCE 7-22 CH. 7)";
  return {
    template: ASCE7_SNOW_LOADS_SHEET_ID,
    title,
    options: built.options,
  };
}

export const snowLoads = Object.freeze({ asce7SnowLoadsCheck, asce7SnowLoadsBlock });
