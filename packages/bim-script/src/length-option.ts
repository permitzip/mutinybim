// SPDX-License-Identifier: Apache-2.0
import { UnitError, measureIn, strayLengthUnit, type Measure } from "@permitzip/bim-units";
import { ScriptRunError } from "./context";

const HELPER_FOR = new Map<unknown, string>([
  ["mm", "units.mm(…) for millimeters"],
  ["in", "units.in(…) for inches"],
  ["ft", "units.ft(…) for feet"],
]);

const useHelper = (unit?: unknown): string => `Use ${HELPER_FOR.get(unit) ?? "the helper for its unit, such as units.ft(…) for feet or units.mm(…) for millimeters"}.`;

function refuseLabel(length: object, what: string): void {
  const stray = strayLengthUnit(length);
  if (!stray) return;
  const field = stray.key === "unit" ? "unit field" : stray.key === "units" ? 'unit field, "units"' : `field, ${JSON.stringify(stray.key)} (did you mean "unit"?)`;
  throw new ScriptRunError(`${what} has an extra ${field}. ${useHelper(stray.says)}`);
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
  const amount = value.value;
  if (!Number.isFinite(amount)) throw new ScriptRunError(`${what} must be a finite length.`);
  return measureIn({ kind: "length", value: amount }, unit);
}

/** Where a call's arguments hold a length with a second unit: "start.x", "own[0].at.y". */
function extraUnitIn(value: unknown, path: string, depth = 0): { readonly length: object; readonly path: string } | null {
  if (typeof value !== "object" || value === null || depth > 8) return null;
  if ("kind" in value && value.kind === "length" && strayLengthUnit(value)) return { length: value, path };
  for (const [key, item] of Object.entries(value)) {
    const found = extraUnitIn(item, Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key, depth + 1);
    if (found) return found;
  }
  return null;
}

/** The refusal of a length with a second unit, naming the option that holds it. Any other error comes back as it is. */
export function nameExtraUnit(err: unknown, call: string, params: readonly string[], args: readonly unknown[]): unknown {
  if (!(err instanceof UnitError)) return err;
  for (const [i, arg] of args.entries()) {
    // `ctx` comes first. A helper's own options are named without the word "spec".
    const name = params[i] ?? `argument ${i + 1}`;
    const found = i === 0 ? null : extraUnitIn(arg, ["spec", "opts", "options"].includes(name) ? "" : name);
    if (!found) continue;
    try {
      refuseLabel(found.length, `${call}: ${found.path || name}`);
    } catch (named) {
      return named;
    }
  }
  return err;
}
