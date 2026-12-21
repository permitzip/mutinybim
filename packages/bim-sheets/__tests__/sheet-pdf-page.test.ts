/** @jest-environment node */
import { PDFDocument, degrees } from "pdf-lib";
import { FULL_PDF_PAGE, pdfAspect, sheetPdfSchema, type SheetScene } from "@permitzip/bim-kernel";
import { copySheetPdfPage, renderSheetPdfWith } from "../src/pdf-core";

const meta = { title: "Test", snapshotSha256: "0".repeat(64), modelRevision: 1, renderer: "test" };

it("keeps just the selected page, rotates its crop and prints independent vector forms", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 100]).drawText("Excluded");
  const source = doc.addPage([400, 200]);
  source.setCropBox(30, 10, 300, 150);
  source.setRotation(degrees(90));
  source.drawText("Selected", { x: 110, y: 90 });
  const uri = await copySheetPdfPage(await doc.save(), 2);
  const copy = await PDFDocument.load(uri);
  expect(copy.getPageCount()).toBe(1);
  expect(copy.getPage(0).getCropBox()).toEqual({ x: 30, y: 10, width: 300, height: 150 });
  const pdf = sheetPdfSchema.parse({ name: "sample.pdf", page: 1, originalPage: 2, uri, aspect: 0.5, crop: FULL_PDF_PAGE });
  const images = [pdf, { ...pdf, crop: { ...FULL_PDF_PAGE, top: 0.25, left: 0.2 } }].map((p, i) => ({
    itemId: String(i), fileId: "sample", name: p.name, mime: "application/pdf" as const, pdf: p,
    at: { x: i * 110, y: 20 }, size: { x: 80, y: 80 / pdfAspect(p) },
  }));
  const scene: SheetScene = { paper: { x: 300, y: 300 }, revision: 1, primitives: [], tags: [], dimensions: [], details: [], schedule: [], images };
  const rendered = await renderSheetPdfWith(scene, meta, null);
  const objects = Buffer.from(rendered.bytes).toString("latin1");
  expect(objects.match(/\/Subtype \/Form/g)).toHaveLength(2);
  expect(objects).toContain("/BBox [ 30 10 330 160 ]");
  expect(objects).toContain("/BBox [ 105 40 330 160 ]");
  expect(objects).not.toContain("/Subtype /Image");
  expect(sheetPdfSchema.safeParse({ ...pdf, page: 0 }).success).toBe(false);
  expect(sheetPdfSchema.safeParse({ ...pdf, crop: { ...pdf.crop, left: 0.6, right: 0.5 } }).success).toBe(false);
  await expect(renderSheetPdfWith({ ...scene, images: [{ ...images[0]!, pdf: { ...pdf, page: 2 } }] }, meta, null)).rejects.toThrow("Cannot print sample.pdf");
});
