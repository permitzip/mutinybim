// SPDX-License-Identifier: Apache-2.0
import { copyPlainData } from "@permitzip/bim-kernel";
import type { MoveAnswer } from "@permitzip/bim-moves";
import { liftDuty as dutyOf, type DutyRange, type LiftDuty } from "@permitzip/bim-pack-structural";
import { measureIn, qty, type Measure, type Quantity } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import { slideAnd, type SlideCheckSpec } from "./kit-move";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { ScriptBuildError } from "./working";

export interface LiftDutySpec {
  /** The lift, as `checks.move` takes a slide. */
  readonly lift: SlideCheckSpec;
  /** Everything that goes up, with the hook, sling or platform if it rises too. One value, or the lowest and highest. */
  readonly mass: Measure | readonly [low: Measure, high: Measure];
  /** How long the whole lift takes. Left out, no power is known. */
  readonly time?: Measure;
  /** What the gears, ropes and sheaves pass on, all multiplied together, above 0 through 1. One value, or the lowest and highest. Left out, no shaft power is known. */
  readonly driveEfficiency?: number | readonly [low: number, high: number];
}
export interface LiftDutyAnswer {
  /** Whether the way up is clear, as `checks.move` says. */
  readonly state: MoveAnswer["state"];
  readonly move: MoveAnswer;
  /** Null unless the way up is proven clear and the load goes up. `reason` says why. */
  readonly duty: LiftDuty | null;
  readonly reason: string | null;
}

const OPTIONS = knownOptionKeys<LiftDutySpec>({ lift: true, mass: true, time: true, driveEfficiency: true });
const LIFT_OPTIONS = knownOptionKeys<SlideCheckSpec>({ partId: true, kind: true, localAxis: true, from: true, to: true, restsOn: true });
const MEASURE_KEYS = knownOptionKeys<Measure>({ kind: true, value: true });
const invalid = (): never => { throw new ScriptBuildError("Give checks.liftDuty plain data: a slide as lift, a mass, and a time and drive efficiency if you have them. Leave out what you don't have instead of passing undefined."); };

function measured<K extends "mass" | "time">(value: Measure, kind: K): Quantity<K> {
  if (value?.kind !== kind || !Number.isFinite(value.value) || value.value <= 0) throw new ScriptBuildError(`Give checks.liftDuty a ${kind} above zero, such as units.of("${kind}", ${kind === "mass" ? "500, \"kg\"" : "20, \"s\""}).`);
  // A measure is already in SI. A unit beside it would be ignored, and 500 lb read as 500 kg.
  assertKnownOptions(value, MEASURE_KEYS, `checks.liftDuty ${kind}`);
  // Above, this was found to be that kind, and a measure is held in SI as a quantity is.
  return value.value as Quantity<K>;
}
const isPair = <T>(value: T | readonly [T, T]): value is readonly [T, T] => Array.isArray(value);
function rangeOf<T, N extends number>(given: T | readonly [T, T], name: string, read: (value: T) => N): DutyRange<N> {
  const pair = isPair(given) ? given : [given, given] as const;
  if (pair.length !== 2) throw new ScriptBuildError(`Give ${name} in checks.liftDuty as one value, or as the lowest and highest.`);
  const range = [read(pair[0]), read(pair[1])] as const;
  if (range[0] > range[1]) throw new ScriptBuildError(`Give the lower value of ${name} first in checks.liftDuty.`);
  return range;
}
function efficiency(value: number): number {
  if (typeof value !== "number" || !(value > 0 && value <= 1)) throw new ScriptBuildError("Give driveEfficiency in checks.liftDuty as a fraction above 0 through 1. 90% is 0.9.");
  return value;
}

/** What it takes at the motor's shaft to raise a load along a lift, once the way is proven clear. */
export async function liftDuty(ctx: ScriptContext, request: LiftDutySpec): Promise<LiftDutyAnswer> {
  const spec = copyPlainData(request, invalid);
  assertKnownOptions(spec, OPTIONS, "checks.liftDuty");
  if (spec.lift?.kind !== "slide") throw new ScriptBuildError("Give checks.liftDuty a slide as lift: { partId, kind: \"slide\", localAxis, from, to }.");
  assertKnownOptions(spec.lift, LIFT_OPTIONS, "checks.liftDuty lift");
  const mass = rangeOf(spec.mass, "mass", (value) => measured(value, "mass"));
  const time = spec.time === undefined ? null : measured(spec.time, "time");
  const driveEfficiency = spec.driveEfficiency === undefined ? undefined : rangeOf(spec.driveEfficiency, "driveEfficiency", efficiency);
  const { lift } = spec;
  const [answer, share] = await slideAnd(ctx, "checks.liftDuty", lift, (model, engine) => engine.riseShare(model, lift.partId, lift.localAxis));
  const none = (reason: string): LiftDutyAnswer => ({ state: answer.state, move: answer, duty: null, reason });
  const byMm = measureIn(lift.to, "mm") - measureIn(lift.from, "mm");
  const riseMm = share === null ? NaN : share * byMm;
  if (!Number.isFinite(riseMm)) return none("Which way this lift goes can't be read.");
  // A level slide of a turned part can come out a hair up or down.
  const hair = Math.abs(byMm) * 1e-9;
  if (riseMm < -hair) return none("This load goes down. checks.liftDuty works out raising only. Lowering isn't worked out yet, so no power is given.");
  if (riseMm <= hair) return none("The load doesn't go up, so no power is given.");
  if (answer.firstContactMm === 0) return none("The load touches something where the lift starts, so no power is given. If it only rests there, as on a floor, start the lift 1 mm up.");
  if (answer.state === "blocked") return none("Something is in the way of this lift, so no power is given.");
  if (answer.state !== "clear") return none("The way up isn't proven clear, so no power is given. `move` says what couldn't be checked.");
  return { state: answer.state, move: answer, reason: null, duty: dutyOf({ mass, rise: qty("length", riseMm, "mm"), travel: qty("length", Math.abs(byMm), "mm"), time, ...(driveEfficiency ? { driveEfficiency } : {}) }) };
}
