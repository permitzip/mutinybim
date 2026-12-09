/**
 * @jest-environment node
 *
 * #716: the built-in title block never drops a sheet field silently. Fields that don't fit at the roomy pitch close up
 * (down to 11 mm); when even that can't fit them, the last row says how many are left out ("+2 FIELDS NOT SHOWN").
 */
import { DEFAULT_SETTINGS, asRevision, buildSheetSceneFor, commandSchema, executeCommand, titleFieldLayout, type ModelState } from "../src";

function run(model: ModelState, command: Record<string, unknown> & { type: string }): ModelState {
  const r = executeCommand(model, commandSchema.parse(command));
  if (!r.ok) throw new Error(r.error.message);
  return { ...r.model, revision: (model.revision + 1) as ModelState["revision"] };
}

const SIX = { client: "Northgate Holdings", address: "12 Example Way", drawn_by: "AB", checked_by: "CD", date: "2026-12-09", status: "FOR REVIEW" };
const revs = (n: number) => Array.from({ length: n }, (_, i) => ({ number: String(i + 1), date: "2026-12-0" + ((i % 9) + 1), description: `Issue ${i + 1}` }));

function sheetTexts(titleBlock: string, revisions: number): string[] {
  let m: ModelState = { modelId: "tb-716", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = run(m, { type: "create_sheet", sheetId: "s1", number: "A-101", name: "Plan", titleBlock });
  m = run(m, { type: "set_sheet_properties", sheetId: "s1", fields: SIX, revisions: revs(revisions) });
  return buildSheetSceneFor(m, "s1", { projectName: "Test" }).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
}
// Each field's label, as the block prints it (the date value is reformatted, so check labels).
const LABELS = ["CLIENT", "PROJECT ADDRESS", "DRAWN BY", "CHECKED BY", "DATE", "STATUS"];
// DATE is also a revision-table heading: count the field's label after REVISIONS' own headings.
const shows = (texts: string[], label: string) => texts.filter((t) => t === label).length > (label === "DATE" && texts.includes("REVISIONS") ? 1 : 0);

describe("built-in title block fields (#716)", () => {
  it("ANSI B with three revisions now prints all six fields (STATUS used to vanish)", () => {
    const t = sheetTexts("ansi_b_mutinybim", 3);
    for (const l of LABELS) expect([l, shows(t, l)]).toEqual([l, true]);
    expect(t.some((x) => /NOT SHOWN/.test(x))).toBe(false);
  });

  it("when even the tight pitch can't fit them, the block says how many it left out", () => {
    const t = sheetTexts("iso_a4_mutinybim", 1);
    const mark = t.find((x) => /^\+\d+ FIELDS? NOT SHOWN$/.test(x));
    expect(mark).toBeDefined();
    const n = Number(/\d+/.exec(mark ?? "")?.[0]);
    const printed = LABELS.filter((l) => shows(t, l)).length;
    expect(printed + n).toBe(6);
  });

  it("a roomy sheet is unchanged: 15 mm rows, no mark", () => {
    const t = sheetTexts("arch_d_mutinybim", 8);
    for (const l of LABELS) expect([l, shows(t, l)]).toEqual([l, true]);
    expect(titleFieldLayout(["a", "b"], 100, 200).placed.map((p) => p.y)).toEqual([100, 115]);
  });

  it("titleFieldLayout: roomy, then closer, then a mark row", () => {
    const keys = ["a", "b", "c", "d"];
    expect(titleFieldLayout(keys, 0, 45)).toEqual({ placed: keys.map((key, i) => ({ key, y: i * 15 })), omitted: [], markY: null });
    expect(titleFieldLayout(keys, 0, 33).placed.map((p) => p.y)).toEqual([0, 11, 22, 33]);
    expect(titleFieldLayout(keys, 0, 22)).toEqual({ placed: [{ key: "a", y: 0 }, { key: "b", y: 11 }], omitted: ["c", "d"], markY: 19 });
    expect(titleFieldLayout(keys, 10, 0)).toEqual({ placed: [], omitted: keys, markY: null });
  });
});
