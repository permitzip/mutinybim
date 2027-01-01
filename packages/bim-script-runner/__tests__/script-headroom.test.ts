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
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FIRST_PARTY_ADDONS, installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, type ModelState } from "@permitzip/bim-kernel";
import { modelStatePackSet } from "@permitzip/bim-kernel/packs";
import * as hostKit from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { childEnv, childNodeArgs, SCRIPT_CHILD_FILE, SCRIPT_RUNNER_CAPS } from "../src/protocol";
import { requestFileFor, RUNNER_RESULT_SCHEMA, toScriptRunResult } from "../src/result";
import { superviseRun } from "../src/supervisor";

const EXPORT_LIMITS = { memoryMb: 512, wallMs: 15_000, outputBytes: 2 * 1024 * 1024 };

/** Startup retained heap after full GC (~60 MB on Node 22). Eagerly loading one heavy trade pack pushes this past 100 MB. */
const MOST_USED_AT_START_MB = 85;
/** Memory outside the heap then (~40 MB): the program's text, once. Keeping the file it was read from adds 50 MB. */
const MOST_OUTSIDE_HEAP_AT_START_MB = 60;
/** Retained heap when a script starts, with every first-party add-on loaded (~140 MB). Keeping the request's text adds 30 MB. */
const MOST_USED_BEFORE_SCRIPT_MB = 160;
const { CONFORMANCE_PROBES, SLICE_FORMAT, sliceModel } = hostKit;
// The host builds the reference catalog. Execution children have always
// omitted these lookup-only exports while retaining the rest of the kit.
const HOST_ONLY = new Set([
  "COMPACT_NAMESPACE_THRESHOLD", "REFERENCE_TOPIC_LIMIT", "annualEpwAndScenariosRecipe", "commandFields",
  "connectorEndTypesByDomain", "connectorEndTypesRecipe", "envelopeAndEnergyPlusRecipe", "formatKitNamespaceLine",
  "jsonSchemaToTs", "kitDeclarations", "kitNamespaceCatalog", "kitOptions", "lockableCategoriesRecipe",
  "modularHvacSchematicsRecipe", "nearCommandNames", "nearNamespaceNames", "nearTopicNames",
  "performanceCurvesAndSectionsRecipe", "queryKitNamespace", "referenceMarkdown", "scriptAddOnReads", "systemKindsRecipe",
  "INLINE_SCRIPT_HELP", "KEPT_SCRIPT_HOURS", "SCRIPT_RULES", "SEARCH_TYPES_LIMIT", "SENDING_SCRIPTS",
  "TOPIC_TYPES_LIMIT", "hitTypes", "kitTopic",
]);
const REPO_ROOT = resolve(__dirname, "../../..");
const EMPTY: hostKit.ModelSlice = {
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
const vm = require("node:vm");
const { runInNewContext } = vm;
const write = process.stdout.write.bind(process.stdout);
const note = (when) => {
  gc(); gc();
  const { heapUsed, external } = process.memoryUsage();
  process.stderr.write(when + " " + heapUsed + " " + external + "\\n");
};
process.stdout.write = (text, ...rest) => {
  if (String(text).startsWith('{"ready"')) note("start");
  return write(text, ...rest);
};
vm.runInNewContext = (...args) => { note("script"); return runInNewContext(...args); };
`;

describe("script child startup headroom and lazy kit namespaces", () => {
  let dir = "";
  let child = "";
  let runner: LocalScriptRunner;

  beforeAll(async () => {
    installFirstPartyAddOns();
    dir = realpathSync(mkdtempSync(join(tmpdir(), "script-headroom-")));
    const outDir = join(dir, "lib");
    runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, outDir, optInAddOns: [], limits: { memoryMb: 128, wallMs: 5_000, outputBytes: 256 * 1024 } });
    expect(await runner.availability()).toEqual({ ok: true });
    child = join(outDir, SCRIPT_CHILD_FILE);
  }, 120_000);

  afterAll(() => {
    runner?.dispose();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  // Keep the larger cap when measuring so V8 doesn't discard compiled code
  // at the limit. The output test below uses the real 128 MB cap.
  function measured(program: string, input: string) {
    const measure = join(dir, "measure.cjs");
    writeFileSync(measure, MEASURE);
    const result = spawnSync(
      process.execPath,
      ["--expose-gc", `--allow-fs-read=${measure}`, "--require", measure, ...childNodeArgs(SCRIPT_RUNNER_CAPS, program)],
      { env: childEnv(), encoding: "utf8", input },
    );
    expect(result.status).toBe(0);
    const at = (when: string) => {
      const [, heap, outside] = new RegExp(`${when} (\\d+) (\\d+)`).exec(result.stderr) ?? [];
      return { heapMb: Number(heap) / 1048576, outsideMb: Number(outside) / 1048576 };
    };
    return { start: at("start"), script: at("script"), stdout: result.stdout };
  }

  function assertHeadroom(program: string) {
    const { heapMb: usedMb, outsideMb } = measured(program, "").start;
    expect(outsideMb).toBeLessThan(MOST_OUTSIDE_HEAP_AT_START_MB);
    expect(usedMb).toBeGreaterThan(0);
    if (usedMb > MOST_USED_AT_START_MB) {
      throw new Error(
        `Script child starts with ${usedMb.toFixed(1)} MB in use before any script runs, over the ${MOST_USED_AT_START_MB} MB budget. ` +
        `Check for a new eager import of a trade pack or kit namespace from child.ts, slice.ts, or context.ts.`,
      );
    }
  }

  it("starts a script child with room to work under the 128 MB conformance cap", () => {
    assertHeadroom(child);
  }, 60_000);

  it("sets names only where needed in the program it runs", () => {
    const bundle = readFileSync(`${child}.bundle`, "utf8");
    // Once for each program, and only for Zod's own functions, which got names nothing else has.
    expect(bundle.match(/"name"\)\?\.value===[\w$]+\|\|[\w$]+==="\$zod_unread_runChecks"/g)).toHaveLength(2);
    expect(bundle).toMatch(/,"\$zod_unread_runChecks"\)/);
  });

  it("leaves a run with every first-party add-on room for its model", () => {
    const source = 'import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "report", reads: {}, parameters: {}, run(ctx) { ctx.report("n", { n: 1 }); } });';
    const addOns = FIRST_PARTY_ADDONS.map(({ manifest: { id, version } }) => ({ id, version }));
    // As long as a whole building's request. One character outside Latin-1 makes V8 keep two bytes for each.
    const request = JSON.stringify({ source: `${source} // ″`, scriptHash: "sha256:headroom", values: {}, slice: { ...EMPTY, addOns } }) + " ".repeat(15 * 1024 * 1024);
    const { script, stdout } = measured(child, request);
    expect(stdout).toContain('"ok":true');
    expect(script.heapMb).toBeGreaterThan(0);
    expect(script.heapMb).toBeLessThan(MOST_USED_BEFORE_SCRIPT_MB);
  }, 60_000);

  it("hits cap_output rather than cap_memory under a 128 MB cap", async () => {
    const result = await runner.run({ source: CONFORMANCE_PROBES.output, scriptHash: `sha256:${"0".repeat(64)}`, values: { bytes: 256 * 1024 }, slice: EMPTY });
    expect(result).toMatchObject({ ok: false, code: "cap_output" });
  }, 60_000);

  it.each(["PartBuilder.connector", "PartBuilder.box"])("keeps %s runnable without loading unrelated kit namespaces", async (name) => {
    const source = hostKit.KIT_ENTRIES.find((entry) => entry.name === name)?.example ?? "";
    // Named imports read every getter, even for names the script never uses.
    const names = /^import\s*\{([^}]+)\}/.exec(source)?.[1]?.split(",").map((item) => item.trim()).sort();
    expect(names).toEqual(["defineScript", "parts", "units"]);
    const result = await runner.run({ source, scriptHash: "sha256:part-example-" + name, values: {}, slice: EMPTY });
    expect(result).toMatchObject({ ok: true, output: { kind: "part_types", types: [{ typeId: "acme.box.24" }] } });
  }, 60_000);

  it("still enforces ctx-first namespace guards when a namespace loads lazily", async () => {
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
  }, 60_000);

  describe("from a package root without a packages/ tree", () => {
    let installed: LocalScriptRunner;
    const repoRoot = resolve(__dirname, "..");

    beforeAll(async () => {
      const outDir = join(dir, "installed");
      installed = new LocalScriptRunner({ repoRoot, outDir, optInAddOns: [], limits: EXPORT_LIMITS });
      expect(await installed.availability()).toEqual({ ok: true });
    }, 120_000);

    afterAll(() => installed?.dispose());

    it("keeps the same headroom as the checkout", () => {
      assertHeadroom(join(dir, "installed", SCRIPT_CHILD_FILE));
    }, 60_000);

    it("registers IFC and CAD export writers lazily when scripts call exportReport", async () => {
      await assertExportWriters(installed);
    }, 60_000);
  });

  it("registers IFC and CAD export writers in a checkout", async () => {
    // Reuse the checkout bundle measured above. Limits belong to each
    // fresh child, so exports need no second build or change to the cap tests.
    await assertExportWriters({
      async run(request) {
        const { run } = requestFileFor(request, EXPORT_LIMITS);
        const result = await superviseRun(run, { nodePath: process.execPath, childFile: child, limits: EXPORT_LIMITS });
        return toScriptRunResult(RUNNER_RESULT_SCHEMA.parse(result), () => result.ms, modelStatePackSet(hostKit.sliceAsModel(request.slice)));
      },
    });
  }, 60_000);

  async function assertExportWriters(exporting: Pick<LocalScriptRunner, "run">) {
    let model: ModelState = { modelId: "lazy-export-writers", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const made = executeCommand(model, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    if (!made.ok) throw new Error(made.error.message);
    model = made.model;

    const source = [
      'import * as kit from "@permitzip/bim-script";',
      'import { defineScript, ifc, documents } from "@permitzip/bim-script";',
      'export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {',
      "  const ifcReport = ifc.exportReport(ctx);",
      '  const dxfReport = documents.exportReport(ctx, { format: "dxf", scope: "model" });',
      '  ctx.report("exports", { schema: ifcReport.schema, target: dxfReport.target });',
      '  ctx.report("bindings", { names: Object.keys(kit).sort(), hasDefault: "default" in kit });',
      "} });",
    ].join("\n");
    const result = await exporting.run({ source, scriptHash: `sha256:${"2".repeat(64)}`, values: {}, slice: sliceModel(model, { all: true }) });
    expect(result).toMatchObject({ ok: true });
    const report = result.ok ? (result.output as { report?: { value?: unknown }[] }).report : undefined;
    expect(report?.[0]?.value).toEqual({ schema: "IFC4X3_ADD2", target: "dxf" });
    const names = Object.keys(hostKit).filter((name) => name !== "default" && !HOST_ONLY.has(name)).sort();
    expect(report?.[1]?.value).toEqual({ names, hasDefault: false });
  }
});
