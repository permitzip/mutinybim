/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, planCommit, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import { building, defineScript, documents, runScript, sliceModel, units, type ScriptContext } from "../src";

const EMPTY: ModelState = { modelId: "opening-impact-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

function commit(model: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy((feature) => FEATURES.includes(feature), () =>
    planCommit(model, [], { baseRevision: model.revision, idempotencyKey: `opening-impact-${model.revision}`, actor: { id: "sample", name: "Sample", kind: "human" }, command }, () => "2026-12-05T00:00:00.000Z"));
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

function preview(model: ModelState, run: (ctx: ScriptContext) => void) {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["wall", "opening", "drawing_underlay"] }, parameters: {}, run });
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:opening-impact" });
}

it("reports saved underlays only even after an unapplied placement change", async () => {
  const setup = await preview(EMPTY, (ctx) => {
    const level = building.level(ctx, { id: "L1", name: "Ground", elevation: units.mm(0) });
    const wall = building.walls(ctx, { level, height: units.mm(3000), thickness: units.mm(150), points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(6000), y: units.mm(0) }] }).element(1);
    building.door(ctx, { id: "D1", wall, along: units.mm(1500), width: units.mm(900), height: units.mm(2100) });
    for (const [id, y1] of [["prior", 10], ["revised", 30]] as const) {
      documents.linkCad(ctx, { id, name: `${id}.dxf`, format: "dxf", locked: false, host: { kind: "level", level },
        vectors: { unit: "mm", layers: [{ name: "A-DOOR" }], segments: [{ x1: 1000, y1, x2: 2000, y2: y1 }] } });
    }
  });
  if (setup.kind !== "edits") throw new Error("Missing test setup edits.");
  const saved = setup.batches.reduce(commit, EMPTY);
  const review = (ctx: ScriptContext) => {
    ctx.report("Review", documents.reviewUnderlayOpeningImpacts(ctx, "prior", "revised", { openingIds: ["D1"], grid: units.mm(1) }));
  };
  const baseline = await preview(saved, review);
  const moved = await preview(saved, (ctx) => {
    documents.editUnderlay(ctx, "revised", { modelAt: { x: units.mm(8000), y: units.mm(0) } });
    review(ctx);
  });
  if (baseline.kind !== "edits" || moved.kind !== "edits") throw new Error("Expected layout output.");
  expect(baseline.batches).toEqual([]);
  expect(moved.batches).toHaveLength(1);
  expect(baseline.report?.[0]?.value).toMatchObject({
    modelRevision: saved.revision,
    affected: [{ openingId: "D1", addedOccurrences: 1, removedOccurrences: 1 }],
  });
  expect(moved.report).toEqual(baseline.report);
});
