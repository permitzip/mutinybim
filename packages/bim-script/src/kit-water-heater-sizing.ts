// SPDX-License-Identifier: Apache-2.0
import { isReadonlyArray } from "@permitzip/bim-kernel";
import {
  WATER_HEATER_SIZING_CALC_ID,
  waterHeaterSizingInputSchema,
  waterHeaterSizingSheetOptions,
  type WaterHeaterBuildingType,
  type WaterHeaterDemandMode,
  type WaterHeaterFixtureLine,
  type WaterHeaterFixtureType,
  type WaterHeaterFuelType,
  type WaterHeaterProfileIntervalResult,
  type WaterHeaterProposedCheck,
  type WaterHeaterRedundancy,
  type WaterHeaterRedundancyBreakdown,
  type WaterHeaterSizingInput,
  type WaterHeaterSizingMode,
  type WaterHeaterSizingResult,
} from "@permitzip/bim-pack-plumbing";
import type { Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { documents } from "./kit-documents";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

export type {
  WaterHeaterBuildingType,
  WaterHeaterDemandMode,
  WaterHeaterFixtureLine,
  WaterHeaterFixtureType,
  WaterHeaterFuelType,
  WaterHeaterProfileIntervalResult,
  WaterHeaterProposedCheck,
  WaterHeaterRedundancy,
  WaterHeaterRedundancyBreakdown,
  WaterHeaterSizingMode,
  WaterHeaterSizingResult,
};

export interface WaterHeaterFixtureSpec {
  readonly fixtureType: WaterHeaterFixtureType;
  readonly quantity: number;
  readonly label?: string;
  readonly gphEach?: number;
}

export interface WaterHeaterDemandIntervalSpec {
  readonly label?: string;
  readonly durationHours: number;
  readonly demandGph: number;
}

export interface WaterHeaterProposedSpec {
  readonly storageGal?: number;
  readonly recoveryGph?: number;
  readonly inputMbh?: number;
  readonly inputKw?: number;
}

export interface WaterHeaterSizingSpec {
  readonly buildingType?: WaterHeaterBuildingType;
  readonly fixtures?: readonly WaterHeaterFixtureSpec[];
  readonly peakDemandGph?: number;
  readonly demandProfile?: readonly WaterHeaterDemandIntervalSpec[];
  readonly durationHours?: number;
  readonly demandFactor?: number;
  readonly storageFactor?: number;
  readonly usableStorageFraction?: number;
  readonly storageTankGal?: number;
  readonly heaterRecoveryGph?: number;
  readonly coldWaterTempF?: number;
  readonly storageTempF?: number;
  readonly deliveryTempF?: number;
  readonly recirculationLossBtuh?: number;
  readonly standbyLossBtuh?: number;
  readonly standbyLossPct?: number;
  readonly fuelType?: WaterHeaterFuelType;
  readonly efficiency?: number;
  readonly cop?: number;
  readonly gasHeatingValueBtuPerCf?: number;
  readonly voltageV?: number;
  readonly phase?: 1 | 3;
  readonly powerFactor?: number;
  readonly redundancy?: WaterHeaterRedundancy;
  readonly activeUnits?: number;
  readonly proposed?: WaterHeaterProposedSpec;
}

export interface WaterHeaterSizingReport {
  readonly calc: "plumbing.water_heater_sizing";
  readonly pass: boolean | null;
  readonly detail: WaterHeaterSizingResult;
  readonly warnings: readonly string[];
  readonly errors: readonly string[];
  readonly calculation: ReturnType<ScriptContext["calc"]>;
}

export interface PlaceWaterHeaterSizingOptions {
  readonly id?: string;
  readonly title?: string;
  readonly mark?: string;
  readonly textSize?: Measure;
}

const SPEC_KEYS = knownOptionKeys<WaterHeaterSizingSpec>({
  buildingType: true,
  fixtures: true,
  peakDemandGph: true,
  demandProfile: true,
  durationHours: true,
  demandFactor: true,
  storageFactor: true,
  usableStorageFraction: true,
  storageTankGal: true,
  heaterRecoveryGph: true,
  coldWaterTempF: true,
  storageTempF: true,
  deliveryTempF: true,
  recirculationLossBtuh: true,
  standbyLossBtuh: true,
  standbyLossPct: true,
  fuelType: true,
  efficiency: true,
  cop: true,
  gasHeatingValueBtuPerCf: true,
  voltageV: true,
  phase: true,
  powerFactor: true,
  redundancy: true,
  activeUnits: true,
  proposed: true,
});

const FIXTURE_KEYS = knownOptionKeys<WaterHeaterFixtureSpec>({
  fixtureType: true,
  quantity: true,
  label: true,
  gphEach: true,
});

const INTERVAL_KEYS = knownOptionKeys<WaterHeaterDemandIntervalSpec>({
  label: true,
  durationHours: true,
  demandGph: true,
});

const PROPOSED_KEYS = knownOptionKeys<WaterHeaterProposedSpec>({
  storageGal: true,
  recoveryGph: true,
  inputMbh: true,
  inputKw: true,
});

const PLACE_OPTIONS_KEYS = knownOptionKeys<PlaceWaterHeaterSizingOptions>({
  id: true,
  title: true,
  mark: true,
  textSize: true,
});

function toCalcInput(spec: WaterHeaterSizingSpec, helper: string): WaterHeaterSizingInput {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    throw new ScriptRunError(`${helper} requires a sizing spec object.`);
  }
  assertKnownOptions(spec, SPEC_KEYS, helper);

  if (spec.fixtures !== undefined) {
    if (!isReadonlyArray(spec.fixtures)) throw new ScriptRunError(`${helper}: fixtures must be an array.`);
    spec.fixtures.forEach((f, idx) => {
      if (!f || typeof f !== "object" || Array.isArray(f)) {
        throw new ScriptRunError(`${helper}: fixtures[${idx}] must be an object.`);
      }
      assertKnownOptions(f, FIXTURE_KEYS, `${helper}.fixtures[${idx}]`);
    });
  }

  if (spec.demandProfile !== undefined) {
    if (!isReadonlyArray(spec.demandProfile)) throw new ScriptRunError(`${helper}: demandProfile must be an array.`);
    spec.demandProfile.forEach((p, idx) => {
      if (!p || typeof p !== "object" || Array.isArray(p)) {
        throw new ScriptRunError(`${helper}: demandProfile[${idx}] must be an object.`);
      }
      assertKnownOptions(p, INTERVAL_KEYS, `${helper}.demandProfile[${idx}]`);
    });
  }

  if (spec.proposed !== undefined) {
    if (!spec.proposed || typeof spec.proposed !== "object" || Array.isArray(spec.proposed)) {
      throw new ScriptRunError(`${helper}: proposed must be an object.`);
    }
    assertKnownOptions(spec.proposed, PROPOSED_KEYS, `${helper}.proposed`);
  }

  const raw: WaterHeaterSizingInput = {
    ...(spec.buildingType !== undefined ? { building_type: spec.buildingType } : {}),
    ...(spec.fixtures !== undefined
      ? {
          fixtures: spec.fixtures.map((f) => ({
            fixture_type: f.fixtureType,
            quantity: f.quantity,
            ...(f.label !== undefined ? { label: f.label } : {}),
            ...(f.gphEach !== undefined ? { gph_each: f.gphEach } : {}),
          })),
        }
      : {}),
    ...(spec.peakDemandGph !== undefined ? { peak_demand_gph: spec.peakDemandGph } : {}),
    ...(spec.demandProfile !== undefined
      ? {
          demand_profile: spec.demandProfile.map((p) => ({
            ...(p.label !== undefined ? { label: p.label } : {}),
            duration_hours: p.durationHours,
            demand_gph: p.demandGph,
          })),
        }
      : {}),
    ...(spec.durationHours !== undefined ? { duration_hours: spec.durationHours } : {}),
    ...(spec.demandFactor !== undefined ? { demand_factor: spec.demandFactor } : {}),
    ...(spec.storageFactor !== undefined ? { storage_factor: spec.storageFactor } : {}),
    ...(spec.usableStorageFraction !== undefined ? { usable_storage_fraction: spec.usableStorageFraction } : {}),
    ...(spec.storageTankGal !== undefined ? { storage_tank_gal: spec.storageTankGal } : {}),
    ...(spec.heaterRecoveryGph !== undefined ? { heater_recovery_gph: spec.heaterRecoveryGph } : {}),
    ...(spec.coldWaterTempF !== undefined ? { cold_water_temp_f: spec.coldWaterTempF } : {}),
    ...(spec.storageTempF !== undefined ? { storage_temp_f: spec.storageTempF } : {}),
    ...(spec.deliveryTempF !== undefined ? { delivery_temp_f: spec.deliveryTempF } : {}),
    ...(spec.recirculationLossBtuh !== undefined ? { recirculation_loss_btuh: spec.recirculationLossBtuh } : {}),
    ...(spec.standbyLossBtuh !== undefined ? { standby_loss_btuh: spec.standbyLossBtuh } : {}),
    ...(spec.standbyLossPct !== undefined ? { standby_loss_pct: spec.standbyLossPct } : {}),
    ...(spec.fuelType !== undefined ? { fuel_type: spec.fuelType } : {}),
    ...(spec.efficiency !== undefined ? { efficiency: spec.efficiency } : {}),
    ...(spec.cop !== undefined ? { cop: spec.cop } : {}),
    ...(spec.gasHeatingValueBtuPerCf !== undefined ? { gas_heating_value_btu_per_cf: spec.gasHeatingValueBtuPerCf } : {}),
    ...(spec.voltageV !== undefined ? { voltage_v: spec.voltageV } : {}),
    ...(spec.phase !== undefined ? { phase: spec.phase } : {}),
    ...(spec.powerFactor !== undefined ? { power_factor: spec.powerFactor } : {}),
    ...(spec.redundancy !== undefined ? { redundancy: spec.redundancy } : {}),
    ...(spec.activeUnits !== undefined ? { active_units: spec.activeUnits } : {}),
    ...(spec.proposed !== undefined
      ? {
          proposed: {
            ...(spec.proposed.storageGal !== undefined ? { storage_gal: spec.proposed.storageGal } : {}),
            ...(spec.proposed.recoveryGph !== undefined ? { recovery_gph: spec.proposed.recoveryGph } : {}),
            ...(spec.proposed.inputMbh !== undefined ? { input_mbh: spec.proposed.inputMbh } : {}),
            ...(spec.proposed.inputKw !== undefined ? { input_kw: spec.proposed.inputKw } : {}),
          },
        }
      : {}),
  };

  const parsed = waterHeaterSizingInputSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ScriptRunError(
      `${helper}: invalid input${first ? ` (${first.path.join(".") || "spec"}: ${first.message})` : ""}.`,
    );
  }
  return raw;
}

/**
 * Commercial domestic hot water (DHW) heater recovery and storage tank sizing
 * (`plumbing.water_heater_sizing`) per ASHRAE Applications Chapter 50 Table 7
 * and ASPE PEDH Vol. 2. Read-only; runs through `ctx.calc`.
 */
export function waterHeaterSizing(ctx: ScriptContext, spec: WaterHeaterSizingSpec): WaterHeaterSizingReport {
  const inputs = toCalcInput(spec, "plumbing.waterHeaterSizing");
  const calculation = ctx.calc({ calc: WATER_HEATER_SIZING_CALC_ID, inputs });
  if (!calculation.ok) throw new ScriptRunError(`plumbing.waterHeaterSizing: ${calculation.reason}`);
  const detail = calculation.run.detail as WaterHeaterSizingResult;
  const warnings = calculation.run.issues.filter((i) => i.severity === "warning").map((i) => i.message);
  const errors = calculation.run.issues.filter((i) => i.severity === "error").map((i) => i.message);
  return {
    calc: WATER_HEATER_SIZING_CALC_ID,
    pass: detail.pass,
    detail,
    warnings,
    errors,
    calculation,
  };
}

/**
 * Places a live DHW water heater & storage tank sizing calculation block
 * (`plumbing.water_heater_sizing`) on a sheet. Validates the spec through the
 * exact same schema as `plumbing.waterHeaterSizing` and stores flat options
 * (chunking fixture or profile JSON via `optionPieces` when needed).
 */
export function placeWaterHeaterSizing(
  ctx: ScriptContext,
  sheet: string,
  at: { readonly x: Measure; readonly y: Measure },
  spec: WaterHeaterSizingSpec,
  options: PlaceWaterHeaterSizingOptions = {},
): string {
  assertKnownOptions(options, PLACE_OPTIONS_KEYS, "plumbing.placeWaterHeaterSizing");
  const inputs = toCalcInput(spec, "plumbing.placeWaterHeaterSizing");
  const blockOptions = waterHeaterSizingSheetOptions(inputs, options.mark);
  return documents.placeCalcBlock(ctx, sheet, WATER_HEATER_SIZING_CALC_ID, at, {
    title: options.title ?? (options.mark ? `DHW WATER HEATER SIZING — ${options.mark}` : "DHW WATER HEATER & STORAGE SIZING"),
    options: blockOptions,
    ...(options.id !== undefined ? { id: options.id } : {}),
    ...(options.textSize !== undefined ? { textSize: options.textSize } : {}),
  });
}
