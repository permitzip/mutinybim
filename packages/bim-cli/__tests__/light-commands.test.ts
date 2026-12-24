/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PDFDocument } from "pdf-lib";

const BIN = resolve("packages/bim-cli/bin/mutiny.mjs");
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** What only model commands need. Any one of these takes seconds to load on a busy machine. */
const HEAVY = ["/bim-kernel/src/index.ts", "/bim-first-party/", "/bim-mcp/", "/bim-mcp-packs/src/index.ts", "/bim-script/src/index.ts",
  "/bim-lint/src/index.ts", "/bim-sheets/src/index.ts", "/bim-ifc/", "/bim-sync/", "/bim-editor/", "/@modelcontextprotocol/"];

const moduleUrl = (source: string) => "data:text/javascript," + encodeURIComponent(source);
const loader = moduleUrl(`
  export function load(name, context, next) {
    const heavy = ${JSON.stringify(HEAVY)}.find((part) => name.includes(part));
    if (heavy) throw new Error("Loaded " + heavy);
    return next(name, context);
  }
`);
const preload = moduleUrl(`import { register } from "node:module"; register(${JSON.stringify(loader)});`);

/** Runs the real command. It fails if it reaches a heavy module. */
function mutiny(...args: string[]) {
  const run = spawnSync(process.execPath, ["--import", preload, BIN, ...args], { encoding: "utf8", timeout: 20_000 });
  expect(run.error).toBeUndefined();
  return { exit: run.status, stdout: run.stdout, stderr: run.stderr };
}

it.each([
  { args: ["help"], exit: 0, stdout: /^usage: mutiny <command>[^]*--ruleset default\|coordination\|documents\|issue/ },
  { args: [], exit: 2, stderr: /^usage: mutiny <command>/ },
  { args: ["version"], exit: 2, stderr: /^There is no command "version"\.\n\nusage: mutiny/ },
  { args: ["examples"], exit: 0, stdout: /small-office/ },
  { args: ["template", "help"], exit: 0, stdout: /^mutiny template/ },
  { args: ["variants", "help"], exit: 0, stdout: /^mutiny variants pin/ },
  { args: ["intake", "help"], exit: 0, stdout: /^mutiny intake/ },
  { args: ["schedule", "gantt"], exit: 1, stderr: /^Usage: mutiny schedule gantt/ },
  { args: ["auth", "nothing"], exit: 2, stderr: /^Use auth login, status, token or logout\.\n$/ },
  { args: ["plot-receipt"], exit: 2, stderr: /^Use mutiny plot-receipt/ },
])("mutiny $args answers without loading the model code", ({ args, exit, stdout = /^$/, stderr = /^$/ }) => {
  const run = mutiny(...args);
  expect(run.stderr).toMatch(stderr);
  expect(run.stdout).toMatch(stdout);
  expect(run.exit).toBe(exit);
});

it("reviews received files without loading the model code", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mutiny-light-"));
  const at = (name: string) => join(dir, name);
  const json = async (name: string, value: unknown) => { await writeFile(at(name), JSON.stringify(value)); return at(name); };

  const doc = await PDFDocument.create();
  doc.addPage([600, 300]).drawText("P-SYN-125", { x: 360, y: 150, size: 9 });
  const pdf = await doc.save();
  await writeFile(at("author.pdf"), pdf);
  const plot = mutiny("plot-receipt", at("author.pdf"), "--json", "--expect", await json("plot.json", {
    page: 1, sheetNumber: "A-124", paper: { widthMm: 841, heightMm: 594 }, paperToleranceMm: 1,
    titleBlock: { region: { left: 0.6, top: 0.7, right: 1, bottom: 1 }, numberText: "A-124", titleText: "SYNTHETIC PLAN", revisionText: "REV R2" },
    scale: { denominator: 100, modelDistanceMm: 10000, firstLabel: "A", secondLabel: "B", toleranceMm: 0.5 },
  }));
  expect(plot.stderr).toBe("");
  expect(JSON.parse(plot.stdout)).toMatchObject({ schema: "external-plot-receipt/v1", assessment: { status: "needs_review" } });

  const title = mutiny("title-block-review", at("author.pdf"), "--json", "--expect", await json("title.json", {
    profile: { status: "reviewed", source: { id: "basis", digest: `sha256:${sha256("basis")}` }, projectName: "Synthetic review",
      projectNumber: { kind: "project_number", value: "P-SYN-125" }, contractNumber: { kind: "contract_number", value: "AG-SYN-462" },
      disciplines: [{ discipline: "general", signatures: [{ field: "engineer_name", expectation: "not_applicable", reason: "Synthetic cover." }] }] },
    discipline: "general", pdf: { id: "received", origin: "received_pdf", digest: `sha256:${sha256(pdf)}`, page: 1 },
    regions: [{ field: "project_number", region: { left: 0.58, top: 0.4, right: 0.99, bottom: 0.6 } }],
  }));
  expect(title.stderr).toBe("");
  expect(JSON.parse(title.stdout)).toMatchObject({ status: "needs_review", fields: expect.arrayContaining([{ field: "project_number", status: "match" }]) });

  for (const folder of ["mount", "private"]) await mkdir(at(folder));
  await writeFile(at("mount/identity.txt"), "identity");
  await writeFile(at("mount/note.txt"), "note");
  const source = mutiny("source", "health", await json("manifest.json", { projectId: "test-project", store: "private", requests: [],
    mounts: [{ id: "survey", sentinel: { path: "identity.txt", sha256: sha256("identity") }, candidates: [{ id: "only", root: "mount" }],
      files: [{ id: "note", path: "note.txt", sha256: sha256("note") }] }] }));
  expect(source.stderr).toBe("");
  expect(JSON.parse(source.stdout)).toMatchObject({ status: "source-health", mounts: [{ id: "survey", candidateId: "only" }] });

  const board = mutiny("intake", "board", await json("inventory.json", { project: "Synthetic workspace", inventory: [], confirmations: [], requirements: [] }));
  expect(board).toMatchObject({ exit: 0, stderr: "" });

  // The guard itself: a model command does reach the model code.
  expect(mutiny("info", at("missing.model.json"))).toMatchObject({ exit: 1, stderr: expect.stringContaining("Loaded /bim-") });
});

it("leaves whole compiled files for the next run", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mutiny-compiled-"));
  const run = spawnSync(process.execPath, [BIN, "intake", "help"], { encoding: "utf8", timeout: 20_000, env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir } });
  expect(run.status).toBe(0);
  const files = (await readdir(dir, { recursive: true })).filter((name) => /\d+-[\da-f]{40}$/.test(name));
  expect(files.length).toBeGreaterThan(5);
  const empty = [];
  for (const name of files) if ((await stat(join(dir, name))).size === 0) empty.push(name);
  expect(empty).toEqual([]);
});
