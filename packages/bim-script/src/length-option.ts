// SPDX-License-Identifier: Apache-2.0
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

const MEASURE_KEYS = knownOptionKeys<Measure>({ kind: true, value: true });

function refuseExtraFields(length: object, what: string): void {
  if ("unit" in length) throw new ScriptRunError(`${what} has an extra unit field. Use units.mm(…) for millimeters.`);
  assertKnownOptions(length, MEASURE_KEYS, what);
}

/** Refuse a length with a second unit label. A measure is already in SI, so
 * the label would be ignored and the value read at the wrong scale. Anything
 * that isn't a length is left for the caller's own checks. */
export function refuseExtraUnit(value: { readonly kind?: unknown } | number | null | undefined, what: string): void {
  if (typeof value !== "number" && value?.kind === "length") refuseExtraFields(value, what);
}

/** For kit options accepting either a number in the stated unit or an SI
 * measure. Reject a second unit label before it can silently change scale. */
export function lengthOptionIn(value: Measure | number, unit: "mm" | "ft" | "in", what: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ScriptRunError(`${what} must be a finite number.`);
    return value;
  }
  if (value?.kind !== "length") throw new ScriptRunError(`${what} must be a length measure, got ${value?.kind}.`);
  refuseExtraFields(value, what);
  const amount = value.value;
  if (!Number.isFinite(amount)) throw new ScriptRunError(`${what} must be a finite length.`);
  return measureIn({ kind: "length", value: amount }, unit);
}
