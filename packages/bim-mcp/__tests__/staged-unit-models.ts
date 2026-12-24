// SPDX-License-Identifier: Apache-2.0
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import type { StagedUnitResult, UnitControlId } from "@permitzip/bim-pack-thermal";

/** The `staged-unit-run` example with changes its two test files share. */
export const STAGED_UNIT = "RTU-S1";

export const change = (model: ModelState, edit: (e: BimElement) => BimElement | null): ModelState => ({
  ...model, elements: Object.fromEntries(Object.entries(model.elements).flatMap(([id, e]) => { const next = edit(e); return next ? [[id, next] as const] : []; })),
});

/** The unit's control settings by purpose: a new value, or null for a setting nobody states. */
export const withSettings = (model: ModelState, settings: Partial<Record<UnitControlId, string | null>>): ModelState =>
  change(model, (e) => {
    if (String(e.kind) !== "mechanical.control_point") return e;
    const { values } = e as unknown as { readonly values: Readonly<Record<string, unknown>> };
    const value = settings[String(values["mechanical.point_purpose"]) as UnitControlId];
    return value === undefined ? e : value === null ? null : ({ ...e, values: { ...values, "mechanical.point_setpoint": value } } as unknown as BimElement);
  });

type Section = { readonly role?: string; readonly order?: number; readonly params?: Readonly<Record<string, unknown>> };
type Definition = { readonly scheduleKey?: string; readonly typeValues?: Readonly<Record<string, unknown>>; readonly curves?: Readonly<Record<string, unknown>>; readonly sections?: readonly Section[] };
/** The unit's part type, edited. */
export const withType = (model: ModelState, edit: (definition: Definition) => Definition): ModelState =>
  change(model, (e) => (e.kind === "part_type" && String(e.id) === "example.staged-rtu" ? ({ ...e, definition: edit(e.definition as unknown as Definition) } as unknown as BimElement) : e));

/** A day of a staged run, by the start of its name. */
export function dayOf(units: readonly StagedUnitResult[], name: string): StagedUnitResult {
  const found = units.find((u) => u.designDay.startsWith(name));
  if (!found) throw new Error(`the run has no ${name} day`);
  return found;
}
