// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { buildSheetSceneFor, commandSchema, DEFAULT_SETTINGS, executeCommand, sheetBaseSceneStats, type ModelState } from "@permitzip/bim-kernel";
import { BLOCK_DEPENDENCY_POINT } from "@permitzip/bim-pack/runtime";
import { contribute, definePack, PackSet, withPackSet } from "@permitzip/bim-pack";
import { compareWithPrint, NOTE_FONTS_DIR, sheetDigester, sheetDigests } from "@permitzip/bim-sheets";
import { savedDrawingsHere } from "../src/render/saved-drawings";

function fixture() {
  const ids = ["G-01", ...Array.from({ length: 12 }, (_, i) => `A-${i + 1}`), "M-01"];
  const commands = [
    ...ids.map(number => ({ type: "create_sheet", sheetId: number, number: "P-" + number, name: `Sheet ${number}` })),
    { type: "create_view", viewId: "index", name: "Set index", viewType: "schedule", props: { schedule: { category: "sheet_list", columns: [{ field: "number" }, { field: "revision" }] } } },
    { type: "place_viewport", sheetId: "G-01", viewportId: "index-port", viewId: "index", center: { x: 200, y: 150 } },
    { type: "add_field_block", itemId: "note", sheetId: "A-1", at: { x: 45, y: 45 }, block: { subjectId: "M-01", template: "See {name}" } },
    { type: "set_sheet_properties", sheetId: "M-01", revisions: [{ number: "1", date: "2026-12-01", description: "First issue" }] },
  ];
  const model = commands.reduce<ModelState>((m, data) => {
    const result = executeCommand(m, commandSchema.parse(data));
    if (!result.ok) throw new Error(result.error.message);
    return result.model;
  }, { modelId: "print-history", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const set = { sheets: ids, projectName: "Example", renderer: "test", title: "Example", snapshotSha256: "a".repeat(64) };
  return { model, ids, set };
}

it("records scenes before eviction and redraws the revised sheet, its index and a block reading it", async () => {
  const { model, ids, set } = fixture();
  const fresh = sheetDigests(model, ids, { projectName: set.projectName });
  const before = sheetBaseSceneStats().builds;
  const printed = await savedDrawingsHere.drawingSet(model, { purpose: "print", set, fontDir: NOTE_FONTS_DIR }, {});
  expect(printed.set.pdf.pages.map(p => p.number)).toEqual(ids.map(id => "P-" + id));
  expect(printed.digests).toEqual(fresh);
  expect(sheetBaseSceneStats().builds - before).toBe(ids.length + 3);
});

it("keeps history in request order for numbers and repeated ids, even when the PDF has fewer pages", async () => {
  const { model, set } = fixture();
  const ids = ["M-01", "G-01", "M-01"];
  const sheets = ["P-M-01", "P-G-01", "M-01"];
  const previous = sheetDigests(model, ids, { projectName: set.projectName });
  const printed = await savedDrawingsHere.drawingSet(model, { purpose: "print", set: { ...set, sheets }, fontDir: NOTE_FONTS_DIR }, {});
  expect(printed.set.pdf.pages.map(p => p.number)).toEqual(["P-M-01", "P-G-01"]);
  expect(printed.digests).toEqual(previous);
  expect(compareWithPrint(printed.digests, {
    kind: "set_print", modelId: model.modelId, modelRevision: model.revision, pdfFile: "p.pdf", pdfSha256: "x",
    sheets: previous, printedBy: "u", printedAt: "2026-10-23T18:00:00.000Z",
  }).status).toBe("matches_print");
});

it.each([["once a sheet is revised", true], ["until a sheet is revised", false]] as const)("redraws a sheet whose add-on reads another sheet only %s", (_, revised) => {
  const reads = contribute(BLOCK_DEPENDENCY_POINT, [{
    id: "reads.revised", collect: () => false,
    couldRead: (_elements, _id, el) => el.kind === "sheet" && el.number === "P-G-01" && !!el.props?.revisions?.length === revised,
  }]);
  const pack = definePack({ id: "reads", name: "Reads", version: "1.0.0", kernel: "^1.3.0" }, [reads]);
  withPackSet(PackSet.create([pack]), () => {
    const changed = executeCommand(fixture().model, commandSchema.parse({ type: "set_sheet_properties", sheetId: "G-01", revisions: [{ number: "1", date: "2026-12-01", description: "First issue" }] }));
    if (!changed.ok) throw new Error(changed.error.message);
    const model = changed.model, opts = { projectName: "Example" };
    const digest = sheetDigester(model, ["G-01", "A-1", "A-2"], opts);
    const block = buildSheetSceneFor(model, "A-1", opts), plain = buildSheetSceneFor(model, "A-2", opts);
    const before = sheetBaseSceneStats().builds;
    digest("A-2", plain);
    expect(sheetBaseSceneStats().builds).toBe(before);
    digest("A-1", block);
    expect(sheetBaseSceneStats().builds).toBe(before + 1);
  });
});
