/**
 * Coordination between branches on the real model server and PostgreSQL
 * (#2793). Four people sign in separately over WebSocket. The drill kills the
 * server (SIGKILL) after an edit is saved but before the coordination board
 * has it, and checks that nobody is ever told their work still fits. It also
 * covers a failed board write followed by a good one, two people claiming the
 * same work at once, taking someone's access away, a confirmed decision, and
 * reading past values by id against what the clients saw.
 *
 *   COORDINATION_DRILL_URL=postgres://…@127.0.0.1:5432/coordination_drill \
 *     node --import tsx drills/coordination-restart.ts
 *
 * The database must be new, on this machine and named coordination_drill.
 * COORDINATION_DRILL_LOG=1 also prints the server's own errors.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { WebSocket } from "ws";
import { z } from "zod";
import { asElementId, branchModelId, exampleRooftopUnit, MAIN_LINE_ID, type Command, type CoordinationView, type DependencyViewItem, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { agentActor, SyncClient, type CommitOutcome } from "@permitzip/bim-sync";
import { PgLineReads } from "../src/pg-line-history";
import { connect } from "../src/pg-store";

const dbUrl = process.env.COORDINATION_DRILL_URL;
if (!dbUrl || new URL(dbUrl).hostname !== "127.0.0.1" || new URL(dbUrl).pathname !== "/coordination_drill") {
  throw new Error("Set COORDINATION_DRILL_URL to a new database named coordination_drill on 127.0.0.1");
}
const MODEL = "demo";
const ROOF = "lvl-roof";
const RTU = "rtu-1";
const RTU_TYPE = "acme.rtu";
const root = new URL("../", import.meta.url);
type Person = "You" | "Avery" | "Priya" | "Sam";
type Message = Parameters<SyncClient["request"]>[0];

/** The example unit without its body's finish: this model has no materials. */
const rtu = (weight: number): PartTypeDefinition => {
  const example: PartTypeDefinition = JSON.parse(JSON.stringify(exampleRooftopUnit(), (key, value: unknown) => (key === "material" ? undefined : value)));
  return { ...example, typeValues: { ...example.typeValues, weight } };
};
const roofAt = (elevationMm: number): Command => ({ type: "update_level", levelId: asElementId(ROOF), elevationMm });
const rtuWeighs = (weight: number): Command => ({ type: "set_parameters", id: asElementId(RTU), scope: "type", values: { weight } });

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  server.close();
  await once(server, "close");
  return address.port;
}

const signInPort = await freePort();
const port = await freePort();
const { PATH, HOME, TMPDIR } = process.env;
const env = {
  PATH, HOME, TMPDIR,
  MUTINYBIM_LOCAL_STACK: "1",
  MUTINYBIM_DB_URL: dbUrl,
  MUTINYBIM_SUPABASE_URL: `http://127.0.0.1:${signInPort}`,
  SIGNIN_PORT: String(signInPort),
  BIM_AUTHORITY_SERVED_MODELS: MODEL,
  BIM_AUTHORITY_BIND_HOST: "127.0.0.1",
  BIM_AUTHORITY_REAUTH_MS: "1000",
  BIM_AUTHORITY_LEASE_TTL_MS: "2000",
  BIM_AUTHORITY_LEASE_RENEW_MS: "500",
  BIM_AUTHORITY_PREWARM: "0",
  PORT: String(port),
};
const run = (file: string): ChildProcess => spawn(process.execPath, ["--import", "tsx", file], { cwd: root, env, stdio: ["ignore", "ignore", process.env.COORDINATION_DRILL_LOG === "1" ? "inherit" : "ignore"] });
async function done(file: string): Promise<void> {
  const child = run(file);
  const [code] = await once(child, "exit");
  assert.equal(code, 0, `${file} failed`);
}
async function healthy(at: number): Promise<void> {
  for (let tries = 0; tries < 400; tries += 1) {
    const ok = await fetch(`http://127.0.0.1:${at}/health`).then((res) => res.ok, () => false);
    if (ok) return;
    await delay(75);
  }
  throw new Error(`Nothing answered on ${at}`);
}

let server: ChildProcess | undefined;
async function start(): Promise<void> {
  server = run("src/server.ts");
  await healthy(port);
}
async function kill(): Promise<void> {
  if (!server) return;
  const gone = once(server, "exit");
  server.kill("SIGKILL");
  await gone;
}

/** What every client saw saved, by model and revision: the answer sheet for reads of the past. */
const seen = new Map<string, Map<number, string>>();
const watchedJson = (elements: Readonly<Record<string, unknown>>) => JSON.stringify([ROOF, RTU, RTU_TYPE].map((id) => ordered(elements[id] ?? null)));
/** jsonb keeps its own key order. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, ordered(inner)]));
}

const tokenReply = z.looseObject({ access_token: z.string(), user_id: z.string() });
const signInAs = async (person: Person) => tokenReply.parse(await (await fetch(`http://127.0.0.1:${signInPort}/token?name=${person}`)).json());
const personId = async (person: Person) => (await signInAs(person)).user_id;
class Peer {
  private readonly outcomes: CommitOutcome[] = [];
  readonly closed: Promise<unknown>;
  private constructor(readonly client: SyncClient, private readonly socket: WebSocket, private readonly modelId: string) {
    this.closed = once(socket, "close");
  }

  static async open(person: Person, line: string, agent?: string): Promise<Peer> {
    const token = await signInAs(person);
    const modelId = line === MAIN_LINE_ID ? MODEL : branchModelId(MODEL, line);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/sync?model=${encodeURIComponent(modelId)}`);
    const actor = agent ? agentActor(token.user_id, agent, `${person}'s agent`) : { id: token.user_id, name: person, kind: "human" as const };
    let refused = "";
    const client: SyncClient = new SyncClient(socket, actor, { onOutcome: (_request, outcome) => peer.outcomes.push(outcome) }, 60_000, { modelId, token: token.access_token, clientSessionId: `${person}-${Math.random()}` });
    const peer = new Peer(client, socket, modelId);
    socket.on("open", () => client.opened());
    socket.on("message", (raw) => {
      const text = raw.toString();
      if (/^\{"type":"(denied|unavailable)"/.test(text)) refused = text;
      client.receive(text);
    });
    socket.on("close", () => client.closed());
    socket.on("error", () => undefined);
    for (let tries = 0; client.view() === null || client.view() === undefined; tries += 1) {
      if (refused || tries > 400) throw new Error(`${person} couldn't open ${line}: ${refused || "no answer"}`);
      await delay(25);
    }
    peer.note();
    return peer;
  }

  private note(): void {
    const view = this.client.view();
    if (!view) return;
    const byRevision = seen.get(this.modelId) ?? new Map<number, string>();
    byRevision.set(view.revision, watchedJson(view.elements));
    seen.set(this.modelId, byRevision);
  }

  /** Resolves once the server says the edit is saved. */
  async edit(command: Command): Promise<void> {
    const before = this.outcomes.length;
    const sent = this.client.submit(command);
    assert(sent.ok, JSON.stringify(sent));
    for (let tries = 0; this.outcomes.length === before; tries += 1) {
      assert(tries < 400, `No answer to ${command.type}`);
      await delay(10);
    }
    assert.equal(this.outcomes.at(-1)?.status, "committed", JSON.stringify(this.outcomes.at(-1)));
    this.note();
  }

  async ask(message: Message) {
    const reply = await this.client.request(message);
    if (reply.type === "request_refused") throw new Error(reply.reason);
    return reply;
  }
  async refusal(message: Message): Promise<string> {
    const reply = await this.client.request(message);
    assert.equal(reply.type, "request_refused");
    return reply.type === "request_refused" ? reply.reason : "";
  }
  async state(message: Message) {
    const reply = await this.ask(message);
    if (reply.type !== "coordination_state") throw new Error(`Got ${reply.type}`);
    return reply;
  }
  async view(): Promise<CoordinationView> {
    return (await this.state({ type: "coordination_read" })).view;
  }
  async dep(id: string): Promise<DependencyViewItem> {
    const found = (await this.view()).dependencies.find((dep) => dep.id === id);
    assert(found, `No dependency ${id}`);
    return found;
  }
  async branch(name: string): Promise<string> {
    const reply = await this.ask({ type: "branch_create", name });
    if (reply.type !== "branch_saved") throw new Error(`Got ${reply.type}`);
    return reply.branch.branchId;
  }
  close(): void {
    this.client.dispose();
    this.socket.terminate();
  }
}

const drifts = (dep: DependencyViewItem, line: string) => dep.sources?.find((source) => source.line === line)?.drifts.map((drift) => [drift.previous, drift.next]);
async function until(what: string, check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) return;
    await delay(50);
  }
  throw new Error(`Never happened: ${what}`);
}
const passed: string[] = [];
const pass = (what: string) => {
  passed.push(what);
  console.log(`ok  ${what}`);
};

const sql = postgres(dbUrl, { max: 4, onnotice: () => {} });
const signIn = run("src/local-stack/signin.ts");
let lock: { readonly release: () => void; readonly done: Promise<unknown> } | undefined;
/** Holds the board's row, so an edit can be saved while its update can't be. */
async function holdBoard(): Promise<void> {
  let release = (): void => undefined;
  const until = new Promise<void>((resolve) => { release = resolve; });
  let held = (): void => undefined;
  const ready = new Promise<void>((resolve) => { held = resolve; });
  const finished = sql.begin(async (tx) => {
    await tx`select 1 from bim.model_coordination where base_model_id = ${MODEL} for update`;
    held();
    await until;
  });
  await ready;
  lock = { release, done: finished };
}

try {
  const tables = await sql`select 1 from information_schema.tables where table_schema = 'bim'`;
  assert.equal(tables.length, 0, "The drill needs a new, empty database");
  await sql.unsafe(readFileSync(new URL("db/local/00_plain_postgres_prelude.sql", root), "utf8"));
  await sql.unsafe(readFileSync(new URL("db/disposable/20261017000000_feasibility_identity_shim.sql", root), "utf8"));
  await done("src/migrate.ts");
  await done("src/local-stack/seed.ts");
  await healthy(signInPort);
  await start();

  let you = await Peer.open("You", MAIN_LINE_ID);
  await you.edit({ type: "create_level", levelId: asElementId(ROOF), name: "Roof", elevationMm: 3000 });
  await you.edit({ type: "place_part", partId: asElementId(RTU), typeId: asElementId(RTU_TYPE), partType: rtu(10800), levelId: asElementId(ROOF), position: { x: 1000, y: 2000 }, mark: "RTU-1", values: {} });
  await you.edit({ type: "add_question", questions: [{ questionId: "q-curb", number: "Q-1", text: "Who supplies the curb?", askOf: "Mechanical", anchor: { elementIds: [RTU] } }] });
  const mech = await you.branch("Mechanical");
  const struct = await you.branch("Structural");
  let avery = await Peer.open("Avery", mech);
  let priya = await Peer.open("Priya", struct);
  const priyaAgent = await Peer.open("Priya", struct, "run-1");

  // Two people claim the same work at the same moment.
  const roofWork = { title: "Roof framing at RTU-1", scope: { disciplines: ["structure"], areas: ["Roof"] } };
  const claims = await Promise.all([avery, priyaAgent].map((peer) => peer.state({ type: "coordination_claim_set", claim: roofWork })));
  assert.deepEqual(claims.map((reply) => reply.claim?.role).sort(), ["lead", "supporting"]);
  pass("two claims at once: one leads, the other supports");

  // Reading records nothing.
  const [before] = await sql<{ state: string }[]>`select state::text from bim.model_coordination where base_model_id = ${MODEL}`;
  for (let i = 0; i < 5; i += 1) await priya.view();
  const [after] = await sql<{ state: string }[]>`select state::text from bim.model_coordination where base_model_id = ${MODEL}`;
  assert.equal(after?.state, before?.state);
  pass("reads change nothing on the board");

  await priyaAgent.state({ type: "coordination_dependency_set", items: [
    { id: "dep-rtu", kind: "element", elementIds: [RTU], fields: ["weight"], assumption: "Roof beams sized for RTU-1 at 10,800 lb" },
    { id: "dep-roof", kind: "element", elementIds: [ROOF], fields: ["elevationMm"], assumption: "Columns stop at the roof" },
  ] });
  assert.equal((await priya.dep("dep-rtu")).status, "holds");
  await avery.edit(rtuWeighs(12400));
  const changed = await priya.dep("dep-rtu");
  assert.equal(changed.status, "changed");
  assert.deepEqual(drifts(changed, mech), [[10800, 12400]]);
  assert.equal((await priya.dep("dep-roof")).status, "holds");
  pass("an RTU weight change on another branch shows 10,800 → 12,400, and unrelated work stays quiet");

  // The server dies after two edits are saved and before the board has either.
  await until("the first update is shared", async () => (await priya.view()).updatesPending === undefined);
  await holdBoard();
  await avery.edit(rtuWeighs(13100));
  await you.edit(roofAt(3300));
  await kill();
  lock?.release();
  await lock?.done;
  const saved = await sql<{ id: string; revision: number }[]>`select id, revision::int from bim.models`;
  const [board] = await sql<{ published: Record<string, number> }[]>`select state->'publishedRevisions' as published from bim.model_coordination where base_model_id = ${MODEL}`;
  const revisionOf = (id: string) => saved.find((row) => row.id === id)?.revision ?? -1;
  assert((board?.published[mech] ?? 0) < revisionOf(branchModelId(MODEL, mech)), "Mechanical's edit must be saved but not shared");
  assert((board?.published[MAIN_LINE_ID] ?? 0) < revisionOf(MODEL), "Main's edit must be saved but not shared");
  for (const peer of [you, avery, priya, priyaAgent]) peer.close();
  await start();
  // Nobody opens Mechanical or Main: only Structural reads.
  priya = await Peer.open("Priya", struct);
  const [rtuNow, roofNow] = [await priya.dep("dep-rtu"), await priya.dep("dep-roof")];
  assert.deepEqual([rtuNow.status, drifts(rtuNow, mech)], ["changed", [[10800, 13100]]]);
  assert.deepEqual([roofNow.status, drifts(roofNow, MAIN_LINE_ID)], ["changed", [[3000, 3300]]]);
  assert.equal((await priya.view()).claims.length, 2);
  pass("killed between saving an edit and sharing it: the first read after restart shows both changes");

  avery = await Peer.open("Avery", mech);
  you = await Peer.open("You", MAIN_LINE_ID);
  await until("late updates arrive", async () => {
    const view = await priya.view();
    return view.updatesPending === undefined && view.relevantChanges.some((item) => item.event.deltas.some((delta) => delta.next === 13100));
  });
  pass("the updates themselves arrive once those branches are open again");

  // The board refuses one write; the next edit's write works.
  await sql.unsafe(`create function bim.refuse_board() returns trigger language plpgsql as $$ begin raise exception 'drill: board refused'; end $$;
    create trigger refuse_board before update on bim.model_coordination for each row execute function bim.refuse_board()`);
  await avery.edit(rtuWeighs(13500));
  await delay(400);
  assert.equal((await priya.dep("dep-rtu")).status, "changed");
  assert.deepEqual(drifts(await priya.dep("dep-rtu"), mech), [[10800, 13500]]);
  await sql.unsafe("drop trigger refuse_board on bim.model_coordination; drop function bim.refuse_board()");
  await avery.edit(rtuWeighs(12400));
  await until("both updates arrive in order", async () => {
    const steps = (await priya.view()).relevantChanges.filter((item) => item.event.sourceLine === mech).sort((a, b) => a.event.seq - b.event.seq).flatMap((item) => item.event.deltas.map((delta) => delta.next));
    return steps.slice(-2).join() === "13500,12400";
  });
  pass("a refused board write is retried in order, and the change shows meanwhile");

  // A review binds to the values shown.
  const shown = await priya.dep("dep-rtu");
  const source = shown.sources?.find((each) => each.line === mech);
  const review: Message = { type: "coordination_dependency_set", items: [{ id: "dep-rtu", kind: "element", elementIds: [RTU], fields: ["weight"], assumption: "Roof beams checked for RTU-1", reviewFromLine: mech, expectedBaseline: source?.liveBaseline, expectedPresence: source?.livePresence, expectedEventSeq: shown.evaluatedAtSeq }] };
  await avery.edit(rtuWeighs(12600));
  assert.match(await priya.refusal(review), /changed|moved|again/i);
  await avery.edit(rtuWeighs(12400));
  await priya.state(review);
  assert.equal((await priya.dep("dep-rtu")).status, "holds");
  pass("a review of values that moved is refused; a current one settles it");

  // A sourced decision: an agent proposes, only a person confirms, and it survives a restart.
  const agent = await Peer.open("Avery", mech, "run-2");
  const proposed = await agent.state({ type: "coordination_decision_propose", questionId: "q-curb", questionLine: MAIN_LINE_ID, title: "Curb supply", decision: "Mechanical supplies the curb.", source: { kind: "meeting", title: "Coordination meeting 4" } });
  const decision = proposed.decision;
  assert(decision);
  const confirm: Message = { type: "coordination_decision_confirm", decisionId: decision.id, outcome: "confirmed", expectedSeq: decision.seq };
  await agent.refusal(confirm);
  assert.equal((await avery.state(confirm)).decision?.status, "confirmed");
  agent.close();
  await until("the question is answered on Main", async () => {
    const question = you.client.view()?.elements["q-curb"];
    return question?.kind === "question" && question.status === "answered";
  });
  pass("an agent can't confirm its own decision; its person can, and the question on Main is answered");

  // A private option is visible only to the people named on it.
  const made = await avery.client.lineageRequest({ type: "lineage_create", name: "Lighter unit", role: "private_option" });
  if (made.type !== "lineage_saved") throw new Error(JSON.stringify(made));
  const hidden = made.lineage.id;
  const priyaId = await personId("Priya");
  const averyPrivate = await Peer.open("Avery", hidden);
  await averyPrivate.edit(rtuWeighs(7777));
  assert(!JSON.stringify(await priya.view()).includes(hidden), "A private option must not be named");
  await sql`insert into bim.lineage_members (base_model_id, lineage_id, user_id, capability, granted_by) values (${MODEL}, ${hidden}, ${priyaId}, 'read', ${await personId("Avery")})`;
  await until("Priya can see it", async () => drifts(await priya.dep("dep-rtu"), hidden)?.at(0)?.at(1) === 7777);
  assert.match(JSON.stringify(await priya.view()), /(?<![\w-])7,?777(?![\w-])/);
  await sql`update bim.lineage_members set revoked_at = now(), revoked_by = ${await personId("Avery")} where lineage_id = ${hidden}`;
  await until("Priya can't see it any more", async () => !JSON.stringify(await priya.view()).includes(hidden));
  // The weight as a number or in words ("7,777 lb"), not the same digits inside a random id.
  assert.doesNotMatch(JSON.stringify(await priya.view()), /(?<![\w-])7,?777(?![\w-])/);
  averyPrivate.close();
  pass("a private option appears when its owner shares it and disappears when access ends");

  const sam = await Peer.open("Sam", struct);
  const samId = await personId("Sam");
  await sql`delete from public.project_members where user_id = ${samId}::uuid`;
  await Promise.race([sam.closed, delay(10_000).then(() => { throw new Error("Sam was still connected"); })]);
  await assert.rejects(Peer.open("Sam", struct));
  pass("someone taken off the project is disconnected and can't come back");

  // Every past value, read by id, against what the clients were shown.
  const reader = connect(dbUrl, 1);
  try {
    const reads = new PgLineReads(reader, MODEL, () => undefined, async (id) => (id === branchModelId(MODEL, hidden) ? branchModelId(MODEL, mech) : MODEL));
    let compared = 0;
    for (const [modelId, revisions] of seen) {
      const history = await reads.lineHistory(modelId === MODEL ? MAIN_LINE_ID : modelId.slice(MODEL.length + 1));
      assert(history);
      for (const [revision, expected] of revisions) {
        assert.equal(watchedJson(await history.elementsAt(revision, [ROOF, RTU, RTU_TYPE])), expected, `${modelId} at ${revision}`);
        compared += 1;
      }
    }
    pass(`${compared} past versions on ${seen.size} branches read back exactly as the clients saw them`);
  } finally {
    await reader.end();
  }

  // The same reads while someone keeps saving: a value and its revision must come from one moment.
  const racer = connect(dbUrl, 4);
  try {
    let saving = true;
    const got: { readonly revision: number; readonly values: string }[] = [];
    const lanes = Array.from({ length: 4 }, async () => {
      while (saving) {
        const history = await new PgLineReads(racer, MODEL, () => undefined, async () => MODEL).lineHistory(MAIN_LINE_ID);
        assert(history);
        const revision = await history.headRevision();
        got.push({ revision, values: watchedJson(await history.elementsAt(revision, [ROOF, RTU, RTU_TYPE])) });
      }
    });
    for (let i = 0; i < 120; i += 1) await you.edit(roofAt(4000 + i));
    saving = false;
    await Promise.all(lanes);
    const main = seen.get(MODEL);
    const known = got.filter(({ revision }) => main?.has(revision));
    for (const { revision, values } of known) assert.equal(values, main?.get(revision), `Main at ${revision}, read during an edit`);
    assert(known.length > 100, `Only ${known.length} reads overlapped the edits`);
    pass(`${known.length} reads of Main during 120 edits each matched their own revision`);
  } finally {
    await racer.end();
  }

  await kill();
  await start();
  priya.close();
  priya = await Peer.open("Priya", struct);
  const last = await priya.view();
  assert.equal(last.decisions.find((each) => each.id === decision.id)?.status, "confirmed");
  assert.equal(last.dependencies.find((dep) => dep.id === "dep-rtu")?.status, "holds");
  assert.equal(last.dependencies.find((dep) => dep.id === "dep-roof")?.status, "changed");
  assert.equal(last.claims.length, 2);
  pass("claims, reviews and the confirmed decision survive a second kill");
  for (const peer of [you, avery, priya]) peer.close();
  console.log(JSON.stringify({ drill: "coordination-restart", passed: passed.length }));
} finally {
  lock?.release();
  await kill();
  signIn.kill();
  await sql.end({ timeout: 2 });
}
