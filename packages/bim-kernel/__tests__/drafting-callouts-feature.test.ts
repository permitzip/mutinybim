/**
 * @jest-environment node
 *
 * Callouts are their own drafting category. Writing the word "callouts"
 * (on a view's hidden drafting list, a view template, or a drawing item's
 * category) waits until every peer reads drafting:callouts. Hiding tags, and
 * placing a callout bubble, stay valid for an older peer.
 */
import { DRAFTING_CALLOUTS_FEATURE } from "../src";
import { twoLevels, type Policy } from "./a13a-fixtures";

const OLD: Policy = (feature) => feature !== DRAFTING_CALLOUTS_FEATURE;

describe("drafting callouts feature", () => {
  function plan() {
    const m = twoLevels("drafting-callouts");
    m.ok({ type: "create_view", viewId: "v-overall", name: "Overall", viewType: "floor_plan", props: { level: "Level 1" } });
    m.ok({ type: "create_view", viewId: "v-enl", name: "Enlarged", viewType: "floor_plan", props: { level: "Level 1", scale: 24 } });
    return m;
  }

  it("an older peer still hides tags and still draws a callout bubble", () => {
    const m = plan();
    m.ok({ type: "set_view_properties", viewId: "v-overall", props: { hiddenDraftingCategories: ["tags"] } }, OLD);
    m.ok(
      {
        type: "add_drawing_item",
        itemId: "co-1",
        ownerId: "v-overall",
        shape: "callout",
        points: [
          { x: 0, y: 0 },
          { x: 2000, y: 2000 },
          { x: 2400, y: 2400 },
        ],
        callout: { viewId: "v-enl" },
      },
      OLD,
    );
    const view = m.head.elements["v-overall"];
    expect(view?.kind === "view" ? view.props?.hiddenDraftingCategories : undefined).toEqual(["tags"]);
    expect(m.head.elements["co-1"]?.kind).toBe("drawing_item");
  });

  it("an older peer refuses to store the callouts category, and a current peer stores it", () => {
    const m = plan();
    const hide = { type: "set_view_properties", viewId: "v-overall", props: { hiddenDraftingCategories: ["callouts"] } };
    const categorize = {
      type: "add_drawing_item",
      itemId: "ln-1",
      ownerId: "v-overall",
      shape: "line",
      points: [
        { x: 0, y: 0 },
        { x: 500, y: 0 },
      ],
      category: "callouts",
    };
    const template = {
      type: "create_view_template",
      viewTemplateId: "vt-callouts",
      name: "Callouts hidden",
      locks: ["category_overrides"],
      props: { hiddenDraftingCategories: ["callouts"] },
    };
    expect(m.refused(hide, OLD)).toContain("can't be saved yet");
    expect(m.refused(categorize, OLD)).toContain("can't be saved yet");
    expect(m.refused(template, OLD)).toContain("can't be saved yet");

    m.ok(hide);
    m.ok(categorize);
    m.ok(template);
    const view = m.head.elements["v-overall"];
    const item = m.head.elements["ln-1"];
    const tpl = m.head.elements["vt-callouts"];
    expect(view?.kind === "view" ? view.props?.hiddenDraftingCategories : undefined).toEqual(["callouts"]);
    expect(item?.kind === "drawing_item" ? item.category : undefined).toBe("callouts");
    expect(tpl?.kind === "view_template" ? tpl.props.hiddenDraftingCategories : undefined).toEqual(["callouts"]);
  });
});
