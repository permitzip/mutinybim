/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { evaluateClashes } from "../src";

installFirstPartyAddOns();

test("only walls claiming a rating without usable structured data need review", () => {
  const m = twoLevels();
  const names = ["2-HOUR RATED SHAFT WALL", "Fire rated partition", "90 min barrier", "2 hr shaft",
    "Partition", "Non-fire-rated", "0 hour", "1 HR", "1 hr"];
  names.forEach((name, i) => {
    const typeId = `type-${i}`;
    m.ok({ type: "create_element_type", typeId, name, forKinds: ["wall"],
      ...(i === 3 ? { values: { "arch.fire_resistance": 2 } } : {}) });
    m.ok({ type: "create_element", elementId: `wall-${i}`, levelId: "L1", kind: "wall", typeId,
      placement: { kind: "line", start: { x: 0, y: i * 3000 }, end: { x: 4000, y: i * 3000 } },
      size: { heightMm: 3000, thicknessMm: 100 },
      ...(i === 7 ? { values: { "arch.fire_resistance": 1 } } : {}),
      ...(i === 8 ? { values: { "arch.fire_rating": "60 min" } } : {}) });
  });
  const found = evaluateClashes(m.head, { onlyRules: ["architecture.wall_rating_metadata"] });
  expect(found.map(f => f.elementIds[0]).sort()).toEqual(["wall-0", "wall-1", "wall-2"]);
  expect(found[0]?.message).toContain("arch.fire_resistance");
});
