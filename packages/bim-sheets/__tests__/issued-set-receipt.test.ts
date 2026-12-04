/** @jest-environment node */
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { asRevision, canonicalJson, DEFAULT_SETTINGS, executeCommand, type ModelState } from "@permitzip/bim-kernel";
import { nodeNoteFonts } from "../src/pdf";
import { issueDrawingSet, renderDrawingSet } from "../src/set-issue";

function fixture(): ModelState {
  let model: ModelState = { modelId: "drawing-set-receipt", revision: asRevision(14), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const [sheetId, number, name, titleBlock] of [
    ["compact", "A-101", "Compact drawing", "ansi_b_mutinybim"],
    ["full", "A-201", "Full drawing", "arch_d_mutinybim"],
    ["omitted", "A-301", "Unselected drawing", "arch_d_mutinybim"],
  ] as const) {
    const made = executeCommand(model, { type: "create_sheet", sheetId, number, name, titleBlock });
    if (!made.ok) throw new Error(made.error.message);
    model = made.model;
  }
  return model;
}

const opts = {
  // Select in a different order from the model and repeat one sheet by its other identifier.
  sheets: ["A-201", "compact", "full"],
  projectName: "Sample Workshop",
  title: "Test drawing set",
  renderer: "test",
  noteFonts: nodeNoteFonts(),
};

const confirmed = [
  { number: "A-201", title: "Full drawing", page: 1 },
  { number: "A-101", title: "Compact drawing", page: 2 },
];

const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function expectPdfMatchesPages(bytes: Uint8Array, revision: number) {
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getSubject()).toBe(`Model revision ${revision}`);
  expect(pdf.getPageCount()).toBe(confirmed.length);
  const [full, compact] = pdf.getPages().map((page) => page.getSize());
  // Independent page dimensions tell us the actual PDF pages are in receipt order.
  expect(full!.width).toBeCloseTo(36 * 72, 4);
  expect(full!.height).toBeCloseTo(24 * 72, 4);
  expect(compact!.width).toBeCloseTo(17 * 72, 4);
  expect(compact!.height).toBeCloseTo(11 * 72, 4);
}

it("binds rendered and issued receipts to one PDF page per selected sheet in actual page order", async () => {
  const model = fixture();
  const captured = canonicalJson(model);
  const printed = await renderDrawingSet(model, { ...opts, snapshotSha256: sha(captured) });
  expect(printed.pdf.pages).toEqual(confirmed);
  expect(printed.sheetPdfs.map(({ number }) => number)).toEqual(["A-201", "A-101"]);
  await expectPdfMatchesPages(printed.pdf.bytes, 14);

  const issued = await issueDrawingSet(captured, {
    ...opts, issueId: "test-issue", name: "Test issue", issuedBy: "tester", capturedAt: "2026-01-02T00:00:00Z",
  });
  const { manifest } = issued;
  expect(manifest.sheets.map(({ number, title, page }) => ({ number, title, page }))).toEqual(confirmed);
  expect(manifest.modelRevision).toBe(14);
  expect(manifest.snapshotSha256).toBe(sha(issued.snapshot.text));
  expect(manifest.pdfSha256).toBe(sha(issued.pdf.bytes));
  await expectPdfMatchesPages(issued.pdf.bytes, 14);
});
