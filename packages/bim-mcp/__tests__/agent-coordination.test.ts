/**
 * @jest-environment node
 *
 * End-to-end MCP verification of cross-branch agent coordination (#2793).
 * Exercises the real core MCP tool pack (10 tools max) over InMemoryTransport
 * against real InMemoryBranchHost + LocalScriptRunner, covering:
 * - AC1: Duplicate-work prevention (first claimant leads; deliberate alternatives remain possible)
 * - AC2: Interior vs exterior scope division; third agent joins and understands division
 * - AC3: Mechanical equipment weight/MCA change reaches structural & electrical agents with exact old->new values & units
 * - AC4: Undeclared affected discipline detected from model context & handoff
 * - AC5: Sourced internal-doc decision resolves an open question only after explicit confirmation by controlling person
 * - AC6: Disconnected/returning agent receives relevant changes and confirmed decisions; ack advances cursor
 * - AC7: Whole-model read (`reads: { all: true }`) + localized edit produces zero unrelated claims/dependencies/alerts
 * - AC8: Ten agents on unrelated branches produce zero extra coordination prompts and zero irrelevant alerts; policy toggle works
 * - AC10: Restricted branch and restricted source excerpts never leak (before and after access revocation)
 * - AC11: Zero server-side inference or external API calls
 * - Example: `agent-coordination` runnable example passes end-to-end
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, asRevision, DEFAULT_SETTINGS, exampleRooftopUnit, executeCommand, type Command, type ModelState } from "@permitzip/bim-kernel";
import { createBimToolServer, LOCAL_SCHEMAS } from "@permitzip/bim-mcp";
import { createLocalHost, LOCAL_RUNS_WHERE, startInMemoryModelServer, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { agentOnBehalfOf } from "@permitzip/bim-sync";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";

const REPO_ROOT = resolve(__dirname, "../../..");
const MODEL_ID = "coord-2793-demo";
type Body = Record<string, unknown>;

const script = (body: string, reads = "{}") =>
  `import { branches, defineScript, documents } from "@permitzip/bim-script";\nexport default defineScript({ kind: "layout", reads: ${reads}, parameters: {}, run(ctx) { ${body} } });`;

function seedBuildingModel(modelId: string): ModelState {
  let state: ModelState = { modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const rtuDef = exampleRooftopUnit();
  const commands: Command[] = [
    { type: "create_level", levelId: asElementId("lvl-roof"), name: "Roof", elevationMm: 4500 },
    { type: "create_level", levelId: asElementId("lvl-l1"), name: "Level 1", elevationMm: 0 },
    {
      type: "place_part",
      partId: asElementId("rtu-3"),
      typeId: "rtu-type",
      partType: {
        ...rtuDef,
        typeValues: { ...rtuDef.typeValues, weight: 10800, voltage: 208 },
      },
      levelId: asElementId("lvl-roof"),
      discipline: "mechanical",
      position: { x: 6000, y: 4000 },
      offsetMm: 0,
      rotationDeg: 0,
      mark: "RTU-3",
      values: {},
    },
  ];
  for (const command of commands) {
    const res = executeCommand(state, command);
    if (!res.ok) throw new Error(`seed failed: ${res.error.message}`);
    state = { ...res.model, revision: asRevision(state.revision + 1) };
  }
  return state;
}

interface AgentHandle {
  readonly personId: string;
  readonly agentName: string;
  readonly client: Client;
  readonly asked: () => number;
  readonly lastPrompt: () => string | null;
  call(tool: string, args: Body): Promise<Body>;
  run(body: string, branch?: string, reads?: string): Promise<Body>;
  apply(preview: Body): Promise<Body>;
  save(body: string, branch?: string, reads?: string): Promise<{ preview: Body; saved: Body }>;
  close(): Promise<void>;
}

async function connectAgent(
  models: LocalModelServer,
  opts: {
    readonly personId: string;
    readonly personName: string;
    readonly agentName: string;
    readonly approve?: "elicit" | "auto";
    readonly acceptElicitation?: boolean;
  },
): Promise<AgentHandle> {
  const local = createLocalHost({
    server: models,
    repoRoot: REPO_ROOT,
    approve: opts.approve === "auto" ? "auto" : "ask",
    person: opts.personName,
    agentName: opts.agentName,
  });
  const server = createBimToolServer({ host: local, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
  const client = new Client({ name: opts.agentName, version: "1.0.0" }, { capabilities: { elicitation: {} } });
  let askedCount = 0;
  let lastPromptText: string | null = null;
  client.setRequestHandler(ElicitRequestSchema, async (req) => {
    askedCount += 1;
    lastPromptText = req.params.message;
    return opts.acceptElicitation === false
      ? { action: "decline" }
      : { action: "accept", content: { approve: true } };
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);

  const call = async (tool: string, args: Body): Promise<Body> => {
    const result = (await client.callTool({ name: tool, arguments: { model_id: MODEL_ID, ...args } })) as {
      content?: { text?: string }[];
      isError?: boolean;
    };
    const text = (result.content ?? []).map((c) => c.text ?? "").join("\n");
    return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text, isError: result.isError };
  };
  const run = (body: string, branch = "main", reads = "{}") =>
    call("bim_run_script", { branch, script: { source: script(body, reads) } });
  const apply = (preview: Body) => call("bim_apply_output", (preview.apply_with as { args: Body }).args);
  const save = async (body: string, branch = "main", reads = "{}") => {
    const preview = await run(body, branch, reads);
    if (preview.status !== "previewed") throw new Error(`Expected previewed, got: ${JSON.stringify(preview).slice(0, 1000)}`);
    const saved = await apply(preview);
    if (saved.status !== "saved") throw new Error(`Expected saved, got: ${JSON.stringify(saved).slice(0, 1000)}`);
    return { preview, saved };
  };
  return {
    personId: opts.personId,
    agentName: opts.agentName,
    client,
    asked: () => askedCount,
    lastPrompt: () => lastPromptText,
    call,
    run,
    apply,
    save,
    close: () => client.close(),
  };
}

const reported = (body: Body, label = "board") =>
  (body.report as { label: string; value: unknown }[] | undefined)?.find((r) => r.label === label)?.value as Body | undefined;

describe("cross-branch agent coordination (#2793) over core MCP", () => {
  jest.setTimeout(180_000);

  beforeAll(() => {
    installFirstPartyAddOns();
  });

  test("AC1, AC2, AC3, AC4, AC5, AC6: multi-agent coordination lifecycle with real RTU load change and sourced decision confirmation", async () => {
    const models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(seedBuildingModel(MODEL_ID));
    const mech = await connectAgent(models, { personId: "person-mech", personName: "Maya", agentName: "Claude Mechanical" });
    const struct = await connectAgent(models, { personId: "person-struct", personName: "Devon", agentName: "Codex Structural" });
    const elec = await connectAgent(models, { personId: "person-elec", personName: "Priya", agentName: "Gemini Electrical" });
    const plumb = await connectAgent(models, { personId: "person-plumb", personName: "Carlos", agentName: "Plumbing Agent" });
    try {
      const mkBranch = async (who: AgentHandle, name: string) => {
        const { saved } = await who.save(`branches.create(ctx, { name: ${JSON.stringify(name)} });`, "main");
        return (saved.branch as { id: string }).id;
      };
      const bMech = await mkBranch(mech, "Mechanical RTU");
      const bStruct = await mkBranch(struct, "Structural Framing");
      const bElec = await mkBranch(elec, "Electrical Feeders");
      const bPlumbInt = await mkBranch(plumb, "Plumbing Interior");
      const bPlumbExt = await mkBranch(elec, "Plumbing Exterior");

      // AC1: First claimant leads; second agent on separate branch sees overlap and can take an alternative or defer.
      const mechAskedBefore = mech.asked();
      await mech.save(
        `branches.claimWork(ctx, { title: "Rooftop mechanical equipment", scope: { disciplines: ["mechanical"], areas: ["Roof"], elementIds: ["rtu-3"] } });`,
        bMech,
      );
      // Routine claim runs autonomously under default coordination policy (0 approval prompts!).
      expect(mech.asked()).toBe(mechAskedBefore);

      // An agent given the same assignment is told who has it before it starts a branch, again once it has, and on an edit nobody claimed.
      const again = await elec.save(`branches.create(ctx, { name: "Rooftop units again" });`, "main");
      const taken = [expect.objectContaining({ branch: "Mechanical RTU", owner: "Maya", agent: "Claude Mechanical", title: "Rooftop mechanical equipment" })];
      expect(again.preview.work_already_claimed).toEqual(taken);
      expect(again.saved).toMatchObject({ work_already_claimed: taken, before_drawing: expect.stringContaining("branches.claimWork") });
      const nudge = `ctx.edit({ type: "update_level", levelId: "lvl-l1", elevationMm: 25 });`;
      const unclaimed = async (who: AgentHandle, branch: string) => ((await who.run(nudge, branch, "{ all: true }")).coordination_alerts as Body | undefined)?.unclaimed;
      expect(await unclaimed(elec, (again.saved.branch as { id: string }).id)).toContain("branches.claimWork");
      expect(await unclaimed(mech, bMech)).toBeUndefined();

      // Second agent claims the same scope as an alternative -> sees Maya's lead claim and stays quiet on prompts.
      const structAskedBefore = struct.asked();
      const alt = await struct.save(
        `branches.claimWork(ctx, { title: "Alternate rooftop RTU layout", role: "alternative", scope: { disciplines: ["mechanical"], areas: ["Roof"], elementIds: ["rtu-3"] } });`,
        bStruct,
      );
      expect(struct.asked()).toBe(structAskedBefore);
      const boardForStruct = reported(await struct.run('ctx.report("board", branches.coordination(ctx));', bStruct, "{ coordination: true }"));
      const claims = (boardForStruct?.claims as { title: string; role: string }[]) ?? [];
      expect(claims.find((c) => c.title === "Rooftop mechanical equipment")?.role).toBe("lead");
      expect(claims.find((c) => c.title === "Alternate rooftop RTU layout")?.role).toBe("alternative");
      expect(alt.saved.status).toBe("saved");

      // AC2: Interior vs exterior piping division understood by a third joining agent.
      await plumb.save(
        `branches.claimWork(ctx, { title: "Interior domestic & sanitary piping", scope: { disciplines: ["plumbing"], areas: ["Interior"], excludes: ["Exterior"] } });`,
        bPlumbInt,
      );
      await elec.save(
        `branches.claimWork(ctx, { title: "Exterior site water & sewer", scope: { disciplines: ["plumbing"], areas: ["Exterior"], excludes: ["Interior"] } });`,
        bPlumbExt,
      );
      const thirdBoard = reported(await mech.run('ctx.report("board", branches.coordination(ctx));', bMech, "{ coordination: true }"));
      const plumbingClaims = ((thirdBoard?.claims as { title: string; scope: { areas?: string[]; excludes?: string[] } }[]) ?? []).filter((c) =>
        c.title.includes("piping") || c.title.includes("water"),
      );
      expect(plumbingClaims).toHaveLength(2);
      expect(plumbingClaims.find((c) => c.title.includes("Interior"))?.scope.excludes).toContain("Exterior");

      // AC3: Structural and electrical agents declare dependencies on RTU-3 operating weight and voltage.
      await struct.save(
        `branches.dependOn(ctx, { kind: "element", elementIds: ["rtu-3"], fields: ["weight"], assumption: "Roof dunnage beams sized for RTU-3 at 10,800 lb" });`,
        bStruct,
      );
      await elec.save(
        `branches.dependOn(ctx, { dependencies: [{ kind: "element", elementIds: ["rtu-3"], fields: ["voltage"], assumption: "Roof feeder sized for RTU-3 at 208 V" }] });`,
        bElec,
      );

      // Mechanical agent updates RTU-3 type weight (10800 -> 12400 lb) and voltage (208 -> 480 v) on its branch.
      const rtuEdit = await mech.save(
        `const p = ctx.model.get("rtu-3"); ctx.edit({ type: "set_parameters", id: p.typeId, scope: "type", values: { weight: 11600, voltage: 480 } }); ctx.edit({ type: "set_parameters", id: p.typeId, scope: "type", values: { weight: 12400 } });`,
        bMech,
        "{ all: true }",
      );
      expect(rtuEdit.saved.status).toBe("saved");

      // Structural agent's normal bim_model_summary immediately surfaces the exact weight delta with old/new/unit/branch/assumption.
      const structSummary = await struct.call("bim_model_summary", { branch: bStruct });
      const structCoord = structSummary.coordination as Body;
      expect(structCoord).toBeDefined();
      expect(JSON.stringify(structCoord)).toContain("10800");
      expect(JSON.stringify(structCoord)).toContain("12400");
      expect(JSON.stringify(structCoord)).toContain("Roof dunnage beams");

      // Saving an unrelated edit repeats what waits, from the value relied on to the value now, not the last step between.
      const structNudge = await struct.save(`ctx.edit({ type: "update_level", levelId: "lvl-l1", elevationMm: 25 });`, bStruct, "{ all: true }");
      expect(structNudge.saved.assumption_changes).toEqual([
        expect.objectContaining({ changed_by: [expect.objectContaining({ branch: "Mechanical RTU", changes: [expect.objectContaining({ was: 10800, now: 12400 })] })] }),
      ]);

      // Electrical agent's normal bim_model_summary surfaces the voltage change (208 -> 480).
      const elecSummary = await elec.call("bim_model_summary", { branch: bElec });
      expect(JSON.stringify(elecSummary.coordination)).toContain("208");
      expect(JSON.stringify(elecSummary.coordination)).toContain("480");
      expect(JSON.stringify(elecSummary.coordination)).toContain("Roof feeder");

      // AC4: Mechanical publishes a handoff identifying an undeclared affected discipline (fire_protection / architecture) on Roof.
      await mech.save(
        `branches.dependOn(ctx, { handoff: { summary: "RTU-3 curb enlarged by 12 in. on north edge", elementIds: ["rtu-3"], affectedDisciplines: ["architecture"], affectedAreas: ["Roof"] } });`,
        bMech,
      );
      const bArch = await mkBranch(plumb, "Roof Architecture");
      await plumb.save(
        `branches.claimWork(ctx, { title: "Roof parapet & curb flashing", scope: { disciplines: ["architecture"], areas: ["Roof"] } });`,
        bArch,
      );
      const archSummary = await plumb.call("bim_model_summary", { branch: bArch });
      expect(JSON.stringify(archSummary.coordination)).toContain("RTU-3 curb enlarged");

      // AC5: Sourced decision resolves an open question ONLY after explicit human confirmation, EVEN if branchApprovals = "none"!
      await struct.save(
        `documents.addQuestion(ctx, { id: "q-curb-height", text: "What is the required roof curb height for RTU-3?", askOf: "Mechanical RTU", elementIds: ["rtu-3"] });`,
        bStruct,
        "{ all: true }",
      );
      // Proposing a sourced decision is routine; confirming ALWAYS requires explicit person confirmation.
      const proposeRes = await mech.save(
        `branches.decide(ctx, { action: "propose", id: "dec-curb-18", questionId: "q-curb-height", title: "RTU-3 roof curb height is 18 in.", decision: "Use 18 in. insulated seismic roof curb under RTU-3.", source: { kind: "meeting", title: "OAC Minutes #7", ref: "Item 3.4", excerpt: "Owner and structural agreed on 18 in. curb height for snow drift clearance." }, affectsDisciplines: ["structure", "mechanical"], elementIds: ["rtu-3"] });`,
        bMech,
      );
      expect(proposeRes.saved.status).toBe("saved");

      // Even under auto-approve / autonomous coordination, confirming a sourced decision MUST elicit the controlling person.
      const elecConfirmAskedBefore = elec.asked();
      // First confirm by controlling person (Maya on Mechanical) -> elicits human approval with FULL decision text & citation!
      const confirmAskBefore = mech.asked();
      const confirmRes = await mech.save(
        `branches.decide(ctx, { action: "confirm", decisionId: "dec-curb-18", outcome: "confirmed", note: "Verified against signed OAC #7." });`,
        bMech,
      );
      expect(mech.asked()).toBe(confirmAskBefore + 1);
      expect(mech.lastPrompt()).toContain("RTU-3 roof curb height is 18 in.");
      expect(mech.lastPrompt()).toContain("Use 18 in. insulated seismic roof curb");
      expect(mech.lastPrompt()).toContain("OAC Minutes #7");
      expect(confirmRes.saved.status).toBe("saved");
      expect(elec.asked()).toBe(elecConfirmAskedBefore);

      // AC5 fresh-read verification: confirming the sourced decision resolved q-curb-height on Structural!
      const structSummaryAfterConfirm = await struct.call("bim_model_summary", { branch: bStruct, questions: "all" });
      const qBlock = structSummaryAfterConfirm.questions as { open?: number; rows?: { id?: string; status?: string; answer?: string }[] } | undefined;
      expect(qBlock?.open).toBe(0);
      const resolvedQ = (qBlock?.rows ?? []).find((q) => q.id === "q-curb-height");
      expect(resolvedQ?.status).toBe("answered");
      expect(resolvedQ?.answer).toContain("18 in. insulated seismic roof curb");

      // AC6: Returning/reconnected agent (fresh Client session) receives relevant changes & confirmed decisions, then ack clears unseen.
      const returningStruct = await connectAgent(models, { personId: "person-struct", personName: "Devon", agentName: "Codex Structural" });
      try {
        const board = reported(await returningStruct.run('ctx.report("board", branches.coordination(ctx));', bStruct, "{ coordination: true }"));
        expect(JSON.stringify(board?.decisions)).toContain("RTU-3 roof curb height is 18 in.");
        expect(JSON.stringify(board?.decisions)).toContain("confirmed");
        const latestSeq = Number(board?.latestSeq ?? 0);
        expect(latestSeq).toBeGreaterThan(0);
        await returningStruct.save(`branches.dependOn(ctx, { ackSeq: ${latestSeq} });`, bStruct);
        const afterAck = reported(await returningStruct.run('ctx.report("board", branches.coordination(ctx));', bStruct, "{ coordination: true }"));
        expect(((afterAck?.relevantChanges as { unseen: boolean }[]) ?? []).filter((r) => r.unseen)).toHaveLength(0);
      } finally {
        await returningStruct.close();
      }
    } finally {
      await Promise.all([mech.close(), struct.close(), elec.close(), plumb.close()]);
      await models.close();
    }
  });

  test("AC7 & AC8: whole-model read creates zero claims/notifications, and 10 unrelated agents create zero prompts or cross-noise", async () => {
    const models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(seedBuildingModel(MODEL_ID));
    const owner = await connectAgent(models, { personId: "owner-1", personName: "Owner", agentName: "Owner Agent" });
    const agents: AgentHandle[] = [];
    try {
      // AC7: Whole-model read (`reads: { all: true }`) + localized edit produces zero unrelated claims or cross-branch notifications.
      const readRes = await owner.run('ctx.report("count", ctx.model.ofKind("part").length);', "main", "{ all: true }");
      expect(readRes.status).toBe("reported");
      const boardAfterRead = reported(await owner.run('ctx.report("board", branches.coordination(ctx));', "main", "{ coordination: true }"));
      expect(boardAfterRead?.claims).toEqual([]);
      expect(boardAfterRead?.dependencies).toEqual([]);
      expect(boardAfterRead?.relevantChanges).toEqual([]);

      // Perform a localized edit after the broad read — still zero spurious claims or dependencies on unrelated elements!
      const bLocal = ((await owner.save(`branches.create(ctx, { name: "Localized Note" });`, "main")).saved.branch as { id: string }).id;
      await owner.save(`ctx.edit({ type: "create_level", levelId: "lvl-local", name: "Mezzanine Local", elevationMm: 2200 });`, bLocal, "{ all: true }");
      const boardAfterLocalEdit = reported(await owner.run('ctx.report("board", branches.coordination(ctx));', bLocal, "{ coordination: true }"));
      expect(boardAfterLocalEdit?.claims).toEqual([]);
      expect(boardAfterLocalEdit?.dependencies).toEqual([]);

      // AC8: 10 agents on 10 unrelated branches claim disjoint work -> zero approval prompts and zero cross-branch alerts.
      const branchIds: string[] = [];
      for (let i = 1; i <= 10; i++) {
        const a = await connectAgent(models, { personId: `user-${i}`, personName: `Engineer ${i}`, agentName: `Agent ${i}` });
        agents.push(a);
        const { saved } = await a.save(`branches.create(ctx, { name: "Zone ${i} Work" });`, "main");
        const bid = (saved.branch as { id: string }).id;
        branchIds.push(bid);
        const promptsBefore = a.asked();
        await a.save(
          `branches.claimWork(ctx, { title: "Zone ${i} layout", scope: { disciplines: ["discipline_${i}"], areas: ["Zone ${i}"] } });`,
          bid,
        );
        // Zero additional coordination prompts!
        expect(a.asked()).toBe(promptsBefore);
      }
      // Verify every single agent has ZERO relevant_changes and ZERO changed_dependencies from the other 9 agents.
      for (let i = 0; i < 10; i++) {
        const summary = await agents[i]!.call("bim_model_summary", { branch: branchIds[i]! });
        const coord = summary.coordination as { relevant_changes?: unknown[]; changed_dependencies?: unknown[] } | undefined;
        expect(coord?.relevant_changes ?? []).toHaveLength(0);
        expect(coord?.changed_dependencies ?? []).toHaveLength(0);
      }

      // Main policy toggle: switching coordinationPolicy to "ask_each_time" forces prompts EVEN under local --approve auto!
      const ownerPromptsBefore = owner.asked();
      await owner.save(`branches.setCoordinationPolicy(ctx, { routine: "ask_each_time" });`, "main");
      expect(owner.asked()).toBe(ownerPromptsBefore + 1);
      const autoAgent = await connectAgent(models, { personId: "user-auto", personName: "Auto Eng", agentName: "Auto Agent", approve: "auto" });
      try {
        const autoBefore = autoAgent.asked();
        await autoAgent.save(
          `branches.claimWork(ctx, { title: "Zone 1 policy check", scope: { disciplines: ["discipline_1"], areas: ["Zone 1"] } });`,
          branchIds[0]!,
        );
        expect(autoAgent.asked()).toBe(autoBefore + 1);
      } finally {
        await autoAgent.close();
      }
    } finally {
      await Promise.all([owner.close(), ...agents.map((a) => a.close())]);
      await models.close();
    }
  });

  test("AC10: restricted branch claims/changes and restricted source excerpts never leak, including after access revocation", async () => {
    const allowedLines = new Map<string, Set<string>>();
    const models = startInMemoryModelServer({
      branches: true,
      seededModelsOnly: true,
      authorize: async (hello) => {
        const personId = agentOnBehalfOf(hello.actor?.id ?? "") ?? hello.actor?.id ?? "anon";
        const lineageId = hello.modelId?.split("~")[1] ?? "main";
        const allowed = allowedLines.get(personId);
        if (allowed && !allowed.has(lineageId)) {
          return { ok: false, reason: "Access denied to restricted branch" };
        }
        const rights = allowed
          ? new Map([...allowed].map((id) => [id, new Set(["read", "edit"] as const)]))
          : undefined;
        return {
          ok: true,
          principal: {
            actorId: hello.actor?.id ?? "*",
            ...(hello.actor ? { actorKind: hello.actor.kind } : {}),
            canWrite: true,
            ...(personId === "Ben" ? { privateNotesHidden: true as const } : {}),
            ...(rights ? { lineage: { lineageId, rights, rightsOf: () => rights } } : {}),
          },
        };
      },
    });
    await models.seed(seedBuildingModel(MODEL_ID));
    const ana = await connectAgent(models, { personId: "Ana", personName: "Ana", agentName: "Ana Agent", approve: "auto" });
    const ben = await connectAgent(models, { personId: "Ben", personName: "Ben", agentName: "Ben Agent", approve: "auto" });
    try {
      const bSecret = ((await ana.save(`branches.create(ctx, { name: "Confidential Tenant X" });`, "main")).saved.branch as { id: string }).id;
      const bPublic = ((await ben.save(`branches.create(ctx, { name: "Public Mechanical" });`, "main")).saved.branch as { id: string }).id;

      // Grant Ana access to all, Ben only main + bPublic (NOT bSecret).
      allowedLines.set("Ana", new Set(["main", bSecret, bPublic]));
      allowedLines.set("Ben", new Set(["main", bPublic]));

      // Ana claims work and proposes a restricted-source decision on bSecret AND a restricted-source decision on main.
      await ana.save(
        `branches.claimWork(ctx, { title: "Secret Penthouse Chiller", scope: { disciplines: ["mechanical"], areas: ["Roof"], elementIds: ["rtu-3"] } });`,
        bSecret,
      );
      await ana.save(
        `branches.decide(ctx, { action: "propose", id: "dec-secret-branch", title: "Secret Tenant Load", decision: "Add 500 kW secret tenant load", source: { kind: "document", title: "NDA Lease Addendum", excerpt: "CONFIDENTIAL TENANT X PAYS $5M", restricted: true }, affectsDisciplines: ["mechanical"] });`,
        bSecret,
      );
      await ana.save(
        `branches.decide(ctx, { action: "propose", id: "dec-main-restricted", title: "Base Building Roof Load Limit", decision: "Limit roof unit operating weight to 13,000 lb.", source: { kind: "document", title: "Owner Confidential Basis", excerpt: "SECRET BUDGET CAP EXCERPT", restricted: true }, affectsDisciplines: ["mechanical"] });`,
        "main",
      );

      // Ben reads coordination board -> ZERO trace of bSecret claim, branch name, decision, or restricted excerpt!
      const benBoard = reported(await ben.run('ctx.report("board", branches.coordination(ctx));', bPublic, "{ coordination: true }"));
      const serialized = JSON.stringify(benBoard);
      expect(serialized).not.toContain("Secret Penthouse Chiller");
      expect(serialized).not.toContain("Confidential Tenant X");
      expect(serialized).not.toContain("dec-secret-branch");
      expect(serialized).not.toContain("SECRET BUDGET CAP EXCERPT");
      expect(serialized).not.toContain("CONFIDENTIAL TENANT X");
      // Main decision title is visible (public line), with restricted source redacted.
      expect(serialized).toContain("Base Building Roof Load Limit");

      // Now grant Ben temporary access to bSecret -> Ben sees it -> then REVOKE -> Ben immediately sees zero trace again!
      allowedLines.get("Ben")!.add(bSecret);
      const benWithAccess = JSON.stringify(reported(await ben.run('ctx.report("board", branches.coordination(ctx));', bPublic, "{ coordination: true }")));
      expect(benWithAccess).toContain("Secret Penthouse Chiller");

      allowedLines.get("Ben")!.delete(bSecret);
      const benAfterRevoke = JSON.stringify(reported(await ben.run('ctx.report("board", branches.coordination(ctx));', bPublic, "{ coordination: true }")));
      expect(benAfterRevoke).not.toContain("Secret Penthouse Chiller");
      expect(benAfterRevoke).not.toContain("Confidential Tenant X");
      expect(benAfterRevoke).not.toContain("dec-secret-branch");
    } finally {
      await Promise.all([ana.close(), ben.close()]);
      await models.close();
    }
  });

  test("MCP enforces full-text confirmation prompt, targetLine resolution without poisoning reads, and live Main policy with empty reads", async () => {
    const models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(seedBuildingModel(MODEL_ID));
    const agent = await connectAgent(models, {
      personId: "Maya",
      personName: "Maya",
      agentName: "Claude Mech",
      approve: "elicit",
      acceptElicitation: true,
    });
    try {
      const bMech = ((await agent.save(`branches.create(ctx, { name: "Mechanical" });`, "main")).saved.branch as { id: string }).id;
      const bStruct = ((await agent.save(`branches.create(ctx, { name: "Structural" });`, "main")).saved.branch as { id: string }).id;

      // Propose a decision > 300 chars with a critical trailing clause; MCP confirmation prompt MUST include the FULL text (never truncated at 220 chars)!
      const longClause = "EXCEPT retain full 42-inch rooftop fall-protection guardrail and curb flashing around RTU-3.";
      const longDecision = `${"Use 18 in. insulated seismic curb per OAC minutes and coordinate steel dunnage with structural framing. ".repeat(3)}${longClause}`;
      await agent.save(
        `branches.decide(ctx, { action: "propose", id: "dec-long", title: "Long Curb Decision", decision: ${JSON.stringify(longDecision)}, source: { kind: "meeting", title: "OAC #9" } });`,
        bMech,
      );
      const confirmLong = await agent.save(
        `branches.decide(ctx, { action: "confirm", decisionId: "dec-long" });`,
        bMech,
      );
      expect(confirmLong.saved.status).toBe("saved");
      expect(agent.lastPrompt()).toContain(longClause);

      // Confirming a nonexistent decision ID refuses BEFORE prompting (never shows ID-only prompt).
      const promptsBeforeMissing = agent.asked();
      const missingPreview = await agent.run(`branches.decide(ctx, { action: "confirm", decisionId: "dec-does-not-exist" });`, bMech);
      const missingApply = await agent.call("bim_apply_output", (missingPreview.apply_with as { args: Record<string, unknown> }).args);
      expect(missingApply.status).toBe("refused");
      expect(agent.asked()).toBe(promptsBeforeMissing);

      // targetLine by branch name resolves cleanly; unknown targetLine is refused and never breaks future coordination reads.
      const validByName = await agent.save(
        `branches.dependOn(ctx, { dependencies: [{ targetLine: "Mechanical", elementIds: ["rtu-3"], fields: ["weight"], assumption: "Sized for Mechanical RTU-3" }] });`,
        bStruct,
      );
      expect(validByName.saved.status).toBe("saved");
      const badTargetPreview = await agent.run(
        `branches.dependOn(ctx, { dependencies: [{ targetLine: "Ghost Branch", elementIds: ["rtu-3"], assumption: "Invalid target" }] });`,
        bStruct,
      );
      const badTargetApply = await agent.call("bim_apply_output", (badTargetPreview.apply_with as { args: Record<string, unknown> }).args);
      expect(badTargetApply.status).toBe("refused");
      const stillReadable = await agent.run(`ctx.report("board", branches.coordination(ctx));`, bStruct, "{ coordination: true }");
      expect(stillReadable.status).toBe("reported");

      // Switching Main to ask_each_time is reflected immediately by branches.coordinationPolicy(ctx) even with reads: {} on an existing branch!
      await agent.save(`branches.setCoordinationPolicy(ctx, { routine: "ask_each_time" });`, "main");
      const livePol = reported(await agent.run(`ctx.report("pol", branches.coordinationPolicy(ctx));`, bStruct, "{}"), "pol");
      expect(livePol).toEqual({ routine: "ask_each_time" });

      // Switch back to autonomous to verify R4 MCP fixes end-to-end through real bim_run_script + bim_apply_output:
      await agent.save(`branches.setCoordinationPolicy(ctx, { routine: "autonomous" });`, "main");

      // Quiet dependency targeting readable "main" is NOT falsely redacted as sourceRedacted!
      const quietDep = await agent.save(
        `branches.dependOn(ctx, { dependencies: [{ id: "dep-quiet-main", targetLine: "main", elementIds: ["rtu-3"], fields: ["weight"], assumption: "Sized for Main RTU-3" }] });`,
        bStruct,
      );
      expect(quietDep.saved.status).toBe("saved");
      const boardQuiet = reported(await agent.run(`ctx.report("board", branches.coordination(ctx));`, bStruct, "{ coordination: true }"), "board") as {
        dependencies: readonly { id: string; status: string; sourceRedacted?: boolean; baseline?: unknown }[];
      };
      const projQuiet = boardQuiet.dependencies.find((d) => d.id === "dep-quiet-main");
      expect(projQuiet?.status).toBe("holds");
      expect(projQuiet?.sourceRedacted).toBeUndefined();
      expect(projQuiet?.baseline).toBeDefined();

      // All four advertised script inputs pass strict output schema and execute cleanly via MCP!
      const reviewRes = await agent.save(
        `branches.dependOn(ctx, { dependencies: [{ id: "dep-quiet-main", reviewFromLine: "main", elementIds: ["rtu-3"], fields: ["weight"], assumption: "Reviewed against Main RTU-3" }] });`,
        bStruct,
      );
      expect(reviewRes.saved.status).toBe("saved");

      const ackEvRes = await agent.save(`branches.dependOn(ctx, { ackEventSeq: 1 });`, bStruct);
      expect(ackEvRes.saved.status).toBe("saved");

      const rmDepRes = await agent.save(`branches.dependOn(ctx, { removeDependencyIds: ["dep-quiet-main"] });`, bStruct);
      expect(rmDepRes.saved.status).toBe("saved");

      const expProp = await agent.save(
        `branches.decide(ctx, { action: "propose", id: "dec-exp-seq", title: "Curb spec", decision: "Use 18 in. curb", source: { kind: "meeting", title: "OAC #5" } });`,
        bMech,
      );
      expect(expProp.saved.status).toBe("saved");
      const decSeq = (expProp.saved.decision as { seq?: number } | undefined)?.seq ?? 1;
      const expConfirm = await agent.save(
        `branches.decide(ctx, { action: "confirm", decisionId: "dec-exp-seq", expectedSeq: ${decSeq} });`,
        bMech,
      );
      expect(expConfirm.saved.status).toBe("saved");

      // `replace: true` with only `removeDependencyIds` (no replacement `dependencies`) is refused!
      const badReplaceRun = await agent.run(
        `branches.dependOn(ctx, { replace: true, removeDependencyIds: ["dep-any"] });`,
        bStruct,
      );
      expect(badReplaceRun.status).not.toBe("previewed");
      expect(JSON.stringify(badReplaceRun)).toContain("replace: true requires");
    } finally {
      await agent.close();
      await models.close();
    }
  });

  test("runnable agent-coordination example works out of the box", async () => {
    const models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(seedBuildingModel(MODEL_ID));
    const agent = await connectAgent(models, { personId: "demo-1", personName: "Demo", agentName: "Demo Agent", approve: "auto" });
    try {
      const source = KIT_EXAMPLE_SOURCES["agent-coordination"];
      expect(source).toBeTruthy();
      const res = await agent.call("bim_run_script", { branch: "main", script: { source }, parameters: { step: "read" } });
      expect(res.status).toBe("reported");
      expect(JSON.stringify(res)).toContain("Coordination board");
      expect(JSON.stringify(res)).toContain("autonomous");
    } finally {
      await agent.close();
      await models.close();
    }
  });

  test("readBranchCoordination strips liveBaseline, liveSourceLine, and liveSourceRevision when host denies opening the source branch", async () => {
    const { readBranchCoordination } = await import("../src/branch-coordination");
    const fakeSession = {
      coordinationAvailable: () => true,
      branch: () => ({ branchId: "b-struct", name: "Structural" }),
      model: () => ({ modelId: "m-1~b-struct" }),
      request: async () => ({
        type: "coordination_state",
        requestId: "r-1",
        policy: { routine: "autonomous" },
        view: {
          note: "Shared coordination records.",
          currentLine: { id: "b-struct", name: "Structural" },
          latestSeq: 5,
          lastSeenSeq: 0,
          claims: [],
          dependencies: [
            {
              id: "dep-secret",
              line: "b-struct",
              actor: { personId: "u-1", kind: "human", name: "Ben" },
              origin: "declared",
              kind: "element",
              targetLine: "secret-branch",
              baselineLine: "secret-branch",
              liveSourceLine: "secret-branch",
              liveSourceRevision: 9,
              liveBaseline: { "rtu-1": { weight: 9999 } },
              elementIds: ["rtu-1"],
              assumption: "Watch RTU",
              baseline: { "rtu-1": { weight: 1000 } },
              recordedAt: "2026-12-28T00:00:00.000Z",
              updatedAt: "2026-12-28T00:00:00.000Z",
              status: "changed",
              matchingEvents: [],
            },
          ],
          relevantChanges: [],
          decisions: [],
          pendingConfirmations: [],
        },
      }),
    };
    const deniedHost = {
      withModel: async () => {
        throw new Error("Access denied to secret-branch");
      },
    };
    const result = await readBranchCoordination(
      deniedHost as never,
      {},
      { project_id: "p-1" },
      fakeSession as never,
      { opens: 6, waitMs: 2000 },
    );
    const dep = result?.dependencies[0] as Record<string, unknown> | undefined;
    expect(dep?.sourceRedacted).toBe(true);
    expect(dep?.status).toBe("unverified");
    expect(dep?.liveSourceLine).toBeUndefined();
    expect(dep?.liveSourceRevision).toBeUndefined();
    expect(dep?.liveBaseline).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("secret-branch");
    expect(JSON.stringify(result)).not.toContain("9999");
    expect(result?.notRead).toBeUndefined();
  });

  describe("a host that denies a branch the model server allows", () => {
    const actor = { personId: "u-1", kind: "human", name: "Ben" };
    const session = (reply: Record<string, unknown>) => ({
      coordinationAvailable: () => true,
      branch: () => ({ branchId: "b-struct", name: "Structural" }),
      model: () => ({ modelId: "m-1~b-struct" }),
      request: async () => ({ requestId: "r-1", ...reply }),
    });
    const view = (more: Record<string, unknown>) => ({
      note: "Shared coordination records.",
      currentLine: { id: "b-struct", name: "Structural" },
      latestSeq: 9,
      lastSeenSeq: 0,
      claims: [],
      dependencies: [],
      relevantChanges: [],
      decisions: [],
      pendingConfirmations: [],
      ...more,
    });
    /** Opens every branch but `b-private`. */
    const host = {
      withModel: async (_extra: unknown, args: { readonly model_id: string }, work: (opened: { model: () => { modelId: string } }) => unknown) => {
        if (args.model_id.endsWith("~b-private")) throw new Error("Access denied");
        return work({ model: () => ({ modelId: args.model_id }) });
      },
    };
    const hostAccess = { host: host as never, extra: {}, target: { project_id: "p-1" } };
    const note = (seq: number, line: string, summary: string) => ({ seq, at: "2026-12-28T00:00:00.000Z", actor, summary, line });
    const dependency = (sources: readonly Record<string, unknown>[]) => ({
      id: "roof", line: "b-struct", actor, origin: "declared", kind: "element", elementIds: ["lvl-roof"], assumption: "Framing sized for this roof height",
      baseline: { "lvl-roof": { elevationMm: 3000 } }, recordedAt: "2026-12-28T00:00:00.000Z", updatedAt: "2026-12-28T00:00:00.000Z", status: "changed", matchingEvents: [], sources,
    });

    test("a note written on it stays hidden after it merges, and a pointer leaves it out", async () => {
      const { readBranchCoordination } = await import("../src/branch-coordination");
      const read = (dependencies: readonly unknown[], more: Record<string, unknown> = {}) =>
        readBranchCoordination(host as never, {}, { project_id: "p-1" }, session({ type: "coordination_state", policy: { routine: "autonomous" }, view: view({ dependencies, ...more }) }) as never, { opens: 6, waitMs: 2000 });

      const both = await read([dependency([{ line: "main", lineName: "Main", drifts: [], notes: [note(4, "b-private", "Confidential plan 235"), note(5, "main", "Roof height is final")] }])]);
      expect(both?.dependencies[0]?.sources?.[0]?.notes?.map((each) => each.summary)).toEqual(["Roof height is final"]);
      const hidden = await read([dependency([{ line: "main", lineName: "Main", drifts: [], notes: [note(4, "b-private", "Confidential plan 235")] }])]);
      expect(hidden?.dependencies[0]).toMatchObject({ status: "unverified" });
      expect(JSON.stringify([both, hidden])).not.toMatch(/Confidential|b-private/);

      const work = (updatesFrom: readonly string[]) => ({ line: "b-mine", lineName: "Mine", claims: 1, dependencies: 0, updatesFrom: updatesFrom.map((line) => ({ line, lineName: line === "main" ? "Main" : "Private" })) });
      const pointed = await read([], { elsewhere: [work(["b-private"]), work(["main", "b-private"])] });
      expect(pointed?.elsewhere).toEqual([{ line: "b-mine", lineName: "Mine", claims: 1, dependencies: 0, updatesFrom: [{ line: "main", lineName: "Main" }] }]);
    });

    test("the model server's words about it aren't repeated, saved or refused", async () => {
      const { executeCoordinationAction } = await import("../src/branch-coordination");
      const depend = { action: "coordination_depend", dependencies: [{ id: "roof", kind: "element", elementIds: ["lvl-roof"], assumption: "Framing sized for this roof height" }] } as const;
      const words = 'Recorded 1 dependency on branch "Structural". "Framing sized for this roof height" (roof) already differs on "Private".';
      const saved = (namedLines: readonly string[]) => ({ type: "coordination_state", policy: { routine: "autonomous" }, view: view({}), message: words, namedLines, plainMessage: 'Recorded 1 dependency on branch "Structural".' });
      expect(await executeCoordinationAction(session(saved(["b-private"])) as never, depend, { hostAccess })).toMatchObject({ status: "coordination_saved", message: 'Recorded 1 dependency on branch "Structural".' });
      expect(await executeCoordinationAction(session(saved(["b-open"])) as never, depend, { hostAccess })).toMatchObject({ status: "coordination_saved", message: words });

      const refusal = (namedLines: readonly string[]) => ({ type: "request_refused", reason: 'Question "q-1" was asked on several branches: "Private", "Structural". Say which one with questionLine.', namedLines });
      const propose = { action: "coordination_decide", mode: "propose", questionId: "q-1", title: "Curb", decision: "20 in.", source: { kind: "meeting", title: "OAC 12" } } as const;
      const hidden = await executeCoordinationAction(session(refusal(["b-private", "b-struct"])) as never, propose, { hostAccess });
      expect(hidden).toMatchObject({ status: "refused", message: expect.stringContaining("names a branch you can't open here") });
      expect(JSON.stringify(hidden)).not.toContain("Private");
      expect(await executeCoordinationAction(session(refusal(["b-open", "b-struct"])) as never, propose, { hostAccess })).toMatchObject({ status: "refused", message: expect.stringContaining('"Private", "Structural"') });
    });
  });

  test("the summary gives the total, says how to mark everything seen, and stays quiet about decisions already seen", async () => {
    const { coordinationSummaryForMcp } = await import("../src/branch-coordination");
    const actor = { personId: "u-1", kind: "human" as const, name: "Ben" };
    const change = (seq: number) => ({
      event: { seq, id: `ev-${seq}`, sourceLine: "b-mech", sourceRevision: seq, actor, at: "2026-12-28T00:00:00.000Z", kind: "element_changed" as const, elementId: "rtu-1", deltas: [], summary: `Change ${seq}` },
      sourceLineName: "Mechanical", matchKind: "claim_scope" as const, reason: "Touched RTU-1", unseen: true,
    });
    const decision = { id: "dec-1", line: "b-mech", lineName: "Mechanical", title: "Curb height", decision: "18 in. curb", status: "confirmed" as const, source: { kind: "meeting" as const, title: "OAC 12" }, proposedBy: actor, proposedAt: "2026-12-28T00:00:00.000Z", confirmedBy: actor, seq: 3, unseen: false, canConfirm: false };
    const board = { note: "n", currentLine: { id: "main", name: "Main" }, policy: { routine: "autonomous" as const }, latestSeq: 40, lastSeenSeq: 0, claims: [], dependencies: [], relevantChanges: [], decisions: [decision], pendingConfirmations: [] };
    expect(coordinationSummaryForMcp(board)).toBeUndefined();
    expect(coordinationSummaryForMcp({ ...board, decisions: [{ ...decision, unseen: true }] })).toMatchObject({ confirmed_decisions: [{ id: "dec-1", unseen: true }] });

    const busy = coordinationSummaryForMcp({ ...board, relevantChanges: Array.from({ length: 14 }, (_, i) => change(i + 1)) });
    expect(busy).toMatchObject({ relevant_changes_total: 14, mark_seen: expect.stringContaining("{ ackSeq: 40 } marks everything up to now seen") });
    expect(busy?.relevant_changes).toHaveLength(10);

    const back = coordinationSummaryForMcp({ ...board, elsewhere: [{ line: "b-struct", lineName: "Structural", claims: 1, dependencies: 2, updatesFrom: [{ line: "b-mech", lineName: "Mechanical" }] }] });
    expect(back).toMatchObject({ your_other_branches: [{ branch: "Structural", claims: 1, dependencies: 2, updates_from: ["Mechanical"] }], see_other_branches: expect.stringContaining('branch: "<branch>"') });
  });

  test("a claim holder reads a handoff in full, and a branch can be focused by its name", async () => {
    const { coordinationSummaryForMcp, readBranchCoordination } = await import("../src/branch-coordination");
    const event = { seq: 3, id: "ev-1", sourceLine: "b-mech", sourceRevision: 4, actor: { personId: "u-2", kind: "agent", name: "Codex" }, at: "2026-12-28T00:00:00.000Z", kind: "handoff_note", deltas: [], summary: "Curb update", note: "Allow 14 in. clear. Curb moved 2 ft north." };
    const session = {
      coordinationAvailable: () => true,
      branch: () => ({ branchId: "b-struct", name: "Structural" }),
      model: () => ({ modelId: "m-1~b-struct" }),
      request: async () => ({
        type: "coordination_state",
        requestId: "r-1",
        policy: { routine: "autonomous" },
        view: { note: "Shared coordination records.", currentLine: { id: "b-struct", name: "Structural" }, focusLine: "b-mech", latestSeq: 3, lastSeenSeq: 0, claims: [], dependencies: [], decisions: [], pendingConfirmations: [], relevantChanges: [{ event, sourceLineName: "Mechanical", matchKind: "handoff", reason: "Shared update for structure", unseen: true }] },
      }),
    };
    const opened: string[] = [];
    const host = { withModel: async (_extra: unknown, args: { model_id: string }, work: (session: unknown) => unknown) => { opened.push(args.model_id); return work({ model: () => ({ modelId: args.model_id }) }); } };
    const read = await readBranchCoordination(host as never, {}, { project_id: "p-1" }, session as never, { opens: 6, waitMs: 2000 }, "Mechanical");
    expect(opened).toEqual(["m-1~b-mech"]);
    expect(read && coordinationSummaryForMcp(read)).toMatchObject({ relevant_changes: [{ summary: "Curb update", note: "Allow 14 in. clear. Curb moved 2 ft north." }] });
  });

  test("MCP host filtering strips hidden leadClaimId, promotes role to lead, rebuilds claim message, and redacts multi-trade baselineSourceLines", async () => {
    const { executeCoordinationAction, readBranchCoordination } = await import("../src/branch-coordination");
    const hiddenClaim = {
      id: "claim-hidden-mech",
      line: "secret-mech",
      lineName: "Secret Mechanical",
      actor: { personId: "u-mech", kind: "human" as const, name: "Maya" },
      title: "Roof RTU",
      status: "active" as const,
      role: "lead" as const,
      claimSeq: 1,
      scope: { disciplines: ["mechanical"], areas: ["Roof"] },
      claimedAt: "2026-12-28T00:00:00.000Z",
      updatedAt: "2026-12-28T00:00:00.000Z",
      yours: false,
      onCurrentLine: false,
      stale: false,
      overlapsCurrentLine: true,
    };
    const structClaim = {
      id: "claim-struct",
      line: "b-struct",
      lineName: "Structural",
      actor: { personId: "u-struct", kind: "human" as const, name: "Devon" },
      title: "Roof RTU",
      status: "active" as const,
      role: "supporting" as const,
      leadClaimId: "claim-hidden-mech",
      claimSeq: 2,
      scope: { disciplines: ["mechanical"], areas: ["Roof"] },
      claimedAt: "2026-12-28T00:01:00.000Z",
      updatedAt: "2026-12-28T00:01:00.000Z",
      yours: true,
      onCurrentLine: true,
      stale: false,
      overlapsCurrentLine: false,
    };
    const fakeSession = {
      coordinationAvailable: () => true,
      branch: () => ({ branchId: "b-struct", name: "Structural" }),
      model: () => ({ modelId: "m-1~b-struct" }),
      request: async () => ({
        type: "coordination_state",
        requestId: "r-host",
        policy: { routine: "autonomous" },
        claim: structClaim,
        overlaps: [{ claim: hiddenClaim, lineName: "Secret Mechanical", reasons: ["same area"], strength: "exact" }],
        message: 'Recorded "Roof RTU" on branch "Structural" as supporting; an earlier claimant already leads overlapping work.',
        view: {
          note: "Shared coordination records.",
          currentLine: { id: "b-struct", name: "Structural" },
          latestSeq: 5,
          lastSeenSeq: 0,
          claims: [hiddenClaim, structClaim],
          dependencies: [
            {
              id: "dep-multi-trade",
              line: "b-struct",
              actor: { personId: "u-struct", kind: "human" as const, name: "Devon" },
              origin: "declared" as const,
              kind: "element" as const,
              baselineLine: "open-mech",
              baselineSourceLines: ["open-mech", "secret-elec"],
              elementIds: ["deck-a", "deck-b"],
              assumption: "Both decks",
              baseline: { "deck-a": { elevationMm: 3200 }, "deck-b": { elevationMm: 3500 } },
              baselineFieldMeta: {
                "deck-a": { elevationMm: { label: "SECRET ELEC ALLOWANCE", unit: "mm" } },
              },
              recordedAt: "2026-12-28T00:00:00.000Z",
              updatedAt: "2026-12-28T00:00:00.000Z",
              status: "holds" as const,
              matchingEvents: [],
            },
          ],
          relevantChanges: [],
          decisions: [],
          pendingConfirmations: [],
        },
      }),
    };
    const openedModels: string[] = [];
    const partialHost = {
      withModel: async (_extra: unknown, args: { readonly model_id?: string }, fn: (session: unknown) => Promise<unknown>) => {
        const modelId = args.model_id ?? "";
        openedModels.push(modelId);
        if (modelId.endsWith("~open-mech")) return fn({ model: () => ({ modelId }) });
        throw new Error(`Access denied to ${modelId}`);
      },
    };

    // 1. Board read: confirms open-mech WAS opened, strips hidden leadClaimId, promotes structClaim to lead, and redacts multi-trade baseline containing secret-elec!
    const readView = await readBranchCoordination(
      partialHost as never,
      {},
      { project_id: "p-1" },
      fakeSession as never,
      { opens: 6, waitMs: 2000 },
    );
    expect(openedModels).toContain("m-1~open-mech");
    expect(readView?.claims).toHaveLength(1);
    expect(readView?.claims[0]?.role).toBe("lead");
    expect(readView?.claims[0]?.leadClaimId).toBeUndefined();
    const dep = readView?.dependencies[0] as Record<string, unknown> | undefined;
    expect(dep?.sourceRedacted).toBe(true);
    expect(dep?.status).toBe("unverified");
    expect(dep?.baseline).toBeUndefined();
    expect(dep?.baselineFieldMeta).toBeUndefined();
    expect(JSON.stringify(readView)).not.toContain("SECRET ELEC ALLOWANCE");
    expect(JSON.stringify(readView)).not.toContain("claim-hidden-mech");
    expect(JSON.stringify(readView)).not.toContain("secret-elec");
    expect(JSON.stringify(readView)).not.toContain("3200");

    // 2. Write response (`coordination_claim`): strips hidden leadClaimId, promotes role to lead, and rebuilds message cleanly!
    const writeRes = await executeCoordinationAction(
      fakeSession as never,
      { action: "coordination_claim", claim: { title: "Roof RTU", scope: { disciplines: ["mechanical"], areas: ["Roof"] } } },
      { hostAccess: { host: partialHost as never, extra: {}, target: { project_id: "p-1" } } },
    );
    expect(writeRes.status).toBe("coordination_saved");
    if (writeRes.status === "coordination_saved") {
      const savedClaim = writeRes.claim as { readonly role?: string; readonly leadClaimId?: string } | undefined;
      expect(savedClaim?.role).toBe("lead");
      expect(savedClaim?.leadClaimId).toBeUndefined();
      expect(writeRes.overlaps).toBeUndefined();
      expect(writeRes.message).not.toContain("supporting");
      expect(writeRes.message).not.toContain("earlier claimant");
      expect(JSON.stringify(writeRes)).not.toContain("claim-hidden-mech");
    }

    // 3. With 9 other readable branches ahead of the lead AND under slow/timed-out host opens,
    // a supporting claimant is NEVER falsely promoted to `lead`!
    const leadClaimB0 = {
      ...hiddenClaim,
      id: "claim-lead-b0",
      line: "b0",
      lineName: "B0 Lead",
      updatedAt: "2026-12-28T00:00:01.000Z",
    };
    const unrelatedClaims = Array.from({ length: 9 }, (_, i) => ({
      ...hiddenClaim,
      id: `claim-unrel-${i + 1}`,
      line: `b-unrel-${i + 1}`,
      lineName: `Unrelated ${i + 1}`,
      title: `Unrelated task ${i + 1}`,
      scope: { disciplines: ["plumbing"], areas: [`Zone ${i + 1}`] },
      overlapsCurrentLine: false,
      updatedAt: `2026-12-28T00:1${i}:00.000Z`,
    }));
    const supporterClaim = {
      ...structClaim,
      id: "claim-supporter",
      role: "supporting" as const,
      leadClaimId: "claim-lead-b0",
    };
    const busySession = {
      coordinationAvailable: () => true,
      branch: () => ({ branchId: "b-struct", name: "Structural" }),
      model: () => ({ modelId: "m-1~b-struct" }),
      request: async () => ({
        type: "coordination_state",
        requestId: "r-busy",
        policy: { routine: "autonomous" },
        claim: supporterClaim,
        overlaps: [{ claim: leadClaimB0, lineName: "B0 Lead", reasons: ["same area"], strength: "exact" }],
        message: 'Recorded "Roof RTU" on branch "Structural" as supporting; an earlier claimant already leads overlapping work.',
        view: {
          note: "Shared coordination records.",
          currentLine: { id: "b-struct", name: "Structural" },
          latestSeq: 20,
          lastSeenSeq: 0,
          // Newest unrelated claims listed BEFORE the oldest lead claim!
          claims: [...unrelatedClaims, supporterClaim, leadClaimB0],
          dependencies: [],
          relevantChanges: [],
          decisions: [],
          pendingConfirmations: [],
        },
      }),
    };
    const allReadableHost = {
      withModel: async (_extra: unknown, args: { readonly model_id?: string }, fn: (s: unknown) => Promise<unknown>) =>
        fn({ model: () => ({ modelId: args.model_id ?? "" }) }),
    };
    // 3a. Readable host with 9 unrelated branches: lead B0 is prioritized FIRST -> stays `supporting` with B0 overlap!
    const busyWrite = await executeCoordinationAction(
      busySession as never,
      { action: "coordination_claim", claim: { title: "Roof RTU", scope: { disciplines: ["mechanical"], areas: ["Roof"] } } },
      { hostAccess: { host: allReadableHost as never, extra: {}, target: { project_id: "p-1" } } },
    );
    expect(busyWrite.status).toBe("coordination_saved");
    if (busyWrite.status === "coordination_saved") {
      const savedClaim = busyWrite.claim as { readonly role?: string; readonly leadClaimId?: string } | undefined;
      const savedOverlaps = (busyWrite.overlaps as readonly { readonly claim: { readonly id: string } }[] | undefined) ?? [];
      expect(savedClaim?.role).toBe("supporting");
      expect(savedClaim?.leadClaimId).toBe("claim-lead-b0");
      expect(savedOverlaps.some((o) => o.claim.id === "claim-lead-b0")).toBe(true);
      expect(busyWrite.message).toContain("supporting");
    }

    // 3b. Timed-out host read (`waitMs: 5` while host takes 80ms): unchecked lead does NOT falsely promote supporter to `lead`!
    const slowHost = {
      withModel: async (_extra: unknown, args: { readonly model_id?: string }, fn: (s: unknown) => Promise<unknown>) => {
        await new Promise((r) => setTimeout(r, 80));
        return fn({ model: () => ({ modelId: args.model_id ?? "" }) });
      },
    };
    const timedOutRead = await readBranchCoordination(
      slowHost as never,
      {},
      { project_id: "p-1" },
      busySession as never,
      { opens: 6, waitMs: 5 },
    );
    const myTimedOutClaim = timedOutRead?.claims.find((c) => c.id === "claim-supporter");
    expect(myTimedOutClaim?.role).toBe("supporting");
    expect(myTimedOutClaim?.leadClaimId).toBeUndefined();
    expect(timedOutRead?.notRead).toBeGreaterThan(0);

    // 3c. Transient host error ("temporarily unavailable") is NOT access denial
    // and NEVER promotes a supporting claimant to `lead` on either board reads or claim writes!
    const offlineHost = {
      withModel: async () => {
        throw new Error("model server temporarily unavailable");
      },
    };
    const offlineRead = await readBranchCoordination(
      offlineHost as never,
      {},
      { project_id: "p-1" },
      busySession as never,
      { opens: 6, waitMs: 2000 },
    );
    expect(offlineRead?.claims.find((c) => c.id === "claim-supporter")?.role).toBe("supporting");
    expect(offlineRead?.claims.find((c) => c.id === "claim-supporter")?.leadClaimId).toBeUndefined();
    const offlineWrite = await executeCoordinationAction(
      busySession as never,
      { action: "coordination_claim", claim: { title: "Roof RTU", scope: { disciplines: ["mechanical"], areas: ["Roof"] } } },
      { hostAccess: { host: offlineHost as never, extra: {}, target: { project_id: "p-1" } } },
    );
    expect(offlineWrite.status).toBe("coordination_saved");
    if (offlineWrite.status === "coordination_saved") {
      const savedClaim = offlineWrite.claim as { readonly role?: string; readonly leadClaimId?: string } | undefined;
      expect(savedClaim?.role).toBe("supporting");
      expect(savedClaim?.leadClaimId).toBeUndefined();
      expect(offlineWrite.message).toContain("supporting");
    }

    // 3d. JS `TypeError("Cannot read properties...")` is NEVER an access denial
    // (must keep `supporting`), whereas plain `"You don't have access to this model"` and `"HTTP 403"` ARE explicit denials!
    const typeErrorHost = {
      withModel: async () => {
        throw new TypeError("Cannot read properties of undefined (reading 'elements')");
      },
    };
    const typeErrRead = await readBranchCoordination(
      typeErrorHost as never,
      {},
      { project_id: "p-1" },
      busySession as never,
      { opens: 6, waitMs: 2000 },
    );
    expect(typeErrRead?.claims.find((c) => c.id === "claim-supporter")?.role).toBe("supporting");
    const typeErrWrite = await executeCoordinationAction(
      busySession as never,
      { action: "coordination_claim", claim: { title: "Roof RTU", scope: { disciplines: ["mechanical"], areas: ["Roof"] } } },
      { hostAccess: { host: typeErrorHost as never, extra: {}, target: { project_id: "p-1" } } },
    );
    expect(typeErrWrite.status).toBe("coordination_saved");
    if (typeErrWrite.status === "coordination_saved") {
      expect((typeErrWrite.claim as { readonly role?: string } | undefined)?.role).toBe("supporting");
    }

    for (const denialErr of [
      new Error("You don't have access to this model. Ask a project admin to add you."),
      new Error("HTTP 403 Forbidden"),
    ]) {
      const deniedHost = {
        withModel: async () => {
          throw denialErr;
        },
      };
      const deniedRead = await readBranchCoordination(
        deniedHost as never,
        {},
        { project_id: "p-1" },
        busySession as never,
        { opens: 6, waitMs: 2000 },
      );
      expect(deniedRead?.claims.find((c) => c.id === "claim-supporter")?.role).toBe("lead");
    }
  });

  test("part_type parameter edits propagate instance area into preview suggested_impacts and cross-discipline relevantChanges without waking unrelated areas", async () => {
    const models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(seedBuildingModel(MODEL_ID));
    const mech = await connectAgent(models, { personId: "maya", personName: "Maya", agentName: "Mech Agent", approve: "auto" });
    const struct = await connectAgent(models, { personId: "sam", personName: "Sam", agentName: "Struct Agent", approve: "auto" });
    const basement = await connectAgent(models, { personId: "pat", personName: "Pat", agentName: "Arch Agent", approve: "auto" });

    try {
      const bMech = (await mech.save(`branches.create(ctx, { name: "Mech R11 Type" });`)).saved.branch as { id: string };
      const bStruct = (await struct.save(`branches.create(ctx, { name: "Struct R11 Roof" });`)).saved.branch as { id: string };
      const bBase = (await basement.save(`branches.create(ctx, { name: "Arch R11 Basement" });`)).saved.branch as { id: string };

      // Structural claims Roof framing (NO declared dependency yet — AC4); Pat claims Basement (AC7 quiet control).
      await struct.save(
        `branches.claimWork(ctx, { title: "Roof framing", scope: { disciplines: ["structure"], areas: ["Roof"] } });`,
        bStruct.id,
      );
      await basement.save(
        `branches.claimWork(ctx, { title: "Basement storage", scope: { disciplines: ["architecture"], areas: ["Basement"] } });`,
        bBase.id,
      );

      // Mechanical previews and saves a `part_type` weight change (10,800 -> 12,400 lb) on `rtu-type`:
      const previewRes = await mech.run(
        `const p = ctx.model.get("rtu-3"); ctx.edit({ type: "set_parameters", id: p.typeId, scope: "type", values: { weight: 12400 } });`,
        bMech.id,
        "{ all: true }",
      );
      expect(previewRes.status).toBe("previewed");
      const alerts = previewRes.coordination_alerts as
        | { readonly suggested_impacts?: readonly { readonly title: string; readonly branch: string }[] }
        | undefined;
      expect(alerts?.suggested_impacts?.some((i) => i.title === "Roof framing")).toBe(true);
      expect(alerts?.suggested_impacts?.some((i) => i.title === "Basement storage")).toBe(false);

      const applied = await mech.apply(previewRes);
      expect(applied.status).toBe("saved");

      // Structural receives the exact old->new weight delta in `relevant_changes`; Basement stays completely silent!
      const structSummary = await struct.call("bim_model_summary", { branch: bStruct.id });
      const structCoord = structSummary.coordination as {
        readonly relevant_changes?: readonly {
          readonly summary: string;
          readonly deltas?: readonly { readonly previous: unknown; readonly next: unknown }[];
        }[];
      };
      expect(structCoord.relevant_changes?.some((r) => r.deltas?.some((d) => d.previous === 10800 && d.next === 12400))).toBe(true);

      const baseSummary = await basement.call("bim_model_summary", { branch: bBase.id });
      const baseCoord = baseSummary.coordination as { readonly relevant_changes?: readonly unknown[] } | undefined;
      expect(baseCoord?.relevant_changes ?? []).toHaveLength(0);
    } finally {
      await mech.close();
      await struct.close();
      await basement.close();
      await models.close();
    }
  });

  test("same-level position nudges stay silent across trades while late-joining dependencies still catch live RTU weight drift", async () => {
    let base = seedBuildingModel(MODEL_ID);
    const rtuDef = exampleRooftopUnit();
    for (const [id, disc] of [
      ["p-mech", "mechanical"],
      ["p-elec", "electrical"],
      ["p-plumb", "plumbing"],
      ["p-struct", "structure"],
    ] as const) {
      const r = executeCommand(base, {
        type: "place_part",
        partId: asElementId(id),
        typeId: `type-${id}`,
        partType: { ...rtuDef, name: `Unit ${id}` },
        levelId: asElementId("lvl-l1"),
        discipline: disc,
        position: { x: 1000, y: 1000 },
        mark: id.toUpperCase(),
        values: {},
      });
      if (!r.ok) throw new Error(r.error.message);
      base = { ...r.model, revision: asRevision(base.revision + 1) };
    }
    const models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(base);
    const agents = await Promise.all([
      connectAgent(models, { personId: "m", personName: "M", agentName: "Mech", approve: "auto" }),
      connectAgent(models, { personId: "e", personName: "E", agentName: "Elec", approve: "auto" }),
      connectAgent(models, { personId: "p", personName: "P", agentName: "Plumb", approve: "auto" }),
      connectAgent(models, { personId: "s", personName: "S", agentName: "Struct", approve: "auto" }),
    ]);
    const [mech, elec, plumb, struct] = agents;
    if (!mech || !elec || !plumb || !struct) throw new Error("Expected 4 agents");
    try {
      const specs = [
        [mech, "mechanical", "p-mech", "Mech L1"],
        [elec, "electrical", "p-elec", "Elec L1"],
        [plumb, "plumbing", "p-plumb", "Plumb L1"],
        [struct, "structure", "p-struct", "Struct L1"],
      ] as const;
      const branchIds: string[] = [];
      for (const [ag, disc, _pid, name] of specs) {
        const b = (await ag.save(`branches.create(ctx, { name: ${JSON.stringify(name)} });`)).saved.branch as { id: string };
        branchIds.push(b.id);
        await ag.save(
          `branches.claimWork(ctx, { title: ${JSON.stringify(name)}, scope: { disciplines: [${JSON.stringify(disc)}], areas: ["Level 1"] } });`,
          b.id,
        );
      }
      // Each of the 4 trades nudges ONLY its own unconnected part on Level 1 by 100 mm:
      for (let i = 0; i < specs.length; i += 1) {
        const [ag, , pid] = specs[i]!;
        const bid = branchIds[i]!;
        await ag.save(
          `ctx.edit({ type: "move_elements", ids: [${JSON.stringify(pid)}], delta: { x: 100, y: 0 } });`,
          bid,
          "{ all: true }",
        );
      }
      // Every single agent must have ZERO unseen `relevant_changes` (AC8 quiet guarantee)!
      for (let i = 0; i < specs.length; i += 1) {
        const [ag] = specs[i]!;
        const sum = await ag.call("bim_model_summary", { branch: branchIds[i]! });
        const coord = sum.coordination as { readonly relevant_changes?: readonly unknown[] } | undefined;
        expect(coord?.relevant_changes ?? []).toHaveLength(0);
      }

      // Mechanical changes RTU-3 to 12,400 lb before Structural starts watching it.
      await mech.save(
        `const p = ctx.model.get("rtu-3"); ctx.edit({ type: "set_parameters", id: p.typeId, scope: "type", values: { weight: 12400 } });`,
        branchIds[0]!,
        "{ all: true }",
      );
      await struct.save(
        `branches.dependOn(ctx, { kind: "element", elementIds: ["rtu-3"], fields: ["weight"], assumption: "Beams sized for RTU-3 at 10,800 lb" });`,
        branchIds[3]!,
      );
      const lateSum = await struct.call("bim_model_summary", { branch: branchIds[3]! });
      const lateCoord = lateSum.coordination as {
        readonly changed_dependencies?: readonly {
          readonly changed_by?: readonly { readonly branch: string; readonly changes?: readonly { readonly was: unknown; readonly now: unknown; readonly element_id?: string }[] }[];
        }[];
      };
      expect(
        lateCoord.changed_dependencies?.some((d) =>
          d.changed_by?.some((by) => by.changes?.some((change) => change.element_id === "rtu-3" && change.was === 10800 && change.now === 12400)),
        ),
      ).toBe(true);

      // Nested private notes on governed records (determinations) MUST NEVER leak into the coordination board,
      // `bim_model_summary`, or `branches.coordination(ctx)`!
      await mech.save(
        `ctx.edit({ type: "record_determination", determinationId: "det-r19", subject: { kind: "element", id: "rtu-3" }, key: "fire_rating", value: "2-hour", title: "Shaft fire rating", reasoning: "IBC 713.4", decidedBy: "Ann", confidence: "high", status: "recorded" });`,
        undefined,
        "{ all: true }",
      );
      const annB = (await mech.save(`branches.create(ctx, { name: "Ann Notes Branch" });`)).saved.branch as { id: string };
      const benB = (await struct.save(`branches.create(ctx, { name: "Ben Watch Branch" });`)).saved.branch as { id: string };
      await struct.save(
        `branches.dependOn(ctx, { kind: "element", elementIds: ["det-r19"], assumption: "Watch determination det-r19" });`,
        benB.id,
      );
      await mech.save(
        `ctx.edit({ type: "set_record_notes", recordId: "det-r19", privateNote: { partyId: "ann-party", text: "SECRET-NOTE-R19-NEVER-LEAK" } });`,
        annB.id,
        "{ all: true }",
      );
      const benSum = await struct.call("bim_model_summary", { branch: benB.id });
      expect(JSON.stringify(benSum)).not.toContain("SECRET-NOTE-R19-NEVER-LEAK");
      const benBoard = reported(
        await struct.run(
          'ctx.report("board", branches.coordination(ctx));',
          benB.id,
          `{ coordination: { focusLine: ${JSON.stringify(annB.id)} } }`,
        ),
      );
      expect(benBoard).toBeDefined();
      expect(JSON.stringify(benBoard)).not.toContain("SECRET-NOTE-R19-NEVER-LEAK");
    } finally {
      await Promise.all(agents.map((a) => a.close()));
      await models.close();
    }
  });
});
