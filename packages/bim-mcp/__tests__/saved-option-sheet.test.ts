/** @jest-environment node */
import { resolve } from "node:path";
import { asRevision, DEFAULT_SETTINGS, executeCommand, buildSheetSceneFor, sceneToSvg, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import { runScriptThroughCoreTools } from "../src/examples";

const repoRoot = resolve(__dirname, "../../..");
const source = KIT_EXAMPLE_SOURCES["saved-option-sheet"]!;
const outline = [{ x: 0, y: 0 }, { x: 7800, y: 0 }, { x: 7800, y: 5700 }, { x: 0, y: 5700 }];
const apply = (model: ModelState, command: Command): ModelState => {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(model.revision + 1) };
};

test("builds an editable option plan, elevation, 3D view and areas on one native sheet", async () => {
  const initial: ModelState = { modelId: "option-works-layoutA", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = apply(initial, { type: "create_level", levelId: "L1", name: "Ground", elevationMm: 0 });
  const hard = apply(level, { type: "create_element", kind: "slab", elementId: "option-floor", levelId: "L1",
    placement: { kind: "area", outline }, size: { thicknessMm: 180 } });
  const model = apply(hard, { type: "create_space", spaces: [{ spaceId: "bay", levelId: "L1", number: "1", name: "Review bay", outline }] });
  const run = (revision: number, approve: boolean) => runScriptThroughCoreTools(model, source, { repoRoot, apply: approve, acceptReports: true,
    values: { revision: String(revision), option: "Service option" } });
  const stale = await run(model.revision + 1, true);
  expect(stale.preview?.report).toMatchObject([{ value: { state: "not_staged" } }]);
  expect(stale.model).toEqual(model);
  const preview = await run(model.revision, false);
  if (!preview.ok) throw new Error(JSON.stringify({ checked: preview.checked, preview: preview.preview }));
  expect(preview.preview?.status).toBe("previewed");
  expect(preview.model).toEqual(model);
  const landed = await run(model.revision, true);
  if (!landed.ok) throw new Error(JSON.stringify({ checked: landed.checked, preview: landed.preview, applied: landed.applied }));
  expect(landed.applied).toMatchObject({ status: "saved" });
  const all = Object.values(landed.model.elements);
  const sheet = all.find((row) => row.kind === "sheet");
  const views = all.filter((row) => row.kind === "view");
  const placements = all.filter((row) => row.kind === "viewport");
  expect(sheet).toMatchObject({ number: "O-101", title: "Service option - design review" });
  expect(views.map(({ viewType }) => viewType).sort()).toEqual(["elevation", "floor_plan", "schedule", "three_d"]);
  expect(placements.map(({ viewId }) => viewId).sort()).toEqual(views.map(({ id }) => id).sort());
  expect(placements.every(({ sheetId }) => sheetId === sheet?.id)).toBe(true);
  for (const [id, before] of Object.entries(model.elements)) expect(landed.model.elements[id]).toEqual(before);
  expect(landed.model.connections).toEqual(model.connections);
  if (!sheet) throw new Error("Missing native review sheet");
  const svg = sceneToSvg(buildSheetSceneFor(landed.model, sheet.id, { projectName: "Synthetic branch" }));
  for (const text of ["Service option - Plan", "Service option - South elevation", "Service option - 3D", "Service option - Areas", "Review bay"]) {
    expect(svg.toUpperCase()).toContain(text.toUpperCase());
  }
  expect(svg).toContain("479 ft²");
  expect(svg).toContain("NOT ISSUED");
}, 120_000);
