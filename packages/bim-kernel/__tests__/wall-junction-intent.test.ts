/** @jest-environment node */
import { asElementId, canonicalJson, type ModelState } from "../src";
import { endCleanupsOf } from "../src/joins/point";
import { twoLevels } from "./a13a-fixtures";

// The receiving wall is 200 mm thick, so its north face is y = 100 mm.
function walls(partitionX: number, partitionStartY: number) {
  const m = twoLevels();
  m.ok({ type: "create_element", kind: "wall", elementId: "receiving", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }, size: { thicknessMm: 200 } });
  m.ok({ type: "create_element", kind: "wall", elementId: "partition", levelId: "L1",
    placement: { kind: "line", start: { x: partitionX, y: partitionStartY }, end: { x: partitionX, y: 3000 } },
    size: { thicknessMm: 200 } });
  return m;
}

// Rebuild the derived join index from a fresh copy of the serialized model.
function savedStart(model: ModelState) {
  const result = endCleanupsOf(JSON.parse(JSON.stringify(model)), asElementId("partition"));
  if ("refused" in result) throw new Error(result.refused);
  return result.find(cleanup => cleanup.end === "start");
}

describe("wall-to-wall junction intent in a saved model (#416)", () => {
  it.each([
    { joint: "corner", x: 0, joinedY: 0, style: "miter" },
    { joint: "tee", x: 2000, joinedY: 100, style: "tee" },
  ])("a separated $joint and a designed gap can have the same saved state", ({ x, joinedY, style }) => {
    const formerlyJoined = walls(x, joinedY);
    const designedGap = walls(x, 160);
    expect(savedStart(formerlyJoined.head)).toMatchObject({ style, with: ["receiving"] });
    expect(savedStart(designedGap.head)).toMatchObject({ style: "free", with: [] });

    // Open the joint on one model. Narrow an existing 60 mm gap on the other.
    // Both edits put the partition end 30 mm from the receiving wall's face.
    for (const m of [formerlyJoined, designedGap]) {
      m.ok({ type: "set_element_placement", elementId: "partition", placement: {
        kind: "line", levelId: "L1", start: { x, y: 130 }, end: { x, y: 3000 },
        startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom",
      } });
      expect(savedStart(m.head)).toMatchObject({ style: "free", with: [] });
    }
    expect(canonicalJson(formerlyJoined.head)).toBe(canonicalJson(designedGap.head));
  });

  it("preserves an explicit disallow-join setting even at a touching tee", () => {
    const m = walls(2000, 100);
    expect(savedStart(m.head)).toMatchObject({ style: "tee", with: ["receiving"] });
    m.ok({ type: "set_element_values", elementIds: ["partition"], values: { "join.disallow_start": true } });
    expect(savedStart(m.head)).toMatchObject({ style: "free", with: [] });
  });
});
