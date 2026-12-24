// SPDX-License-Identifier: Apache-2.0
import { asElementId, type BimElement } from "@permitzip/bim-kernel";
import { controlProblem, unitControlDef, type SequenceControlSetting, type UnitControlDef } from "@permitzip/bim-pack-thermal";
import { findUnit, KINDS, measure, parseMeasure, UnitError, type Measure } from "@permitzip/bim-units";
import type { ControlPoint } from "../controls/points";
import { unitFactsOf, unitPointsOf } from "./unit";

/**
 * The control settings a unit's sequence of operation states, for its
 * operating model: the values the sequence and the points list print, read by
 * what each point is for. A setting that is there with no number, or with text
 * that isn't one, is reported and never filled in.
 */

type Elements = Readonly<Record<string, BimElement>>;

const NUMBER = /^[+-]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)$/;
/** "% RH" is how a humidity is printed. The quantity is a percent. */
const withoutRh = (text: string): string => text.replace(/\s*\bR\.?H\.?$/i, "").trim();

/** A setpoint as a quantity: the unit written with the number, then the point's own, then the one the setting prints in. Text is why it can't be read. */
export function readSetpoint(point: Pick<ControlPoint, "setpoint" | "units">, setting: UnitControlDef): Measure | string {
  const text = withoutRh(point.setpoint.trim());
  const refused = `is "${point.setpoint.trim()}"${NUMBER.test(text) && point.units ? ` ${point.units}` : ""}, which can't be read as a ${KINDS[setting.kind].label.toLowerCase()}`;
  try {
    if (!NUMBER.test(text)) return parseMeasure(text, setting.kind);
    const units = withoutRh(point.units.trim());
    const unit = units === "" ? setting.unit : findUnit(units, setting.kind);
    return unit === null ? refused : measure(setting.kind, Number(text.replace(/,/g, "")), unit);
  } catch (e) {
    if (e instanceof UnitError) return refused;
    throw e;
  }
}

export function unitControlSettings(elements: Elements, unitId: string): readonly SequenceControlSetting[] | null {
  if (!unitFactsOf(elements, unitId)) return null;
  const out: SequenceControlSetting[] = [];
  for (const [purpose, { point }] of unitPointsOf(elements, unitId).byPurpose) {
    const setting = unitControlDef(purpose);
    if (!setting) continue;
    const recordId = asElementId(String(point.id));
    if (point.setpoint.trim() === "") {
      out.push({ id: setting.id, value: null, recordId });
      continue;
    }
    const value = readSetpoint(point, setting);
    const problem = typeof value === "string" ? value : controlProblem(setting.id, value);
    out.push(problem === null && typeof value !== "string" ? { id: setting.id, value, recordId } : { id: setting.id, value: null, problem: problem ?? "", recordId });
  }
  return out.length > 0 ? out : null;
}
