// SPDX-License-Identifier: Apache-2.0
/**
 * How hard each wheel of a standing or steadily moving vehicle presses on the ground, as ranges that hold every answer.
 *
 * Only balance is used. The ground is a plane, a wheel can push and never pull, and each pushes at the middle of its
 * tread, square to the ground. Four wheels leave one thing balance can't settle: a low spot under one wheel moves load
 * to the others. So a wheel gets every load balance allows, whatever the frame, the springs or the floor do, and never
 * an even split. Wheels on a balancing beam, and spring rates on a stiff frame, are two facts that narrow it.
 *
 * Along the ground nothing is worked out, not even whether the tires grip. What drives, brakes or holds the vehicle acts
 * in the ground plane, so it can't change the balance of the whole vehicle. Inside a linkage it can: the tires push at
 * the ground and the frame pushes back at the pivot above it, which loads one wheel more than the other by an amount the
 * pivot's height and each axle's part of the push decide. So wheels share alike only where nothing pushes along the
 * ground, level and with no pull, and it is refused anywhere else.
 *
 * Left out: sliding, speeding up, braking hard, turning, wind, rolling drag and a shifting load.
 */
import { add, cosine, DEG_TO_RAD, exactly, middle, mul, neg, outward, reciprocal, root, sine, square, sub, type Interval } from "../interval";
import { openSureMost, type LinearRow } from "./sure-most";

/** Standard gravity. At sea level the real pull is up to about 0.3% either side of it. Widen the mass to cover that. */
export const STANDARD_GRAVITY = 9.80665;

/** Where a wheel touches, in the vehicle's own frame. */
export interface WheelContact { readonly id: string; readonly axle: string; readonly xMm: number; readonly yMm: number }
export interface WheelLoadLimit { readonly on: "axle" | "wheel"; readonly id: string; readonly maxN?: Interval; readonly minN?: Interval }
export type VehicleWeight = { readonly massKg: Interval } | { readonly forceN: Interval };
export const weightOf = (weight: VehicleWeight): Interval => ("massKg" in weight ? mul(given(weight.massKg), exactly(STANDARD_GRAVITY)) : given(weight.forceN));
/** Lengths are metres in the vehicle's own frame, with z above the ground its wheels stand on. */
export interface WheelLoadInput {
  readonly wheels: readonly WheelContact[];
  readonly weight: VehicleWeight;
  readonly center: { readonly x: Interval; readonly y: Interval; readonly z: Interval };
  /** Which way is ahead: degrees counterclockwise from +x. */
  readonly forwardDeg: number;
  /** Rise over run, in plan. Above zero the ground rises ahead, and to the left. */
  readonly grade: number;
  readonly crossSlope: number;
  /** Wheels one linkage makes share alike, such as both on one side of a tandem. Only level, with no pull. */
  readonly balanced: readonly (readonly string[])[];
  /** A steady pull straight back along the ground, and a push down square to it. Below zero the pull is a shove from behind. */
  readonly drawbar?: { readonly backN: Interval; readonly downN: Interval; readonly at: { readonly x: Interval; readonly y: Interval; readonly z: Interval } };
  /** Each wheel's load over how far it sinks, and how far any contact may sit above or below one flat plane. The frame between them doesn't twist. */
  readonly springs?: { readonly rateNPerM: Readonly<Record<string, Interval>>; readonly offFlatM: number };
  readonly limits: readonly WheelLoadLimit[];
}

export type WheelLoadVerdict = "met" | "short" | "not_proven";
export interface WheelLoadRow {
  readonly id: string;
  /** Every load it can carry while the vehicle stands. Null when it never does. */
  readonly loadN: Interval | null;
  /** It may carry nothing at all. */
  readonly mayLift: boolean;
}
/** A line between two contacts the vehicle could tip over, and the wheels that would come up. */
export interface WheelLoadTip { readonly over: readonly string[]; readonly lifts: readonly string[]; readonly sure: boolean }
export interface WheelLoadAnswer {
  readonly verdict: WheelLoadVerdict;
  readonly wheels: readonly (WheelLoadRow & { readonly axle: string })[];
  readonly axles: readonly WheelLoadRow[];
  /** What all the wheels carry together, square to the ground. */
  readonly totalN: Interval;
  /** What settled each wheel's share: balance alone, balance and the spring rates, or nothing, so each has a range. */
  readonly sharing: "statics" | "springs" | "range";
  /** Whether it tips: never, for some of what was declared, or for all of it. */
  readonly tips: "no" | "maybe" | "yes";
  readonly tipping: readonly WheelLoadTip[];
  readonly limits: readonly { readonly on: "axle" | "wheel"; readonly id: string; readonly verdict: WheelLoadVerdict }[];
  readonly reasons: readonly string[];
}

const MAX_WHEELS = 16;
const ZERO: Interval = [0, 0], MM = reciprocal(exactly(1000));
export const clean = (x: number): boolean => Number.isFinite(x) && Math.abs(x) <= 1e9;
export const ordered = ([lo, hi]: Interval): boolean => clean(lo) && clean(hi) && lo <= hi;
const total = (all: readonly Interval[]): Interval => all.reduce(add, ZERO);
/** An input in its base unit was rounded once getting there. */
export const given = ([lo, hi]: Interval): Interval => outward(lo, hi);

/** "a", "a and b", or "a, b and c". */
export const listed = (all: readonly string[]): string => (all.length < 3 ? all.join(" and ") : `${all.slice(0, -1).join(", ")} and ${all.at(-1) ?? ""}`);

/** What is wrong with a declaration, in words for whoever wrote it. */
export function wheelLoadIssue(q: WheelLoadInput): string | null {
  const ids = q.wheels.map(w => w.id), known = new Set(ids), axles = new Set(q.wheels.map(w => w.axle));
  if (ids.length < 3 || ids.length > MAX_WHEELS) return `Name 3 to ${MAX_WHEELS} wheels, each on an axle.`;
  if (known.size !== ids.length) return "Name each wheel once.";
  if (q.wheels.some(w => !clean(w.xMm) || !clean(w.yMm))) return "A wheel has no readable place.";
  const weight = "massKg" in q.weight ? q.weight.massKg : q.weight.forceN;
  if (!ordered(weight) || weight[0] <= 0) return "Give the vehicle's weight as a lowest and a highest, both above zero.";
  if (![q.center.x, q.center.y, q.center.z].every(ordered)) return "Give the center of mass as a lowest and a highest along x, y and z.";
  if (q.center.z[0] < 0) return "The center of mass can't be below the ground.";
  if (!clean(q.forwardDeg)) return "The way ahead isn't a readable angle.";
  if (![q.grade, q.crossSlope].every(s => clean(s) && Math.abs(s) <= 1)) return "Give a grade and cross slope of 100% or less.";
  const paired = q.balanced.flat();
  if (q.balanced.some(set => set.length < 2) || paired.some(id => !known.has(id)) || new Set(paired).size !== paired.length)
    return "Each balanced set needs two or more of the named wheels, and a wheel can be in one set.";
  const { drawbar, springs } = q;
  if (q.balanced.length && (q.grade !== 0 || q.crossSlope !== 0 || drawbar?.backN.some(n => n !== 0)))
    return "Balanced wheels share alike only on level ground with no pull. On a slope or under a pull the tires also push along the ground, below the linkage's pivot, and that loads one wheel more than the other. Leave balanced out for loads that hold either way. Whether the body leans over on its pivot isn't checked then.";
  if (drawbar && ![drawbar.backN, drawbar.downN, drawbar.at.x, drawbar.at.y, drawbar.at.z].every(ordered)) return "Give the drawbar's force and place as a lowest and a highest.";
  if (drawbar && (drawbar.downN[0] < 0 || drawbar.at.z[0] < 0)) return "The drawbar can't pull up, or sit below the ground.";
  if (springs) {
    if (Object.keys(springs.rateNPerM).some(id => !known.has(id)) || ids.some(id => !Object.hasOwn(springs.rateNPerM, id))) return "Give a spring rate for every named wheel, and no others.";
    if (Object.values(springs.rateNPerM).some(r => !ordered(r) || r[0] <= 0)) return "Give each spring rate as a lowest and a highest, both above zero.";
    if (!clean(springs.offFlatM) || springs.offFlatM < 0) return "Say how far the ground may be off flat, zero or more.";
  }
  for (const { on, id, maxN, minN } of q.limits) {
    if (!(on === "axle" ? axles : known).has(id)) return `A limit names ${on} "${id}", which isn't one of this vehicle's.`;
    if (!maxN && !minN) return `Give the limit on "${id}" a max, a min or both.`;
    if ([maxN, minN].some(n => n && (!ordered(n) || n[0] < 0))) return `The limit on "${id}" isn't a readable force.`;
  }
  return null;
}

/** One wheel, or wheels that share alike and so push like one at the middle of them. Sums run over its wheels. */
interface Support { readonly wheels: readonly WheelContact[]; readonly sumX: Interval; readonly sumY: Interval; readonly x: Interval; readonly y: Interval }
const metres = (mm: number): Interval => mul(exactly(mm), MM);

function supportsOf({ wheels, balanced }: WheelLoadInput): Support[] {
  const byId = new Map(wheels.map(w => [w.id, w]));
  const shared = new Set(balanced.flat());
  const sets = [...wheels.filter(w => !shared.has(w.id)).map(w => [w]), ...balanced.map(set => set.flatMap(id => byId.get(id) ?? []))];
  return sets.map(set => {
    const sumX = total(set.map(w => metres(w.xMm))), sumY = total(set.map(w => metres(w.yMm))), share = reciprocal(exactly(set.length));
    return { wheels: set, sumX, sumY, x: mul(sumX, share), y: mul(sumY, share) };
  });
}

/** Twice the area of a triangle, above zero when it runs counterclockwise. */
type Spot = Pick<Support, "x" | "y">;
const area = (a: Spot, b: Spot, c: Spot): Interval => sub(mul(sub(b.x, a.x), sub(c.y, a.y)), mul(sub(b.y, a.y), sub(c.x, a.x)));

export const aheadOf = (forwardDeg: number) => { const turn = mul(exactly(forwardDeg), DEG_TO_RAD); return { x: cosine(turn), y: sine(turn) }; };
/** Straight up's parts ahead and to the left along the ground z = grade * ahead + crossSlope * left, both measured level, and square to it. */
export function slopeParts(grade: number, crossSlope: number) {
  const g = exactly(grade), c = exactly(crossSlope), run = add([1, 1], square(g)), all = add(run, square(c));
  return { fore: mul(g, reciprocal(root(run))), left: mul(c, reciprocal(root(mul(run, all)))), square: reciprocal(root(all)) };
}
/** Straight up, and straight ahead along the ground, in the vehicle's frame. z is square to the ground. */
function directions({ forwardDeg, grade, crossSlope }: WheelLoadInput) {
  const ahead = aheadOf(forwardDeg), { fore, left, square: up } = slopeParts(grade, crossSlope);
  return { ahead, up: { x: sub(mul(fore, ahead.x), mul(left, ahead.y)), y: add(mul(fore, ahead.y), mul(left, ahead.x)), z: up } };
}

/** Everything the loads rest on, with each input widened for its own rounding. */
function forcesOf(q: WheelLoadInput) {
  const { ahead, up } = directions(q);
  const weight = weightOf(q.weight);
  const center = { x: given(q.center.x), y: given(q.center.y), z: given(q.center.z) };
  const bar = q.drawbar ?? { backN: ZERO, downN: ZERO, at: { x: ZERO, y: ZERO, z: ZERO } };
  const down = given(bar.downN), hitch = { x: given(bar.at.x), y: given(bar.at.y) };
  return { ahead, up, weight, center, down: [Math.max(0, down[0]), down[1]] as Interval, hitch, haul: mul(given(bar.backN), given(bar.at.z)) };
}
type Forces = ReturnType<typeof forcesOf>;

/**
 * Balance, as rows over [each support's load per wheel, weight, weight·x, weight·y, weight·z, haul, down, down·x, down·y].
 * Written this way each row is a plain sum, so no combination of the declared ranges is left out or made up.
 */
function balance(supports: readonly Support[], f: Forces, more: readonly Interval[] = []) {
  const s = supports.length, most = add(mul(f.weight, f.up.z), f.down)[1];
  const box: Interval[] = [
    ...supports.map((): Interval => [0, most]),
    f.weight, mul(f.weight, f.center.x), mul(f.weight, f.center.y), mul(f.weight, f.center.z),
    f.haul, f.down, mul(f.down, f.hitch.x), mul(f.down, f.hitch.y), ...more,
  ];
  const row = (loads: (support: Support) => Interval, rest: Readonly<Record<number, Interval>>, least: Interval, exact = false): LinearRow =>
    ({ terms: box.map((_, j) => { const one = supports[j]; return one ? loads(one) : rest[j - s] ?? ZERO; }), least, exact });
  const one: Interval = [1, 1], none = () => ZERO;
  const within = (whole: number, part: number, [lo, hi]: Interval): LinearRow[] =>
    [row(none, { [part]: one, [whole]: [-lo, -lo] }, ZERO), row(none, { [part]: [-1, -1], [whole]: [hi, hi] }, ZERO)];
  const rows = [
    row(u => exactly(u.wheels.length), { 0: neg(f.up.z), 5: [-1, -1] }, ZERO, true),
    row(u => u.sumX, { 1: neg(f.up.z), 3: f.up.x, 4: f.ahead.x, 6: [-1, -1] }, ZERO, true),
    row(u => u.sumY, { 2: neg(f.up.z), 3: f.up.y, 4: f.ahead.y, 7: [-1, -1] }, ZERO, true),
    ...within(0, 1, f.center.x), ...within(0, 2, f.center.y), ...within(0, 3, f.center.z), ...within(5, 6, f.hitch.x), ...within(5, 7, f.hitch.y),
  ];
  return { box, rows, most, first: s + 8 };
}

/** The load a set of wheels can carry, and an input combination the search found at each end. */
export interface WheelLoadEnds { readonly loadN: Interval; readonly lowAt: readonly number[]; readonly highAt: readonly number[] }
type LoadOf = (ids: ReadonlySet<string>) => WheelLoadEnds;

function loads(supports: readonly Support[], box: readonly Interval[], rows: readonly LinearRow[]): LoadOf | null {
  const most = openSureMost(box, rows);
  return most && (ids => {
    const weigh = (sign: number) => box.map((_, j) => sign * (supports[j]?.wheels.filter(w => ids.has(w.id)).length ?? 0));
    const high = most(weigh(1)), low = most(weigh(-1));
    return { loadN: [Math.max(0, -low.most), Math.max(0, high.most)], lowAt: low.at, highAt: high.at };
  });
}

/**
 * The same loads when every wheel's spring rate is known within a range and the ground is flat within a given amount.
 *
 * Wheel i carries k (sink - e), k in its range and e in [-off, off]. While every wheel is pressed, some k and e fit a
 * load N exactly when `kLow (sink - off) <= N <= kHigh (sink + off)`, and sinks follow one plane, so that is linear too.
 *
 * It must also be true that no wheel leaves the ground, or those rows would miss cases. One case in the middle is shown
 * to press every wheel. If the rows also keep every load above some number over zero, then nothing between that case
 * and any other can lift a wheel: the loads change smoothly, and would have to pass through the gap. Otherwise null.
 */
function sprung(q: WheelLoadInput, supports: readonly Support[], f: Forces): LoadOf | null {
  const { springs } = q;
  const basis = springs && widest(supports);
  if (!basis) return null;
  const [a, b, c] = basis, whole = reciprocal(area(a, b, c)), off = given([springs.offFlatM, springs.offFlatM])[1];
  /** How much of each of three wheels' sinks another's sink is. */
  const mix = (p: Spot) => [mul(area(p, b, c), whole), mul(area(a, p, c), whole), mul(area(a, b, p), whole)] as const;
  // Wheels that share alike give way like one spring: the linkage's middle sinks by the average of theirs.
  const rate = (u: Support): Interval => {
    const [lo, hi] = [0, 1].map(end => mul(exactly(u.wheels.length), reciprocal(total(u.wheels.map(w => reciprocal(exactly(given(springs.rateNPerM[w.id] ?? ZERO)[end] ?? 0)))))));
    return [lo?.[0] ?? 0, hi?.[1] ?? 0];
  };
  const plain = balance(supports, f);
  const { box, rows, first } = balance(supports, f, basis.map(u => [-off, add(mul(exactly(plain.most), reciprocal(exactly(rate(u)[0]))), exactly(off))[1]]));
  const touching = supports.flatMap((u, i): LinearRow[] => {
    const [low, high] = rate(u), share = mix(u);
    const row = (load: number, k: number): LinearRow => ({
      terms: box.map((_, j) => (j === i ? exactly(load) : j >= first ? mul(exactly(k), share[j - first] ?? ZERO) : ZERO)),
      least: mul(exactly(-Math.abs(k)), exactly(off)),
    });
    return [row(1, -low), row(-1, high)];
  });
  const found = loads(supports, box, [...rows, ...touching]);
  if (!found || !supports.every(u => found(new Set(u.wheels.slice(0, 1).map(w => w.id))).loadN[0] > 0)) return null;
  // The case in the middle: one value of everything, solved as three equations for the three sinks.
  const at = (x: Interval) => exactly(middle(x)), w = at(f.weight), down = at(f.down), haul = at(f.haul);
  const right = [
    add(mul(w, f.up.z), down),
    add(mul(w, sub(mul(at(f.center.x), f.up.z), mul(at(f.center.z), f.up.x))), sub(mul(down, at(f.hitch.x)), mul(haul, f.ahead.x))),
    add(mul(w, sub(mul(at(f.center.y), f.up.z), mul(at(f.center.z), f.up.y))), sub(mul(down, at(f.hitch.y)), mul(haul, f.ahead.y))),
  ] as const;
  const k = supports.map(u => at(rate(u))), shares = supports.map(mix);
  const sum = (weigh: (u: Support) => Interval, col: 0 | 1 | 2) => total(supports.map((u, i) => mul(mul(weigh(u), k[i] ?? ZERO), shares[i]?.[col] ?? ZERO)));
  const column = (col: 0 | 1 | 2) => [sum(u => exactly(u.wheels.length), col), sum(u => u.sumX, col), sum(u => u.sumY, col)] as const;
  type Three = readonly [Interval, Interval, Interval];
  const volume = (p: Three, r: Three, s: Three) => add(sub(
    mul(p[0], sub(mul(r[1], s[2]), mul(r[2], s[1]))), mul(p[1], sub(mul(r[0], s[2]), mul(r[2], s[0])))), mul(p[2], sub(mul(r[0], s[1]), mul(r[1], s[0]))));
  const [p, r, s] = [column(0), column(1), column(2)], over = reciprocal(volume(p, r, s));
  const sinks = [mul(volume(right, r, s), over), mul(volume(p, right, s), over), mul(volume(p, r, right), over)] as const;
  return shares.every(share => total(share.map((part, i) => mul(part, sinks[i] ?? ZERO)))[0] > 0) ? found : null;
}

/** The three supports that spread widest, or null when all of them stand in one line. */
function widest(supports: readonly Support[]): readonly [Support, Support, Support] | null {
  let best: readonly [Support, Support, Support] | null = null, most = 1e-6;
  supports.forEach((a, i) => supports.slice(i + 1).forEach((b, j) => supports.slice(i + j + 2).forEach(c => {
    const size = Math.abs(middle(area(a, b, c)));
    if (size > most) { most = size; best = [a, b, c]; }
  })));
  return best;
}

/** Each outside edge between supports, and the turning force that holds the vehicle down about it: below zero it goes over. */
function tippings(supports: readonly Support[], f: Forces): WheelLoadTip[] {
  const found = new Map<string, WheelLoadTip>(), heaviest = add(mul(f.weight, f.up.z), f.down)[1];
  const names = (all: readonly Support[]) => all.flatMap(u => u.wheels.map(w => w.id));
  for (const a of supports) for (const b of supports) {
    if (a === b) continue;
    const inside = supports.map(u => (u === a || u === b ? ZERO : area(a, b, u)));
    if (inside.some(t => t[1] < 0)) continue;
    const dx = sub(b.x, a.x), dy = sub(b.y, a.y);
    const reach = (p: Spot, lean: Interval): Interval => sub(mul(sub(mul(dx, sub(p.y, a.y)), mul(dy, sub(p.x, a.x))), f.up.z), lean);
    const lean = mul(f.center.z, sub(mul(dx, f.up.y), mul(dy, f.up.x)));
    const pressed = mul(f.down, sub(mul(dx, sub(f.hitch.y, a.y)), mul(dy, sub(f.hitch.x, a.x))));
    const pulled = mul(f.haul, sub(mul(dx, f.ahead.y), mul(dy, f.ahead.x)));
    const holds = sub(add(mul(f.weight, reach(f.center, lean)), pressed), pulled);
    if (holds[0] >= 0) continue;
    // Wheels in line with the edge read as a hair to either side of it. They could hold that much at most.
    const slack = Math.max(0, ...inside.map(t => -t[0])) * heaviest;
    const on = supports.filter((_, i) => middle(inside[i] ?? ZERO) <= 1e-9), lifts = names(supports.filter(u => !on.includes(u)));
    const key = lifts.join("\n"), sure = holds[1] < -2 * slack || (found.get(key)?.sure ?? false);
    if (lifts.length) found.set(key, { over: names(on), lifts, sure });
  }
  return [...found.values()];
}

const against = ([lo, hi]: Interval, { maxN, minN }: WheelLoadLimit): WheelLoadVerdict => {
  const max = maxN && given(maxN), min = minN && given(minN);
  if (max && lo > max[1] || min && hi < min[0]) return "short";
  return (!max || hi <= max[0]) && (!min || lo >= min[1]) ? "met" : "not_proven";
};
/** Loads are kept to a thousandth of a newton, always outward, so a stored answer reads the same on every machine. */
const kept = ([lo, hi]: Interval): Interval => [Math.max(0, Math.floor(lo * 1000 - 1e-3) / 1000), Math.ceil(hi * 1000 + 1e-3) / 1000];

/** The loads before they are judged. `loadOf` is null when no combination of the inputs leaves the vehicle standing. */
export function solveWheelLoads(q: WheelLoadInput): { readonly forces: Forces; readonly supports: readonly Support[]; readonly loadOf: LoadOf | null; readonly sharing: WheelLoadAnswer["sharing"] } | { readonly refused: string } {
  const refused = wheelLoadIssue(q);
  if (refused) return { refused };
  const supports = supportsOf(q), forces = forcesOf(q);
  if (!widest(supports)) return { refused: "The wheels stand in one line, so nothing keeps the vehicle from rolling over sideways." };
  const { box, rows } = balance(supports, forces), free = loads(supports, box, rows);
  const tight = supports.length > 3 && free ? sprung(q, supports, forces) : null;
  return { forces, supports, loadOf: tight ?? free, sharing: supports.length === 3 ? "statics" : tight ? "springs" : "range" };
}

export function wheelLoads(q: WheelLoadInput): WheelLoadAnswer | { readonly refused: string } {
  const solved = solveWheelLoads(q);
  if ("refused" in solved) return solved;
  const { forces, supports, loadOf, sharing } = solved, tipping = tippings(supports, forces);
  const tips = tipping.some(t => t.sure) ? "yes" : tipping.length ? "maybe" : "no";
  const row = (id: string, ids: readonly string[]): WheelLoadRow => {
    const loadN = loadOf && tips !== "yes" ? kept(loadOf(new Set(ids)).loadN) : null;
    return { id, loadN, mayLift: loadN === null || loadN[0] === 0 };
  };
  const wheels = q.wheels.map(({ id, axle }) => ({ ...row(id, [id]), axle }));
  const axles = [...new Set(q.wheels.map(w => w.axle))].map(id => row(id, q.wheels.filter(w => w.axle === id).map(w => w.id)));
  const limits = q.limits.map(limit => {
    const load = (limit.on === "axle" ? axles : wheels).find(r => r.id === limit.id)?.loadN;
    return { on: limit.on, id: limit.id, verdict: load ? against(load, limit) : "not_proven" as const };
  });
  const verdict = tips === "yes" || limits.some(l => l.verdict === "short") ? "short" : tips === "no" && limits.every(l => l.verdict === "met") ? "met" : "not_proven";
  const light = tips === "no" ? wheels.filter(w => w.mayLift).map(w => w.id) : [];
  const reasons = [
    ...tipping.filter(t => t.sure || tips !== "yes").map(t => `${t.sure ? "It tips" : "It may tip"} over ${listed(t.over)}, lifting ${listed(t.lifts)}.`),
    ...limits.filter(l => l.verdict !== "met" && tips !== "yes").map(l => (l.verdict === "short" ? `The load on ${l.id} breaks its limit in every case.` : `The load on ${l.id} isn't inside its limit in every case.`)),
    ...(loadOf || tips === "yes" ? [] : ["No case was found where it stands, so there are no loads to give."]),
    ...(light.length ? [`It doesn't tip, but ${listed(light)} may ${light.length > 1 ? "each " : ""}carry nothing.`] : []),
    ...(q.springs && sharing === "range" ? ["A wheel may leave the ground, so the spring rates weren't used."] : []),
  ];
  return { verdict, wheels, axles, totalN: kept(add(mul(forces.weight, forces.up.z), forces.down)), sharing, tips, tipping, limits, reasons };
}
