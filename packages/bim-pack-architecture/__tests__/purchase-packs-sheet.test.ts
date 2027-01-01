// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId, builtinPartType, findImpactedSheets } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { PURCHASE_PACKS_SHEET_ID, purchasePacksSheetSpec } from "../src";

beforeAll(() => installFirstPartyAddOns());

const subjectId = asElementId("test-diffuser");
const options = { perPack: 2, source: "Example carton", spares: 2, onHand: 1 };

function model() {
  const m = twoLevels("purchase-packs");
  const definition = builtinPartType("builtin:supply-diffuser-24@1")?.definition;
  m.ok({ type: "save_part_types", types: [{ typeId: subjectId, definition }] });
  m.ok({ type: "create_sheet", sheetId: "s", number: "Q-1", name: "PACKS", discipline: "architecture" });
  m.ok({ type: "add_field_block", itemId: "b", sheetId: "s", at: { x: 20, y: 20 }, block: {
    template: "Packs", subjectId, calc: { template: PURCHASE_PACKS_SHEET_ID, options },
  } });
  return m;
}

it("updates whole packs on the printed block when a part changes phase", () => {
  const m = model();
  const read = () => {
    const spec = purchasePacksSheetSpec(m.head, { subjectId, options });
    if ("refused" in spec) throw new Error(spec.refused);
    return spec.sections?.[0]?.rows[0];
  };
  // Spares, stock, shortfall, pack size, pieces to buy, extra pieces.
  expect(read()).toEqual(["2", "1", "0", "2", "0", "0"]);
  for (const x of [1000, 3000]) {
    m.ok({ type: "place_part", partId: "p" + x, typeId: subjectId, levelId: "L1", position: { x, y: 0 } });
  }
  const before = m.head;
  expect(read()).toEqual(["2", "1", "3", "2", "4", "1"]);
  m.ok({ type: "set_element_phases", ids: ["p1000"], phaseCreated: "phase-existing" });
  expect(read()).toEqual(["2", "1", "2", "2", "2", "0"]);
  expect(findImpactedSheets(before, m.head).map((item) => item.sheetId)).toContain("s");
});

it("explains missing types and unusable sizes before printing a quantity", () => {
  const m = model().head;
  expect(purchasePacksSheetSpec(m, { options })).toMatchObject({ refused: expect.stringContaining("part type") });
  expect(purchasePacksSheetSpec(m, { subjectId, options: { ...options, perPack: -1 } })).toMatchObject({ refused: expect.stringContaining("perPack") });
  expect(purchasePacksSheetSpec(m, { subjectId, options: { ...options, onhand: 2 } })).toMatchObject({ refused: expect.stringContaining("onHand") });
});
