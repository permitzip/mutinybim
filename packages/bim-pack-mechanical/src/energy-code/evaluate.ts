// SPDX-License-Identifier: Apache-2.0

import {
  economizerEfficiencyException,
  ENERGY_CODE_EXCEPTIONS,
  energyRecoveryCellMisprinted,
  energyRecoveryLimit,
  gravityDamperZone,
  highLimitShutoff,
  IECC_2021_DAMPERS,
  IECC_2021_DCV,
  IECC_2021_ECONOMIZER,
  IECC_2021_ENERGY_RECOVERY_RATIO_PCT,
  IECC_2021_FANS,
  minimumCoolingEfficiency,
  minimumHeatingEfficiency,
  SMALL_UNIT_BELOW_BTUH,
  type EfficiencyMetric,
  type EfficiencyRequirement,
  type EnergyCodeExceptionId,
  type EnergyCodeUnitData,
  type IeccClimateZone,
  type Sourced,
  type VentilationHours,
} from "@permitzip/bim-pack-thermal";

/**
 * One cooling unit against IECC 2021 Section C403. Pure: facts in, one answer
 * per provision out. The calc, the script kit, the check rule and the printed
 * tables all read this result.
 *
 * Two questions are kept apart. `requirement` is whether the code asks for the
 * provision on this unit; `provided` is whether the product states it. Either
 * can be unknown, and an unknown always says what is missing. An exception
 * counts only when it is stated on the unit or its own numbers show it.
 */
export const ENERGY_CODE_CHECKS = [
  "minimum_cooling_efficiency",
  "minimum_heating_efficiency",
  "economizer",
  "economizer_high_limit",
  "economizer_relief",
  "economizer_fault_detection",
  "demand_control_ventilation",
  "energy_recovery",
  "outdoor_damper",
  "exhaust_damper",
  "fan_power",
  "fan_control",
  "setback",
  "automatic_start",
  "electric_heat",
] as const;
export type EnergyCodeCheckId = (typeof ENERGY_CODE_CHECKS)[number];

export const ENERGY_CODE_CHECK_LABELS: Readonly<Record<EnergyCodeCheckId, string>> = {
  minimum_cooling_efficiency: "Minimum cooling efficiency",
  minimum_heating_efficiency: "Minimum heating efficiency",
  economizer: "Air economizer",
  economizer_high_limit: "Economizer high-limit shutoff",
  economizer_relief: "Economizer relief air",
  economizer_fault_detection: "Economizer fault detection",
  demand_control_ventilation: "Demand control ventilation",
  energy_recovery: "Energy recovery",
  outdoor_damper: "Outdoor air damper leakage",
  exhaust_damper: "Exhaust and relief damper leakage",
  fan_power: "Fan power limit",
  fan_control: "Supply fan speed control",
  setback: "Off-hour setback",
  automatic_start: "Automatic (optimum) start",
  electric_heat: "Electric resistance heat",
};

export type Requirement = "required" | "not_required" | "unknown";
export type Provided = "yes" | "no" | "unknown";

export interface EnergyCodeCheck {
  readonly id: EnergyCodeCheckId;
  readonly label: string;
  readonly requirement: Requirement;
  /** Whether the selected product provides it. `unknown` when the product data doesn't say. */
  readonly provided: Provided;
  readonly section: string;
  /** The values the answer used, with where each came from. */
  readonly input: string;
  readonly reason: string;
}

/** A room the unit serves, for the dense-space part of demand control ventilation. */
export interface ServedSpace {
  readonly name: string;
  readonly areaFt2: number | null;
  /** People per 1,000 ft² for the room's use (IMC Table 403.3.1.1). */
  readonly peoplePer1000Ft2: number | null;
}

export interface EnergyCodeProject {
  /** Null when the project hasn't stated its zone. `zoneNote` says why or where it came from. */
  readonly climateZone: IeccClimateZone | null;
  readonly zoneNote: string;
  readonly groupR: boolean;
  readonly storiesAboveGrade?: number;
  readonly ventilationHours?: VentilationHours;
}

export interface EnergyCodeUnitInput {
  readonly data: EnergyCodeUnitData;
  /** Rooms the model has on this unit, or null when it has none. */
  readonly spaces: readonly ServedSpace[] | null;
}

const n0 = (v: number): string => Math.round(v).toLocaleString("en-US");
const n2 = (v: number): string => String(Math.round(v * 100) / 100);
const btuh = (v: number): string => `${n0(v)} Btu/h`;
const cfm = (v: number): string => `${n0(v)} cfm`;
const named = (what: string, v: Sourced<unknown> | undefined, text: (v: never) => string = String): string => (v ? `${what} ${text(v.value as never)} (${v.from})` : `${what} not stated`);
const words = (v: string): string => v.replaceAll("_", " ");
/** Tolerance for a limit worked out by multiplying; a printed threshold is compared exactly. */
const within = (v: number, limit: number): boolean => v <= limit + 1e-9;

/** A capacity against a threshold. A gross reading only settles "below": the net rating is lower still. */
function atLeast(data: EnergyCodeUnitData, threshold: number): boolean | null {
  const c = data.cooling;
  if (c.kind === "rated") return c.btuh >= threshold;
  if (c.kind === "gross_only" && c.grossBtuh < threshold) return false;
  return null;
}
function coolingText(data: EnergyCodeUnitData): string {
  const c = data.cooling;
  return c.kind === "rated" ? `rated cooling ${btuh(c.btuh)} (${c.from})` : c.kind === "gross_only" ? `gross cooling ${btuh(c.grossBtuh)} (${c.from})` : "rated cooling capacity not stated";
}
const whyNoCooling = (data: EnergyCodeUnitData): string => (data.cooling.kind === "rated" ? "" : `${capital(data.cooling.reason)}.`);
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const claimed = (data: EnergyCodeUnitData, check: string): EnergyCodeExceptionId | undefined => data.exceptions.find((e) => e.startsWith(`${check}:`));
const claimText = (id: EnergyCodeExceptionId): string => `Exception claimed on the unit: ${ENERGY_CODE_EXCEPTIONS[id]}. Confirm it applies.`;
const stated = (v: Sourced<boolean> | undefined): Provided => (v === undefined ? "unknown" : v.value ? "yes" : "no");

type Answer = Omit<EnergyCodeCheck, "id" | "label">;

/** Every provision for one unit, in `ENERGY_CODE_CHECKS` order. */
export function evaluateEnergyCode(unit: EnergyCodeUnitInput, project: EnergyCodeProject): readonly EnergyCodeCheck[] {
  const { data } = unit;
  const economizer = checkEconomizer(data, project);
  // Relief, high limit and fault detection follow an air economizer that is required or fitted.
  const followsAir: Requirement = data.economizer?.value === "air" || economizer.requirement === "required" ? (data.economizer?.value === "water" ? "not_required" : "required") : economizer.requirement;
  const answers: Readonly<Record<EnergyCodeCheckId, Answer>> = {
    minimum_cooling_efficiency: checkCoolingEfficiency(data),
    minimum_heating_efficiency: checkHeatingEfficiency(data),
    economizer,
    economizer_high_limit: checkHighLimit(data, project, followsAir, economizer),
    economizer_relief: checkRelief(data, followsAir, economizer),
    economizer_fault_detection: checkFaultDetection(data, followsAir, economizer),
    demand_control_ventilation: checkDemandControl(unit, economizer),
    energy_recovery: checkEnergyRecovery(data, project),
    outdoor_damper: checkOutdoorDamper(data),
    exhaust_damper: checkExhaustDamper(data, project, followsAir),
    fan_power: checkFanPower(data),
    fan_control: checkFanControl(data),
    setback: checkOffHours(data, data.setbackControl, "C403.4.2, C403.4.2.1 and C403.4.2.2", "setback control", "Each zone needs setback to 55 °F heating and 85 °F cooling, on a time clock or programmable control with seven daily schedules."),
    automatic_start: checkOffHours(data, data.automaticStart, "C403.4.2.3", "automatic start", "Each HVAC system needs controls that adjust its daily start time. The code calls this automatic start; it has no capacity limit below which it drops out."),
    electric_heat: checkElectricHeat(data),
  };
  return ENERGY_CODE_CHECKS.map((id) => ({ id, label: ENERGY_CODE_CHECK_LABELS[id], ...answers[id] }));
}

// ---------------------------------------------------------------- economizers

function checkEconomizer(data: EnergyCodeUnitData, project: EnergyCodeProject): Answer {
  const threshold = project.groupR ? IECC_2021_ECONOMIZER.groupRFanSystemBtuh : IECC_2021_ECONOMIZER.fanSystemBtuh;
  const provided: Provided = data.economizer === undefined ? "unknown" : data.economizer.value === "none" ? "no" : "yes";
  const input = `${coolingText(data)}; ${project.zoneNote}; ${named("economizer", data.economizer)}`;
  const answer = (requirement: Requirement, reason: string, section = "C403.5"): Answer => ({ requirement, provided, section, input, reason });
  const limit = `${btuh(threshold)} for one fan system ${project.groupR ? "in" : "outside"} Group R`;
  const reached = atLeast(data, threshold);
  if (reached === false) return answer("not_required", `Below ${limit}. The building's total cooling without economizers is limited too: see the building result.`);
  const claim = claimed(data, "economizer");
  if (claim) return answer("not_required", claimText(claim));
  if (project.climateZone && IECC_2021_ECONOMIZER.exemptZones.has(project.climateZone)) return answer("not_required", `Exception 1: fan systems without chilled water in climate zone ${project.climateZone}.`, "C403.5 exception 1");
  if (reached === null) return answer("unknown", `${whyNoCooling(data)} The limit is ${limit}.`);
  if (!project.climateZone) return answer("unknown", `At or above ${limit}, but climate zones 0A, 0B, 1A and 1B are excepted. ${project.zoneNote}.`);
  const better = economizerEfficiencyException(project.climateZone);
  if (better !== undefined && data.cooling.kind === "rated") {
    const need = coolingMinimum(data, data.cooling.btuh);
    // Part-load rating when the table has one, else the full-load one.
    const metric = typeof need === "string" ? undefined : need.minimums[need.minimums.length - 1];
    const have = metric && ratingOf(data, metric.metric);
    if (metric && have && have.value + 1e-9 >= metric.min * (1 + better)) {
      return answer("not_required", `Exception 5: ${metric.metric} ${n2(have.value)} is at least ${Math.round(better * 100)}% above the minimum ${n2(metric.min)}. The table says EER or IPLV; confirm the rating the reviewer accepts.`, "C403.5 exception 5, Table C403.5(2)");
    }
  }
  return answer("required", `At or above ${limit}, climate zone ${project.climateZone}. No exception is stated.`);
}

function followText(requirement: Requirement, data: EnergyCodeUnitData, economizer: Answer): string {
  if (requirement === "not_required") return data.economizer?.value === "water" ? "The unit uses a water economizer." : "No air economizer is required or fitted.";
  if (requirement === "unknown") return `Follows the economizer, which is unknown: ${economizer.reason}`;
  return "";
}

function checkHighLimit(data: EnergyCodeUnitData, project: EnergyCodeProject, requirement: Requirement, economizer: Answer): Answer {
  const input = `${named("high-limit control", data.highLimit, words)}; ${named("dry-bulb setting", data.highLimitF, (v: number) => `${n2(v)} °F`)}; ${project.zoneNote}`;
  const answer = (provided: Provided, reason: string): Answer => ({ requirement, provided, section: "C403.5.3.3, Table C403.5.3.3", input, reason });
  if (requirement !== "required") return answer("unknown", followText(requirement, data, economizer));
  if (!data.highLimit) return answer("unknown", "State the high-limit control type and its settings.");
  const type = data.highLimit.value;
  if (!project.climateZone) return answer("unknown", `The allowed control and setting depend on the climate zone. ${project.zoneNote}.`);
  const limit = highLimitShutoff(project.climateZone, type);
  if (!limit.allowed) return answer("no", `A ${words(type)} control isn't allowed in climate zone ${project.climateZone}.`);
  const parts: string[] = [];
  let missing = false;
  let failed = false;
  const compare = (what: string, setting: Sourced<number> | undefined, max: number, unit: string): void => {
    parts.push(`${what} at or below ${max} ${unit}${setting ? ` (set to ${n2(setting.value)})` : " (setting not stated)"}`);
    if (!setting) missing = true;
    else if (setting.value > max) failed = true;
  };
  if (limit.dryBulbF !== null) compare("dry-bulb shutoff", data.highLimitF, limit.dryBulbF, "°F");
  if (limit.enthalpyBtuLb !== undefined) compare("enthalpy shutoff", data.highLimitBtuLb, limit.enthalpyBtuLb, "Btu/lb");
  if (parts.length === 0) parts.push("shuts off when outdoor air is warmer than return air");
  return answer(failed ? "no" : missing ? "unknown" : "yes", `${capital(words(type))} in climate zone ${project.climateZone}: ${parts.join("; ")}.${limit.enthalpyBtuLb !== undefined ? " Adjust the enthalpy limit for altitude." : ""}`);
}

function checkRelief(data: EnergyCodeUnitData, requirement: Requirement, economizer: Answer): Answer {
  return {
    requirement,
    provided: data.relief === undefined ? "unknown" : data.relief.value === "none" ? "no" : "yes",
    section: "C403.5.3.4",
    input: named("relief", data.relief),
    reason: requirement === "required" ? "An air economizer must be able to relieve the extra outdoor air, with the outlet placed so it isn't drawn back in. Relief capacity isn't checked here." : followText(requirement, data, economizer),
  };
}

function checkFaultDetection(data: EnergyCodeUnitData, requirement: Requirement, economizer: Answer): Answer {
  return {
    requirement,
    provided: stated(data.faultDetection),
    section: "C403.5.5",
    input: named("fault detection", data.faultDetection),
    reason: requirement === "required" ? "Air-cooled unitary direct-expansion units with an air economizer need fault detection and diagnostics." : followText(requirement, data, economizer),
  };
}

// ---------------------------------------------------------------- ventilation

function checkDemandControl({ data, spaces }: EnergyCodeUnitInput, economizer: Answer): Answer {
  const oa = data.outdoorCfm;
  const limits = IECC_2021_DCV;
  const dense = (spaces ?? []).filter((s) => s.areaFt2 !== null && s.peoplePer1000Ft2 !== null && s.areaFt2 > limits.spaceAreaFt2 && s.peoplePer1000Ft2 >= limits.peoplePer1000Ft2);
  const unread = (spaces ?? []).filter((s) => s.areaFt2 === null || (s.areaFt2 > limits.spaceAreaFt2 && s.peoplePer1000Ft2 === null));
  const roomText = spaces === null ? "no rooms on the unit in the model" : dense.length > 0 ? dense.map((s) => `${s.name} ${n0(s.areaFt2 ?? 0)} ft² at ${n0(s.peoplePer1000Ft2 ?? 0)} people/1,000 ft²`).join(", ") : `${spaces.length} room${spaces.length === 1 ? "" : "s"}, ${unread.length > 0 ? `${unread.length} without an area or use density` : "none dense and over 500 ft²"}`;
  const input = `${named("zones served", data.zoning, words)}; ${named("outdoor air", oa, cfm as (v: never) => string)}; ${roomText}`;
  const answer = (requirement: Requirement, reason: string): Answer => ({ requirement, provided: stated(data.demandControlVentilation), section: "C403.7.1", input, reason });

  const claim = claimed(data, "demand_control_ventilation");
  if (claim) return answer("not_required", claimText(claim));
  const erv = data.energyRecoveryRatioPct;
  if (erv && erv.value >= IECC_2021_ENERGY_RECOVERY_RATIO_PCT) return answer("not_required", `Exception 1: energy recovery at ${n2(erv.value)}% enthalpy recovery ratio.`);
  const multi = data.zoning?.value === "multiple_zone";
  if (multi && oa && oa.value < limits.multiZoneExemptBelowCfm) return answer("not_required", `Exception 3: a multiple-zone system under ${cfm(limits.multiZoneExemptBelowCfm)} of outdoor air.`);

  // First trigger: a single-zone system that must have an economizer.
  if (data.zoning?.value === "single_zone" && economizer.requirement === "required") return answer("required", "A single-zone system that must have an economizer.");
  // Second trigger: a dense room on a system with an economizer, a modulating damper or more than 3,000 cfm of outdoor air.
  const systemFacts: readonly (boolean | null)[] = [
    data.economizer ? data.economizer.value === "air" : economizer.requirement === "required" ? true : null,
    data.modulatingOutdoorDamper ? data.modulatingOutdoorDamper.value : null,
    oa ? oa.value > limits.outdoorAirCfm : null,
  ];
  const system = systemFacts.includes(true) ? true : systemFacts.includes(null) ? null : false;
  if (dense.length > 0 && system) return answer("required", `Serves a room over ${limits.spaceAreaFt2} ft² with ${limits.peoplePer1000Ft2} or more people per 1,000 ft², on a system with an economizer, a modulating outdoor damper or more than ${cfm(limits.outdoorAirCfm)} of outdoor air.`);

  const missing: string[] = [];
  if (!data.zoning) missing.push("whether the unit serves one zone or several (system_zoning)");
  if (economizer.requirement === "unknown" && data.zoning?.value !== "multiple_zone") missing.push("whether an economizer is required");
  if (system !== false) {
    if (spaces === null) missing.push("the rooms it serves, with their uses");
    else if (unread.length > 0) missing.push(`the area or use of ${unread.map((s) => s.name).slice(0, 3).join(", ")}`);
    else if (dense.length > 0) missing.push("whether it has an economizer or a modulating outdoor damper, and its outdoor airflow");
  }
  // A unit that needs no economizer is settled without its zoning.
  const open = economizer.requirement === "not_required" ? missing.filter((m) => !m.includes("system_zoning")) : missing;
  if (open.length > 0) return answer("unknown", `Not known: ${open.join("; ")}.`);
  return answer("not_required", dense.length > 0 ? `Serves a dense room, but the system has no economizer or modulating outdoor damper and ${cfm(limits.outdoorAirCfm)} or less of outdoor air.` : `Not a single-zone system that must have an economizer, and ${system === false ? "the system has no economizer or modulating damper, with 3,000 cfm or less of outdoor air" : "no room it serves is both over 500 ft² and dense"}.`);
}

function checkEnergyRecovery(data: EnergyCodeUnitData, project: EnergyCodeProject): Answer {
  const supply = data.supplyCfm;
  const oa = data.outdoorCfm;
  const ratio = data.energyRecoveryRatioPct;
  const hoursText = project.ventilationHours === undefined ? "ventilation hours not stated" : project.ventilationHours === "under_8000" ? "under 8,000 h/yr of ventilation" : "8,000 h/yr or more of ventilation";
  const pct = supply && oa && supply.value > 0 ? (oa.value / supply.value) * 100 : null;
  const input = `${named("supply", supply, cfm as (v: never) => string)}; ${named("outdoor air", oa, cfm as (v: never) => string)}${pct === null ? "" : `; ${n2(pct)}% outdoor air`}; ${project.zoneNote}; ${hoursText}; ${named("enthalpy recovery ratio", ratio, (v: number) => `${n2(v)}%`)}`;
  const provided: Provided = ratio === undefined ? "unknown" : ratio.value >= IECC_2021_ENERGY_RECOVERY_RATIO_PCT ? "yes" : "no";
  const answer = (requirement: Requirement, reason: string): Answer => ({ requirement, provided, section: "C403.7.4.2, Tables C403.7.4.2(1) and (2)", input, reason });
  const claim = claimed(data, "energy_recovery");
  if (claim) return answer("not_required", claimText(claim));
  if (oa?.value === 0) return answer("not_required", "The unit brings in no outdoor air.");
  if (pct === null || !supply || !oa) return answer("unknown", `State the design ${[!supply || supply.value === 0 ? "supply airflow" : null, !oa ? "outdoor airflow" : null].filter(Boolean).join(" and ")}.`);
  if (oa.value > supply.value) return answer("unknown", "The outdoor airflow is more than the supply airflow. Check both.");
  if (pct < 10) return answer("not_required", "Under 10% outdoor air at full design airflow, below both tables.");
  const zone = project.climateZone;
  if (!zone) return answer("unknown", `The airflow limit depends on the climate zone. ${project.zoneNote}.`);
  const read = (hours: VentilationHours): { readonly needed: boolean; readonly text: string } => {
    const limit = energyRecoveryLimit(zone, pct, hours);
    const which = hours === "under_8000" ? "Table (1), under 8,000 h/yr" : "Table (2), 8,000 h/yr or more";
    if (!limit) return { needed: false, text: `${which}: not required in climate zone ${zone} at ${n2(pct)}% outdoor air` };
    return { needed: limit.inclusive ? supply.value >= limit.cfm : supply.value > limit.cfm, text: `${which}: required ${limit.inclusive ? "at or above" : "above"} ${cfm(limit.cfm)} of supply air in climate zone ${zone}${energyRecoveryCellMisprinted(zone, pct, hours) ? ' (printed "26,5000"; read as 26,500, confirm it)' : ""}` };
  };
  const ratioText = `The recovery ratio must be at least ${IECC_2021_ENERGY_RECOVERY_RATIO_PCT}%`;
  if (project.ventilationHours) {
    const r = read(project.ventilationHours);
    return answer(r.needed ? "required" : "not_required", `${r.text}.${r.needed ? ` ${ratioText}, with bypass or controls for the economizer.` : ""}`);
  }
  const [short, long] = [read("under_8000"), read("8000_or_more")];
  if (short.needed !== long.needed) return answer("unknown", `The hours of ventilation decide it. ${short.text}; ${long.text}.`);
  return answer(short.needed ? "required" : "not_required", `Same answer at any operating hours. ${short.text}; ${long.text}.${short.needed ? ` ${ratioText}.` : ""}`);
}

// ---------------------------------------------------------------- dampers

function leakage(motorized: Sourced<boolean> | undefined, rate: Sourced<number> | undefined): string {
  return `${motorized ? (motorized.value ? "motorized" : "gravity") : "motorized or gravity not stated"}; ${named("leakage", rate, (v: number) => `${n2(v)} cfm/ft² at 1 in. w.g.`)}`;
}

function checkOutdoorDamper(data: EnergyCodeUnitData): Answer {
  const input = `${named("outdoor air", data.outdoorCfm, cfm as (v: never) => string)}; ${leakage(data.outdoorDamperMotorized, data.outdoorDamperLeakage)}`;
  const section = "C403.7.7";
  if (data.outdoorCfm?.value === 0 && data.economizer?.value !== "air") return { requirement: "not_required", provided: "unknown", section, input, reason: "The unit brings in no outdoor air." };
  if (!data.outdoorCfm && data.economizer?.value !== "air") return { requirement: "unknown", provided: "unknown", section, input, reason: "State the design outdoor airflow (0 if the unit has no outdoor air intake)." };
  const max = IECC_2021_DAMPERS.motorizedCfmFt2;
  const [motorized, rate] = [data.outdoorDamperMotorized?.value, data.outdoorDamperLeakage?.value];
  const provided: Provided = motorized === false || (rate !== undefined && rate > max) ? "no" : motorized && rate !== undefined ? "yes" : "unknown";
  return { requirement: "required", provided, section, input, reason: `An outdoor air intake needs a Class I motorized damper leaking no more than ${max} cfm/ft² at 1 in. w.g., labeled to AMCA 500D, that closes when the spaces aren't in use.` };
}

function checkExhaustDamper(data: EnergyCodeUnitData, project: EnergyCodeProject, followsAir: Requirement): Answer {
  const { motorizedCfmFt2, gravityCfmFt2, smallGravityCfmFt2, smallBelowIn, gravityBelowStories, gravityExhaustCfm } = IECC_2021_DAMPERS;
  const input = `${named("exhaust or relief", data.exhaustCfm, cfm as (v: never) => string)}; ${leakage(data.exhaustDamperMotorized, data.exhaustDamperLeakage)}; ${project.storiesAboveGrade === undefined ? "stories above grade not stated" : `${project.storiesAboveGrade} stories above grade`}`;
  const section = "C403.7.7 and its exception";
  const relief = data.relief && data.relief.value !== "none";
  const requirement: Requirement = (data.exhaustCfm?.value ?? 0) > 0 || relief || followsAir === "required" ? "required" : data.exhaustCfm?.value === 0 && followsAir === "not_required" ? "not_required" : "unknown";
  const answer = (provided: Provided, reason: string): Answer => ({ requirement, provided, section, input, reason });
  if (requirement === "not_required") return answer("unknown", "The unit has no exhaust or relief opening.");
  if (requirement === "unknown") return answer("unknown", "State the unit's exhaust or relief airflow (0 if it has no such opening).");
  const rate = data.exhaustDamperLeakage?.value;
  if (data.exhaustDamperMotorized === undefined) return answer("unknown", `State whether the damper is motorized (${motorizedCfmFt2} cfm/ft² or less) or gravity, and its leakage.`);
  if (data.exhaustDamperMotorized.value) return answer(rate === undefined ? "unknown" : rate <= motorizedCfmFt2 ? "yes" : "no", `A motorized damper may leak ${motorizedCfmFt2} cfm/ft² at 1 in. w.g.`);
  const facts = [
    project.storiesAboveGrade === undefined ? null : project.storiesAboveGrade < gravityBelowStories,
    project.climateZone ? gravityDamperZone(project.climateZone) : null,
    data.exhaustCfm ? data.exhaustCfm.value <= gravityExhaustCfm : null,
  ];
  const allowedWhen = `under ${gravityBelowStories} stories above grade, in climate zones 0 to 3, or at ${gravityExhaustCfm} cfm or less`;
  if (!facts.includes(true)) return facts.includes(null) ? answer("unknown", `A gravity damper is allowed only ${allowedWhen}. State the stories, climate zone and airflow.`) : answer("no", `A gravity damper is allowed only ${allowedWhen}.`);
  const size = data.exhaustDamperMinIn?.value;
  const text = `A gravity damper is allowed here and may leak ${gravityCfmFt2} cfm/ft² at 1 in. w.g., or ${smallGravityCfmFt2} when either dimension is under ${smallBelowIn} in.`;
  if (rate === undefined) return answer("unknown", text);
  if (rate <= gravityCfmFt2) return answer("yes", text);
  if (rate > smallGravityCfmFt2) return answer("no", text);
  return size === undefined ? answer("unknown", `${text} State the smaller dimension.`) : answer(size < smallBelowIn ? "yes" : "no", text);
}

// ---------------------------------------------------------------- fans

function checkFanPower(data: EnergyCodeUnitData): Answer {
  const f = IECC_2021_FANS;
  const [hp, bhp, supply] = [data.fanMotorHp, data.fanBhp, data.supplyCfm];
  const hpText = (v: number): string => `${n2(v)} hp`;
  const input = `${named("fan system motors", hp, hpText as (v: never) => string)}; ${named("brake horsepower", bhp, hpText as (v: never) => string)}; ${named("supply", supply, cfm as (v: never) => string)}; ${named("fan control", data.fanVolumeControl, words)}`;
  const section = "C403.8.1, Table C403.8.1(1)";
  if (!hp) return { requirement: "unknown", provided: "unknown", section, input, reason: `State the motor nameplate of every fan in the system (supply, return, relief, exhaust and terminal). The limit applies above ${f.appliesAboveHp} hp.` };
  if (hp.value <= f.appliesAboveHp) return { requirement: "not_required", provided: "unknown", section, input, reason: `${f.appliesAboveHp} hp or less of fan system motors.` };
  if (!supply || supply.value === 0) return { requirement: "required", provided: "unknown", section, input, reason: "Over 5 hp of fan system motors. State the design supply airflow to work out the limit." };
  const control = data.fanVolumeControl?.value;
  const hospital = data.exceptions.includes("fan_power:pressure_relationship");
  // Single-zone variable volume takes the constant volume limit.
  const variable = control === "multiple_zone_variable" || hospital ? true : control === undefined ? null : false;
  const limitsFor = (v: boolean): { readonly hp: number; readonly bhp: number } => ({ hp: supply.value * (v ? f.variable : f.constant).nameplateHpPerCfm, bhp: supply.value * (v ? f.variable : f.constant).bhpPerCfm });
  // Without a stated adjustment take the table's deduction for the unit's heat, and no credit.
  const heat = data.heatingType?.value;
  const deduction = heat === undefined || heat === "none" ? f.noCentralHeatInWc : heat === "electric_resistance" ? f.electricResistanceHeatInWc : 0;
  const adjustment = data.fanPressureAdjustmentHp?.value ?? -(deduction * supply.value) / f.adjustmentDivisor;
  const judge = (v: boolean): Provided => {
    const l = limitsFor(v);
    if (within(hp.value, l.hp)) return "yes";
    if (bhp && within(bhp.value, l.bhp + adjustment)) return "yes";
    // Credits not stated could still raise the brake horsepower limit.
    return bhp && data.fanPressureAdjustmentHp ? "no" : "unknown";
  };
  const describe = (v: boolean): string => {
    const l = limitsFor(v);
    return `${v ? "variable" : "constant"} volume: ${n2(l.hp)} hp nameplate, or ${n2(l.bhp + adjustment)} bhp${data.fanPressureAdjustmentHp ? ` with the ${n2(adjustment)} bhp adjustment` : adjustment < 0 ? ` after a ${n2(-adjustment)} bhp deduction` : " before any pressure credit"}`;
  };
  if (variable === null) {
    const [cv, vav] = [judge(false), judge(true)];
    return { requirement: "required", provided: cv === "yes" ? "yes" : vav === "no" ? "no" : "unknown", section, input, reason: `Over 5 hp. Limits: ${describe(false)}; ${describe(true)}. State the fan volume control.` };
  }
  const provided = judge(variable);
  return { requirement: "required", provided, section: hospital ? `${section}, exception 1` : section, input, reason: `Over 5 hp. Limit, ${describe(variable)}. Either one passes.${provided === "unknown" ? ` State ${bhp ? "the pressure adjustment (fan_pressure_adjustment_hp) with any credits" : "the fan brake horsepower"}.` : ""}` };
}

function checkFanControl(data: EnergyCodeUnitData): Answer {
  const f = IECC_2021_FANS;
  const input = `${coolingText(data)}; ${named("low speed", data.fanLowSpeedPct, (v: number) => `${n2(v)}%`)}; ${named("power at low speed", data.fanLowPowerPct, (v: number) => `${n2(v)}%`)}`;
  const reached = atLeast(data, f.controlFromBtuh);
  const [speed, power] = [data.fanLowSpeedPct?.value, data.fanLowPowerPct?.value];
  const provided: Provided = (speed !== undefined && speed > f.stagedLowSpeedPct) || (power !== undefined && power > f.stagedLowPowerPct) ? "no" : speed !== undefined && power !== undefined ? "yes" : "unknown";
  const answer = (requirement: Requirement, reason: string): Answer => ({ requirement, provided, section: "C403.8.6.1, Table C403.8.6.1", input, reason });
  if (reached === false) return answer("not_required", `Direct-expansion cooling below ${btuh(f.controlFromBtuh)}.`);
  if (reached === null) return answer("unknown", `${whyNoCooling(data)} The limit is ${btuh(f.controlFromBtuh)}.`);
  return answer("required", `Direct-expansion cooling at or above ${btuh(f.controlFromBtuh)}: a fan with two or more stages, low speed at ${f.stagedLowSpeedPct}% or less using ${f.stagedLowPowerPct}% power or less. A unit that modulates to supply air temperature has a tighter limit (50% speed, 30% power): check it by hand.`);
}

// ---------------------------------------------------------------- efficiency

function ratingOf(data: EnergyCodeUnitData, metric: EfficiencyMetric): Sourced<number> | undefined {
  switch (metric) {
    case "SEER2": return data.seer2;
    case "EER": return data.eer;
    case "IEER": return data.ieer;
    case "HSPF2": return data.hspf2;
    case "COP47": return data.cop47;
    case "COP17": return data.cop17;
  }
}

/** The cooling minimum, or the words for what is missing. */
function coolingMinimum(data: EnergyCodeUnitData, capacity: number): EfficiencyRequirement | string {
  const cls = data.equipmentClass?.value;
  if (!cls) return "State the equipment class (equipment_class): split or packaged, air conditioner or heat pump";
  const byHeat = capacity >= SMALL_UNIT_BELOW_BTUH && cls !== "ptac" && cls !== "pthp" && cls !== "other";
  if (byHeat && !data.heatingType) return "State the heating type (heating_type): the minimum is higher with electric or no heat";
  const heat = data.heatingType?.value;
  const table = minimumCoolingEfficiency(cls, capacity, heat === "electric_resistance" || heat === "none" || heat === "heat_pump");
  return table ?? `This check doesn't hold the C403.3.2 row for the class "${words(cls)}". Look it up`;
}

function compareRatings(data: EnergyCodeUnitData, need: EfficiencyRequirement): { readonly provided: Provided; readonly input: string; readonly text: string } {
  const rows = need.minimums.map((m) => ({ m, have: ratingOf(data, m.metric) }));
  const low = rows.filter((r) => r.have && r.have.value + 1e-9 < r.m.min);
  const missing = rows.filter((r) => !r.have);
  return {
    provided: low.length > 0 ? "no" : missing.length > 0 ? "unknown" : "yes",
    input: rows.map((r) => named(r.m.metric, r.have, ((v: number) => n2(v)) as (v: never) => string)).join("; "),
    text: `Minimum ${need.minimums.map((m) => `${n2(m.min)} ${m.metric}`).join(" and ")}, equipment made from January 1, 2023.${missing.length > 0 ? ` State ${missing.map((r) => r.m.metric).join(" and ")}.` : ""}`,
  };
}

function checkCoolingEfficiency(data: EnergyCodeUnitData): Answer {
  const base = `${coolingText(data)}; ${named("class", data.equipmentClass, words)}; ${named("heat", data.heatingType, words)}`;
  if (data.cooling.kind !== "rated") return { requirement: "unknown", provided: "unknown", section: "C403.3.2", input: base, reason: `${whyNoCooling(data)} The minimum depends on it.` };
  const need = coolingMinimum(data, data.cooling.btuh);
  if (typeof need === "string") return { requirement: "unknown", provided: "unknown", section: "C403.3.2", input: base, reason: `${need}.` };
  const r = compareRatings(data, need);
  return { requirement: "required", provided: r.provided, section: need.section, input: `${base}; ${r.input}`, reason: r.text };
}

function checkHeatingEfficiency(data: EnergyCodeUnitData): Answer {
  const heat = data.heatingType?.value;
  const cls = data.equipmentClass?.value;
  const base = `${named("heat", data.heatingType, words)}; ${named("class", data.equipmentClass, words)}`;
  const answer = (requirement: Requirement, reason: string, section = "C403.3.2"): Answer => ({ requirement, provided: "unknown", section, input: base, reason });
  if (!heat) return answer("unknown", "State the heating type (heating_type).");
  if (heat === "none" || heat === "electric_resistance") return answer("not_required", "C403.3.2 sets no heating efficiency for this kind of heat.");
  if (heat === "hot_water") return answer("not_required", "The boiler or heat pump that makes the hot water is checked, not this coil.");
  if (heat === "gas") return { ...answer("required", "Warm-air furnaces: 81% thermal efficiency from January 1, 2023 in the published table, whose size rows for gas read the same for small and large furnaces. Compare the furnace's own rating (AFUE or thermal efficiency) by hand.", "C403.3.2, Table C403.3.2(5)"), input: `${base}; ${named("AFUE or thermal efficiency", data.afue, (v: number) => `${n2(v)}%`)}` };
  if (!cls) return answer("unknown", "State the equipment class (equipment_class).");
  if (data.cooling.kind !== "rated") return answer("unknown", `${whyNoCooling(data)} The minimum depends on it.`);
  const need = minimumHeatingEfficiency(cls, data.cooling.btuh);
  if (!need) return answer("unknown", `This check doesn't hold a heating minimum for the class "${words(cls)}". Look it up.`);
  const r = compareRatings(data, need);
  return { requirement: "required", provided: r.provided, section: need.section, input: `${coolingText(data)}; ${base}; ${r.input}`, reason: r.text };
}

// ---------------------------------------------------------------- controls and electric heat

function checkOffHours(data: EnergyCodeUnitData, control: Sourced<boolean> | undefined, section: string, what: string, reason: string): Answer {
  const claim = claimed(data, "off_hours");
  return { requirement: claim ? "not_required" : "required", provided: stated(control), section, input: named(what, control), reason: claim ? claimText(claim) : reason };
}

function checkElectricHeat(data: EnergyCodeUnitData): Answer {
  const heat = data.heatingType?.value;
  const strip = data.supplementalHeatKw;
  const input = `${named("heat", data.heatingType, words)}; ${named("supplementary electric heat", strip, (v: number) => `${n2(v)} kW`)}; ${named("lockout", data.supplementalHeatLockout)}`;
  const noCap = "IECC 2021 C403 sets no size limit on electric resistance heat; state and local amendments often do.";
  const answer = (requirement: Requirement, reason: string, section = "C403.4.1.1"): Answer => ({ requirement, provided: stated(data.supplementalHeatLockout), section, input, reason });
  if (!heat) return answer("unknown", "State the heating type (heating_type).");
  if (heat === "heat_pump") {
    if (!strip) return answer("unknown", "State the supplementary electric heat in kW (0 for none).");
    if (strip.value === 0) return answer("not_required", "The heat pump has no supplementary electric heat.");
    return answer("required", `Supplementary heat may run only when the compressor can't hold the setting, in defrost, or when the compressor or thermostat fails. ${noCap}`);
  }
  if (heat === "electric_resistance") {
    if (data.zoning?.value === "single_zone") return answer("not_required", `${noCap} Confirm the local amendments.`, "C403");
    return answer("unknown", `${noCap} Reheat on a multiple-zone system is limited by C403.6.1, which this check doesn't read.${data.zoning ? "" : " State the zones served (system_zoning)."}`, "C403, C403.6.1");
  }
  return answer("not_required", "The unit has no electric resistance heat.");
}

// ---------------------------------------------------------------- building total

export interface BuildingEconomizerResult {
  readonly section: string;
  /** Whether the fan cooling without economizers stays within the limit. */
  readonly within: Provided;
  readonly withoutEconomizerBtuh: number;
  readonly totalBtuh: number;
  readonly limitBtuh: number;
  readonly reason: string;
}

/**
 * The building's fan cooling without economizers: at most 20% of the total or
 * the fixed amount, whichever is greater. Units whose capacity or economizer
 * isn't stated leave the answer unknown unless the limit is passed without them.
 */
export function evaluateBuildingEconomizer(units: readonly { readonly label: string; readonly data: EnergyCodeUnitData }[], project: Pick<EnergyCodeProject, "groupR">): BuildingEconomizerResult {
  const e = IECC_2021_ECONOMIZER;
  const fixed = project.groupR ? e.groupRBuildingBtuh : e.buildingBtuh;
  let total = 0;
  let without = 0;
  const open: string[] = [];
  let capacityUnknown = false;
  for (const { label, data } of units) {
    if (data.cooling.kind !== "rated") {
      capacityUnknown = true;
      open.push(`${label} (capacity)`);
      continue;
    }
    total += data.cooling.btuh;
    if (data.economizer === undefined) open.push(`${label} (economizer)`);
    else if (data.economizer.value === "none") without += data.cooling.btuh;
  }
  const limit = Math.max(fixed, e.buildingShare * total);
  // Everything unstated counted as having no economizer: still inside the limit settles it, when every capacity is known.
  const worst = units.reduce((sum, u) => (u.data.cooling.kind === "rated" && (u.data.economizer === undefined || u.data.economizer.value === "none") ? sum + u.data.cooling.btuh : sum), 0);
  const answer: Provided = !capacityUnknown && within(without, limit) && within(worst, limit) ? "yes" : !capacityUnknown && !within(without, limit) ? "no" : "unknown";
  const about = `${btuh(without)} of ${btuh(total)} stated without economizers; limit ${btuh(limit)}, the greater of ${btuh(fixed)} and 20% of the total`;
  return {
    section: "C403.5",
    within: answer,
    withoutEconomizerBtuh: without,
    totalBtuh: total,
    limitBtuh: limit,
    reason: `${about}.${answer === "unknown" ? ` Not stated: ${open.join(", ")}.` : ""} It covers the units in this check: include every fan cooling unit in the building.`,
  };
}
