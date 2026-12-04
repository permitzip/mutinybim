/** @jest-environment node */
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { artifactExpectations, checkArtifacts, collectArtifacts } from "../artifacts";
import { checkRun } from "../check-run";
import { diffFingerprints, fingerprintModel } from "../fingerprint";
import { parseRequestSet } from "../plan";

/** A minimal archive writer independent of the bench workbook reader. */
function packageBytes(parts: Readonly<Record<string, string>>): Buffer {
  const body: Buffer[] = [], catalog: Buffer[] = [];
  let offset = 0;
  for (const [location, xml] of Object.entries(parts)) {
    const name = Buffer.from(location), data = Buffer.from(xml), crc = crc32(data);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    offset += local.length + name.length + data.length;
    body.push(local, name, data); catalog.push(central, name);
  }
  const central = Buffer.concat(catalog), end = Buffer.alloc(22), count = Object.keys(parts).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, central, end]);
}

const workbook = {
  "[Content_Types].xml": '<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
  "xl/workbook.xml": '<workbook xmlns:r="urn:test"><sheets><sheet name="Quantities" sheetId="1" r:id="rId1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="schemas/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1"><v>17</v></c></row></sheetData></worksheet>',
};
const DXF = [0, "SECTION", 2, "ENTITIES", 0, "LINE", 10, 0, 20, 0, 11, 1000, 21, 1000, 0, "ENDSEC", 0, "EOF", ""].join("\n");
const IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');
FILE_NAME('synthetic.ifc','2026-12-01T00:00:00',('Sample'),('sample'),'','MutinyBench','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((12.,24.,50.));
ENDSEC;
END-ISO-10303-21;
`;

const expected = artifactExpectations([
  { from: "workspace", path: "framing.ifc", format: "ifc", proof: { schema: "IFC4", entities: { IFCCARTESIANPOINT: 1 } } },
  { from: "mutinybim-files", path: "release/sheets.pdf", format: "pdf", proof: { pages: 2 } },
  { from: "workspace", path: "overlay.dxf", format: "dxf", proof: { entities: { LINE: 1 } } },
  { from: "workspace", path: "quantity.xlsx", format: "xlsx", proof: { sheets: 1 } },
]);

test("pins separately reopened IFC, PDF, DXF and workbook artifacts to the run's completion", async () => {
  const temp = mkdtempSync(path.join(tmpdir(), "mutinybench-artifact-")), ws = path.join(temp, "workspace"), release = path.join(temp, "mutinybim-files", "release");
  try {
    mkdirSync(ws); mkdirSync(release, { recursive: true });
    const pdf = await PDFDocument.create(); pdf.addPage(); pdf.addPage();
    writeFileSync(path.join(release, "sheets.pdf"), await pdf.save());
    writeFileSync(path.join(ws, "framing.ifc"), IFC);
    writeFileSync(path.join(ws, "overlay.dxf"), DXF);
    writeFileSync(path.join(ws, "quantity.xlsx"), packageBytes(workbook));
    const evidence = await collectArtifacts(temp, expected);
    expect(evidence.map(({ problem }) => problem)).toEqual([null, null, null, null]);
    expect(evidence.map(({ sha256 }) => sha256)).toEqual(Array(4).fill(expect.stringMatching(/^sha256:[a-f0-9]{64}$/u)));
    expect(checkArtifacts(temp, expected, evidence).map(({ status }) => status)).toEqual(["pass", "pass", "pass", "pass"]);
    const wrong = artifactExpectations([{ ...expected[0], proof: { schema: "IFC4X3_ADD2" } }, { ...expected[1], proof: { pages: 3 } }]);
    expect(checkArtifacts(temp, wrong, evidence).map(({ status }) => status)).toEqual(["fail", "fail"]);
    writeFileSync(path.join(ws, "overlay.dxf"), DXF.replace("1000", "3000"));
    expect(checkArtifacts(temp, expected, evidence)[2]).toMatchObject({ status: "fail", reason: expect.stringContaining("captured at run completion") });
    expect(checkArtifacts(temp, expected).map(({ status }) => status)).toEqual(Array(4).fill("unchecked"));
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test("misses no-op, bogus extension, and wrong workbook relationships without taking an artifact from outside the run", async () => {
  const temp = mkdtempSync(path.join(tmpdir(), "mutinybench-artifact-negative-")), ws = path.join(temp, "workspace");
  try {
    mkdirSync(ws);
    const missing = await collectArtifacts(temp, expected);
    expect(checkArtifacts(temp, expected, missing).every(({ status }) => status === "fail")).toBe(true);
    writeFileSync(path.join(ws, "quantity.xlsx"), packageBytes({ ...workbook, "xl/_rels/workbook.xml.rels": "<Relationships/>" }));
    writeFileSync(path.join(ws, "framing.ifc"), JSON.stringify({ claimed: "IFC complete" }));
    const broken = await collectArtifacts(temp, expected);
    expect(broken[0]?.facts).toBeNull();
    expect(broken[3]?.facts).toBeNull();
    if (process.platform !== "win32") {
      const outside = path.join(temp, "elsewhere.dxf"); writeFileSync(outside, DXF);
      symlinkSync(outside, path.join(ws, "overlay.dxf"));
      expect((await collectArtifacts(temp, [expected[2]!]))[0]).toMatchObject({ bytes: null, facts: null });
    }
    expect(() => parseRequestSet(JSON.stringify({ id: "sample", model: "empty", task: "test", request: "x", artifact_expectations: [
      { from: "workspace", path: "../private.ifc", format: "ifc" },
    ] }))).toThrow("invalid artifact expectations");
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test("requires both the selected artifact and the complete unchanged model when requested", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mutinybench-artifact-case-"));
  const workspace = path.join(dir, "workspace");
  const request = { id: "OUT-01", model: "empty", artifact_expectations: [expected[2]], require_unchanged_model: true };
  const before = fingerprintModel({ revision: 1, elements: {}, settings: { name: "original" } });
  const changed = fingerprintModel({ revision: 1, elements: {}, settings: { name: "edited" } });
  const savedAgain = fingerprintModel({ revision: 2, elements: {}, settings: { name: "original" } });
  try {
    mkdirSync(workspace);
    writeFileSync(path.join(workspace, "overlay.dxf"), DXF);
    const captured = await collectArtifacts(dir, artifactExpectations(request.artifact_expectations));
    const run = (after: typeof before | null, artifacts: typeof captured | undefined) => {
      writeFileSync(path.join(dir, "summary.json"), JSON.stringify({
        run_id: "artifact-case", request_id: request.id, rep: 1, request, attribution: "agent", reply: { text: "" }, artifacts,
        model: { before_fp: before.model_fp, after_fp: after?.model_fp ?? "", diff: after ? diffFingerprints(before, after) : null },
      }));
      return checkRun(dir, dir, { requests: [request], requestsLabel: null });
    };
    expect(run(before, captured)?.verdict).toBe("pass");
    expect(run(changed, captured)?.verdict).toBe("fail");
    expect(run(savedAgain, captured)?.verdict).toBe("fail");
    expect(run(null, captured)?.verdict).toBe("unchecked");
    expect(run(before, undefined)?.verdict).toBe("unchecked");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
