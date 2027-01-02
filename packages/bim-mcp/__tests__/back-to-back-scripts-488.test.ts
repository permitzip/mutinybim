/**
 * @jest-environment node
 *
 * Scripts sent back to back through the tools, with the real local runner
 * (#488): every call reads its own answer, routed runs from several calls in
 * one script all land, overlapping saves each say what happened, and a script
 * still waiting its turn answers pending instead of timing out.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { ScriptRunResult } from "@permitzip/bim-script";
import { ScriptRunQueue } from "@permitzip/bim-script-runner";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { LOCAL_SCHEMAS, createBimToolServer } from "../src";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalHostOptions, type LocalModelServer } from "../src/local";

type Body = Record<string, unknown>;
const REPO_ROOT = resolve(__dirname, "../../..");
const RUNNER = new LocalScriptRunner({ repoRoot: REPO_ROOT, maxRunning: 2 });

/** Two routes, each its own call, tagged with the script's number. */
const routing = (n: number): string => `import { building, defineScript, routes, units } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
  ctx.label("Route ${n}");
  const level = building.level(ctx, { name: "Datum ${n}", elevation: units.m(${n} * 4) });
  for (const row of [0, 1]) routes.along(ctx, { id: "r${n}-" + row, level, domain: "pipe", size: routes.pipe(units.in(2), "pvc"),
    system: { id: "s${n}", kind: "domestic_cold_water", name: "CW ${n}" }, height: units.m(2),
    points: [{ x: units.m(0), y: units.m(row) }, { x: units.m(5), y: units.m(row) }] });
} });`;

describe("back-to-back scripts through the tools", () => {
  let models: LocalModelServer;
  let client: Client;
  let dispose: (() => void) | undefined;
  beforeAll(async () => {
    installFirstPartyAddOns();
    // Build once before timing requests. The clients still use the normal MCP
    // deadline and every script runs in the real local child.
    expect(await RUNNER.availability()).toEqual({ ok: true });
  }, 120_000);
  afterAll(() => RUNNER.dispose());

  const connect = async (options: Partial<LocalHostOptions> = {}, answerMs?: number): Promise<void> => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, runner: RUNNER, approve: "auto", ...options });
    dispose = () => host.dispose();
    const server = createBimToolServer({ schemas: LOCAL_SCHEMAS, host: { ...host, ...(answerMs !== undefined ? { applyAnswerMs: answerMs } : {}) } });
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "back-to-back-test", version: "1.0.0" });
    await Promise.all([server.connect(b), client.connect(a)]);
  };
  afterEach(async () => {
    await client.close();
    dispose?.();
    await models.close();
  });
  const call = async (name: string, args: Body): Promise<Body> => JSON.parse(((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text) as Body;
  const preview = (n: number) => call("bim_run_script", { model_id: "demo", script: { source: routing(n) } });
  const applyOf = (body: Body): Body => {
    if (!body.apply_with) throw new Error(JSON.stringify(body).slice(0, 600));
    return (body.apply_with as { args: Body }).args;
  };
  const elements = async () => (await models.head("demo"))?.elements ?? {};

  it("previews four at once, each with its own runs, and saves them one after another", async () => {
    await connect();
    const previews = await Promise.all([1, 2, 3, 4].map(preview));
    expect(previews.map((p) => p.label)).toEqual(["Route 1", "Route 2", "Route 3", "Route 4"]);
    expect(new Set(previews.map((p) => applyOf(p).output_hash)).size).toBe(4);
    for (const body of previews) expect(await call("bim_apply_output", applyOf(body))).toMatchObject({ status: "saved" });
    const runs = Object.values(await elements()).filter((el) => el.kind === "run_segment").map((el) => el.id);
    for (const n of [1, 2, 3, 4]) for (const row of [0, 1]) expect(runs.filter((id) => id.includes(`r${n}-${row}`))).toHaveLength(1);
  }, 120_000);

  it("each overlapping save says saved, or that nothing changed, and the same save twice lands once", async () => {
    await connect();
    const previews = await Promise.all([1, 2, 3].map(preview));
    const sent = [...previews, previews[0]!].map((body) => call("bim_apply_output", applyOf(body)));
    const answers = await Promise.all(sent);
    expect(answers[3]).toEqual(answers[0]);
    const landed = Object.values(await elements()).filter((el) => el.kind === "run_segment").map((el) => el.id);
    answers.slice(0, 3).forEach((answer, i) => {
      const mine = landed.filter((id) => id.includes(`r${i + 1}-`));
      if (answer.status === "saved") expect(mine).toHaveLength(2);
      else {
        expect(answer).toMatchObject({ nothing_changed: true, message: expect.any(String) });
        expect(mine).toHaveLength(0);
      }
    });
    expect(answers.slice(0, 3).some((answer) => answer.status === "saved")).toBe(true);
  }, 120_000);

  /** One at a time, each ending when the test says so. */
  function heldRunner() {
    const ends: ((result: ScriptRunResult) => void)[] = [];
    const queue = new ScriptRunQueue({ maxRunning: 1, runNow: () => new Promise((done) => ends.push(done)) });
    return { ends, runner: { id: "held", limits: RUNNER.limits, run: (request, turn) => queue.enqueue("me", request, turn) } satisfies LocalHostOptions["runner"] };
  }
  const failed = (message: string): ScriptRunResult => ({ ok: false, code: "script_error", message, ms: 1 });

  it("a script waiting its turn answers pending, and the same call reads its answer; it runs once", async () => {
    const held = heldRunner();
    await connect({ runner: held.runner }, 150);
    const first = preview(1);
    while (held.ends.length === 0) await new Promise((done) => setTimeout(done, 5));
    const pending = await preview(2);
    expect(pending).toMatchObject({ status: "pending", waiting_for: "queued", run_id: expect.stringMatching(/^run_/) });
    expect(pending.message).toMatch(/starts when its turn comes/);
    expect(pending.next).toMatch(/^Call bim_run_script again with exactly the same arguments/);
    expect(held.ends).toHaveLength(1);
    held.ends[0]!(failed("first"));
    expect(await first).toMatchObject({ status: "stopped", message: expect.stringContaining("first") });
    // Its turn came: still pending while it runs, then its own answer.
    const running = await preview(2);
    expect(running).toMatchObject({ status: "pending", run_id: pending.run_id });
    expect(running.next).not.toMatch(/render|print/);
    held.ends[1]!(failed("second"));
    expect(await preview(2)).toMatchObject({ status: "stopped", message: expect.stringContaining("second"), run_id: pending.run_id });
    expect(held.ends).toHaveLength(2);
  }, 60_000);
});
