/**
 * @jest-environment node
 *
 * bim_script_reference answers a guess with what it meant (#256, MutinyBench
 * failure mode F5). The command names agents guessed in the traces came back
 * found: false with nothing that pointed at the real command, and "cap" never
 * reached route_run's capEnd. Each case fails on the reference before this
 * change; no tool is added.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
type Body = Record<string, unknown>;

const idleRunner = {
  id: "idle",
  limits: { memoryMb: 1024, wallMs: 30_000, outputBytes: 2 * 1024 * 1024 },
  async run(): Promise<never> {
    throw new Error("The reference runs no script.");
  },
};

describe("reference-did-you-mean", () => {
  let models: LocalModelServer;
  beforeAll(() => installFirstPartyAddOns());
  beforeEach(async () => {
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
  });
  afterEach(() => models.close());

  async function reference(args: Body, scripts = true): Promise<Body> {
    const server = createBimToolServer({ host: createLocalHost({ server: models, repoRoot: REPO_ROOT, runner: idleRunner, approve: "auto", scripts }), schemas: LOCAL_SCHEMAS });
    const c = new Client({ name: "did-you-mean", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), c.connect(a)]);
    const res = (await c.callTool({ name: "bim_script_reference", arguments: args })) as { content?: { text?: string }[] };
    await c.close();
    return JSON.parse(res.content?.[0]?.text ?? "{}") as Body;
  }

  it.each([
    ["rotate_part", "rotate_elements"],
    ["set_part_mark", "set_parameters"],
    ["cap_run_end", "route_run"],
  ])("command %s isn't found and did_you_mean leads with %s", async (guess, meant) => {
    const answer = await reference({ command: guess });
    expect(answer).toMatchObject({ found: false, command: guess });
    expect((answer.did_you_mean as string[])[0]).toBe(meant);
    expect(answer.message).toEqual(expect.stringContaining(`Did you mean ${meant}`));
  });

  it("command update_part suggests set_parameters and set_element_values", async () => {
    const answer = await reference({ command: "update_part" });
    expect((answer.did_you_mean as string[]).slice(0, 3)).toEqual(expect.arrayContaining(["set_parameters", "set_element_values"]));
  });

  it("a command name sent as a topic is pointed at the command", async () => {
    const answer = await reference({ topic: "rotate_part" });
    expect(answer).toMatchObject({ found: false, topic: "rotate_part" });
    expect((answer.did_you_mean as string[])[0]).toBe("rotate_elements");
  });

  it.each([["lock_elements"], ["demolish_elements"]])("a real command %s sent as a topic answers as that command, not its opposite", async (name) => {
    const answer = await reference({ topic: name });
    expect(answer).toMatchObject({ command: name, topic: name });
    expect(answer.found).not.toBe(false);
    expect(answer.fields).toEqual(expect.arrayContaining([expect.stringMatching(/^(elementIds|ids):/)]));
    expect(answer.did_you_mean).toBeUndefined();
  });

  it('search "cap" names the capEnd option on routes.along and route_run', async () => {
    const answer = await reference({ search: "cap" });
    const hits = answer.hits as { name: string; options?: string[] }[];
    // The cap recipe (it points at capEnd) may lead; routes.along comes next.
    expect(hits.filter((h) => h.name !== "Cap an open duct or pipe end")[0]).toMatchObject({ name: "routes.along", options: expect.arrayContaining(["capEnd"]) });
    expect(hits.find((h) => h.name === "route_run")).toMatchObject({ options: ["capEnd"] });
  });

  it('search "IFC export" says it is an app step that writes IFC 4.3 only', async () => {
    const answer = await reference({ search: "IFC export" });
    const first = (answer.hits as { name: string; summary: string }[])[0];
    expect(first?.name).toBe("IFC export and import (app steps)");
    expect(first?.summary).toContain("IFC 4.3");
  });

  it("finds recipes by stage without returning all their scripts", async () => {
    const answer = await reference({ stage: "document" });
    expect(answer).toMatchObject({
      stage: "document",
      recipes: expect.arrayContaining([expect.objectContaining({ name: "Sheets per level", capability: expect.objectContaining({ status: "script_runner_ready" }) })]),
    });
    const recipes = answer.recipes as Body[];
    expect(recipes.every((recipe) => recipe.example === undefined && recipe.name !== "Walls, doors and windows")).toBe(true);
    expect(await reference({ topic: "Sheets per level" })).toMatchObject({ kind: "recipe", example: expect.stringContaining("defineScript") });
  });

  it("distinguishes an app action, a disabled runner and a model prerequisite", async () => {
    const exchange = await reference({ stage: "exchange" }, false);
    expect(exchange.recipes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "IFC export and import (app steps)", capability: expect.objectContaining({ status: "app_step" }) }),
      expect.objectContaining({ name: "Imports", capability: expect.objectContaining({ status: "script_unavailable", reason: expect.stringContaining("--no-scripts") }) }),
    ]));
    const model = await reference({ stage: "model" });
    expect(model.recipes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Rooftop unit", capability: expect.objectContaining({ status: "needs_model_content" }) }),
    ]));
  });
});
