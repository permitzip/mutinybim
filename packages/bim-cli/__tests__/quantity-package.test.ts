/** @jest-environment node */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, type ModelState } from "@permitzip/bim-kernel";
import { runExample } from "@permitzip/bim-mcp/examples";
import { runMutiny, type MutinyIo } from "../src/cli";
import { modelFileText } from "../src/model-file";
import { makeQuantityPackage } from "../src/quantity-package";
import { staticWorkbook } from "../src/workbook";

const repoRoot = path.resolve(__dirname, "../../..");
const args = [
  "export", "quantities", "model.json", "--sheet", "Q-101", "--schedule", "lower-wall-quantities",
  "--revision", "1", "--out", "handoff.zip", "--json",
];
let model: ModelState;
const options = { sheet: "Q-101", viewId: "lower-wall-quantities", revision: 1 };
const required = (files: Record<string, Uint8Array>, name: string) => {
  const found = files[name];
  if (!found) throw new Error(`Missing ${name}`);
  return found;
};
const json = (files: Record<string, Uint8Array>, name: string) => JSON.parse(strFromU8(required(files, name)));

async function cli(extra: Partial<MutinyIo> = {}, argv = args) {
  const source = new TextEncoder().encode(modelFileText(model));
  const files = new Map<string, Uint8Array>([["model.json", source]]);
  const output: string[] = [];
  const errors: string[] = [];
  const code = await runMutiny(argv, {
    repoRoot, readFile: async () => source, readFileIfExists: async (name) => files.get(name) ?? null,
    writeFile: async () => { throw new Error("Quantity export must not replace files."); },
    writeNewFile: async (name, bytes) => {
      if (files.has(name)) return false;
      files.set(name, bytes);
      return true;
    },
    stdout: (line) => output.push(line), stderr: (line) => errors.push(line), ...extra,
  });
  return { code, files, output, errors, source };
}

beforeAll(async () => {
  installFirstPartyAddOns();
  const source = await readFile(path.join(__dirname, "fixtures/quantity-package.ts"), "utf8");
  model = (await runExample(source, { repoRoot, modelId: "wall-handoff" })).model;
}, 120_000);

test("one saved model yields a placed schedule, exact native units and evidence for each artifact", async () => {
  const result = await cli();
  expect(result.errors).toEqual([]);
  expect(result.code).toBe(0);
  expect(result.files.get("model.json")).toEqual(result.source);
  const zip = result.files.get("handoff.zip");
  if (!zip) throw new Error("No package");
  const files = unzipSync(zip);
  expect(Object.keys(files).sort()).toEqual(["drawing.pdf", "quantities.xlsx", "receipt.json", "report.json"]);
  const receipt = json(files, "receipt.json");
  const report = json(files, "report.json");
  expect(receipt.identity).toEqual(report.identity);
  expect(receipt.identity).toMatchObject({ modelId: "wall-handoff", revision: 1, snapshotSha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  for (const artifact of receipt.outputs) {
    const bytes = required(files, artifact.name);
    expect(artifact.length).toBe(bytes.length);
    expect(artifact.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
  }
  expect(report.scope).toMatchObject({
    sheetNumber: "Q-101", measuredElementIds: [expect.stringMatching(/^wall-/)], scheduledButUnmeasuredIds: [],
    measuredElementsOutsideSchedule: 2, referenceMeasurementsExcluded: 1,
  });
  expect(report.lines).toHaveLength(2);
  expect(report.lines[0]).toMatchObject({ measure: "qto.area_net", unit: "m2" });
  expect(report.lines[0].value).toBeCloseTo(5.432 * 3 - 0.9 * 2.1, 8);
  expect(report.lines[1]).toMatchObject({ measure: "qto.length", unit: "m", value: 5.432 });
  expect(report.printedSchedule.cells[2]).toEqual(["GRAND TOTAL", "5.432 m", "14.406 m²"]);
  const book = unzipSync(required(files, "quantities.xlsx"));
  expect(strFromU8(required(book, "xl/worksheets/sheet2.xml"))).toContain("14.406 m²");
  expect(strFromU8(required(book, "xl/worksheets/sheet3.xml"))).toContain("<v>5.432</v>");
  const pdf = await PDFDocument.load(required(files, "drawing.pdf"));
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getKeywords()).toContain(receipt.identity.snapshotSha256);
  expect((await makeQuantityPackage(model, options)).bytes).toEqual(zip);
}, 60_000);

test("does not reserve an output for an outdated snapshot, wrong sheet, or late output collision", async () => {
  for (const [argv, message] of [
    [args.map((item) => item === "1" ? "2" : item), "not requested revision 2"],
    [[...args, "--snapshot-sha256", "0".repeat(64)], "do not match the requested snapshot hash"],
    [args.map((item) => item === "lower-wall-quantities" ? "not-placed" : item), "placed exactly once"],
  ] as const) {
    const result = await cli({}, [...argv]);
    expect(result.code).toBe(1);
    expect(result.errors.join(" ")).toContain(message);
    expect(result.files.has("handoff.zip")).toBe(false);
  }
  const collision = await cli({ writeNewFile: async () => false });
  expect(collision.code).toBe(1);
  expect(collision.errors.join(" ")).toContain("already there");
});

test("the old snapshot hash refuses an amended model even at the same revision", async () => {
  const old = await makeQuantityPackage(model, options);
  const wall = Object.values(model.elements).find((element) => element.kind === "wall" && element.end.x === 5432);
  if (wall?.kind !== "wall") throw new Error("Missing measured wall");
  const revised = { ...model, elements: { ...model.elements, [wall.id]: { ...wall, end: { ...wall.end, x: 6123 } } } };
  await expect(makeQuantityPackage(revised, { ...options, snapshotSha256: old.receipt.identity.snapshotSha256 })).rejects.toThrow("snapshot hash");
  const next = await makeQuantityPackage({ ...revised, revision: asRevision(2) }, { ...options, revision: 2 });
  const nextReport = json(unzipSync(next.bytes), "report.json");
  expect(nextReport.lines[1].value).toBeCloseTo(6.123, 8);
  expect(next.receipt.identity).toMatchObject({ revision: 2 });
  expect(next.receipt.identity.snapshotSha256).not.toEqual(old.receipt.identity.snapshotSha256);
  expect(json(unzipSync(old.bytes), "report.json").lines[1].value).toBe(5.432);
});

test("formula-like or XML-looking drawing data stays in text cells", () => {
  const xlsx = staticWorkbook([{ name: "Text", cells: [["=1+1", '<>&"\'', "_xABCD_"], [1]] }]);
  const sheet = strFromU8(required(unzipSync(xlsx), "xl/worksheets/sheet1.xml"));
  expect(sheet).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1');
  expect(sheet).toContain("&lt;&gt;&amp;&quot;&apos;");
  expect(sheet).toContain("_x005F_xABCD_");
  expect(sheet).not.toContain("<f>");
});

test("a cold process can read takeoff fields after first-party class installation", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import { fieldProviderRegistry, qtoFieldProvider } from "@permitzip/bim-kernel";
    import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
    // Warm the kernel-only field cache before the host installs its classes.
    qtoFieldProvider();
    installFirstPartyAddOns();
    if (fieldProviderRegistry().field("arch.wall", "qto.area_net")?.unit !== "m2") process.exit(1);
  `], { cwd: repoRoot, encoding: "utf8", timeout: 45_000 });
  expect(result.error).toBeUndefined();
  expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" });
}, 60_000);
