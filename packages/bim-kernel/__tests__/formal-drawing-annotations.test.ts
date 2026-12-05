/** @jest-environment node */
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { asElementId, checkDetailView, dimensionPoints, executeCommand, type Command, type ModelState } from "../src";
import { threeWayMerge } from "../src/branches/merge";

const start = { x: 1000, y: 0 };
const movedStart = { x: 1300, y: 0 };
const end = { x: 4000, y: 0 };
const moveLine = { type: "update_drawing_item", itemId: "left-line", points: [{ x: 0, y: 0 }, movedStart] } as const;
const deleteLine = { type: "delete_drawing_item", itemId: "right-line" } as const;

function decide(head: ModelState, command: Command) {
  const result = executeCommand(head, command);
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

function detail() {
  let head = createDemoModel("annotation-proof");
  head = decide(head, { type: "create_view", viewId: "detail", name: "Detail", viewType: "detail" }).model;
  head = decide(head, { type: "add_drawing_item", itemId: "left-line", ownerId: "detail", shape: "line", points: [{ x: 0, y: 0 }, start] }).model;
  return decide(head, { type: "add_drawing_item", itemId: "right-line", ownerId: "detail", shape: "line", points: [end, { x: 5000, y: 0 }] }).model;
}

function dimension(head: ModelState) {
  return decide(head, {
    type: "add_drawing_item", itemId: "clearance", ownerId: "detail", shape: "dimension", points: [start, end],
    dim: { kind: "aligned", refs: [{ elementId: "left-line", anchor: "end" }, { elementId: "right-line", anchor: "start" }], offsetMm: 10 },
  });
}

function readDimension(head: ModelState) {
  const { detail: view, clearance: item } = head.elements;
  if (view?.kind !== "view" || item?.kind !== "drawing_item" || item.deleted) throw new Error("expected a live dimension in the detail");
  return dimensionPoints(head, view, item);
}

describe("drawing annotation references", () => {
  it("follows live linework and reports the orphan after a normal delete", () => {
    const withDimension = dimension(detail()).model;
    expect(readDimension(withDimension)).toEqual({ points: [start, end], orphaned: [] });
    const moved = decide(withDimension, { ...moveLine, points: [...moveLine.points] }).model;
    expect(readDimension(moved)).toEqual({ points: [movedStart, end], orphaned: [] });
    expect(checkDetailView(moved, "detail").orphanedDimensions).toEqual([]);

    const deleted = decide(moved, deleteLine).model;
    expect(deleted.elements["right-line"]).toMatchObject({ deleted: true });
    expect(readDimension(deleted)).toEqual({ points: [movedStart, end], orphaned: [1] });
    expect(checkDetailView(deleted, "detail")).toMatchObject({ clean: false, dimensionCount: 1, orphanedDimensions: ["clearance"] });
  });

  it("reports a dimension added on a branch when Main has removed one of its anchors", () => {
    const base = detail();
    const branch = dimension(base);
    expect(checkDetailView(branch.model, "detail").orphanedDimensions).toEqual([]);

    const removed = decide(base, { type: "delete_elements", ids: ["right-line"], policy: "refuse" });
    expect(removed.model.elements["right-line"]).toBeUndefined();
    const read = (head: ModelState) => (id: string) => head.elements[id] ?? null;
    const changes = threeWayMerge(read(base), read(removed.model), read(branch.model), branch.changedIds, removed.removedIds);
    expect(changes.conflicts).toEqual([]);
    expect(changes.writes.map((w) => w.elementId)).toEqual([asElementId("clearance")]);

    const landed = executeCommand(removed.model, { type: "merge_branch_part", branchModelId: "annotation-proof~b1", discipline: "mechanical", label: "Detail annotation" }, {
      mergeLanding: { writes: changes.writes, add: changes.addConnections, remove: changes.removeConnections },
    });
    if (!landed.ok) throw new Error(landed.error.message);
    expect(readDimension(landed.model)).toEqual({ points: [start, end], orphaned: [1] });
    expect(checkDetailView(landed.model, "detail")).toMatchObject({ clean: false, dimensionCount: 1, orphanedDimensions: ["clearance"] });
  });
});
