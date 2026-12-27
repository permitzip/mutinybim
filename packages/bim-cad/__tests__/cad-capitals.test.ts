/** @jest-environment node */
/** Text, notes and dimensions reach a CAD file in the capitals the sheet prints. */
import { asRevision, DEFAULT_SETTINGS, executeCommand, type Command, type ModelState } from "@permitzip/bim-kernel";
import { Dimension, DxfReader, MText, TextEntity, type Entity } from "@node-projects/acad-ts";
import { exportDxf } from "../src";

function model(): ModelState {
  let m: ModelState = { modelId: "capitals", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of [
    { type: "create_view", viewId: "v", name: "Typical detail", viewType: "detail", crop: { min: { x: 0, y: 0 }, max: { x: 2000, y: 2000 } }, props: { scale: 10 } },
    { type: "create_text_note", itemId: "n", ownerId: "v", at: { x: 200, y: 1800 }, width: 60, paragraphs: [{ runs: [{ text: "Seal all joints" }] }] },
    { type: "add_drawing_item", itemId: "d", ownerId: "v", shape: "dimension", points: [{ x: 200, y: 500 }, { x: 1200, y: 500 }], dim: { kind: "linear", offsetMm: 8, text: "Verify in field" } },
    { type: "create_sheet", sheetId: "s", number: "A-501", name: "Wall details" },
    { type: "place_viewport", viewportId: "vp", sheetId: "s", viewId: "v", center: { x: 300, y: 250 }, scale: 10 },
  ]) m = executeCommand(m, command as unknown as Command).model;
  return m;
}

it("writes every text of a sheet in capitals", () => {
  const doc = DxfReader.readFromStream(exportDxf(model(), { kind: "sheet", sheetId: "s" as never }).bytes);
  const words: string[] = [];
  const read = (entities: Iterable<Entity>) => {
    for (const e of entities) {
      if (e instanceof TextEntity || e instanceof MText) words.push(e.value);
      if (e instanceof Dimension && e.text) words.push(e.text);
    }
  };
  for (const block of doc.blockRecords ?? []) read(block.entities);
  // Formatting codes such as \fArial|b1; aren't words.
  const plain = words.map((w) => w.replace(/\\[fpHCc][^;]*;|\\[LlP]/g, ""));
  expect(plain.filter((w) => /\p{Ll}/u.test(w))).toEqual([]);
  for (const w of ["SEAL ALL JOINTS", "VERIFY IN FIELD", "WALL DETAILS"]) expect(plain.join("\n")).toContain(w);
});
