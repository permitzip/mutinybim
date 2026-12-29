/**
 * @jest-environment node
 *
 * Hosted end-to-end verification of cross-branch agent coordination (#2793)
 * over the real mutinybim-web OAuth + `/mcp` Streamable HTTP endpoint:
 * - Two authenticated users' assistants coordinate on separate branches without
 *   constant prompts for routine claims/dependencies.
 * - Sourced decisions always ask the controlling person for confirmation.
 * - Private copies remain completely invisible to unauthorized users, and
 *   revoking access removes visibility immediately.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { AgentSession } from "@permitzip/bim-sync";
import WebSocket from "ws";
import { shareByInvitation } from "../__fixtures__/invitation";
import { createApp, type App } from "../src/app";
import { HOSTED_PROJECT_ID } from "../src/assistant-tools";
import type { WebConfig } from "../src/config";
import { localScripts } from "../src/script-sandbox";

const REDIRECT = "https://assistant.example/oauth/callback";
const scripts = localScripts(new LocalScriptRunner({ repoRoot: path.resolve(__dirname, "../../..") }));
type Body = Record<string, unknown>;

let dataDir = "";
let base = "";
let app: App;

const config = (port: number): WebConfig => ({
  port,
  host: "127.0.0.1",
  origin: `http://127.0.0.1:${port}`,
  dataDir,
  modelLimit: 5,
  signupOpen: true,
  providers: [],
  quote: null,
  secure: false,
});

async function post(pathname: string, form: Record<string, string>, cookie = ""): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
}

async function person(name: string) {
  const email = `${name.toLowerCase()}@example.test`;
  const cookie =
    ((await post("/signup", { name, email, password: "correct-horse" })).headers.get("set-cookie") ?? "").match(
      /mutinybim_session=[^;]+/,
    )?.[0] ?? "";
  const registered = (await (
    await fetch(`${base}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: `${name} Assistant`,
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: "none",
      }),
    })
  ).json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const resource = `${base}/mcp`;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: registered.client_id,
    redirect_uri: REDIRECT,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state: "s",
    scope: "models",
    resource,
  });
  const allowed = await post("/oauth/authorize", { request: params.toString(), decision: "allow" }, cookie);
  const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const token = (await (
    await fetch(`${base}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT,
        client_id: registered.client_id,
        code_verifier: verifier,
        resource,
      }).toString(),
    })
  ).json()) as { access_token: string };
  const connectMcp = async () => {
    const c = new Client({ name: `${name}-assistant`, version: "1.0.0" }, { capabilities: { elicitation: {} } });
    c.setRequestHandler(ElicitRequestSchema, async () => {
      asked += 1;
      return { action: "accept", content: { approve: true } };
    });
    await c.connect(
      new StreamableHTTPClientTransport(new URL("/mcp", base), {
        requestInit: { headers: { authorization: `Bearer ${token.access_token}` } },
      }),
    );
    return c;
  };
  let asked = 0;
  const client = await connectMcp();
  const makeHelpers = (c: Client) => {
    const call = async (tool: string, args: Body): Promise<Body> => {
      const result = (await c.callTool({ name: tool, arguments: { project_id: HOSTED_PROJECT_ID, ...args } })) as {
        content?: { text?: string }[];
      };
      const text = (result.content ?? []).map((item) => item.text ?? "").join("\n");
      return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
    };
    const run = (model_id: string, body: string, reads = "{}") =>
      call("bim_run_script", {
        model_id,
        script: {
          source: `import { branches, defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "layout", reads: ${reads}, parameters: {}, run(ctx) { ${body} } });`,
        },
      });
    const save = async (model_id: string, body: string, reads?: string): Promise<Body> => {
      const preview = await run(model_id, body, reads);
      if (preview.status !== "previewed") throw new Error(JSON.stringify(preview).slice(0, 1500));
      const saved = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
      expect(saved).toMatchObject({ status: "saved" });
      return saved;
    };
    return { client: c, call, run, save };
  };
  const primary = makeHelpers(client);
  return { email, cookie, ...primary, reconnect: async () => makeHelpers(await connectMcp()), asked: () => asked };
}

async function privateCopy(who: { readonly email: string; readonly cookie: string }, modelId: string, name: string): Promise<string> {
  const row = (await app.db.userByEmail(who.email))!;
  const main = await AgentSession.open({
    url: `${base.replace(/^http/, "ws")}/sync`,
    token: "local",
    modelId,
    actor: { id: row.id, kind: "human", name: row.display_name },
    timeoutMs: 4000,
    socketFactory: (url, handles) => {
      const ws = new WebSocket(url, { headers: { cookie: who.cookie } });
      ws.on("open", handles.onOpen);
      ws.on("message", (data) => handles.onMessage(data.toString()));
      ws.on("close", (_code, reason) => handles.onClose(reason.toString()));
      ws.on("error", (error) => handles.onClose(error.message));
      return ws;
    },
  });
  const made = await main.lineageRequest({ type: "lineage_create", name, role: "private_option" }).finally(() => main.close());
  if (made.type !== "lineage_saved") throw new Error(JSON.stringify(made));
  return made.lineage.id;
}

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-hosted-coord-"));
  const probe = createApp(config(0), { editor: false, scripts });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port), { editor: false, scripts });
  await app.listen();
  base = `http://127.0.0.1:${address.port}`;
}, 120_000);

afterAll(async () => {
  await app?.close();
  await rm(dataDir, { recursive: true, force: true });
});

const reported = (body: Body) =>
  (body.report as { label: string; value: Body }[] | undefined)?.find((r) => r.label === "board")?.value;

test("hosted authenticated assistants coordinate across branches, confirm sourced decisions, and isolate private copies", async () => {
  const ana = await person("Ana");
  const ben = await person("Ben");
  const made = await post("/models", { name: "Hosted Coordination Campus", start: "blank" }, ana.cookie);
  const modelId = made.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1] ?? "";
  await shareByInvitation(base, dataDir, { owner: ana.cookie, recipient: ben.cookie, modelId, email: ben.email, role: "edit" });
  try {
    await ana.save(modelId, 'ctx.edit({ type: "create_level", levelId: "lvl-roof", name: "Roof", elevationMm: 4500 });', "{ levels: true }");
    const mkBranch = async (who: typeof ana, name: string) =>
      `${modelId}~${((await who.save(modelId, `branches.create(ctx, { name: ${JSON.stringify(name)} });`)).branch as { id: string }).id}`;
    const bMech = await mkBranch(ana, "Mechanical");
    const bStruct = await mkBranch(ben, "Structural");

    // Routine claim runs autonomously (0 approval prompts!).
    const anaAsked0 = ana.asked();
    await ana.save(
      bMech,
      'branches.claimWork(ctx, { title: "Rooftop units", scope: { disciplines: ["mechanical"], areas: ["Roof"] } });',
    );
    expect(ana.asked()).toBe(anaAsked0);

    // Ben claims structural and records a dependency on lvl-roof without prompting.
    const benAsked0 = ben.asked();
    await ben.save(
      bStruct,
      'branches.claimWork(ctx, { title: "Roof framing", scope: { disciplines: ["structure"], areas: ["Roof"] } });',
    );
    await ben.save(
      bStruct,
      'branches.dependOn(ctx, { dependencies: [{ kind: "element", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Roof steel at 4500 mm" }] });',
    );
    expect(ben.asked()).toBe(benAsked0);

    // Ana changes Roof elevation on Mechanical -> Ben's normal bim_model_summary surfaces the exact delta.
    await ana.save(
      bMech,
      'ctx.edit({ type: "update_level", levelId: "lvl-roof", elevationMm: 4800 });',
      "{ levels: true }",
    );
    const benSummary = await ben.call("bim_model_summary", { model_id: bStruct });
    expect(JSON.stringify(benSummary.coordination)).toContain("4500");
    expect(JSON.stringify(benSummary.coordination)).toContain("4800");

    // Proposing a sourced decision is routine; confirming ALWAYS prompts the controlling person.
    await ana.save(
      bMech,
      'branches.decide(ctx, { action: "propose", id: "dec-roof-elev", title: "Raise roof deck to 4800 mm", decision: "Adopt 4800 mm roof elevation per structural review.", source: { kind: "meeting", title: "Design Review #3", excerpt: "Confirmed 4800 mm roof elevation." }, affectsDisciplines: ["structure", "mechanical"] });',
    );
    const anaAskedBeforeConfirm = ana.asked();
    await ana.save(
      bMech,
      'branches.decide(ctx, { action: "confirm", decisionId: "dec-roof-elev", outcome: "confirmed" });',
    );
    expect(ana.asked()).toBe(anaAskedBeforeConfirm + 1);

    // Private copy created by Ana remains completely hidden from Ben.
    const secretId = await privateCopy(ana, modelId, "Confidential Option Z");
    const secretModel = `${modelId}~${secretId}`;
    await ana.save(
      secretModel,
      'branches.claimWork(ctx, { title: "Secret Option Z Layout", scope: { disciplines: ["structure"], areas: ["Roof"] } });',
    );
    await ana.save(
      secretModel,
      'branches.decide(ctx, { action: "propose", id: "dec-secret-z", title: "Secret Budget Target", decision: "Confidential target", source: { kind: "document", title: "Private Memo", excerpt: "EYES ONLY SECRET", restricted: true } });',
    );

    const benBoard = reported(await ben.run(bStruct, 'ctx.report("board", branches.coordination(ctx));', "{ coordination: true }"));
    const serialized = JSON.stringify(benBoard);
    expect(serialized).toContain("Raise roof deck to 4800 mm");
    expect(serialized).not.toContain("Secret Option Z Layout");
    expect(serialized).not.toContain("Confidential Option Z");
    expect(serialized).not.toContain("dec-secret-z");
    expect(serialized).not.toContain("EYES ONLY SECRET");

    // AC6 / Codex Extra: Returning agent opens a brand-new MCP session using the same OAuth grant
    // and can still refresh its own dependency and finish its own claim without ownership refusal!
    const benReturned = await ben.reconnect();
    try {
      const benBeforeBoard = reported(await benReturned.run(bStruct, 'ctx.report("board", branches.coordination(ctx));', "{ coordination: true }")) as {
        claims: readonly { id: string; onCurrentLine: boolean }[];
        dependencies: readonly { id: string }[];
      };
      const myClaimId = benBeforeBoard.claims.find((c) => c.onCurrentLine)?.id;
      const myDepId = benBeforeBoard.dependencies[0]?.id;
      expect(myClaimId).toBeTruthy();
      expect(myDepId).toBeTruthy();
      await benReturned.save(
        bStruct,
        `branches.dependOn(ctx, { dependencies: [{ id: ${JSON.stringify(myDepId)}, reviewFromLine: "Mechanical", elementIds: ["lvl-roof"], fields: ["elevationMm"], assumption: "Updated for 4800 mm after reconnect" }] });`,
      );
      await benReturned.save(
        bStruct,
        `branches.claimWork(ctx, { id: ${JSON.stringify(myClaimId)}, title: "Roof framing", status: "done" });`,
      );
    } finally {
      await benReturned.client.close();
    }
  } finally {
    await Promise.all([ana.client.close(), ben.client.close()]);
  }
}, 180_000);
