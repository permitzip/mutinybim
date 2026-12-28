/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { buildViewScene, planAutoTags, type ViewElement } from "@permitzip/bim-kernel";
import { DECK_COMPOSITE_SYMBOL } from "@permitzip/bim-pack-structural";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { livePlanSymbols } from "../src/live-plan-graphics";

installFirstPartyAddOns();

const slabNote = "CONC SLAB REINF WITH";
const placedNote = "VERIFY DECK";
function plans(floorDeck = false) {
  const m = twoLevels("plan-keys");
  m.ok({
    type: "create_element", elementId: "floor", kind: "slab", levelId: "L1", ...(floorDeck ? { classId: "struct.floor_deck", values: { mark: "FD-1" } } : {}),
    placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 9500, y: 0 }, { x: 9500, y: 9500 }, { x: 0, y: 9500 }] },
    size: { thicknessMm: 152.4 },
  });
  const add = (viewId: string, props: NonNullable<ViewElement["props"]>) => m.ok({
    type: "create_view", viewId, name: viewId, viewType: "floor_plan", props: { level: "Level 1", scale: 48, discipline: "structure", ...props },
  });
  add("framing", {});
  add("other", {});
  add("architect", { discipline: "architecture" });
  add("off", { categoryOverrides: { "drafting:components": { visible: false } } });
  const place = (ownerId: string) => m.ok({
    type: "add_drawing_item", itemId: ownerId + "-symbol", ownerId, shape: "component", points: [{ x: 4500, y: 4200 }],
    component: { symbolId: DECK_COMPOSITE_SYMBOL, options: { viewScale: 48, linkedSlab: "floor", note: placedNote } },
  });
  const live = (id: string, hidden?: (id: string) => boolean) => {
    const view = m.head.elements[id];
    if (view?.kind !== "view") throw new Error("Missing plan");
    return livePlanSymbols(m.head, {
      view, levelId: view.props?.level ?? "", scale: 48, detail: "medium", levels: null, hasBody: () => true, hidden,
    }).texts.filter((t) => t.owner === "floor").map((t) => t.text).join(" ");
  };
  const print = (id: string) => JSON.stringify(buildViewScene(m.head, id).scene);
  const tags = (id: string) => planAutoTags(m.head, id, { categories: ["slab"], idPrefix: "floor-label" });
  const hideSymbol = (viewId: string) => m.ok({ type: "set_view_properties", viewId, props: { hiddenElementIds: [viewId + "-symbol"] } });
  return { place, live, print, hideSymbol, tags };
}

it("uses the printed discipline for a live structural slab key and leaves architectural floors plain", () => {
  const { live, print } = plans();
  for (const render of [print, live]) {
    expect(render("framing")).toContain(slabNote);
    expect(render("architect")).not.toContain(slabNote);
  }
});

it("replaces the key only where the linked composite symbol is shown", () => {
  const { live, print, place } = plans();
  place("framing");
  place("off");
  expect(print("framing")).toContain(placedNote);
  expect(print("off")).not.toContain(placedNote);
  for (const render of [print, live]) {
    expect(render("framing")).not.toContain(slabNote);
    expect(render("other")).toContain(slabNote);
    expect(render("off")).toContain(slabNote);
  }
  expect(live("framing", (id) => id === "framing-symbol")).toContain(slabNote);
});

it("hides the placed symbol itself when its id is hidden and restores the automatic key", () => {
  const { live, print, place, hideSymbol } = plans();
  place("framing");
  hideSymbol("framing");
  expect(print("framing")).not.toContain(placedNote);
  for (const render of [print, live]) expect(render("framing")).toContain(slabNote);
});

it("keeps the default tag available on a floor deck without an automatic note", () => {
  const { tags, place } = plans(true);
  place("framing");
  place("off");
  expect(tags("framing").skipped).toContainEqual(expect.objectContaining({ elementId: "floor", code: "plan_key" }));
  for (const id of ["other", "off"]) expect(tags(id)).toMatchObject({ items: [{ elementId: "floor", text: "FD-1" }], skipped: [] });
});
