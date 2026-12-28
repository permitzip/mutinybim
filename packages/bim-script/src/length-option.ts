// SPDX-License-Identifier: Apache-2.0
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";

const MEASURE_KEYS = knownOptionKeys<Measure>({ kind: true, value: true });

function refuseExtraFields(length: object, what: string): void {
  if ("unit" in length) throw new ScriptRunError(`${what} has an extra unit field. Use units.mm(…) for millimeters.`);
  if ("units" in length) throw new ScriptRunError(`Unknown ${what} option "units". Use kind, value.`);
  assertKnownOptions(length, MEASURE_KEYS, what);
}

/** Refuse a length with a second unit label. A measure is already in SI, so
 * the label would be ignored and the value read at the wrong scale. Anything
 * that isn't a length is left for the caller's own checks. */
export function refuseExtraUnit(value: { readonly kind?: unknown } | number | null | undefined, what: string): void {
  if (!value || (typeof value !== "object" && typeof value !== "function") || !("kind" in value)) return;
  // A reader may rebuild a measure from kind and value before converting it.
  // Check the original object without giving a getter a second chance to hide a label.
  const kind = Object.getOwnPropertyDescriptor(value, "kind");
  if (!kind || !("value" in kind)) throw new ScriptRunError(`${what} needs a plain value for kind.`);
  if (kind.value === "length") refuseExtraFields(value, what);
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
