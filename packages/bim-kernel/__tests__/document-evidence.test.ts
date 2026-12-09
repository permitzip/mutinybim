/** @jest-environment node */
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { asRevision, DEFAULT_SETTINGS, decisionImpactsFor, documentLocatorWords, resolveDocumentEvidence, resolvePinnedDocumentEvidence, storybookIndex, type DocumentEvidenceAnchor } from "../src";
import { Log } from "./a13a-fixtures";

const fixtures = path.resolve(__dirname, "../../bim-script/examples/fixtures");
const pdf = readFileSync(path.join(fixtures, "g19-synthetic-drawing.pdf"));
const csv = readFileSync(path.join(fixtures, "g19-synthetic-clearances.csv"));
const pdfRef: DocumentEvidenceAnchor = {
  assetRef: "g19-synthetic-drawing.pdf", digest: "sha256:3aa0540e0bc814c2abc5cba1f3f72d05ce1331b209602f7cffd44862d17d3b35", reading: "direct",
  locator: { kind: "pdf_page", page: 2, region: { left: 0.1, top: 0.2, right: 0.7, bottom: 0.32 } },
};
const cell: DocumentEvidenceAnchor = {
  assetRef: "g19-synthetic-clearances.csv", digest: "sha256:939dc5645ced5464625ae4c908b63f5ad0a09ba10953936da8b324b1127f6c92", reading: "direct",
  locator: { kind: "worksheet_cells", sheet: "Clearances", range: "B2" },
};
const spec = {
  type: "record_determination", subject: { kind: "model" }, key: "demo.clearance", value: 950, unit: "mm",
  reasoning: "Reconciled the synthetic clearance after checking the original drawing.", decidedBy: "Synthetic reviewer", confidence: "medium",
};

test("open a page or cell evidence anchor against the exact authorized bytes", () => {
  expect(pdfRef.digest).toBe(`sha256:${createHash("sha256").update(pdf).digest("hex")}`);
  const source = { kind: "pdf" as const, assetRef: pdfRef.assetRef, bytes: pdf, pages: 2 };
  expect(resolveDocumentEvidence(pdfRef, source)).toEqual(pdfRef);
  expect(documentLocatorWords(pdfRef)).toContain("Page 2");
  expect(() => resolveDocumentEvidence(pdfRef, { ...source, pages: 1 })).toThrow("does not contain the evidence page");
  expect(() => resolveDocumentEvidence(pdfRef, { ...source, assetRef: "other" })).toThrow("referenced project asset");
  expect(() => resolveDocumentEvidence(pdfRef, { ...source, bytes: pdf.subarray(0, -1) })).toThrow("exact bytes");
  const sheet = { kind: "worksheet" as const, assetRef: cell.assetRef, bytes: csv, sheets: [{ name: "Clearances", rows: 2, columns: 2 }] };
  expect(resolveDocumentEvidence(cell, sheet)).toEqual(cell);
  expect(documentLocatorWords(cell)).toBe("Clearances!B2");
  expect(() => resolveDocumentEvidence({ ...cell, locator: { kind: "worksheet_cells", sheet: "Clearances", range: "B2:C2" } }, sheet)).toThrow("does not contain the evidence range");
});

test.each(["sha256", "sha384", "sha512"] as const)("open a %s evidence anchor without relaxing asset, byte or locator checks", async (algorithm) => {
  const subtle = webcrypto.subtle as unknown as SubtleCrypto;
  const bytes = Buffer.from(pdf);
  const source = { kind: "pdf" as const, assetRef: pdfRef.assetRef, bytes, pages: 2 };
  const anchor = { ...pdfRef, digest: `${algorithm}:${createHash(algorithm).update(bytes).digest("hex")}` };
  await expect(resolvePinnedDocumentEvidence(anchor, source, subtle)).resolves.toEqual(anchor);
  await expect(resolvePinnedDocumentEvidence(anchor, { ...source, pages: 1 }, subtle)).rejects.toThrow("does not contain the evidence page");
  await expect(resolvePinnedDocumentEvidence(anchor, { ...source, assetRef: "other" }, subtle)).rejects.toThrow("referenced project asset");
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  await expect(resolvePinnedDocumentEvidence(anchor, source, subtle)).rejects.toThrow("exact bytes");
  if (algorithm !== "sha256") {
    await expect(resolvePinnedDocumentEvidence(anchor, source, null)).rejects.toThrow("without Web Crypto");
    expect(() => resolveDocumentEvidence(anchor, source)).toThrow("exact bytes");
  }
});

test("lasting native decisions keep competing anchored inputs and unreviewed OCR in an explicit draft queue", () => {
  const m = new Log({ modelId: "evidence-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const sources = [{ key: "drawing", value: 950, unit: "mm", evidence: pdfRef }, { key: "schedule", value: 900, unit: "mm", evidence: cell }];
  const record = { ...spec, determinationId: "decided", inputs: sources };
  expect(m.refused(record, (feature) => feature !== "graph:document_evidence")).toContain("Document evidence can't be recorded yet");
  expect(m.refused({ ...record, inputs: [{ key: "bad", evidence: { ...pdfRef, locator: { kind: "pdf_page", page: 0 } } }] })).toMatch(/too small|>=1/i);
  const draft = { ...spec, determinationId: "pending", value: 905, inputs: [...sources, ...sources, { key: "scan", evidence: { ...pdfRef, reading: "ocr_pending" } }] };
  expect(m.refused(draft)).toContain("Unreviewed OCR can support a draft only");
  m.ok(record);
  m.ok({ ...draft, status: "draft" });
  expect(decisionImpactsFor(m.head, [], { includeModelWide: true }).map((row) => row.id)).toEqual(["decided"]);
  expect(storybookIndex(m.head).entries.every((entry) => entry.evidence === undefined)).toBe(true);
  const direct = storybookIndex(m.head, { includeEvidence: true }).entries.find(({ id }) => id === "decided");
  expect(direct).toMatchObject({ evidenceCount: 2, evidence: [{ inputKey: "drawing", value: "950 mm", anchor: pdfRef }, { inputKey: "schedule", value: "900 mm", anchor: cell }] });
  expect(storybookIndex(m.head, { pendingEvidenceOnly: true }).entries).toMatchObject([{ id: "pending", status: "draft", evidenceCount: 1, evidence: [{ inputKey: "scan", anchor: { reading: "ocr_pending" } }] }]);
  const replacement = { ...spec, type: "supersede_determination", determinationId: "pending", newDeterminationId: "reviewed", subject: undefined, key: undefined };
  const { subject: _subject, key: _key, ...withoutSubject } = replacement;
  expect(m.refused({ ...withoutSubject, inputs: draft.inputs })).toContain("Unreviewed OCR can support a draft only");
  m.ok({ ...withoutSubject, inputs: [{ key: "checked", value: 950, unit: "mm", evidence: pdfRef }] });
  expect(storybookIndex(m.head, { pendingEvidenceOnly: true }).entries).toEqual([]);
  expect(storybookIndex(m.head, { includeSuperseded: true, includeEvidence: true }).entries.find(({ id }) => id === "pending")).toMatchObject({ status: "superseded", supersededBy: "reviewed", evidenceCount: 5 });
  const prior = m.head.elements.pending;
  expect(prior?.kind === "determination" && prior.determination.inputs.at(-1)?.evidence?.reading).toBe("ocr_pending");
});
