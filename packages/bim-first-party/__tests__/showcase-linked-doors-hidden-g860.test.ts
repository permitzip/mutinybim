/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/** Showcase G-860 (#443): Doors and windows hidden in a view covers a linked file's doors and windows. */
import { validateModel, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { LINKED_DOORS_SHOWCASE_SHEET, LINKED_DOORS_SHOWCASE_VIEWS, showcaseLinkedDoorRows } from "../src/seed/showcase-linked-doors-hidden";

const model: ModelState = createShowcaseDemoModel("showcase-g860");

it("stores the hidden category on the second view only, and puts both views and the table on the sheet", () => {
  const view = (id: string) => model.elements[id] as ViewElement;
  expect(view(LINKED_DOORS_SHOWCASE_VIEWS.shown).props?.hiddenCategories).toBeUndefined();
  expect(view(LINKED_DOORS_SHOWCASE_VIEWS.hidden).props?.hiddenCategories).toEqual(["doors_windows"]);
  const placed = Object.values(model.elements).filter((e) => e.kind === "viewport" && Reflect.get(e, "sheetId") === LINKED_DOORS_SHOWCASE_SHEET).map((e) => Reflect.get(e, "viewId"));
  expect(new Set(placed)).toEqual(new Set(Object.values(LINKED_DOORS_SHOWCASE_VIEWS)));
  expect(validateModel(model).filter((i) => i.elementIds?.some((id) => id.includes("g860")))).toEqual([]);
});

it("leaves out every linked door and window, keeps every wall, and lets the link keep its windows", () => {
  const rows = showcaseLinkedDoorRows();
  const of = (ifcClass: string) => rows.filter((r) => r.ifcClass === ifcClass).map(({ shown, hidden, kept }) => [shown, hidden, kept].join(" / "));
  expect(new Set(of("IFCWALL"))).toEqual(new Set(["Draws / Draws / Draws"]));
  expect(new Set(of("IFCDOOR"))).toEqual(new Set(["Draws / Left out / Left out"]));
  expect(new Set(of("IFCWINDOW"))).toEqual(new Set(["Draws / Left out / Draws"]));
});
