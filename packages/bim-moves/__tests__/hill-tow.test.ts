/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { hillTow, hillTowIssue, type HillTow, type HillTowAnswer, type HillTowInput, type StatedGrip } from "../src/geometry/hill-tow";
import { wheelLoads } from "../src/geometry/wheel-load";

type Range = readonly [number, number];
const same = (x: number): Range => [x, x];
const solved = (q: HillTowInput): HillTowAnswer => { const a = hillTow(q); if ("refused" in a) throw new Error(a.refused); return a; };
const firm: StatedGrip = { holding: same(3), spinning: same(0.2) };
/** 100 kN, axles 3 m apart, center of mass halfway and 1 m up. No drag. */
const rig = (more: Partial<HillTowInput> = {}, grip: StatedGrip = firm, trackM = 2): HillTowInput => ({
  weight: { forceN: same(100) }, center: { aheadM: same(1.5), leftM: same(0), upM: same(1) },
  axles: [{ id: "front", aheadM: same(3), trackM, grip }, { id: "rear", aheadM: same(0), trackM, grip }],
  drag: same(0), drives: { axles: ["rear"] }, brakes: { axles: ["rear"] }, gripCounts: "before_drag", grade: 0.75, crossSlope: 0, ...more,
});
const byFront = { drives: { axles: ["front"] }, brakes: { axles: ["front"] } } as const;
const LOCKED = { axles: ["front", "rear"], between: "locked" } as const;
const at = (aheadM: number, upM: number) => ({ aheadM: same(aheadM), upM: same(upM) });
/** 20 kN on two axles 2 m and 4 m behind a hitch 1 m ahead of the front axle, pressing 2 kN on it. */
const cart = (more: Partial<HillTow> = {}): HillTow => ({ weight: { forceN: same(20) }, center: { awayM: same(3), upM: same(0.5) }, axlesAwayM: [2, 4], drag: same(0), downN: same(2), hitch: at(4, 0.5), grip: firm, ...more });
const near = (r: Range | null | undefined, x: number) => {
  if (!r) throw new Error(`nothing to compare with ${x}`);
  expect(r[0]).toBeLessThanOrEqual(x + 1e-12);
  expect(r[1]).toBeGreaterThanOrEqual(x - 1e-12);
  expect(r[1] - r[0]).toBeLessThan(1e-9 * (1 + Math.abs(x)));
};

// Weights are forces, and a 75% grade is a 3-4-5 triangle: 0.6 of a weight is along it and 0.8 square to it.
describe("by hand", () => {
  it("climbs by the force along the slope over what is left on the driving axle", () => {
    const up = solved(rig()).up;
    near(up.axleLoadN?.front, 20);
    near(up.gripNeeded, 1);
    // Backing up, rear uphill, with the front wheels driving is the same by symmetry.
    near(solved(rig({ ...byFront, grade: -0.75 })).up.gripNeeded, 1);
  });

  it("adds a tow's pull, its push down, and its height", () => {
    const behind = (q: Partial<HillTow> = {}) => solved(rig({ ...byFront, grade: -0.75, tow: cart(q) })).up, a = behind();
    near(a.hitch?.alongN, 12);
    near(a.axleLoadN?.front, 194 / 3);
    near(a.gripNeeded, 72 / (194 / 3));
    near(behind({ hitch: at(4, 0) }).gripNeeded, 72 / (188 / 3));
    near(solved(rig({ tow: cart({ hitch: at(-1, 0.5) }) })).up.gripNeeded, 72 / (194 / 3));
    // With its mass 1 m up and the hitch on the ground, the tow's nearer axle really lifts, and no need is given.
    expect(behind({ center: { awayM: same(3), upM: same(1) }, hitch: at(4, 0) })).toMatchObject({ verdict: "short", stands: "no", gripNeeded: null, reasons: ["tow axle 1 can't stay down."] });
  });

  it("counts every wheel's drag once, and takes off once what the grip test had lost", () => {
    const flat = (lost?: number) => solved(rig({ ...byFront, grade: 0, drag: same(0.05), tow: cart({ weight: { forceN: same(40) }, drag: same(0.05), downN: same(0), hitch: at(4, 0) }), ...(lost === undefined ? {} : { gripCounts: "after_drag" as const, lostInTest: same(lost) }) })).up.gripNeeded;
    near(flat(), 0.14);
    near(flat(0.02), 0.12); // the tire's own rolling drag was off
    near(flat(0.05), 0.09); // all of the driven wheels' drag
    near(flat(0.1), 0.04); // the whole test vehicle's, as a pull at its hitch leaves out
  });

  it("lets a one-axle tow settle its own push, which can lift the hitch on a slope", () => {
    const one = { weight: { forceN: same(30) }, center: { awayM: same(3.6), upM: same(1.5) }, axlesAwayM: [4], downN: undefined };
    const level = solved(rig({ ...byFront, grade: 0, tow: cart(one) })).up, steep = solved(rig({ ...byFront, grade: -0.75, tow: cart(one) })).up;
    near(level.towAxleLoadN?.[0], 27);
    near(level.hitch?.downN, 3);
    near(steep.towAxleLoadN?.[0], 26.1);
    near(steep.hitch?.downN, -2.1);
  });

  it("combines along and across in one grip circle", () => {
    const side = solved(rig({ grade: 0, crossSlope: 0.75 }, firm, 3)).up;
    near(side.gripNeeded, 0.75);
    near(side.sideGripNeeded.front, 0.75);
    const flat = { center: { aheadM: same(1.5), leftM: same(0), upM: same(0) } };
    near(solved(rig({ ...flat, grade: 0.1, crossSlope: 0.1 })).up.gripNeeded, Math.hypot(0.2 * Math.sqrt(1.02 / 1.01), 0.1 / Math.sqrt(1.01)));
  });

  it("brakes with no credit for drag it can't count on", () => {
    const down = solved(rig({ ...byFront, grade: -0.1, drag: same(0.05), center: { aheadM: same(1.5), leftM: same(0), upM: same(0) }, tow: cart({ weight: { forceN: same(40) }, drag: same(0.05), downN: same(0), hitch: at(4, 0) }) })).down;
    expect(down.gripNeeded?.[1]).toBeCloseTo(0.28 - 0.04 - 0.05, 12);
    expect(down.gripNeeded?.[0]).toBeCloseTo(0.28 - 0.04 - 0.05 - 0.05, 12);
  });

  it("needs the grade itself as grip when every wheel drives and brakes, whatever the heights", () => {
    const a = solved(rig({ grade: 0.3, drives: LOCKED, brakes: LOCKED }, { holding: same(0.5) }));
    for (const move of [a.up, a.hold, a.down]) near(move.gripNeeded, 0.3);
    for (const { sureUpTo, sureNotAt } of Object.values(a.slopes)) {
      expect(sureUpTo).toBeLessThanOrEqual(0.5);
      expect(sureUpTo).toBeGreaterThan(0.4999);
      expect(sureNotAt).toBeGreaterThanOrEqual(0.5);
      expect(sureNotAt).toBeLessThan(0.5001);
    }
  });
});

// Each of these was once answered wrong by an earlier version of this method.
describe("what it must not get wrong", () => {
  const front = (holding: number): StatedGrip => ({ holding: same(holding) });
  it("doubles the whole effort for an open differential, not the pull left after drag", () => {
    const ask = (gross: number, lost?: number) => solved(rig({
      grade: -0.05, drag: same(0.1), drives: { axles: ["front"], lighterSide: same(0.25) }, ...(lost === undefined ? {} : { gripCounts: "after_drag" as const, lostInTest: same(lost) }),
    }, front(gross - (lost ?? 0)))).up;
    near(ask(1).gripNeeded, 0.580645161290323);
    near(ask(1, 0.193548387096774).gripNeeded, 0.387096774193549);
    // One tire, however its grip is stated, gets one answer.
    for (const lost of [undefined, 0.02, 0.1, 0.193548]) for (const gross of [0.5, 0.57, 0.59, 0.7]) expect(ask(gross, lost).verdict).toBe(gross > 0.5806452 ? "met" : "short");
  });

  it("combines across and along before it takes off what the test lost", () => {
    const ask = (gross: number, lost?: number) => {
      const q = rig({ ...byFront, grade: -0.1, crossSlope: 0.22, drag: same(0.1), center: { aheadM: same(1.5), leftM: same(0), upM: same(0) }, ...(lost === undefined ? {} : { gripCounts: "after_drag" as const, lostInTest: same(lost) }) });
      return solved({ ...q, axles: [{ ...q.axles[0], grip: front(gross - (lost ?? 0)) }, q.axles[1]] }).up.verdict;
    };
    for (const lost of [undefined, 0.1, 0.2]) expect([ask(0.44, lost), ask(0.47, lost)]).toEqual(["short", "met"]);
  });

  it("tips over sideways when the lean passes half the track", () => {
    // 2 m up on 50% leans 1 m. Half of a 1.6 m track is 0.8, and half of 2.2 is 1.1.
    const q = (track: number, left = 0) => solved(rig({ grade: 0, crossSlope: 0.5, center: { aheadM: same(1.5), leftM: same(left), upM: same(2) } }, firm, track));
    for (const move of ["up", "hold", "down"] as const) {
      expect(q(1.6)[move]).toMatchObject({ verdict: "short", stands: "no", reasons: ["It tips over sideways."] });
      expect(q(2.2)[move]).toMatchObject({ verdict: "met", stands: "yes" });
      // The right is downhill, so a center of mass 0.2 m to the right goes over and one 0.3 m to the left saves the narrow one.
      expect(q(2.2, -0.2)[move].stands).toBe("no");
      expect(q(1.6, 0.3)[move].stands).toBe("yes");
    }
    const one = cart({ axlesAwayM: [3], center: { awayM: same(2.8), upM: same(2) }, downN: undefined });
    expect(solved(rig({ grade: 0, crossSlope: 0.3, tow: { ...one, trackM: 1 } }, firm, 3)).up).toMatchObject({ stands: "no", reasons: ["The tow tips over sideways."] });
    expect(solved(rig({ grade: 0, crossSlope: 0.3, tow: { ...one, trackM: 2 } }, firm, 3)).up.stands).toBe("yes");
  });

  it("doesn't call coming down met when drag holds it and it can't be driven", () => {
    const flat = solved(rig({ ...byFront, grade: 0, drag: same(0.3) }, front(0.05)));
    near(flat.up.gripNeeded, 0.6);
    near(flat.down.driven.gripNeeded, 0.6);
    expect(flat.down).toMatchObject({ verdict: "short", driven: { needed: "yes" } });
    const soft = (grip: number) => solved(rig({ ...byFront, grade: -0.05, drag: same(0.146) }, front(grip))).down;
    expect([soft(0.1).verdict, soft(0.21).verdict, soft(0.21).driven.needed]).toEqual(["short", "met", "yes"]);
    expect(solved(rig({ ...byFront, grade: -0.05, drag: same(0.02) }, front(0.3))).down.driven).toEqual({ needed: "no", gripNeeded: null, sideGripNeeded: {} });
    expect(solved(rig({ ...byFront, grade: -0.05, drag: [0.02, 0.08] }, front(0.3))).down.driven.needed).toBe("maybe");
  });

  it("needs the other axle to stay put sideways while it is driven down", () => {
    const soft = (aheadM: number, leftM: number, upM: number, holding: Range, drag: number, grade: number, crossSlope: number, more: Partial<HillTowInput> = {}): HillTowInput => ({
      weight: { forceN: same(5e4) }, center: { aheadM: same(aheadM), leftM: same(leftM), upM: same(upM) },
      axles: [{ id: "front", aheadM: same(2), trackM: 2, grip: front(holding[0]) }, { id: "rear", aheadM: same(0), trackM: 2, grip: front(holding[1]) }],
      drag: same(drag), drives: { axles: ["rear"] }, brakes: { axles: ["front"] }, gripCounts: "before_drag", grade, crossSlope, ...more,
    });
    // Worked out apart from this check: the front axle must hold 0.4662 of its load sideways in the first and 0.6223 in the second.
    const one = (holding: number, side: 1 | -1 = 1, more: Partial<HillTowInput> = {}) => solved(soft(1.33, -0.08 * side, 0.68, [holding, 1], 0.19, 0.05, 0.4 * side, more));
    const two = (holding: number, side: 1 | -1 = 1) => solved(soft(1.25, 0.12 * side, 1.1, [holding, 1.15], 0.41, 0.11, 0.49 * side));
    for (const side of [1, -1] as const) for (const [a, need, stated] of [[one(0.43, side), 0.4662148, "0.430"], [two(0.6, side), 0.6222595, "0.600"]] as const) {
      expect(a.down).toMatchObject({ verdict: "not_proven", driven: { needed: "yes" } });
      expect(a.down.driven.sideGripNeeded.front?.[1]).toBeGreaterThanOrEqual(need);
      expect(a.down.reasons).toContainEqual(expect.stringMatching(`^front may not stay put sideways while it is driven down: grip needed .*, stated ${stated} to ${stated}\\.$`));
      expect(a.slopes.down.sureUpTo).toBeNull();
    }
    // The same vehicle turned end for end, its front wheels driving it down backwards.
    const turned = solved({ ...soft(0.67, 0.08, 0.68, [1, 0.43], 0.19, -0.05, -0.4), drives: { axles: ["front"] }, brakes: { axles: ["rear"] } });
    expect(turned).toMatchObject({ down: { verdict: "not_proven", driven: { needed: "yes" } }, slopes: { down: { sureUpTo: null } } });
    // Enough grip, or nothing that pushes it sideways, and it is met. Past all it could need, it is short.
    expect(one(0.6)).toMatchObject({ down: { verdict: "met" }, slopes: { down: { sureUpTo: expect.closeTo(0.29955, 4) } } });
    expect(one(0.43, 1, { crossSlope: 0, center: { aheadM: same(1.33), leftM: same(0), upM: same(0.68) } })).toMatchObject({ down: { verdict: "met", driven: { needed: "yes", sideGripNeeded: {} } }, slopes: { down: { sureUpTo: expect.closeTo(0.3232, 4) } } });
    expect(one(0.1).down.verdict).toBe("short");
    // Nobody stated the front's grip, and both ways down ask for it once only.
    const unsaid = soft(1.33, -0.08, 0.68, [1, 1], 0.19, 0.05, 0.4, { brakes: { axles: ["rear"] } });
    expect(solved({ ...unsaid, axles: [{ ...unsaid.axles[0], grip: {} }, unsaid.axles[1]] }).down.reasons.filter(r => r.includes("front"))).toEqual(["No holding grip is stated for front to stay put sideways."]);
  });

  it("isn't sure a slope is too much for the other axle where drag may not beat it", () => {
    const q = rig({ ...byFront, grade: -0.05, crossSlope: 0.3, drag: [0.02, 0.08] }, front(3), 3), a = solved({ ...q, brakes: { axles: ["rear"] } });
    expect(a.down.driven).toMatchObject({ needed: "maybe", gripNeeded: [0, expect.any(Number)], sideGripNeeded: { rear: [0, expect.any(Number)] } });
  });

  it("takes the test vehicle's own loss, not this one's", () => {
    const ask = (lostInTest: Range) => solved(rig({ ...byFront, grade: -0.05, drag: same(0.03), gripCounts: "after_drag", lostInTest }, front(0.11))).up;
    expect([ask([0.06, 0.06]).verdict, ask([0.0225, 0.0225]).verdict, ask([0, 0.06]).verdict]).toEqual(["met", "short", "not_proven"]);
  });

  it("gives holding and coming down their own answer when a brake test gave less grip", () => {
    const ask = (holding: Range) => solved(rig({ ...byFront, grade: -0.1, drag: [0.01, 0.03] }, { holding }));
    expect(ask([0.3, 0.45]).hold.verdict).toBe("met");
    expect([ask(same(0.167)).hold.verdict, ask(same(0.167)).down.verdict]).toEqual(["not_proven", "not_proven"]);
  });

  describe("load moving to the downhill wheels, which push harder there and turn it", () => {
    /** 50 kN, axles 2 m apart, center of mass halfway and 1.2 m up, drag 0.02. */
    const tall = (driver: "front" | "rear", one: number, other = one, more: Partial<HillTowInput> = {}) => solved({
      ...rig({ weight: { forceN: same(5e4) }, center: { aheadM: same(1), leftM: same(0), upM: same(1.2) }, drag: same(0.02), drives: { axles: [driver] }, brakes: LOCKED, grade: 0.2, crossSlope: 0.15, ...more }),
      axles: [{ id: "front", aheadM: same(2), trackM: 1.8, grip: front(one) }, { id: "rear", aheadM: same(0), trackM: 1.8, grip: front(other) }],
    });
    // Worked out apart from this check, as four wheels with every force and moment in balance.
    it("counts it in the driving axle's need", () => {
      const { up } = tall("rear", 0.38);
      expect(up.verdict).toBe("not_proven");
      expect(up.gripNeeded?.[1]).toBeCloseTo(0.394, 3);
      expect(tall("rear", 0.396).up.verdict).toBe("met");
      // The same vehicle with its left side downhill.
      expect(tall("rear", 0.38, 0.38, { crossSlope: -0.15 }).up.gripNeeded?.[1]).toBeCloseTo(up.gripNeeded?.[1] ?? NaN, 12);
    });
    it("counts it in what the other axle needs sideways", () => {
      const { up } = tall("front", 0.7, 0.13);
      expect(up.verdict).toBe("not_proven");
      expect(up.sideGripNeeded.rear?.[1]).toBeGreaterThan(0.157);
    });
    it("counts it for a lower vehicle, and with its center of mass anywhere near the middle", () => {
      const low = (leftM: Range) => solved({
        ...rig({ weight: { massKg: same(4400) }, center: { aheadM: same(0.27), leftM, upM: same(0.9) }, drag: same(0.025), grade: 0.2, crossSlope: 0.15 }),
        axles: [{ id: "front", aheadM: same(0.9), trackM: 1.3, grip: front(0.545) }, { id: "rear", aheadM: same(-1), trackM: 1.3, grip: front(0.545) }],
      }).up;
      expect(low(same(0)).verdict).toBe("not_proven");
      expect(low(same(0)).gripNeeded?.[1]).toBeGreaterThan(0.561);
      expect(low([-0.05, 0.05]).gripNeeded?.[1]).toBeGreaterThan(low(same(0)).gripNeeded?.[1] ?? NaN);
    });
    it("isn't turned by an open differential, which pushes alike on both sides", () => {
      const along = 0.2 / Math.sqrt(1.04), square = 1 / Math.sqrt(1.0625), left = 0.15 / Math.sqrt(1.04 * 1.0625);
      near(tall("rear", 0.9, 0.9, { drag: same(0), drives: { axles: ["rear"], lighterSide: same(0.3) } }).up.sideGripNeeded.front, left / (square - 1.2 * along));
    });
    it("counts an off-center load with no cross slope at all", () => {
      const off = tall("rear", 0.9, 0.9, { crossSlope: 0, center: { aheadM: same(1), leftM: same(0.2), upM: same(1.2) } });
      expect(off.up.sideGripNeeded.front?.[1]).toBeGreaterThan(0.01);
      expect(off.spinning.climbs).not.toBe("met");
      expect(tall("rear", 0.9, 0.9, { crossSlope: 0 }).up.sideGripNeeded).toEqual({});
    });
  });

  it("waits for the kindest sharing before it calls two locked axles short", () => {
    const tow = cart({ weight: { forceN: same(60) }, axlesAwayM: [3], center: { awayM: same(2.4), upM: same(1) }, downN: undefined, hitch: at(-1.5, 0.3), trackM: 3 });
    const ask = (holding: number) => solved(rig({ grade: 0.1, crossSlope: 0.25, drives: LOCKED, brakes: LOCKED, tow }, front(holding), 3)).up;
    const need = ask(1).gripNeeded;
    if (!need) throw new Error("no need");
    expect(need[1] - need[0]).toBeGreaterThan(0.005);
    expect([ask(need[0] - 0.001).verdict, ask((need[0] + need[1]) / 2).verdict, ask(need[1] + 0.001).verdict]).toEqual(["short", "not_proven", "met"]);
  });
});

it("says what is left once the wheels spin", () => {
  const spins = (grade: number, holding: number, spinning: number, more: Partial<HillTowInput> = {}) => solved(rig({ grade, drag: same(0.1), ...more }, { holding: same(holding), spinning: same(spinning) })).spinning;
  expect(spins(0.05, 0.5, 0.4).outcome).toBe("keeps climbing");
  expect(spins(0.05, 0.5, 0.22).outcome).toBe("sits and spins");
  expect(spins(0.3, 0.9, 0.4, { brakes: LOCKED }).outcome).toBe("slides back, brakes stop it");
  expect(spins(0.3, 0.9, 0.05).outcome).toBe("slides away");
  // A sliding wheel can't be trusted to hold sideways too.
  expect(spins(0.05, 0.5, 0.4, { crossSlope: 0.02 }).climbs).toBe("not_proven");
  expect(solved(rig({ grade: 0.05 }, { holding: same(0.5) })).spinning).toEqual({ climbs: "not_proven", holds: "not_proven", stopsSlide: "not_proven", outcome: "not proven" });
});

it("gives the need without a stated grip, and never calls it met", () => {
  const a = solved(rig({ grade: 0.1 }, {}));
  expect(a.up).toMatchObject({ verdict: "not_proven", reasons: ["No holding grip is stated for rear to pull it up."] });
  expect(a.up.gripNeeded?.[1]).toBeGreaterThan(0.1);
  expect(a.slopes.up).toEqual({ sureUpTo: null, sureNotAt: null });
});

it("calls level itself the slope that is sure not to work when it is", () => {
  expect(solved(rig({ ...byFront, grade: 0.05, drag: same(0.3) }, { holding: same(0.05) })).slopes.up).toEqual({ sureUpTo: null, sureNotAt: 0 });
});

/* A second balance, sharing no formula: real vectors in a level world, one cross product per force, and every row for
   both bodies solved together. */
type Vec = readonly [number, number, number];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const plus = (...all: readonly Vec[]): Vec => all.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0]);
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vec) => times(a, 1 / Math.hypot(...a));
function gauss(rows: readonly (readonly number[])[]): number[] {
  const m = rows.map(r => [...r]), n = m.length;
  for (let c = 0; c < n; c++) {
    const p = m.findIndex((r, i) => i >= c && Math.abs(r[c]!) === Math.max(...m.slice(c).map(x => Math.abs(x[c]!))));
    [m[c], m[p]] = [m[p]!, m[c]!];
    if (Math.abs(m[c]![c]!) < 1e-13) throw new Error("singular");
    for (let r = 0; r < n; r++) { const f = r === c ? 0 : m[r]![c]! / m[c]![c]!; if (f) for (let j = c; j <= n; j++) m[r]![j]! -= f * m[c]![j]!; }
  }
  return m.map((r, i) => r[n]! / r[i]!);
}
interface Case {
  w: number; x: number; left: number; h: number; xf: number; xr: number; drag: readonly [number, number]; grade: number; side: number; climbs: boolean; acting: readonly boolean[];
  /** The front axle's part of the load moved sideways, and whether an open differential gives left and right the same push. */
  toFront: number; open: boolean;
  tow?: { w: number; b: number; h: number; axles: readonly number[]; drag: number; down?: number | undefined; front: boolean; x: number; z: number };
}
/** Loads, the push the acting wheels give uphill, sideways pushes, the hitch force, and the couple each body needs from left and right wheels. */
function balance(c: Case) {
  // Each axle's load sits off its middle once left and right differ, and a wheel's push and drag go with its load. How
  // far off follows from the loads, so it is solved again until it settles.
  let offs: readonly number[] = [0, 0, 0, 0.5];
  for (let i = 0; ; i++) {
    const s = balanced(c, offs), next = [c.toFront * s.roll / s.front, (1 - c.toFront) * s.roll / s.rear, c.tow?.axles.length === 1 ? s.towRoll / s.tow[0]! : 0, s.front / (s.front + s.rear)];
    if (i > 60) throw new Error("doesn't settle");
    if (!next.every(Number.isFinite) || next.every((x, k) => Math.abs(x - offs[k]!) <= 1e-13 * (1 + Math.abs(x)))) return s;
    offs = next;
  }
}
function balanced(c: Case, offs: readonly number[]) {
  const [offFront = 0, offRear = 0, offTow = 0, part = 0.5] = offs;
  // X is uphill in plan, Y left of the climb and Z up. Ahead may be either way along the slope, and left turns with it.
  const up = c.grade >= 0 ? 1 : -1, steep = Math.abs(c.grade), side = c.side * up, uphill = unit([1, 0, steep]), normal = unit([-steep, -side, 1]), toLeft = times(cross(normal, uphill), up), ahead = times(uphill, up);
  const spot = (x: number, z: number, y = 0) => plus(times(ahead, x), times(normal, z), times(toLeft, y)), pulls = times(uphill, c.climbs ? -1 : 1), weigh = (w: number): Vec => [0, 0, -w];
  const names = ["front", "rear", "pushFront", "pushRear", "yFront", "yRear", "roll", ...(c.tow ? ["pull", "down", "side", "towRoll", ...c.tow.axles.flatMap((_, i) => [`n${i}`, `y${i}`])] : [])], rows: number[][] = [];
  type Force = readonly [name: string | null, dir: Vec, at: Vec];
  const body = (forces: readonly Force[], couple: string) => {
    for (let k = 0; k < 6; k++) {
      const row = Array<number>(names.length + 1).fill(0);
      for (const [name, dir, where] of forces) { const v = k < 3 ? dir[k]! : cross(where, dir)[k - 3]!; if (name === null) row[names.length]! -= v; else row[names.indexOf(name)]! += v; }
      if (k >= 3) row[names.indexOf(couple)]! += ahead[k - 3]!;
      rows.push(row);
    }
  };
  // Every wheel drags. What the engine or brake adds goes with the load too, or is the same left and right.
  const wheel = (name: string, e: 0 | 1, x: number, off: number): Force[] => [[name, plus(normal, times(pulls, c.drag[e])), spot(x, 0, off)], [`push${name[0]!.toUpperCase()}${name.slice(1)}`, uphill, spot(x, 0, c.open ? 0 : off)]];
  const own: Force[] = [[null, weigh(c.w), spot(c.x, c.h, c.left)], ...wheel("front", 0, c.xf, offFront), ...wheel("rear", 1, c.xr, offRear), ["yFront", toLeft, spot(c.xf, 0)], ["yRear", toLeft, spot(c.xr, 0)]];
  const t = c.tow;
  if (t) {
    const away = times(ahead, t.front ? 1 : -1), hitch = spot(t.x, t.z), place = (d: number, z: number, y = 0) => plus(spot(t.x, 0, y), times(away, d), times(normal, z));
    body([...own, ["pull", away, hitch], ["down", times(normal, -1), hitch], ["side", toLeft, hitch]], "roll");
    body([[null, weigh(t.w), place(t.b, t.h)], ["pull", times(away, -1), hitch], ["down", normal, hitch], ["side", times(toLeft, -1), hitch], ...t.axles.flatMap((d, i): Force[] => [[`n${i}`, plus(normal, times(pulls, t.drag)), place(d, 0, offTow)], [`y${i}`, toLeft, place(d, 0)]])], "towRoll");
    if (t.axles.length === 2) for (const [name, value] of [["down", t.down ?? 0], ["side", 0]] as const) rows.push([...names.map(n => (n === name ? 1 : 0)), value]);
  } else body(own, "roll");
  // An axle that only rolls pushes nothing. Two that act share by load.
  rows.push(c.acting[0] && c.acting[1] ? [...names.map(n => (n === "pushFront" ? 1 - part : n === "pushRear" ? -part : 0)), 0] : [...names.map(n => (n === (c.acting[0] ? "pushRear" : "pushFront") ? 1 : 0)), 0]);
  const x = gauss(rows), get = (name: string) => x[names.indexOf(name)] ?? 0, tow = (t?.axles ?? []).map((_, i) => get(`n${i}`)), helps = c.climbs ? -1 : 1;
  return {
    front: get("front"), rear: get("rear"), yFront: get("yFront"), yRear: get("yRear"), pull: get("pull"), down: get("down"), tow, yTow: (t?.axles ?? []).map((_, i) => get(`y${i}`)),
    // What the acting wheels put on the ground, their own drag taken off.
    push: ([["Front", "front", 0], ["Rear", "rear", 1]] as const).reduce((sum, [big, name, e]) => sum + (c.acting[e] ? get(`push${big}`) + helps * c.drag[e] * get(name) : 0), 0),
    roll: get("roll") + offFront * get("front") + offRear * get("rear"), towRoll: get("towRoll") + offTow * tow.reduce((sum, n) => sum + n, 0),
  };
}

/** Repeatable, so a failure can be looked at. */
function dice(seed: number) {
  let s = seed;
  const next = () => { s = (s * 1_664_525 + 1_013_904_223) % 4_294_967_296; return s / 4_294_967_296; };
  const inside = ([lo, hi]: Range) => lo + (hi - lo) * next();
  return { next, inside, range: (lo: number, hi: number, wide: number): Range => { const a = inside([lo, hi]); return [a, a + wide * next()]; }, draw: (r: Range) => (next() < 0.6 ? r[next() < 0.5 ? 0 : 1] : inside(r)) };
}
type Dice = ReturnType<typeof dice>;
/** `wide` 0 gives a rig with no ranges at all. */
function question(d: Dice, wide: 0 | 1): HillTowInput {
  const base = 1.5 + 3 * d.next(), crossSlope = d.next() < 0.5 ? 0 : 0.24 * (d.next() - 0.5), two = crossSlope === 0 && d.next() < 0.5, near = 1 + 2 * d.next(), far = near + 1 + 3 * d.next(), ahead = d.next() < 0.5;
  const grip = (): StatedGrip => ({ holding: d.range(0.1, 0.7, 0.2 * wide), spinning: d.range(0.02, 0.3, 0.1 * wide) });
  const set = () => (d.next() < 0.25 ? LOCKED : { axles: [d.next() < 0.5 ? "front" : "rear"] }), drives = set();
  return {
    weight: { forceN: d.range(4e4, 1.6e5, 3e4 * wide) }, center: { aheadM: d.range(0.35 * base, 0.55 * base, 0.12 * base * wide), leftM: d.range(-0.1, 0.1, 0.05 * wide), upM: d.next() < 0.1 ? d.range(4, 12, 0.4 * wide) : d.range(0.3, 1.2, 0.4 * wide) },
    axles: [{ id: "front", aheadM: same(base), trackM: 1.2 + d.next(), grip: grip() }, { id: "rear", aheadM: same(0), trackM: 1.2 + d.next(), grip: grip() }],
    drag: d.range(0, 0.1, 0.05 * wide), drives: { ...drives, ...(drives.axles.length === 1 && d.next() < 0.3 ? { lighterSide: d.range(0.25, 0.4, 0.1 * wide) } : {}) }, brakes: set(),
    ...(d.next() < 0.5 ? { gripCounts: "before_drag" } : { gripCounts: "after_drag", lostInTest: d.range(0, 0.06, 0.04 * wide) }), grade: 0.4 * (d.next() - 0.5), crossSlope,
    ...(d.next() < 0.8 ? { tow: {
      weight: { forceN: d.range(5e3, 6e4, 2e4 * wide) }, center: { awayM: two ? d.range(near + 0.35 * (far - near), near + 0.6 * (far - near), 0.2 * wide) : d.range(0.8 * near, near, 0.3 * wide), upM: d.range(0.3, 1.5, 0.5 * wide) },
      axlesAwayM: two ? [near, far] : [near], trackM: 1.2 + d.next(), drag: d.range(0, 0.1, 0.05 * wide), ...(two ? { downN: d.range(-500, 2000, 1000 * wide) } : {}), grip: grip(),
      hitch: { aheadM: ahead ? d.range(base + 0.3, base + 2, 0.4 * wide) : d.range(-2, -0.7, 0.4 * wide), upM: d.range(0, 1.2, 0.4 * wide) },
    } } : {}),
  };
}
type Kind = "up" | "hold" | "down" | "drive";
const KINDS: readonly Kind[] = ["up", "hold", "down", "drive"];
const least = (works: (grip: number) => boolean) => { let lo = 0, hi = 1e6; for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (works(mid)) hi = mid; else lo = mid; } return hi; };
const force = (w: HillTowInput["weight"]): Range => ("forceN" in w ? w.forceN : [NaN, NaN]);
/** One exact case drawn from the ranges. `need` is the grip to call it met, and `could` the least that could ever do. */
function drawn(q: HillTowInput, kind: Kind, d: Dice, grade = q.grade, toFront = d.draw([0, 1])) {
  const [front, rear] = q.axles, { tow } = q, powered = kind === "up" || kind === "drive", wheels = powered ? q.drives : q.brakes, acting = [front, rear].map(a => wheels.axles.includes(a.id)), both = acting[0] === acting[1];
  const drag: [number, number] = [d.draw(q.drag), d.draw(q.drag)], rest = () => (kind === "hold" ? d.draw([0, 1]) : 1), lost = q.lostInTest ? d.draw(q.lostInTest) : 0;
  const c: Case = {
    w: d.draw(force(q.weight)), x: d.draw(q.center.aheadM), left: d.draw(q.center.leftM), h: d.draw(q.center.upM), xf: front.aheadM[0], xr: rear.aheadM[0], drag: [drag[0] * rest(), drag[1] * rest()], grade, side: q.crossSlope, climbs: kind === "up", acting, toFront, open: powered && !!q.drives.lighterSide,
    ...(tow ? { tow: { w: d.draw(force(tow.weight)), b: d.draw(tow.center.awayM), h: d.draw(tow.center.upM), axles: tow.axlesAwayM, drag: d.draw(tow.drag) * rest(), down: tow.downN && d.draw(tow.downN), front: tow.hitch.aheadM[0] > 0, x: d.draw(tow.hitch.aheadM), z: d.draw(tow.hitch.upM) } } : {}),
  };
  const s = balance(c), load = (acting[0] ? s.front : 0) + (acting[1] ? s.rear : 0), own = ((acting[0] ? drag[0] * s.front : 0) + (acting[1] ? drag[1] * s.rear : 0)) / load;
  const pushes = (kind === "up" ? s.push : -s.push) / load + own, effort = Math.max(0, powered ? pushes : s.push / load), side = [Math.abs(s.yFront / s.front), Math.abs(s.yRear / s.rear)] as const;
  let need = Math.hypot(effort, Math.max(...side.filter((_, e) => acting[e])));
  if (powered && q.drives.lighterSide) {
    // Equal torque on each wheel, and the sideways push shared as well as it can be.
    const share = d.draw(q.drives.lighterSide), parts = [share, 1 - share].map(f => ({ n: f * load, p: effort / 2 / f })), y = Math.abs(acting[0] ? s.yFront : s.yRear);
    need = least(mu => parts.every(w => w.p <= mu) && parts.reduce((sum, w) => sum + w.n * Math.sqrt(mu * mu - w.p * w.p), 0) >= y);
  }
  const atLeast = powered ? effort : Math.max(0, effort - own);
  const could = both ? least(mu => side.every(y => y <= mu) && s.front * Math.sqrt(mu * mu - side[0] ** 2) + s.rear * Math.sqrt(mu * mu - side[1] ** 2) >= atLeast * load) : powered ? need : Math.hypot(atLeast, acting[0] ? side[0] : side[1]);
  const across: Record<string, number> = {};
  if (q.crossSlope !== 0 || q.center.leftM.some(y => y !== 0)) { if (!acting[0]) across.front = side[0]; if (!acting[1]) across.rear = side[1]; if (tow && q.crossSlope !== 0) across["the tow"] = Math.abs(s.yTow[0]! / s.tow[0]!); }
  const room = (s.front * front.trackM + s.rear * rear.trackM) / 2 - Math.abs(s.roll), towRoom = tow && q.crossSlope !== 0 ? s.tow[0]! * tow.trackM! / 2 - Math.abs(s.towRoll) : 1;
  return { s, pushes, need: Math.max(0, powered ? need - lost : need), could: Math.max(0, could - lost), atLeast, own: acting[0] ? s.yFront : s.yRear, across, lost, stands: s.front > 0 && s.rear > 0 && s.tow.every(n => n > 0) && room > 0 && towRoom > 0 };
}
const isIn = (x: number, r: Range | null | undefined) => !!r && x >= r[0] - 1e-8 * (1 + Math.abs(x)) && x <= r[1] + 1e-8 * (1 + Math.abs(x));
const held = (good: boolean, what: string) => { if (!good) throw new Error(what); };

describe("against a second balance", () => {
  const answerOf = (a: HillTowAnswer, kind: Kind) => (kind === "drive" ? { ...a.down, gripNeeded: a.down.driven.gripNeeded, sideGripNeeded: a.down.driven.sideGripNeeded } : a[kind]);
  const agrees = (a: HillTowAnswer, kind: Kind, one: ReturnType<typeof drawn>, what: string) => {
    const m = answerOf(a, kind), { s } = one;
    held(isIn(s.front, m.axleLoadN?.front) && isIn(s.rear, m.axleLoadN?.rear), `${what} axle loads ${s.front} ${s.rear} ${JSON.stringify(m.axleLoadN)}`);
    s.tow.forEach((n, i) => { held(isIn(n, m.towAxleLoadN?.[i]), `${what} tow load`); });
    if (s.tow.length) held(isIn(s.pull, m.hitch?.alongN) && isIn(s.down, m.hitch?.downN), `${what} hitch`);
    if (!m.gripNeeded) { held(kind === "drive" && one.pushes <= 1e-9, `${what} no need`); return; }
    held(one.need <= m.gripNeeded[1] + 1e-8 && one.could >= m.gripNeeded[0] - 1e-8, `${what} need ${one.need}, at least ${one.could}, given ${m.gripNeeded.join(" to ")}`);
    for (const [id, y] of Object.entries(one.across)) held(isIn(y, m.sideGripNeeded[id]) && Math.max(0, y - one.lost) >= (m.sideGripNeeded[id]?.[0] ?? NaN) - 1e-8, `${what} sideways ${id}`);
  };

  // The need is furthest from the middle with all of the load moved sideways on one axle, or none of it.
  it("matches 3,000 exact rigs, and is tight on them", () => {
    const d = dice(11);
    let same0 = 0, below = 0, plain = 0, tips = 0, driven = 0;
    for (let n = 0; n < 3000; n++) {
      // One in three has its center of mass right on the middle, so with no cross slope nothing pushes it sideways.
      const asked = question(d, 0), q = n % 3 ? asked : { ...asked, center: { ...asked.center, leftM: same(0) } }, a = solved(q);
      for (const kind of KINDS) {
        const one = drawn(q, kind, d), m = answerOf(a, kind);
        if (!one.stands) { tips++; held(m.verdict !== "met", `${n} ${kind} falls, called met`); continue; }
        if (m.stands !== "yes") { held(kind === "hold", `${n} ${kind} stands, called ${m.stands}`); continue; }
        agrees(a, kind, one, `${n} ${kind}`);
        if (kind === "drive") { held((one.pushes > 1e-9) === (a.down.driven.needed === "yes"), `${n} driven`); if (one.pushes > 1e-9) driven++; }
        if (kind !== "up" || q.drives.lighterSide) continue;
        const ends = [0, 1].map(toFront => drawn(q, kind, d, q.grade, toFront)), most = Math.max(...ends.map(e => e.need)), passes = ends[0]!.own * ends[1]!.own <= 0;
        held(Math.abs((m.gripNeeded?.[1] ?? NaN) - most) < 1e-9, `${n} loose, ${m.gripNeeded?.[1]} for ${most}`);
        same0++;
        if (q.drives.axles.length === 2) { if (q.crossSlope !== 0 || q.center.leftM[0] !== 0) continue; plain++; }
        const fewest = passes ? Math.max(0, one.atLeast - one.lost) : Math.min(...ends.map(e => e.could));
        held(Math.abs((m.gripNeeded?.[0] ?? NaN) - fewest) < 1e-9, `${n} loose below, ${m.gripNeeded?.[0]} for ${fewest}`);
        below++;
      }
    }
    expect(same0).toBeGreaterThan(1500);
    expect(below).toBeGreaterThan(1400);
    expect(plain).toBeGreaterThan(50);
    expect(tips).toBeGreaterThan(100);
    expect(driven).toBeGreaterThan(300);
  });

  it("holds every case drawn from 80 rigs of ranges, in its needs, verdicts and slopes", () => {
    const d = dice(12), claims = { met: 0, short: 0, not_proven: 0 };
    for (let n = 0; n < 80; n++) {
      const q = question(d, 1), a = solved(q), up = q.grade >= 0 ? 1 : -1;
      const grips = (kind: Kind) => q.axles.filter(x => (kind === "up" || kind === "drive" ? q.drives : q.brakes).axles.includes(x.id)).map(x => x.grip.holding!);
      const sideways = (one: ReturnType<typeof drawn>, sure: boolean) => Object.entries(one.across).every(([id, y]) => { const g = (q.axles.find(x => x.id === id) ?? q.tow!).grip.holding!; return sure ? y <= g[0] : y - one.lost <= g[1]; });
      /** Whether this one case works, judged as hard (sure) or as kindly as the stated grip allows. */
      const works = (kind: "up" | "hold" | "down", grade: number, sure: boolean) => {
        const one = drawn(q, kind, d, grade), fine = one.stands && sideways(one, sure) && (sure ? grips(kind).every(g => one.need <= g[0]) : grips(kind).some(g => one.could <= g[1]));
        if (kind !== "down" || !fine) return fine;
        const pushed = drawn(q, "drive", d, grade);
        return pushed.pushes <= 0 || sideways(pushed, sure) && (sure ? grips("drive").every(g => pushed.need <= g[0]) : grips("drive").some(g => pushed.could <= g[1]));
      };
      for (const kind of ["up", "hold", "down"] as const) {
        claims[a[kind].verdict]++;
        const { sureUpTo, sureNotAt } = a.slopes[kind];
        for (let i = 0; i < 40; i++) {
          if (a[kind].stands === "yes") for (const k of kind === "down" ? ["down", "drive"] as const : [kind]) { const one = drawn(q, k, d); held(one.stands, `${n} ${k} falls`); if (k !== "drive" || a.down.driven.gripNeeded || one.pushes > 1e-9) agrees(a, k, one, `${n} ${k}`); }
          if (a[kind].verdict === "met") held(works(kind, q.grade, true), `${n} ${kind} met is wrong`);
          if (a[kind].verdict === "short") held(!works(kind, q.grade, false), `${n} ${kind} short is wrong`);
          if (sureUpTo !== null) held(works(kind, up * sureUpTo * (i % 2 ? 1 : d.next()), true), `${n} ${kind} isn't sure up to ${sureUpTo}`);
          if (sureNotAt !== null) held(!works(kind, up * sureNotAt, false), `${n} ${kind} works at ${sureNotAt}`);
        }
      }
    }
    expect(Math.min(...Object.values(claims))).toBeGreaterThan(10);
  });
});

it("gives the axle loads and the tipping that wheelLoads does", () => {
  const d = dice(13);
  let loads = 0, tips = 0;
  for (let n = 0; n < 160; n++) {
    const { tow, ...rest } = question(d, 1), q: HillTowInput = n % 2 ? rest : { ...rest, ...(tow ? { tow } : {}), crossSlope: 0 }, { up } = solved(q);
    if (q.tow && (!up.hitch || up.hitch.downN[0] < 0)) continue;
    const pull = up.hitch?.alongN ?? same(0), front = (q.tow?.hitch.aheadM[0] ?? 0) > 0;
    const r = wheelLoads({
      wheels: q.axles.flatMap(a => [-1, 1].map(s => ({ id: `${a.id}${s}`, axle: a.id, xMm: a.aheadM[0] * 1000, yMm: s * a.trackM * 500 }))), weight: q.weight, center: { x: q.center.aheadM, y: q.center.leftM, z: q.center.upM }, forwardDeg: 0,
      grade: q.grade, crossSlope: q.crossSlope, balanced: [], limits: [], ...(q.tow && up.hitch ? { drawbar: { backN: front ? [-pull[1], -pull[0]] : pull, downN: up.hitch.downN, at: { x: q.tow.hitch.aheadM, y: same(0), z: q.tow.hitch.upM } } } : {}),
    });
    if ("refused" in r) throw new Error(r.refused);
    if (!q.tow) { expect(r.tips).toBe(({ yes: "no", maybe: "maybe", no: "yes" } as const)[up.stands]); tips++; }
    if (r.tips !== "no" || !up.axleLoadN) continue;
    for (const { id, loadN } of r.axles) {
      const mine = up.axleLoadN[id];
      if (!loadN || !mine) throw new Error("no load");
      // With a tow, wheelLoads doesn't know that its pull and push go together, so it may only be wider.
      expect(loadN[0]).toBeLessThanOrEqual(mine[0] + 1e-2);
      expect(loadN[1]).toBeGreaterThanOrEqual(mine[1] - 1e-2);
      if (!q.tow) { expect(mine[0] - loadN[0]).toBeLessThan(1e-2); expect(loadN[1] - mine[1]).toBeLessThan(1e-2); }
      loads++;
    }
  }
  expect(loads).toBeGreaterThan(120);
  expect(tips).toBeGreaterThan(80);
});

it("refuses what it can't answer, in words", () => {
  const says = (more: Partial<HillTowInput>, words: RegExp) => { expect(hillTow(rig({ grade: 0.05, ...more }))).toEqual({ refused: expect.stringMatching(words) }); };
  expect(hillTowIssue(rig({ tow: cart() }))).toBeNull();
  says({ weight: { forceN: [5, 1] } }, /vehicle's weight/);
  says({ weight: { massKg: [NaN, 1] } }, /vehicle's weight/);
  says({ center: { aheadM: same(1), leftM: same(0), upM: same(-1) } }, /center of mass above the ground/);
  says({ drag: [-0.1, 0] }, /drag/);
  says({ grade: 1.5 }, /100%/);
  says({ drives: { axles: ["front", "rear"] } }, /only when they are locked together/);
  says({ brakes: { axles: ["middle"] } }, /Name the braked axles: front and rear/);
  says({ gripCounts: "after_drag" }, /Say how much as lostInTest/);
  says({ lostInTest: same(0.1) }, /had lost nothing/);
  says({ drives: { axles: ["front"], lighterSide: [0, 0.4] } }, /may carry nothing/);
  says({ drives: { ...LOCKED, lighterSide: [0.3, 0.4] } }, /one driving axle only/);
  for (const between of ["open", true]) {
    says({ drives: { axles: ["front"], between } as unknown as HillTowInput["drives"] }, /between can only be "locked".*lighterSide/);
    says({ brakes: { axles: ["rear"], between } as unknown as HillTowInput["brakes"] }, /between can only be "locked"/);
  }
  const { axles: [ahead, behind] } = rig();
  says({ axles: [{ ...ahead, id: "the tow" }, behind], drives: { axles: ["rear"] } }, /"the tow" is what this check calls the tow/);
  says({ tow: cart({ trackM: -0.005 }) }, /track of the tow's axle/);
  says({ tow: cart({ downN: undefined }) }, /needs its push down/);
  says({ tow: cart({ axlesAwayM: [3] }) }, /settles its own push/);
  says({ tow: cart({ axlesAwayM: [1, 2, 3] }) }, /one or two axles/);
  says({ tow: cart({ hitch: { aheadM: [1, 2], upM: same(0.5) } }) }, /nearer one axle/);
  says({ tow: cart(), crossSlope: 0.1 }, /no cross slope only/);
  says({ tow: cart({ axlesAwayM: [3], downN: undefined }), crossSlope: 0.1 }, /track of the tow's axle/);
});

// A tow drags at the ground while the hitch shoves it from above, which presses its wheels down harder. Past drag x hitch height = axle distance, balance has no answer.
describe("a tow whose own drag could dig it in", () => {
  const dug = (upM: Range) => solved(rig({ grade: 0.5, tow: { weight: { forceN: same(20) }, center: { awayM: same(0.5), upM: same(0.5) }, axlesAwayM: [1], drag: same(0.5), hitch: { aheadM: same(-1), upM }, grip: firm } })).down;

  it("isn't worked out when the declared hitch heights reach that point", () => {
    expect(dug(same(1.8)).verdict).not.toBe("met");
    for (const upM of [[1, 3], [1, 2], [1.9, 2.1], [2.5, 3]] as const) {
      const down = dug(upM);
      expect([down.verdict, down.stands]).toEqual(["not_proven", "maybe"]);
      expect(down.reasons.join(" ")).toMatch(/drag/);
    }
  });

  it("is still worked out short of it", () => expect(dug([1, 1.1]).reasons.join(" ")).not.toMatch(/dig in/));
});
