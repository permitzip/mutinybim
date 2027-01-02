/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import example from "../examples/check-lift-duty";
import { building, checks, defineScript, equipment, kitDeclarations, kitExample, lintScript, parts, runScript, searchReference, sliceModel, thermal, units, type LiftDutySpec, type ScriptContext } from "../src";
import { typeCheck } from "./support/type-check";

installFirstPartyAddOns();
const empty: ModelState = { modelId: "lift-duty", revision: 1 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const slice = (complete = true) => sliceModel(empty, { all: true }, [], Object.values(PROTOCOL_FEATURES), {}, complete ? { moveLinkInventoryComplete: true } : {});
const { mm, of } = units;
const LOWERING = "This load goes down. checks.liftDuty works out raising only. Lowering isn't worked out yet, so no power is given.";

/** Run `ask` with a 500 kg cube, turned 30 degrees, that nothing is near. */
async function withBlock(ask: (ctx: ScriptContext, spec: LiftDutySpec) => Promise<void>, floor = false): Promise<void> {
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    async run(ctx) {
      const level = building.level(ctx, { name: "Lift", elevation: mm(0) });
      const cube = parts.part("Cube", { type: "Test", category: "generic" });
      cube.box({ length: mm(100), width: mm(100), height: mm(100) });
      ctx.edit({ type: "save_part_types", types: [{ typeId: "test.cube", definition: cube.build() }] });
      const { id } = equipment.place(ctx, { level, type: "test.cube", at: { x: mm(0), y: mm(0) }, height: mm(0), rotationDeg: 30 });
      if (floor) building.floor(ctx, { level, points: [[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]].map(([x = 0, y = 0]) => ({ x: mm(x), y: mm(y) })), thickness: mm(150), id: "lift-floor" });
      await ask(ctx, { lift: { partId: id, kind: "slide", localAxis: [0, 0, 1], from: mm(0), to: mm(1200) }, mass: of("mass", 500, "kg"), time: of("time", 20, "s"), driveEfficiency: 1 });
      ctx.report("asked", true);
    },
  });
  const out = await runScript(script, { slice: slice(), values: {}, scriptHash: "sha256:lift" });
  expect(out.report?.[0]?.value).toBe(true);
}

it("runs the example: the watts worked by hand, every watt once, and nothing under a beam or going down", async () => {
  for (const ask of ["how big a motor to lift", "hoist power"]) expect(searchReference(ask, 3).map((entry) => entry.name)).toContain("checks.liftDuty");
  const { source = "" } = kitExample("check-lift-duty") ?? {};
  expect(lintScript(source)).toEqual([]);
  expect(typeCheck(new Map([["/kit/bim-script.d.ts", kitDeclarations()], ["/ex/check-lift-duty.ts", source]]))).toEqual([]);
  const answers = async (complete: boolean) => ((await runScript(example, { slice: slice(complete), values: {}, scriptHash: "sha256:lift-example" })).report ?? []).map((row) => row.value as Record<string, unknown>);
  const [single, range, blocked, lowered] = await answers(true);
  const at = (answer: Record<string, unknown> | undefined, key: string) => answer?.[key] as number[];
  // By hand, first column: 525 x 9.80665 x 1.2 = 6,178 J, / 20 = 308.9 W, / (0.99 x 0.90) = 346.7 W, / 0.75 = 462.3 W, and 462.3 x 20 - 6,178 = 3,067 J. Ranges are rounded outward.
  const byHand = { shaftW: [347, 347], driveLossW: [38, 38], electricalW: [462, 462], motorLossW: [116, 116], storedJ: [6178, 6178], heatJ: [3067, 3067] };
  const ranges = { shaftW: [328, 368], driveLossW: [19, 59], electricalW: [386, 525], motorLossW: [57, 158], storedJ: [6178, 6178], heatJ: [1550, 4311] };
  const leftOut = expect.arrayContaining(["resistance from guides, rollers and air", "acceleration", "the brake coil"]);
  const whole = ([low = NaN, high = NaN]: number[]) => high - low < 1e-6 ? [Math.round(low), Math.round(high)] : [Math.floor(low), Math.ceil(high)];
  for (const [answer, want] of [[single, byHand], [range, ranges]] as const) {
    expect(answer).toMatchObject({ way: "clear", leftOut });
    expect(Object.keys(want).map((key) => [key, whole(at(answer, key))])).toEqual(Object.entries(want));
    for (const end of [0, 1]) {
      const [load, drive, motor, drawn, heat, stored] = ["loadW", "driveLossW", "motorLossW", "electricalW", "heatJ", "storedJ"].map((key) => at(answer, key)[end] ?? NaN) as [number, number, number, number, number, number];
      expect(load + drive + motor).toBeCloseTo(drawn, 9);
      expect(heat + stored).toBeCloseTo(drawn * 20, 6);
    }
  }
  expect(blocked).toEqual({ way: "blocked", reason: "Something is in the way of this lift, so no power is given." });
  expect(lowered?.reason).toBe(LOWERING);
  // Where links can't be read the way isn't proven, so there is no power to lean on.
  expect((await answers(false))[0]).toEqual({ way: "not-proven", reason: "The way up isn't proven clear, so no power is given. `move` says what couldn't be checked.", unread: ["$linked-inventory"] });
});

it("hands its shaft watts to the motor heat balance", async () => {
  await withBlock(async (ctx, spec) => {
    const { duty } = await checks.liftDuty(ctx, spec);
    // By hand: 500 x 9.80665 x 1.2 = 5,883.99 J, / 20 s = 294.2 W, / 0.90 = 326.9 W, and 326.9 - 294.2 = 32.7 W.
    expect(duty?.storedJ[0]).toBeCloseTo(5883.99, 2);
    expect(duty?.shaftW?.[0]).toBeCloseTo(294.2, 1);
    const motor = thermal.motorHeatBalance({ equipmentId: "H", source: "by hand", interval: "lift", shaftW: duty?.shaftW?.[0] ?? NaN, efficiency: 0.9, roomId: "room", casingTo: "room", shaftTo: "load" });
    expect(motor.electricalW).toBeCloseTo(326.9, 1);
    expect(motor.roomGainW).toBeCloseTo(32.7, 1);
  });
});

it("says how to start from a floor the load stands on", async () => {
  await withBlock(async (ctx, spec) => {
    const from = (up: number) => checks.liftDuty(ctx, { ...spec, lift: { ...spec.lift, from: mm(up) } });
    expect(await from(0)).toMatchObject({ state: "blocked", duty: null, reason: expect.stringContaining("start the lift 1 mm up") });
    expect(await from(1)).toMatchObject({ state: "clear", reason: null, duty: { riseMm: expect.closeTo(1199, 6) } });
  }, true);
});

it("counts only the rise of a slope, and gives nothing for a level or lowering move", async () => {
  await withBlock(async (ctx, spec) => {
    const along = async (localAxis: readonly [number, number, number]) => checks.liftDuty(ctx, { ...spec, lift: { ...spec.lift, localAxis } });
    // 3 along for 4 up: 960 mm of rise in 1,200.
    expect((await along([3, 0, 4])).duty?.riseMm).toBeCloseTo(960, 6);
    for (const flat of [[1, 0, 0], [1, 1, 0]] as const) expect(await along(flat)).toMatchObject({ duty: null, reason: "The load doesn't go up, so no power is given." });
    const lowering = { duty: null, reason: LOWERING };
    expect(await along([0, 0, -1])).toMatchObject(lowering);
    // Down from a height, along an axis that points up.
    expect(await checks.liftDuty(ctx, { ...spec, lift: { ...spec.lift, from: mm(1200), to: mm(0) } })).toMatchObject(lowering);
  });
});

it("takes ranges, and refuses what it can't use", async () => {
  await withBlock(async (ctx, spec) => {
    const { duty } = await checks.liftDuty(ctx, { ...spec, mass: [of("mass", 400, "kg"), of("mass", 500, "kg")] });
    expect(duty?.shaftW?.map(Math.round)).toEqual([235, 294]);
    const { time: _, ...untimed } = spec;
    expect((await checks.liftDuty(ctx, untimed)).duty?.shaftW).toBeNull();
    for (const bad of [{ mass: of("length", 500, "mm") }, { mass: 500 }, { mass: of("mass", 0, "kg") }, { mass: [of("mass", 500, "kg"), of("mass", 400, "kg")] }, { mass: [of("mass", 500, "kg")] },
      { time: of("time", 0, "s") }, { driveEfficiency: 90 }, { driveEfficiency: [0.9, 0.8] }, { driveEfficiency: [0.5] }, { motorEfficiency: 0.9 }, { lift: { ...spec.lift, kind: "turn" } }, { effciency: 0.9 }, { lift: { ...spec.lift, axis: [0, 0, 1] } }])
      await expect(checks.liftDuty(ctx, { ...spec, ...bad } as unknown as LiftDutySpec)).rejects.toThrow(/checks\.liftDuty/);
  });
});

it("reads the way and the rise from the same model when the part is turned on its side meanwhile", async () => {
  await withBlock(async (ctx, spec) => {
    const level = building.level(ctx, { name: "Overhead", elevation: mm(0) });
    equipment.place(ctx, { level, type: "test.cube", at: { x: mm(0), y: mm(0) }, height: mm(600) });
    const lift = { ...spec.lift, localAxis: [1, 0, 0] as const };
    const pending = checks.liftDuty(ctx, { ...spec, lift });
    expect(await checks.move(ctx, lift)).toMatchObject({ state: "clear" });
    ctx.edit({ type: "set_parameters", id: lift.partId, scope: "instance", mount: "on_side" });
    expect(await pending).toMatchObject({ state: "clear", duty: null, reason: "The load doesn't go up, so no power is given." });
    // Asked again, its own x points up and the cube above is in the way.
    expect(await checks.liftDuty(ctx, { ...spec, lift })).toMatchObject({ state: "blocked", duty: null, move: { firstContactMm: 550 } });
  });
});

it("refuses a mass or time with anything beside its kind and value, and a power too small to work out", async () => {
  await withBlock(async (ctx, spec) => {
    const kg = of("mass", 500, "kg");
    for (const bad of [{ mass: { ...kg, unit: "lb" } }, { mass: { ...kg, units: "lb" } }, { mass: [{ ...kg, unit: "lb" }, kg] }, { mass: [kg, { ...kg, unit: "lb" }] },
      { time: { kind: "time", value: 2, unit: "min" } }, { time: { kind: "time", value: 2, units: "min" } }])
      await expect(checks.liftDuty(ctx, { ...spec, ...bad } as unknown as LiftDutySpec)).rejects.toThrow(/checks\.liftDuty (mass|time).*"units?"/);
    await expect(checks.liftDuty(ctx, { ...spec, mass: { kind: "mass", value: Number.MIN_VALUE } })).rejects.toThrow(/less power or energy than can be worked out/);
    // Two minutes, said with its unit, is still two minutes.
    expect((await checks.liftDuty(ctx, { ...spec, mass: { kind: "mass", value: 500 }, time: of("time", 2, "min") })).duty?.shaftW?.[0]).toBeCloseTo(5883.99 / 120, 2);
  });
});
