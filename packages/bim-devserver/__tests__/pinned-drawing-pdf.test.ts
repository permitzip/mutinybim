/** @jest-environment node */
import { execFileSync } from "node:child_process";
import path from "node:path";

/** A two-page PDF made entirely for this test, including ordinary cross-reference offsets. */
function specimen(): Buffer {
  const stream = (text: string) => `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}endstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 5 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 6 0 R >>",
    stream("20 20 m 30 30 l S\n"),
    stream("q 1 0 0 1 5 6 cm 10 20 m 110 20 l S Q\n20 20 m 25 25 27 25 40 20 c S\n"),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f \n"];
  for (const [i, object] of objects.entries()) {
    offsets.push(`${String(Buffer.byteLength(pdf)).padStart(10, "0")} 00000 n \n`);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const start = Buffer.byteLength(pdf);
  return Buffer.from(`${pdf}xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
}

test("the opt-in local workflow places both reviewed drawings in one revision only after approval", () => {
  const script = `
    import { readFileSync } from "node:fs";
    import { mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
    import { createServer } from "node:http";
    import os from "node:os";
    import path from "node:path";
    import { acceptDrawingCoordinates, asRevision, DEFAULT_SETTINGS, executeCommand } from "@permitzip/bim-kernel";
    import { InMemoryBranchHost } from "@permitzip/bim-sync";
    import { localPinnedDrawingSession } from "./packages/bim-devserver/src/pinned-drawing-session.ts";
    import { openPinnedDrawingFiles } from "./packages/bim-devserver/src/pinned-drawing-files.ts";
    const pdf = Buffer.from(readFileSync(0, "utf8"), "base64");
    const cad = [0,"SECTION",2,"HEADER",9,"$INSUNITS",70,4,0,"ENDSEC",0,"SECTION",2,"ENTITIES",0,"LINE",5,"10",8,"A-WALL",10,-40,20,-20,11,2540,21,0,0,"ENDSEC",0,"EOF", ""].join("\\n");
    const initial = executeCommand({ modelId: "local-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS },
      { type: "create_level", levelId: "L1", name: "Ground", elevationMm: 0 });
    if (!initial.ok) throw new Error(initial.error.message);
    const host = await InMemoryBranchHost.start(initial.model);
    const main = (await host.open("local-test")).sequencer;
    const dir = await mkdtemp(path.join(os.tmpdir(), "mutiny-pinned-session-"));
    const route = localPinnedDrawingSession(dir, async (id) => (await host.open(id))?.sequencer ?? null);
    let base;
    const http = createServer((req, res) => void route(req, res, new URL(req.url, base)));
    await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
    base = "http://127.0.0.1:" + http.address().port;
    const form = (points) => {
      const f = new FormData();
      for (const [key, value] of Object.entries({ model: "local-test", level: "L1", document: "A201", revision: "01", discipline: "Architecture",
        "PDF page": "2", "PDF scale": "72", tolerance: "1", "vertical datum": "Local", controls: points })) f.set(key, value);
      f.set("dxf", new File([cad], "A201.dxf")); f.set("pdf", new File([pdf], "A201.pdf"));
      return f;
    };
    const good = "0,0,0,15,26,0,0,0\\n2540,0,0,115,26,2540,0,0";
    const send = async (action, body) => {
      const r = await fetch(base + "/api/bim/pinned-drawings/" + action, { method: "POST", headers: { origin: base }, body });
      return { status: r.status, body: await r.json() };
    };
    try {
      const refused = await send("review", form(good.replace(",2540,0,0", ",2530,0,0")));
      const first = await send("review", form(good));
      const no = await send("approve", JSON.stringify({ reviewId: first.body.reviewId, approved: false }));
      const stagedRevision = (await main.head()).revision;
      await main.submit({ actor: { id: "local-person", name: "Local person", kind: "human" }, idempotencyKey: "advance-model", baseRevision: stagedRevision,
        command: { type: "create_level", levelId: "L2", name: "Upper", elevationMm: 3000 } });
      const stale = await send("approve", JSON.stringify({ reviewId: first.body.reviewId, approved: true }));
      const fresh = await send("review", form(good));
      const store = openPinnedDrawingFiles(dir);
      const { receipt } = await store.loadPinnedDrawing(fresh.body.details.find((d) => d.source.format === "pdf").receiptId);
      const zero = { x: 0, y: 0, z: 0 };
      const sharedZero = { eastWest: 0, northSouth: 0, elevation: 0 };
      const accepted = acceptDrawingCoordinates(receipt, {
        frame: { modelId: "local-test", levelId: "L1" }, site: { basePoint: zero, basePointShared: sharedZero, trueNorthDeg: 0, verticalDatum: "Local" },
        sourceOrigin: { x: 15, y: 26, z: 0 }, modelOriginMm: zero, rotationDeg: 0, sourceUnit: "pdf-point", realPerPaper: 72,
        tolerance: { value: 1, unit: "mm" }, controlPoints: [
          { id: "Control 1", source: { x: 15, y: 26, z: 0 }, expectedSharedMm: sharedZero },
          { id: "Control 2", source: { x: 115, y: 26, z: 0 }, expectedSharedMm: { ...sharedZero, eastWest: 2540 } },
        ],
      }, "Local drawing reviewer");
      await store.saveCoordinates(accepted);
      const pageUrl = base + "/api/bim/pinned-drawings/page?ref=" + encodeURIComponent(receipt.id + "/" + accepted.id);
      const stagedPage = await fetch(pageUrl).then(async (r) => ({ status: r.status, body: await r.json() }));
      const landed = await send("approve", JSON.stringify({ reviewId: fresh.body.reviewId, approved: true }));
      const repeated = await send("approve", JSON.stringify({ reviewId: fresh.body.reviewId, approved: true }));
      const head = await main.head();
      const placed = Object.values(head.elements).filter((el) => el.kind === "drawing_underlay");
      const pdfUnderlay = placed.find((el) => el.source.format === "pdf");
      const page = await fetch(base + "/api/bim/pinned-drawings/page?ref=" + encodeURIComponent(pdfUnderlay.source.ref)).then((r) => r.json());
      const lines = await fetch(base + page.lineworkUrl).then((r) => r.json());
      const dxfUnderlay = placed.find((el) => el.source.format === "dxf");
      const dxfPage = await fetch(base + "/api/bim/pinned-drawings/page?ref=" + encodeURIComponent(dxfUnderlay.source.ref)).then((r) => r.json());
      const dxfSvg = await fetch(base + dxfPage.imageUrl).then((r) => r.text());
      const dxfLines = await fetch(base + dxfPage.lineworkUrl).then((r) => r.json());
      console.log(JSON.stringify({ refused, no, stale, stagedRevision, stagedPage, landed, repeated, revision: head.revision, placed, page, lines, dxfPage, dxfSvg, dxfLines }));
    } finally {
      await new Promise((resolve) => http.close(resolve));
      for (const name of await readdir(dir)) await unlink(path.join(dir, name));
      await rmdir(dir);
    }
  `;
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], {
    cwd: path.resolve(__dirname, "../../.."), input: specimen().toString("base64"), encoding: "utf8", timeout: 45_000,
  });
  const result = JSON.parse(stdout.trim().split("\n").at(-1)!);
  expect(result.refused).toMatchObject({ status: 200, body: { reviewId: null } });
  expect(result.no).toMatchObject({ status: 422, body: { error: expect.stringContaining("Explicitly approve") } });
  expect(result.stale).toMatchObject({ status: 422, body: { error: expect.stringContaining("changed after review") } });
  expect(result.stagedPage).toMatchObject({ status: 422, body: { error: expect.stringContaining("placed, reviewed drawing") } });
  expect(result.landed.status).toBe(200);
  expect(result.repeated).toEqual(result.landed);
  expect(result.revision).toBe(result.stagedRevision + 2);
  expect(result.placed).toEqual([
    expect.objectContaining({ source: expect.objectContaining({ format: "dxf", ref: expect.stringMatching(/^drawing:.*\/drawing-setup:/) }), calibration: expect.objectContaining({ mmPerUnit: 1 }) }),
    expect.objectContaining({ source: expect.objectContaining({ format: "pdf", ref: expect.stringMatching(/^drawing:.*\/drawing-setup:/) }), calibration: expect.objectContaining({ mmPerUnit: 25.4 }) }),
  ]);
  expect(result.page).toMatchObject({ page: 2, format: "pdf" });
  expect(result.lines).toEqual({ segments: [[15, 26, 115, 26]] });
  expect(result.dxfPage).toMatchObject({ format: "dxf", width: 2580, height: 21, sourceBottomLeft: { x: -40, y: -20 } });
  expect(result.dxfLines).toEqual({ segments: [[-40, -20, 2540, 0]] });
  expect(result.dxfSvg).toContain('viewBox="0 0 2580 21"');
  expect(result.dxfSvg).toContain("M0 21 L2580 1");
}, 50_000);

test("pins actual PDF bytes and reads the requested page with the installed PDF.js", () => {
  // PDF.js ships as ESM. Run the same loader the host uses instead of a Jest mock.
  const script = `
    import { readFileSync } from "node:fs";
    import { mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
    import os from "node:os";
    import path from "node:path";
    import { openPinnedDrawingFiles } from "./packages/bim-devserver/src/pinned-drawing-files.ts";
    import { readStraightPdfPage } from "./packages/bim-devserver/src/pinned-drawing-pdf.ts";
    import { intakeDrawing, drawingBytesMatch, drawingReceiptMatches } from "./packages/bim-kernel/src/coordination/drawing-intake.ts";
    import { acceptDrawingCoordinates, normalizeDrawingFeatures, restoreDrawingCoordinates } from "./packages/bim-kernel/src/coordination/coordinate-setup.ts";
    const bytes = Buffer.from(readFileSync(0, "utf8"), "base64");
    const dir = await mkdtemp(path.join(os.tmpdir(), "mutiny-pinned-cad-"));
    try {
    const files = openPinnedDrawingFiles(dir);
    const input = { bytes, page: 2, readPdfPage: readStraightPdfPage,
      source: { key: "A201", revision: "02", discipline: "architecture", name: "Synthetic overlay", status: "current", format: "pdf" }
    };
    const [receipt, duplicate] = await Promise.all([intakeDrawing(input, files), intakeDrawing(input, files)]);
    if (duplicate.id !== receipt.id) throw new Error("Retry did not keep the same ID");
    const a = { x: 15, y: 26, z: 0 }, b = { x: 115, y: 26, z: 0 };
    const accepted = acceptDrawingCoordinates(receipt, {
      frame: { modelId: "pdf-study", levelId: "L1" }, sourceUnit: "pdf-point", realPerPaper: 72 / 25.4, sourceOrigin: a,
      modelOriginMm: { x: 700, y: 500, z: 3000 }, rotationDeg: 0,
      site: { basePoint: { x: 0, y: 0, z: 0 }, basePointShared: { eastWest: 10000, northSouth: 10000, elevation: 0 }, trueNorthDeg: 0, verticalDatum: "Local" },
      controlPoints: [{ id: "A", source: a, expectedSharedMm: { eastWest: 10700, northSouth: 10500, elevation: 3000 } },
        { id: "B", source: b, expectedSharedMm: { eastWest: 10800, northSouth: 10500, elevation: 3000 } }], tolerance: { value: 0.1, unit: "mm" },
    }, "synthetic-reviewer");
    await files.saveCoordinates(accepted);
    const reopened = openPinnedDrawingFiles(dir);
    const artifact = await reopened.loadPinnedDrawing(receipt.id);
    const restored = restoreDrawingCoordinates(artifact.receipt, await reopened.loadCoordinates(accepted.id));
    const saved = drawingReceiptMatches(artifact.receipt) && drawingBytesMatch(artifact.receipt, artifact.bytes) && Buffer.compare(bytes, artifact.bytes) === 0;
    const entries = (await readdir(dir)).length;
    console.log(JSON.stringify({ saved, entries, receipt: artifact.receipt, normalized: normalizeDrawingFeatures(artifact.receipt, restored) }));
    } finally {
      for (const name of await readdir(dir)) await unlink(path.join(dir, name));
      await rmdir(dir);
    }
  `;
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], {
    cwd: path.resolve(__dirname, "../../.."), input: specimen().toString("base64"), encoding: "utf8", timeout: 30_000,
  });
  const result = JSON.parse(stdout.trim().split("\n").at(-1)!);
  expect(result).toMatchObject({
    saved: true, entries: 2, receipt: { source: { page: 2, units: "pdf-point" }, geometry: "linework" },
    normalized: { features: [{ localKey: "pdf:2:1", points: [{ x: 700, y: 500, z: 3000 }, { x: 800, y: 500, z: 3000 }] }] },
  });
  expect(result.receipt.features).toEqual([expect.objectContaining({ points: [{ x: 15, y: 26, z: 0 }, { x: 115, y: 26, z: 0 }] })]);
}, 35_000);
