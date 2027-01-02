/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { openSureMost } from "../src/geometry/sure-most";
import { solveWheelLoads, STANDARD_GRAVITY, wheelLoadIssue, wheelLoads, type WheelContact, type WheelLoadAnswer, type WheelLoadInput } from "../src/geometry/wheel-load";

type Range = readonly [number, number];
const same = (x: number): Range => [x, x];
const at = (x: number, y: number, z: number) => ({ x: same(x), y: same(y), z: same(z) });
/** The Showcase dumper's wheels: 1,900 mm from axle to axle, 1,560 mm side to side. */
const FOUR: readonly WheelContact[] = [["front", 900], ["rear", -1000]].flatMap(([axle, y]) =>
  [["left", -780], ["right", 780]].map(([side, x]) => ({ id: `${String(axle)}_${String(side)}`, axle: String(axle), xMm: Number(x), yMm: Number(y) })));
const level = { forwardDeg: 90, grade: 0, crossSlope: 0, balanced: [], limits: [] } as const;
const dumper: WheelLoadInput = { ...level, wheels: FOUR, weight: { forceN: same(20_000) }, center: at(0, 0, 0.8) };
const solved = (q: WheelLoadInput): WheelLoadAnswer => {
  const a = wheelLoads(q);
  if ("refused" in a) throw new Error(a.refused);
  return a;
};
const loadOf = (a: WheelLoadAnswer, id: string): Range => {
  const load = [...a.axles, ...a.wheels].find(r => r.id === id)?.loadN;
  if (!load) throw new Error(`no load on ${id}`);
  return load;
};
const expectLoad = (a: WheelLoadAnswer, id: string, lo: number, hi = lo) => {
  const load = loadOf(a, id);
  expect(load[0]).toBeLessThanOrEqual(lo);
  expect(load[1]).toBeGreaterThanOrEqual(hi);
  expect(lo - load[0]).toBeLessThan(0.01);
  expect(load[1] - hi).toBeLessThan(0.01);
};

/** One exact case, worked a second way: real vectors in a level world, and moments as cross products. */
type Vec = readonly [number, number, number];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const plus = (...all: readonly Vec[]): Vec => all.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0]);
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vec) => times(a, 1 / Math.sqrt(dot(a, a)));
interface Case { w: number; c: Vec; back: number; down: number; hitch: Vec }
/** The total push on the ground and its moments about the origin: what the wheels together must balance. */
function demand({ grade, crossSlope, forwardDeg }: WheelLoadInput, { w, c, back, down, hitch }: Case) {
  // World: +x is ahead and +y is left, both level, and +z is straight up.
  const ahead = unit([1, 0, grade]), normal = unit([-grade, -crossSlope, 1]), left = cross(normal, ahead);
  const turn = forwardDeg * Math.PI / 180;
  const ex = plus(times(ahead, Math.cos(turn)), times(left, -Math.sin(turn))), ey = plus(times(ahead, Math.sin(turn)), times(left, Math.cos(turn)));
  const place = (p: Vec) => plus(times(ex, p[0]), times(ey, p[1]), times(normal, p[2]));
  const weight: Vec = [0, 0, -w], bar = plus(times(ahead, -back), times(normal, -down));
  const force = plus(weight, bar), moment = plus(cross(place(c), weight), cross(place(hitch), bar));
  return [-dot(force, normal), dot(moment, ey), -dot(moment, ex)] as const;
}
const det = (a: Vec, b: Vec, c: Vec) => dot(a, cross(b, c));
/** x with a x0 + b x1 + c x2 = d. */
const solve3 = (a: Vec, b: Vec, c: Vec, d: Vec): Vec => { const all = det(a, b, c); return [det(d, b, c) / all, det(a, d, c) / all, det(a, b, d) / all]; };

/** Repeatable, so a failure can be looked at. */
function dice(seed: number) {
  let s = seed;
  const next = () => { s = (s * 1_664_525 + 1_013_904_223) % 4_294_967_296; return s / 4_294_967_296; };
  return { next, in: ([lo, hi]: Range) => lo + (hi - lo) * next(), range: (lo: number, hi: number, wide: number): Range => { const a = lo + (hi - lo) * next(); return [a, a + wide * next()]; } };
}
type Dice = ReturnType<typeof dice>;
const draw = (q: WheelLoadInput, d: Dice): Case => {
  const ends = d.next() < 0.5, pick = (r: Range) => (ends ? r[d.next() < 0.5 ? 0 : 1] : d.in(r)), bar = q.drawbar;
  const point = (p: { x: Range; y: Range; z: Range }): Vec => [pick(p.x), pick(p.y), pick(p.z)];
  return {
    w: "massKg" in q.weight ? pick(q.weight.massKg) * STANDARD_GRAVITY : pick(q.weight.forceN), c: point(q.center),
    back: bar ? pick(bar.backN) : 0, down: bar ? pick(bar.downN) : 0, hitch: bar ? point(bar.at) : [0, 0, 0],
  };
};
function vehicle(d: Dice, axles: number): WheelLoadInput {
  const wheels = Array.from({ length: axles }, (_, i) => i).flatMap(i => [-1, 1].map((s): WheelContact => ({ id: `w${i}${s < 0 ? "l" : "r"}`, axle: `a${i}`, xMm: s * (700 + 400 * d.next()), yMm: 1600 * i + 300 * d.next() })));
  const long = 1.6 * (axles - 1);
  return {
    wheels, forwardDeg: [90, -90, 90, 0, 37][Math.floor(5 * d.next())] ?? 90, balanced: [], limits: [],
    weight: d.next() < 0.5 ? { massKg: d.range(1500, 9000, 2000) } : { forceN: d.range(20_000, 90_000, 20_000) },
    center: { x: d.range(-0.15, 0.1, 0.15), y: d.range(0.35 * long, 0.6 * long, 0.1 * long), z: d.range(0.4, 1.2, 0.4) },
    grade: 0.2 * (d.next() - 0.5), crossSlope: 0.12 * (d.next() - 0.5),
    ...(d.next() < 0.6 ? { drawbar: { backN: d.range(-4000, 6000, 3000), downN: d.range(0, 2000, 2000), at: { x: d.range(-0.1, 0.1, 0.1), y: d.range(-0.9, -0.5, 0.3), z: d.range(0.3, 0.7, 0.2) } } } : {}),
  };
}
const spot = (w: WheelContact): Vec => [1, w.xMm / 1000, w.yMm / 1000];
const held = (loads: readonly number[], a: WheelLoadAnswer, q: WheelLoadInput) => {
  q.wheels.forEach((w, i) => {
    const load = loadOf(a, w.id), n = loads[i] ?? NaN;
    if (!(n >= load[0] - 1e-7 && n <= load[1] + 1e-7)) throw new Error(`${w.id}: ${n} isn't in ${load.join(" to ")}`);
  });
  for (const axle of a.axles) {
    const n = q.wheels.reduce((sum, w, i) => sum + (w.axle === axle.id ? loads[i] ?? NaN : 0), 0), load = loadOf(a, axle.id);
    if (!(n >= load[0] - 1e-7 && n <= load[1] + 1e-7)) throw new Error(`${axle.id}: ${n} isn't in ${load.join(" to ")}`);
  }
};

describe("by hand", () => {
  it("splits two axles by leverage, and gives four wheels a range instead of an even split", () => {
    const a = solved(dumper);
    expectLoad(a, "front", 20_000 * 1000 / 1900);
    expectLoad(a, "rear", 20_000 * 900 / 1900);
    // Half the weight is on each side, so a front wheel has between (f + 1/2 - 1) and 1/2 of it.
    expectLoad(a, "front_left", 20_000 * (1000 / 1900 - 0.5), 10_000);
    expectLoad(a, "rear_left", 0, 20_000 * 900 / 1900);
    expect(a).toMatchObject({ sharing: "range", tips: "no", verdict: "met", tipping: [] });
    expect(a.wheels.filter(w => w.mayLift).map(w => w.id)).toEqual(["rear_left", "rear_right"]);
  });

  it("moves load downhill on a grade, a cross slope, and both together", () => {
    const grade = 0.15, crossSlope = 0.08, h = 0.8;
    const climb = solved({ ...dumper, grade }), q = Math.atan(grade);
    expectLoad(climb, "front", 20_000 * (1.0 * Math.cos(q) - h * Math.sin(q)) / 1.9);
    expectLoad(climb, "rear", 20_000 * (0.9 * Math.cos(q) + h * Math.sin(q)) / 1.9);
    // On a side slope alone, balance the two sides the same way. The left is the high side, so it is lighter.
    const tilt = solved({ ...dumper, wheels: FOUR.map(w => ({ ...w, axle: w.id.split("_")[1] ?? "" })), crossSlope }), r = Math.atan(crossSlope);
    expectLoad(tilt, "left", 20_000 * (0.78 * Math.cos(r) - h * Math.sin(r)) / 1.56);
    expectLoad(tilt, "right", 20_000 * (0.78 * Math.cos(r) + h * Math.sin(r)) / 1.56);
    // Both: gravity's share square to the ground is 1 / sqrt(1 + g² + c²), less than either slope alone gives.
    const both = solved({ ...dumper, grade, crossSlope }), up = 1 / Math.sqrt(1 + grade ** 2 + crossSlope ** 2);
    expect(both.totalN[0]).toBeCloseTo(20_000 * up, 2);
    expectLoad(both, "front", 20_000 * (up - h * grade / Math.sqrt(1 + grade ** 2)) / 1.9);
  });

  it("takes load off the front axle when it tows, by pull times height over the wheelbase", () => {
    const towing = { backN: same(5000), downN: same(0), at: at(0, -1.5, 0.5) };
    const a = solved({ ...dumper, drawbar: towing });
    expectLoad(a, "front", 20_000 / 1.9 - 5000 * 0.5 / 1.9);
    expectLoad(a, "rear", 18_000 / 1.9 + 5000 * 0.5 / 1.9);
    // Square to the ground the place behind matters too, and along it, it doesn't.
    expect(solved({ ...dumper, drawbar: { ...towing, at: at(0.3, -9, 0.5) } }).axles).toEqual(a.axles);
    expectLoad(solved({ ...dumper, drawbar: { ...towing, downN: same(1000) } }), "front", (20_000 - 5000 * 0.5 - 1000 * 0.5) / 1.9);
    // A shove from behind, as when a trailer runs on downhill, goes the other way.
    expectLoad(solved({ ...dumper, drawbar: { ...towing, backN: same(-5000) } }), "front", (20_000 + 5000 * 0.5) / 1.9);
  });

  it("names what lifts when the vehicle tips, and never gives a clamped zero as an answer", () => {
    const over = solved({ ...dumper, center: at(0, -1.2, 0.8) });
    expect(over).toMatchObject({ verdict: "short", tips: "yes", tipping: [{ over: ["rear_left", "rear_right"], lifts: ["front_left", "front_right"], sure: true }] });
    expect([...over.axles, ...over.wheels].every(r => r.loadN === null && r.mayLift)).toBe(true);
    expect(over.reasons).toEqual(["It tips over rear_left and rear_right, lifting front_left and front_right."]);
    const may = solved({ ...dumper, center: { ...dumper.center, y: [-1.2, 0] } });
    expect(may).toMatchObject({ verdict: "not_proven", tips: "maybe", tipping: [{ sure: false }] });
    expect(may.axles.filter(x => x.mayLift).map(x => x.id)).toEqual(["front"]);
    // Level it stands. The same vehicle on a steep enough climb goes over backward, and towing alone can do it too.
    const high = { ...dumper, center: at(0, -0.8, 1.6) };
    expect(solved(high).tips).toBe("no");
    expect(solved({ ...high, grade: 0.2 }).tips).toBe("yes");
    expect(solved({ ...high, drawbar: { backN: same(9000), downN: same(0), at: at(0, -1.5, 0.5) } }).tips).toBe("yes");
  });

  it("says when a wheel may carry nothing though it stands, and when no case stands", () => {
    expect(solved(dumper).reasons).toEqual(["It doesn't tip, but rear_left and rear_right may each carry nothing."]);
    // Past the corner of a diamond: every case goes over one edge or the other, and neither edge is sure.
    const diamond = [["ahead", 0, 1000], ["behind", 0, -1000], ["left", -1000, 0], ["right", 1000, 0]].map(([id, x, y]) => ({ id: String(id), axle: String(id), xMm: Number(x), yMm: Number(y) }));
    const corner = solved({ ...dumper, wheels: diamond, center: { x: [1.05, 1.2], y: [-0.5, 0.5], z: same(0.8) } });
    expect(corner).toMatchObject({ verdict: "not_proven", tips: "maybe", tipping: [{ sure: false }, { sure: false }] });
    expect(corner.wheels.every(w => w.loadN === null)).toBe(true);
    expect(corner.reasons).toContain("No case was found where it stands, so there are no loads to give.");
  });

  it("names three or more wheels with commas", () => {
    const wheels = [...FOUR, { id: "side", axle: "side", xMm: 1500, yMm: 0 }];
    expect(solved({ ...dumper, wheels, center: at(-1, 0, 0.8) }).reasons).toEqual(["It tips over front_left and rear_left, lifting front_right, rear_right and side."]);
  });

  it("answers met, short or not proven against a limit, and never met when a case might tip", () => {
    const front = 20_000 * 1000 / 1900, verdict = (limits: WheelLoadInput["limits"], more: Partial<WheelLoadInput> = {}) => solved({ ...dumper, limits, ...more }).verdict;
    expect(verdict([{ on: "axle", id: "front", maxN: same(front + 1) }])).toBe("met");
    expect(verdict([{ on: "axle", id: "front", maxN: same(front) }])).toBe("not_proven");
    expect(verdict([{ on: "axle", id: "front", maxN: same(front - 1) }])).toBe("short");
    expect(verdict([{ on: "axle", id: "rear", minN: same(4000) }])).toBe("met");
    expect(verdict([{ on: "axle", id: "rear", minN: same(9500) }])).toBe("short");
    expect(verdict([{ on: "wheel", id: "front_left", maxN: same(6000) }])).toBe("not_proven");
    expect(verdict([{ on: "wheel", id: "front_left", maxN: same(10_001) }])).toBe("met");
    expect(verdict([{ on: "axle", id: "front", maxN: same(20_001) }], { center: { ...dumper.center, y: [-1.2, 0] } })).toBe("not_proven");
  });
});

describe("what narrows the sharing", () => {
  it("settles every wheel when one axle pivots at its middle", () => {
    const a = solved({ ...dumper, center: at(0.1, 0, 0.8), balanced: [["rear_left", "rear_right"]] });
    expect(a.sharing).toBe("statics");
    for (const id of ["rear_left", "rear_right"]) expectLoad(a, id, 4500 / 0.95);
    // The front axle then carries the whole side to side lean.
    expectLoad(a, "front_right", 10_000 / 1.9 + 20_000 * 0.1 / 1.56);
  });

  it("doesn't call a pivoting axle's wheels equal on a cross slope, where its downhill wheel carries more", () => {
    const crossSlope = 0.1, sloped = { ...dumper, crossSlope }, pivot = [["rear_left", "rear_right"]], free = solved(sloped);
    const q = Math.atan(crossSlope), square = 20_000 * Math.cos(q), along = 20_000 * Math.sin(q);
    // Two bodies: the axle by itself, and the whole. Each axle holds its lever share of the push along the ground.
    const rear = square * 0.9 / 1.9, side = along * 0.9 / 1.9;
    for (const pin of [0, 0.3, 0.4, 0.6]) {
      // About the pin: the two loads 780 mm either side, and the side push `pin` below it. The right is downhill.
      const more = side * pin / 1.56, right = rear / 2 + more, left = rear / 2 - more;
      // The front wheels carry what is left, and the whole vehicle's lean.
      const front = square - rear, lean = along * 0.8 / 1.56 - more;
      held([front / 2 - lean, front / 2 + lean, left, right], free, sloped);
      if (pin === 0.4) expect(right / (rear / 2)).toBeCloseTo(1.051, 3);
    }
    for (const more of [{ crossSlope }, { grade: 0.1 }, { grade: -0.1 }, ...[5000, -5000].map(n => ({ drawbar: { backN: same(n), downN: same(0), at: at(0, -1.5, 0.5) } }))])
      expect(wheelLoads({ ...dumper, balanced: pivot, ...more })).toMatchObject({ refused: expect.stringMatching(/only on level ground with no pull/) });
    // A push straight down leaves nothing along the ground.
    expect(solved({ ...dumper, balanced: pivot, drawbar: { backN: same(0), downN: same(1000), at: at(0, -1.5, 0.5) } }).sharing).toBe("statics");
  });

  it("gives a tandem's load as a group, its wheels alike, and a range to single axles nothing links", () => {
    const wheels = [["steer", 5], ["rear_a", 1.3], ["rear_b", 0]].flatMap(([axle, y]) => [["left", -1], ["right", 1]].map(([side, x]) => ({ id: `${String(axle)}_${String(side)}`, axle: String(axle), xMm: 1000 * Number(x), yMm: 1000 * Number(y) })));
    const truck: WheelLoadInput = { ...level, wheels, weight: { forceN: same(200_000) }, center: at(0, 1.8, 1.5) };
    const free = solved(truck), tandem = solved({ ...truck, balanced: [["rear_a_left", "rear_b_left"], ["rear_a_right", "rear_b_right"]] });
    // Moments about the beam's middle, 650 mm ahead of the last axle.
    const steer = 200_000 * (1.8 - 0.65) / (5 - 0.65);
    expectLoad(tandem, "steer", steer);
    expectLoad(tandem, "rear_a", (200_000 - steer) / 2);
    expectLoad(tandem, "rear_b", (200_000 - steer) / 2);
    // Without it, the load can stand on the steer axle with either rear one alone.
    expectLoad(free, "rear_b", 0, 200_000 * 3.2 / 5);
    expectLoad(free, "rear_a", 0, 200_000 * 3.2 / 3.7);
    expect(free.axles.map(a => a.mayLift)).toEqual([false, true, true]);
  });

  it("gives four equal springs on flat ground their textbook share", () => {
    const rateNPerM = Object.fromEntries(FOUR.map(w => [w.id, same(700_000)]));
    const a = solved({ ...dumper, springs: { rateNPerM, offFlatM: 0 } });
    expect(a.sharing).toBe("springs");
    expectLoad(a, "front_left", 20_000 * 1000 / 1900 / 2);
    expectLoad(a, "rear_right", 20_000 * 900 / 1900 / 2);
    // A bump of e under one corner of a four-legged frame moves k e / 4 on or off each leg, and here any leg can be e off either way.
    const bumpy = solved({ ...dumper, springs: { rateNPerM, offFlatM: 0.002 } });
    expectLoad(bumpy, "front_left", 20_000 * 1000 / 1900 / 2 - 700_000 * 0.002, 20_000 * 1000 / 1900 / 2 + 700_000 * 0.002);
  });

  it("goes back to what balance allows when a wheel might leave the ground", () => {
    const rateNPerM = Object.fromEntries(FOUR.map(w => [w.id, same(700_000)]));
    const a = solved({ ...dumper, springs: { rateNPerM, offFlatM: 0.02 } });
    expect(a).toMatchObject({ ...solved(dumper), reasons: [...solved(dumper).reasons, "A wheel may leave the ground, so the spring rates weren't used."] });
  });
});

describe("holds every answer", () => {
  it("encloses 60,000 random cases of two and three axles, sloped, towing and uneven", () => {
    const d = dice(1);
    let cases = 0, vehicles = 0;
    while (cases < 60_000) {
      const q = vehicle(d, 2 + (vehicles++ % 2)), a = solved(q), spots = q.wheels.map(spot);
      const triples = spots.flatMap((_, i) => spots.flatMap((_, j) => spots.map((_, k) => [i, j, k] as const))).filter(([i, j, k]) => i < j && j < k);
      for (let n = 0; n < 150; n++) {
        const need = demand(q, draw(q, d)), stands: number[][] = [];
        for (const [i, j, k] of triples) {
          const three = solve3(spots[i]!, spots[j]!, spots[k]!, need);
          if (three.every(v => v >= 0)) { const all = spots.map(() => 0); [all[i], all[j], all[k]] = three; stands.push(all); }
        }
        // Nothing holds it up on any three wheels, so it tips, and the answer must have allowed for that.
        if (!stands.length) { expect(a.tips).not.toBe("no"); cases++; continue; }
        expect(a.tips).not.toBe("yes");
        for (const one of stands) held(one, a, q);
        const share = stands.map(() => d.next() ** 3), sum = share.reduce((x, y) => x + y, 0);
        held(spots.map((_, w) => stands.reduce((x, one, s) => x + (one[w] ?? 0) * (share[s] ?? 0) / sum, 0)), a, q);
        cases++;
      }
    }
    expect(vehicles).toBe(400);
  });

  it("encloses 20,000 random cases on springs, and never uses them when one lifts a wheel", () => {
    const d = dice(2);
    let used = 0, lifted = 0;
    for (let v = 0; v < 200; v++) {
      const q0 = vehicle(d, 2), rateNPerM = Object.fromEntries(q0.wheels.map(w => [w.id, d.range(400_000, 900_000, 300_000)])), offFlatM = d.next() < 0.3 ? 0 : 0.008 * d.next();
      const q = { ...q0, springs: { rateNPerM, offFlatM } }, a = solved(q), spots = q.wheels.map(spot);
      if (a.sharing === "springs") used++;
      for (let n = 0; n < 100; n++) {
        const need = demand(q, draw(q, d)), k = q.wheels.map(w => d.in(rateNPerM[w.id]!)), off = q.wheels.map(() => offFlatM * (d.next() < 0.5 ? Math.sign(d.next() - 0.5) : 2 * d.next() - 1));
        // Least squares in three unknowns: load i is k (plane(i) - off).
        const column = (c: number) => spots.reduce<Vec>((sum, p, i) => plus(sum, times(p, k[i]! * p[c]!)), [0, 0, 0]);
        const plane = solve3(column(0), column(1), column(2), spots.reduce<Vec>((sum, p, i) => plus(sum, times(p, k[i]! * off[i]!)), need));
        const loads = spots.map((p, i) => k[i]! * (dot(plane, p) - off[i]!));
        if (loads.every(x => x >= 0)) held(loads, a, q);
        else { lifted++; expect(a.sharing).toBe("range"); }
      }
    }
    expect(used).toBeGreaterThan(40);
    expect(lifted).toBeGreaterThan(100);
  });

  it("reaches both ends: at each one a declared case stands there and balances", () => {
    const d = dice(3);
    let ends = 0;
    for (let v = 0; v < 120; v++) {
      const q = vehicle(d, 2 + (v % 2)), s = solveWheelLoads(q);
      if ("refused" in s || !s.loadOf) continue;
      for (const w of q.wheels) {
        const { loadN, lowAt, highAt } = s.loadOf(new Set([w.id]));
        for (const [end, x] of [[loadN[0], lowAt], [loadN[1], highAt]] as const) {
          // The order the rows are written in: loads, weight, weight times x, y and z, haul, down, down times x and y.
          const n = q.wheels.length, [weight, mx, my, mz, haul, down, dx, dy] = x.slice(n) as [number, number, number, number, number, number, number, number];
          const inside = (value: number, [lo, hi]: Range) => { expect(value).toBeGreaterThanOrEqual(lo - 1e-6); expect(value).toBeLessThanOrEqual(hi + 1e-6); };
          const c: Vec = [mx / weight, my / weight, mz / weight];
          inside(weight, "massKg" in q.weight ? [q.weight.massKg[0] * STANDARD_GRAVITY, q.weight.massKg[1] * STANDARD_GRAVITY] : q.weight.forceN);
          inside(c[0], q.center.x); inside(c[1], q.center.y); inside(c[2], q.center.z);
          const bar = q.drawbar, height = bar ? bar.at.z.find(z => haul / z >= bar.backN[0] - 1e-6 && haul / z <= bar.backN[1] + 1e-6) ?? NaN : 1;
          if (bar) { expect(height).toBeGreaterThan(0); inside(down, bar.downN); }
          const need = demand(q, { w: weight, c, back: haul / height, down, hitch: [down > 1e-6 ? dx / down : 0, down > 1e-6 ? dy / down : 0, height] });
          const sum = q.wheels.reduce<Vec>((all, wheel, i) => plus(all, times(spot(wheel), x[i] ?? NaN)), [0, 0, 0]);
          sum.forEach((value, i) => { expect(Math.abs(value - need[i]!)).toBeLessThan(1e-5); });
          expect(Math.min(...x.slice(0, n))).toBeGreaterThan(-1e-6);
          expect(Math.abs((x[q.wheels.indexOf(w)] ?? NaN) - end)).toBeLessThan(1e-5);
          ends++;
        }
      }
    }
    expect(ends).toBeGreaterThan(900);
  });

  it("only widens when an input does", () => {
    const d = dice(4);
    for (let v = 0; v < 60; v++) {
      const q = vehicle(d, 2), a = solved(q), b = solved({ ...q, center: { ...q.center, y: [q.center.y[0] - 0.05, q.center.y[1] + 0.05], z: [q.center.z[0] - 0.1, q.center.z[1] + 0.1] } });
      for (const { id, loadN } of a.wheels) {
        const wide = b.wheels.find(w => w.id === id)?.loadN;
        if (!loadN || !wide) continue;
        expect(wide[0]).toBeLessThanOrEqual(loadN[0]);
        expect(wide[1]).toBeGreaterThanOrEqual(loadN[1]);
      }
    }
  });

  it("stays sure whatever the search does, and says when no case fits", () => {
    const one: Range = [1, 1];
    // x + y = 1, x and y from 0 to 1: the most of 2x + y is 2.
    const most = openSureMost([[0, 1], [0, 1]], [{ terms: [one, one], least: one, exact: true }]);
    expect(most?.([2, 1]).most).toBeGreaterThanOrEqual(2);
    expect(most?.([2, 1]).most).toBeCloseTo(2, 12);
    expect(most?.([2, 1]).at).toEqual([1, 0]);
    expect(openSureMost([[0, 1]], [{ terms: [one], least: [2, 2] }])).toBeNull();
  });
});

it("refuses what it can't answer, in words", () => {
  const issue = (more: Partial<WheelLoadInput>) => wheelLoadIssue({ ...dumper, ...more });
  expect(issue({})).toBeNull();
  expect(issue({ weight: { forceN: same(0) } })).toMatch(/weight/);
  expect(issue({ weight: { massKg: [NaN, 1] } })).toMatch(/weight/);
  expect(issue({ center: { ...dumper.center, z: [1, 0.5] } })).toMatch(/center of mass/);
  expect(issue({ grade: 1.5 })).toMatch(/100%/);
  expect(issue({ balanced: [["rear_left"]] })).toMatch(/balanced/);
  expect(issue({ balanced: [["rear_left", "front_left"], ["rear_left", "front_right"]] })).toMatch(/one set/);
  expect(issue({ limits: [{ on: "axle", id: "middle", maxN: same(1) }] })).toMatch(/middle/);
  expect(issue({ limits: [{ on: "axle", id: "front" }] })).toMatch(/max, a min/);
  expect(issue({ springs: { rateNPerM: { front_left: same(1) }, offFlatM: 0 } })).toMatch(/every named wheel/);
  expect(issue({ wheels: FOUR.slice(0, 2) })).toMatch(/3 to 16/);
  expect(wheelLoads({ ...dumper, wheels: FOUR.slice(0, 3).map(w => ({ ...w, xMm: 0 })) })).toMatchObject({ refused: expect.stringMatching(/one line/) });
});

it("costs the same few milliseconds however it is asked", () => {
  const q = { ...vehicle(dice(5), 8), grade: 0.05 };
  const start = performance.now();
  solved(dumper);
  const small = performance.now() - start;
  solved(q);
  const large = performance.now() - start - small;
  expect(small).toBeLessThan(100);
  expect(large).toBeLessThan(2000);
});
