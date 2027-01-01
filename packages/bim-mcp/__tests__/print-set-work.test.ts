// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { commandSchema, DEFAULT_SETTINGS, executeCommand, sheetBaseSceneStats, type ModelState } from "@permitzip/bim-kernel";
import { compareWithPrint, NOTE_FONTS_DIR, sheetDigests } from "@permitzip/bim-sheets";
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
