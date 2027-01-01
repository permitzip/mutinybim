/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
// `checks.wheelLoads` on real modeled machines, and the answers Showcase sheet G-480 prints. The seed runs no checks,
// so they are recorded here from the example: UPDATE_GOLDEN=1 writes them again.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asElementId, type ModelState, type PartInstance, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { checkWheelLoads } from "@permitzip/bim-moves";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import type { Measure } from "@permitzip/bim-units";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import example from "../examples/check-wheel-loads";
import { checks, defineScript, kitDeclarations, runScript, searchReference, sliceModel, units, type WheelLoadReport, type WheelLoadSpec } from "../src";

const freshShowcase = withShowcaseFixture();
const sliceOf = (model: ModelState) => sliceModel(model, { kinds: ["part"] }, [], Object.values(PROTOCOL_FEATURES), {}, {});
const kg = (v: number) => units.of("mass", v, "kg"), kN = (v: number) => units.of("force", v, "kN");
const both = (v: Measure) => [v, v] as const;
const DUMPER = "showcase-wheel-loads-dumper-1";
const spec: WheelLoadSpec = {
  part: DUMPER,
  axles: ["front", "rear"].map((id) => ({ id, wheels: [`${id}_wheel_left`, `${id}_wheel_right`] })),
  weight: both(kg(4000)), center: { x: both(units.mm(0)), y: both(units.mm(0)), z: both(units.mm(900)) }, ground: "level",
};
async function ask(model: ModelState, asked: WheelLoadSpec): Promise<WheelLoadReport> {
  const got: WheelLoadReport[] = [];
  const script = defineScript({ kind: "layout", reads: { kinds: ["part"] }, parameters: {}, async run(ctx) { got.push(await checks.wheelLoads(ctx, asked)); ctx.report("answered", true); } });
  await runScript(script, { slice: sliceOf(model), scriptHash: "sha256:g480", values: {} });
  const [one] = got;
  if (!one) throw new Error("no answer");
  return one;
}
function changed(model: ModelState, change: (part: PartInstance) => Partial<PartInstance>, retype: (def: PartTypeDefinition) => PartTypeDefinition = (def) => def): ModelState {
  const part = model.elements[asElementId(DUMPER)], type = part?.kind === "part" ? model.elements[part.typeId] : undefined;
  if (part?.kind !== "part" || type?.kind !== "part_type") throw new Error("no dumper");
  return { ...model, elements: { ...model.elements, [part.id]: { ...part, ...change(part) }, [type.id]: { ...type, definition: retype(type.definition) } } };
}
const newtons = (load: readonly [Measure, Measure] | null | undefined) => load?.map((v) => units.in_(v, "N")) ?? [];
const W = 4000 * 9.80665;

it("is found by what people call it, and says its types", () => {
  for (const query of ["checks.wheelLoads", "axle weight on a ramp", "G-480"]) expect(searchReference(query, 3).map((hit) => hit.name)).toContain("checks.wheelLoads");
  expect(kitDeclarations()).toContain("export interface WheelLoadSpec");
});

it("reads the modeled wheels and works the axles out by leverage, in any units", async () => {
  const model = freshShowcase(), a = await ask(model, spec);
  expect(a.wheels.map((w) => [w.id, w.axle, units.in_(w.at.x, "mm"), units.in_(w.at.y, "mm"), units.in_(w.radius, "mm")].map((v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v)))).toEqual([
    ["front_wheel_left", "front", -780, 900, 400], ["front_wheel_right", "front", 780, 900, 400], ["rear_wheel_left", "rear", -780, -1000, 400], ["rear_wheel_right", "rear", 780, -1000, 400],
  ]);
  expect(newtons(a.axles[0]?.load)[0]).toBeCloseTo(W * 1000 / 1900, 1);
  expect(newtons(a.wheels[0]?.load)[0]).toBeCloseTo(W * (1000 / 1900 - 0.5), 1);
  expect(newtons(a.wheels[0]?.load)[1]).toBeCloseTo(W / 2, 1);
  // The same mass in pounds, and as a force, and the center in inches.
  const pounds = await ask(model, { ...spec, weight: both(units.of("mass", 4000 / 0.45359237, "lb")), center: { ...spec.center, z: both(units.in(900 / 25.4)) } });
  const force = await ask(model, { ...spec, weight: both(units.of("force", W / 4.4482216152605, "lbf")) });
  for (const other of [pounds, force]) other.wheels.forEach((w, i) => newtons(w.load).forEach((n, end) => { expect(Math.abs(n - (newtons(a.wheels[i]?.load)[end] ?? NaN))).toBeLessThan(0.01); }));
});

it("doesn't care where the vehicle stands, which way it faces or how its wheels are turned", async () => {
  const model = freshShowcase(), a = await ask(model, spec);
  const moved = await ask(changed(model, (p) => ({ position: { x: p.position.x + 12_345, y: p.position.y - 999 }, rotationDeg: 137, values: { ...p.values, steer: 25, rolled: 4321 } })), spec);
  moved.axles.forEach((axle, i) => newtons(axle.load).forEach((n, end) => { expect(Math.abs(n - (newtons(a.axles[i]?.load)[end] ?? NaN))).toBeLessThan(0.01); }));
});

it("reads another machine the same way: the forklift on G-444, its loads on the front wheels", async () => {
  const model = freshShowcase(), truck = Object.values(model.elements).find((e) => e.kind === "part" && e.typeId === "showcase-drive-truck-type");
  const a = await ask(model, { ...spec, part: truck?.id ?? "" });
  // Axles at 420 and -880: a center at 0 is 880 ahead of the rear one.
  expect(newtons(a.axles[0]?.load)[0]).toBeCloseTo(W * 880 / 1300, 1);
  expect(a.wheels.map((w) => Math.round(units.in_(w.radius, "mm")))).toEqual([310, 310, 230, 230]);
});

it("keeps what it was asked when the script changes its object meanwhile, and changes nothing itself", async () => {
  const model = freshShowcase(), mine = { ...spec, weight: [kg(4000), kg(4000)] as [Measure, Measure] }, before = JSON.stringify(mine);
  const script = defineScript({ kind: "layout", reads: { kinds: ["part"] }, parameters: {}, async run(ctx) {
    const pending = checks.wheelLoads(ctx, mine);
    expect(JSON.stringify(mine)).toBe(before);
    mine.weight[1] = kg(9000);
    ctx.report("total", units.in_((await pending).total[1], "N"));
  } });
  const out = await runScript(script, { slice: sliceOf(model), scriptHash: "sha256:g480", values: {} });
  expect(out).toMatchObject({ kind: "edits", steps: 0 });
  expect(out.report?.[0]?.value).toBeCloseTo(W, 1);
});

it("refuses a question it can't answer truthfully", async () => {
  const model = freshShowcase(), refuses = async (asked: unknown, words: RegExp, on = model) => { await expect(ask(on, asked as WheelLoadSpec)).rejects.toThrow(words); };
  const { weight: _, ...weightless } = spec, { center: __, ...centerless } = spec;
  await refuses(weightless, /weight as \[lowest, highest\]/);
  await refuses(centerless, /center/);
  await refuses({ ...spec, weight: [4000, 4000] }, /units\.of\("mass"/);
  await refuses({ ...spec, weight: [kg(4000), kN(40)] }, /weight/);
  await refuses({ ...spec, center: { ...spec.center, z: both(kg(1)) } }, /center\.z/);
  const { ground: ___, ...groundless } = spec;
  await refuses(groundless, /ground as "level"/);
  await refuses({ ...spec, ground: undefined }, /instead of passing undefined/);
  await refuses({ ...spec, wieght: 1 }, /did you mean "weight"/);
  await refuses({ ...spec, limits: [{ axle: "front", maximum: kN(1) }] }, /maximum/);
  await refuses({ ...spec, weight: [kg(5000), kg(4000)] }, /weight lowest first\. Its first number is larger/);
  const rear = ["rear_wheel_left", "rear_wheel_right"], percent = (v: number) => units.of("slope", v, "%");
  for (const balanced of [5, null, rear, [[1, 2]]]) await refuses({ ...spec, balanced }, /balanced as a list of sets/);
  await refuses({ ...spec, limits: { axle: "front", max: kN(1) } }, /limits as a list/);
  await refuses({ ...spec, balanced: [rear], ground: { grade: percent(0), crossSlope: percent(10) }, limits: [{ wheel: "rear_wheel_right", max: kN(9.4) }] }, /only on level ground with no pull/);
  await refuses({ ...spec, part: "nothing" }, /isn't a placed part/);
  await refuses({ ...spec, part: "showcase-yard-barrier-2" }, /no moving pieces/);
  await refuses({ ...spec, axles: [spec.axles[0], { id: "rear", wheels: ["rear_wheel_left", "rear_whel_right"] }] }, /no piece "rear_whel_right"/);
  await refuses({ ...spec, axles: [spec.axles[0], { id: "rear", wheels: ["rear_wheel_left", "skip"] }] }, /"skip" can't be read as a wheel/);
  // Leaving out a wheel that stands on the ground would share its load among the rest.
  await refuses({ ...spec, axles: [spec.axles[0], { id: "rear", wheels: ["rear_wheel_left"] }] }, /"rear_wheel_right" stands on the ground too/);
  // A wheel drawn with its axle off its middle doesn't roll where it is drawn.
  const off = changed(model, () => ({}), (def) => ({ ...def, model: def.model?.schema !== 3 ? def.model : { ...def.model, joints: def.model.joints.map((j) => (j.kind === "revolute" && j.id === "rear_wheel_axle_left" ? { ...j, axis: { ...j.axis, at: { ...j.axis.at, z: 380 } } } : j)) } }));
  await refuses(spec, /axle doesn't run through its middle/, off);
});

it("requires a round tread, even when a square block has exactly the same box and axle", async () => {
  const square = changed(freshShowcase(), () => ({}), def => ({ ...def, model: def.model?.schema !== 3 ? def.model : {
    ...def.model, sketches: def.model.sketches.map(sketch => sketch.id !== "rear_wheel_left" ? sketch : {
      ...sketch, points: [{ id: "a", u: -1400, v: 0 }, { id: "b", u: -600, v: 0 }, { id: "c", u: -600, v: 800 }, { id: "d", u: -1400, v: 800 }],
      entities: [{ kind: "rectangle", id: "rear_wheel_left_edge", corners: ["a", "b", "c", "d"] }],
      constraints: [{ kind: "fix", point: "a", u: -1400, v: 0 }, { kind: "fix", point: "c", u: -600, v: 800 }],
    }),
  } }));
  await expect(ask(square, spec)).rejects.toThrow(/isn't drawn round about its axle/);
});

it("withholds both an overload and a definite tip if the skip can carry load too", async () => {
  const ground = changed(freshShowcase(), () => ({}), def => ({ ...def, model: def.model?.schema !== 3 ? def.model : {
    ...def.model, features: def.model.features.map(f => f.id === "skip_floor_solid" && f.kind === "extrude" ? { ...f, start: 0 } : f),
  } }));
  const loaded = await ask(ground, { ...spec, limits: [{ axle: "front", max: kN(1) }] });
  expect(loaded).toMatchObject({ verdict: "not_proven", limits: [{ verdict: "not_proven" }] });
  expect(loaded.reasons.join(" ")).toContain("skip");
  expect(loaded.wheels[0]?.load).not.toBeNull();
  const forward = { ...spec, center: { ...spec.center, y: both(units.mm(1300)) } };
  expect(await ask(freshShowcase(), forward)).toMatchObject({ verdict: "short", tips: "yes" });
  const supported = await ask(ground, forward);
  expect(supported).toMatchObject({ verdict: "not_proven", tips: "maybe" });
  expect(supported.tipping.some(edge => edge.sure)).toBe(false);
});

it("looks up one part and its type, however much else the model holds", () => {
  const model = freshShowcase(), looked: string[] = [];
  const never = (): never => { throw new Error("went through the whole model"); };
  const elements = new Proxy(model.elements, { ownKeys: never, get: (all, key) => { looked.push(String(key)); return Reflect.get(all, key) as unknown; } });
  const answer = checkWheelLoads({ ...model, elements }, {
    partId: DUMPER, axles: spec.axles, weight: { massKg: [4000, 4000] }, center: { x: [0, 0], y: [0, 0], z: [0.9, 0.9] }, grade: 0, crossSlope: 0, balanced: [], limits: [],
  });
  expect(answer).toMatchObject({ verdict: "met", partId: DUMPER });
  expect(looked).toEqual([DUMPER, "showcase-yard-dumper-type"]);
});

it("runs the example in the Showcase and prints on G-480 what it answers", async () => {
  const out = await runScript(example, { slice: sliceOf(freshShowcase()), scriptHash: "sha256:g480", values: {} });
  expect(out).toMatchObject({ kind: "edits", steps: 0 });
  const rows = (out.report ?? []).map(({ label, value }) => [label, value] as const);
  expect(rows.map(([, value]) => (value as { verdict: string }).verdict)).toEqual(["met", "met", "met", "not_proven", "met", "short"]);
  const target = join(__dirname, "../../bim-first-party/src/seed/showcase-wheel-loads.recorded.ts");
  const recorded = `// SPDX-License-Identifier: Apache-2.0\n// Recorded from check-wheel-loads by bim-script's wheel-loads.test.ts. Do not edit by hand.\nexport const RECORDED_WHEEL_LOADS: readonly (readonly [string, { readonly verdict: string; readonly kN: Readonly<Record<string, readonly number[] | null>> } & Readonly<Record<string, unknown>>])[] = ${JSON.stringify(rows, null, 2)};\n`;
  if (process.env.UPDATE_GOLDEN === "1") writeFileSync(target, recorded);
  expect(readFileSync(target, "utf8").replace(/\r\n/g, "\n")).toBe(recorded);
});
