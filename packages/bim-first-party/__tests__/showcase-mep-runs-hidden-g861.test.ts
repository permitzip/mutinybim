/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/** Showcase G-861 (#444): the MEP categories hidden in a plan, and what a linked services file leaves out with them. */
import { buildViewScene, elementViewCategory, noteText, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { MEP_HIDDEN_CATEGORIES, MEP_HIDDEN_SHOWCASE_SHEET, MEP_HIDDEN_SHOWCASE_VIEWS, showcaseLinkedMepRows } from "../src/seed/showcase-mep-runs-hidden";

const model: ModelState = createShowcaseDemoModel("showcase-g861");

it("draws the ducts, pipes and equipment in the first plan and none of them in the second", () => {
  const drawn = (viewId: string) => {
    const ids = new Set(buildViewScene(model, viewId, [], { traceSources: true }).scene.primitives.map((p) => p.source?.elementId));
    return [...ids].flatMap((id) => (id && model.elements[id] ? [elementViewCategory(model.elements, model.elements[id])] : [])).filter((c) => c !== null && MEP_HIDDEN_CATEGORIES.includes(c));
  };
  expect(new Set(drawn(MEP_HIDDEN_SHOWCASE_VIEWS.shown))).toEqual(new Set(MEP_HIDDEN_CATEGORIES));
  expect(drawn(MEP_HIDDEN_SHOWCASE_VIEWS.hidden)).toEqual([]);
  const placed = Object.values(model.elements).filter((e) => e.kind === "viewport" && Reflect.get(e, "sheetId") === MEP_HIDDEN_SHOWCASE_SHEET).map((e) => Reflect.get(e, "viewId"));
  expect(new Set(placed)).toEqual(new Set(Object.values(MEP_HIDDEN_SHOWCASE_VIEWS)));
  expect(validateModel(model).filter((i) => i.elementIds?.some((id) => id.includes("g861")))).toEqual([]);
});

it("prints the same five MEP switches used in the hidden plan", () => {
  const item = model.elements["note-g861-mep-hidden"];
  if (item?.kind !== "drawing_item" || !item.note) throw new Error("Missing G-861 instructions");
  const note = noteText(item.note.paragraphs);
  expect(note).toContain(`hide: ${JSON.stringify(MEP_HIDDEN_CATEGORIES)}`);
  expect(note).toContain("hide-mep-runs example leaves air terminals visible");
});

it("tables the linked pipe, the shared IFC2x3 class and the fan each under its own switch, and keeps the building", () => {
  const rows = Object.fromEntries(showcaseLinkedMepRows().map(({ name, shown, pipe, both, all }) => [name, [shown, pipe, both, all].map((s) => (s === "Draws" ? 1 : 0)).join("")]));
  expect(rows["Pipe in no system"]).toBe("1000");
  expect(rows["Heating pipe"]).toBe("1100");
  expect(rows["Fan EF-1"]).toBe("1110");
  expect(rows["Core wall"]).toBe("1111");
  expect(rows["Light L1"]).toBe("1111");
});
