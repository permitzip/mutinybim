/** @jest-environment node */
// Batch 18 (#437 review, Medium): the Showcase's example tables go into a model once, and never beside tables the
// model already has. Two copies in one model, and a project with its own tables. All values are made up.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import type { ModelState } from "@permitzip/bim-kernel";
import { exitRow, minDoorRating, openingsShowcaseCommands, OPENINGS_SHOWCASE_TABLE_IDS } from "../src";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, emptyModel, level, openingsSet, recordIdOf } from "./helpers/model";

const set = openingsSet();
const lookups = (m: ModelState) => withPackSet(set, () => ({ rating: minDoorRating(m.elements, 1), exit: exitRow(m.elements, 60) }));
const notChecked = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule === "openings.exit_not_checked" || f.rule === "openings.rating_not_checked");
const tableCommands = (cmds: readonly Record<string, unknown>[]) => cmds.filter((c) => c.type === "save_catalog_entry" && /table$/.test(String((c.entry as { type?: string }).type)));

/** The Showcase added to `m` with this prefix, reading the model it goes into. */
const addShowcase = (m: ModelState, idPrefix: string, y = 0) => apply(set, m, openingsShowcaseCommands({ levelId: "L1", idPrefix, origin: { x: 0, y }, elements: m.elements }));

describe("two Showcase copies in one model", () => {
  const one = addShowcase(apply(set, emptyModel("b18-two"), [level]), "a");
  const two = addShowcase(one, "b", 6000);

  it("the second copy adds no table, and both lookups stay ok", () => {
    expect(tableCommands(openingsShowcaseCommands({ levelId: "L1", idPrefix: "b", elements: one.elements }))).toEqual([]);
    const l = lookups(two);
    expect([l.rating.s, l.exit.s]).toEqual(["ok", "ok"]);
  });

  it("no door of either copy says a check didn't run", () => {
    expect(notChecked(two)).toEqual([]);
  });

  it("each copy's doors get the findings a lone copy's doors get", () => {
    const rulesOf = (m: ModelState, id: string) => [...new Set(runPackLint(m, set).filter((f) => f.elementIds.includes(id)).map((f) => f.rule))].sort();
    for (const n of [1, 2, 3]) {
      expect(rulesOf(two, `a-door-${n}`)).toEqual(rulesOf(one, `a-door-${n}`));
      expect(rulesOf(two, `b-door-${n}`)).toEqual(rulesOf(one, `a-door-${n}`));
    }
  });

  it("the example tables have one id per model, whatever the prefix", () => {
    const ids = tableCommands(openingsShowcaseCommands({ levelId: "L1", idPrefix: "zz", elements: {} })).map((c) => (c.entry as { id: string }).id);
    expect(ids).toEqual([OPENINGS_SHOWCASE_TABLE_IDS.rating, OPENINGS_SHOWCASE_TABLE_IDS.exit]);
  });
});

describe("a project that already has its own tables", () => {
  it("project tables: the Showcase adds none, and the project's tables decide", () => {
    const own = apply(set, emptyModel("b18-own"), [level, saveTable(), saveExitTable()]);
    expect(tableCommands(openingsShowcaseCommands({ levelId: "L1", elements: own.elements }))).toEqual([]);
    const m = addShowcase(own, "op");
    const l = lookups(m);
    expect(l.rating.s === "ok" && l.rating.recordId).toBe(recordIdOf("openings.rating_table", TEST_RATING_TABLE.id));
    expect(l.exit.s === "ok" && l.exit.recordId).toBe(recordIdOf("openings.egress_table", TEST_EXIT_TABLE.id));
    expect(notChecked(m)).toEqual([]);
  });

  it("a firm table: the Showcase's project table doesn't override it", () => {
    const firm = { ...TEST_RATING_TABLE, id: "firm-rating-table", scope: "firm" };
    const own = apply(set, emptyModel("b18-firm"), [level, saveTable(firm)]);
    const m = addShowcase(own, "op");
    const l = lookups(m);
    expect(l.rating.s === "ok" && l.rating.recordId).toBe(recordIdOf("openings.rating_table", "firm-rating-table"));
    // The model had no exit table, so the example one goes in.
    expect(l.exit.s === "ok" && l.exit.recordId).toBe(recordIdOf("openings.egress_table", OPENINGS_SHOWCASE_TABLE_IDS.exit));
  });
});

describe("installing the example tables is explicit", () => {
  it("without the model's elements it refuses, rather than guess", () => {
    expect(() => openingsShowcaseCommands({ levelId: "L1" })).toThrow(/elements/);
  });

  it('tables: "never" adds none and needs no model', () => {
    expect(tableCommands(openingsShowcaseCommands({ levelId: "L1", tables: "never" }))).toEqual([]);
  });
});
