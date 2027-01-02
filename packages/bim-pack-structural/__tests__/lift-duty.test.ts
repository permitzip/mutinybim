/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { qty, type Quantity } from "@permitzip/bim-units";
import { liftDuty, type LiftLoad } from "../src";

/**
 * 525 kg up 1.2 m in 20 s on two falls of rope over 98% sheaves, through 90% gears.
 * By hand: 525 x 9.80665 = 5,148.5 N, x 1.2 = 6,178.2 J held by the load, / 20 s = 308.9 W.
 * The rope pulls 5,148.5 / 1.98 = 2,600.3 N and runs at 2 x 0.06 m/s, so the drum gives 312.0 W.
 * Shaft 312.0 / 0.90 = 346.7 W, of which 346.7 - 308.9 = 37.8 W is lost on the way.
 */
const drive = (1.98 / 2) * 0.9;
// Plain casts, so a test can also give what qty refuses, such as Infinity.
const kg = (low: number, high = low) => [low as Quantity<"mass">, high as Quantity<"mass">] as const;
const m = (value: number) => value as Quantity<"length">, s = (value: number) => value as Quantity<"time">;
const load: LiftLoad = { mass: kg(525), rise: m(1.2), travel: m(1.2), time: s(20), driveEfficiency: [drive, drive] };
const near = (range: readonly [number, number] | null, low: number, high = low) => { expect(range?.[0]).toBeCloseTo(low, 1); expect(range?.[1]).toBeCloseTo(high, 1); };

it("matches the hand calculations", () => {
  const duty = liftDuty(load);
  near(duty.forceN, 5148.5); near(duty.storedJ, 6178.2); near(duty.loadW, 308.9); near(duty.shaftW, 346.7); near(duty.driveLossW, 37.8);
  near(duty.shaftW, (5148.49 / 1.98) * 2 * 0.06 / 0.9);
  // 500 x 9.80665 x 1.2 = 5,883.99 J, / 20 s = 294.2 W with nothing lost.
  const plain = liftDuty({ ...load, mass: kg(500, 500), driveEfficiency: [1, 1] });
  expect(plain.storedJ[0]).toBeCloseTo(5883.99, 2);
  near(plain.shaftW, 294.2); expect(plain.driveLossW).toEqual([0, 0]);
});

it("gives a range for a range, the most where the least gets through", () => {
  const duty = liftDuty({ ...load, driveEfficiency: [0.99 * 0.85, 0.99 * 0.95] });
  // Best 308.9 / 0.9405 = 328.5 W. Worst 308.9 / 0.8415 = 367.1 W.
  near(duty.loadW, 308.9); near(duty.shaftW, 328.5, 367.1); near(duty.driveLossW, 19.5, 58.2);
  near(liftDuty({ ...load, mass: kg(500, 550) }).shaftW, 330.2, 363.2);
});

it("holds every value the given ranges allow", () => {
  const wide = liftDuty({ ...load, mass: kg(400, 525), driveEfficiency: [0.5, 0.95] });
  for (const mass of [400, 433.3, 525]) for (const d of [0.5, 0.7, 0.9499, 0.95]) {
    const one = liftDuty({ ...load, mass: kg(mass), driveEfficiency: [d, d] });
    for (const key of ["forceN", "storedJ", "loadW", "shaftW", "driveLossW"] as const) {
      expect(one[key]?.[0]).toBeGreaterThanOrEqual(wide[key]?.[0] ?? NaN);
      expect(one[key]?.[1]).toBeLessThanOrEqual(wide[key]?.[1] ?? NaN);
    }
  }
});

it.each([0.05, 0.5, 0.891, 0.999999, 1])("splits the shaft's work between the load and the drive at %d", (d) => {
  const { loadW, shaftW, driveLossW } = liftDuty({ ...load, driveEfficiency: [d, d] });
  expect((loadW?.[0] ?? NaN) + (driveLossW?.[0] ?? NaN)).toBeCloseTo(shaftW?.[0] ?? NaN, 9);
});

it("gives no power without a time, and no shaft power without a drive efficiency", () => {
  const untimed = liftDuty({ ...load, time: null });
  expect(untimed).toMatchObject({ loadW: null, shaftW: null, driveLossW: null, notes: ["No time was given, so no power is known."] });
  near(untimed.storedJ, 6178.2);

  // Shaft watts that leave out the drive's loss would be too low, and would hide that heat.
  const { driveEfficiency: _, ...bare } = load;
  const duty = liftDuty(bare);
  near(duty.loadW, 308.9);
  expect(duty).toMatchObject({ shaftW: null, driveLossW: null, notes: [expect.stringMatching(/No drive efficiency.*Give 1 only if nothing is lost/)] });
});

it("names what it leaves out, and leaves the motor to the motor heat balance", () => {
  const duty = liftDuty(load);
  for (const missing of ["resistance", "acceleration", "brake coil", "drive electronics", "standstill"]) expect(duty.leftOut.join("; ")).toContain(missing);
  expect(Object.keys(duty).filter((key) => /electrical|motor|heat/i.test(key))).toEqual([]);
});

it("pulls less, over further, up a slope", () => {
  const duty = liftDuty({ ...load, travel: m(2.4) });
  near(duty.forceN, 2574.2); near(duty.storedJ, 6178.2);
  expect(duty.forceN[0] * 2.4).toBeCloseTo(duty.storedJ[0], 6);
});

it.each<Partial<LiftLoad>>([
  { mass: kg(0, 500) }, { mass: kg(600, 500) }, { mass: kg(500, Infinity) }, { rise: m(0) }, { rise: m(-0.005) }, { rise: m(NaN) }, { rise: m(1.3) },
  { time: s(0) }, { time: s(NaN) }, { driveEfficiency: [0.9, 1.1] }, { driveEfficiency: [0, 0.9] }, { driveEfficiency: [0.9, 0.5] },
  { driveEfficiency: [Number.MIN_VALUE, 1] }, { time: s(Number.MIN_VALUE) },
  // Too small for a double: the power would come out as zero.
  { mass: kg(Number.MIN_VALUE, Number.MIN_VALUE) }, { mass: kg(Number.MIN_VALUE, 500) }, { mass: kg(1e-300, 1e-300), time: s(1e300) },
])("refuses %j", (bad) => { expect(() => liftDuty({ ...load, ...bad })).toThrow(RangeError); });

it("takes only lengths, masses and times, so metres can't pass as millimetres", () => {
  const metres = liftDuty({ ...load, rise: qty("length", 1.2, "m"), travel: qty("length", 1200, "mm") });
  expect(metres.storedJ[0]).toBeCloseTo(6178.19, 2);
  expect(metres.riseMm).toBeCloseTo(1200, 9);
  // @ts-expect-error A bare number has no unit.
  liftDuty({ ...load, rise: 1.2 });
  // @ts-expect-error A time isn't a length.
  liftDuty({ ...load, rise: qty("time", 1.2, "s") });
});
