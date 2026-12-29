/** @jest-environment node */
import { PLUMBING_GAS_PACK } from "@permitzip/bim-pack-plumbing";
import { applyChangeset, buildPointReads, DEFAULT_SETTINGS, executeCommand, planCommit, validationStateOf, withUpgradePolicy, type Changeset, type Command, type ModelState } from "../src";
import { installFirstPartyPacks } from "../src/packs";
import { stackLoadPointCommand, threeStoreyStack } from "./fixtures/three-storey-stack";

beforeAll(() => installFirstPartyPacks([PLUMBING_GAS_PACK]));

function commit(head: ModelState, command: Command, history: readonly Changeset[] = []) {
  const result = withUpgradePolicy(() => true, () => planCommit(head, [], {
    idempotencyKey: `drawing-${head.revision}`, baseRevision: head.revision,
    actor: { id: "author", name: "Author", kind: "human" }, command,
  }, undefined, history));
  if (!result.ok) throw new Error(result.error.message);
  expect(buildPointReads(result.model)).toBe(true);
  return result;
}

function stack() {
  let head: ModelState = { modelId: "sample", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const { setup, points } = threeStoreyStack();
  const missing = points.find(p => p.hostId.startsWith("san-") && p.connectionType === "WC-FT");
  if (!missing) throw new Error("Missing water closet");
  function add(command: Command) {
    const result = withUpgradePolicy(() => true, () => executeCommand(head, command));
    if (!result.ok) throw new Error(result.error.message);
    head = result.model;
  }
  for (const command of setup) add(command);
  add(stackLoadPointCommand(points.filter(p => p !== missing)));
  add({ type: "create_view", viewId: "plan", viewType: "floor_plan", name: "Plan", props: { level: "Level 1", scale: 48 } });
  add({ type: "add_drawing_item", itemId: "tag", ownerId: "plan", shape: "tag", points: [{ x: 80, y: 90 }], tag: { elementId: "bd-s2", template: "mark", leader: true } });
  const drain = head.elements["bd-s2"], water = head.elements["cw-s1"];
  if (drain?.kind !== "run_segment" || water?.kind !== "run_segment") throw new Error("Missing piping");
  expect([drain.flow, water.flow]).toEqual([26, 39]);
  // Simulate a cold model with totals persisted by a previous version.
  const older: ModelState = { ...head, elements: { ...head.elements, [drain.id]: { ...drain, flow: 0 }, [water.id]: { ...water, flow: 5 } } };
  const addLoad = stackLoadPointCommand([missing]);
  if (addLoad.type !== "create_load_point") throw new Error("Expected a fixture load");
  return { older, head, addLoad };
}

const move: Command = { type: "update_drawing_item", itemId: "tag", points: [{ x: 140, y: 180 }] };
const hide: Command = { type: "set_view_properties", viewId: "plan", props: { showLineCodes: false } };

it("keeps a tag move, a visibility edit and undo off the pipes until an actual load changes", () => {
  const { older, addLoad } = stack();
  const moved = commit(older, move);
  expect(moved.changeset.elements.map(e => e.id)).toEqual(["tag"]);
  const hidden = commit(moved.model, hide);
  expect(hidden.changeset.elements.map(e => e.id)).toEqual(["plan"]);
  const undone = commit(hidden.model, { type: "undo", revision: hidden.model.revision }, [moved.changeset, hidden.changeset]);
  expect(undone.changeset.elements.map(e => e.id)).toEqual(["plan"]);
  const replay = [moved, hidden, undone].reduce((m, r) => applyChangeset(m, r.changeset), older);
  for (const model of [moved.model, hidden.model, undone.model, replay]) {
    for (const id of ["bd-s2", "cw-s1"]) expect(model.elements[id]).toEqual(older.elements[id]);
    if (model !== replay) expect(validationStateOf(model, "test")).toMatchObject({ consistent: false });
    const loaded = commit(model, addLoad);
    expect(loaded.model.elements["bd-s2"]).toMatchObject({ flow: 30 });
    expect(loaded.model.elements["cw-s1"]).toMatchObject({ flow: 39 });
    expect(validationStateOf(loaded.model, "test")).toMatchObject({ consistent: true });
  }
});

it("keeps a script batch isolated and recalculates a mixed batch", () => {
  const { older, addLoad } = stack();
  const drawing = commit(older, { type: "batch_edits", commands: [move, hide] });
  expect(drawing.changeset.elements.map(e => e.id).sort()).toEqual(["plan", "tag"]);
  expect(validationStateOf(drawing.model, "test")).toMatchObject({ consistent: false });
  const mixed = commit(older, { type: "batch_edits", commands: [hide, addLoad, move] });
  expect(mixed.model.elements["bd-s2"]).toMatchObject({ flow: 30 });
  expect(mixed.model.elements["cw-s1"]).toMatchObject({ flow: 39 });
  expect(validationStateOf(mixed.model, "test")).toMatchObject({ consistent: true });
});

it("keeps an already consistent head consistent and still refuses a missing host", () => {
  const { head } = stack();
  const moved = commit(head, move);
  expect(validationStateOf(moved.model, "test")).toMatchObject({ consistent: true });
  expect(() => commit(moved.model, { type: "add_drawing_item", itemId: "bad", ownerId: "plan", shape: "tag", points: [{ x: 1, y: 2 }], tag: { elementId: "missing", template: "mark", leader: true } })).toThrow();
});
