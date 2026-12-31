/**
 * SPDX-License-Identifier: Apache-2.0
 * @jest-environment node
 */
import { resolve } from "node:path";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { AgentSession } from "@permitzip/bim-sync";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel } from "@permitzip/bim-mcp/local";

type Body = Record<string, unknown>;

it("binds parentOnly to the approved branch_create and reads the saved policy back", async () => {
  installFirstPartyAddOns();
  const model_id = "branch-parent-only";
  const models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
  const client = new Client({ name: "parent-only", version: "1.0.0" }, { capabilities: { elicitation: {} } });
  const prompts: string[] = [];
  const requests = jest.spyOn(AgentSession.prototype, "request");
  const creates = () => requests.mock.calls.map(([msg]) => msg).filter(msg => msg.type === "branch_create");
  const call = async (name: string, args: Body) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { text: string }[];
    return JSON.parse(content[0]!.text) as Body;
  };
  const run = (body: string) => call("bim_run_script", {
    model_id, branch: "main",
    script: { source: `import { defineScript, branches } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { ${body} } });` },
  });
  const apply = (preview: Body) => call("bim_apply_output", (preview.apply_with as { args: Body }).args);
  try {
    await models.seed(starterModel(model_id));
    const host = createLocalHost({ server: models, repoRoot: resolve(__dirname, "../../.."), approve: "ask" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client.setRequestHandler(ElicitRequestSchema, async request => {
      prompts.push(request.params.message);
      return { action: "accept", content: { approve: true } };
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const parent = await apply(await run('branches.create(ctx, { name: "Design" });'));
    const id = (parent.branch as { id: string }).id;
    expect(creates()).toHaveLength(1);
    expect(creates()[0]).not.toHaveProperty("parentOnly");

    const preview = await run('branches.create(ctx, { name: "Controls", from: "Design", parentOnly: true });');
    expect(preview).toMatchObject({
      status: "previewed", create_source: { id }, branch_action: { action: "create", parentOnly: true },
    });
    expect(creates()).toHaveLength(1);
    expect(await apply(preview)).toMatchObject({
      status: "saved", branch_result: "started", branch: { parent_id: id, return_policy: "parent_only" },
    });
    expect(prompts.at(-1)).toMatch(/merge only into its original parent/i);
    expect(creates()[1]).toMatchObject({ from: id, name: "Controls", parentOnly: true });
    const list = await run('ctx.report("children", branches.list(ctx).filter(b => b.name === "Controls"));');
    expect(list.report).toMatchObject([{ value: [{ parentId: id, returnPolicy: "parent_only" }] }]);

    const top = await run('branches.create(ctx, { name: "Top", parentOnly: true });');
    expect(top).toMatchObject({ status: "has_issues", message: expect.stringContaining("Main") });
    expect(top.apply_with).toBeUndefined();
    jest.spyOn(AgentSession.prototype, "branchParentOnlyAvailable").mockReturnValue(false);
    const unsupported = await run('branches.create(ctx, { name: "Other", from: "Design", parentOnly: true });');
    expect(unsupported).toMatchObject({ status: "has_issues", message: expect.stringContaining("parentOnly") });
    expect(unsupported.apply_with).toBeUndefined();
    expect(creates()).toHaveLength(2);
  } finally {
    jest.restoreAllMocks();
    await client.close();
    await models.close();
  }
}, 120_000);
