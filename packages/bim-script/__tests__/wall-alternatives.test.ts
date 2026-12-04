/** @jest-environment node */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, checkScriptOutput, defineScript, runScript, sliceModel, units, type ScriptDefinition, type WallAlternativesResult, type WallAlternativesSpec } from "../src";

const base = { modelId: "sample-office", revision: 7 };
const features = SERVER_FEATURES;
const point = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });
const to = (x: number) => ({ type: "move_line_end", elementId: "wall-a-1", end: "end", to: { x, y: 0 } });

const run = (model: ModelState, script: ScriptDefinition) =>
  runScript(script, { values: {}, scriptHash: "sample-office", slice: sliceModel(model, script.manifest.reads, [], features) });

async function seed(door = false): Promise<ModelState> {
  const empty: ModelState = { modelId: base.modelId, revision: 0 as Revision, settings: DEFAULT_SETTINGS, elements: {}, connections: [] };
  const script = defineScript({
    kind: "layout", reads: { levels: true }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { id: "ground", name: "Ground", elevation: units.mm(0) });
      const wall = building.wall(ctx, { id: "wall-a", level, from: point(0, 0), to: point(4000, 0), height: units.mm(3000) });
      if (door) building.door(ctx, { id: "door-a", wall, along: units.mm(3200), width: units.mm(800) });
    },
  });
  let model: ModelState | undefined;
  const check = checkScriptOutput(empty, await run(empty, script), { features, pictures: false, onAfterEdits(after) { model = after; } });
  if (!check.ok || !model) throw new Error("Cannot seed the saved sample office.");
  return { ...model, revision: base.revision as Revision };
}

const spec: WallAlternativesSpec = {
  wallIds: ["wall-a-1"],
  alternatives: [{ label: "Extend", base, command: to(5000) }, { label: "Shorten", base, command: to(3000) }],
};

async function review(model: ModelState, input = spec, includeOpening = true) {
  const script = defineScript({
    kind: "layout", reads: { levels: true, kinds: includeOpening ? ["wall", "opening"] : ["wall"] }, parameters: {},
    run(ctx) {
      ctx.report("Wall alternatives", building.compareWallAlternatives(ctx, input));
      ctx.report("Wall after review", ctx.model.get("wall-a-1"));
    },
  });
  const result = await run(model, script);
  if (result.kind !== "edits") throw new Error("Expected an edits output with no batches.");
  expect(result.batches).toEqual([]);
  expect(result.report?.[1]?.value).toEqual(model.elements["wall-a-1"]);
  return result.report?.[0]?.value as WallAlternativesResult;
}

let model: ModelState;
beforeAll(async () => { model = await seed(); });

it("measures two native proposals from the same saved base without staging either edit", async () => {
  const original = JSON.stringify(model);
  const result = await review(model);
  expect(result).toMatchObject({
    status: "comparable", base,
    alternatives: [
      { status: "checked", label: "Extend", totals: { before: units.m(4), after: units.m(5), delta: units.m(1) },
        walls: [{ wallId: "wall-a-1", status: "matched", delta: units.m(1), after: { centerline: units.m(5) } }] },
      { status: "checked", label: "Shorten", totals: { before: units.m(4), after: units.m(3), delta: units.m(-1) },
        walls: [{ wallId: "wall-a-1", status: "matched", delta: units.m(-1), after: { centerline: units.m(3) } }] },
    ],
  });
  expect(await review(model)).toEqual(result);
  expect(JSON.stringify(model)).toBe(original);
});

it("refuses a stale revision or other model before preview and does not publish proposed dimensions for it", async () => {
  for (const oldBase of [{ ...base, revision: 6 }, { ...base, modelId: "other-office" }]) {
    const result = await review(model, { ...spec, alternatives: [
      spec.alternatives[0], { ...spec.alternatives[1], base: oldBase, command: { type: "unknown" } },
    ] });
    expect(result).toMatchObject({ status: "not_comparable", alternatives: [{ status: "checked" }, { status: "stale" }] });
    if (result.status === "not_checked") throw new Error(result.reason);
    expect(result.alternatives[1]).not.toHaveProperty("walls");
    expect(result.alternatives[1]).not.toHaveProperty("totals");
  }
});

it("keeps a native refusal separate from a valid alternative", async () => {
  const withDoor = await seed(true);
  const result = await review(withDoor);
  expect(result).toMatchObject({ status: "not_comparable", alternatives: [
    { status: "checked", totals: { delta: units.m(1) } },
    { status: "refused", code: "invalid_value", reason: expect.stringContaining("would no longer fit") },
  ] });
  if (result.status === "not_checked") throw new Error(result.reason);
  expect(result.alternatives[1]).not.toHaveProperty("walls");
  expect(result.alternatives[1]).not.toHaveProperty("totals");
});

it("does not simulate either alternative against an incomplete authorized snapshot", async () => {
  const withDoor = await seed(true);
  const slice = sliceModel(withDoor, { levels: true, kinds: ["wall"] }, [], features);
  expect(slice.complete).toBeUndefined();
  expect(slice.elements["door-a"]).toBeUndefined();
  expect(await review(withDoor, spec, false)).toEqual({
    status: "not_checked", reason: expect.stringContaining("only part of the model"),
  });
});

it("distinguishes a selected wall removed by an edit from an ID absent on both sides", async () => {
  const result = await review(model, { ...spec, wallIds: ["wall-a-1", "missing", "wall-a-1"], alternatives: [
    spec.alternatives[0], { label: "Remove", base, command: { type: "delete_elements", ids: ["wall-a-1"], policy: "disconnect" } },
  ] });
  expect(result).toMatchObject({ status: "comparable", alternatives: [
    { status: "checked", walls: [{ wallId: "missing", status: "absent" }, { wallId: "wall-a-1", status: "matched" }] },
    { status: "checked", totals: { before: units.m(4), after: units.m(0), delta: units.m(-4) }, walls: [
      { wallId: "missing", status: "absent", before: { status: "absent" }, after: { status: "absent" } },
      { wallId: "wall-a-1", status: "removed", before: { centerline: units.m(4) }, after: { status: "absent" } },
    ] },
  ] });
});

it("keeps a newly authored exact ID unmatched rather than pairing it to a nearby wall", async () => {
  const draft = defineScript({
    kind: "layout", reads: { levels: true, kinds: ["wall"] }, parameters: {},
    run(ctx) { building.wall(ctx, { id: "wall-b", level: "ground", from: point(0, 700), to: point(3000, 700) }); },
  });
  const edits = await run(model, draft);
  if (edits.kind !== "edits") throw new Error("Expected a wall proposal.");
  const command = edits.batches[0]?.commands[0];
  const result = await review(model, { ...spec, wallIds: ["wall-b-1", "wall-a-1"], alternatives: [
    spec.alternatives[0], { label: "New parallel wall", base, command },
  ] });
  expect(result).toMatchObject({ status: "comparable", alternatives: [
    { status: "checked", walls: [{ wallId: "wall-a-1", status: "matched" }, { wallId: "wall-b-1", status: "absent" }] },
    { status: "checked", totals: { before: units.m(4), after: units.m(7), delta: units.m(3) }, walls: [
      { wallId: "wall-a-1", status: "matched", delta: units.m(0) },
      { wallId: "wall-b-1", status: "added", before: { status: "absent" }, after: { centerline: units.m(3) } },
    ] },
  ] });
});

it("reports an unsupported selected kind without returning the record or a misleading total", async () => {
  const result = await review(model, { ...spec, wallIds: ["wall-a-1", "ground"] });
  expect(result).toMatchObject({ status: "not_comparable", alternatives: [
    { status: "checked", walls: [{ wallId: "ground", status: "unsupported", before: { status: "unsupported", kind: "level" } }, { wallId: "wall-a-1", status: "matched" }] },
    { status: "checked" },
  ] });
  if (result.status === "not_checked") throw new Error(result.reason);
  expect(result.alternatives[0]).not.toHaveProperty("totals");
  expect(result.alternatives[1]).not.toHaveProperty("totals");
});

it("cannot relabel an already staged layout as the saved base", async () => {
  const script = defineScript({
    kind: "layout", reads: { levels: true, kinds: ["wall"] }, parameters: {},
    run(ctx) {
      building.moveWallEnd(ctx, "wall-a-1", "end", point(4200, 0));
      ctx.report("Wall alternatives", building.compareWallAlternatives(ctx, spec));
    },
  });
  const result = await run(model, script);
  if (result.kind !== "edits") throw new Error("Expected an output with the script's own edit.");
  expect(result.steps).toBe(1);
  expect(result.report?.[0]?.value).toEqual({ status: "not_checked", reason: expect.stringContaining("before making any edits") });
  expect(model.elements["wall-a-1"]).toMatchObject({ end: { x: 4000, y: 0 } });
});

it("bounds both the complete slice and the explicit wall selection", async () => {
  const withTooManyRows: ModelState = { ...model, elements: {
    ...model.elements,
    ...Object.fromEntries(Array.from({ length: 4096 }, (_, index) => {
      const wall = model.elements["wall-a-1"]!;
      const id = `extra-${index}` as typeof wall.id;
      return [id, { ...wall, id }];
    })),
  } };
  expect(await review(withTooManyRows)).toEqual({ status: "not_checked", reason: expect.stringContaining("4096") });
  expect(await review(model, { ...spec, wallIds: Array.from({ length: 17 }, (_, index) => `wall-${index}`) }))
    .toEqual({ status: "not_checked", reason: expect.stringContaining("1 to 16") });
});

it("does not echo invalid proposal payloads or treat unsupported commands as successful", async () => {
  const result = await review(model, { ...spec, alternatives: [
    { label: "Malformed", base, command: { ...to(5000), to: { x: "Do not repeat this input" } } },
    { label: "Wrong action", base, command: { type: "set_model_unit_system", unitSystem: "metric" } },
  ] });
  expect(result).toMatchObject({ status: "not_comparable", alternatives: [{ status: "unsupported" }, { status: "unsupported" }] });
  expect(JSON.stringify(result)).not.toContain("Do not repeat this input");
});