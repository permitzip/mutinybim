// SPDX-License-Identifier: Apache-2.0

import { bagChannel, setBagChannel, type LoadPointElement, type QuantityBag, type TypedCustomChannel } from "@permitzip/bim-kernel";
import { measure, measureIn } from "@permitzip/bim-units";
import type { ThermalAirflowBasis } from "./solver/types";

/**
 * How a room's saved load record says where its supply airflow came from.
 *
 * Records saved before the airflow rule changed counted the outdoor air's load
 * in the room airflow. They hold no room load, so they can be told apart: a
 * reader marks them out of date and never feeds them to a ventilation check.
 */
export const THERMAL_AIRFLOW_CHANNELS = {
  /** The room's peak sensible cooling load without outdoor air. */
  roomCoolingSensible: { name: "hvac.room_cooling_sensible", kind: "thermal_power", unit: "W", add: "sum" },
  /** The room's peak heat loss without outdoor air. */
  roomHeating: { name: "hvac.room_heating", kind: "thermal_power", unit: "W", add: "sum" },
  /** Assumed room air less supply air in cooling. */
  coolingSupplyDeltaT: { name: "hvac.cooling_supply_delta_t", kind: "temperature_delta", unit: "K", add: "none" },
  /** Assumed supply air less room air in heating. */
  heatingSupplyDeltaT: { name: "hvac.heating_supply_delta_t", kind: "temperature_delta", unit: "K", add: "none" },
} as const satisfies Readonly<Record<string, TypedCustomChannel>>;

export interface SavedAirflowBasis {
  readonly roomCoolingSensibleW: number;
  readonly roomHeatingW: number;
  readonly coolingSupplyDeltaTC: number;
  readonly heatingSupplyDeltaTC: number;
}

const roundTo = (v: number, step: number): number => Math.round(v * step) / step;

/** Adds how the airflow was sized to a room's load record. */
export function setAirflowBasis(bag: QuantityBag, basis: SavedAirflowBasis | ThermalAirflowBasis): QuantityBag {
  const watts = (w: number) => measure("thermal_power", Math.max(0, Math.min(1_000_000, roundTo(w, 100))), "W");
  const kelvin = (k: number) => measure("temperature_delta", roundTo(k, 10_000), "K");
  let out = setBagChannel(bag, THERMAL_AIRFLOW_CHANNELS.roomCoolingSensible, watts(basis.roomCoolingSensibleW));
  out = setBagChannel(out, THERMAL_AIRFLOW_CHANNELS.roomHeating, watts(basis.roomHeatingW));
  out = setBagChannel(out, THERMAL_AIRFLOW_CHANNELS.coolingSupplyDeltaT, kelvin(basis.coolingSupplyDeltaTC));
  return setBagChannel(out, THERMAL_AIRFLOW_CHANNELS.heatingSupplyDeltaT, kelvin(basis.heatingSupplyDeltaTC));
}

/** How a saved airflow was sized, or `null` when the record does not say. */
export function savedAirflowBasis(bag: QuantityBag | undefined): SavedAirflowBasis | null {
  const cooling = bagChannel(bag, THERMAL_AIRFLOW_CHANNELS.roomCoolingSensible);
  const heating = bagChannel(bag, THERMAL_AIRFLOW_CHANNELS.roomHeating);
  const coolingDelta = bagChannel(bag, THERMAL_AIRFLOW_CHANNELS.coolingSupplyDeltaT);
  const heatingDelta = bagChannel(bag, THERMAL_AIRFLOW_CHANNELS.heatingSupplyDeltaT);
  if (!cooling || !heating || !coolingDelta || !heatingDelta) return null;
  return {
    roomCoolingSensibleW: measureIn(cooling, "W"),
    roomHeatingW: measureIn(heating, "W"),
    coolingSupplyDeltaTC: measureIn(coolingDelta, "K"),
    heatingSupplyDeltaTC: measureIn(heatingDelta, "K"),
  };
}

/**
 * Sources whose airflow could count the outdoor air's load: the reference
 * engine and the loads panel before room airflow left it out. EnergyPlus zone
 * sizing never did, so its records stay current, and a typed airflow is the
 * author's own.
 */
const OLD_AIRFLOW_SOURCES = ["thermal:ashrae_design_day_reference:", "thermal:ashrae-design-day:", "thermal-loads:"] as const;

/** True when a saved room airflow could count the outdoor air's load, so it must be calculated again. */
export function savedAirflowIsOutOfDate(load: Pick<LoadPointElement, "basis" | "source" | "values">): boolean {
  if (load.basis !== "calc" || load.source?.kind !== "calc") return false;
  const ref = load.source.ref;
  return OLD_AIRFLOW_SOURCES.some((prefix) => ref.startsWith(prefix)) && savedAirflowBasis(load.values) === null;
}

/** "2 of 7 room airflows are out of date. …": what to tell a person, and what to do next. */
export function outOfDateAirflowMessage(outOfDate: number, rooms: number): string {
  return `${outOfDate} of ${rooms} room airflow${rooms === 1 ? "" : "s"} ${outOfDate === 1 ? "is" : "are"} out of date: saved by an earlier version that could count the outdoor air load in room airflow. Run the design-day loads again and save them.`;
}
