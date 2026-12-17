/**
 * @jest-environment node
 *
 * Automated checks on a merge proposal, like CI on a pull request: proposing a
 * branch into Main through the script path runs the clash, validation and
 * Print Proof checks over what the branch changed and attaches them to the
 * proposal. A script reads them on the branch's `proposal` in `branches.list`
 * from Main or a branch of the same model, never from another model. They
 * never block the merge.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
const FT = 304.8;

type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

function script(body: string, reads = "{}"): string {
  return [
    'import { defineScript, branches } from "@permitzip/bim-script";',
    "export default defineScript({",
    '  kind: "layout",',
    `  reads: ${reads},`,
    "  parameters: {},",
    "  run(ctx) {",
    `    ${body}`,
    "  },",
    "});",
    "",
  ].join("\n");
}

const duct = (prefix: string, kind: "supply_air" | "return_air", from: [number, number], to: [number, number]) =>
  `ctx.edit({ type: "route_run", idPrefix: "${prefix}", levelId: "level-1", domain: "duct", size: { shape: "rect", width: ${20 * 25.4}, height: ${12 * 25.4} }, elevationMm: ${9 * FT}, system: { id: "sys-${kind}", kind: "${kind}", name: "${kind}" }, points: [{ x: ${from[0] * FT}, y: ${from[1] * FT} }, { x: ${to[0] * FT}, y: ${to[1] * FT} }] });`;

describe("merge proposal checks (script path)", () => {
  let models: LocalModelServer;
  let client: Client;
  const call = async (name: string, args: Body) => bodyOf(await client.callTool({ name, arguments: args }));
  const runAndApply = async (model_id: string, source: string, reads: Body = {}) => {
    const preview = await call("bim_run_script", { model_id, script: { source, reads } });
    expect(preview).toMatchObject({ status: "previewed" });
    return call("bim_apply_output", (preview.apply_with as { args: Body }).args);
  };
  const proposals = async (model_id: string) => {
    const read = await call("bim_run_script", { model_id, script: { source: script('ctx.report("proposals", branches.list(ctx).flatMap((b) => b.proposal ? [{ ...b.proposal, branchName: b.name }] : []));'), reads: {} } });
    expect(read).toMatchObject({ status: "reported" });
    return ((read.report as { value: unknown }[])[0]?.value ?? []) as Body[];
  };

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(starterModel("checks"));
    await models.seed(starterModel("other"));
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    client = new Client({ name: "merge-proposal-checks", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  }, 120_000);

  afterAll(async () => {
    await client.close();
    await models.close();
  });

  it("attaches clash findings over what the branch changed and reads them back on branches.list", async () => {
    // An old clash on Main, far from the branch's change: not the branch's to answer for.
    expect(await runAndApply("checks", script(`${duct("old-sa", "supply_air", [300, 10], [340, 10])} ${duct("old-ra", "return_air", [320, 0], [320, 30])} ctx.label("Old clash");`, "{ levels: true }"), { levels: true })).toMatchObject({ status: "saved" });
    expect(await runAndApply("checks", script('branches.create(ctx, { name: "Duct reroute" }); ctx.label("Start");'))).toMatchObject({ branch_result: "started" });
    expect(await proposals("checks")).toEqual([]);

    // The branch's change: a return duct across a supply duct.
    expect(await runAndApply("checks", script(`${duct("sa1", "supply_air", [10, 10], [50, 10])} ${duct("ra1", "return_air", [30, 0], [30, 30])} ctx.label("Reroute");`, "{ levels: true }"), { levels: true })).toMatchObject({ status: "saved" });

    const proposed = await runAndApply("checks", script('branches.proposeMerge(ctx, { summary: "Reroute the return duct" }); ctx.label("Propose");'));
    expect(proposed).toMatchObject({ status: "saved", action: "propose_merge", branch_result: "proposed" });
    const checks = proposed.checks as { blocking: boolean; total: number; counts: Body; checks: Record<string, { ran: boolean }>; top: { check: string; rule: string; elementIds: string[] }[]; words: string };
    expect(checks).toBeDefined();
    expect(checks.blocking).toBe(false);
    expect(checks.checks.clash?.ran).toBe(true);
    expect(checks.checks.validation?.ran).toBe(true);
    expect(checks.checks.sheet?.ran).toBe(true);
    const clashes = checks.top.filter((f) => f.check === "clash" && f.rule === "clash-hard");
    expect(clashes.length).toBeGreaterThan(0);
    expect(clashes.every((f) => f.elementIds.some((id) => id.startsWith("sa1") || id.startsWith("ra1")))).toBe(true);
    expect(checks.top.some((f) => f.elementIds.some((id) => id.startsWith("old-")))).toBe(false);
    expect(String(proposed.message)).toContain("Automated checks:");
    expect(String(proposed.message)).toContain("don't block the merge");

    // Read back on the branch, and from Main: the same proposal and checks.
    const onBranch = await proposals("checks");
    expect(onBranch).toHaveLength(1);
    expect(onBranch[0]).toMatchObject({ id: proposed.proposal_id, branchName: "Duct reroute", summary: "Reroute the return duct", checks });
    expect(await runAndApply("checks", script('branches.checkout(ctx, { target: "main" }); ctx.label("Main");'))).toMatchObject({ branch_result: "checked_out" });
    expect((await proposals("checks"))[0]).toMatchObject({ id: proposed.proposal_id, checks });

    // Another model never sees them.
    expect(await proposals("other")).toEqual([]);
  }, 180_000);

  it("keeps one record per branch: proposing again refreshes it under the same id", async () => {
    expect(await runAndApply("checks", script('branches.checkout(ctx, { target: "Duct reroute" }); ctx.label("Back");'))).toMatchObject({ branch_result: "checked_out" });
    const before = await proposals("checks");
    const again = await runAndApply("checks", script('branches.proposeMerge(ctx, { summary: "Second look" }); ctx.label("Propose again");'));
    expect(again).toMatchObject({ branch_result: "proposed", proposal_id: before[0]?.id });
    const after = await proposals("checks");
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: before[0]?.id, summary: "Second look" });
  }, 120_000);
});
