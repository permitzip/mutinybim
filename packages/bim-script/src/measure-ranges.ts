// SPDX-License-Identifier: Apache-2.0
import { measureIn, type Kind, type Measure, type UnitCode } from "@permitzip/bim-units";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { ScriptBuildError } from "./working";

/** The lowest and the highest it can be. */
export type MeasureRange = readonly [low: Measure, high: Measure];
/** A place in the part's own frame, each way a range. z is above the part's own origin. */
export interface PlaceRange { x: MeasureRange; y: MeasureRange; z: MeasureRange }

const PLACE = knownOptionKeys<PlaceRange>({ x: true, y: true, z: true });
// Array.isArray turns a readonly list into any[].
export const isList = <T>(value: readonly T[] | undefined): value is readonly T[] => Array.isArray(value);
export const stop = (words: string): never => { throw new ScriptBuildError(words); };

/** Reads one check's declaration. Everything is checked before it is converted, so nothing missing can turn into a zero. */
export function rangesFor(what: string) {
  function object<T extends object>(value: T | undefined, options: ReadonlySet<string>, name: string, like = ""): T {
    if (value === undefined || value === null || typeof value !== "object" || Array.isArray(value)) return stop(`Give ${what} ${name}${like}.`);
    assertKnownOptions(value, options, `${what} ${name}`);
    return value;
  }
  function amount(value: Measure | undefined, kind: Kind, unit: UnitCode, name: string, example: string): number {
    if (value?.kind !== kind || !Number.isFinite(value.value)) return stop(`Give ${what} ${name} as ${example}.`);
    return measureIn(value, unit);
  }
  function range(value: MeasureRange | undefined, kind: Kind, unit: UnitCode, name: string, example: string): readonly [number, number] {
    if (!Array.isArray(value) || value.length !== 2) return stop(`Give ${what} ${name} as [lowest, highest], such as [${example}, ${example}].`);
    const [low, high]: readonly (Measure | undefined)[] = value;
    const from = amount(low, kind, unit, name, example), to = amount(high, kind, unit, name, example);
    return from <= to ? [from, to] : stop(`Give ${what} ${name} lowest first. Its first number is larger than its second.`);
  }
  const lengths = (value: MeasureRange | undefined, name: string) => range(value, "length", "m", name, "units.mm(900)");
  const forces = (value: MeasureRange | undefined, name: string) => range(value, "force", "N", name, 'units.of("force", 5, "kN")');
  const slope = (value: Measure | undefined, name: string) => amount(value, "slope", "m/m", name, 'units.of("slope", 5, "%")');
  return {
    object, amount, range, lengths, forces, slope,
    place(value: PlaceRange | undefined, name: string) {
      const { x, y, z } = object(value, PLACE, name);
      return { x: lengths(x, `${name}.x`), y: lengths(y, `${name}.y`), z: lengths(z, `${name}.z`) };
    },
    weight: (value: MeasureRange | undefined, name: string) => (Array.isArray(value) && (value as MeasureRange)[0]?.kind === "force" ? { forceN: forces(value, name) } : { massKg: range(value, "mass", "kg", name, 'units.of("mass", 2000, "kg")') }),
  };
}

export const asForces = ([low, high]: readonly [number, number]): MeasureRange => [{ kind: "force", value: low }, { kind: "force", value: high }];
