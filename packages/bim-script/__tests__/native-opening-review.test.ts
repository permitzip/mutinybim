/** @jest-environment node */
import {
  DEFAULT_SETTINGS, ELEMENTS_CREATE_FEATURE, GRAPH_DETERMINATIONS_FEATURE, UNDERLAYS_CAD_3D_FEATURE,
  asRevision, planCommit, withUpgradePolicy, type Command, type ModelState,
} from "@permitzip/bim-kernel";
import { building, defineScript, documents, runScript, sliceModel, units, type ScriptContext } from "../src";

const FEATURES = [ELEMENTS_CREATE_FEATURE, GRAPH_DETERMINATIONS_FEATURE, UNDERLAYS_CAD_3D_FEATURE];
const READS = { levels: true, kinds: ["opening", "wall", "determination", "drawing_underlay"] };
const EMPTY: ModelState = { modelId: "opening-review-synthetic", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const fixedTime = () => "2026-12-05T12:00:00.000Z";

async function preview(model: ModelState, run: (ctx: ScriptContext) => void) {
  const script = defineScript({ kind: "layout", reads: READS, parameters: {}, run });
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:native-opening-review" });
}

function commit(model: ModelState, command: Command): ModelState {
  const outcome = withUpgradePolicy((feature) => FEATURES.includes(feature), () =>
    planCommit(model, [], {
      baseRevision: model.revision, idempotencyKey: `test-reviewed-opening-${model.revision}`,
      actor: { id: "sample-reviewer", kind: "human", name: "Sample reviewer" }, command,
    }, fixedTime));
  if (!outcome.ok) throw new Error(outcome.error.message);
  return outcome.model;
}

function apply(model: ModelState, result: Awaited<ReturnType<typeof preview>>): ModelState {
  if (result.kind !== "edits") throw new Error("expected editable preview");
  return result.batches.reduce((state, batch) => commit(state, batch), model);
}

async function fixture() {
  let openingId = "", hostId = "";
  const model = apply(EMPTY, await preview(EMPTY, (ctx) => {
    const level = building.level(ctx, { id: "L1", name: "Ground", elevation: units.mm(0) });
    const wall = building.walls(ctx, { level, points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(4000), y: units.mm(0) }], thickness: units.mm(150), height: units.mm(2600) });
    hostId = wall.element(1);
    openingId = building.door(ctx, { wall: hostId, along: units.mm(1700), width: units.mm(900), height: units.mm(2000), mark: "D-101" });
    for (const id of ["dxf-1", "dxf-2"]) {
      documents.linkCad(ctx, { id, name: `${id}.dxf`, format: "dxf", host: { kind: "level", level },
        vectors: { unit: "mm", layers: [{ name: "A-OPENING" }], segments: [{ x1: 0, y1: 0, x2: 900, y2: 0 }] } });
    }
  }));
  const review = { openingId, owner: "Architecture", decidedBy: "Sample reviewer", reason: "Confirm the currently shown opening." };
  return { model, review, hostId };
}

function report(result: Awaited<ReturnType<typeof preview>>) {
  return result.report?.find((row) => row.label === "Opening schedule")?.value;
}
async function read(model: ModelState, active?: readonly string[]) {
  return report(await preview(model, (ctx) => { ctx.report("Opening schedule", documents.reviewedOpenings(ctx, active)); }));
}

it("withholds unapproved and unapplied reviews, then restores one explicit approved row while retaining the prior history", async () => {
  const { model, review, hostId } = await fixture();
  const drafted = apply(model, await preview(model, (ctx) => {
    documents.recordOpeningReview(ctx, { ...review, id: "proposal", disposition: "proposed", drawingId: "dxf-1" });
  }));
  expect(await read(drafted, ["dxf-1"])).toMatchObject({ accepted: [], withheld: [{ reviewId: "proposal", reason: "pending" }] });
  const accept = await preview(drafted, (ctx) => {
    documents.recordOpeningReview(ctx, { ...review, id: "accepted", disposition: "accepted", replaces: "proposal", drawingId: "dxf-1" });
    ctx.report("Opening schedule", documents.reviewedOpenings(ctx, ["dxf-1"]));
  });
  expect(report(accept)).toMatchObject({ accepted: [] });
  const saved = apply(drafted, accept);
  expect(await read(saved, ["dxf-1"])).toMatchObject({
    accepted: [{ openingId: review.openingId, hostId, widthMm: 900, heightMm: 2000, owner: "Architecture", mark: "D-101", levelId: "L1" }],
    withheld: [{ reviewId: "proposal", reason: "superseded" }],
  });
  expect(await read(saved)).toMatchObject({ accepted: [], withheld: expect.arrayContaining([{ openingId: review.openingId, reviewId: "accepted", reason: "unchecked" }]) });
  expect(await read(saved, ["dxf-2"])).toMatchObject({ accepted: [], withheld: expect.arrayContaining([{ openingId: review.openingId, reviewId: "accepted", reason: "stale" }]) });
  const moved = apply(saved, await preview(saved, (ctx) => building.moveOpening(ctx, review.openingId, { x: units.mm(100), y: units.mm(0) })));
  expect(await read(moved, ["dxf-1"])).toMatchObject({ accepted: [], withheld: expect.arrayContaining([{ openingId: review.openingId, reviewId: "accepted", reason: "stale" }]) });
  const refreshed = apply(moved, await preview(moved, (ctx) => {
    documents.recordOpeningReview(ctx, { ...review, id: "refreshed", disposition: "accepted", replaces: "accepted", drawingId: "dxf-2" });
  }));
  expect(await read(refreshed, ["dxf-2"])).toMatchObject({
    accepted: [{ reviewId: "refreshed", centerMm: { x: 1800, y: 0 }, inputIds: expect.arrayContaining(["dxf-2"]) }],
    withheld: [{ reviewId: "accepted", reason: "superseded" }, { reviewId: "proposal", reason: "superseded" }],
  });
});

it("withholds competing recorded reviews and refuses to claim an accepted schedule from a partial determination slice", async () => {
  const { model, review } = await fixture();
  const conflict = apply(model, await preview(model, (ctx) => {
    for (const id of ["review-a", "review-b"]) documents.recordOpeningReview(ctx, { ...review, id, disposition: "accepted" });
  }));
  expect(await read(conflict)).toMatchObject({
    accepted: [], withheld: [{ reviewId: "review-a", reason: "conflicting" }, { reviewId: "review-b", reason: "conflicting" }],
  });
  const partial = defineScript({ kind: "layout", reads: { kinds: ["opening"] }, parameters: {}, run(ctx) { documents.reviewedOpenings(ctx); } });
  await expect(runScript(partial, { slice: sliceModel(conflict, partial.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:partial-reviews" }))
    .rejects.toThrow("Read the \"determination\" kind");
});
