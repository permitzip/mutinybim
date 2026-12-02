/** @jest-environment node */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { checkAssistantSelection, planCommit, type AssistantSelectionContext, type CommandRequest } from "@permitzip/bim-kernel";
import { AgentSession, PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const reads = { levels: true, ids: "selection" };
const script = (edit: boolean) => ({
  source: `
import { defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true, ids: "selection" },
  parameters: {},
  run(ctx) {
    ctx.report("Attached", ctx.model.selection().map((e) => e.id));
    ${edit ? 'ctx.edit({ type: "create_level", levelId: "level-2", name: "Level 2", elevationMm: 4000 });' : ""}
  },
});
`,
  reads,
});
const actor = { id: "another-person", name: "Another person", kind: "human" } as const;
const context: AssistantSelectionContext = {
  version: 1, project_id: "local", model_id: "demo", branch_id: null, revision: 0,
  view: { kind: "plan" }, element_ids: ["level-1"],
};
type Body = Record<string, unknown>;

async function connect(models: LocalModelServer, answer: (message: string) => Promise<boolean>, keep = true) {
  const local = createLocalHost({ server: models, repoRoot: resolve(__dirname, "../../.."), approve: "ask" });
  const server = createBimToolServer({ host: keep ? local : { ...local, previews: undefined }, schemas: LOCAL_SCHEMAS });
  const sdk = new Client({ name: "pinned-selection-test", version: "1.0.0" }, { capabilities: { elicitation: {} } });
  sdk.setRequestHandler(ElicitRequestSchema, async (request) => (await answer(request.params.message)) ? { action: "accept", content: { approve: true } } : { action: "decline" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([sdk.connect(a), server.connect(b)]);
  const call = async (name: string, args: Body): Promise<Body> => {
    const result = await sdk.callTool({ name, arguments: args });
    const text = (result.content as Array<{ text?: string }>)[0]?.text ?? "";
    return text.startsWith("{") ? JSON.parse(text) as Body : { message: text, isError: result.isError };
  };
  return { call, close: () => sdk.close() };
}

describe("attached selection through MCP", () => {
  let models: LocalModelServer;
  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
  });
  afterEach(async () => { await models.close(); });

  test.each([true, false])("binds the pin to the output, refuses tampering, and still asks the person (keep preview: %p)", async (keep) => {
    const decisions: string[] = [];
    let approve = false;
    const { call, close } = await connect(models, async (message) => { decisions.push(message); return approve; }, keep);
    try {
      const before = await models.head("demo");
      const report = await call("bim_run_script", { model_id: "demo", selection_context: context, script: script(false) });
      expect(report).toMatchObject({ status: "reported", nothing_changed: true, selection_evidence: { context, changed_selected_ids: [] }, report: [{ label: "Attached", value: ["level-1"] }] });
      expect(report.apply_with).toBeUndefined();
      const preview = await call("bim_run_script", { model_id: "demo", selection_context: context, script: script(true) });
      expect(preview).toMatchObject({ status: "previewed", nothing_changed: true, selection_evidence: { context, changed_selected_ids: [] }, changes: { creates: 1, edits: 0, deletes: 0 } });
      const args = (preview.apply_with as { args: Body }).args;
      const unpinned = { ...args };
      delete unpinned.selection_context;
      expect((await call("bim_apply_output", unpinned)).status).toMatch(/refused|stale_preview/);
      expect((await call("bim_apply_output", { ...args, selection_context: { ...context, view: { kind: "3d" } } })).status).toMatch(/refused|stale_preview/);
      const outside = { ...unpinned, script: undefined, approval: "ask_every_time",
        provenance: { script_hash: `sha256:${"f".repeat(64)}`, kit_version: "test", client: "test" },
        output: { kind: "edits", label: args.label, steps: 1, batches: [{ type: "batch_edits", label: args.label, commands: [{ type: "create_level", levelId: "level-2", name: "Level 2", elevationMm: 4000 }] }] },
      };
      expect(await call("bim_apply_output", { ...outside, selection_context: context })).toMatchObject({ status: "refused", message: expect.stringContaining("apply_with.args") });
      expect(await call("bim_apply_output", outside)).toMatchObject({ status: "refused", message: expect.stringContaining("output_hash isn't this output's hash") });
      expect(decisions).toEqual([]);
      expect(await call("bim_apply_output", args)).toMatchObject({ status: "not_approved", nothing_changed: true });
      expect(await models.head("demo")).toEqual(before);
      approve = true;
      expect(await call("bim_apply_output", args)).toMatchObject({ status: "saved", revision: 1 });
      expect(decisions).toHaveLength(2);
      expect(decisions[0]).toContain("Selection attached at Rev 0 on Main");
    } finally { await close(); }
  }, 120_000);

  test("the authoritative selection validator accepts a saved branch and refuses Main, even with the same revision and selected records", () => {
    const model_id = "demo~alternate";
    const selection_context = { ...context, model_id, branch_id: "alternate" };
    expect(checkAssistantSelection(selection_context, "local", starterModel(model_id))).toBeNull();
    expect(checkAssistantSelection(selection_context, "local", starterModel("demo"))).toMatchObject({ code: "selection_context_mismatch" });
  }, 120_000);

  test("refuses a mismatch or stale receipt and rechecks after approval", async () => {
    const { call, close } = await connect(models, async () => {
      const other = await AgentSession.open({ url: models.url, socketFactory: models.socketFactory, modelId: "demo", token: "local", actor });
      try {
        expect(await other.edit({ type: "create_level", levelId: "other-level", name: "Other level", elevationMm: 8000 }, { idempotencyKey: "other-edit-001" })).toMatchObject({ status: "saved" });
      } finally { other.close(); }
      return true;
    });
    try {
      const run = (selection_context: AssistantSelectionContext) => call("bim_run_script", { model_id: "demo", selection_context, script: script(true) });
      for (const wrong of [{ ...context, project_id: "elsewhere" }, { ...context, model_id: "other" }, { ...context, branch_id: "branch" }, { ...context, element_ids: ["missing"] }, { ...context, view: { kind: "view" as const, id: "missing" } }]) {
        expect(await run(wrong)).toMatchObject({ status: "refused", code: "selection_context_mismatch", nothing_changed: true });
      }
      const preview = await run(context);
      expect(preview.status).toBe("previewed");
      expect(await call("bim_apply_output", (preview.apply_with as { args: Body }).args)).toMatchObject({ status: "refused", code: "stale_selection_context" });
      expect((await models.head("demo"))?.elements["level-2"]).toBeUndefined();
      expect(await run(context)).toMatchObject({ status: "refused", code: "stale_selection_context", nothing_changed: true });
    } finally { await close(); }
  }, 120_000);

  test("an older authority can preview, but cannot apply a pinned edit", async () => {
    const current = serverProtocol();
    const older = startInMemoryModelServer({ protocol: { ...current, features: current.features.filter((f) => f !== PROTOCOL_FEATURES.exactBatchRevision) } });
    await older.seed(starterModel("demo"));
    const confirm = jest.fn(async () => true);
    const { call, close } = await connect(older, confirm, false);
    try {
      const preview = await call("bim_run_script", { model_id: "demo", selection_context: context, script: script(true) });
      expect(preview).toMatchObject({ status: "previewed", nothing_changed: true, selection_evidence: { context } });
      expect(preview.apply_with).toBeUndefined();
      expect(preview.message).toMatch(/cannot apply/);
      expect(await call("bim_apply_output", { model_id: "demo", selection_context: context, script: script(true), base_revision: 0,
        output_hash: `sha256:${"f".repeat(64)}`, label: "Any", steps: 1, changes: { creates: 1, edits: 0, deletes: 0 }, approval: "session_allowed",
      })).toMatchObject({ status: "refused", code: "selection_context_unsupported", nothing_changed: true });
      expect(confirm).not.toHaveBeenCalled();
      expect((await older.head("demo"))?.revision).toBe(0);
    } finally { await close(); await older.close(); }
  }, 120_000);
});

test("the atomic commit refuses a pinned batch if the head advanced after the MCP preflight", () => {
  const before = starterModel("demo");
  const raced = planCommit(before, [], { idempotencyKey: "other-edit-001", baseRevision: 0, actor,
    command: { type: "create_level", levelId: "other-level", name: "Other level", elevationMm: 8000 },
  });
  if (!raced.ok) throw new Error(raced.error.message);
  const batch = { type: "batch_edits", commands: [{ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 }] } satisfies CommandRequest["command"];
  const request = { idempotencyKey: "agent-edit-001", baseRevision: 0, actor: { id: "agent", name: "Assistant", kind: "agent" } as const };
  expect(planCommit(raced.model, [raced.changeset], { ...request, command: { ...batch, expectedRevision: 0 } })).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(planCommit(raced.model, [raced.changeset], { ...request, command: batch })).toMatchObject({ ok: true, changeset: { rebased: true } });
});
