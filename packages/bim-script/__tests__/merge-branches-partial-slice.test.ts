// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { ScriptReadError, checks, defineScript, runScript, sliceModel } from "../src";

const model: ModelState = { modelId: "merge-slice", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
function apply(m: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(m, command));
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}
const base = apply(apply(model, { type: "create_level", levelId: "L1", name: "L1", elevationMm: 0 }), {
  type: "create_element", kind: "wall", elementId: "W", levelId: "L1",
  placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 2000, y: 0 } }, size: { thicknessMm: 150 },
});
const editWall: Command = {
  type: "set_element_placement",
  elementId: "W",
  placement: {
    kind: "line", levelId: "L1", start: { x: 0, y: 0 }, end: { x: 2500, y: 0 },
    startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom",
  },
};
const theirs = apply(base, editWall);

async function previewMerge(full: boolean, explicit: boolean, explicitSlice?: unknown) {
  const reads = full ? { all: true } : { levels: true };
  const slice = sliceModel(base, reads, [], []);
  const def = defineScript({
    kind: "layout",
    reads,
    parameters: {},
    run(ctx) {
      const oursOpt = explicitSlice !== undefined ? { ours: explicitSlice as ModelState } : explicit ? { ours: base } : {};
      const result = checks.mergeBranches(ctx, { base, theirs, ...oursOpt });
      ctx.report("merge", { writes: result.writes.length, conflictKinds: result.conflicts.map((x) => x.kind), clean: result.clean });
    },
  });
  const output = await runScript(def, { slice, values: {}, scriptHash: "dot-merge-slice" });
  const report = "report" in output ? output.report?.find((r) => r.label === "merge")?.value : undefined;
  return { complete: slice.complete ?? false, report, batches: output.kind === "edits" ? output.batches : undefined };
}

async function previewRebase(full: boolean, explicit: boolean, command: Command, features?: readonly string[]) {
  const reads = full ? { all: true } : { levels: true };
  const rawSlice = sliceModel(base, reads, [], []);
  const slice = features ? { ...rawSlice, features } : rawSlice;
  const def = defineScript({
    kind: "layout",
    reads,
    parameters: {},
    run(ctx) {
      const result = checks.rebaseCommands(ctx, { base, commands: [command], ...(explicit ? { head: base } : {}) });
      ctx.report("rebase", { status: result.status, conflicts: result.conflicts.length });
    },
  });
  const output = await runScript(def, { slice, values: {}, scriptHash: "dot-rebase-slice" });
  const report = "report" in output ? output.report?.find((r) => r.label === "rebase")?.value : undefined;
  return { complete: slice.complete ?? false, report, batches: output.kind === "edits" ? output.batches : undefined };
}

test("checks.mergeBranches: a complete working model and explicit ours agree; a partial model or partial slice is refused as ScriptReadError", async () => {
  const before = JSON.stringify(base);
  expect(theirs.elements.W).not.toEqual(base.elements.W);
  const complete = await previewMerge(true, false);
  const explicit = await previewMerge(false, true);
  expect(complete.complete).toBe(true);
  expect(explicit.complete).toBe(false);
  const clean = { writes: 1, conflictKinds: [], clean: true };
  expect(complete.report).toEqual(clean);
  expect(explicit.report).toEqual(clean);
  expect(complete.batches).toEqual([]);
  expect(explicit.batches).toEqual([]);
  await expect(previewMerge(false, false)).rejects.toThrow(ScriptReadError);
  await expect(previewMerge(false, false)).rejects.toThrow(/needs a complete working model when ours is omitted/);
  const partialSlice = sliceModel(base, { levels: true }, [], []);
  await expect(previewMerge(false, false, partialSlice)).rejects.toThrow(/cannot use an incomplete model slice for ours/);
  expect(JSON.stringify(base)).toBe(before);
});

test("checks.rebaseCommands: refuses partial working model, accepts complete read or explicit head, and propagates slice upgrade features", async () => {
  const moveWall: Command = { type: "move_elements", ids: ["W"], delta: { x: 0, y: 500 } };
  const before = JSON.stringify(base);
  const complete = await previewRebase(true, false, moveWall);
  const explicit = await previewRebase(false, true, moveWall);
  expect(complete.complete).toBe(true);
  expect(explicit.complete).toBe(false);
  expect(complete.report).toEqual({ status: "clean", conflicts: 0 });
  expect(explicit.report).toEqual({ status: "clean", conflicts: 0 });
  expect(complete.batches).toEqual([]);
  expect(explicit.batches).toEqual([]);
  await expect(previewRebase(false, false, moveWall)).rejects.toThrow(ScriptReadError);
  await expect(previewRebase(false, false, moveWall)).rejects.toThrow(/needs a complete working model when head is omitted/);
  // Rebase honors the slice's advertised server features (e.g. elements:core for set_element_placement).
  const typedRebase = await previewRebase(true, false, editWall, ["elements:core"]);
  expect(typedRebase.report).toEqual({ status: "clean", conflicts: 0 });
  expect(JSON.stringify(base)).toBe(before);
});
