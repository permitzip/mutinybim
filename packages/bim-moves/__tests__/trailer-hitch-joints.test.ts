/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
// A hitch set back from the towing axle, and a trailer whose front axle steers with its tongue.
import { createHash } from "node:crypto";
import { proveTrailerHitch, readTrailerHitchWitness, type TrailerHitchInput, type TrailerHitchWitness } from "../src";
import type { Interval } from "../src/interval";

const DEG = Math.PI / 180;
const has = ([lo, hi]: Interval, value: number) => lo <= value && value <= hi;
const width = ([lo, hi]: Interval) => hi - lo;
function prove(input: TrailerHitchInput): TrailerHitchWitness {
  const answer = proveTrailerHitch(input);
  if (answer.status !== "checked") throw new Error(answer.reason);
  expect(readTrailerHitchWitness(JSON.parse(JSON.stringify(answer.witness)), input).status).toBe("accepted");
  return answer.witness;
}
const centered: TrailerHitchInput = { trailerAxleDistanceM: 8, initialAngleRad: [0.2, 0.2], limitRad: 0.8, segments: [{ signedLengthM: 10, curvaturePerM: 0 }] };
/** 40 degrees of turn at a 4 m radius. */
const turn: TrailerHitchInput = { trailerAxleDistanceM: 4.5, initialAngleRad: [0, 0], limitRad: 1.3, segments: [{ signedLengthM: 4 * 40 * DEG, curvaturePerM: 0.25 }] };
const wagon: TrailerHitchInput = {
  trailerAxleDistanceM: 2, hitchSetBackM: 1, initialAngleRad: [0, 0], limitRad: 1.3,
  secondJoint: { axleDistanceM: 3, initialAngleRad: [0, 0], limitRad: 1.3 }, segments: [{ signedLengthM: 6, curvaturePerM: 0.1 }],
};

/** Exact for a centered hitch on one curvature, by the tangent of the half angle. */
function centeredExact(k: number, s: number, start: number, length: number): number {
  const t = Math.tan(start / 2);
  if (k === 0) return 2 * Math.atan(t * Math.exp(-s / length));
  const d = 1 / length ** 2 - k * k, q = Math.sqrt(Math.abs(d)), b = 1 / length;
  // t' = k/2 - t/length + k t^2/2
  if (d < 0) return 2 * Math.atan((q * Math.tan((q * s) / 2 + Math.atan((k * t - b) / q)) + b) / k);
  const up = (b + q) / k, down = (b - q) / k, r = ((t - up) / (t - down)) * Math.exp(q * s);
  return 2 * Math.atan((up - r * down) / (1 - r));
}
/** Set back c, the swing less atan(ck) moves like a centered trailer of length L / sqrt(1 + (ck)^2). */
function setBackExact(k: number, s: number, start: number, length: number, c: number): number {
  const lean = Math.atan(c * k);
  return lean + centeredExact(k, s, start - lean, length / Math.hypot(1, c * k));
}
/** No angle formula: move the points, and let each axle drop straight toward what pulls it. */
function drag(input: TrailerHitchInput, steps: number): { hitch: number; second: number } {
  const c = input.hitchSetBackM ?? 0, L1 = input.trailerAxleDistanceM, L2 = input.secondJoint?.axleDistanceM ?? 1;
  let x = 0, y = 0, heading = 0, tongue = -input.initialAngleRad[0], body = tongue - (input.secondJoint?.initialAngleRad[0] ?? 0);
  let fx = -c - L1 * Math.cos(tongue), fy = -L1 * Math.sin(tongue), rx = fx - L2 * Math.cos(body), ry = fy - L2 * Math.sin(body);
  for (const { signedLengthM, curvaturePerM } of input.segments) {
    const ds = signedLengthM / steps;
    for (let i = 0; i < steps; i++) {
      const mid = heading + (curvaturePerM * ds) / 2;
      x += ds * Math.cos(mid); y += ds * Math.sin(mid); heading += curvaturePerM * ds;
      const hx = x - c * Math.cos(heading), hy = y - c * Math.sin(heading);
      tongue = Math.atan2(hy - fy, hx - fx); fx = hx - L1 * Math.cos(tongue); fy = hy - L1 * Math.sin(tongue);
      body = Math.atan2(fy - ry, fx - rx); rx = fx - L2 * Math.cos(body); ry = fy - L2 * Math.sin(body);
    }
  }
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  return { hitch: wrap(heading - tongue), second: wrap(tongue - body) };
}
/** Fourth-order integration of both joints, with every state along the way. */
function integrate(input: TrailerHitchInput, hitch: number, second: number, perSegment = 4000) {
  const c = input.hitchSetBackM ?? 0, L1 = input.trailerAxleDistanceM, L2 = input.secondJoint?.axleDistanceM ?? 1, states: [number, number][] = [[hitch, second]];
  let p = hitch, q = second;
  for (const { signedLengthM, curvaturePerM: k } of input.segments) {
    const h = signedLengthM / perSegment;
    const rate = (a: number, b: number): [number, number] => {
      const tongue = (Math.sin(a) - c * k * Math.cos(a)) / L1;
      return [k - tongue, tongue - ((Math.cos(a) + c * k * Math.sin(a)) * Math.sin(b)) / L2];
    };
    for (let i = 0; i < perSegment; i++) {
      const a = rate(p, q), b = rate(p + (h / 2) * a[0], q + (h / 2) * a[1]), d = rate(p + (h / 2) * b[0], q + (h / 2) * b[1]), e = rate(p + h * d[0], q + h * d[1]);
      p += (h / 6) * (a[0] + 2 * b[0] + 2 * d[0] + e[0]); q += (h / 6) * (a[1] + 2 * b[1] + 2 * d[1] + e[1]);
      states.push([p, q]);
    }
  }
  return states;
}

it("leaves a centered hitch's answer and receipt as they were", () => {
  // Every key, its order, all text and the number of steps, with each number left out: the last digits of sin and atan differ between JavaScript versions.
  const shape = (value: unknown) => createHash("sha384").update(JSON.stringify(value, (_, v: unknown) => typeof v === "number" ? "#" : v)).digest("hex").slice(0, 24);
  const before: [TrailerHitchInput, string, TrailerHitchWitness["verdict"], Interval, Interval][] = [
    [centered, "bb997cbaf111fb48bb770934", "within_declared_limit", [0.05699686799151591, 0.05786989278119845], [0.05699686799151591, 0.2]],
    [{ ...centered, initialAngleRad: [0.1, 0.15], limitRad: 0.3, segments: [{ signedLengthM: -12, curvaturePerM: 0.03 }, { signedLengthM: 12, curvaturePerM: -0.05 }] },
      "ef23d685c243146dce93d1f8", "outside_declared_limit", [-0.4056950890113361, -0.35024467844505325], [-0.4056950890113361, 0.15]],
    [turn, "160bdc090ab3db3cd32ac00a", "within_declared_limit", [0.5235928840418703, 0.5248105477565104], [0, 0.5248105477565104]],
    [{ ...centered, initialAngleRad: [0.8, 0.8] }, "8bdfa3b9baa82b16daaa0704", "not_proven", [0.24047830789392433, 0.24138090970345014], [0.24047830789392433, 0.8]],
  ];
  for (const [input, digest, verdict, end, range] of before) {
    const answer = proveTrailerHitch(input);
    expect(shape(answer)).toBe(digest);
    const witness = prove(input);
    expect(witness.verdict).toBe(verdict);
    for (const [now, was] of [[witness.endRad, end], [witness.rangeRad, range]] as const) for (const i of [0, 1] as const) expect(Math.abs(now[i] - was[i])).toBeLessThan(1e-11);
  }
  expect(Object.keys(readTrailerHitchWitness(prove({ ...centered, initialAngleRad: [0.8, 0.8] }), { ...centered, initialAngleRad: [0.8, 0.8] }))).toEqual(["status", "verdict", "endRad", "rangeRad"]);
});

it("swings about 43 degrees with the hitch 2.2 m back, where a centered one swings 30", () => {
  const setBack = { ...turn, hitchSetBackM: 2.2 }, { endRad } = prove(setBack), s = 4 * 40 * DEG;
  expect(has(endRad, setBackExact(0.25, s, 0, 4.5, 2.2))).toBe(true);
  expect(endRad[0] / DEG).toBeGreaterThan(42.5);
  expect(endRad[1] / DEG).toBeLessThan(43.5);
  expect(width(endRad)).toBeLessThan(1e-3);
  expect(Math.abs(drag(setBack, 200_000).hitch - endRad[0])).toBeLessThan(1e-3);
  expect(prove(turn).endRad[1] / DEG).toBeLessThan(30.2);
  // Limit between the two: leaving the set back out gives the wrong answer.
  expect(prove({ ...turn, limitRad: 0.6 }).verdict).toBe("within_declared_limit");
  expect(prove({ ...setBack, limitRad: 0.6 }).verdict).toBe("outside_declared_limit");
});

it("encloses the closed form for a hitch behind, over and ahead of the axle, both ways along the path", () => {
  let seed = 11, checks = 0;
  const rand = (a: number, b: number) => { seed = (seed * 48271) % 2147483647; return a + ((b - a) * seed) / 2147483647; };
  for (let i = 0; i < 60; i++) {
    const k = i % 6 === 0 ? 0 : rand(-0.25, 0.25), s = rand(-4, 6), c = i % 7 === 0 ? 0 : rand(-1.5, 4), L = rand(1, 12), p = rand(-0.4, 0.4);
    const input: TrailerHitchInput = { trailerAxleDistanceM: L, hitchSetBackM: c, initialAngleRad: [p, p + 0.02], limitRad: 1.4, segments: [{ signedLengthM: s, curvaturePerM: k }] };
    const w = prove(input), states = w.endpoints[0]!;
    for (const start of [p, p + 0.01, p + 0.02]) for (let j = 0; j < states.length; j += Math.max(1, Math.floor(states.length / 20))) {
      const exact = setBackExact(k, (s * (j + 1)) / states.length, start, L, c);
      if (!has(states[j]!, exact) || !has(w.rangeRad, exact)) throw new Error(`case ${i}, step ${j}: ${exact} is outside ${states[j]}`);
      checks++;
    }
  }
  expect(checks).toBeGreaterThan(3000);
});

it("settles in a steady turn at both joints' closed form", () => {
  // Each axle runs on its own circle about the turn's center, at right angles to its radius.
  const R = 12, c = 1, L1 = 2, L2 = 3, front = Math.sqrt(R * R + c * c - L1 * L1);
  const hitch = Math.atan(c / R) + Math.atan(L1 / front), second = Math.asin(L2 / front);
  const legs = [1, 2].map(() => ({ signedLengthM: 20, curvaturePerM: 1 / R }));
  const settled = prove({ ...wagon, segments: legs });
  for (const [range, exact] of [[settled.endRad, hitch], [settled.secondJoint!.endRad, second]] as const) {
    expect(Math.abs(range[0] - exact)).toBeLessThan(1e-3);
    expect(Math.abs(range[1] - exact)).toBeLessThan(1e-3);
  }
  const held = prove({ ...wagon, initialAngleRad: [hitch, hitch], secondJoint: { ...wagon.secondJoint!, initialAngleRad: [second, second] }, segments: legs });
  for (const state of held.endpoints.flat()) expect(has([state[0] - 1e-12, state[1] + 1e-12], hitch)).toBe(true);
  for (const state of held.secondJoint!.endpoints.flat()) expect(has([state[0] - 1e-12, state[1] + 1e-12], second)).toBe(true);
  const single = prove({ ...turn, hitchSetBackM: 2.2, segments: [1, 2].map(() => ({ signedLengthM: 20, curvaturePerM: 0.1 })) });
  expect(Math.abs(single.endRad[0] - (Math.atan(0.22) + Math.asin(0.1 * 4.5 / Math.hypot(1, 0.22))))).toBeLessThan(2e-3);
});

it("folds both joints further and further when it backs up", () => {
  const input: TrailerHitchInput = { ...wagon, initialAngleRad: [0.05, 0.05], secondJoint: { axleDistanceM: 3, initialAngleRad: [-0.05, -0.05], limitRad: 0.6 }, limitRad: 0.6, segments: [1, 2, 3].map(() => ({ signedLengthM: -1.5, curvaturePerM: 0 })) };
  const w = prove(input), ends = w.endpoints.map((states) => states.at(-1)!), seconds = w.secondJoint!.endpoints.map((states) => states.at(-1)!);
  expect(ends[0]![0]).toBeGreaterThan(0.05);
  expect(seconds[0]![1]).toBeLessThan(-0.05);
  for (let i = 1; i < 3; i++) {
    expect(ends[i]![0] - ends[i - 1]![1]).toBeGreaterThan(0);
    expect(seconds[i]![1] - seconds[i - 1]![0]).toBeLessThan(0);
  }
  expect(ends[2]![0] - ends[1]![1]).toBeGreaterThan(ends[1]![1] - ends[0]![0]);
  expect(seconds[2]![1] - seconds[1]![0]).toBeLessThan(seconds[1]![1] - seconds[0]![1]);
  // The second joint alone can pass its limit, and that decides the answer.
  expect(w.secondJoint!.verdict).toBe("outside_declared_limit");
  expect(w.verdict).toBe("outside_declared_limit");
  expect(w.rangeRad[1]).toBeLessThan(0.6);
  expect(readTrailerHitchWitness(w, input)).toMatchObject({ verdict: "outside_declared_limit", hitchVerdict: "within_declared_limit" });
  const moved = drag(input, 100_000);
  expect(Math.abs(moved.hitch - w.endRad[0])).toBeLessThan(1e-3);
  expect(Math.abs(moved.second - w.secondJoint!.endRad[0])).toBeLessThan(1e-3);
  // Dead straight stays straight, though 10 m back on a 2 m tongue magnifies the bound about 150 times.
  const straight = prove({ ...wagon, segments: [{ signedLengthM: -10, curvaturePerM: 0 }] });
  expect(Math.max(...straight.rangeRad, ...straight.secondJoint!.rangeRad)).toBeLessThan(0.02);
});

it("encloses both joints at every step, and the motion between steps, for every start in the given ranges", () => {
  let seed = 23, checks = 0;
  const rand = (a: number, b: number) => { seed = (seed * 48271) % 2147483647; return a + ((b - a) * seed) / 2147483647; };
  for (let i = 0; i < 40; i++) {
    const p = rand(-0.5, 0.5), q = rand(-0.5, 0.5), spread = i % 2 ? 0.05 : 0;
    const input: TrailerHitchInput = {
      trailerAxleDistanceM: rand(0.8, 4), hitchSetBackM: rand(-2, 4), initialAngleRad: [p, p + spread], limitRad: 1.4,
      secondJoint: { axleDistanceM: rand(0.8, 6), initialAngleRad: [q, q + spread], limitRad: 1.4 },
      segments: [{ signedLengthM: rand(-3, 4), curvaturePerM: rand(-0.3, 0.3) }, { signedLengthM: rand(-3, 4), curvaturePerM: rand(-0.3, 0.3) }],
    };
    const w = prove(input), second = w.secondJoint!;
    for (const a of [0, 0.4, 1]) for (const b of [0, 0.7, 1]) {
      const path = integrate(input, p + a * spread, q + b * spread, 4096);
      path.forEach(([x, y], at) => {
        if (!has(w.rangeRad, x) || !has(second.rangeRad, y)) throw new Error(`case ${i}: the range misses ${x}, ${y}`);
        if (at === 0) return;
        const leg = Math.floor((at - 1) / 4096), into = at - leg * 4096, n = w.endpoints[leg]!.length;
        if (into % (4096 / n)) return;
        const step = into / (4096 / n) - 1;
        if (!has(w.endpoints[leg]![step]!, x) || !has(second.endpoints[leg]![step]!, y)) throw new Error(`case ${i}, leg ${leg}, step ${step}: missed ${x}, ${y}`);
        checks++;
      });
    }
  }
  expect(checks).toBeGreaterThan(40_000);
});

it("mirrors left and right", () => {
  const a = prove(wagon), b = prove({ ...wagon, segments: [{ signedLengthM: 6, curvaturePerM: -0.1 }] });
  expect(a.endRad[0]).toBeCloseTo(-b.endRad[1], 10);
  expect(a.secondJoint!.endRad[0]).toBeCloseTo(-b.secondJoint!.endRad[1], 10);
});

it("says why when neither side of a limit is proven", () => {
  const read = (input: TrailerHitchInput) => readTrailerHitchWitness(prove(input), input);
  const forward = { ...turn, segments: [{ signedLengthM: 2, curvaturePerM: 0 }] };
  expect(read({ ...forward, hitchSetBackM: 1, initialAngleRad: [1.3, 1.3] })).toMatchObject({ status: "accepted", verdict: "not_proven", reason: expect.stringMatching(/^The hitch angle could be on either side of its limit/) });
  // A wide start, backed up, spreads until the limit falls inside the range.
  const wide = read({ ...wagon, secondJoint: { axleDistanceM: 3, initialAngleRad: [-0.1, 0.1], limitRad: 0.5 }, segments: [{ signedLengthM: -8, curvaturePerM: 0 }] });
  expect(wide).toMatchObject({ verdict: "not_proven", secondJoint: { verdict: "not_proven" }, reason: expect.stringMatching(/^The second joint's angle could be on either side of its limit/) });
  expect(read({ ...turn, hitchSetBackM: 2.2 })).not.toHaveProperty("reason");
});

it("takes an optional value that is undefined as left out", () => {
  const unset = { hitchSetBackM: undefined, secondJoint: undefined };
  expect(JSON.stringify(proveTrailerHitch({ ...turn, ...unset }))).toBe(JSON.stringify(proveTrailerHitch(turn)));
  expect(readTrailerHitchWitness(prove(turn), { ...turn, ...unset }).status).toBe("accepted");
  expect(prove({ ...turn, hitchSetBackM: 2.2, secondJoint: undefined })).toEqual(prove({ ...turn, hitchSetBackM: 2.2 }));
  // Only those two: a required value or a part of the second joint can't be unset.
  for (const wrong of [{ ...turn, limitRad: undefined }, { ...wagon, secondJoint: { ...wagon.secondJoint, limitRad: undefined } }])
    expect(proveTrailerHitch(wrong as unknown as TrailerHitchInput)).toMatchObject({ status: "not_proven", witness: null });
});

it("refuses inputs it doesn't cover", () => {
  const second = wagon.secondJoint!;
  const wrong: unknown[] = [
    { ...wagon, hitchSetBackM: 5.1 }, { ...wagon, hitchSetBackM: -5.1 }, { ...wagon, hitchSetBackM: "1" }, { ...wagon, hitchSetBackM: null },
    { ...wagon, secondJoint: null }, { ...wagon, secondJoint: {} }, { ...wagon, secondJoint: { ...second, axleDistanceM: 0 } }, { ...wagon, secondJoint: { ...second, axleDistanceM: -3 } },
    { ...wagon, secondJoint: { ...second, initialAngleRad: [0.2, 0.1] } }, { ...wagon, secondJoint: { ...second, initialAngleRad: [1.5, 1.5] } }, { ...wagon, secondJoint: { ...second, limitRad: 2 } },
    { ...wagon, secondJoint: { ...second, thirdJoint: second } }, { ...wagon, setBackM: 1 },
  ];
  for (const input of wrong) expect(proveTrailerHitch(input as TrailerHitchInput)).toEqual({ status: "not_proven", reason: "unsupported hitch declaration", witness: null });
  for (const notFinite of [NaN, Infinity]) expect(proveTrailerHitch({ ...wagon, hitchSetBackM: notFinite })).toMatchObject({ status: "not_proven", witness: null });
});

it("refuses a receipt that was changed or belongs to another declaration", () => {
  const w = prove(wagon), second = wagon.secondJoint!, { secondJoint: _, ...one } = wagon, { hitchSetBackM: __, ...over } = wagon;
  for (const other of [one, over, { ...wagon, hitchSetBackM: 1.01 }, { ...wagon, secondJoint: { ...second, axleDistanceM: 3.01 } }, { ...wagon, secondJoint: { ...second, limitRad: 1.2 } }, { ...wagon, secondJoint: { ...second, initialAngleRad: [0, 0.01] as Interval } }])
    expect(readTrailerHitchWitness(w, other)).toEqual({ status: "rejected", reason: "invalid or stale declaration" });
  const changed = (change: (copy: any) => void) => { const copy = JSON.parse(JSON.stringify(w)); change(copy); return readTrailerHitchWitness(copy, wagon); };
  const at = 100;
  expect(changed((c) => { c.secondJoint.endpoints[0][at][1] -= 1e-4; }).status).toBe("rejected");
  expect(changed((c) => { c.secondJoint.endpoints[0][at] = [0, 0]; })).toEqual({ status: "rejected", reason: "second joint enclosure too small" });
  expect(changed((c) => { c.endpoints[0][at] = [0, 0]; })).toEqual({ status: "rejected", reason: "endpoint enclosure too small" });
  expect(changed((c) => { c.secondJoint.endpoints[0].pop(); })).toEqual({ status: "rejected", reason: "incomplete grid" });
  expect(changed((c) => { c.secondJoint.rangeRad = [0, 0]; }).status).toBe("rejected");
  expect(changed((c) => { c.secondJoint.rangeRad[1] += 0.01; }).status).toBe("rejected");
  expect(changed((c) => { c.secondJoint.endRad = [0, 0]; }).status).toBe("rejected");
  expect(changed((c) => { c.secondJoint.verdict = "outside_declared_limit"; }).status).toBe("rejected");
  expect(changed((c) => { c.verdict = "outside_declared_limit"; }).status).toBe("rejected");
  expect(changed((c) => { c.schema = "mutiny.trailer-hitch/1"; }).status).toBe("rejected");
  expect(changed((c) => { delete c.secondJoint; }).status).toBe("rejected");
  expect(readTrailerHitchWitness({ ...prove(centered), schema: "mutiny.trailer-hitch/2" }, centered).status).toBe("rejected");
});

it("keeps the longest allowed path inside the receipt's size limit", () => {
  const lengths = [10.241, 10.241, 10.241, 5.121, 2.561, 1.281, 0.161, 0.152];
  expect(prove({ ...wagon, segments: lengths.map((signedLengthM) => ({ signedLengthM, curvaturePerM: 0 })) }).secondJoint!.endpoints.flat().length).toBeGreaterThan(2000);
});
