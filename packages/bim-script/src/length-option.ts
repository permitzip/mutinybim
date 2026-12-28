// SPDX-License-Identifier: Apache-2.0
import { measureIn, strayLengthUnit, type Measure } from "@permitzip/bim-units";
import { ScriptRunError } from "./context";
import { assertKnownOptions, knownOptionKeys, nearestOf } from "./option-keys";

const MEASURE_KEYS = knownOptionKeys<Measure>({ kind: true, value: true });
const HELPER_FOR = new Map<unknown, string>([
  ["mm", "units.mm(…) for millimeters"],
  ["in", "units.in(…) for inches"],
  ["ft", "units.ft(…) for feet"],
]);

const useHelper = (unit?: unknown): string => `Use ${HELPER_FOR.get(unit) ?? "the helper for its unit, such as units.ft(…) for feet or units.mm(…) for millimeters"}.`;

function refuseLabel(length: object, what: string): void {
  const stray = strayLengthUnit(length);
  if (stray) throw new ScriptRunError(`${what} has an extra unit field${stray.key === "unit" ? "" : ', "units"'}. ${useHelper(stray.says)}`);
  // A misspelled label would be ignored too. Other added fields, such as a source, say nothing about the unit.
  for (const [key, field] of Object.entries(Object.getOwnPropertyDescriptors(length))) {
    if (MEASURE_KEYS.has(key) || key === "unit" || key === "units" || !nearestOf(key, ["unit"])) continue;
    if (!("value" in field) || (field.value !== "m" && field.value !== undefined && field.value !== null)) throw new ScriptRunError(`${what} has an extra field, ${JSON.stringify(key)} (did you mean "unit"?). ${useHelper(field.value)}`);
  }
}

/** Refuse a length labelled with a unit that isn't meters. A measure is already in SI, so
 * the label would be ignored and the value read at the wrong scale. Anything
 * that isn't a length is left for the caller's own checks. Give it the original
 * object: a copy made from `kind` and `value` has lost the label. */
export function refuseExtraUnit(value: { readonly kind?: unknown } | number | null | undefined, what: string): void {
  if (!value || (typeof value !== "object" && typeof value !== "function")) return;
  if (value.kind === "length") refuseLabel(value, what);
}

/** For kit options accepting either a number in the stated unit or an SI
 * measure. Reject a second unit label before it can silently change scale. */
export function lengthOptionIn(value: Measure | number, unit: "mm" | "ft" | "in", what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value?.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value?.kind}.`);
  refuseLabel(value, what);
  if ("unit" in value) throw new ScriptRunError(`${what} has an extra unit field. ${useHelper()}`);
  assertKnownOptions(value, MEASURE_KEYS, what);
  const amount = value.value;
  if (!Number.isFinite(amount)) throw new ScriptRunError(`${what} must be a finite length.`);
  return measureIn({ kind: "length", value: amount }, unit);
}
