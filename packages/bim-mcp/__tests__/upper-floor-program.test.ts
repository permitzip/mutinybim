/** @jest-environment node */
import { resolve } from "node:path";
import { asRevision, DEFAULT_SETTINGS, executeCommand, parseCommand, registerEditHook, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES, type UpperFloorProgramReview } from "@permitzip/bim-script";
import { runScriptThroughCoreTools, type CoreToolRun } from "../src/examples";

type Add = Extract<Command, { type: "add_upper_floor_program" }>;
const repoRoot = resolve(__dirname, "../../..");
const example = KIT_EXAMPLE_SOURCES["upper-floor-program"]!;
const run = (saved: ModelState, values?: Record<string, string>, apply = false) =>
  runScriptThroughCoreTools(saved, example, { repoRoot, values, apply, acceptReports: true });
function output(r: CoreToolRun): UpperFloorProgramReview {
  if (!r.ok) throw new Error(JSON.stringify({ stage: r.stage, checked: r.checked, preview: r.preview, applied: r.applied }));
  return (r.preview!.report as { value: UpperFloorProgramReview }[])[0]!.value;
}
const rect = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
function commit(model: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(model.revision + 1) };
}
function fixture(modelId: string, lower = 0, upper = 3200): ModelState {
  let model: ModelState = { modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const floor = rect(0, 0, 12000, 6000);
  model = commit(model, { type: "create_level", levelId: "lower", name: "Lower", elevationMm: lower });
  model = commit(model, { type: "create_level", levelId: "upper", name: "Upper", elevationMm: upper });
  model = commit(model, { type: "create_element", elementId: "lower-slab", levelId: "lower", kind: "slab",
    placement: { kind: "area", outline: floor }, size: { thicknessMm: 180 } });
  model = commit(model, { type: "create_element", elementId: "upper-slab", levelId: "upper", kind: "slab",
    placement: { kind: "area", outline: floor, holes: [rect(8500, 1100, 1500, 1000)] }, size: { thicknessMm: 200 } });
  model = commit(model, { type: "create_space", spaces: [
    { spaceId: "core", levelId: "lower", number: "01", name: "Retained stair and shaft reference", outline: rect(800, 800, 2000, 2000) },
    { spaceId: "lower-workspace", levelId: "lower", number: "02", name: "Unselected lower room", outline: rect(3300, 500, 3000, 1800) },
    { spaceId: "existing-upper", levelId: "upper", number: "03", name: "Existing upper room", outline: rect(9500, 3500, 1500, 1500) },
  ] });
  return commit(model, { type: "route_run", idPrefix: "riser", domain: "duct", levelId: "lower",
    size: { shape: "round", diameter: 150 }, system: { id: "supply", kind: "supply_air", name: "Synthetic supply" },
    elevationMm: 0, riseStyle: "vertical", points: [{ x: 1500, y: 1500, elevationMm: 0 }, { x: 1500, y: 1500, elevationMm: upper - lower }] });
}

test.each([{ id: "upper-office-fitout", lower: 0, upper: 3200 }, { id: "upper-service-platform", lower: 1200, upper: 5700 }])(
  "saves only the new native space in $id with retained slab, core and real riser", async ({ id, lower, upper }) => {
    const saved = fixture(id, lower, upper);
    const review = await run(saved);
    const value = output(review);
    expect(value).toMatchObject({ state: "reviewed", modelId: id, baseRevision: saved.revision, addedSpaceIds: ["upper-workspace"],
      preservedIds: ["lower", "upper", "upper-slab", "lower-slab", "core", "riser-s1"] });
    if (value.state !== "reviewed") throw new Error(value.state === "refused" ? value.reason : "Preview changed the model");
    expect(review.model).toEqual(saved);
    const input = { stage_digest: value.inputDigest };
    const preview = await run(saved, input);
    expect(preview.preview!.status).toBe("previewed");
    expect(preview.model).toEqual(saved);
    const applied = await run(saved, input, true);
    expect(applied.applied).toMatchObject({ status: "saved" });
    expect(applied.model.elements["upper-workspace"]).toMatchObject({ kind: "space", levelId: "upper",
      bounds: { kind: "outline", outline: rect(4000, 1000, 3000, 2500) } });
    for (const [id, record] of Object.entries(saved.elements)) expect(applied.model.elements[id]).toEqual(record);
    expect(applied.model.connections).toEqual(saved.connections);
    const changed = commit(saved, { type: "edit_space", spaceId: "lower-workspace", name: "Review changed" });
    const stale = await run(changed, input, true);
    expect(output(stale)).toMatchObject({ state: "refused", reason: expect.stringMatching(/saved model changed/) });
    expect(stale.model).toEqual(changed);
  }, 120_000);

function request(model: ModelState): Add {
  return { type: "add_upper_floor_program", modelId: model.modelId, baseRevision: model.revision,
    lowerLevelId: "lower", upperLevelId: "upper", upperSlabId: "upper-slab", lowerProtectedIds: ["lower-slab"],
    coreSpaceIds: ["core"], verticalRuns: [{ segmentId: "riser-s1", shaftSpaceId: "core" }],
    spaces: [{ spaceId: "upper-workspace", number: "201", name: "Upper workspace", min: { x: 4000, y: 1000 }, max: { x: 7000, y: 3500 } }] };
}
test("native authority refuses overlaps, missing crossing evidence and a stale model", () => {
  const saved = fixture("upper-failure-native");
  const original = JSON.stringify(saved);
  const base = request(saved);
  expect(parseCommand(base).success).toBe(true);
  const move = (x: number, y: number, w: number, h: number) => ({ ...base,
    spaces: [{ ...base.spaces[0]!, min: { x, y }, max: { x: x + w, y: y + h } }] });
  for (const [candidate, pattern] of [
    [move(8400, 1000, 250, 300), /overlaps slab opening/],
    [move(1200, 1200, 500, 500), /overlaps core/],
    [move(9000, 3300, 1500, 1500), /overlaps existing-upper/],
    [move(11500, 1000, 800, 500), /inside the upper slab/],
    [{ ...base, baseRevision: base.baseRevision - 1 }, /saved revision changed/],
    [{ ...base, verticalRuns: [{ segmentId: "unknown", shaftSpaceId: "core" }] }, /must span both level datums/],
  ] as const) {
    expect(executeCommand(saved, candidate)).toMatchObject({ ok: false, error: { message: expect.stringMatching(pattern) } });
  }
  const short = saved.elements["riser-s1"];
  if (short?.kind !== "run_segment") throw new Error("Missing synthetic native riser");
  const shortened = { ...saved, elements: { ...saved.elements, [short.id]: { ...short, end: { ...short.end, z: 2500 } } } };
  expect(executeCommand(shortened, base)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/span both level datums/) } });
  const slab = saved.elements["upper-slab"];
  if (slab?.kind !== "slab" || slab.placement?.kind !== "area") throw new Error("Missing saved native slab");
  const unsupported = { ...saved, elements: { ...saved.elements, [slab.id]: { ...slab, placement: { ...slab.placement, slope: { rise: 0.1, directionDeg: 0 } } } } };
  expect(executeCommand(unsupported, base)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/flat native slab/) } });
  expect(JSON.stringify(saved)).toBe(original);
});

test("rolls back the complete program if a native edit hook tries to change an old lower record", () => {
  const saved = fixture("upper-derived-test");
  const original = JSON.stringify(saved);
  registerEditHook("upper-floor-program-dependent-test", (base, working, touched) => {
    if (base.modelId !== saved.modelId || !touched.some((id) => id === "upper-workspace")) return;
    const old = working["lower-workspace"];
    if (old?.kind === "space") {
      working[old.id] = { ...old, name: "Incidental lower edit" };
      touched.push(old.id);
    }
  });
  expect(executeCommand(saved, request(saved))).toMatchObject({ ok: false, error: { message: expect.stringMatching(/also change existing records/) } });
  expect(JSON.stringify(saved)).toBe(original);
});
