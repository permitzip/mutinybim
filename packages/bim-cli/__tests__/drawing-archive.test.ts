/** @jest-environment node */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ACadVersion, CadDocument, DxfWriter, Line, XYZ } from "@node-projects/acad-ts";
import { canonicalBytes, DEFAULT_SETTINGS, asRevision, executeCommand, payloadDigest, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { PDFDocument } from "pdf-lib";
import { reviewArchivedDrawingPairs } from "../src/drawing-archive";
import { modelFileText } from "../src/model-file";

const ROOT = path.resolve(__dirname, "../../..");
const BIN = path.join(ROOT, "packages/bim-cli/bin/mutiny.mjs");

function dxf(length: number): Uint8Array {
  const doc = new CadDocument(ACadVersion.AC1018);
  const line = new Line();
  line.startPoint = new XYZ(0, 0, 0);
  line.endPoint = new XYZ(length, 0, 0);
  doc.entities?.add(line);
  const chunks: string[] = [];
  DxfWriter.writeToStream({ write: (chunk: string) => { chunks.push(chunk); } }, doc, false);
  return new TextEncoder().encode(chunks.join(""));
}

async function pdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([600, 800]);
    page.drawLine({ start: { x: 10, y: 10 }, end: { x: 200 + i, y: 80 } });
  }
  return doc.save();
}

function commit(model: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(model.revision + 1) };
}

function place(model: ModelState, id: string, format: "dxf" | "pdf", bytes: Uint8Array, page?: number): ModelState {
  return commit(model, {
    type: "place_underlay", underlayId: id, levelId: "L1",
    source: { format, provider: "local.cad", ref: `not-opened-${id}.${format}`, name: `${id}.${format}`, sourceFileDigest: payloadDigest(bytes), ...(page ? { page } : {}) },
  });
}

it("refuses a legacy unpinned file and a different model before invoking a native file parser", async () => {
  const model: ModelState = { modelId: "archive-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const floor = commit(model, { type: "create_level", levelId: "L1", name: "Ground", elevationMm: 0 });
  const noPin = commit(floor, { type: "place_underlay", underlayId: "plan", levelId: "L1", source: { format: "dxf", provider: "local.cad", ref: "plan.dxf", name: "plan.dxf" } });
  const input = (snapshot: ModelState) => ({
    modelPath: "snapshot.model.json", modelBytes: new TextEncoder().encode(modelFileText(snapshot)),
    dxf: { underlayId: "plan", bytes: new Uint8Array([0]) }, pdf: { underlayId: "sheet", bytes: new Uint8Array([0]) },
  });
  const later = { ...noPin, revision: asRevision(noPin.revision + 1) };
  await expect(reviewArchivedDrawingPairs(input(noPin), input(later))).rejects.toThrow("no exact original-file receipt");
  await expect(reviewArchivedDrawingPairs(input(noPin), input({ ...later, modelId: "other" }))).rejects.toThrow("snapshots of one model");
  await expect(reviewArchivedDrawingPairs(input(later), input(noPin))).rejects.toThrow("retained revision first");
});

it("reopens retained and current drawing pairs with the actual CLI and rejects tampering or a silently clamped PDF page", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mutiny-drawing-archive-"));
  const at = (name: string) => path.join(dir, name);
  try {
    const beforeDxf = dxf(800), afterDxf = dxf(1200), beforePdf = await pdf(1), afterPdf = await pdf(2);
    for (const [file, bytes] of [["prior.dxf", beforeDxf], ["current.dxf", afterDxf], ["prior.pdf", beforePdf], ["current.pdf", afterPdf]] as const) {
      writeFileSync(at(file), bytes);
    }
    const empty: ModelState = { modelId: "synthetic-archive", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const floor = commit(empty, { type: "create_level", levelId: "L1", name: "Ground", elevationMm: 0 });
    const retained = place(place(floor, "plan-r1", "dxf", beforeDxf), "sheet-r1", "pdf", beforePdf, 1);
    const current = place(place(retained, "plan-r2", "dxf", afterDxf), "sheet-r2", "pdf", afterPdf, 2);
    const retainedText = modelFileText(retained), currentText = modelFileText(current);
    writeFileSync(at("prior.model.json"), retainedText);
    writeFileSync(at("current.model.json"), currentText);
    const run = () => spawnSync(process.execPath, [BIN, "review", "drawings", at("prior.model.json"), at("current.model.json"),
      "--retained-dxf", at("prior.dxf"), "--retained-dxf-id", "plan-r1",
      "--retained-pdf", at("prior.pdf"), "--retained-pdf-id", "sheet-r1",
      "--current-dxf", at("current.dxf"), "--current-dxf-id", "plan-r2",
      "--current-pdf", at("current.pdf"), "--current-pdf-id", "sheet-r2", "--json"], { cwd: ROOT, encoding: "utf8", timeout: 35_000 });
    const first = run();
    expect(first.stderr).not.toContain("could not reopen");
    expect(first.status).toBe(0);
    const { digest, ...body } = JSON.parse(first.stdout);
    expect(digest).toEqual(payloadDigest(canonicalBytes(body)));
    expect(body).toMatchObject({
      modelId: "synthetic-archive", format: "mutiny-drawing-archive-review/v1",
      retained: { modelRevision: retained.revision, snapshotDigest: payloadDigest(new TextEncoder().encode(retainedText)),
        dxf: { underlayId: "plan-r1", sourceFileDigest: payloadDigest(beforeDxf) }, pdf: { page: 1, pageCount: 1 } },
      current: { modelRevision: current.revision, snapshotDigest: payloadDigest(new TextEncoder().encode(currentText)),
        dxf: { underlayId: "plan-r2", sourceFileDigest: payloadDigest(afterDxf) }, pdf: { page: 2, pageCount: 2 } },
    });
    expect(readFileSync(at("current.model.json"), "utf8")).toBe(currentText);
    expect(readFileSync(at("prior.model.json"), "utf8")).toBe(retainedText);
    expect(run().stdout).toBe(first.stdout);
    writeFileSync(at("prior.dxf"), afterDxf);
    const mismatched = run();
    expect(mismatched.status).toBe(1);
    expect(mismatched.stdout).toBe("");
    expect(mismatched.stderr).toMatch(/Retained revision: the selected file differs/);
    writeFileSync(at("prior.dxf"), beforeDxf);
    const impossiblePage = place(place(retained, "plan-r2", "dxf", afterDxf), "sheet-r2", "pdf", afterPdf, 3);
    writeFileSync(at("current.model.json"), modelFileText(impossiblePage));
    const wrongPage = run();
    expect(wrongPage.status).toBe(1);
    expect(wrongPage.stdout).toBe("");
    expect(wrongPage.stderr).toMatch(/Current revision: .*pinned PDF page 3 does not exist/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
