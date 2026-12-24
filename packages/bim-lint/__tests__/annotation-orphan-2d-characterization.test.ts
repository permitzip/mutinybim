/**
 * @jest-environment node
 *
 * Phase 5B-2 Slice 0 characterization: what the existing checks say about a 2D dimension whose target was deleted.
 * `annotation-lost-anchor` covers locked 3D views only; the 2D report is `checkDetailView().orphanedDimensions`, which
 * the lint engine does not turn into a finding, and nothing in the print path reads it.
 */
import { checkDetailView, type ModelState } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { commit } from "../../bim-kernel/__tests__/c7c-fixtures";
import { config, engineFor } from "./fixtures";

const P = (x: number, y = 0) => ({ x, y });

function detail(): ModelState {
  let m = createDemoModel();
  m = commit(m, { type: "create_view", viewId: "det", name: "Detail", viewType: "detail", props: { scale: 8 }, crop: { min: P(-3000, -3000), max: P(6000, 3000) } });
  m = commit(m, { type: "add_drawing_item", itemId: "A", ownerId: "det", shape: "line", points: [P(0), P(1000)] });
  m = commit(m, { type: "add_drawing_item", itemId: "B", ownerId: "det", shape: "line", points: [P(1500), P(4000)] });
  return commit(m, {
    type: "add_drawing_item", itemId: "D", ownerId: "det", shape: "dimension", points: [P(1000), P(1500)],
    dim: { kind: "aligned", refs: [{ elementId: "A", anchor: "end" }, { elementId: "B", anchor: "start" }], offsetMm: 10 },
  });
}

const findings = (m: ModelState) => engineFor(m).check({ config: config({ ruleset: "documents" }) });

describe("2D orphaned dimension and the existing checks", () => {
  it("detail check reports the orphan; the document lint rules do not", () => {
    const m = commit(detail(), { type: "delete_drawing_item", itemId: "B" });
    expect(checkDetailView(m, "det").orphanedDimensions).toEqual(["D"]);
    expect(findings(m).filter((f) => f.rule === "annotation-lost-anchor")).toEqual([]);
    expect(findings(m).filter((f) => JSON.stringify(f).includes('"D"'))).toEqual([]);
  });

  it("a healthy dimension reports nothing in either place", () => {
    const m = detail();
    expect(checkDetailView(m, "det").orphanedDimensions).toEqual([]);
    expect(findings(m).filter((f) => f.rule === "annotation-lost-anchor")).toEqual([]);
  });
});
