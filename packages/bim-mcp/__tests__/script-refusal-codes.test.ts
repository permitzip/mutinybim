/**
 * @jest-environment node
 *
 * What an agent gets from bim_run_script when a step is refused (upstream
 * #247): the kernel's code, the element ids, the step and the command, in
 * `refusal`, beside the sentence. Before, the answer was `code:
 * "script_error"` and a sentence, the same as for a typo in the script.
 *
 * Driven the way an outside agent drives it: an MCP client on the open tool
 * server, the open local host, an in-memory model server and the real local
 * script runner. Nothing an agent reads today changed: `status`, `code` and
 * `message` are the ones it got before, and an answer with no refusal has no
 * new field.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { KIT_RECIPES, SLICE_FORMAT, type ModelSlice, type ScriptRunRequest, type ScriptRunResult } from "@permitzip/bim-script";
import { CORE_TOOLS, LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalHostOptions, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { outputHash } from "../src/scripts/change-summary";
import { READS_HINT, kernelRefusalBody, refusalBody } from "../src/scripts/refusal";

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

const script = (body: string, reads = "{ levels: true }") =>
  ['import { defineScript } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', `  reads: ${reads},`, "  parameters: {},", "  run(ctx) {", body, "  },", "});", ""].join("\n");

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
    // What an agent read before, unchanged.
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error", message: "The script stopped: Line 7: Step 1 (create_level) was refused: level-1 already exists; choose a new id", nothing_changed: true });
    // What it can now branch on.
    expect(stopped.refusal).toEqual({ source: "kernel", code: "already_exists", element_ids: ["level-1"], step: 1, command: "create_level" });
    expect(await models.head("demo")).toEqual(before);
    // The id is the model's own: the follow-up read is a core tool, by that id.
    expect(CORE_TOOLS).toContain("bim_query_elements");
    const found = await c.call("bim_query_elements", { model_id: "demo", ids: (stopped.refusal as { element_ids: string[] }).element_ids });
    expect(JSON.stringify(found)).toContain('"level-1"');
    expect(JSON.stringify(found)).toContain("Level 1");
    await c.close();
  }, 180_000);

  it("an id the stopped run made itself is named as not in the model: a read of it finds nothing", async () => {
    const c = await connect();
    const twice = ['    ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 });', '    ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9 again", elevationMm: 12000 });'].join("\n");
    const stopped = await run(c, script(twice));
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error" });
    expect(stopped.refusal).toEqual({ source: "kernel", code: "already_exists", element_ids: ["level-9"], step: 2, command: "create_level", not_in_model: ["level-9"] });
    await c.close();
  }, 180_000);

  it("a typo in the script is script_error with no refusal: the two no longer look alike", async () => {
    const c = await connect();
    const stopped = await run(c, script("    ctx.modle.levels();"));
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error", nothing_changed: true });
    expect(String(stopped.message)).toMatch(/^The script stopped: Line 7: /);
    expect(stopped).not.toHaveProperty("refusal");
    await c.close();
  }, 180_000);

  it("the kit refusing a step before the kernel is asked: source kit, no code", async () => {
    const c = await connect();
    const stopped = await run(c, script('    ctx.edit({ type: "batch_edits", label: "nested", commands: [] });'));
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error" });
    expect(stopped.refusal).toEqual({ source: "kit", element_ids: [], step: 1, command: "batch_edits" });
    await c.close();
  }, 180_000);

  it("a step refused because the script didn't read an element the model has: the answer says so, with its kind", async () => {
    const c = await connect();
    // The script reads no levels, so its slice has no level-1; the kernel, deciding on the slice, says it doesn't exist.
    const stopped = await run(c, script('    ctx.edit({ type: "delete_elements", ids: ["level-1"], policy: "refuse" });', "{}"), {});
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error" });
    expect(String(stopped.message)).toContain("was refused: Element level-1 does not exist");
    expect(stopped.refusal).toEqual({
      source: "kernel",
      code: "element_not_found",
      element_ids: ["level-1"],
      step: 1,
      command: "delete_elements",
      outside_reads: [{ id: "level-1", kind: "level" }],
      reads_hint: READS_HINT,
    });
    await c.close();
  }, 180_000);

  it("a read beyond the script's reads: source reads, and the element is in the model", async () => {
    const c = await connect();
    const stopped = await run(c, script('    ctx.model.get("level-1");', "{}"), {});
    expect(stopped).toMatchObject({ status: "stopped", code: "script_error" });
    expect(stopped.refusal).toEqual({ source: "reads", element_ids: ["level-1"], outside_reads: [{ id: "level-1", kind: "level" }], reads_hint: READS_HINT });
    await c.close();
  }, 180_000);

  it("a script that runs on its slice and is refused on the model: the preview carries the kernel's code too", async () => {
    const c = await connect();
    // Reading no levels, the script's own copy has no level-1, so the step passes there; the model has one.
    const preview = await run(c, script('    ctx.edit({ type: "create_level", levelId: "level-1", name: "Mine", elevationMm: 0 });', "{}"), {});
    expect(preview).toMatchObject({ status: "has_issues", message: "Step 1 of 1 (create level): level-1 already exists; choose a new id", nothing_changed: true });
    expect(preview.refusal).toEqual({ source: "kernel", code: "already_exists", element_ids: ["level-1"] });
    await c.close();
  }, 180_000);

  it("the reference explains it: a search for a refusal finds the recipe and its worked example, and the example passes the check", async () => {
    const c = await connect();
    const hits = await c.call("bim_script_reference", { topic: "refused step" });
    expect(JSON.stringify(hits)).toContain("A refused step");
    const recipe = KIT_RECIPES.find((r) => r.name === "A refused step");
    expect(recipe?.steps.join(" ")).toContain("refusal.code");
    const checked = await c.call("bim_check_output", { model_id: "demo", script: { source: recipe?.example ?? "", reads: { levels: true } } });
    expect(checked).toMatchObject({ status: "ok", findings: [] });
    await c.close();
  }, 180_000);

  it("bim_apply_output from an outside client: a batch the kernel refuses carries the code in its check line", async () => {
    const c = await connect();
    const output = { kind: "edits" as const, label: "A second level-1", steps: 1, batches: [{ type: "batch_edits" as const, label: "A second level-1", commands: [{ type: "create_level" as const, levelId: "level-1", name: "Again", elevationMm: 3000 }] }] };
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
    expect(refused).toMatchObject({ status: "refused", message: "The kernel refuses this output.", nothing_changed: true });
    const [line] = refused.checks as Body[];
    expect(line).toMatchObject({ status: "refused", refusal: { source: "kernel", code: "already_exists", element_ids: ["level-1"] } });
    expect(String(line?.message)).toContain("level-1 already exists; choose a new id");
    await c.close();
  }, 180_000);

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

describe("script-refusal-codes: the refusal an agent reads", () => {
  const el = (id: string, kind: string, more: Record<string, unknown> = {}) => ({ id, kind, version: 1, authoredRev: {}, ...more }) as unknown as BimElement;
  const head = { modelId: "m", revision: 4, elements: { "seg-1": el("seg-1", "run_segment", { levelId: "L1", links: { start: { elementId: "ahu-1", connectorId: "supply" } } }), "ahu-1": el("ahu-1", "part"), L1: el("L1", "level") }, connections: [], settings: {} } as unknown as ModelState;
  const slice = { format: SLICE_FORMAT, version: 1, modelId: "m", revision: 4, reads: { kinds: ["run_segment"] }, selection: [], elements: { "seg-1": head.elements["seg-1"] }, connections: [], settings: head.settings, features: [] } as unknown as ModelSlice;

  it("a run the kernel calls disconnected from a part the script didn't read: the part is named as outside the reads", () => {
    // The kernel's sentence here is "seg-1 is connected to ahu-1, which is no longer there", and it names only seg-1.
    const body = refusalBody({ source: "kernel", code: "disconnected", elementIds: ["seg-1"], step: 3, command: "move_elements" }, { head, slice });
    expect(body).toEqual({
      source: "kernel",
      code: "disconnected",
      element_ids: ["seg-1"],
      step: 3,
      command: "move_elements",
      outside_reads: [
        { id: "L1", kind: "level" },
        { id: "ahu-1", kind: "part" },
      ],
      reads_hint: READS_HINT,
    });
  });

  it("other codes are not second-guessed: a duplicate id says nothing about the reads", () => {
    expect(refusalBody({ source: "kernel", code: "already_exists", elementIds: ["seg-1"], step: 1, command: "route_run" }, { head, slice })).toEqual({ source: "kernel", code: "already_exists", element_ids: ["seg-1"], step: 1, command: "route_run" });
  });

  it("an id nothing holds is named as not in the model, and without the model nothing is claimed", () => {
    expect(refusalBody({ source: "kernel", code: "element_not_found", elementIds: ["ghost"] }, { head, slice })).toEqual({ source: "kernel", code: "element_not_found", element_ids: ["ghost"], not_in_model: ["ghost"] });
    expect(refusalBody({ source: "kernel", code: "element_not_found", elementIds: ["ghost"] })).toEqual({ source: "kernel", code: "element_not_found", element_ids: ["ghost"] });
    expect(kernelRefusalBody("already_exists", ["L1"], head)).toEqual({ source: "kernel", code: "already_exists", element_ids: ["L1"] });
  });
});
