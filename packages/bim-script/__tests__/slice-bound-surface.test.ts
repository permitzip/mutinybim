/**
 * @jest-environment node
 *
 * A wall bound to one named roof brings that roof into the slice (#434): a
 * script that reads walls but not roofs no longer gets "The wall top refers
 * to a missing roof" from `checks.clashes` for a roof the model has.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { evaluateClashes, sliceAsModel, sliceModel } from "../src";

installFirstPartyAddOns();

const OUTLINE = [{ x: -500, y: -500 }, { x: 6500, y: -500 }, { x: 6500, y: 1000 }, { x: -500, y: 1000 }];
const LINE = { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } as const;

function boundWall() {
  const m = twoLevels();
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "roof", levelId: "L2", placement: { kind: "area", outline: OUTLINE } });
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "other-roof", levelId: "L2", placement: { kind: "area", outline: OUTLINE } });
  m.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1", placement: LINE, topSurface: { to: "roof", elementId: "roof" } });
  return m;
}
const junctions = (model: Parameters<typeof evaluateClashes>[0]) => evaluateClashes(model, { types: ["junctions"] }).map((f) => f.rule);

describe("slice-bound-surface: a wall's named roof comes with the wall", () => {
  it("a slice of walls, read by kind or by id, holds the roof the wall is bound to and the roof's level", () => {
    for (const reads of [{ kinds: ["wall"] }, { ids: ["wall"] }]) {
      expect(Object.keys(sliceModel(boundWall().head, reads).elements).sort()).toEqual(["L2", "roof", "wall"]);
    }
  });

  it("the coordination check on that slice reports no missing roof", () => {
    const m = boundWall();
    expect(junctions(m.head)).toEqual([]);
    expect(junctions(sliceAsModel(sliceModel(m.head, { kinds: ["wall"] })))).toEqual([]);
  });

  it("a roof the model no longer has is still reported on the slice", () => {
    const m = boundWall();
    m.ok({ type: "delete_elements", ids: ["roof"], policy: "disconnect" });
    const slice = sliceModel(m.head, { kinds: ["wall"] });
    expect(Object.keys(slice.elements).sort()).toEqual(["wall"]);
    expect(junctions(sliceAsModel(slice))).toEqual(["wall-junction-target"]);
  });
});
