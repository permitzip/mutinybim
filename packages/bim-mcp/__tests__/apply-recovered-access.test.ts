/**
 * @jest-environment node
 *
 * After a restart, the same apply finds what it saved in the branch's own
 * history. That answer is kept and read again like any other, so it is bound
 * to the same branch, branch start and permissions as the answer of a run.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer, outputHash, type BimToolHost } from "../src";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "../src/local";

type Body = Record<string, unknown>;

const script = (body: string, reads = "levels: true") => `import { branches, defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { ${reads} }, parameters: {}, run(ctx) { ${body} } });`;
const level = (id: string, elevationMm: number, reads?: string) => script(`ctx.edit({ type: "create_level", levelId: "${id}", name: "${id}", elevationMm: ${elevationMm} });`, reads);

describe("an apply recovered from the branch's history after a restart", () => {
  let models: LocalModelServer;
  let host: ReturnType<typeof createLocalHost>;
  let nextModel = 0;
  const allowed = { script: true, privateNotes: true };
  /** Scripts run, by any server. */
  let runs = 0;
  const clients: Client[] = [];

  /** A server with nothing kept in memory, on the same models: what a restart leaves. */
  async function start() {
    const runner = host.runner(undefined);
    const guarded: BimToolHost = {
      ...host,
      runner: () => ({ ...runner, run: (...asked) => { runs += 1; return runner.run(...asked); } }),
      authorize: async () => allowed.script ? { ok: true } : { ok: false, reason: "Scripts were turned off for you." },
      includePrivateNotes: async () => allowed.privateNotes,
    };
    const client = new Client({ name: "apply-recovered", version: "1.0.0" });
    clients.push(client);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([createBimToolServer({ host: guarded, schemas: LOCAL_SCHEMAS }).connect(b), client.connect(a)]);
    const call = async (name: string, args: Body): Promise<Body> => {
      const answer = await client.callTool({ name, arguments: args });
      const text = (answer.content as { text?: string }[])[0]?.text ?? "";
      return text.trimStart().startsWith("{") ? JSON.parse(text) as Body : { message: text };
    };
    const apply = (args: Body) => call("bim_apply_output", args);
    const save = async (target: Body, source: string) => {
      const preview = await call("bim_run_script", { ...target, script: { source } });
      expect(preview).toMatchObject({ status: "previewed" });
      const { args } = preview.apply_with as { args: Body };
      const saved = await apply(args);
      expect(saved).toMatchObject({ status: "saved" });
      return { args, saved };
    };
    return { apply, save };
  }

  beforeAll(() => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    host = createLocalHost({ server: models, repoRoot: resolve(__dirname, "../../.."), approve: "auto" });
  });
  beforeEach(() => { allowed.script = allowed.privateNotes = true; });
  afterEach(async () => { for (const client of clients.splice(0)) await client.close(); });
  afterAll(async () => {
    host.dispose();
    await models.close();
  });

  /** One edit saved on a branch, then a restart. */
  async function savedThenRestarted(source = level("attic", 9000)) {
    const model_id = `recovered-${++nextModel}`;
    await models.seed(starterModel(model_id));
    const first = await start();
    const main = { model_id, branch: "main" };
    const { saved: made } = await first.save(main, script('branches.create(ctx, { name: "Study" });'));
    const branch = { model_id, branch: (made.branch as { id: string }).id };
    const { args, saved } = await first.save(branch, source);
    const restarted = await start();
    runs = 0;
    return { main, branch, args, saved, restarted };
  }

  const recovered = (saved: Body) => ({ status: "saved", already_saved: true, revision: saved.revision, changedIds: saved.changedIds });
  const withheld = async (answer: Promise<Body>) => {
    const read = await answer;
    expect(read).toMatchObject({ status: "refused", message: expect.stringContaining("Cannot verify access") });
    expect(read).not.toHaveProperty("revision");
    expect(read).not.toHaveProperty("changedIds");
  };

  it("answers again on an unchanged branch, and runs no script", async () => {
    const { args, saved, restarted } = await savedThenRestarted();
    expect(await restarted.apply(args)).toMatchObject(recovered(saved));
    expect(await restarted.apply(args)).toMatchObject(recovered(saved));
    expect(runs).toBe(0);
  }, 120_000);

  it("says the branch was numbered again when it is rebased after the recovery", async () => {
    const { main, branch, args, saved, restarted } = await savedThenRestarted();
    expect(await restarted.apply(args)).toMatchObject(recovered(saved));
    const other = await start();
    await other.save(main, level("from-main", 12_000));
    expect((await other.save(branch, script("branches.rebase(ctx);"))).saved).toMatchObject({ branch_result: "rebased" });
    expect(await restarted.apply(args)).toMatchObject({ status: "refused", code: "branch_rebased", nothing_changed: true, message: expect.stringContaining("numbered again") });
  }, 120_000);

  it("doesn't read a save as current when the branch was rebased before the recovery", async () => {
    const { main, branch, args, restarted } = await savedThenRestarted();
    const other = await start();
    await other.save(main, level("from-main", 12_000));
    await other.save(branch, script("branches.rebase(ctx);"));
    const answer = await restarted.apply(args);
    expect(answer).toMatchObject({ nothing_changed: true });
    expect(answer.status).not.toBe("saved");
  }, 120_000);

  it("checks script permission and private notes again before the kept answer is read", async () => {
    const { args, saved, restarted } = await savedThenRestarted();
    expect(await restarted.apply(args)).toMatchObject(recovered(saved));
    allowed.script = false;
    await withheld(restarted.apply(args));
    allowed.script = true;
    allowed.privateNotes = false;
    await withheld(restarted.apply(args));
    allowed.privateNotes = true;
    expect(await restarted.apply(args)).toMatchObject(recovered(saved));
    expect(runs).toBe(0);
  }, 120_000);

  it("checks script permission before the recovery itself answers", async () => {
    const { args, saved, restarted } = await savedThenRestarted();
    allowed.script = false;
    await withheld(restarted.apply(args));
    allowed.script = true;
    expect(await restarted.apply(args)).toMatchObject(recovered(saved));
    expect(runs).toBe(0);
  }, 120_000);

  it("asks only for what the call read: no notes for a shared-only script, no script permission for an outside output", async () => {
    const shared = await savedThenRestarted(level("attic", 9000, "levels: true, sharedOnly: true"));
    expect(await shared.restarted.apply(shared.args)).toMatchObject(recovered(shared.saved));
    allowed.privateNotes = false;
    expect(await shared.restarted.apply(shared.args)).toMatchObject(recovered(shared.saved));

    const { branch, saved } = shared;
    const label = "Add the loft";
    const output = { kind: "edits" as const, label, steps: 1, batches: [{ type: "batch_edits" as const, label, commands: [{ type: "create_level" as const, levelId: "loft", name: "Loft", elevationMm: 15_000 }] }] };
    const outside = {
      ...branch, base_revision: saved.revision, output, provenance: { script_hash: `sha256:${"a".repeat(64)}`, kit_version: "0.1.0", client: "test-outside" },
      output_hash: outputHash(output), label, steps: 1, changes: { creates: 1, edits: 0, deletes: 0 }, approval: "ask_every_time",
    };
    const landed = await shared.restarted.apply(outside);
    expect(landed).toMatchObject({ status: "saved" });
    allowed.script = false;
    const later = await start();
    expect(await later.apply(outside)).toMatchObject(recovered(landed));
    expect(await later.apply(outside)).toMatchObject(recovered(landed));
  }, 120_000);
});
