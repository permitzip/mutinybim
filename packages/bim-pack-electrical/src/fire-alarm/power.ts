import type { BimElement, PartInstance } from "@permitzip/bim-kernel";
import {
  FIRE_ALARM_ALARM_A_PARAM,
  FIRE_ALARM_BATTERY_AH_PARAM,
  FIRE_ALARM_MIN_VOLTAGE_V_PARAM,
  FIRE_ALARM_STANDBY_A_PARAM,
  circuitDesign,
  declaredNumber,
  fireAlarmCircuits,
  fireAlarmRoleOf,
  type FireAlarmCircuitType,
} from "./model";

/**
 * Fire-alarm power arithmetic on declared data.
 *
 * Every number here is one a part or the caller stated. Nothing is looked up,
 * defaulted or assumed: a part that states no current has none, and a total
 * that needs it is reported incomplete (null), never summed as zero. These
 * are plain sums and Ohm's law. They are not a code compliance check, they
 * say nothing about what a panel, a circuit or a battery is allowed to carry,
 * and they know no manufacturer limit.
 */

type Elements = Readonly<Record<string, BimElement>>;

const round = (n: number, places = 6): number => Number(n.toFixed(places));
const markOf = (el: BimElement | undefined, id: string): string => (el?.kind === "part" && el.mark.trim() !== "" ? el.mark.trim() : id);

export interface CircuitLoad {
  readonly circuitId: string;
  readonly name: string;
  readonly circuitType: FireAlarmCircuitType | null;
  readonly panelId: string;
  readonly devices: number;
  /** Total declared standby current, amperes. null: at least one device on it states none (see `missingStandby`). */
  readonly standbyA: number | null;
  readonly alarmA: number | null;
  /** Marks of the devices that state no standby (alarm) current. */
  readonly missingStandby: readonly string[];
  readonly missingAlarm: readonly string[];
  /** Every device states both currents (and there is at least one device). */
  readonly complete: boolean;
}

export interface PanelLoad {
  readonly panelId: string;
  readonly mark: string;
  readonly circuits: readonly CircuitLoad[];
  /** The panel's own declared currents; null when it states none. */
  readonly ownStandbyA: number | null;
  readonly ownAlarmA: number | null;
  /** The panel's own load plus every circuit's. null while any part of the sum is missing. */
  readonly standbyA: number | null;
  readonly alarmA: number | null;
  readonly complete: boolean;
}

function sumOrNull(values: readonly (number | null)[]): number | null {
  let total = 0;
  for (const v of values) {
    if (v === null) return null;
    total += v;
  }
  return round(total);
}

/** One circuit's declared load. A circuit with no devices has no load to total: it is incomplete, not zero. */
export function fireAlarmCircuitLoad(elements: Elements, link: ReturnType<typeof fireAlarmCircuits>[number]): CircuitLoad {
  const design = circuitDesign(link);
  const members = link.members.map((m) => elements[m.elementId]).filter((el): el is PartInstance => el?.kind === "part");
  const standby = members.map((p) => declaredNumber(elements, p, FIRE_ALARM_STANDBY_A_PARAM));
  const alarm = members.map((p) => declaredNumber(elements, p, FIRE_ALARM_ALARM_A_PARAM));
  const missingStandby = members.filter((_, i) => standby[i] === null).map((p) => markOf(p, p.id));
  const missingAlarm = members.filter((_, i) => alarm[i] === null).map((p) => markOf(p, p.id));
  const hasDevices = members.length > 0 && members.length === link.members.length;
  const standbyA = hasDevices ? sumOrNull(standby) : null;
  const alarmA = hasDevices ? sumOrNull(alarm) : null;
  return {
    circuitId: link.id,
    name: design.name,
    circuitType: design.circuitType,
    panelId: link.source.elementId,
    devices: link.members.length,
    standbyA,
    alarmA,
    missingStandby,
    missingAlarm,
    complete: standbyA !== null && alarmA !== null,
  };
}

/** Each fire-alarm panel's declared load: its own, plus its circuits'. A circuit whose source is not a fire-alarm panel is not counted under any panel. */
export function fireAlarmPanelLoads(elements: Elements): readonly PanelLoad[] {
  const loads = fireAlarmCircuits(elements).map((link) => fireAlarmCircuitLoad(elements, link));
  const panels = Object.values(elements)
    .filter((el): el is PartInstance => el.kind === "part" && fireAlarmRoleOf(elements, el) === "panel")
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return panels.map((panel) => {
    const circuits = loads.filter((c) => c.panelId === panel.id);
    const ownStandbyA = declaredNumber(elements, panel, FIRE_ALARM_STANDBY_A_PARAM);
    const ownAlarmA = declaredNumber(elements, panel, FIRE_ALARM_ALARM_A_PARAM);
    const standbyA = sumOrNull([ownStandbyA, ...circuits.map((c) => c.standbyA)]);
    const alarmA = sumOrNull([ownAlarmA, ...circuits.map((c) => c.alarmA)]);
    return { panelId: panel.id, mark: markOf(panel, panel.id), circuits, ownStandbyA, ownAlarmA, standbyA, alarmA, complete: standbyA !== null && alarmA !== null };
  });
}

export const FIRE_ALARM_LOAD_NOTE = "Plain sums of the currents each part declares, in amperes. A part that states no current makes its total incomplete (null), never zero. No limit of any panel, circuit or device is applied.";

// ------------------------------------------------------------------ DC voltage drop

export interface VoltageDropInput {
  readonly circuitId: string;
  /** Which declared current to carry: the circuit's standby or its alarm total. */
  readonly state: "standby" | "alarm";
  /** The voltage at the panel end, volts, as the caller states it. */
  readonly supplyV: number;
  /** One-way length from the panel to the farthest device, feet, as the caller states it. */
  readonly lengthFt: number;
  /** The conductor's DC resistance, ohms per 1000 ft, as the caller states it for the wire used. */
  readonly ohmPerKft: number;
}

export interface VoltageDropResult {
  readonly circuitId: string;
  readonly state: "standby" | "alarm";
  readonly currentA: number | null;
  readonly dropV: number | null;
  readonly dropPct: number | null;
  /** supplyV minus the drop, at the far end. */
  readonly endVoltageV: number | null;
  /** The largest minimum operating voltage a device on the circuit declares. null when any device declares none. */
  readonly declaredMinimumV: number | null;
  /** The far-end voltage is at least the declared minimum. null when that cannot be said (no current total, or a device states no minimum). */
  readonly meetsDeclaredMinimum: boolean | null;
  readonly method: string;
  readonly refused?: string;
}

export const FIRE_ALARM_VOLTAGE_DROP_METHOD =
  "Direct current, Ohm's law: drop = I x (2 x length x R / 1000). All the circuit's current is taken at the far end of two conductors (out and back). That is the largest drop a single radial line can show; it is not a model of a loop, a tapped line, or any circuit class's wiring rules. Length, resistance and supply voltage are the caller's.";

export function fireAlarmVoltageDrop(elements: Elements, input: VoltageDropInput): VoltageDropResult {
  const base = { circuitId: input.circuitId, state: input.state, method: FIRE_ALARM_VOLTAGE_DROP_METHOD };
  const empty = { currentA: null, dropV: null, dropPct: null, endVoltageV: null, declaredMinimumV: null, meetsDeclaredMinimum: null };
  const link = fireAlarmCircuits(elements).find((c) => c.id === input.circuitId);
  if (!link) return { ...base, ...empty, refused: `No fire-alarm circuit ${input.circuitId}.` };
  const load = fireAlarmCircuitLoad(elements, link);
  const currentA = input.state === "standby" ? load.standbyA : load.alarmA;
  const minimums = link.members.map((m) => elements[m.elementId]).filter((el): el is PartInstance => el?.kind === "part").map((p) => declaredNumber(elements, p, FIRE_ALARM_MIN_VOLTAGE_V_PARAM));
  const declaredMinimumV = minimums.length > 0 && minimums.every((v) => v !== null) ? Math.max(...(minimums as number[])) : null;
  if (currentA === null) return { ...base, ...empty, declaredMinimumV, refused: `The ${input.state} current of ${load.name} is incomplete: ${(input.state === "standby" ? load.missingStandby : load.missingAlarm).join(", ") || "no devices"} state none.` };
  const dropV = round((currentA * 2 * input.lengthFt * input.ohmPerKft) / 1000);
  const endVoltageV = round(input.supplyV - dropV);
  return {
    ...base,
    currentA,
    dropV,
    dropPct: input.supplyV > 0 ? round((dropV / input.supplyV) * 100, 4) : null,
    endVoltageV,
    declaredMinimumV,
    meetsDeclaredMinimum: declaredMinimumV === null ? null : endVoltageV >= declaredMinimumV,
  };
}

// ------------------------------------------------------------------ battery capacity

export interface BatteryInput {
  readonly panelId: string;
  /** How long the panel must run on battery before an alarm, hours, as the project or authority states it. */
  readonly standbyHours: number;
  /** How long it must then carry the alarm load, hours (15 minutes is 0.25), as the project or authority states it. */
  readonly alarmHours: number;
  /** A multiplier of 1 or more for aging, temperature and any spare, as the project states it. 1 means none. */
  readonly margin: number;
}

export interface BatteryResult {
  readonly panelId: string;
  readonly standbyAh: number | null;
  readonly alarmAh: number | null;
  /** (standby amperes x standby hours + alarm amperes x alarm hours) x margin. null while the panel's load is incomplete. */
  readonly requiredAh: number | null;
  readonly declaredAh: number | null;
  /** The declared capacity is at least the required amount. null when either is unknown. */
  readonly meetsDeclared: boolean | null;
  readonly method: string;
  readonly refused?: string;
}

export const FIRE_ALARM_BATTERY_METHOD =
  "Required amp-hours = (standby amperes x standby hours + alarm amperes x alarm hours) x margin. Durations and margin are the caller's; none is assumed. It does not model discharge rate, cell chemistry, end-of-life voltage, charger sizing or any manufacturer's derating, and it is not a code compliance check.";

export function fireAlarmBatteryCapacity(elements: Elements, input: BatteryInput): BatteryResult {
  const base = { panelId: input.panelId, method: FIRE_ALARM_BATTERY_METHOD };
  const none = { standbyAh: null, alarmAh: null, requiredAh: null, declaredAh: null, meetsDeclared: null };
  const panel = fireAlarmPanelLoads(elements).find((p) => p.panelId === input.panelId);
  if (!panel) return { ...base, ...none, refused: `${input.panelId} is not a fire-alarm panel.` };
  const part = elements[input.panelId];
  const declaredAh = part?.kind === "part" ? declaredNumber(elements, part, FIRE_ALARM_BATTERY_AH_PARAM) : null;
  if (panel.standbyA === null || panel.alarmA === null) {
    const gaps = [
      panel.ownStandbyA === null || panel.ownAlarmA === null ? `the panel's own current` : null,
      ...panel.circuits.filter((c) => !c.complete).map((c) => c.name),
    ].filter((g): g is string => g !== null);
    return { ...base, ...none, declaredAh, refused: `The load on ${panel.mark} is incomplete (${gaps.join(", ")} state no current), so no capacity is calculated.` };
  }
  const standbyAh = round(panel.standbyA * input.standbyHours);
  const alarmAh = round(panel.alarmA * input.alarmHours);
  const requiredAh = round((standbyAh + alarmAh) * input.margin);
  return { ...base, standbyAh, alarmAh, requiredAh, declaredAh, meetsDeclared: declaredAh === null ? null : declaredAh >= requiredAh };
}
