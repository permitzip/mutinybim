/** @jest-environment node */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { planCommit } from "@permitzip/bim-kernel";
import { AgentSession, agentActor } from "@permitzip/bim-sync";
import { LOCAL_SCHEMAS, createBimToolServer, type ApprovalProposal, type BimToolHost } from "../src";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "../src/local";
import { text } from "../src/answers";

type Body = Record<string, unknown>;
const SOURCE = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) { ctx.reviewActions(); } });`;
const OUTPUT = { kind: "edits", label: "Review Level 9", steps: 1, reviewActions: true,
  batches: [{ type: "batch_edits", label: "Review Level 9",
    commands: [{ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 }] }],
  exports: [{ target: "ifc", scope: { kind: "model" }, label: "Not Issued", fileName: "excluded.ifc" }],
};
const input = { model_id: "demo", script: { source: SOURCE } };
const argsOf = (preview: Body) => (preview.apply_with as { args: Body }).args;
const idOf = (preview: Body) => (preview.action_receipt as { id: string }).id;

describe("exact script action receipts", () => {
  let models: LocalModelServer;
  let client: Client | undefined;
  const approval = jest.fn<Promise<{ approved: true; by: string } | { approved: false; message: string }>, [unknown, ApprovalProposal]>();
  const exporter = jest.fn(async () => []);
  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    approval.mockReset().mockResolvedValue({ approved: true, by: "reviewer" });
    exporter.mockClear();
  });
  afterEach(async () => { await client?.close(); await models.close(); });

  async function connect(overrides: Partial<BimToolHost> = {}) {
    const host = createLocalHost({ server: models, repoRoot: resolve(__dirname, "../../.."),
      runner: { id: "action-receipt-fixture", limits: { memoryMb: 128, outputBytes: 65536, wallMs: 2000 },
        async run() { return { ok: true, output: OUTPUT, bytes: 100, ms: 1 }; } },
    });
    const server = createBimToolServer({ schemas: LOCAL_SCHEMAS, host: { ...host, exportFiles: exporter,
      approvals: { mode: "elicitation", decide: approval }, ...overrides } });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const connected = new Client({ name: "action-review-test", version: "1.0.0" });
    client = connected;
    await Promise.all([server.connect(b), connected.connect(a)]);
    return async (name: string, args: Body): Promise<Body> => {
      const read = await connected.callTool({ name, arguments: args });
      const t = (read.content as { text: string }[])[0]!.text;
      return JSON.parse(t) as Body;
    };
  }

  async function unrelatedCommit() {
    const session = await AgentSession.open({ url: models.url, token: "local", modelId: "demo",
      actor: agentActor("reviewer", "other-run", "Test agent"), socketFactory: models.socketFactory });
    try { return await session.edit({ type: "create_level", levelId: "other-level", name: "Other level", elevationMm: 7000 },
      { idempotencyKey: "unrelated-during-approval" }); }
    finally { session.close(); }
  }

  it("only calls the normal approval gate for the kept receipt, excludes exports, and records actual authority writes", async () => {
    const call = await connect();
    const before = (await models.head("demo"))!.revision;
    const preview = await call("bim_run_script", input);
    const args = argsOf(preview);
    const id = idOf(preview);
    expect(preview).toMatchObject({ status: "previewed", action_receipt: {
      id, status: "staged", input: { base_revision: before, allowed_slice_hash: expect.stringMatching(/^sha256:/), declared_reads: { levels: true } },
      proposed: { model: { creates: 1, records: { ids: ["level-9"] } }, files: [{ file_name: "excluded.ifc", status: "excluded" }] },
      actual: { model: "staged", file_writes: [] },
    } });
    expect(preview.exported_files).toBeUndefined();
    expect(args.action_receipt_id).toBe(id);
    expect((await models.head("demo"))!.revision).toBe(before);
    const missing = { ...args };
    delete missing.action_receipt_id;
    expect(await call("bim_apply_output", missing)).toMatchObject({ status: "refused", nothing_changed: true });
    expect(approval).not.toHaveBeenCalled();
    const applied = await call("bim_apply_output", args);
    expect(approval).toHaveBeenCalledTimes(1);
    expect(approval.mock.calls[0]?.[1].reviewedActionReceipt).toBe(id);
    expect(applied).toMatchObject({ status: "saved", action_receipt: { id, status: "applied", actual: {
      model: "applied", committed_revision: before + 1, writes_status: "observed", file_writes: [],
      writes: { coverage: "whole-model", updated: { ids: ["level-9"] }, removed: { ids: [] } },
    } } });
    expect((await models.head("demo"))!.elements["level-9"]).toMatchObject({ name: "Level 9" });
    expect(exporter).not.toHaveBeenCalled();
  });

  it("rejects a changed allowed slice even when the revision and output still match", async () => {
    let includePrivateNotes = false;
    const call = await connect({ includePrivateNotes: () => includePrivateNotes });
    const preview = await call("bim_run_script", input);
    includePrivateNotes = true;
    const result = await call("bim_apply_output", argsOf(preview));
    expect(result).toMatchObject({ status: "stale_preview", action_receipt: { id: idOf(preview), status: "unattempted" }, nothing_changed: true });
    expect(approval).not.toHaveBeenCalled();
    expect((await models.head("demo"))!.elements["level-9"]).toBeUndefined();
  });

  it("rechecks the allowed inputs and model after an approval that waited", async () => {
    const call = await connect();
    const preview = await call("bim_run_script", input);
    approval.mockImplementationOnce(async () => {
      expect(await unrelatedCommit()).toMatchObject({ status: "saved" });
      return { approved: true, by: "reviewer" };
    });
    const result = await call("bim_apply_output", argsOf(preview));
    expect(result).toMatchObject({ status: "stale_preview", action_receipt: { id: idOf(preview), status: "unattempted" } });
    expect((await models.head("demo"))!.elements["level-9"]).toBeUndefined();
  });

  it("reports declined and unconfirmed results without treating a prediction as a write", async () => {
    const call = await connect({ edit: async () => text({ status: "not_saved_yet", message: "No authority receipt" }) });
    const preview = await call("bim_run_script", input);
    const args = argsOf(preview);
    approval.mockResolvedValueOnce({ approved: false, message: "Declined" });
    expect(await call("bim_apply_output", args)).toMatchObject({ status: "not_approved", action_receipt: { status: "unattempted" } });
    const unconfirmed = await call("bim_apply_output", args);
    expect(unconfirmed).toMatchObject({ status: "not_saved_yet", action_receipt: { status: "unconfirmed", actual: { file_writes: [], model: "unconfirmed" } } });
    expect((unconfirmed.action_receipt as Body).actual).not.toHaveProperty("writes");
    expect((await models.head("demo"))!.elements["level-9"]).toBeUndefined();
  });

  it("makes the exact-head assertion atomic in the authority, not a local model check", async () => {
    const before = (await models.head("demo"))!;
    const actor = agentActor("reviewer", "other-run", "Test agent");
    const unrelated = planCommit(before, [], { actor, idempotencyKey: "unrelated-commit", baseRevision: before.revision,
      command: { type: "create_level", levelId: "unrelated-level", name: "Unrelated level", elevationMm: 4000 } });
    expect(unrelated.ok).toBe(true);
    if (!unrelated.ok) return;
    const command = { type: "batch_edits" as const, label: "Reviewed level", commands: [
      { type: "create_level" as const, levelId: "reviewed-level", name: "Reviewed level", elevationMm: 5000 },
    ] };
    const request = { actor: agentActor("reviewer", "script-run", "Test agent"), idempotencyKey: "reviewed-commit",
      baseRevision: before.revision, command };
    expect(planCommit(unrelated.model, [unrelated.changeset], request)).toMatchObject({ ok: true, changeset: { rebased: true } });
    expect(planCommit(unrelated.model, [unrelated.changeset], { ...request, command: { ...command, expectedHeadRevision: before.revision } }))
      .toMatchObject({ ok: false, error: { code: "stale_base" } });
    expect(unrelated.model.elements["reviewed-level"]).toBeUndefined();
  });
});
