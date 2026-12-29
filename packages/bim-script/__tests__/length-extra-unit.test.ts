// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, charts, checks, civil, cost, defineScript, documents, drafting, electrical, games, mechanical, parts, plumbing, rendering, resolveValues, routes, runScript, sliceModel, units, type ScriptContext } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import { onWorking } from "../src/working";

installFirstPartyAddOns();
const empty: ModelState = { modelId: "length-extra-unit", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const { ft, in: inch } = units;
const zero = ft(0);

/** `length` is `never` so each call takes it without a cast: a script built from JSON reaches the kit unchecked. */
type Call = (ctx: ScriptContext, level: string, length: never) => unknown;

/** For a spec that stops at the length under test, before the rest of it matters. */
const partial = (helper: (...args: never[]) => unknown, ...args: readonly unknown[]): unknown => Reflect.apply(helper, undefined, args);

async function run(call: Call, length: unknown) {
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    async run(ctx) {
      const level = building.level(ctx, { name: "Ground", elevation: zero });
      await Reflect.apply(call, undefined, [ctx, level, length]);
    },
  });
  const slice = sliceModel(empty, script.manifest.reads, [], serverProtocol().features);
  return withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:length-extra-unit" }));
}

it("building.level refuses 10 labeled ft instead of putting the level at 10 m", async () => {
  const level: Call = (ctx, _, elevation) => building.level(ctx, { name: "Level 2", elevation });
  await expect(run(level, { kind: "length", value: 10, unit: "ft" })).rejects.toThrow("has an extra unit field");
  await expect(run(level, { kind: "length", value: 10, units: "ft" })).rejects.toThrow('extra unit field, "units"');
  expect(JSON.stringify(await run(level, ft(10)))).toContain('"elevationMm":3048');
});

/** Readers across the kit, each given a length it would have read as 1 m. */
it.each<[string, Call]>([
  ["building.wall offset", (ctx, level, offset) => building.wall(ctx, { level, from: { x: zero, y: zero }, to: { x: ft(9), y: zero }, thickness: inch(8), base: { offset } })],
  ["building.column section", (ctx, level, depth) => partial(building.column, ctx, { level, at: { x: zero, y: zero }, height: ft(9), section: { name: "W", source: "Published table", depth } })],
  ["plumbing.drainFall", (ctx, _, drop) => partial(plumbing.drainFall, ctx, { segment: "s", upstream: "start", downstream: "end", design: { drop, per: ft(1), source: "Design" } })],
  ["plumbing.drainFall per", (ctx, _, per) => partial(plumbing.drainFall, ctx, { segment: "s", upstream: "start", downstream: "end", design: { drop: inch(0.25), per, source: "Design" } })],
  ["documents.planView", (ctx, level, cutHeight) => documents.planView(ctx, { level, name: "Plan", cutHeight })],
  ["drafting.line", (ctx, level, x) => drafting.line(ctx, { view: documents.planView(ctx, { level, name: "Plan" }), from: { x, y: zero }, to: { x: ft(9), y: zero } })],
  ["drafting.path", (ctx, level, x) => drafting.path(ctx, { view: documents.planView(ctx, { level, name: "Plan" }), points: [{ x, y: zero }, { x: ft(9), y: zero }] })],
  ["routes.along", (ctx, level, height) => routes.along(ctx, { level, domain: "pipe", size: routes.pipe(inch(2), "pvc"), system: { id: "s", kind: "plumbing.cold_water", name: "CW" }, height, points: [{ x: zero, y: zero }, { x: ft(9), y: zero }] })],
  ["routes.anchorPoints", (ctx, _, edgeZone) => routes.anchorPoints(ctx, { edgeZone })],
  ["routes.suggestConduit", (ctx, level, height) => partial(routes.suggestConduit, ctx, { level, size: routes.conduit(inch(1), "emt"), system: "s", height, start: {}, end: {}, region: {}, clearance: inch(2) })],
  ["plumbing.setInsulationSchedule", (ctx, _, thickness) => partial(plumbing.setInsulationSchedule, ctx, { rows: [{ systemKinds: ["plumbing.hot_water"], belowNominal: inch(2), thickness }] })],
  ["electrical.runPhotometrics spacing", (ctx, _, gridSpacing) => electrical.runPhotometrics(ctx, { gridSpacing })],
  ["electrical.runPhotometrics height", (ctx, _, workplaneHeight) => electrical.runPhotometrics(ctx, { workplaneHeight })],
  ["parts.part", (_, __, length) => parts.part("Box", { type: "A", category: "generic" }).box({ length, width: ft(1), height: ft(1) })],
  ["rendering.cameraPath", (ctx, _, x) => partial(rendering.cameraPath, ctx, { keyframes: [{ eye: [x, zero, zero], target: [ft(9), zero, zero] }] })],
  ["checks.fallHazards", (ctx, _, guardHeight) => checks.fallHazards(ctx, { guardHeight, minDrop: inch(30) })],
  ["checks.surfaceContacts", (_, __, x) => checks.surfaceContacts({ min: { x, y: zero, z: zero }, max: { x: ft(9), y: ft(9), z: ft(9) }, triangles: [] })],
  ["mechanical.sizeDucts", (ctx, _, holdHeight) => partial(mechanical.sizeDucts, ctx, { holdHeight })],
  ["documents.keynoteList position", (ctx, _, x) => {
    const sheet = documents.sheet(ctx, { number: "M-110", name: "Note locations", discipline: "mechanical" });
    return documents.keynoteList(ctx, sheet, { x, y: zero }, { keynotes: [{ key: "A", text: "Duct" }] });
  }],
  ["games.fromFindings start", (ctx, level, x) => partial(games.fromFindings, ctx, { name: "Finds", level, start: { x, y: zero } })],
  ["games.fromFindings", (ctx, level, passage) => partial(games.fromFindings, ctx, { name: "Finds", level, passage })],
  ["civil.plantingLayout", (ctx, _, spacing) => partial(civil.plantingLayout, ctx, { bed: "bed", plant: { species: "ornamental_grass" }, spacing, edgeSetback: ft(1), pattern: "square" })],
  ["civil.yieldStudy", (ctx, _, typical) => partial(civil.yieldStudy, ctx, "parcel", { display: "imperial", floorToFloor: { typical } })],
  ["checks.move", (ctx, _, to) => partial(checks.move, ctx, { kind: "straight", partId: "p", direction: [1, 0, 0], from: zero, to })],
  ["building.hollowMetalFrame", (ctx, _, wall) => building.hollowMetalFrame(ctx, { mark: "HM-1", wall })],
  ["charts.create size", (ctx, _, width) => partial(charts.create, ctx, { name: "Chart", data: { source: "rows", params: {} }, layers: [], width })],
  ["building.daylight", (ctx, _, grid) => building.daylight(ctx, { grid })],
  ["cost.roomTrim", (ctx, _, baseboardHeight) => partial(cost.roomTrim, ctx, { baseboardHeight })],
  ["cost.caseworkRuns", (ctx, _, gapsUpTo) => cost.caseworkRuns(ctx, { gapsUpTo })],
  ["civil.alignment", (ctx, level, x) => civil.alignment(ctx, { name: "Road", level, points: [{ x, y: zero }, { x: ft(99), y: zero }] })],
])("%s refuses a length with an extra unit", async (_name, call) => {
  for (const label of ["unit", "units", "unti"]) await expect(run(call, { kind: "length", value: 1, [label]: "ft" })).rejects.toThrow(/has an extra (unit )?field/);
});

it("documents.editScheduleCells refuses a cell value with an extra unit", async () => {
  const edit: Call = (ctx, _, value) => {
    const schedule = documents.schedule(ctx, { name: "Units", category: "mechanical_equipment", columns: [{ field: "mark", heading: "MARK" }] });
    return documents.editScheduleCells(ctx, schedule, [{ row: "row", column: "MARK", value }]);
  };
  await expect(run(edit, { kind: "length", value: 10, unit: "ft" })).rejects.toThrow('The value for column "MARK" has an extra unit field. Use units.ft(…) for feet.');
});

it.each([["ft", "units.ft(…) for feet."], ["in", "units.in(…) for inches."], ["mm", "units.mm(…) for millimeters."], ["cm", "the helper for its unit, such as units.ft(…) for feet or units.mm(…) for millimeters."]])("says how to give a length labelled %s", async (unit, advice) => {
  await expect(run((ctx, _, elevation) => building.level(ctx, { name: "Level 2", elevation }), { kind: "length", value: 10, unit })).rejects.toThrow(`Elevation has an extra unit field. Use ${advice}`);
});

it("takes a length with a note on it, or labelled with the meters it holds", async () => {
  const level: Call = (ctx, _, elevation) => building.level(ctx, { name: "Level 2", elevation });
  const wall: Call = (ctx, id, offset) => building.wall(ctx, { level: id, from: { x: zero, y: zero }, to: { x: ft(9), y: zero }, thickness: inch(8), base: { offset } });
  const computed = { get kind() { return "length"; }, value: 3.048 };
  for (const length of [{ ...ft(10), source: "survey" }, { ...ft(10), unitId: "ft-12", init: 3 }, { ...ft(10), unit: "m" }, { ...ft(10), unit: undefined }, computed]) {
    expect(JSON.stringify(await run(level, length))).toContain('"elevationMm":3048');
    await expect(run(wall, length)).resolves.toBeDefined();
  }
  for (const key of ["unti", "Unit", "uint"]) await expect(run(level, { kind: "length", value: 10, [key]: "ft" })).rejects.toThrow(`${JSON.stringify(key)} (did you mean "unit"?). Use units.ft(…) for feet.`);
});

it("still names the wrong kind for a measure that isn't a length", async () => {
  await expect(run((ctx, _, guardHeight) => checks.fallHazards(ctx, { guardHeight, minDrop: inch(30) }), { kind: "area", value: 10, unit: "ft2" })).rejects.toThrow("guardHeight must be a length");
});

it("rejects a labelled function where a plain length belongs", async () => {
  const drop = Object.assign(() => 0, { kind: "length", value: 0.25, unit: "in" });
  await expect(run((ctx, _, value) => partial(plumbing.drainFall, ctx, { segment: "s", upstream: "start", downstream: "end", design: { drop: value, per: ft(1), source: "Design" } }), drop)).rejects.toThrow("extra unit field");
});

it("converts and passes on the lengths of a route review", async () => {
  const read: unknown[] = [];
  await run((ctx, level) => {
    const route = routes.along(ctx, {
      id: "main", level, domain: "pipe", size: routes.pipe(inch(2), "steel"), system: { id: "hws", kind: "heating_water_supply", name: "Supply" },
      height: ft(9), points: [{ x: zero, y: zero }, { x: ft(20), y: zero }],
    });
    const [piece] = routes.reviewSelection(ctx, { system: "hws", members: [route.segment(1)] }).members;
    if (!piece?.axisLength) throw new Error("Missing length");
    building.level(ctx, { name: "Upper", elevation: piece.axisLength });
    const { nominal } = piece.size as { nominal: ReturnType<typeof ft> };
    read.push(Math.round(units.in_(piece.axisLength, "mm")), Math.round(units.in_(nominal, "mm")));
  }, null);
  expect(read).toEqual([6096, 51]);
});

it("rejects an inherited or hidden units label and a changing kind even where the input is rebuilt", async () => {
  const level: Call = (ctx, _, elevation) => building.level(ctx, { name: "Roof", elevation });
  const hidden = Object.defineProperty({ kind: "length", value: 10 }, "units", { value: "ft" });
  const inherited: unknown = Object.create({ units: "ft" }, { kind: { value: "length" }, value: { value: 10 } });
  for (const value of [hidden, inherited]) await expect(run(level, value)).rejects.toThrow('extra unit field, "units"');
  let reads = 0;
  const changes = { get kind() { return ++reads === 3 ? "area" : "length"; }, value: 10, unit: "ft" };
  await expect(run((ctx, id, offset) => building.wall(ctx, {
    level: id, from: { x: zero, y: zero }, to: { x: ft(9), y: zero }, thickness: inch(8), base: { offset },
  }), changes)).rejects.toThrow(/extra unit field/);
});

it.each<[string, Call]>([
  ["mechanical.sizeDucts: holdHeight", (ctx, _, holdHeight) => partial(mechanical.sizeDucts, ctx, { holdHeight })],
  ["games.fromFindings: start.x", (ctx, level, x) => partial(games.fromFindings, ctx, { name: "Finds", level, start: { x, y: zero } })],
  ["electrical.runPhotometrics: gridSpacing", (ctx, _, gridSpacing) => electrical.runPhotometrics(ctx, { gridSpacing })],
  ["checks.move: from", (ctx, _, from) => partial(checks.move, ctx, { kind: "slide", parts: ["door"], axis: "x", from, to: ft(1) })],
])("names the option %s", async (name, call) => {
  await expect(run(call, { kind: "length", value: 1, unit: "ft" })).rejects.toThrow(`${name} has an extra unit field`);
});

it("leaves none of a refused call's edits when the script goes on without it", async () => {
  const seen: unknown[] = [];
  const output = await run((ctx, level, x) => {
    const view = drafting.view(ctx, { name: "Detail" });
    const count = () => onWorking(ctx, "test", (model) => Object.keys(model.elements).length);
    const before = count();
    const at = { x: zero, y: zero };
    for (const call of [
      () => drafting.calloutStack(ctx, { view, side: "left", x: ft(-1), topY: ft(2), notes: [{ text: "First", to: at }, { text: "Second", to: { x, y: zero } }] }),
      () => building.walls(ctx, { level, points: [at, { x: ft(9), y: zero }, { x, y: ft(9) }], thickness: inch(8), height: ft(9) }),
    ]) {
      expect(call).toThrow("has an extra unit field");
      seen.push(count() - before);
    }
    building.wall(ctx, { level, from: at, to: { x: ft(9), y: zero }, thickness: inch(8), height: ft(9) });
    seen.push(count() - before);
  }, { kind: "length", value: 1, unit: "ft" });
  expect(seen).toEqual([0, 0, 1]);
  expect(JSON.stringify(output)).not.toContain("First");
});

it("leaves no part type behind when a game can't be made", async () => {
  const output = await run((ctx, level) => {
    expect(() => games.fromFindings(ctx, { name: "Finds", level, own: [{ at: { x: zero, y: zero }, why: "Test" }] })).toThrow();
  }, zero);
  expect(JSON.stringify(output)).not.toContain("save_part_types");
});

it("refuses a misspelled label whatever unit it names, and leaves other added fields alone", async () => {
  const level: Call = (ctx, _, elevation) => building.level(ctx, { name: "Roof", elevation });
  for (const says of ["centimetres", "US survey feet"]) await expect(run(level, { kind: "length", value: 10, unti: says })).rejects.toThrow('"unti" (did you mean "unit"?)');
  await expect(run(level, { kind: "length", value: 10, get unti() { return "ft"; } })).rejects.toThrow('"unti"');
  expect(JSON.stringify(await run(level, { ...ft(10), source: "survey", until: "May" }))).toContain('"elevationMm":3048');
});

it("refuses a labelled length as a parameter's value, default or limit", () => {
  const labelled = { kind: "length", value: 10, unit: "ft" } as const;
  const make = (more: object) => defineScript({
    kind: "layout", reads: { all: true }, parameters: { height: { type: "quantity", kind: "length", unit: "ft", label: "Height", default: ft(10), ...more } },
    run(ctx, { height }) { building.level(ctx, { name: "Level 2", elevation: height as ReturnType<typeof ft> }); },
  });
  for (const field of ["default", "min", "max"]) expect(() => make({ [field]: labelled })).toThrow("Parameter height: This length has an extra unit field");
  expect(() => resolveValues(make({}).manifest, { height: labelled })).toThrow("Height (height): This length has an extra unit field");
  expect(resolveValues(make({}).manifest, { height: ft(10) })).toEqual({ height: ft(10).value });
});
