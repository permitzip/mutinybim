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
import { KIT_RECIPES, RECIPE_STAGES, recipesForStage } from "@permitzip/bim-script";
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

  async function reference(args: Body, ready = true): Promise<Body> {
    const runner = ready ? idleRunner : { ...idleRunner, availability: async () => ({ ok: false as const, reason: "Synthetic runner not installed" }) };
    const server = createBimToolServer({ host: createLocalHost({ server: models, repoRoot: REPO_ROOT, runner, approve: "auto" }), schemas: LOCAL_SCHEMAS });
    const c = new Client({ name: "did-you-mean", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), c.connect(a)]);
    const res = (await c.callTool({ name: "bim_script_reference", arguments: args })) as { content?: { text?: string }[] };
    await c.close();
    return JSON.parse(res.content?.[0]?.text ?? "{}") as Body;
  }

  it("classifies every authored worked recipe exactly once", () => {
    expect(RECIPE_STAGES.flatMap((stage) => recipesForStage(stage).map((row) => row.recipe.name)).sort())
      .toEqual(KIT_RECIPES.map((recipe) => recipe.name).sort());
  });

  it("searches inside one stage, describes declared pack gaps and gives a stable content revision", async () => {
    const args = { stage: "model", search: "rooftop unit", target_add_ons: ["architecture"] };
    const answer = await reference(args);
    expect(answer).toMatchObject({
      stage: "model", declared_target_add_ons: ["architecture"],
      recipes: [{
        name: "Rooftop unit", required_add_ons: ["mechanical"], revision: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        capability: { status: "missing_from_target", missing: ["mechanical"] },
      }],
    });
    const present = await reference({ ...args, target_add_ons: ["mechanical"] });
    expect(present.recipes).toEqual([expect.objectContaining({
      revision: (answer.recipes as { revision: string }[])[0]?.revision,
      capability: expect.objectContaining({ status: "needs_model_content" }),
    })]);
  });

  it("distinguishes manual app steps from a missing script runner without affecting saved state", async () => {
    const before = await models.head("demo");
    const answer = await reference({ stage: "exchange" }, false);
    expect(answer.recipes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "IFC export and import (app steps)", capability: expect.objectContaining({ status: "app_step" }) }),
      expect.objectContaining({ name: "CAD link", capability: expect.objectContaining({ status: "script_unavailable", reason: expect.stringContaining("Synthetic runner not installed") }) }),
    ]));
    expect(await models.head("demo")).toEqual(before);
  });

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
});
