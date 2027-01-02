// SPDX-License-Identifier: Apache-2.0
import { copyPlainData } from "@permitzip/bim-kernel";
import type { PartWheelLoadAsk, PartWheelLoads } from "@permitzip/bim-moves";
import type { Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import { asForces, isList, rangesFor, stop, type MeasureRange, type PlaceRange } from "./measure-ranges";
import { knownOptionKeys } from "./option-keys";
import { onWorking } from "./working";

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
const GROUND = knownOptionKeys<Exclude<WheelLoadSpec["ground"], string>>({ grade: true, crossSlope: true });
const DRAWBAR = knownOptionKeys<NonNullable<WheelLoadSpec["drawbar"]>>({ pull: true, down: true, at: true });
const SPRINGS = knownOptionKeys<NonNullable<WheelLoadSpec["springs"]>>({ rates: true, offFlat: true });
const LIMIT = knownOptionKeys<{ axle: true; wheel: true; max: true; min: true }>({ axle: true, wheel: true, max: true, min: true });

const { object, amount, range, forces, place, slope, weight } = rangesFor(WHAT);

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
  const slopes = ground === "level" ? null : object(ground, GROUND, 'ground as "level", or as a grade and a crossSlope');
  return {
    partId, axles, balanced,
    weight: weight(spec.weight, "weight"),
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

const length = (mm: number): Measure => ({ kind: "length", value: mm / 1000 });

/** How hard each wheel of a placed vehicle presses on the ground, as ranges that hold every case of what was declared. */
export async function wheelLoads(ctx: ScriptContext, spec: WheelLoadSpec): Promise<WheelLoadReport> {
  // Read before the first await: the engine loads lazily, and a script may reuse its object meanwhile.
  const ask = read(spec);
  const { checkWheelLoads } = await import("@permitzip/bim-moves");
  const answer = onWorking(ctx, WHAT, model => checkWheelLoads(model, ask));
  if ("refused" in answer) return stop(`${WHAT}: ${answer.refused}`);
  const { wheels, axles, totalN, ...rest } = answer;
  const row = ({ id, loadN, mayLift }: (typeof axles)[number]): WheelLoadInfo => ({ id, load: loadN && asForces(loadN), mayLift });
  return {
    ...rest, total: asForces(totalN), axles: axles.map(row),
    wheels: wheels.map(w => ({ ...row(w), axle: w.axle, at: { x: length(w.xMm), y: length(w.yMm) }, radius: length(w.radiusMm) })),
  };
}
