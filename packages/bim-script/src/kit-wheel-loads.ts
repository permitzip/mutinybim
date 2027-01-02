// SPDX-License-Identifier: Apache-2.0
import { copyPlainData } from "@permitzip/bim-kernel";
import type { PartWheelLoadAsk, PartWheelLoads } from "@permitzip/bim-moves";
import { measureIn, type Kind, type Measure, type UnitCode } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { onWorking, ScriptBuildError } from "./working";

/** The lowest and the highest it can be. */
export type MeasureRange = readonly [low: Measure, high: Measure];
/** A place in the part's own frame, each way a range. z is above the part's own origin. */
export interface PlaceRange { x: MeasureRange; y: MeasureRange; z: MeasureRange }
export interface WheelLoadSpec {
  /** A placed part with wheels that turn, or its id. */
  part: string | { readonly id: string };
  /** Every wheel that stands on the ground, by the id of its piece in the part's model. */
  axles: readonly { id: string; wheels: readonly string[] }[];
  /** All of it, load and driver included: a mass (kg, lb) or a force (kN, lbf). */
  weight: MeasureRange;
  /** Its center of mass, load included. */
  center: PlaceRange;
  /** Flat ground the wheels stand on. grade rises ahead and crossSlope rises to the left, both rise over run in plan. */
  ground: "level" | { grade: Measure; crossSlope: Measure };
  /**
   * Wheels one linkage makes share alike: both on one side of a tandem, or both on an axle that pivots at its middle.
   * Only on level ground with no pull. On a slope or under a pull the tires push along the ground below the pivot, and
   * that loads one wheel more than the other, so this is refused. Leave it out there and the loads still hold. tips then
   * covers the whole vehicle going over its outside wheels, not the body leaning over on a pivot.
   */
  balanced?: readonly (readonly string[])[];
  /** A steady pull straight back along the ground at this place, and a push down square to it. A negative pull shoves from behind. */
  drawbar?: { pull: MeasureRange; down: MeasureRange; at: PlaceRange };
  /** Each wheel's load over how far it sinks, tire and spring together, and how far any contact may be off one flat plane. It takes the frame as stiff: one that twists shares differently. */
  springs?: { rates: Readonly<Record<string, MeasureRange>>; offFlat: Measure };
  /** The most, or the least, an axle or a wheel should carry. */
  limits?: readonly ({ axle: string; max?: Measure; min?: Measure } | { wheel: string; max?: Measure; min?: Measure })[];
}
/** load is null when it tips in every case, or no case was found where it stands. When it only may tip, load covers the cases where it stands. */
export interface WheelLoadInfo { id: string; load: MeasureRange | null; mayLift: boolean }
export interface WheelLoadReport extends Pick<PartWheelLoads, "verdict" | "sharing" | "tips" | "tipping" | "limits" | "reasons" | "partId" | "forwardDeg"> {
  wheels: readonly (WheelLoadInfo & { axle: string; at: { x: Measure; y: Measure }; radius: Measure })[];
  axles: readonly WheelLoadInfo[];
  total: MeasureRange;
}

const WHAT = "checks.wheelLoads";
const OPTIONS = knownOptionKeys<WheelLoadSpec>({ part: true, axles: true, weight: true, center: true, ground: true, balanced: true, drawbar: true, springs: true, limits: true });
const AXLE = knownOptionKeys<WheelLoadSpec["axles"][number]>({ id: true, wheels: true });
const PLACE = knownOptionKeys<PlaceRange>({ x: true, y: true, z: true });
const GROUND = knownOptionKeys<Exclude<WheelLoadSpec["ground"], string>>({ grade: true, crossSlope: true });
const DRAWBAR = knownOptionKeys<NonNullable<WheelLoadSpec["drawbar"]>>({ pull: true, down: true, at: true });
const SPRINGS = knownOptionKeys<NonNullable<WheelLoadSpec["springs"]>>({ rates: true, offFlat: true });
const LIMIT = knownOptionKeys<{ axle: true; wheel: true; max: true; min: true }>({ axle: true, wheel: true, max: true, min: true });

const stop = (words: string): never => { throw new ScriptBuildError(words); };
function object<T extends object>(value: T | undefined, options: ReadonlySet<string>, name: string): T {
  if (value === undefined || value === null || typeof value !== "object" || Array.isArray(value)) return stop(`Give ${WHAT} ${name}.`);
  assertKnownOptions(value, options, `${WHAT} ${name}`);
  return value;
}
/** Checked before it is converted, so nothing missing can turn into a zero. */
function amount(value: Measure | undefined, kind: Kind, unit: UnitCode, name: string, example: string): number {
  if (value?.kind !== kind || !Number.isFinite(value.value)) return stop(`Give ${WHAT} ${name} as ${example}.`);
  return measureIn(value, unit);
}
function range(value: MeasureRange | undefined, kind: Kind, unit: UnitCode, name: string, example: string): readonly [number, number] {
  if (!Array.isArray(value) || value.length !== 2) return stop(`Give ${WHAT} ${name} as [lowest, highest], such as [${example}, ${example}].`);
  const [low, high]: readonly (Measure | undefined)[] = value;
  const from = amount(low, kind, unit, name, example), to = amount(high, kind, unit, name, example);
  return from <= to ? [from, to] : stop(`Give ${WHAT} ${name} lowest first. Its first number is larger than its second.`);
}
const lengths = (value: MeasureRange | undefined, name: string) => range(value, "length", "m", name, "units.mm(900)");
const forces = (value: MeasureRange | undefined, name: string) => range(value, "force", "N", name, 'units.of("force", 5, "kN")');
function place(value: PlaceRange | undefined, name: string) {
  const { x, y, z } = object(value, PLACE, name);
  return { x: lengths(x, `${name}.x`), y: lengths(y, `${name}.y`), z: lengths(z, `${name}.z`) };
}

// Array.isArray turns a readonly list into any[].
const isList = <T>(value: readonly T[] | undefined): value is readonly T[] => Array.isArray(value);

function read(request: WheelLoadSpec): PartWheelLoadAsk {
  const spec = object(copyPlainData(request, () => stop(`Give ${WHAT} plain data, and leave an option out instead of passing undefined.`), undefined, { optional: ["balanced", "drawbar", "springs", "limits"] }), OPTIONS, "its options");
  const { part, axles, ground, balanced = [], drawbar, springs, limits = [] } = spec;
  const partId = typeof part === "string" ? part : part?.id;
  if (typeof partId !== "string" || !partId) return stop(`Give ${WHAT} a placed part, or its id, as part.`);
  if (!isList(axles) || !axles.length) return stop(`Give ${WHAT} axles, such as [{ id: "front", wheels: ["front_wheel_left", "front_wheel_right"] }].`);
  for (const axle of axles) {
    object<WheelLoadSpec["axles"][number]>(axle, AXLE, "axle");
    if (typeof axle.id !== "string" || !axle.id || !isList(axle.wheels) || !axle.wheels.length) return stop(`Give each ${WHAT} axle an id and its wheels.`);
  }
  if (new Set(axles.map(a => a.id)).size !== axles.length) return stop(`Give each ${WHAT} axle an id of its own.`);
  if (!isList(balanced) || !balanced.every(set => isList(set) && set.every(id => typeof id === "string"))) return stop(`Give ${WHAT} balanced as a list of sets, such as [["rear_wheel_left", "rear_wheel_right"]].`);
  if (!isList(limits)) return stop(`Give ${WHAT} limits as a list, such as [{ axle: "front", max: units.of("force", 15, "kN") }].`);
  const { weight } = spec, byForce = Array.isArray(weight) && (weight as MeasureRange)[0]?.kind === "force";
  const slope = (value: Measure | undefined, name: string) => amount(value, "slope", "m/m", name, 'units.of("slope", 5, "%")');
  const slopes = ground === "level" ? null : object(ground, GROUND, 'ground as "level", or as a grade and a crossSlope');
  return {
    partId, axles, balanced,
    weight: byForce ? { forceN: forces(weight, "weight") } : { massKg: range(weight, "mass", "kg", "weight", 'units.of("mass", 2000, "kg")') },
    center: place(spec.center, "center"),
    grade: slopes ? slope(slopes.grade, "ground.grade") : 0, crossSlope: slopes ? slope(slopes.crossSlope, "ground.crossSlope") : 0,
    ...(drawbar === undefined ? {} : (({ pull, down, at }) => ({ drawbar: { backN: forces(pull, "drawbar.pull"), downN: forces(down, "drawbar.down"), at: place(at, "drawbar.at") } }))(object(drawbar, DRAWBAR, "drawbar"))),
    ...(springs === undefined ? {} : (({ rates, offFlat }) => ({ springs: {
      rateNPerM: Object.fromEntries(Object.entries(object(rates, new Set(axles.flatMap(a => a.wheels)), "springs.rates")).map(([id, rate]) => [id, range(rate, "linear_stiffness", "N/m", `springs.rates.${id}`, 'units.of("linear_stiffness", 700, "kN/m")')])),
      offFlatM: amount(offFlat, "length", "m", "springs.offFlat", "units.mm(5)"),
    } }))(object(springs, SPRINGS, "springs"))),
    limits: limits.map(limit => {
      object<object>(limit, LIMIT, "limit");
      const { axle, wheel, max, min }: { axle?: string; wheel?: string; max?: Measure; min?: Measure } = limit;
      const id = axle ?? wheel;
      if (typeof id !== "string" || axle !== undefined && wheel !== undefined) return stop(`Name one axle or one wheel in each ${WHAT} limit.`);
      const force = (value: Measure, name: string) => { const n = amount(value, "force", "N", `limit ${name}`, 'units.of("force", 15, "kN")'); return [n, n] as const; };
      return { on: axle === undefined ? "wheel" as const : "axle" as const, id, ...(max === undefined ? {} : { maxN: force(max, "max") }), ...(min === undefined ? {} : { minN: force(min, "min") }) };
    }),
  };
}

const force = (value: number): Measure => ({ kind: "force", value });
const length = (mm: number): Measure => ({ kind: "length", value: mm / 1000 });
const spread = ([low, high]: readonly [number, number]): MeasureRange => [force(low), force(high)];

/** How hard each wheel of a placed vehicle presses on the ground, as ranges that hold every case of what was declared. */
export async function wheelLoads(ctx: ScriptContext, spec: WheelLoadSpec): Promise<WheelLoadReport> {
  // Read before the first await: the engine loads lazily, and a script may reuse its object meanwhile.
  const ask = read(spec);
  const { checkWheelLoads } = await import("@permitzip/bim-moves");
  const answer = onWorking(ctx, WHAT, model => checkWheelLoads(model, ask));
  if ("refused" in answer) return stop(`${WHAT}: ${answer.refused}`);
  const { wheels, axles, totalN, ...rest } = answer;
  const row = ({ id, loadN, mayLift }: (typeof axles)[number]): WheelLoadInfo => ({ id, load: loadN && spread(loadN), mayLift });
  return {
    ...rest, total: spread(totalN), axles: axles.map(row),
    wheels: wheels.map(w => ({ ...row(w), axle: w.axle, at: { x: length(w.xMm), y: length(w.yMm) }, radius: length(w.radiusMm) })),
  };
}
