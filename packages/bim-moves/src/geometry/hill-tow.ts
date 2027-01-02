// SPDX-License-Identifier: Apache-2.0
/**
 * Can a two-axle vehicle pull, hold or lower a towed load on a slope, for a grip the caller states?
 *
 * Only steady balance is used: two free bodies, the vehicle and the tow, joined by one hitch force. Every answer is a
 * range that holds every case inside the stated ranges. `wheelLoads` finds each wheel's share with a search over sums.
 * The grip needed is one sum over another, so this works the two axles by leverage instead, from the same slope parts
 * and weights. A test holds the two to the same axle loads.
 *
 * Why corners are enough. With the slope fixed, every load and every force here, times the axle spacing (and, for a
 * one-axle tow, times its axle distance and its drag times the hitch height), is a plain sum of products with each input
 * at most once in each product. So force over load is (p + q t)/(c + d t) in any one input t. That only rises or only
 * falls while the load stays above zero, so its ends are at the corners of the box. Along and across together, over one
 * axle's load, move on a straight line as t moves, so the length of that pair is also greatest at a corner. Its least can
 * be inside, so the low end is built from the least of each part. The slope itself is cut into thin cells instead.
 *
 * Left and right. Each wheel's push and drag go with its load, and on a cross slope more load is on the downhill wheels,
 * while the weight's pull along the slope stays at the center of mass. So the two turn the vehicle, and the front and
 * rear wheels must hold that turn sideways. Balance can't say which axle takes the load that moved, so it may be either
 * one, or both in any share. Each axle's push over its load is ranged over every corner first and taken whole after, so
 * the rest is again one sum over one load. A center of mass to one side turns it too, even with no cross slope.
 *
 * The tire carries the whole push, its own drag included, together with any sideways push. So the need is worked out
 * whole, across and along combined, and only then is what the grip test had already lost taken off. Combining a net pull,
 * or doubling one for an open differential, gives a wrong answer.
 *
 * There is no surface table here. Grip and drag are the caller's.
 */
import { add, exactly, middle, mul, neg, reciprocal, root, square, sub, type Interval } from "../interval";
import { clean, given, listed, ordered, slopeParts, weightOf, type VehicleWeight, type WheelLoadVerdict } from "./wheel-load";

/** The most a tire pushes along the ground over the load on it. Leave one out if nobody has measured it: the answer is then not proven. */
export interface StatedGrip { readonly holding?: Interval; readonly spinning?: Interval }
export interface TowingAxle {
  readonly id: string;
  /** Along the vehicle, ahead is plus. */
  readonly aheadM: Interval;
  /** Left wheel to right wheel. */
  readonly trackM: number;
  readonly grip: StatedGrip;
}
export interface HillTow {
  readonly weight: VehicleWeight;
  /** From the hitch, away from the vehicle, and up from the ground. */
  readonly center: { readonly awayM: Interval; readonly upM: Interval };
  /** One or two axles by distance from the hitch, nearest first. */
  readonly axlesAwayM: readonly number[];
  /** Left wheel to right wheel, on a cross slope. */
  readonly trackM?: number;
  readonly drag: Interval;
  /** Push down on the vehicle at the hitch, square to the ground; below zero it lifts. Two axles only: one axle settles it. */
  readonly downN?: Interval;
  readonly hitch: { readonly aheadM: Interval; readonly upM: Interval };
  readonly grip: StatedGrip;
}
/** Two axles are worked out only when they turn together, or brake in step with load. */
export interface ActingAxles { readonly axles: readonly string[]; readonly between?: "locked" }
export interface HillTowInput {
  readonly weight: VehicleWeight;
  readonly center: { readonly aheadM: Interval; readonly leftM: Interval; readonly upM: Interval };
  /** The front one first. */
  readonly axles: readonly [TowingAxle, TowingAxle];
  /** Rolling drag of every wheel over the load on it, with snow, mud or sand pushed aside. */
  readonly drag: Interval;
  /** `lighterSide` is for an open differential: the lighter wheel's part of the axle's load. Without it left and right share by load. */
  readonly drives: ActingAxles & { readonly lighterSide?: Interval };
  readonly brakes: ActingAxles;
  /** Whether drag had already come off the stated grip when it was measured, and then how much, over the load on the test's own driven wheels. */
  readonly gripCounts: "before_drag" | "after_drag";
  readonly lostInTest?: Interval;
  /** As `wheelLoads` takes them: the ground rises ahead, and to the left. Below zero the rear is uphill, so going up is backing up. */
  readonly grade: number;
  readonly crossSlope: number;
  readonly tow?: HillTow;
}

export interface HillMove {
  readonly verdict: WheelLoadVerdict;
  /** What the driving or braked wheels need, as the stated grip counts it. Null when a wheel may lift or it may tip. */
  readonly gripNeeded: Interval | null;
  /** What the other axles and the tow need, to not slide sideways. Empty when nothing pushes it sideways: no cross slope, and its weight on the center line. */
  readonly sideGripNeeded: Readonly<Record<string, Interval>>;
  /** What those wheels must put on the ground along the slope, every other wheel's drag included. */
  readonly forceN: Interval | null;
  readonly axleLoadN: Readonly<Record<string, Interval>> | null;
  /** On the vehicle. Above zero the tow pulls away from it, and presses down on it. */
  readonly hitch: { readonly alongN: Interval; readonly downN: Interval } | null;
  readonly towAxleLoadN: readonly Interval[] | null;
  /** Whether every wheel stays down and nothing goes over sideways. */
  readonly stands: "yes" | "maybe" | "no";
  readonly reasons: readonly string[];
}
export interface HillDown extends HillMove {
  /** Whether drag beats the slope, so the driving wheels must push it down, the grip that needs, and what the other axles and the tow then need sideways. */
  readonly driven: { readonly needed: "yes" | "maybe" | "no"; readonly gripNeeded: Interval | null; readonly sideGripNeeded: HillMove["sideGripNeeded"] };
}
export interface HillSlopes {
  /** Every slope from level to this one is sure to work. Null when even level isn't. */
  readonly sureUpTo: number | null;
  /** The gentlest slope found that is sure not to, past `sureUpTo`. Null when none was found up to 100%. */
  readonly sureNotAt: number | null;
}
export interface HillTowAnswer {
  readonly up: HillMove; readonly hold: HillMove; readonly down: HillDown;
  readonly slopes: { readonly up: HillSlopes; readonly hold: HillSlopes; readonly down: HillSlopes };
  readonly spinning: {
    /** With its wheels spinning it still climbs. */ readonly climbs: WheelLoadVerdict;
    /** They at least stop it sliding back. */ readonly holds: WheelLoadVerdict;
    /** Sliding down with the braked wheels locked, it stops. */ readonly stopsSlide: WheelLoadVerdict;
    readonly outcome: "keeps climbing" | "sits and spins" | "slides back, brakes stop it" | "slides away" | "not proven";
  };
}

/** The tow's own name among the axles' ids. */
const TOW = "the tow";
const ZERO: Interval = [0, 0], HALF: Interval = [0.5, 0.5];
const hull = (a: Interval | null | undefined, b: Interval): Interval => (a ? [Math.min(a[0], b[0]), Math.max(a[1], b[1])] : b);
const size = ([lo, hi]: Interval): Interval => (lo >= 0 ? [lo, hi] : hi <= 0 ? [-hi, -lo] : [0, Math.max(-lo, hi)]);
const over = (a: Interval, b: Interval): Interval => mul(a, reciprocal(b));
const middleOf = ({ axles: [front, rear] }: HillTowInput) => (middle(front.aheadM) + middle(rear.aheadM)) / 2;
/** A cross slope pushes it sideways, and a center of mass to one side turns it. */
const pushedAside = (q: HillTowInput) => q.crossSlope !== 0 || q.center.leftM.some(y => y !== 0);
const signed = (plus: boolean, x: Interval): Interval => (plus ? x : neg(x));

/** What is wrong with a declaration, in words for whoever wrote it. */
export function hillTowIssue(q: HillTowInput): string | null {
  const [front, rear] = q.axles, known = [front.id, rear.id], { tow } = q;
  const within = (r: Interval, name: string, least = 0, most = Infinity) => (ordered(r) && r[0] >= least && r[1] <= most ? null : `Give ${name} as a lowest and a highest${most === Infinity ? least === 0 ? ", zero or more" : "" : `, from ${least} to ${most}`}.`);
  const grip = ({ holding = ZERO, spinning = ZERO }: StatedGrip, name: string) => within(holding, `the holding grip of ${name}`, 0, 3) ?? within(spinning, `the spinning grip of ${name}`, 0, 3);
  const weight = (w: VehicleWeight, name: string) => { const r = "massKg" in w ? w.massKg : w.forceN; return ordered(r) && r[0] > 0 ? null : `Give ${name} weight as a lowest and a highest, both above zero.`; };
  const acting = ({ axles, between }: ActingAxles, name: string) =>
    (!axles.length || axles.some(a => !known.includes(a)) || new Set(axles).size !== axles.length ? `Name the ${name} axles: ${listed(known)}, or one of them.`
      : between !== undefined && between !== "locked" ? `For the ${name} axles, between can only be "locked", for two axles that turn together.${name === "driving" ? " For an open differential, give lighterSide." : ""}`
      : axles.length === 2 && between !== "locked" ? `Two ${name} axles are worked out only when they are locked together. Say between: "locked", or name the one that slips first.` : null);
  const wrong = weight(q.weight, "the vehicle's") ?? within(q.center.aheadM, "the center of mass along the vehicle", -Infinity) ?? within(q.center.leftM, "the center of mass across the vehicle", -Infinity)
    ?? within(q.center.upM, "the height of the center of mass above the ground") ?? within(q.drag, "the vehicle's drag", 0, 1) ?? grip(front.grip, front.id) ?? grip(rear.grip, rear.id)
    ?? acting(q.drives, "driving") ?? acting(q.brakes, "braked");
  if (wrong) return wrong;
  if (front.id === rear.id) return "Give each axle an id of its own.";
  if (known.includes(TOW)) return `"${TOW}" is what this check calls the tow. Give that axle another id.`;
  if (!(front.aheadM[0] - rear.aheadM[1] > 0.1)) return "The front axle must be ahead of the rear one.";
  if (![q.grade, q.crossSlope].every(s => clean(s) && Math.abs(s) <= 1)) return "Give a grade and cross slope of 100% or less.";
  const { lostInTest, drives: { lighterSide } } = q;
  if (q.gripCounts === "before_drag" ? lostInTest : !lostInTest) return lostInTest ? "Grip stated before drag had lost nothing. Leave lostInTest out." : "Grip stated after drag had already lost some of it. Say how much as lostInTest, over the load on the test's own driven wheels.";
  if (lostInTest && within(lostInTest, "lostInTest", 0, 1)) return within(lostInTest, "lostInTest", 0, 1);
  if (lighterSide) {
    if (within(lighterSide, "lighterSide", 0, 0.5)) return within(lighterSide, "lighterSide", 0, 0.5);
    if (lighterSide[0] === 0) return "A driving wheel that may carry nothing can't be worked out with an open differential.";
    if (q.drives.axles.length > 1) return "An open differential is worked out for one driving axle only.";
  }
  if (!tow) return null;
  const [near = NaN, far] = tow.axlesAwayM, { hitch } = tow;
  const towWrong = weight(tow.weight, "the tow's") ?? within(tow.center.awayM, "how far the tow's center of mass is from the hitch") ?? within(tow.center.upM, "the height of the tow's center of mass")
    ?? within(tow.drag, "the tow's drag", 0, 1) ?? grip(tow.grip, TOW) ?? within(hitch.aheadM, "the hitch along the vehicle", -Infinity) ?? within(hitch.upM, "the height of the hitch above the ground");
  if (towWrong) return towWrong;
  if (tow.axlesAwayM.length > 2 || !(near > 0) || !clean(near) || far !== undefined && !(clean(far) && far - near > 0.1)) return "Give the tow one or two axles, by distance from the hitch, nearest first.";
  if (far === undefined) { if (tow.downN) return "A one-axle tow settles its own push at the hitch. Leave down out."; }
  else if (!tow.downN || !ordered(tow.downN)) return "A two-axle tow needs its push down at the hitch stated: a lowest and a highest.";
  if (hitch.aheadM[0] <= middleOf(q) && hitch.aheadM[1] >= middleOf(q)) return "The hitch must be nearer one axle than the other.";
  const { trackM } = tow;
  if (trackM !== undefined && (!clean(trackM) || trackM < 0)) return "Give the track of the tow's axle, left wheel to right wheel, as zero or more.";
  if (q.crossSlope !== 0) {
    if (far !== undefined) return "A two-axle tow is worked out with no cross slope only: balance can't say how much of its sideways push the hitch takes.";
    if (trackM === undefined) return "On a cross slope, give the track of the tow's axle, so its tipping can be checked.";
  }
  return null;
}

/** spin: its wheels turn on the spot. drive: coming down where the slope alone won't do it, so the driving wheels push. */
type Kind = "up" | "hold" | "down" | "spin" | "drive";
const drives = (kind: Kind) => kind !== "hold" && kind !== "down";
/** Every way to take the low or the high end of each range. One that only rounding made wide is taken whole. */
const corners = (ranges: readonly Interval[]): Interval[][] => ranges.reduce<Interval[][]>((all, r) => {
  const ends = r[1] - r[0] <= 1e-12 * Math.abs(r[1]) ? [r] : [exactly(r[0]), exactly(r[1])];
  return all.flatMap(one => ends.map(end => [...one, end]));
}, [[]]);
/** Loads on two supports at a and b, a the larger, from their total and its moment. */
const split = (total: Interval, moment: Interval, a: Interval, b: Interval): readonly [Interval, Interval] => {
  const span = reciprocal(sub(a, b));
  return [mul(sub(moment, mul(b, total)), span), mul(sub(mul(a, total), moment), span)];
};

/** The tow by itself: its wheels' loads, and the pull away from the vehicle and push down that it gives the hitch. */
function towed(axles: readonly number[], downhill: boolean, climbing: boolean, s: { readonly along: Interval; readonly square: Interval }, w: Interval, b: Interval, h: Interval, z: Interval, r: Interval, push: Interval) {
  const along = signed(downhill, mul(w, s.along)), square = mul(w, s.square), dragsAway = downhill === climbing, [near = 1, far] = axles;
  const moment = add(mul(square, b), mul(h, along));
  if (far === undefined) {
    const load = over(sub(moment, mul(z, along)), add(exactly(near), signed(dragsAway, mul(r, z))));
    return { loads: [load], down: sub(square, load), pull: add(along, signed(dragsAway, mul(r, load))) };
  }
  const load = sub(square, push), pull = add(along, signed(dragsAway, mul(r, load)));
  return { loads: [...split(load, sub(moment, mul(z, pull)), exactly(far), exactly(near))].reverse(), down: push, pull };
}

interface Cell {
  readonly stands: HillMove["stands"]; readonly why: readonly string[];
  /** Null unless it stands. */
  readonly need: Interval | null; readonly force: Interval | null; readonly side: ReadonlyMap<string, Interval>;
  readonly loads: readonly Interval[]; readonly towLoads: readonly Interval[]; readonly along: Interval; readonly down: Interval;
  /** Downhill pull left after every wheel's drag, coming down. Below zero it must be driven. */
  readonly free: Interval;
}

/** Every answer for one thin cell of slope, steepness only: which end is uphill is the sign of `q.grade`. */
function cell(q: HillTowInput, [gentle, steep]: Interval, kind: Kind): Cell {
  // `fore` only rises with the grade and the other two only fall, so each end is taken by itself.
  const low = slopeParts(gentle, q.crossSlope), high = slopeParts(steep, q.crossSlope);
  const s = { along: hull(low.fore, high.fore), left: hull(low.left, high.left), square: hull(low.square, high.square) };
  const { tow, axles: [front, rear] } = q, frontUp = q.grade >= 0, across = q.crossSlope !== 0, aside = pushedAside(q), acting = drives(kind) ? q.drives : q.brakes;
  const acts = [front, rear].map(a => acting.axles.includes(a.id)), both = acting.axles.length === 2, own = acts[0] ? 0 : 1;
  const climbing = kind === "up", powered = climbing || kind === "drive", still = kind === "hold" || kind === "spin";
  const ahead = !!tow && tow.hitch.aheadM[0] > middleOf(q), towDownhill = frontUp !== ahead;
  const drag = given(q.drag), least = Math.max(0, drag[0]), lost = given(q.lostInTest ?? ZERO), xf = given(front.aheadM), xr = given(rear.aheadM), left = given(q.center.leftM);
  const half = (m: number) => mul(given(exactly(m)), HALF);
  /** At rest, drag may help by anything from nothing to all of it. */
  const towDrag: Interval = tow ? [still ? 0 : Math.max(0, given(tow.drag)[0]), given(tow.drag)[1]] : ZERO;
  /** What each wheel's drag adds to the push asked for. Against it, no credit is taken at the high end and all of it at the low end. */
  const adds = (e: number): Interval => (powered ? [least, drag[1]] : acts[e] ? (kind === "spin" ? [0, drag[1]] : [-drag[1], 0]) : [-drag[1], still ? 0 : -least]);
  const lighter = drives(kind) && q.drives.lighterSide ? given(q.drives.lighterSide) : HALF;
  /** `unlike` is how far two axles' drag can differ. */
  const open = drives(kind) && !!q.drives.lighterSide, unlike = drag[1] - (still ? 0 : least);
  // An open differential gives both wheels equal torque, so the lighter one works hardest: effort / (2 x its share).
  const uneven: Interval = [Math.max(1, reciprocal(mul([2, 2], exactly(lighter[1])))[0]), Math.max(1, reciprocal(mul([2, 2], exactly(lighter[0])))[1])];

  const seen: { [key in "front" | "rear" | "along" | "down" | "free" | "force" | "net" | "yFront" | "yRear" | "yAll" | "yTow"]?: Interval } = {}, towLoads: Interval[] = [];
  const see = (key: keyof typeof seen, x: Interval) => { seen[key] = hull(seen[key], x); };
  /** Room left before going over to either side, one pair for each body. */
  const rooms = new Map<string, Interval>();
  const lean = (body: string, support: Interval, toRight: Interval) => { [sub(support, toRight), add(support, toRight)].forEach((room, i) => { const key = `${body}|${i}`; rooms.set(key, hull(rooms.get(key), room)); }); };
  const fits: { readonly at: readonly Interval[]; readonly pulled: ReturnType<typeof towed>; readonly loads: readonly [Interval, Interval]; readonly wSquare: Interval; readonly wAlong: Interval; readonly total: Interval; readonly net: Interval }[] = [];
  /** Push uphill over load, for either axle at any corner. */
  let uphill: Interval | undefined;
  const box = [weightOf(q.weight), given(q.center.aheadM), given(q.center.upM),
    ...(tow ? [weightOf(tow.weight), given(tow.center.awayM), given(tow.center.upM), given(tow.hitch.upM), towDrag, tow.downN ? given(tow.downN) : ZERO, given(tow.hitch.aheadM)] : [])];
  // Drag pulling a one-axle tow under its hitch presses its wheels down harder. Where drag x hitch height reaches the axle's
  // distance, balance has no answer, and the corners say nothing of the cases between them.
  const digsIn = !!tow && tow.axlesAwayM.length === 1 && towDownhill !== climbing
    && sub(exactly(tow.axlesAwayM[0] ?? 0), mul(exactly(towDrag[1]), exactly(given(tow.hitch.upM)[1])))[0] <= 0;
  for (const at of corners(box)) {
    const [w = ZERO, x = ZERO, h = ZERO, tw = ZERO, b = ZERO, th = ZERO, z = ZERO, r = ZERO, push = ZERO, hx = ZERO] = at;
    const pulled = tow ? towed(tow.axlesAwayM, towDownhill, climbing, s, tw, b, th, z, r, push) : { loads: [], down: ZERO, pull: ZERO };
    const wSquare = mul(w, s.square), wAlong = mul(w, s.along), total = add(wSquare, pulled.down);
    const moment = add(sub(mul(wSquare, x), signed(frontUp, mul(h, wAlong))), add(mul(hx, pulled.down), signed(ahead, mul(z, pulled.pull))));
    const loads = split(total, moment, xf, xr);
    see("front", loads[0]); see("rear", loads[1]); see("along", pulled.pull); see("down", pulled.down);
    pulled.loads.forEach((n, i) => { towLoads[i] = hull(towLoads[i], n); });
    if (![...loads, ...pulled.loads].every(n => n[0] > 0)) continue;

    // Downhill pull on the whole train, and the tow's drag: all the vehicle's wheels must match it.
    const train = add(wAlong, signed(towDownhill, pulled.pull)), acted = both ? total : loads[own];
    see("free", sub(train, mul(drag, total)));
    let force = kind === "drive" ? neg(train) : train, net = over(force, acted);
    loads.forEach((n, e) => {
      const more = adds(e);
      net = add(net, mul(more, both ? over(n, total) : acts[e] ? [1, 1] : over(n, acted)));
      if (!acts[e]) force = add(force, mul(more, n));
    });
    see("force", force); see("net", net);
    fits.push({ at, pulled, loads, wSquare, wAlong, total, net });
    if (!aside) continue;
    const uphillBy = (e: number): Interval => (kind === "drive" ? adds(e) : neg(adds(e)));
    [0, 1].forEach(e => {
      // Both wheels of an open differential push alike, so only their drag goes with load. Two axles that share by load can still drag unalike.
      const mine = !acts[e] || open ? uphillBy(e) : both ? add(over(train, total), [-unlike, unlike]) : over(signed(kind !== "drive", force), loads[e] ?? ZERO);
      uphill = hull(uphill, mine);
    });
  }

  let most = 0;
  for (const { at: [w = ZERO, x = ZERO, h = ZERO, tw = ZERO, b = ZERO, th = ZERO, z = ZERO, r = ZERO, , hx = ZERO], pulled, loads, wSquare, wAlong, total, net } of fits) {
    // Sideways weight, and the tow's part of it at the hitch.
    let y: Interval = ZERO, atHitch: Interval = ZERO;
    const mine = mul(w, s.left);
    if (tow && across) {
      // The tow's drag goes with its load too, which turns it about the hitch.
      const all = mul(tw, s.left), turned = signed(towDownhill === climbing, r), [near = 1] = tow.axlesAwayM, [n = ZERO] = pulled.loads;
      const atAxle = mul(all, over(add(b, mul(turned, sub(z, th))), add(exactly(near), mul(turned, z))));
      atHitch = sub(all, atAxle);
      see("yTow", over(atAxle, n));
      lean("The tow", mul(n, half(tow.trackM ?? 0)), sub(mul(th, all), mul(z, atHitch)));
    }
    const roll = add(neg(mul(wSquare, left)), add(mul(h, mine), mul(z, atHitch)));
    if (aside) {
      const turn = signed(frontUp, sub(mul(uphill ?? ZERO, neg(roll)), mul(left, wAlong)));
      const ys = split(add(mine, atHitch), add(add(mul(mine, x), mul(atHitch, hx)), turn), xf, xr);
      see("yFront", over(ys[0], loads[0])); see("yRear", over(ys[1], loads[1])); see("yAll", over(add(mine, atHitch), total));
      if (!both) y = over(ys[own], loads[own]);
    }
    lean("It", add(mul(loads[0], half(front.trackM)), mul(loads[1], half(rear.trackM))), roll);
    most = Math.max(most, root(add(square(mul(exactly(Math.max(0, net[1])), exactly(uneven[1]))), square(mul(y, exactly(uneven[1])))))[1]);
  }

  const loads = [seen.front ?? ZERO, seen.rear ?? ZERO], why: string[] = [];
  const light = (surely: boolean) => [...loads.map((n, i) => [n, i ? rear.id : front.id] as const), ...towLoads.map((n, i) => [n, towLoads.length > 1 ? `tow axle ${i + 1}` : "the tow's axle"] as const)].flatMap(([n, name]) => ((surely ? n[1] <= 0 : n[0] <= 0) ? [name] : []));
  const lifts = digsIn ? [] : light(true), maybe = digsIn ? [] : light(false);
  if (digsIn) why.push("The tow's drag may dig its wheels in: times the hitch height, it reaches the distance from hitch to axle.");
  if (maybe.length) why.push(lifts.length ? `${listed(lifts)} can't stay down.` : `${listed(maybe)} may lift.`);
  const leaning = (surely: boolean) => [...rooms].find(([, room]) => (surely ? room[1] < 0 : room[0] <= 0))?.[0].split("|")[0];
  const tips = digsIn ? undefined : leaning(true), mayTip = digsIn ? undefined : leaning(false);
  if (!maybe.length && mayTip) why.push(tips ? `${tips} tips over sideways.` : `${mayTip} may tip over sideways.`);
  const stands = lifts.length || !maybe.length && tips ? "no" : why.length ? "maybe" : "yes";
  const found = { stands, why, loads, towLoads, along: seen.along ?? ZERO, down: seen.down ?? ZERO, free: seen.free ?? ZERO } as const;
  if (stands !== "yes") return { ...found, need: null, force: null, side: new Map() };

  const net = seen.net ?? ZERO, sides = [size(seen.yFront ?? ZERO), size(seen.yRear ?? ZERO)], side = new Map<string, Interval>();
  // What the test had lost comes off once, at the end. Brakes and sideways grip take no credit for it at the high end.
  const less = (n: Interval, credit: boolean): Interval => [Math.max(0, sub(exactly(n[0]), lost)[0]), Math.max(0, credit ? sub(exactly(n[1]), lost)[1] : n[1])];
  // The low end must hold however two axles share the pull, and however an open differential's wheels share the sideways push.
  const effort = Math.max(0, net[0]), mine = sides.filter((_, e) => acts[e]), pair = root(add(square(exactly(effort)), square(exactly(both ? size(seen.yAll ?? ZERO)[0] : mine[0]?.[0] ?? 0))))[0];
  const from = aside ? Math.max(pair, mul(exactly(effort), exactly(uneven[0]))[0], ...mine.map(n => n[0])) : mul(exactly(effort), exactly(uneven[0]))[0];
  if (aside) {
    [front, rear].forEach((a, e) => { if (!acts[e]) side.set(a.id, less(sides[e] ?? ZERO, false)); });
    if (seen.yTow) side.set(TOW, less(size(seen.yTow), false));
    if (both) most = root(add(square(exactly(Math.max(0, net[1]))), square(exactly(Math.max(...mine.map(n => n[1]))))))[1];
  }
  const need = less([from, most], drives(kind)), force = seen.force ?? ZERO;
  // Where the slope may do the work by itself, no push is sure to be needed, nor what it needs sideways.
  const unsure = ([low, high]: Interval): Interval => [kind === "drive" && found.free[1] >= 0 ? 0 : low, high];
  return { ...found, side: new Map([...side].map(([id, n]) => [id, unsure(n)])), force: [Math.max(0, force[0]), Math.max(0, force[1])], need: unsure(need) };
}

const against = (need: Interval | null, grip: Interval | null): WheelLoadVerdict => (!need || !grip ? "not_proven" : need[1] <= grip[0] ? "met" : need[0] > grip[1] ? "short" : "not_proven");
const worst = (all: readonly WheelLoadVerdict[]): WheelLoadVerdict => (all.includes("short") ? "short" : all.every(v => v === "met") ? "met" : "not_proven");
/** Two acting axles: sure only on the poorer one's least, and sure not only on the better one's most. */
function gripOf(q: HillTowInput, { axles }: ActingAxles, which: keyof StatedGrip): Interval | null {
  const all = q.axles.filter(a => axles.includes(a.id)).map(a => a.grip[which]);
  return all.every(g => g !== undefined) ? [Math.min(...all.map(g => given(g)[0])), Math.max(...all.map(g => given(g)[1]))] : null;
}
const sideGrip = (q: HillTowInput, id: string): Interval | null => { const g = (q.axles.find(a => a.id === id) ?? q.tow)?.grip.holding; return g ? given(g) : null; };

interface Judged { readonly at: Cell; readonly verdict: WheelLoadVerdict; readonly driven: HillDown["driven"]["needed"]; readonly drive: Cell | null }
/** Coming down needs the brakes to be enough and, where drag may beat the slope, the driving wheels too. */
function judge(q: HillTowInput, steepness: Interval, kind: "up" | "hold" | "down"): Judged {
  const at = cell(q, steepness, kind);
  if (at.stands !== "yes") return { at, verdict: at.stands === "no" ? "short" : "not_proven", driven: "no", drive: null };
  // With no drag at all a slope never has to be helped, however the last digit rounds.
  const rolls = kind !== "down" || at.free[0] >= 0 || q.drag[1] === 0 && (q.tow?.drag[1] ?? 0) === 0, driven = rolls ? "no" : at.free[1] < 0 ? "yes" : "maybe";
  const drive = driven === "no" ? null : cell(q, steepness, "drive");
  const all = (one: Cell, wheels: ActingAxles) => [against(one.need, gripOf(q, wheels, "holding")), ...[...one.side].map(([id, n]) => against(n, sideGrip(q, id)))];
  return { at, driven, drive, verdict: worst([...all(at, kind === "up" ? q.drives : q.brakes), ...(drive ? all(drive, q.drives) : [])]) };
}

const shown = (all: readonly number[]) => all.map(n => n.toFixed(3)).join(" to ");
/** Outward, so a printed need never reads smaller than it is. */
const wider = ([lo, hi]: Interval) => [Math.floor(lo * 1000) / 1000, Math.ceil(hi * 1000 - 1e-9) / 1000];
function move(q: HillTowInput, kind: "up" | "hold" | "down"): HillDown {
  const { at, verdict, driven, drive } = judge(q, exactly(Math.abs(q.grade)), kind), acting = kind === "up" ? q.drives : q.brakes, reasons = [...at.why], ok = at.stands === "yes";
  const say = (need: Interval | null, grip: Interval | null, who: string, what: string) => {
    if (!need || against(need, grip) === "met") return;
    reasons.push(grip ? `${who} ${need[0] > grip[1] ? "can't" : "may not"} ${what}: grip needed ${shown(wider(need))}, stated ${shown(grip)}.` : `No holding grip is stated for ${who} to ${what}.`);
  };
  say(at.need, gripOf(q, acting, "holding"), listed(acting.axles), kind === "up" ? "pull it up" : kind === "hold" ? "hold it" : "slow it");
  if (drive) {
    reasons.push(`Drag ${driven === "yes" ? "is" : "may be"} more than the slope, so it ${driven === "yes" ? "must" : "may have to"} be driven down.`);
    say(drive.need, gripOf(q, q.drives, "holding"), listed(q.drives.axles), "drive it down");
  }
  for (const [id, need] of at.side) say(need, sideGrip(q, id), id, "stay put sideways");
  for (const [id, need] of drive?.side ?? []) {
    const grip = sideGrip(q, id), coasting = at.side.get(id);
    // Said once, unless being driven down makes it worse.
    if (!coasting || against(coasting, grip) !== against(need, grip)) say(need, grip, id, grip ? "stay put sideways while it is driven down" : "stay put sideways");
  }
  return {
    verdict, gripNeeded: at.need, sideGripNeeded: Object.fromEntries(at.side), forceN: at.force, stands: at.stands, reasons,
    axleLoadN: ok ? Object.fromEntries(q.axles.map((a, i) => [a.id, at.loads[i] ?? ZERO])) : null,
    hitch: ok && q.tow ? { alongN: at.along, downN: at.down } : null, towAxleLoadN: ok && q.tow ? at.towLoads : null,
    driven: { needed: driven, gripNeeded: drive?.need ?? null, sideGripNeeded: Object.fromEntries(drive?.side ?? []) },
  };
}

const STEEPEST = 1, FINEST = 1e-5;
/** Slopes are claimed a whole cell at a time, so nothing between two tested slopes is assumed. */
function slopes(q: HillTowInput, kind: "up" | "hold" | "down"): HillSlopes {
  const at = (from: number, to: number) => judge(q, [from, to], kind).verdict, flat = at(0, 0), level = flat === "met";
  if (flat === "short") return { sureUpTo: null, sureNotAt: 0 };
  let sure = 0;
  for (let step = 0.02; level && sure < STEEPEST && step >= FINEST;) {
    const next = Math.min(STEEPEST, sure + step);
    if (at(sure, next) === "met") sure = next; else step /= 2;
  }
  // The first slope that is surely too much: walk up, then close in on it.
  for (let from = sure; from < STEEPEST; from += 0.01) {
    let to = Math.min(STEEPEST, from + 0.01), works = from;
    if (at(to, to) !== "short") continue;
    for (let i = 0; i < 12; i++) { const mid = (works + to) / 2; if (at(mid, mid) === "short") to = mid; else works = mid; }
    return { sureUpTo: level ? sure : null, sureNotAt: to };
  }
  return { sureUpTo: level ? sure : null, sureNotAt: null };
}

export function hillTow(q: HillTowInput): HillTowAnswer | { readonly refused: string } {
  const refused = hillTowIssue(q);
  if (refused) return { refused };
  const { driven: _, ...up } = move(q, "up"), { driven: __, ...hold } = move(q, "hold"), down = move(q, "down");
  const spun = gripOf(q, q.drives, "spinning"), locked = gripOf(q, q.brakes, "spinning");
  // A sliding wheel pushes back only along its slide, so it can't also be trusted to stop a sideways drift.
  const cap = (x: WheelLoadVerdict): WheelLoadVerdict => (x === "met" && pushedAside(q) ? "not_proven" : x);
  const climbs = cap(against(up.gripNeeded, spun)), stopsSlide = cap(against(down.gripNeeded, locked));
  const holds = climbs === "met" ? "met" : cap(against(cell(q, exactly(Math.abs(q.grade)), "spin").need, spun));
  const outcome = climbs === "met" ? "keeps climbing" : climbs === "short" && holds === "met" ? "sits and spins"
    : holds === "short" && stopsSlide === "met" ? "slides back, brakes stop it" : holds === "short" && stopsSlide === "short" ? "slides away" : "not proven";
  return { up, hold, down, slopes: { up: slopes(q, "up"), hold: slopes(q, "hold"), down: slopes(q, "down") }, spinning: { climbs, holds, stopsSlide, outcome } };
}
