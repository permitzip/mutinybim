/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
// `checks.hillTow` on real modeled machines, and the answers Showcase sheet G-481 prints. The seed runs no checks, so
// they are recorded here from the example: UPDATE_GOLDEN=1 writes them again.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyMat4, asElementId, partBodyPoses, partDefinition, type ModelState, type PartInstance, type PartModel3, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { checkHillTow } from "@permitzip/bim-moves";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import type { Measure } from "@permitzip/bim-units";
import { HILL_TOW_MM } from "../../bim-first-party/src/seed/showcase-hill-tow";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import example from "../examples/check-hill-tow";
import { checks, defineScript, kitDeclarations, runScript, searchReference, sliceModel, units, type HillTowReport, type HillTowSpec, type HillVerdict } from "../src";

const freshShowcase = withShowcaseFixture();
const sliceOf = (model: ModelState) => sliceModel(model, { kinds: ["part"] }, [], Object.values(PROTOCOL_FEATURES), {}, {});
const kg = (v: number) => units.of("mass", v, "kg"), mm = (v: number) => units.mm(v), percent = (v: number) => units.of("slope", v, "%");
const both = <T>(v: T) => [v, v] as const;
const place = (x: number, y: number, z: number) => ({ x: both(mm(x)), y: both(mm(y)), z: both(mm(z)) });
const DUMPER = "showcase-hill-tow-dumper-2";
const tires = { holding: [0.45, 0.55], spinning: [0.25, 0.3] } as const;
const tow = { weight: both(kg(1900)), center: { fromHitch: both(mm(2100)), up: both(mm(800)) }, axles: [mm(2300)], drag: both(0.025), hitch: place(0, -1550, 500) };
const spec: HillTowSpec = {
  part: DUMPER, axles: ["front", "rear"].map((id) => ({ id, wheels: [`${id}_wheel_left`, `${id}_wheel_right`] })),
  weight: both(kg(4400)), center: place(0, 270, 900), ground: { grade: percent(10), crossSlope: percent(0) }, drag: both(0.025),
  drives: { axles: ["front"] }, brakes: { axles: ["front", "rear"], between: "locked" }, grip: { counts: "before_drag", axles: { front: tires, rear: tires } }, tow,
};
async function ask(model: ModelState, asked: HillTowSpec): Promise<HillTowReport> {
  const got: HillTowReport[] = [];
  const script = defineScript({ kind: "layout", reads: { kinds: ["part"] }, parameters: {}, async run(ctx) { got.push(await checks.hillTow(ctx, asked)); ctx.report("answered", true); } });
  await runScript(script, { slice: sliceOf(model), scriptHash: "sha256:g481", values: {} });
  const [one] = got;
  if (!one) throw new Error("no answer");
  return one;
}
function partOf(model: ModelState, id: string): { part: PartInstance; def: PartTypeDefinition } {
  const part = model.elements[asElementId(id)], type = part?.kind === "part" ? model.elements[part.typeId] : undefined;
  if (part?.kind !== "part" || type?.kind !== "part_type") throw new Error(`no ${id}`);
  return { part, def: type.definition };
}
function changed(model: ModelState, change: (part: PartInstance) => Partial<PartInstance>, retype: (def: PartTypeDefinition) => PartTypeDefinition = (def) => def): ModelState {
  const { part, def } = partOf(model, DUMPER), type = model.elements[part.typeId];
  if (type?.kind !== "part_type") throw new Error("no type");
  return { ...model, elements: { ...model.elements, [part.id]: { ...part, ...change(part) }, [type.id]: { ...type, definition: retype(def) } } };
}
const numbers = (a: HillTowReport) => (["up", "hold", "down"] as const).flatMap((k) => {
  const m = a[k], loads = [...Object.values(m.axleLoads ?? {}), ...(m.towAxleLoads ?? []), ...(m.hitch ? [m.hitch.along, m.hitch.down] : [])].flat().map((v: Measure) => units.in_(v, "kN"));
  return [...(m.gripNeeded ?? []), ...Object.values(m.sideGripNeeded).flat(), ...loads];
});
const alike = (a: HillTowReport, b: HillTowReport) => {
  const [x, y] = [numbers(a), numbers(b)];
  expect(x.length).toBeGreaterThan(20);
  expect(y).toHaveLength(x.length);
  x.forEach((v, i) => { expect(Math.abs(v - (y[i] ?? NaN))).toBeLessThan(1e-6); });
};

it("is found by what people call it, and says its types", () => {
  for (const query of ["checks.hillTow", "can it pull the trailer up the ramp", "G-481"]) expect(searchReference(query, 3).map((hit) => hit.name)).toContain("checks.hillTow");
  expect(kitDeclarations()).toContain("export interface HillTowSpec");
  const verdict: HillVerdict = "met";
  expect(kitDeclarations()).toContain(`export type HillVerdict = "${verdict}"`);
});

it("works the modeled dumper and trailer out by leverage", async () => {
  const { up } = await ask(freshShowcase(), spec), g = 9.80665, cos = 1 / Math.hypot(1, 0.1), sin = 0.1 * cos;
  // The trailer about its hitch, then the dumper about its rear axle, 1,900 mm behind the front one. Drag is 0.025 of each load.
  const W = 1.9 * g, axle = (W * cos * 2.1 + W * sin * (0.8 - 0.5)) / (2.3 + 0.025 * 0.5), down = W * cos - axle, pull = W * sin + 0.025 * axle;
  const V = 4.4 * g, front = (V * cos * 1.27 - V * sin * 0.9 - down * 0.55 - pull * 0.5) / 1.9, rear = V * cos + down - front;
  const loads = Object.fromEntries(Object.entries(up.axleLoads ?? {}).map(([id, [low]]) => [id, units.in_(low, "kN")]));
  expect(loads.front).toBeCloseTo(front, 9);
  expect(loads.rear).toBeCloseTo(rear, 9);
  expect(up.hitch && units.in_(up.hitch.along[0], "kN")).toBeCloseTo(pull, 9);
  expect(up.gripNeeded?.[1]).toBeCloseTo((V * sin + pull + 0.025 * rear) / front + 0.025, 9);
  expect(up).toMatchObject({ verdict: "met", stands: "yes", reasons: [] });
});

it("doesn't care where the vehicle stands, which way it faces or how its wheels are turned", async () => {
  const model = freshShowcase(), across = { ...spec, ground: { grade: percent(8), crossSlope: percent(4) }, tow: { ...tow, track: mm(1360), grip: tires } };
  const moved = changed(model, (p) => ({ position: { x: p.position.x + 12_345, y: p.position.y - 999 }, offsetMm: 777, rotationDeg: 137, values: { ...p.values, steer: 25, rolled: 4321 } }));
  for (const asked of [spec, across]) alike(await ask(model, asked), await ask(moved, asked));
});

/** A bare vehicle whose ahead is along `forwardDeg`, drawn off its own origin with the ground `floor` above it. */
function buggy(forwardDeg: 0 | 90 | 180 | 270, off: { x: number; y: number }, floor: number) {
  const a = forwardDeg * Math.PI / 180, [c, s] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))], R = 300, lengthways = s !== 0;
  const at = (ahead: number, left: number) => ({ x: off.x + ahead * c - left * s, y: off.y + ahead * s + left * c });
  const wheels = ([["front", 800], ["rear", -1100]] as const).flatMap(([axle, ahead]) => ([["left", 600], ["right", -600]] as const).map(([side, left]) => ({ id: `${axle}_${side}`, ...at(ahead, left) })));
  const model: PartModel3 = {
    schema: 3, id: "buggy", referencePlanes: [], symbols: [], planDisplay: "model", types: [], closures: [],
    sketches: wheels.map(({ id, x, y }) => { const u = lengthways ? y : x; return { id, name: id, plane: lengthways ? "center_lr" : "center_fb", points: [{ id: `${id}_c`, u, v: floor + R }], entities: [{ kind: "circle", id: `${id}_e`, center: `${id}_c`, radius: R }], constraints: [{ kind: "fix", point: `${id}_c`, u, v: floor + R }] }; }),
    profiles: wheels.map(({ id }) => ({ id: `${id}_o`, name: id, sketch: id, outer: { edges: [`${id}_e`] } })),
    features: wheels.map(({ id, x, y }) => { const mid = lengthways ? x : -y; return { kind: "extrude", id: `${id}_s`, name: id, operation: "join", profile: `${id}_o`, start: mid - 80, end: mid + 80 }; }),
    bodies: wheels.map(({ id }) => ({ id, name: id, features: [`${id}_s`] })),
    joints: wheels.map(({ id, x, y }) => ({ kind: "revolute", id: `${id}_j`, name: id, parent: "ground", child: id, axis: { at: { x, y, z: floor + R }, along: lengthways ? "x" : "y" }, value: { formula: "0" } })),
  };
  const def = partDefinition("Test", {
    typeName: "Buggy", category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], geometry: [], symbol: [], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "test-1" }, model,
    behaviors: [{ kind: "drive", name: "Buggy", seat: { x: 0, y: 0, z: 500 }, topSpeedMmPerSec: 1000, accelerationMmPerSec2: 1000, turnDegPerSec: 10, forwardDeg }],
  });
  const here = (ahead: number, left: number, up: number) => { const p = at(ahead, left); return place(p.x, p.y, floor + up); };
  const asked: HillTowSpec = {
    ...spec, axles: ["front", "rear"].map((id) => ({ id, wheels: [`${id}_left`, `${id}_right`] })), center: here(-100, 40, 700), ground: { grade: percent(-7), crossSlope: percent(5) },
    drives: { axles: ["rear"] }, tow: { ...tow, hitch: here(-1500, 0, 450), track: mm(1300), grip: tires },
  };
  return { def, asked };
}

it("turns the part's own frame into ahead, left and above the ground, once", async () => {
  const model = freshShowcase(), answer = async (b: ReturnType<typeof buggy>, more: Partial<PartInstance> = {}) => ask(changed(model, () => ({ values: {}, ...more }), () => b.def), b.asked);
  const plain = await answer(buggy(90, { x: 0, y: 0 }, 0));
  expect(plain.up.stands).toBe("yes");
  for (const [deg, x, y, floor] of [[0, 400, -900, 250], [180, -70, 60, -500], [270, 2000, 1000, 125], [90, 0, 0, 1000]] as const) {
    const other = await answer(buggy(deg, { x, y }, floor), { rotationDeg: 211, offsetMm: -3000 });
    expect(other.forwardDeg).toBe(deg);
    alike(plain, other);
  }
});

it("refuses a question it can't answer truthfully", async () => {
  const model = freshShowcase(), refuses = async (asked: unknown, words: RegExp, on = model) => { await expect(ask(on, asked as HillTowSpec)).rejects.toThrow(words); };
  const { drag: _, ...dragless } = spec, { grip: __, ...gripless } = spec, { ground: ___, ...groundless } = spec;
  await refuses(dragless, /drag as plain shares of the load/);
  await refuses(gripless, /grip/);
  await refuses(groundless, /ground as a grade and a crossSlope/);
  await refuses({ ...spec, grip: { axles: {} } }, /counts: "before_drag" or "after_drag"/);
  await refuses({ ...spec, grip: { ...spec.grip, counts: "after_drag" } }, /Say how much as lostInTest/);
  await refuses({ ...spec, grip: { ...spec.grip, axles: { middle: tires } } }, /middle/);
  await refuses({ ...spec, drag: [0.03, 0.02] }, /drag lowest first/);
  await refuses({ ...spec, weight: [4400, 4400] }, /units\.of\("mass"/);
  await refuses({ ...spec, surface: "snow" }, /surface/);
  await refuses({ ...spec, drives: { axles: ["front", "rear"] } }, /only when they are locked together/);
  await refuses({ ...spec, drives: { axles: ["front"], between: "open" } }, /between can only be "locked"/);
  await refuses({ ...spec, drives: { axles: ["front"], lightside: both(0.4) } }, /^Unknown checks\.hillTow drives option "lightside"/);
  await refuses({ ...spec, drives: null }, /drives, such as \{ axles: \["front"\] \}/);
  await refuses({ ...spec, ground: { grade: percent(1), slope: percent(1) } }, /^Unknown checks\.hillTow ground option "slope"/);
  await refuses({ ...spec, grip: { ...spec.grip, axles: { front: tires, rear: { holding: [0.4, NaN] } } } }, /grip\.axles\.rear\.holding isn't a number/);
  await refuses({ ...spec, part: "nothing" }, /isn't a placed part/);
  await refuses({ ...spec, axles: [spec.axles[0]], grip: { ...spec.grip, axles: { front: tires } } }, /Only a vehicle on two axles/);
  await refuses({ ...spec, axles: [spec.axles[0], { id: "rear", wheels: ["rear_wheel_left"] }] }, /"rear_wheel_right" stands on the ground too/);
  await refuses({ ...spec, axles: [{ id: "front", wheels: ["front_wheel_left", "rear_wheel_right"] }, { id: "rear", wheels: ["rear_wheel_left", "front_wheel_right"] }] }, /aren't side by side/);
  await refuses({ ...spec, tow: { ...tow, hitch: place(200, -1550, 500) } }, /center line/);
  await refuses({ ...spec, tow: { ...tow, axles: [mm(1500), mm(2500)] } }, /needs its push down/);
  await refuses({ ...spec, ground: { grade: percent(0), crossSlope: percent(5) } }, /track of the tow's axle/);
  // Leaned over on its slope, its wheels aren't level in its own frame. It is asked about standing level.
  await refuses({ ...spec, part: "showcase-hill-tow-dumper-1" }, /don't stand on one level/);
});

it("answers only for round wheels, with nothing else of the vehicle on the ground", async () => {
  const model = freshShowcase(), grounded = (start: number) => changed(model, () => ({}), (def) => ({ ...def, model: def.model?.schema !== 3 ? def.model : { ...def.model, features: def.model.features.map((f) => (f.id === "skip_floor_solid" && f.kind === "extrude" ? { ...f, start } : f)) } }));
  // A square as high as the tire is long, on the same axle, has the tire's own box.
  const square = changed(model, () => ({}), (def) => ({ ...def, model: def.model?.schema !== 3 ? def.model : { ...def.model, sketches: def.model.sketches.map((sketch) => (sketch.id !== "rear_wheel_left" ? sketch : {
    ...sketch, points: [{ id: "a", u: -1400, v: 0 }, { id: "b", u: -600, v: 0 }, { id: "c", u: -600, v: 800 }, { id: "d", u: -1400, v: 800 }],
    entities: [{ kind: "rectangle" as const, id: "rear_wheel_left_edge", corners: ["a", "b", "c", "d"] as [string, string, string, string] }],
    constraints: [{ kind: "fix" as const, point: "a", u: -1400, v: 0 }, { kind: "fix" as const, point: "c", u: -600, v: 800 }],
  })) } }));
  await expect(ask(square, spec)).rejects.toThrow(/"rear_wheel_left" can't be read as a wheel: it isn't drawn round about its axle/);
  // The skip could carry some of the load, so the grip of what is left on the wheels isn't known.
  for (const start of [0, -20]) await expect(ask(grounded(start), spec)).rejects.toThrow(/"skip" may reach the ground too/);
  alike(await ask(grounded(5), spec), await ask(model, spec));
});

it("keeps what it was asked when the script changes its object meanwhile", async () => {
  const mine = { ...spec, drag: [0.025, 0.025] as [number, number] }, want = await ask(freshShowcase(), spec);
  const script = defineScript({ kind: "layout", reads: { kinds: ["part"] }, parameters: {}, async run(ctx) { const pending = checks.hillTow(ctx, mine); mine.drag[1] = 0.9; ctx.report("need", (await pending).up.gripNeeded?.[1] ?? null); } });
  const out = await runScript(script, { slice: sliceOf(freshShowcase()), scriptHash: "sha256:g481", values: {} });
  expect(out).toMatchObject({ kind: "edits", steps: 0 });
  expect(out.report?.[0]?.value).toBe(want.up.gripNeeded?.[1]);
});

it("looks up one part and its type, however much else the model holds", () => {
  const model = freshShowcase(), looked: string[] = [], never = (): never => { throw new Error("went through the whole model"); };
  const elements = new Proxy(model.elements, { ownKeys: never, get: (all, key) => { looked.push(String(key)); return Reflect.get(all, key) as unknown; } });
  const answer = checkHillTow({ ...model, elements }, {
    partId: DUMPER, axles: spec.axles, weight: { massKg: [4400, 4400] }, center: { x: [0, 0], y: [0.27, 0.27], z: [0.9, 0.9] }, grade: 0.1, crossSlope: 0, drag: [0.025, 0.025],
    drives: spec.drives, brakes: spec.brakes, gripCounts: "before_drag", grip: spec.grip.axles,
  });
  expect(answer).toMatchObject({ up: { verdict: "met" }, partId: DUMPER });
  expect(looked).toEqual([DUMPER, "showcase-hill-tow-dumper-type"]);
});

it("draws the trailer on the slope, its tires on the road and its eye on the dumper's pin", () => {
  const model = freshShowcase(), { rise, axleFromHitch, tire, hitchBehind, hitchUp } = HILL_TOW_MM, length = Math.hypot(1, rise);
  const road = model.elements[asElementId("showcase-hill-tow-road")];
  if (road?.kind !== "slab") throw new Error("no road");
  const spots = (["dumper-1", "trailer-1"] as const).map((id) => {
    const { part, def } = partOf(model, `showcase-hill-tow-${id}`), frame = partBodyPoses(def, part.values).find((b) => b.id === "frame");
    if (!frame) throw new Error("no frame");
    return (y: number, z: number) => { const [, v = NaN, w = NaN] = applyMat4(frame.transform, [0, y, z]); return [part.position.y + v, part.offsetMm + w] as const; };
  });
  const [dumper, trailer] = spots, low = Math.min(...road.outline.map((p) => p.y));
  if (!dumper || !trailer) throw new Error("no machines");
  const top = (y: number) => (y - low) * rise;
  // Tires touch the plane of the road, square to it: each middle is one radius from it.
  for (const [y, z] of [dumper(900, 400), dumper(-1000, 400)]) expect((z - top(y)) / length).toBeCloseTo(400, 1);
  const [wy, wz] = trailer(-axleFromHitch, tire);
  expect((wz - top(wy)) / length).toBeCloseTo(tire, 1);
  const pin = dumper(-hitchBehind, hitchUp), eye = trailer(0, hitchUp);
  expect(Math.hypot(pin[0] - eye[0], pin[1] - eye[1])).toBeLessThan(0.1);
});

it("runs the example in the Showcase and prints on G-481 what it answers", async () => {
  const out = await runScript(example, { slice: sliceOf(freshShowcase()), scriptHash: "sha256:g481", values: {} });
  expect(out).toMatchObject({ kind: "edits", steps: 0 });
  const rows = (out.report ?? []).map(({ label, value }) => [label, value] as const);
  // Worked out before this check existed, with a separate program.
  expect(rows).toMatchObject([
    [expect.any(String), { grip: [0.18, 0.23], up: "met", sureUpToPct: 20.5 }], [expect.any(String), { grip: [0.25, 0.36], up: "met", sureUpToPct: 12.9 }],
    [expect.any(String), { grip: [0.33, 0.53], up: "not_proven", sureUpToPct: 7.8 }], [expect.any(String), { grip: [0.15, 0.19], up: "met", sureUpToPct: 27.4 }],
  ]);
  const target = join(__dirname, "../../bim-first-party/src/seed/showcase-hill-tow.recorded.ts");
  const recorded = `// SPDX-License-Identifier: Apache-2.0\n// Recorded from check-hill-tow by bim-script's hill-tow.test.ts. Do not edit by hand.\nexport const RECORDED_HILL_TOWS: readonly (readonly [string, { readonly up: string; readonly hold: string; readonly down: string; readonly spinning: string; readonly grip: readonly number[]; readonly sureUpToPct: number; readonly sureNotAtPct: number; readonly reasons: readonly string[] }])[] = ${JSON.stringify(rows, null, 2)};\n`;
  if (process.env.UPDATE_GOLDEN === "1") writeFileSync(target, recorded);
  expect(readFileSync(target, "utf8").replace(/\r\n/g, "\n")).toBe(recorded);
});
