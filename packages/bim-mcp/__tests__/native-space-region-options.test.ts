/** @jest-environment node */
import { resolve } from "node:path";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, asRevision, executeCommand, type Command, type ModelState } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES, type SpaceRegionLayoutReport } from "@permitzip/bim-script";
import { runScriptThroughCoreTools, type CoreToolRun } from "../src/examples";

const repoRoot = resolve(__dirname, "../../..");
const example = KIT_EXAMPLE_SOURCES["native-space-region-options"]!;
const run = (model: ModelState, values?: Record<string, string>, apply = false, source = example) =>
  runScriptThroughCoreTools(model, source, { repoRoot, values, apply, acceptReports: true });
function output(run: CoreToolRun): SpaceRegionLayoutReport {
  if (!run.ok) throw new Error(JSON.stringify({ stage: run.stage, checked: run.checked, preview: run.preview, applied: run.applied }));
  return (run.preview!.report as { value: SpaceRegionLayoutReport }[])[0]!.value;
}
function review(run: CoreToolRun): Extract<SpaceRegionLayoutReport, { inputDigest: string }> {
  const result = output(run);
  if (result.state === "refused") throw new Error(result.reason);
  return result;
}

test("Showcase returns stable options for the same normalized input and previews without writing", async () => {
  const model = createShowcaseDemoModel("native-region-showcase");
  const reviewed = await run(model);
  const a = review(reviewed);
  expect(reviewed.preview!.status).toBe("reported");
  expect(a).toMatchObject({ state: "reviewed", policy: "rectangular-anchors-v1", baseRevision: model.revision,
    inputDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/), keptIds: ["sp-102"] });
  expect(a.options.length).toBeGreaterThan(1);
  const metric = example.replace("units.mm(x), y: units.mm(y)", "units.m(x / 1000), y: units.m(y / 1000)");
  expect(review(await run(model, undefined, false, metric))).toEqual(a);
  const selected = a.options[0]!;
  const staged = await run(model, { option_id: selected.id, input_digest: a.inputDigest });
  expect(review(staged)).toMatchObject({ state: "staged", selectedId: selected.id });
  expect(staged.preview!.status).toBe("previewed");
  expect(staged.model).toBe(model);
}, 120_000);

function commit(model: ModelState, command: Command): ModelState {
  const result = executeCommand(model, command);
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(model.revision + 1) };
}
const rect = (x: number, y: number, w: number, h: number) =>
  [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

test("a service workshop keeps its fixed room and untouched neighbors, and refuses stale or rejected choices", async () => {
  const empty: ModelState = { modelId: "region-service-workshop", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = commit(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  const original = commit(level, { type: "create_space", spaces: [
    { spaceId: "sp-102", levelId: "L1", number: "01", name: "Fixed service bay", outline: rect(0, 0, 3000, 7000) },
    { spaceId: "sp-105", levelId: "L1", number: "02", name: "Test station", outline: rect(3000, 2000, 2000, 2000) },
    { spaceId: "sp-106", levelId: "L1", number: "03", name: "Unselected store", outline: rect(12000, 0, 2000, 2500) },
  ] });
  const source = example.replace("point(14200, 6200), max: point(17200, 8800)", "point(0, 0), max: point(10000, 7000)");
  const reviewed = review(await run(original, undefined, false, source));
  expect(reviewed.options).toHaveLength(6);
  expect(reviewed.rejected).toEqual(["x1-y1", "x1-y2", "x1-y3"].map((id) => ({ id, reason: expect.stringMatching(/overlap the bounds of sp-102/) })));
  const selected = reviewed.options.find(({ id }) => id === "x3-y3")!;
  const applied = await run(original, { option_id: selected.id, input_digest: reviewed.inputDigest }, true, source);
  expect(applied.applied).toMatchObject({ status: "saved" });
  expect(applied.model.elements["sp-105"]).toMatchObject({ kind: "space", name: "Test station", bounds: { kind: "outline", outline: rect(8000, 5000, 2000, 2000) } });
  expect(applied.model.elements["sp-102"]).toEqual(original.elements["sp-102"]);
  expect(applied.model.elements["sp-106"]).toEqual(original.elements["sp-106"]);
  expect(applied.model.connections).toEqual(original.connections);
  const stale = await run(applied.model, { option_id: selected.id, input_digest: reviewed.inputDigest }, true, source);
  expect(output(stale)).toMatchObject({ state: "refused", reason: expect.stringMatching(/Review the options again/) });
  expect(stale.model).toEqual(applied.model);
  const rejected = await run(original, { option_id: "x1-y1", input_digest: reviewed.inputDigest }, true, source);
  expect(output(rejected)).toMatchObject({ state: "refused", reason: expect.stringMatching(/not eligible/) });
  expect(rejected.model).toEqual(original);
}, 120_000);
