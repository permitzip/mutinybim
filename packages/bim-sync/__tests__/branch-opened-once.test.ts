/**
 * @jest-environment node
 *
 * After a restart everyone reconnects at once, so several people can be the
 * first to reach a branch. Each used to get a copy of it with its own
 * sequencer: all their edits were answered "saved", at the same revisions,
 * but only the last copy's were in the saved model.
 */
import type { Actor, Command, ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { InMemoryBranchHost } from "../src";

const sam: Actor = { id: "sam", name: "Sam", kind: "human" };
const blank: ModelState = { modelId: "m-opened-once", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const level = (id: string, elevationMm: number): Command => ({ type: "create_level", levelId: id, name: id, elevationMm });

test("people who reach a branch at the same moment share one copy, and every saved edit is in the saved model", async () => {
  const first = await InMemoryBranchHost.start(blank);
  const branch = await first.registry.create({ baseModelId: blank.modelId, baseRevision: 0, createdBy: sam.id, name: "Study" });
  const restarted = await InMemoryBranchHost.start(blank, {}, null, {}, await first.snapshot());
  expect(new Set(await Promise.all([1, 2, 3, 4].map(() => restarted.open(branch.modelId)))).size).toBe(1);

  const again = await InMemoryBranchHost.start(blank, {}, null, {}, await first.snapshot());
  const outcomes = await Promise.all(["north", "south", "east"].map(async (id, i) => {
    const { sequencer } = (await again.open(branch.modelId))!;
    return sequencer.submit({ idempotencyKey: `arrive-${id}`, baseRevision: 0, actor: { ...sam, id }, command: level(id, 3000 * (i + 1)) });
  }));
  expect(outcomes.map(outcome => outcome.status)).toEqual(["committed", "committed", "committed"]);
  const saved = (await again.snapshot()).copies[branch.modelId]!;
  expect(saved.map(changeset => changeset.revision)).toEqual([1, 2, 3]);
  expect(saved.map(changeset => changeset.idempotencyKey).sort()).toEqual(["arrive-east", "arrive-north", "arrive-south"]);
});
