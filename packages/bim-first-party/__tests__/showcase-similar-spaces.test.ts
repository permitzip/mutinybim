/** @jest-environment node */
import {
  asElementId, buildSheetSceneFor, evaluateFormSchedule, planCommit, sceneToSvg, similarSpaces, withUpgradePolicy,
  type Changeset, type Command, type ModelState,
} from "@permitzip/bim-kernel";
import { SIMILAR_SPACES_FORM_WEIGHTS } from "@permitzip/bim-pack-architecture";
import { createShowcaseDemoModel } from "../src/seed";
import { SIMILAR_SPACES_LAYER_SETS, SIMILAR_SPACES_SHOWCASE_QUERY, SIMILAR_SPACES_SHOWCASE_SHEET, SIMILAR_SPACES_SHOWCASE_VIEW } from "../src/seed/showcase-similar-spaces";

let model: ModelState;
beforeAll(() => {
  model = createShowcaseDemoModel("showcase-similar-spaces");
}, 300_000);

function table(m: ModelState) {
  const view = m.elements[SIMILAR_SPACES_SHOWCASE_VIEW];
  if (view?.kind !== "view" || !view.props?.formSchedule) throw new Error("Missing the similar spaces form.");
  return evaluateFormSchedule(m, view.props.formSchedule);
}

function rowsOf(m: ModelState) {
  const { grid } = table(m);
  return grid.rows.map((row, i) => ({ ...Object.fromEntries(grid.headings.map((h, j) => [h, row[j] ?? ""])), ids: grid.rowIds[i] ?? [] }) as Record<string, string> & { ids: readonly string[] });
}

const print = (m: ModelState) => sceneToSvg(buildSheetSceneFor(m, SIMILAR_SPACES_SHOWCASE_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");

const actor = { id: "g965-test", name: "G-965 test", kind: "human" } as const;
function commit(head: ModelState, command: Command, history: readonly Changeset[] = []) {
  const result = withUpgradePolicy(() => true, () => planCommit(head, [], {
    idempotencyKey: `g965-${command.type}-${history.length}`, baseRevision: head.revision, actor, command,
  }, () => "2026-12-27T12:00:00.000Z", history));
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

describe("G-965 rooms like this one", () => {
  it("puts G-965 in the sheet list once, with the live table on it", () => {
    expect(model.elements[SIMILAR_SPACES_SHOWCASE_SHEET]).toMatchObject({ kind: "sheet", number: "G-965", title: "ROOMS LIKE THIS ONE" });
    expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-965")).toHaveLength(1);
    const placed = Object.values(model.elements).filter((e) => e.kind === "viewport" && Reflect.get(e, "sheetId") === SIMILAR_SPACES_SHOWCASE_SHEET).map((e) => Reflect.get(e, "viewId"));
    expect(placed).toEqual([SIMILAR_SPACES_SHOWCASE_VIEW]);
    const svg = print(model);
    expect(svg).toContain("ROOMS LIKE THIS ONE");
    expect(svg).toContain("219A");
    expect(svg).toContain("MISSING");
  });

  it("lists 219A, then the five rooms the kit read ranks closest, in its order and with its figures", () => {
    const read = similarSpaces(model.elements, asElementId(SIMILAR_SPACES_SHOWCASE_QUERY), { weights: SIMILAR_SPACES_FORM_WEIGHTS, limit: 5 });
    if ("refused" in read) throw new Error(read.refused);
    const rows = rowsOf(model);
    expect(rows[0]).toMatchObject({ "NO.": "219A", MATCH: "QUERY", DOORS: "1", ids: [SIMILAR_SPACES_SHOWCASE_QUERY] });
    expect(rows.slice(1).map((r) => r.ids[0])).toEqual(read.results.map((m) => m.spaceId));
    expect(rows.slice(1).map((r) => r.MATCH)).toEqual(read.results.map((m) => m.weighted.toFixed(2)));
    // 219B, its sibling made from the same walls, ranks first; the rooms drawn as outlines can't give walls or doors.
    expect(rows[1]?.["NO."]).toBe("219B");
    const outline = rows.slice(1).find((r) => r.ids[0] !== "sp-219b");
    expect(outline?.DOORS).toBe("MISSING");
    expect(outline?.MISSING).toContain("ext. wall (match)");
    // 219 holds 219A and 219B: left out, and the footer says so.
    expect(read.excluded.map((e) => e.spaceId)).toEqual(["sp-219"]);
    expect(rows.map((r) => r.ids[0])).not.toContain("sp-219");
    expect(table(model).footer).toContain("Left out: 219 (the query sits inside it)");
    expect(table(model).footer).toContain(`${read.compared} rooms compared, 5 shown`);
  });

  it("is drawn from the model each time: an edit changes the sheet, and undo restores the identical print", () => {
    const before = print(model);
    const first = rowsOf(model)[1];
    const { model: edited, changeset } = commit(model, { type: "edit_space", spaceId: "sp-219b", ceilingHeightMm: 2438 });
    const after = rowsOf(edited);
    expect(after.find((r) => r.ids[0] === "sp-219b")?.CEILING).not.toBe(first?.CEILING);
    expect(print(edited)).not.toBe(before);
    const { model: restored } = commit(edited, { type: "undo", revision: changeset.revision }, [changeset]);
    expect(print(restored)).toBe(before);
  });

  it("compares the assemblies: 219B's walls are the same build-ups in other shares, and missing parts are named", () => {
    const rows = rowsOf(model);
    expect(rows[0]?.ASSEMBLIES).toBe("walls Metal panel, mineral wool, CMU +2 more; floor Concrete slab on grade; above MISSING");
    expect(rows[0]?.MISSING).toBe("above assembly");
    const b = rows.find((r) => r.ids[0] === "sp-219b");
    expect(b?.ASSEMBLIES).toMatch(/^0\.\d\d: walls 0\.\d\d, floor 1\.00, above MISSING$/);
    expect(b?.MISSING).toContain("above assembly (both)");
    // A data hall room drawn as an outline: no walls to compare, the same slab under it.
    const outline = rows.slice(1).find((r) => r.ids[0] !== "sp-219b" && (r.ASSEMBLIES ?? "").includes("floor 1.00"));
    expect(outline?.ASSEMBLIES).toContain("walls MISSING");
    expect(outline?.MISSING).toContain("walls assembly (match)");
    const read = similarSpaces(model.elements, asElementId(SIMILAR_SPACES_SHOWCASE_QUERY), { weights: SIMILAR_SPACES_FORM_WEIGHTS, limit: 5 });
    if ("refused" in read) throw new Error(read.refused);
    expect(read.query.assemblies.above.missing).toBe("slab deck-dh-roof names no layer set");
    expect(read.query.assemblies.walls.assemblies?.map((a) => a.layerSetId)).toEqual([SIMILAR_SPACES_LAYER_SETS.metalPanel.id, SIMILAR_SPACES_LAYER_SETS.cmu.id, SIMILAR_SPACES_LAYER_SETS.precast.id]);
    expect(table(model).footer).toContain("assemblies 1");
  });

  it("moves when one wall build-up's layers change, and undo restores the identical print", () => {
    const before = print(model);
    const cell = (m: ModelState) => rowsOf(m).find((r) => r.ids[0] === "sp-219b");
    const was = cell(model);
    // 219B is mostly CMU and 219A mostly metal panel: give the CMU wall the metal panel's layers.
    const { cmu, metalPanel } = SIMILAR_SPACES_LAYER_SETS;
    const { model: edited, changeset } = commit(model, { type: "save_catalog_entry", entry: { type: "material_layer_set", id: cmu.id, name: cmu.name, layers: metalPanel.layers.map((l) => ({ ...l })) } } as Command);
    const now = cell(edited);
    expect(now?.ASSEMBLIES).toMatch(/walls 1\.00/);
    expect(now?.ASSEMBLIES).not.toBe(was?.ASSEMBLIES);
    const weighted = (m: ModelState) => { const r = similarSpaces(m.elements, asElementId(SIMILAR_SPACES_SHOWCASE_QUERY), { weights: SIMILAR_SPACES_FORM_WEIGHTS, limit: 5 }); return "refused" in r ? NaN : r.results.find((x) => x.spaceId === "sp-219b")?.weighted ?? NaN; };
    expect(weighted(edited)).toBeGreaterThan(weighted(model));
    expect(print(edited)).not.toBe(before);
    const { model: restored } = commit(edited, { type: "undo", revision: changeset.revision }, [changeset]);
    expect(print(restored)).toBe(before);
  });

  it("says why when the query room is gone, instead of printing a stale table", () => {
    const { model: gone } = commit(model, { type: "delete_elements", ids: [SIMILAR_SPACES_SHOWCASE_QUERY] } as Command);
    const t = table(gone);
    expect(t.grid.rows).toEqual([]);
    expect(t.problem).toBe("Select a room to compare the others with.");
  });
});
