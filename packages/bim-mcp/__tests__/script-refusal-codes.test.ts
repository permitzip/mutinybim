/**
 * @jest-environment node
 *
 * What an agent gets from bim_run_script when a step is refused (upstream
 * #247): step_refused, with the kernel's code and IDs beside the message.
 *
 * Driven the way an outside agent drives it: an MCP client on the open tool
 * server, the open local host, an in-memory model server and the real local
 * script runner.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { KIT_RECIPES, type ScriptOutput, type ScriptRunRequest, type ScriptRunResult } from "@permitzip/bim-script";
import { CORE_TOOLS, LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalHostOptions, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { outputHash } from "../src/scripts/change-summary";

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

const script = (body: string, reads = "{ levels: true }") =>
  ['import { defineScript } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', `  reads: ${reads},`, "  parameters: {},", "  run(ctx) {", body, "  },", "});", ""].join("\n");

const duplicateLevelOutput = {
  kind: "edits",
  label: "A second level-1",
  steps: 1,
  batches: [{ type: "batch_edits", label: "A second level-1", commands: [{ type: "create_level", levelId: "level-1", name: "Again", elevationMm: 3000 }] }],
} satisfies ScriptOutput;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

describe("script-refusal-codes: bim_run_script says what kind of refusal stopped the script", () => {
  let models: LocalModelServer;
  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
  });
  afterAll(() => models.close());

  async function connect(options: Partial<LocalHostOptions> = {}) {
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto", ...options });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const client = new Client({ name: "refusal-codes", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    return { call: async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args })), close: () => client.close() };
  }

  const run = (c: { call(name: string, args: Body): Promise<Body> }, source: string, reads: Body = { levels: true }) => c.call("bim_run_script", { model_id: "demo", script: { source, reads } });

  it("an id the model already has: already_exists, and the id reads back with a core tool", async () => {
    const c = await connect();
    const before = await models.head("demo");
    const stopped = await run(c, script('    ctx.edit({ type: "create_level", levelId: "level-1", name: "Again", elevationMm: 3000 });'));
    expect(stopped).toMatchObject({
      status: "stopped", code: "step_refused", kernel_code: "already_exists", element_ids: ["level-1"], nothing_changed: true,
      message: "The script stopped: Line 7: Step 1 (create_level) was refused: level-1 already exists; choose a new id",
    });
    expect(await models.head("demo")).toEqual(before);
    // The id is the model's own: the follow-up read is a core tool, by that id.
    expect(CORE_TOOLS).toContain("bim_query_elements");
    const found = await c.call("bim_query_elements", { model_id: "demo", ids: stopped.element_ids });
    expect(JSON.stringify(found)).toContain('"level-1"');
    expect(JSON.stringify(found)).toContain("Level 1");
    await c.close();
  }, 180_000);

  it("reports an ID generated in a stopped run and leaves the model unchanged", async () => {
    const c = await connect();
    const before = await models.head("demo");
    const twice = ['    ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 });', '    ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9 again", elevationMm: 12000 });'].join("\n");
    const stopped = await run(c, script(twice));
    expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", kernel_code: "already_exists", element_ids: ["level-9"] });
    expect(await models.head("demo")).toEqual(before);
    await c.close();
  }, 180_000);

  it("a typo in the script is script_error with no refusal: the two no longer look alike", async () => {
    const c = await connect();
    const stopped = await run(c, script("    ctx.modle.levels();"));
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error", nothing_changed: true });
    expect(String(stopped.message)).toMatch(/^The script stopped: Line 7: /);
    expect(stopped).not.toHaveProperty("kernel_code");
    expect(stopped).not.toHaveProperty("element_ids");
    await c.close();
  }, 180_000);

  it("reports a kit error as script_error", async () => {
    const c = await connect();
    const stopped = await run(c, script('    ctx.edit({ type: "batch_edits", label: "nested", commands: [] });'));
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error" });
    expect(stopped).not.toHaveProperty("kernel_code");
    expect(stopped).not.toHaveProperty("element_ids");
    await c.close();
  }, 180_000);

  it("preserves kernel details for an edit refused on the script slice", async () => {
    const c = await connect();
    // The script reads no levels, so its slice has no level-1; the kernel, deciding on the slice, says it doesn't exist.
    const stopped = await run(c, script('    ctx.edit({ type: "delete_elements", ids: ["level-1"], policy: "refuse" });', "{}"), {});
    expect(stopped).toMatchObject({ status: "stopped", code: "step_refused", kernel_code: "element_not_found", element_ids: ["level-1"] });
    expect(String(stopped.message)).toContain("was refused: Element level-1 does not exist");
    await c.close();
  }, 180_000);

  it("reports a read outside the script slice as script_error", async () => {
    const c = await connect();
    const stopped = await run(c, script('    ctx.model.get("level-1");', "{}"), {});
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error" });
    expect(stopped).not.toHaveProperty("kernel_code");
    expect(stopped).not.toHaveProperty("element_ids");
    await c.close();
  }, 180_000);

  it("a script that runs on its slice and is refused on the model: the preview carries the kernel's code too", async () => {
    const c = await connect();
    // Reading no levels, the script's own copy has no level-1, so the step passes there; the model has one.
    const preview = await run(c, script('    ctx.edit({ type: "create_level", levelId: "level-1", name: "Mine", elevationMm: 0 });', "{}"), {});
    expect(preview).toMatchObject({
      status: "has_issues", kernel_code: "already_exists", element_ids: ["level-1"], nothing_changed: true,
      message: "Step 1 of 1 (create level): level-1 already exists; choose a new id",
    });
    await c.close();
  }, 180_000);

  it("the reference explains it: a search for a refusal finds the recipe and its worked example, and the example passes the check", async () => {
    const c = await connect();
    const hits = await c.call("bim_script_reference", { topic: "refused step" });
    expect(JSON.stringify(hits)).toContain("A refused step");
    const recipe = KIT_RECIPES.find((r) => r.name === "A refused step");
    expect(recipe?.steps.join(" ")).toContain("kernel_code");
    const checked = await c.call("bim_check_output", { model_id: "demo", script: { source: recipe?.example ?? "", reads: { levels: true } } });
    expect(checked).toMatchObject({ status: "ok", findings: [] });
    await c.close();
  }, 180_000);

  it("bim_apply_output from an outside client: a batch the kernel refuses carries the code in its check line", async () => {
    const c = await connect();
    const output = duplicateLevelOutput;
    const head = await models.head("demo");
    const refused = await c.call("bim_apply_output", {
      model_id: "demo",
      base_revision: Number(head?.revision),
      output,
      output_hash: outputHash(output),
      label: output.label,
      steps: 1,
      changes: { creates: 1, edits: 0, deletes: 0 },
      approval: "ask_every_time",
      provenance: { script_hash: `sha256:${"0".repeat(64)}`, kit_version: "0.2.0", client: "refusal-codes test" },
    });
    expect(refused).toMatchObject({
      status: "refused", message: "The kernel refuses this output.", kernel_code: "already_exists", element_ids: ["level-1"], nothing_changed: true,
    });
    const [line] = refused.checks as Body[];
    expect(line).toMatchObject({ status: "refused", kernel_code: "already_exists", element_ids: ["level-1"] });
    expect(String(line?.message)).toContain("level-1 already exists; choose a new id");
    await c.close();
  }, 180_000);

  it("reports kernel details at both levels of a full-model output check", async () => {
    const c = await connect();
    const checked = await c.call("bim_check_output", { project_id: "local", model_id: "demo", output: duplicateLevelOutput });
    expect(checked).toMatchObject({
      status: "has_issues",
      kernel_code: "already_exists",
      element_ids: ["level-1"],
      output: {
        status: "has_issues",
        checks: [{ status: "refused", kernel_code: "already_exists", element_ids: ["level-1"], message: expect.stringContaining("level-1 already exists") }],
      },
    });
    await c.close();
  });

  describe("a runner that sends no refusal (an older script machine)", () => {
    const oldRunner = {
      id: "old",
      limits: { memoryMb: 1024, wallMs: 30_000, outputBytes: 2 * 1024 * 1024 },
      async run(_request: ScriptRunRequest): Promise<ScriptRunResult> {
        return { ok: false, code: "script_error", message: "Line 7: Step 1 (create_level) was refused: level-1 already exists; choose a new id", ms: 2 };
      },
    };

    it("answers exactly as before: the same fields, no refusal", async () => {
      const c = await connect({ runner: oldRunner });
      const stopped = await run(c, script('    ctx.edit({ type: "create_level", levelId: "level-1", name: "Again", elevationMm: 3000 });'));
      const { script_id: scriptId, ...rest } = stopped;
      expect(typeof scriptId === "string" || scriptId === undefined).toBe(true);
      expect(rest).toEqual({ status: "stopped", code: "script_error", message: "The script stopped: Line 7: Step 1 (create_level) was refused: level-1 already exists; choose a new id", fix_with: expect.any(String), nothing_changed: true });
      await c.close();
    });
  });
});
