/** @jest-environment node */
import { DwgReader, DxfReader, PdfUnderlay, RasterImage } from "@node-projects/acad-ts";
import { asRevision, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { defineScript, documents, runScript, sliceModel } from "@permitzip/bim-script";
import { PDFDocument } from "pdf-lib";
import { encodePng } from "../src/render/encode";
import { exportScriptRequests, type ExportArtifactToPersist } from "../src/scripts/export-files";
import { printPdfsHere } from "../src/scripts/print-pdf";
import { readZip } from "../testing/render-files";

it.each(["dwg", "dxf"])("opens a packaged %s with two placements of one picture and just the selected PDF page", async format => {
  const png = encodePng(Uint8Array.of(255, 0, 0, 0, 255, 0), 2, 1);
  const photo = { kind: "image", image: { name: "../photo.png", mime: "image/png", uri: "data:image/png;base64," + Buffer.from(png).toString("base64") } };
  const src = await PDFDocument.create();
  src.addPage().drawText("Unrelated page");
  src.addPage([200, 100]).drawLine({ start: { x: 20, y: 20 }, end: { x: 100, y: 80 } });
  const detail = { kind: "pdf", pdf: { name: "../detail.pdf", uri: await src.saveAsBase64({ dataUri: true }), page: 2, aspect: 2, crop: { left: 0, top: 0, right: 0.5, bottom: 0 } } };
  const workspace = { kind: "image", image: { name: "external.png", mime: "image/png", fileId: "workspace-only" } };
  let model: ModelState = { modelId: "zip", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of [
    { type: "create_sheet", sheetId: "s", number: "S1", name: "Site" },
    ...[photo, photo, detail, workspace].map((figure, i) => ({
      type: "add_drawing_item", itemId: "image" + i, ownerId: "s", shape: "figure",
      points: [{ x: 10 + 60 * i, y: 20 }, { x: 60 + 60 * i, y: 70 }], figure,
    })),
  ] as Command[]) {
    const done = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!done.ok) throw new Error(done.error.message);
    model = { ...done.model, revision: asRevision(model.revision + 1) };
  }
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      documents.exportModel(ctx, { format, scope: { sheet: "S1" }, zip: true, unit: "mm", fileName: "../Site.zip" });
    },
  });
  const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "cad-zip" });
  if (!("exports" in output) || !output.exports?.length) throw new Error("Expected a CAD export");
  const saved: ExportArtifactToPersist[] = [];
  const pdfPrinter = jest.fn(printPdfsHere);
  const [file] = await exportScriptRequests(model, [...output.exports, { ...output.exports[0]!, fileName: "P".repeat(100) + "-S-1.01" }], { pdfPrinter, persist: async artifact => { saved.push(artifact); } });
  expect(pdfPrinter).toHaveBeenCalledTimes(1);
  const stem = saved[1]!.artifact.row.fileName.replace(/\.zip$/, "");
  expect(stem).toMatch(/-S-1\.01$/);
  expect(readZip(saved[1]!.bytes).has(stem + "-reference-2.pdf")).toBe(true);
  expect(file).toMatchObject({ fileName: "Site.zip", mime: "application/zip", metadata: { counts: { references: 2 }, warnings: [expect.stringContaining("external.png")] } });
  const entries = readZip(saved[0]!.bytes);
  expect([...entries.keys()]).toEqual(["Site." + format, "Site-reference-1.png", "Site-reference-2.pdf"]);
  expect(Buffer.from(entries.get("Site-reference-1.png")!)).toEqual(Buffer.from(png));
  const page = await PDFDocument.load(entries.get("Site-reference-2.pdf")!);
  expect(page.getPageCount()).toBe(1);
  expect(page.getPage(0).getWidth()).toBeCloseTo(50 * 72 / 25.4);
  const bytes = entries.get("Site." + format)!;
  const drawing = format === "dwg" ? DwgReader.readFromStream(new Uint8Array(bytes).buffer) : DxfReader.readFromStream(bytes);
  const placed = [...drawing.paperSpace!.entities];
  const images = placed.filter(e => e instanceof RasterImage);
  expect(images.map(e => [e.definition?.fileName, e.insertPoint.x, e.uVector.x, e.vVector.y])).toEqual([["Site-reference-1.png", 10, 25, 50], ["Site-reference-1.png", 70, 25, 50]]);
  if (format === "dxf") expect(new TextDecoder().decode(bytes).match(/\nIMAGEDEF_REACTOR\r?\n +5\r?\n/g)).toHaveLength(2);
  const pdf = placed.find(e => e instanceof PdfUnderlay);
  expect(pdf?.xScale).toBeCloseTo(25.4);
  expect(pdf?.yScale).toBeCloseTo(25.4);
  expect([pdf?.definition?.file, pdf?.insertPoint.x]).toEqual(["Site-reference-2.pdf", 130]);
});
