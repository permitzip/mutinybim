/**
 * @jest-environment node
 *
 * `--runner`: where `mutinybim-mcp` (and `mutiny mcp`) runs scripts. The
 * default is the local process runner; `--runner container` runs each script
 * in a fresh sealed container, and the server's instructions and
 * bim_run_script say so. A container that can't be used refuses scripts in
 * words instead of falling back to the local runner.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CONTAINER_RUNS_WHERE, LOCAL_RUNS_WHERE } from "@permitzip/bim-mcp/local";
import { cliScriptRunner, parseArgs, startCli, type CliOptions } from "../src/cli";

const REPO_ROOT = resolve(__dirname, "../../..");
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

describe("cli-script-runner", () => {
  it("runs scripts locally unless --runner container is given", () => {
    expect(parseArgs([])).toMatchObject({ runner: "local", runnerImage: null });
    expect(parseArgs(["--runner", "local"])).toMatchObject({ runner: "local", runnerImage: null });
    expect(parseArgs(["--runner", "container"])).toMatchObject({ runner: "container", runnerImage: null });
    expect(parseArgs(["--runner", "container", "--runner-image", "ghcr.io/example/runner:1"])).toMatchObject({ runner: "container", runnerImage: "ghcr.io/example/runner:1" });
  });

  it("refuses a runner it doesn't know, and an image without the container runner, in words", () => {
    expect(parseArgs(["--runner", "box"])).toMatchObject({ error: expect.stringContaining("--runner is local or container, not box.") });
    expect(parseArgs(["--runner"])).toMatchObject({ error: expect.stringContaining("--runner needs a value.") });
    expect(parseArgs(["--runner-image", "mine"])).toMatchObject({ error: expect.stringContaining("--runner-image needs --runner container.") });
  });

  it("gives the host no runner for local, and a container runner with its own words for container", async () => {
    expect(cliScriptRunner({ runner: "local", runnerImage: null })).toEqual({ runner: undefined, runsWhere: LOCAL_RUNS_WHERE });
    const container = cliScriptRunner({ runner: "container", runnerImage: " " });
    expect(container.runsWhere).toBe(CONTAINER_RUNS_WHERE);
    expect(container.runner?.id).toBe("container");
    // The image reaches the runner: a blank one is refused before anything starts.
    expect(await container.runner?.availability?.()).toMatchObject({ ok: false, reason: expect.stringContaining("image's name is empty") });
  });

  it("with --runner container, says scripts run sealed and refuses them when the container can't be used", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    const write = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
    const started = await startCli(parseArgs(["--http", "--port", "0", "--approve", "auto", "--runner", "container", "--runner-image", " "]) as CliOptions, REPO_ROOT);
    const client = new Client({ name: "cli-script-runner", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", started.url)));
      expect(client.getInstructions()).toContain(`Scripts run ${CONTAINER_RUNS_WHERE}.`);
      const { tools } = await client.listTools();
      expect(tools.find((t) => t.name === "bim_run_script")?.description).toContain(CONTAINER_RUNS_WHERE);
      const run = await client.callTool({ name: "bim_run_script", arguments: { model_id: "demo", script: { source: SCRIPT, reads: { levels: true } } } });
      const text = (run.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
      expect(text).toContain("image's name is empty");
      expect(text).not.toContain('"status": "previewed"');
      expect(write.mock.calls.map((c) => String(c[0])).join("")).toContain("--runner container: scripts are refused until this is fixed");
    } finally {
      await client.close();
      await started.close();
      error.mockRestore();
      write.mockRestore();
    }
  });
});
