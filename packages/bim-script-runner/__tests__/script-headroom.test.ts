/**
 * @jest-environment node
 *
 * The sealed conformance suite runs part scripts under a 128 MB heap cap
 * (`container-sealed.test.ts`). Before lazy namespace loading, eager
 * initialization of every trade namespace, host-only `sliceModel` pack
 * imports, and IFC/CAD export writers consumed ~117 MB before the ready
 * signal, leaving no headroom for `output_cap`.
 *
 * This regression test pins the startup retained heap well below 128 MB and
 * verifies that lazy loading still enforces ctx-first namespace guards and
 * registers the IFC and CAD export writers when used.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, type ModelState } from "@permitzip/bim-kernel";
import { CONFORMANCE_PROBES, SLICE_FORMAT, sliceModel, type ModelSlice } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { buildScriptRunner } from "../src/build";
import { childEnv, childNodeArgs, SCRIPT_RUNNER_CAPS } from "../src/protocol";

/** Startup retained heap after full GC (~67 MB on Node 22). Eagerly loading one heavy trade pack pushes this past 100 MB. */
const MOST_USED_AT_START_MB = 85;
const REPO_ROOT = resolve(__dirname, "../../..");
const EMPTY: ModelSlice = {
  format: SLICE_FORMAT,
  version: 1,
  modelId: "none",
  revision: 0,
  reads: {},
  selection: [],
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
  features: [],
};

const MEASURE = `
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (text, ...rest) => {
  if (String(text).startsWith('{"ready"')) { gc(); gc(); process.stderr.write("used " + process.memoryUsage().heapUsed); }
  return write(text, ...rest);
};
`;

describe("script child startup headroom and lazy kit namespaces", () => {
  let dir = "";
  let libDir = "";
  let child = "";

  beforeAll(async () => {
    installFirstPartyAddOns();
    dir = realpathSync(mkdtempSync(join(tmpdir(), "script-headroom-")));
    libDir = join(dir, "lib");
    ({ child } = await buildScriptRunner(libDir, REPO_ROOT, { optInAddOns: [] }));
  }, 120_000);

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("starts a script child with room to work under the 128 MB conformance cap", () => {
    const measure = join(dir, "measure.cjs");
    writeFileSync(measure, MEASURE);
    const result = spawnSync(
      process.execPath,
      ["--expose-gc", `--allow-fs-read=${measure}`, "--require", measure, ...childNodeArgs(SCRIPT_RUNNER_CAPS, child)],
      { env: childEnv(), encoding: "utf8", input: "" },
    );
    const usedMb = Number(/used (\d+)/.exec(result.stderr)?.[1]) / 1048576;
    expect(usedMb).toBeGreaterThan(0);
    if (usedMb > MOST_USED_AT_START_MB) {
      throw new Error(
        `Script child starts with ${usedMb.toFixed(1)} MB in use before any script runs, over the ${MOST_USED_AT_START_MB} MB budget. ` +
        `Check for a new eager import of a trade pack or kit namespace from child.ts, slice.ts, or context.ts.`,
      );
    }
  }, 60_000);

  it("hits cap_output rather than cap_memory under a 128 MB cap", async () => {
    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, outDir: libDir, limits: { memoryMb: 128, wallMs: 5_000, outputBytes: 256 * 1024 } });
    try {
      const result = await runner.run({ source: CONFORMANCE_PROBES.output, scriptHash: `sha256:${"0".repeat(64)}`, values: { bytes: 256 * 1024 }, slice: EMPTY });
      expect(result).toMatchObject({ ok: false, code: "cap_output" });
    } finally {
      runner.dispose();
    }
  }, 60_000);

  it("still enforces ctx-first namespace guards when a namespace loads lazily", async () => {
    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, outDir: libDir, limits: { memoryMb: 128, wallMs: 5_000, outputBytes: 256 * 1024 } });
    try {
      const source = [
        'import { defineScript, building } from "@permitzip/bim-script";',
        'export default defineScript({ kind: "part", reads: {}, parameters: {}, run() { building.grid({ axes: [] } as never); } });',
      ].join("\n");
      const result = await runner.run({ source, scriptHash: `sha256:${"1".repeat(64)}`, values: {}, slice: EMPTY });
      expect(result).toMatchObject({ ok: false, code: "script_error" });
      expect(!result.ok && result.message).toContain("building.grid(ctx, spec): the first argument must be the script context (ctx)");

      // Callable namespaces like `rendering` (`typeof === "function"`) must also be guarded on lazy access.
      const callableSource = [
        'import { defineScript, rendering } from "@permitzip/bim-script";',
        'export default defineScript({ kind: "part", reads: {}, parameters: {}, run() { (rendering.materials as unknown as () => unknown[])(); } });',
      ].join("\n");
      const callableResult = await runner.run({ source: callableSource, scriptHash: `sha256:${"3".repeat(64)}`, values: {}, slice: EMPTY });
      expect(callableResult).toMatchObject({ ok: false, code: "script_error" });
      expect(!callableResult.ok && callableResult.message).toContain("rendering.materials(ctx, filter): the first argument must be the script context (ctx)");
    } finally {
      runner.dispose();
    }
  }, 60_000);

  it("registers IFC and CAD export writers lazily when scripts call exportReport", async () => {
    let model: ModelState = { modelId: "lazy-export-writers", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const made = executeCommand(model, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    if (!made.ok) throw new Error(made.error.message);
    model = made.model;

    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, outDir: libDir, limits: { memoryMb: 512, wallMs: 15_000, outputBytes: 2 * 1024 * 1024 } });
    try {
      const source = [
        'import { defineScript, ifc, documents } from "@permitzip/bim-script";',
        'export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {',
        "  const ifcReport = ifc.exportReport(ctx);",
        '  const dxfReport = documents.exportReport(ctx, { format: "dxf", scope: "model" });',
        '  ctx.report("exports", { schema: ifcReport.schema, target: dxfReport.target });',
        "} });",
      ].join("\n");
      const result = await runner.run({ source, scriptHash: `sha256:${"2".repeat(64)}`, values: {}, slice: sliceModel(model, { all: true }) });
      expect(result).toMatchObject({ ok: true });
      const report = result.ok ? (result.output as { report?: { value?: unknown }[] }).report?.[0]?.value : null;
      expect(report).toEqual({ schema: "IFC4X3_ADD2", target: "dxf" });
    } finally {
      runner.dispose();
    }
  }, 60_000);
});
