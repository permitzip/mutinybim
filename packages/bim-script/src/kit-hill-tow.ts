// SPDX-License-Identifier: Apache-2.0
import { copyPlainData } from "@permitzip/bim-kernel";
import type { HillMove, HillSlopes, HillTowAnswer, PartHillTow, PartHillTowAsk } from "@permitzip/bim-moves";
import type { Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import { asForces, isList, rangesFor, stop, type MeasureRange, type PlaceRange } from "./measure-ranges";
import { knownOptionKeys } from "./option-keys";
import { onWorking } from "./working";

/** The lowest and the highest, as plain shares of a load: [0.45, 0.55]. */
export type ShareRange = readonly [low: number, high: number];
/** The most a tire pushes along the ground over the load on it: before it slips, and once it slides or spins. Each is taken as you state it, even if spinning is the higher one. Leave one out if nobody measured it, and what rests on it is not_proven. */
export interface HillGrip { holding?: ShareRange; spinning?: ShareRange }
export interface HillTrailerSpec {
  /** All of it, load included: a mass or a force. */
  weight: MeasureRange;
  /** Its center of mass, on its center line: how far from the hitch, and how high above the ground. */
  center: { fromHitch: MeasureRange; up: MeasureRange };
  /** One or two axles, by distance from the hitch, nearest first. Its wheels only roll: no brakes. */
  axles: readonly Measure[];
  /** Left wheel to right wheel, on a cross slope. */
  track?: Measure;
  /** Rolling drag of its wheels over the load on them, with snow, mud or sand pushed aside. */
  drag: ShareRange;
  /** Push down on the vehicle at the hitch. Two axles only: one axle settles it, and on a slope it can lift. */
  down?: MeasureRange;
  /** Where the vehicle holds it, in the vehicle part's own frame, on its center line. */
  hitch: PlaceRange;
  /** On a cross slope: whether its wheels slide sideways. */
  grip?: HillGrip;
}
export interface HillTowSpec {
  /** A placed part with wheels that turn, modeled level, or its id. */
  part: string | { readonly id: string };
  /**
   * Its two axles, and every wheel that stands on the ground, by the id of its piece in the part's model. Each is drawn
   * round about its axle, and nothing else on the part reaches the ground.
   */
  axles: readonly { id: string; wheels: readonly string[] }[];
  /** All of it, load and driver included: a mass or a force. */
  weight: MeasureRange;
  /** Its center of mass, load included. */
  center: PlaceRange;
  /** grade rises ahead and crossSlope rises to the left, both rise over run in plan. Below zero the rear is uphill, so up means backing up. */
  ground: { grade: Measure; crossSlope: Measure };
  /** Rolling drag of its wheels over the load on them, with snow, mud or sand pushed aside. */
  drag: ShareRange;
  /** Which axles drive. Both only when locked together. lighterSide is for an open differential: the lighter wheel's part of the axle's load, at most 0.5. Left out, the two share by load. */
  drives: { axles: readonly string[]; between?: "locked"; lighterSide?: ShareRange };
  /** Which axles brake. Both only when locked, or braked in step with load. */
  brakes: { axles: readonly string[]; between?: "locked" };
  grip: {
    /** before_drag: the whole push of the tire, as a wheel torque test gives it. after_drag: what was left once drag was off, as a pull at the hitch gives it. */
    counts: "before_drag" | "after_drag";
    /** after_drag only: what that test had lost to drag, over the load on its own driven wheels. */
    lostInTest?: ShareRange;
    /** By axle id. */
    axles: Readonly<Record<string, HillGrip>>;
  };
  tow?: HillTrailerSpec;
}
/** met: it works in every case of what was declared. short: in none. not_proven: in some, or a grip wasn't stated. */
export type HillVerdict = HillMove["verdict"];
/** gripNeeded is as the stated grip counts it, and null when a wheel may lift or it may tip. */
export interface HillMoveReport extends Omit<HillMove, "forceN" | "axleLoadN" | "hitch" | "towAxleLoadN"> {
  force: MeasureRange | null;
  axleLoads: Readonly<Record<string, MeasureRange>> | null;
  hitch: { along: MeasureRange; down: MeasureRange } | null;
  towAxleLoads: readonly MeasureRange[] | null;
}
export interface HillSlopeReport { sureUpTo: Measure | null; sureNotAt: Measure | null }
export interface HillTowReport extends Pick<PartHillTow, "partId" | "forwardDeg" | "spinning"> {
  up: HillMoveReport;
  hold: HillMoveReport;
  down: HillMoveReport & Pick<HillTowAnswer["down"], "driven">;
  slopes: { up: HillSlopeReport; hold: HillSlopeReport; down: HillSlopeReport };
}

const WHAT = "checks.hillTow";
const OPTIONS = knownOptionKeys<HillTowSpec>({ part: true, axles: true, weight: true, center: true, ground: true, drag: true, drives: true, brakes: true, grip: true, tow: true });
const AXLE = knownOptionKeys<HillTowSpec["axles"][number]>({ id: true, wheels: true });
const GROUND = knownOptionKeys<HillTowSpec["ground"]>({ grade: true, crossSlope: true });
const DRIVES = knownOptionKeys<HillTowSpec["drives"]>({ axles: true, between: true, lighterSide: true });
const BRAKES = knownOptionKeys<HillTowSpec["brakes"]>({ axles: true, between: true });
const GRIP = knownOptionKeys<HillTowSpec["grip"]>({ counts: true, lostInTest: true, axles: true });
const SHARES = knownOptionKeys<HillGrip>({ holding: true, spinning: true });
const TOW = knownOptionKeys<HillTrailerSpec>({ weight: true, center: true, axles: true, track: true, drag: true, down: true, hitch: true, grip: true });
const CENTER = knownOptionKeys<HillTrailerSpec["center"]>({ fromHitch: true, up: true });
const { object, amount, lengths, forces, place, slope, weight } = rangesFor(WHAT);

function shares(value: ShareRange | undefined, name: string): ShareRange {
  if (!isList(value) || value.length !== 2 || !value.every(Number.isFinite)) return stop(`Give ${WHAT} ${name} as plain shares of the load, lowest and highest, such as [0.02, 0.03].`);
  return value[0] <= value[1] ? value : stop(`Give ${WHAT} ${name} lowest first. Its first number is larger than its second.`);
}
function gripOf(value: HillGrip, name: string): HillGrip {
  const { holding, spinning } = object(value, SHARES, name);
  return { ...(holding === undefined ? {} : { holding: shares(holding, `${name}.holding`) }), ...(spinning === undefined ? {} : { spinning: shares(spinning, `${name}.spinning`) }) };
}
function acting<T extends HillTowSpec["brakes"]>(value: T, options: ReadonlySet<string>, name: string): T {
  const wheels = object(value, options, name, ', such as { axles: ["front"] }');
  return isList(wheels.axles) ? wheels : stop(`Give ${WHAT} ${name}.axles as a list of axle ids.`);
}

/** Where a number is that isn't one, so a whole declaration isn't blamed for it. */
function notNumber(value: unknown, at = "", depth = 0): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? null : at;
  if (typeof value !== "object" || value === null || depth > 6) return null;
  for (const [key, { value: inner }] of Object.entries(Object.getOwnPropertyDescriptors(value) as Record<string, PropertyDescriptor>)) {
    const found = notNumber(inner, Array.isArray(value) ? at : at ? `${at}.${key}` : key, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

function read(request: HillTowSpec): PartHillTowAsk {
  const spec = object(copyPlainData(request, () => {
    const wrong = notNumber(request);
    return stop(wrong ? `${WHAT} ${wrong} isn't a number.` : `Give ${WHAT} plain data, and leave an option out instead of passing undefined.`);
  }, undefined, { optional: ["tow"] }), OPTIONS, "its options");
  const { part, axles, tow } = spec, partId = typeof part === "string" ? part : part?.id;
  if (typeof partId !== "string" || !partId) return stop(`Give ${WHAT} a placed part, or its id, as part.`);
  if (!isList(axles)) return stop(`Give ${WHAT} axles, such as [{ id: "front", wheels: ["front_wheel_left", "front_wheel_right"] }].`);
  for (const axle of axles) {
    object<HillTowSpec["axles"][number]>(axle, AXLE, "axle");
    if (typeof axle.id !== "string" || !axle.id || !isList(axle.wheels) || !axle.wheels.length) return stop(`Give each ${WHAT} axle an id and its wheels.`);
  }
  const ground = object(spec.ground, GROUND, "ground", " as a grade and a crossSlope"), grip = object(spec.grip, GRIP, "grip");
  if (grip.counts !== "before_drag" && grip.counts !== "after_drag") return stop(`Say what the grip given to ${WHAT} counts: "before_drag" or "after_drag".`);
  const drives = acting(spec.drives, DRIVES, "drives"), brakes = acting(spec.brakes, BRAKES, "brakes");
  const trailer = (t: HillTrailerSpec): NonNullable<PartHillTowAsk["tow"]> => {
    const { fromHitch, up } = object(object(t, TOW, "tow").center, CENTER, "tow.center", " as fromHitch and up");
    if (!isList(t.axles)) return stop(`Give ${WHAT} tow.axles as distances from the hitch, such as [units.mm(2300)].`);
    return {
      weight: weight(t.weight, "tow.weight"), center: { awayM: lengths(fromHitch, "tow.center.fromHitch"), upM: lengths(up, "tow.center.up") },
      axlesAwayM: t.axles.map(a => amount(a, "length", "m", "tow.axles", "units.mm(2300)")), drag: shares(t.drag, "tow.drag"), hitch: place(t.hitch, "tow.hitch"), grip: t.grip === undefined ? {} : gripOf(t.grip, "tow.grip"),
      ...(t.track === undefined ? {} : { trackM: amount(t.track, "length", "m", "tow.track", "units.mm(1500)") }), ...(t.down === undefined ? {} : { downN: forces(t.down, "tow.down") }),
    };
  };
  return {
    partId, axles, weight: weight(spec.weight, "weight"), center: place(spec.center, "center"), grade: slope(ground.grade, "ground.grade"), crossSlope: slope(ground.crossSlope, "ground.crossSlope"),
    drag: shares(spec.drag, "drag"), drives: { ...drives, ...(drives.lighterSide === undefined ? {} : { lighterSide: shares(drives.lighterSide, "drives.lighterSide") }) }, brakes,
    gripCounts: grip.counts, ...(grip.lostInTest === undefined ? {} : { lostInTest: shares(grip.lostInTest, "grip.lostInTest") }),
    grip: Object.fromEntries(Object.entries(object(grip.axles, new Set(axles.map(a => a.id)), "grip.axles")).map(([id, one]) => [id, gripOf(one, `grip.axles.${id}`)])),
    ...(tow === undefined ? {} : { tow: trailer(tow) }),
  };
}

const moved = <T extends HillMove>({ forceN, axleLoadN, hitch, towAxleLoadN, ...rest }: T) => ({
  ...rest, force: forceN && asForces(forceN), hitch: hitch && { along: asForces(hitch.alongN), down: asForces(hitch.downN) },
  axleLoads: axleLoadN && Object.fromEntries(Object.entries(axleLoadN).map(([id, n]) => [id, asForces(n)])), towAxleLoads: towAxleLoadN && towAxleLoadN.map(asForces),
});
const limits = ({ sureUpTo, sureNotAt }: HillSlopes): HillSlopeReport => {
  const grade = (value: number | null): Measure | null => (value === null ? null : { kind: "slope", value });
  return { sureUpTo: grade(sureUpTo), sureNotAt: grade(sureNotAt) };
};

/** Whether a placed vehicle can pull, hold or lower a tow on a slope for the grip stated, as ranges that hold every case of what was declared. */
export async function hillTow(ctx: ScriptContext, spec: HillTowSpec): Promise<HillTowReport> {
  // Read before the first await: the engine loads lazily, and a script may reuse its object meanwhile.
  const ask = read(spec);
  const { checkHillTow } = await import("@permitzip/bim-moves");
  const answer = onWorking(ctx, WHAT, model => checkHillTow(model, ask));
  if ("refused" in answer) return stop(`${WHAT}: ${answer.refused}`);
  const { partId, forwardDeg, spinning, up, hold, down, slopes } = answer;
  return { partId, forwardDeg, spinning, up: moved(up), hold: moved(hold), down: moved(down), slopes: { up: limits(slopes.up), hold: limits(slopes.hold), down: limits(slopes.down) } };
}
