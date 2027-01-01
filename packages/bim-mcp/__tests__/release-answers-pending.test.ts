/**
 * @jest-environment node
 *
 * The app and its script machine are deployed one after the other, so for a while they run different builds. A
 * preview and a save sent then wait for the two to match. They answer "pending" before the client's own 60 s end,
 * and say why. A script runs once and a save lands once. When the builds never match, both are refused with the two
 * builds, how long it has gone on and what to do, and nothing is saved.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "../src";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "../src/local";
import { scriptMachineRunner, startScriptMachine, type ScriptMachineBox, type StartedScriptMachine } from "../src/machine/scripts";
import { withSuiteRunner } from "../testing/local-runner";

type Body = Record<string, unknown>;
const REPO_ROOT = resolve(__dirname, "../../..");
const runner = withSuiteRunner(REPO_ROOT);
const SECRET = "script-machine-test-secret-".padEnd(48, "0");
const OLD = "e56c7ae947222c5d";
const APP = "2506d7569dffdce6";
const ANSWER_MS = 150;
const RENAME = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
  ctx.edit({ type: "update_level", levelId: "level-1", name: "Renamed" });
  ctx.label("Rename the level");
} });`;

describe("a preview and a save sent while the server is being updated", () => {
  let models: LocalModelServer;
  let client: Client;
  let dispose: (() => void) | undefined;
  let behind: StartedScriptMachine;
  let current: StartedScriptMachine;
  /** The build the script machine's address answers with. */
  let build: string;
  /** Scripts each build's box was given. */
  let runs: { old: number; app: number };

  const connect = async (options: { readonly answerMs: number; readonly wakeMs: number }): Promise<void> => {
    installFirstPartyAddOns();
    [build, runs] = [OLD, { old: 0, app: 0 }];
    const box = (which: "old" | "app"): ScriptMachineBox => ({
      run: (request) => {
        runs[which] += 1;
        return "discover" in request ? runner.discover(request) : runner.run(request);
      },
    });
    behind = await startScriptMachine({ secret: SECRET, host: "127.0.0.1", port: 0, build: OLD, box: box("old") });
    current = await startScriptMachine({ secret: SECRET, host: "127.0.0.1", port: 0, build: APP, box: box("app") });
    const machine = scriptMachineRunner({
      url: behind.url, secret: SECRET, build: APP, wakeMs: options.wakeMs, log: () => {},
      // One address, as a rolling deploy has: it reaches the new machine once `build` changes.
      fetch: (url, init) => fetch(String(url).replace(behind.url, build === OLD ? behind.url : current.url), init),
    });
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, runner: { id: runner.id, limits: runner.limits, run: (request) => machine.run(request) }, approve: "auto" });
    dispose = () => host.dispose();
    const server = createBimToolServer({ schemas: LOCAL_SCHEMAS, host: { ...host, applyAnswerMs: options.answerMs } });
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "release-pending-test", version: "1.0.0" });
    await Promise.all([server.connect(b), client.connect(a)]);
  };
  afterEach(async () => {
    await client.close();
    dispose?.();
    await Promise.all([behind.close(), current.close(), models.close()]);
  });

  const call = async (tool: string, args: Body): Promise<Body> => JSON.parse(((await client.callTool({ name: tool, arguments: args })).content as { text: string }[])[0]!.text) as Body;
  /** Sends the same call until it says something other than pending. */
  const ended = async (tool: string, args: Body): Promise<Body> => {
    for (let n = 0; n < 200; n += 1) {
      const body = await call(tool, args);
      if (body.status !== "pending") return body;
    }
    throw new Error("still pending");
  };
  const preview = { model_id: "demo", script: { source: RENAME } };
  const saved = async () => {
    const model = (await models.head("demo"))!;
    return { revision: model.revision as number, renamed: JSON.stringify(model).includes("Renamed") };
  };
  /** A preview made while the builds match, and the save it asks for. */
  const applyArgs = async (): Promise<Body> => {
    build = APP;
    const shown = await ended("bim_run_script", preview);
    expect(shown.status).toBe("previewed");
    return (shown.apply_with as { args: Body }).args;
  };

  it("a preview says it waits for the update, then reads the one run", async () => {
    await connect({ answerMs: ANSWER_MS, wakeMs: 30_000 });
    const pending = await call("bim_run_script", preview);
    expect(pending).toMatchObject({ status: "pending", waiting_for: "release", run_id: expect.stringMatching(/^run_/), model_id: "demo" });
    expect(pending.message).toMatch(/server is being updated.*hasn't started and nothing is saved/);
    expect(pending.next).toMatch(/^Call bim_run_script again with exactly the same arguments/);
    expect(pending.next).not.toMatch(/render|print|simulat|branch/);
    expect(await call("bim_run_script", preview)).toMatchObject({ status: "pending", waiting_for: "release", run_id: pending.run_id });
    expect(runs).toEqual({ old: 0, app: 0 });
    build = APP;
    expect(await ended("bim_run_script", preview)).toMatchObject({ status: "previewed", run_id: pending.run_id });
    expect(runs).toEqual({ old: 0, app: 1 });
  });

  it("a save says it waits for the update, then lands once", async () => {
    await connect({ answerMs: ANSWER_MS, wakeMs: 30_000 });
    const args = await applyArgs();
    const before = await saved();
    const ran = runs.app;
    build = OLD;
    const pending = await call("bim_apply_output", args);
    expect(pending).toMatchObject({ status: "pending", waiting_for: "release", apply_id: expect.any(String) });
    expect(pending.message).toMatch(/server is being updated/);
    expect(pending).not.toHaveProperty("save_confirmed");
    expect(await saved()).toEqual(before);
    build = APP;
    const first = await ended("bim_apply_output", args);
    expect(first).toMatchObject({ status: "saved" });
    const after = await saved();
    expect(after).toEqual({ revision: before.revision + 1, renamed: true });
    // Sent again, it reads the save it already made.
    expect((await ended("bim_apply_output", args)).revision).toBe(first.revision);
    expect(await saved()).toEqual(after);
    expect(runs).toEqual({ old: 0, app: ran + 1 });
  });

  it("refuses both when the builds never match, saves nothing, and recovers with the same calls", async () => {
    await connect({ answerMs: 40_000, wakeMs: 600 });
    const args = await applyArgs();
    const before = await saved();
    const ran = runs.app;
    build = OLD;
    for (const [tool, sent] of [["bim_run_script", { ...preview, max_findings: 5 }], ["bim_apply_output", args]] as const) {
      const refused = JSON.stringify(await call(tool, sent));
      expect(refused).toContain(`The script machine runs build ${OLD.slice(0, 12)} and the app build ${APP.slice(0, 12)}`);
      expect(refused).toMatch(/Nothing was run\. The two have run different builds for \d+ s\./);
      expect(refused).toContain("ask the server's operator to finish the release");
      expect(refused).not.toContain('"status":"saved"');
    }
    expect(await saved()).toEqual(before);
    expect(runs).toEqual({ old: 0, app: ran });
    build = APP;
    expect(await ended("bim_apply_output", args)).toMatchObject({ status: "saved" });
    expect(await saved()).toEqual({ revision: before.revision + 1, renamed: true });
  });
});
