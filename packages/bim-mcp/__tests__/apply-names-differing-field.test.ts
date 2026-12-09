/**
 * @jest-environment node
 *
 * An apply whose own fields differ from the preview's is refused and names
 * the field. Agents copied apply_with.args but rewrote the label (the preview
 * carried the kit's default "N edits by script"), and the answer was
 * stale_preview, which sent them to run the script again for nothing.
 * stale_preview stays for a model that moved since the preview.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");

/** No ctx.label: the preview's label is the kit's default. */
const SCRIPT = [
  'import { defineScript } from "@permitzip/bim-script";',
  "export default defineScript({",
  '  kind: "layout",',
  "  reads: { levels: true },",
  "  parameters: {},",
  "  run(ctx) {",
  '    ctx.edit({ type: "create_level", levelId: "level-2", name: "Level 2", elevationMm: 4000 });',
  "  },",
  "});",
  "",
].join("\n");

type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

describe("apply-names-differing-field: a call that differs from its preview is refused and names the field", () => {
  let models: LocalModelServer;
  let client: Client;
  let preview: Body;
  let args: Body;
  const call = async (name: string, a: Body) => bodyOf(await client.callTool({ name, arguments: a }));

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "apply-field", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    preview = await call("bim_run_script", { model_id: "demo", script: { source: SCRIPT, reads: { levels: true } } });
    args = (preview.apply_with as { args: Body }).args;
  }, 120_000);
  afterAll(async () => {
    await client.close();
    models.close();
  });

  it("the preview carries the kit's default label and a hint to set one", () => {
    expect(preview).toMatchObject({ status: "previewed", kind: "edits" });
    expect(args.label).toBe("1 edit by script");
    expect(String(preview.label_hint)).toContain("ctx.label(");
  });

  it("a label with a trailing space is refused, naming label and the preview's value", async () => {
    const before = await models.head("demo");
    const got = await call("bim_apply_output", { ...args, label: `${String(args.label)} ` });
    expect(got).toMatchObject({ status: "refused", nothing_changed: true });
    expect(String(got.message)).toContain('label differs from the preview\'s "1 edit by script"');
    expect(String(got.message)).toContain("ctx.label(");
    expect(String(got.next)).toContain("apply_with.args unchanged");
    expect(String(got.next)).not.toMatch(/run bim_run_script again/i);
    expect(await models.head("demo")).toEqual(before);
  }, 120_000);

  it("a label with its last word dropped is refused the same way", async () => {
    const got = await call("bim_apply_output", { ...args, label: "1 edit by" });
    expect(got).toMatchObject({ status: "refused", nothing_changed: true });
    expect(String(got.message)).toContain('label differs from the preview\'s "1 edit by script"');
  }, 120_000);

  it("a step or change count that differs is refused, naming it", async () => {
    const steps = await call("bim_apply_output", { ...args, steps: 2 });
    expect(steps).toMatchObject({ status: "refused", nothing_changed: true });
    expect(String(steps.message)).toContain("steps differs from the preview's 1");
    const changes = await call("bim_apply_output", { ...args, changes: { creates: 0, edits: 1, deletes: 0 } });
    expect(changes).toMatchObject({ status: "refused", nothing_changed: true });
    expect(String(changes.message)).toContain("changes.creates differs from the preview's 1");
    expect(String(changes.message)).toContain("changes.edits differs from the preview's 0");
  }, 120_000);

  it("a base_revision that isn't the model's is still stale_preview", async () => {
    const got = await call("bim_apply_output", { ...args, base_revision: Number(args.base_revision) + 1 });
    expect(got).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(String(got.message)).toMatch(/^The model is at Rev /);
    expect(String(got.next)).toContain("bim_run_script again");
  }, 120_000);

  it("apply_with.args unchanged lands", async () => {
    const source = SCRIPT.replace(/level-2/g, "level-3").replace("Level 2", "Level 3").replace("4000", "8000");
    const other = await call("bim_run_script", { model_id: "demo", script: { source, reads: { levels: true } } });
    const got = await call("bim_apply_output", (other.apply_with as { args: Body }).args);
    expect(got).toMatchObject({ status: "saved" });
    expect((await models.head("demo"))?.elements["level-3"]).toMatchObject({ kind: "level", name: "Level 3" });
  }, 120_000);

  it("the first preview's call once a disjoint edit moved the model cleanly rebases onto HEAD (#669)", async () => {
    const got = await call("bim_apply_output", args);
    expect(got).toMatchObject({ status: "saved", rebased_from_revision: args.base_revision });
    expect((await models.head("demo"))?.elements["level-2"]).toMatchObject({ kind: "level", name: "Level 2" });
  }, 120_000);

  it("an apply whose script output changes after HEAD moves is still stale_preview", async () => {
    const countScript = [
      'import { defineScript } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "layout",',
      "  reads: { levels: true },",
      "  parameters: {},",
      "  run(ctx) {",
      "    const n = ctx.model.levels().length + 1;",
      '    ctx.edit({ type: "create_level", levelId: `level-auto-${n}`, name: `Level Auto ${n}`, elevationMm: n * 3500 });',
      "  },",
      "});",
      "",
    ].join("\n");
    const first = await call("bim_run_script", { model_id: "demo", script: { source: countScript, reads: { levels: true } } });
    const firstArgs = (first.apply_with as { args: Body }).args;
    const otherSource = SCRIPT.replace(/level-2/g, "level-4").replace("Level 2", "Level 4").replace("4000", "12000");
    const other = await call("bim_run_script", { model_id: "demo", script: { source: otherSource, reads: { levels: true } } });
    expect(await call("bim_apply_output", (other.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });
    const stale = await call("bim_apply_output", firstArgs);
    expect(stale).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(String(stale.message)).toMatch(/advanced from Rev \d+ to Rev \d+/);
    expect(String(stale.next)).toContain("bim_run_script again");
  }, 120_000);
});
