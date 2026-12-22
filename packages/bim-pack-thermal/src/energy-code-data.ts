// SPDX-License-Identifier: Apache-2.0

import { evaluatePerformanceCurve, paramValue, type ParamValue, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { DX_RATING_POINT, coolingCapacityAt, readCoolingCapacityTables, topCoolingStage } from "./epjson/cooling-capacity-table";
import { HVAC_HEATING_TYPES, HVAC_RATING_PARAM_DEFS, HVAC_RATING_PARAMS, readHeatingType, type HvacHeatingType, type Sourced } from "./epjson/hvac-product-data";
import { sectionEconomizer, unitSections } from "./epjson/unit-sections";
import { HIGH_LIMIT_TYPES, HVAC_EQUIPMENT_CLASSES, type HighLimitType, type HvacEquipmentClass } from "./mechanical-code-limits";

/**
 * What a mechanical energy-code check reads from a unit: the ratings the
 * energy model already uses (`HVAC_RATING_PARAMS`), and the options, dampers,
 * fans and controls below. A script sets them with `PartBuilder.energyCodeData`.
 *
 * Nothing is inferred from a description, a name or nominal tons. A value the
 * product data doesn't state stays unstated, and the check says so.
 */
export const ENERGY_CODE_PARAMS = {
  equipmentClass: "equipment_class",
  ieer: "ieer",
  cop17: "cop17",
  zoning: "system_zoning",
  economizer: "economizer",
  economizerHighLimit: "economizer_high_limit",
  economizerHighLimitF: "economizer_high_limit_f",
  economizerHighLimitBtuLb: "economizer_high_limit_btu_lb",
  economizerRelief: "economizer_relief",
  economizerFaultDetection: "economizer_fault_detection",
  modulatingOutdoorDamper: "modulating_outdoor_damper",
  demandControlVentilation: "demand_control_ventilation",
  energyRecoveryRatioPct: "energy_recovery_ratio_pct",
  exhaustAirCfm: "exhaust_air_cfm",
  outdoorDamperMotorized: "outdoor_damper_motorized",
  outdoorDamperLeakage: "outdoor_damper_leakage_cfm_ft2",
  exhaustDamperMotorized: "exhaust_damper_motorized",
  exhaustDamperLeakage: "exhaust_damper_leakage_cfm_ft2",
  exhaustDamperMinIn: "exhaust_damper_min_dimension_in",
  fanMotorHp: "fan_system_motor_hp",
  fanBhp: "fan_system_bhp",
  fanPressureAdjustmentHp: "fan_pressure_adjustment_hp",
  fanVolumeControl: "fan_volume_control",
  fanLowSpeedPct: "fan_low_speed_pct",
  fanLowPowerPct: "fan_low_power_pct",
  automaticStart: "automatic_start",
  setbackControl: "setback_control",
  supplementalHeatLockout: "supplemental_heat_lockout",
  exceptions: "energy_code_exceptions",
} as const;
export type EnergyCodeKey = keyof typeof ENERGY_CODE_PARAMS;

export const SYSTEM_ZONINGS = ["single_zone", "multiple_zone"] as const;
export const ECONOMIZER_TYPES = ["none", "air", "water"] as const;
export const ECONOMIZER_RELIEFS = ["none", "barometric", "powered"] as const;
/** `single_zone_variable` is variable volume serving one zone: the fan power limit treats it as constant volume. */
export const FAN_VOLUME_CONTROLS = ["constant", "single_zone_variable", "multiple_zone_variable"] as const;

export interface EnergyCodeParamDef {
  readonly name: string;
  readonly label: string;
  readonly kind: "number" | "choice" | "boolean" | "text";
  readonly unit?: "cfm" | "percent" | "hp" | "none";
  readonly max?: number;
  readonly choices?: readonly string[];
}
const P = ENERGY_CODE_PARAMS;
const number = (name: string, label: string, max: number, unit: EnergyCodeParamDef["unit"] = "none"): EnergyCodeParamDef => ({ name, label, kind: "number", unit, max });
const choice = (name: string, label: string, choices: readonly string[]): EnergyCodeParamDef => ({ name, label, kind: "choice", choices });
const yesNo = (name: string, label: string): EnergyCodeParamDef => ({ name, label, kind: "boolean" });

/** Every parameter with its label and unit, in the order a schedule lists them. */
export const ENERGY_CODE_PARAM_DEFS: readonly EnergyCodeParamDef[] = [
  choice(P.equipmentClass, "Equipment class", HVAC_EQUIPMENT_CLASSES),
  number(P.ieer, "IEER (AHRI 340/360)", 60),
  number(P.cop17, "Heating COP at 17 °F", 10),
  choice(P.zoning, "Zones served", SYSTEM_ZONINGS),
  choice(P.economizer, "Economizer", ECONOMIZER_TYPES),
  choice(P.economizerHighLimit, "Economizer high-limit control", HIGH_LIMIT_TYPES),
  number(P.economizerHighLimitF, "Economizer high-limit dry bulb, °F", 120),
  number(P.economizerHighLimitBtuLb, "Economizer high-limit enthalpy, Btu/lb", 60),
  choice(P.economizerRelief, "Economizer relief", ECONOMIZER_RELIEFS),
  yesNo(P.economizerFaultDetection, "Economizer fault detection"),
  yesNo(P.modulatingOutdoorDamper, "Automatic modulating outdoor damper"),
  yesNo(P.demandControlVentilation, "Demand control ventilation"),
  number(P.energyRecoveryRatioPct, "Enthalpy recovery ratio (0 for no energy recovery)", 100, "percent"),
  number(P.exhaustAirCfm, "Exhaust or relief design airflow", 1_000_000, "cfm"),
  yesNo(P.outdoorDamperMotorized, "Outdoor air damper motorized"),
  number(P.outdoorDamperLeakage, "Outdoor air damper leakage at 1 in. w.g., cfm/ft²", 1000),
  yesNo(P.exhaustDamperMotorized, "Exhaust or relief damper motorized"),
  number(P.exhaustDamperLeakage, "Exhaust or relief damper leakage at 1 in. w.g., cfm/ft²", 1000),
  number(P.exhaustDamperMinIn, "Exhaust or relief damper, smaller dimension, in.", 1000),
  number(P.fanMotorHp, "Fan system motor nameplate, all fans", 10_000, "hp"),
  number(P.fanBhp, "Fan system brake horsepower, all fans", 10_000, "hp"),
  { name: P.fanPressureAdjustmentHp, label: "Fan pressure adjustment A, brake horsepower", kind: "number", unit: "hp", max: 10_000 },
  choice(P.fanVolumeControl, "Fan volume control", FAN_VOLUME_CONTROLS),
  number(P.fanLowSpeedPct, "Fan low speed, percent of full speed", 100, "percent"),
  number(P.fanLowPowerPct, "Fan power at low speed, percent of full", 100, "percent"),
  yesNo(P.automaticStart, "Automatic (optimum) start control"),
  yesNo(P.setbackControl, "Off-hour setback and seven-day schedule"),
  yesNo(P.supplementalHeatLockout, "Supplementary electric heat lockout"),
  { name: P.exceptions, label: "Energy code exceptions claimed", kind: "text" },
];

/** Every parameter the check reads, by stored name. */
export const ENERGY_CODE_INPUT_DEFS: readonly EnergyCodeParamDef[] = [
  ...HVAC_RATING_PARAM_DEFS.map((d): EnergyCodeParamDef => ({ name: d.name, label: d.label, kind: d.kind, ...(d.max !== undefined ? { max: d.max } : {}), ...(d.choices ? { choices: d.choices } : {}) })),
  ...ENERGY_CODE_PARAM_DEFS,
];

/** Why a value can't be this parameter's, or null when it can. */
export function energyCodeValueIssue(def: EnergyCodeParamDef, v: unknown): string | null {
  switch (def.kind) {
    case "number":
      // Only the fan adjustment can be negative: the code deducts for units without heat.
      if (typeof v !== "number" || !Number.isFinite(v) || (v < 0 && def.name !== P.fanPressureAdjustmentHp)) return `${def.name} is a number, zero or more`;
      return def.max !== undefined && v > def.max ? `${def.name} is at most ${def.max}` : null;
    case "choice":
      return typeof v === "string" && (def.choices ?? []).includes(v) ? null : `${def.name} is one of ${(def.choices ?? []).join(", ")}`;
    case "boolean":
      return typeof v === "boolean" ? null : `${def.name} is true or false`;
    case "text":
      return typeof v === "string" ? null : `${def.name} is text`;
  }
}

/** Exceptions a designer can claim for a unit: `<check>:<id>`. The words are ours; the section holds the code's. */
export const ENERGY_CODE_EXCEPTIONS = {
  "economizer:process_humidity": "C403.5 exception 2: more than 25% of the supply air serves spaces humidified above 35 °F dew point for a process",
  "economizer:under_20_hours": "C403.5 exception 3: the system is expected to run under 20 hours a week",
  "economizer:open_refrigerated_cases": "C403.5 exception 4: supermarket area with open refrigerated casework",
  "economizer:heat_recovery": "C403.5 exception 6: heat recovery to C403.10.5",
  "economizer:vrf_with_doas": "C403.5 exception 7: VRF with a dedicated outdoor air system",
  "demand_control_ventilation:no_zone_ddc": "C403.7.1 exception 2: multiple-zone system without zone DDC reporting to a central panel",
  "demand_control_ventilation:makeup_air": "C403.7.1 exception 4: more than 75% of the space's outdoor air makes up exhaust",
  "demand_control_ventilation:exempt_space_use": "C403.7.1 exception 5: a space use the section exempts",
  "energy_recovery:prohibited_by_imc": "C403.7.4.2: energy recovery is prohibited by the mechanical code",
  "energy_recovery:lab_fume_hoods": "C403.7.4.2: laboratory fume hood system meeting the exception",
  "energy_recovery:heated_only_below_60": "C403.7.4.2: spaces not cooled and heated to under 60 °F",
  "energy_recovery:recovered_or_solar_heat": "C403.7.4.2: more than 60% of outdoor air heating is site-recovered or solar",
  "energy_recovery:small_exhaust": "C403.7.4.2: the largest exhaust outlet is under 75% of the design outdoor air",
  "energy_recovery:under_20_hours": "C403.7.4.2: the system is expected to run under 20 hours a week",
  "energy_recovery:hazardous_exhaust": "C403.7.4.2: toxic, flammable, paint or corrosive exhaust",
  "energy_recovery:grease_hoods": "C403.7.4.2: commercial kitchen grease hood exhaust",
  "energy_recovery:heating_ratio": "C403.7.4.2: heating energy recovery in climate zones 0, 1 and 2",
  "energy_recovery:cooling_ratio": "C403.7.4.2: cooling energy recovery in climate zones 3C, 4C, 5B, 5C, 6B, 7 and 8",
  "energy_recovery:dehumidification": "C403.7.4.2: dehumidification with energy recovery in series with the coil",
  "fan_power:pressure_relationship": "C403.8.1 exception 1: hospital, vivarium or laboratory airflow control",
  "off_hours:continuous": "C403.4.2 exception 1: the zones run continuously",
  "off_hours:small_load": "C403.4.2 exception 2: 6,800 Btu/h or less with a manual shutoff in reach",
} as const;
export type EnergyCodeExceptionId = keyof typeof ENERGY_CODE_EXCEPTIONS;
export const ENERGY_CODE_EXCEPTION_IDS = Object.keys(ENERGY_CODE_EXCEPTIONS) as readonly EnergyCodeExceptionId[];
const isException = (id: string): id is EnergyCodeExceptionId => Object.hasOwn(ENERGY_CODE_EXCEPTIONS, id);

/** Rated cooling capacity, or why there is none. `grossBtuh` is a gross table reading: the net rating is lower by the fan's heat. */
export type RatedCooling =
  | { readonly kind: "rated"; readonly btuh: number; readonly from: string }
  | { readonly kind: "gross_only"; readonly grossBtuh: number; readonly from: string; readonly reason: string }
  | { readonly kind: "unknown"; readonly reason: string };

/** A unit's facts for the check. A field left out isn't stated on the product. Capacities Btu/h, airflows cfm. */
export interface EnergyCodeUnitData {
  readonly cooling: RatedCooling;
  readonly heatingType?: Sourced<HvacHeatingType>;
  readonly equipmentClass?: Sourced<HvacEquipmentClass>;
  readonly heatingBtuh?: Sourced<number>;
  readonly supplementalHeatKw?: Sourced<number>;
  readonly supplyCfm?: Sourced<number>;
  readonly outdoorCfm?: Sourced<number>;
  readonly seer2?: Sourced<number>;
  readonly eer?: Sourced<number>;
  readonly ieer?: Sourced<number>;
  readonly hspf2?: Sourced<number>;
  readonly cop47?: Sourced<number>;
  readonly cop17?: Sourced<number>;
  readonly afue?: Sourced<number>;
  readonly zoning?: Sourced<(typeof SYSTEM_ZONINGS)[number]>;
  readonly economizer?: Sourced<(typeof ECONOMIZER_TYPES)[number]>;
  readonly highLimit?: Sourced<HighLimitType>;
  readonly highLimitF?: Sourced<number>;
  readonly highLimitBtuLb?: Sourced<number>;
  readonly relief?: Sourced<(typeof ECONOMIZER_RELIEFS)[number]>;
  readonly faultDetection?: Sourced<boolean>;
  readonly modulatingOutdoorDamper?: Sourced<boolean>;
  readonly demandControlVentilation?: Sourced<boolean>;
  readonly energyRecoveryRatioPct?: Sourced<number>;
  readonly exhaustCfm?: Sourced<number>;
  readonly outdoorDamperMotorized?: Sourced<boolean>;
  readonly outdoorDamperLeakage?: Sourced<number>;
  readonly exhaustDamperMotorized?: Sourced<boolean>;
  readonly exhaustDamperLeakage?: Sourced<number>;
  readonly exhaustDamperMinIn?: Sourced<number>;
  readonly fanMotorHp?: Sourced<number>;
  readonly fanBhp?: Sourced<number>;
  readonly fanPressureAdjustmentHp?: Sourced<number>;
  readonly fanVolumeControl?: Sourced<(typeof FAN_VOLUME_CONTROLS)[number]>;
  readonly fanLowSpeedPct?: Sourced<number>;
  readonly fanLowPowerPct?: Sourced<number>;
  readonly automaticStart?: Sourced<boolean>;
  readonly setbackControl?: Sourced<boolean>;
  readonly supplementalHeatLockout?: Sourced<boolean>;
  readonly exceptions: readonly EnergyCodeExceptionId[];
  /** Values that can't be read, in words. They count as not stated. */
  readonly issues: readonly string[];
}

export interface EnergyCodeDataInput {
  readonly def: PartTypeDefinition;
  readonly values?: Readonly<Record<string, ParamValue>>;
  readonly sections?: readonly PartSection[];
  /** Values given for this check by parameter name. They win over the product's. */
  readonly given?: Readonly<Record<string, ParamValue>>;
}

/** The unit's published net cooling capacity. Nominal tons are not a rating. */
function ratedCooling(input: EnergyCodeDataInput, numberOf: (name: string) => Sourced<number> | undefined): RatedCooling {
  for (const [name, factor] of [[HVAC_RATING_PARAMS.coolingCapacityBtuh, 1], ["cooling_btuh", 1], ["cooling_mbh", 1000], ["cooling_kw", convert(1, "kW", "Btu/h")]] as const) {
    const v = numberOf(name);
    if (v && v.value > 0) return { kind: "rated", btuh: Math.round(v.value * factor * 10) / 10, from: v.from };
  }
  const { tables, issues } = readCoolingCapacityTables({ def: input.def, values: input.values ?? {} });
  if (tables) {
    const top = topCoolingStage(tables);
    const point = { airflowCfm: top.airflowCfm, ...DX_RATING_POINT };
    const reading = coolingCapacityAt(top, point);
    if (!reading.ok) return { kind: "unknown", reason: `the capacity table doesn't reach the rating point (${reading.reason}). State the rated net capacity (cooling_capacity_btuh)` };
    const from = `${tables.source}, stage ${top.stage} at 80/67 °F entering, 95 °F outdoor`;
    if (top.basis === "gross") return { kind: "gross_only", grossBtuh: Math.round(reading.grossTotalBtuh * 10) / 10, from, reason: "the capacity table is gross, before the fan's heat. State the rated net capacity (cooling_capacity_btuh)" };
    // The table's own published net number at this point.
    const fanW = top.fan ? evaluatePerformanceCurve(top.fan, top.airflowCfm) : null;
    if (fanW === null) return { kind: "unknown", reason: "the capacity table has no fan power at its rated airflow. State the rated net capacity (cooling_capacity_btuh)" };
    const fanBtuh = convert(fanW, "W", "Btu/h");
    return { kind: "rated", btuh: Math.round((reading.grossTotalBtuh - fanBtuh) * 10) / 10, from };
  }
  if (issues[0]) return { kind: "unknown", reason: `the capacity table can't be read: ${issues[0]}` };
  const tons = numberOf("cooling_tons") ?? numberOf("rated_cooling_tons");
  return { kind: "unknown", reason: tons ? `only ${tons.value} nominal tons are stated. A nominal size isn't the rated capacity: state cooling_capacity_btuh` : "no rated cooling capacity is stated (cooling_capacity_btuh)" };
}

/** Everything the energy-code check takes from one unit. */
export function readEnergyCodeUnitData(input: EnergyCodeDataInput): EnergyCodeUnitData {
  const issues: string[] = [];
  const values = input.values ?? {};
  const raw = (name: string): Sourced<ParamValue> | undefined => {
    const given = input.given?.[name];
    if (given !== undefined) return { value: given, from: `${name}, given for this check` };
    const own = paramValue(input.def, values, name);
    if (own !== undefined) return { value: own, from: name };
    for (const s of input.sections ?? []) {
      const v = s.params?.[name];
      if (v !== undefined) return { value: v as ParamValue, from: `${s.name || s.role} section ${name}` };
    }
    return undefined;
  };
  const typed = <T extends ParamValue>(name: string): Sourced<T> | undefined => {
    const v = raw(name);
    const def = ENERGY_CODE_INPUT_DEFS.find((d) => d.name === name);
    if (!v || !def || v.value === "") return undefined;
    const issue = energyCodeValueIssue(def, v.value);
    if (issue) return void issues.push(`${issue}, not ${JSON.stringify(v.value)}`);
    return v as Sourced<T>;
  };
  /** The economizer a value states, else the one the unit's sections show the energy model. The two must agree. */
  const economizer = (): Sourced<(typeof ECONOMIZER_TYPES)[number]> | undefined => {
    const v = raw(P.economizer);
    const stated = typeof v?.value === "boolean" ? { value: v.value ? "air" as const : "none" as const, from: v.from } : typed<(typeof ECONOMIZER_TYPES)[number]>(P.economizer);
    if (input.given?.[P.economizer] !== undefined) return stated;
    const shown = sectionEconomizer(unitSections(input.def));
    if (shown === undefined) return stated;
    if (!stated) return { value: shown ? "air" : "none", from: "outdoor air section" };
    if (shown ? stated.value === "air" : stated.value !== "air") return stated;
    return void issues.push(`economizer is "${stated.value}" (${stated.from}), but the unit's sections show ${shown ? "an air economizer" : "no air economizer"}`);
  };
  const numberOf = (name: string): Sourced<number> | undefined => {
    const v = raw(name);
    return typeof v?.value === "number" && Number.isFinite(v.value) ? { value: v.value, from: v.from } : undefined;
  };
  const firstOf = (names: readonly string[]): Sourced<number> | undefined => {
    for (const n of names) {
      const v = numberOf(n);
      if (v && v.value >= 0) return v;
    }
    return undefined;
  };
  const exceptions: EnergyCodeExceptionId[] = [];
  for (const id of (typed<string>(P.exceptions)?.value ?? "").split(/[\s,;]+/).filter(Boolean)) {
    if (isException(id)) exceptions.push(id);
    else issues.push(`"${id}" isn't an exception this check knows`);
  }
  // The heating type only when a value states it: a word in the type's name isn't product data.
  const givenHeating = input.given?.[HVAC_RATING_PARAMS.heatingType];
  const heating = typeof givenHeating === "string" && (HVAC_HEATING_TYPES as readonly string[]).includes(givenHeating)
    ? { value: givenHeating as HvacHeatingType, from: "heating_type, given for this check" }
    : readHeatingType({ def: input.def, values, sections: input.sections ?? [] });
  const heatingType = heating?.from === "part type name" ? undefined : heating;
  const heatingBtuh = numberOf(HVAC_RATING_PARAMS.heatingCapacityBtuh) ?? scaled(numberOf("heating_mbh"), 1000);
  const data = {
    heatingType,
    equipmentClass: typed<HvacEquipmentClass>(P.equipmentClass),
    heatingBtuh,
    supplementalHeatKw: firstOf([HVAC_RATING_PARAMS.supplementalHeatKw, "strip_heat_kw"]),
    supplyCfm: firstOf([HVAC_RATING_PARAMS.airflowCfm, "supply_cfm", "design_airflow_cfm", "airflow_cfm", "airflow"]),
    outdoorCfm: firstOf([HVAC_RATING_PARAMS.outdoorAirCfm, "oa_cfm", "outdoor_air_cfm"]),
    seer2: typed<number>(HVAC_RATING_PARAMS.seer2),
    eer: typed<number>(HVAC_RATING_PARAMS.eer),
    ieer: typed<number>(P.ieer),
    hspf2: typed<number>(HVAC_RATING_PARAMS.hspf2),
    cop47: typed<number>(HVAC_RATING_PARAMS.cop47),
    cop17: typed<number>(P.cop17),
    afue: typed<number>(HVAC_RATING_PARAMS.afue),
    zoning: typed<(typeof SYSTEM_ZONINGS)[number]>(P.zoning),
    economizer: economizer(),
    highLimit: typed<HighLimitType>(P.economizerHighLimit),
    highLimitF: typed<number>(P.economizerHighLimitF),
    highLimitBtuLb: typed<number>(P.economizerHighLimitBtuLb),
    relief: typed<(typeof ECONOMIZER_RELIEFS)[number]>(P.economizerRelief),
    faultDetection: typed<boolean>(P.economizerFaultDetection),
    modulatingOutdoorDamper: typed<boolean>(P.modulatingOutdoorDamper),
    demandControlVentilation: typed<boolean>(P.demandControlVentilation),
    energyRecoveryRatioPct: typed<number>(P.energyRecoveryRatioPct),
    exhaustCfm: typed<number>(P.exhaustAirCfm),
    outdoorDamperMotorized: typed<boolean>(P.outdoorDamperMotorized),
    outdoorDamperLeakage: typed<number>(P.outdoorDamperLeakage),
    exhaustDamperMotorized: typed<boolean>(P.exhaustDamperMotorized),
    exhaustDamperLeakage: typed<number>(P.exhaustDamperLeakage),
    exhaustDamperMinIn: typed<number>(P.exhaustDamperMinIn),
    fanMotorHp: typed<number>(P.fanMotorHp),
    fanBhp: typed<number>(P.fanBhp),
    fanPressureAdjustmentHp: typed<number>(P.fanPressureAdjustmentHp),
    fanVolumeControl: typed<(typeof FAN_VOLUME_CONTROLS)[number]>(P.fanVolumeControl),
    fanLowSpeedPct: typed<number>(P.fanLowSpeedPct),
    fanLowPowerPct: typed<number>(P.fanLowPowerPct),
    automaticStart: typed<boolean>(P.automaticStart),
    setbackControl: typed<boolean>(P.setbackControl),
    supplementalHeatLockout: typed<boolean>(P.supplementalHeatLockout),
  };
  return { ...(Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as Partial<typeof data>), cooling: ratedCooling(input, numberOf), exceptions, issues } as EnergyCodeUnitData;
}

function scaled(v: Sourced<number> | undefined, factor: number): Sourced<number> | undefined {
  return v && { value: v.value * factor, from: v.from };
}
