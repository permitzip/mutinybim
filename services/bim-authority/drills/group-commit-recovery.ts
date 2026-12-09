/** Invoked by group-commit-recovery.py on its disposable PostgreSQL cluster. */
import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { applyChangeset, asBranchState, canonicalJson, type Changeset, type ModelState } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { KEY_REUSED_MESSAGE, PipelineBrokenError, Sequencer, withoutCommandDigest, type CommitOutcome, type DecidedCommit } from "@permitzip/bim-sync";
import { openLineageHead } from "@permitzip/bim-sync/lineages";
import { lineageCheckpointer, PgLineageCheckpointStore } from "../src/lineages/checkpoints";
import { PgBranchRegistry } from "../src/pg-branches";
import { connect, PostgresCommitStore, toJson, type Sql } from "../src/pg-store";
import { replayThroughLiveAuthority } from "./group-commit-recovery-live";

type Request = Parameters<Sequencer["submit"]>[0];
type Call =
  | { kind: "submit"; id: string; request: Request }
  | { kind: "write" | "release-replies" | "snapshot" };
type Event =
  | { kind: "ready"; revision: number; generation: number }
  | { kind: "batch"; keys: string[]; revisions: number[] }
  | { kind: "written"; revision: number }
  | { kind: "snapshot"; revision: number; canonical: string }
  | { kind: "reply"; id: string; outcome: CommitOutcome }
  | { kind: "failed"; id: string; isBroken: boolean; reason: string };
const TTL_MS = 8_000;

function fixtureUrl(): string {
  const raw = process.env.BIM_FORMAL_RECOVERY_DRILL_URL;
  assert(raw, "Start with group-commit-recovery.py, which creates the throwaway database.");
  const url = new URL(raw);
  assert(url.protocol === "postgresql:" && url.hostname === "127.0.0.1" &&
    url.username === "drill" && url.port && url.pathname === "/formal_recovery_drill" && !url.search,
  "Not a group commit recovery fixture URL.");
  return raw;
}

async function assertFixture(sql: Sql): Promise<void> {
  const [row] = await sql<{ fixture: boolean; durability: boolean }[]>`
    select to_regnamespace('formal_recovery_fixture') is not null as fixture,
           current_setting('fsync') = 'on' and current_setting('synchronous_commit') = 'on' as durability`;
  assert(row?.fixture && row.durability, "Missing disposable fixture marker or database durability disabled.");
}

/** Two IPC gates around the shipping store's real write. No store result is fabricated. */
class GatedStore extends PostgresCommitStore {
  write = Promise.withResolvers<void>();
  reply = Promise.withResolvers<void>();

  override async flush(generation: number, commits: readonly DecidedCommit[]): Promise<void> {
    const write = this.write;
    const reply = this.reply;
    send({ kind: "batch", keys: commits.map(c => c.idempotencyKey), revisions: commits.flatMap(c => c.changeset ? [c.changeset.revision] : []) });
    await write.promise;
    await super.flush(generation, commits);
    send({ kind: "written", revision: this.durableRevision() });
    await reply.promise;
    this.write = Promise.withResolvers<void>();
    this.reply = Promise.withResolvers<void>();
  }
}

function send(event: Event): void {
  assert(process.send, "No drill IPC");
  process.send(event);
}

async function worker(modelId: string, maxBatch: number): Promise<void> {
  assert(process.send, "A drill worker needs a parent process");
  process.once("disconnect", () => process.exit(0));
  const sql = connect(fixtureUrl(), 2);
  await assertFixture(sql);
  const store = new GatedStore(sql, { modelId, owner: randomUUID(), ownerMachine: null, leaseTtlMs: TTL_MS });
  // maxBatch=1 reproduces the protocol witness's individual writes. For the atomicity drill, hold the
  // window open until the second decision, which schedules the two-row batch without a sleep.
  const seq = await Sequencer.start(store, { maxBatch, windowMs: maxBatch === 1 ? 0 : 5_000 });
  const head = await seq.head();
  const term = store.leaseTerm();
  assert(term);
  process.on("message", (call: Call) => {
    if (call.kind === "submit") {
      void seq.submit(call.request).then(
        outcome => send({ kind: "reply", id: call.id, outcome }),
        (error: unknown) => send({
          kind: "failed", id: call.id, isBroken: error instanceof PipelineBrokenError,
          reason: String(error instanceof PipelineBrokenError ? error.reason : error),
        }),
      );
    } else if (call.kind === "write") {
      store.write.resolve();
    } else if (call.kind === "release-replies") {
      store.reply.resolve();
    } else {
      void seq.exportSnapshot().then(snapshot => send({ kind: "snapshot", revision: snapshot.revision, canonical: snapshot.canonical }))
        .catch((error: unknown) => { console.error(error); process.exit(1); });
    }
  });
  send({ kind: "ready", revision: head.revision, generation: term.generation });
}

class Owner {
  private readonly child: ChildProcess;
  private readonly inbox: Event[] = [];

  constructor(modelId: string, maxBatch: number) {
    this.child = fork(fileURLToPath(import.meta.url), ["--worker", modelId, String(maxBatch)], {
      execArgv: ["--import", "tsx"], stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    this.child.on("message", (event: Event) => this.inbox.push(event));
  }

  call(call: Call): void {
    assert(this.child.connected, "Drill worker disconnected before " + call.kind);
    this.child.send(call);
  }

  sawReply(except?: string): boolean {
    return this.inbox.some(event => (event.kind === "reply" || event.kind === "failed") && event.id !== except);
  }

  async next<K extends Event["kind"]>(kind: K): Promise<Extract<Event, { kind: K }>> {
    const deadline = performance.now() + 15_000;
    while (performance.now() < deadline) {
      const position = this.inbox.findIndex(event => event.kind === kind);
      if (position >= 0) return this.inbox.splice(position, 1)[0] as Extract<Event, { kind: K }>;
      assert(this.child.connected, "Drill worker disconnected while waiting for " + kind);
      await delay(10);
    }
    throw new Error("Timed out waiting for " + kind + ". Received: " + JSON.stringify(this.inbox));
  }

  async crash(): Promise<void> {
    assert(this.child.exitCode === null && this.child.signalCode === null, "Worker already exited before the deliberate crash");
    const done = once(this.child, "exit");
    assert(this.child.kill("SIGKILL"), "Could not kill the live drill worker");
    const [, signal] = await done;
    assert.equal(signal, "SIGKILL");
    assert(!this.sawReply(), "Worker acknowledged a request before the crash boundary");
  }

  async dispose(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const done = once(this.child, "exit");
    this.child.kill("SIGKILL");
    await done;
  }
}

async function seed(sql: Sql, modelId: string): Promise<ModelState> {
  const model = createDemoModel(modelId);
  const project = randomUUID();
  // Same synthetic model and row layout as the group-commit-store load drill.
  await sql.begin(async tx => {
    await tx`insert into public.projects (id, project_number, name) values (${project}, ${modelId}, 'Group commit recovery drill')`;
    await tx`insert into bim.models (id, project_id, revision, lease_generation, settings)
             values (${modelId}, ${project}, ${model.revision}, 0, ${sql.json(toJson(model.settings))})`;
    for (const el of Object.values(model.elements)) {
      await tx`insert into bim.elements (model_id, element_id, kind, version, body)
               values (${modelId}, ${el.id}, ${el.kind}, ${el.version}, ${sql.json(toJson(el))})`;
    }
    for (const [ordinal, c] of model.connections.entries()) {
      await tx`insert into bim.connections (model_id, connection_id, ordinal, a_element, a_end, b_element, b_end)
               values (${modelId}, ${c.id}, ${ordinal}, ${c.a.elementId}, ${c.a.end}, ${c.b.elementId}, ${c.b.end})`;
    }
  });
  return model;
}

type Durable = {
  revision: number;
  journal: Changeset[];
  answers: { key: string; outcome: CommitOutcome }[];
  elements: unknown;
  connections: unknown;
  settings: unknown;
};

async function durable(sql: Sql, modelId: string): Promise<Durable> {
  // One PostgreSQL MVCC view, independent of the worker's speculative cache.
  const [row] = await sql<{ state: Durable }[]>`
    select jsonb_build_object(
      'revision', revision, 'settings', settings,
      'elements', (select jsonb_agg(to_jsonb(e) order by element_id) from bim.elements e where e.model_id = m.id),
      'connections', (select jsonb_agg(to_jsonb(c) order by ordinal) from bim.connections c where c.model_id = m.id),
      'journal', (select coalesce(jsonb_agg(body order by revision), '[]'::jsonb) from bim.changesets j where j.model_id = m.id),
      'answers', (select coalesce(jsonb_agg(jsonb_build_object('key', idempotency_key, 'outcome', outcome) order by idempotency_key), '[]'::jsonb)
                  from bim.command_outcomes a where a.model_id = m.id)
    ) as state from bim.models m where id = ${modelId}`;
  assert(row);
  return row.state;
}

async function expireNaturally(sql: Sql, modelId: string): Promise<void> {
  const deadline = performance.now() + TTL_MS + 2_000;
  for (;;) {
    const [row] = await sql<{ expired: boolean }[]>`
      select lease_expires_at <= clock_timestamp() as expired from bim.models where id = ${modelId}`;
    if (row?.expired) return;
    assert(performance.now() < deadline, "Crashed owner's database lease did not expire");
    await delay(75);
  }
}

function level(baseRevision: number, key: string, client: "a" | "b", payload: "p0" | "p1" = "p0") {
  return {
    idempotencyKey: "formal-save-" + key, baseRevision,
    actor: { id: "formal-editor-" + client, name: "Test Editor " + client, kind: "human" },
    clientSessionId: "formal-session-" + client,
    command: {
      type: "create_level", levelId: "formal-level-" + key, name: "Test level " + key + " " + payload,
      elevationMm: 10_000 + (key === "k1" || key === "atomic-b" ? 4_000 : 0) + (payload === "p1" ? 1_000 : 0),
    },
  } satisfies Request;
}

async function checkWrite(sql: Sql, seedModel: ModelState, owner: Owner, keys: string[], count: number, previousReply?: string): Promise<Durable> {
  const batch = await owner.next("batch");
  const before = await durable(sql, seedModel.modelId);
  assert.equal(before.revision, seedModel.revision + count);
  assert.equal(before.journal.length, count);
  assert.equal(before.answers.length, count);
  assert.deepEqual(batch.keys, keys);
  assert.deepEqual(batch.revisions, keys.map((_, i) => before.revision + i + 1));
  assert(!owner.sawReply(previousReply), "Reported an outcome before the write");
  owner.call({ kind: "write" });
  assert.equal((await owner.next("written")).revision, before.revision + keys.length);
  const after = await durable(sql, seedModel.modelId);
  assert.equal(after.revision, before.revision + keys.length);
  assert.equal(after.journal.length, count + keys.length);
  assert.equal(after.answers.length, count + keys.length);
  assert.deepEqual(after.journal.slice(count).map(cs => cs.idempotencyKey), keys);
  assert(!owner.sawReply(previousReply), "Reported an outcome while replies were held");
  return after;
}

async function durableReplay(sql: Sql): Promise<string> {
  // #451 WitnessDurableReplay: init, submit, write, takeover, same submit, reply at 1.
  const seedModel = await seed(sql, "formal-committed");
  const old = new Owner(seedModel.modelId, 1);
  let next: Owner | undefined;
  try {
    const ready = await old.next("ready");
    assert.equal(ready.revision, seedModel.revision);
    const request = level(seedModel.revision, "k0", "a");
    old.call({ kind: "submit", id: "lost reply", request });
    const saved = await checkWrite(sql, seedModel, old, [request.idempotencyKey], 0);
    await old.crash();
    await expireNaturally(sql, seedModel.modelId);
    next = new Owner(seedModel.modelId, 1);
    const reopened = await next.next("ready");
    assert.equal(reopened.generation, ready.generation + 1);
    assert.equal(reopened.revision, seedModel.revision + 1);
    next.call({ kind: "submit", id: "retry", request });
    const retry = await next.next("reply");
    assert.equal(retry.id, "retry");
    assert(retry.outcome.status === "committed");
    assert.equal(retry.outcome.revision, reopened.revision);
    const stored = saved.answers[0];
    assert(stored?.key === request.idempotencyKey && stored.outcome.commandDigest);
    assert.deepEqual(retry.outcome, withoutCommandDigest(stored.outcome), "The original durable answer must be replayed");
    const writtenLevel = saved.journal[0]?.elements.find(el => el.id === request.command.levelId);
    assert(writtenLevel?.kind === "level" && writtenLevel.name === request.command.name, "Journal did not record the requested level");
    next.call({ kind: "submit", id: "different payload", request: level(seedModel.revision, "k0", "a", "p1") });
    const changed = await next.next("reply");
    assert.equal(changed.id, "different payload");
    assert(changed.outcome.status === "rejected");
    assert.equal(changed.outcome.error.message, KEY_REUSED_MESSAGE);
    assert.equal(canonicalJson(await durable(sql, seedModel.modelId)), canonicalJson(saved), "Retry or mismatched payload changed durable rows");
    return "WitnessDurableReplay: generation " + ready.generation + " -> " + reopened.generation + ", original revision " +
      reopened.revision + " returned, exactly one journal entry and answer, changed payload refused";
  } finally {
    await old.dispose();
    await next?.dispose();
  }
}

async function journalParity(sql: Sql): Promise<string> {
  // #451 WitnessTwoRevisions: init, submit a, submit b, write twice, reply a at 1 with head at 2.
  const seedModel = await seed(sql, "formal-journal");
  const first = new Owner(seedModel.modelId, 1);
  let next: Owner | undefined;
  try {
    const ready = await first.next("ready");
    assert.equal(ready.revision, seedModel.revision);
    const a = level(seedModel.revision, "k0", "a");
    const b = level(seedModel.revision, "k1", "b");
    first.call({ kind: "submit", id: "a", request: a });
    first.call({ kind: "submit", id: "b", request: b });
    await checkWrite(sql, seedModel, first, [a.idempotencyKey], 0);
    first.call({ kind: "release-replies" });
    // The witness observes A's reply after both writes. A may already be buffered in IPC.
    await checkWrite(sql, seedModel, first, [b.idempotencyKey], 1, "a");
    const aReply = await first.next("reply");
    assert(aReply.id === "a" && aReply.outcome.status === "committed");
    assert.equal(aReply.outcome.revision, seedModel.revision + 1);
    first.call({ kind: "release-replies" });
    const bReply = await first.next("reply");
    assert(bReply.id === "b" && bReply.outcome.status === "committed");
    assert.equal(bReply.outcome.revision, seedModel.revision + 2);
    await first.dispose();
    await expireNaturally(sql, seedModel.modelId);
    next = new Owner(seedModel.modelId, 1);
    assert.equal((await next.next("ready")).generation, ready.generation + 1);
    next.call({ kind: "snapshot" });
    const snapshot = await next.next("snapshot");
    const journal = (await durable(sql, seedModel.modelId)).journal;
    assert.equal(snapshot.revision, seedModel.revision + 2);
    assert.deepEqual(journal.map(cs => cs.revision), [seedModel.revision + 1, seedModel.revision + 2]);
    assert.equal(snapshot.canonical, canonicalJson(journal.reduce(applyChangeset, seedModel)), "Recovered snapshot differs from the original seed + persisted journal");
    assert.notEqual(snapshot.canonical, canonicalJson(journal.slice(0, -1).reduce(applyChangeset, seedModel)), "Omitting a durable change was not detected");
    return "WitnessTwoRevisions: recovered snapshot equals two durable journal entries, missing-entry control differs";
  } finally {
    await first.dispose();
    await next?.dispose();
  }
}

async function liveAuthorityRestart(sql: Sql): Promise<string> {
  const model = await seed(sql, "formal-authority");
  return replayThroughLiveAuthority({
    dbUrl: fixtureUrl(), seed: model, durable: () => durable(sql, model.modelId),
    leaseGeneration: async () => {
      const [row] = await sql<{ generation: string }[]>`
        select lease_generation::text as generation from bim.models where id = ${model.modelId}`;
      assert(row);
      return Number(row.generation);
    },
  });
}

async function checkpointParity(sql: Sql): Promise<string> {
  const seedModel = await seed(sql, "formal-checkpoint-base");
  const branch = await new PgBranchRegistry(sql).create({
    baseModelId: seedModel.modelId, baseRevision: seedModel.revision, name: "Synthetic checkpoint copy", createdBy: "formal-editor-a",
  });
  const store = (connection: Sql) => new PostgresCommitStore(connection, {
    modelId: branch.modelId, owner: randomUUID(), ownerMachine: null, leaseTtlMs: TTL_MS,
    branch: {
      baseRevision: branch.baseRevision,
      // The parent is also opened from persisted rows on a separate connection pool.
      base: new PostgresCommitStore(sql, { modelId: seedModel.modelId, owner: "parent-reader", ownerMachine: null, leaseTtlMs: TTL_MS }),
    },
  });
  const checkpoints = new PgLineageCheckpointStore(sql);
  const writer = store(sql);
  const seq = await Sequencer.start(writer);
  const fork = asBranchState(seedModel, branch.modelId);
  const takenAt = fork.revision + 1;
  const expected = fork.revision + 2;
  try {
    await seq.head();
    const first = await seq.submit(level(fork.revision, "k0", "a"));
    assert(first.status === "committed" && first.revision === takenAt);
    // Same checkpointer as the live authority, with a shorter cadence for this two-edit fixture.
    const checkpoint = lineageCheckpointer({
      store: checkpoints, modelId: branch.modelId, lineageId: branch.modelId, forkRevision: fork.revision,
      head: () => seq.head(), ownChanges: since => seq.changesSince(since), every: 1,
    });
    checkpoint(takenAt);
    const deadline = performance.now() + 5_000;
    while (!(await checkpoints.latest(branch.modelId, takenAt))) {
      assert(performance.now() < deadline, "Production checkpointer did not persist the non-initial checkpoint");
      await delay(25);
    }
    const later = await seq.submit(level(takenAt, "k1", "b"));
    assert(later.status === "committed" && later.revision === expected);
    // Leave the checkpoint at revision 1. The next production read must load the later journal suffix.
  } finally {
    assert(await writer.releaseLease());
  }

  const journal = (await durable(sql, branch.modelId)).journal;
  assert.deepEqual(journal.map(cs => cs.revision), [takenAt, expected]);
  const full = canonicalJson(journal.reduce(applyChangeset, fork));
  const persisted = await checkpoints.latest(branch.modelId, expected);
  assert(persisted && persisted.checkpoint.revision === takenAt && persisted.forkRevision === fork.revision);
  const later = journal.filter(cs => cs.revision > persisted.checkpoint.revision);
  assert.deepEqual(later.map(cs => cs.revision), [expected]);
  const withDelta = openLineageHead({ fork, checkpoint: persisted, own: later });
  const withoutDelta = openLineageHead({ fork, checkpoint: persisted, own: [] });
  assert.equal(withDelta.fromCheckpoint, takenAt);
  assert.equal(withDelta.replayed, 1);
  assert.equal(withoutDelta.model.revision, takenAt);
  assert.equal(canonicalJson(withDelta.model), full, "Production checkpoint replay disagrees with a full replay from the fork");
  assert.notEqual(canonicalJson(withoutDelta.model), full, "Omitting the post-checkpoint edit was not detected");

  const freshSql = connect(fixtureUrl(), 1);
  try {
    const reopened = store(freshSql);
    const owner = await Sequencer.start(reopened);
    try {
      const snapshot = await owner.exportSnapshot();
      assert.equal(snapshot.revision, expected);
      assert.equal(snapshot.canonical, full, "The reopened branch snapshot disagrees with independent full replay");
    } finally {
      await reopened.releaseLease();
    }
  } finally {
    await freshSql.end({ timeout: 5 });
  }
  return "branch checkpoint at revision " + takenAt + " + persisted delta at " + expected +
    " equals full replay and reopened snapshot, omitted-delta control differs";
}

async function failedBatch(sql: Sql): Promise<string> {
  const seedModel = await seed(sql, "formal-atomicity");
  const a = level(seedModel.revision, "atomic-a", "a");
  const b = level(seedModel.revision, "atomic-b", "b");
  const before = await durable(sql, seedModel.modelId);
  // The actual SQL statement reaches an AFTER INSERT trigger on the second outcome. A refused
  // command or an exception before I/O would not exercise rollback of the statement's writes.
  await sql`create function formal_recovery_fixture.refuse_second_outcome() returns trigger language plpgsql as $$
    begin
      if new.model_id = 'formal-atomicity' and new.idempotency_key = 'formal-save-atomic-b' then
        raise exception 'drill rejected the second answer';
      end if;
      return new;
    end $$`;
  await sql`create trigger formal_recovery_refuse_second after insert on bim.command_outcomes
           for each row execute function formal_recovery_fixture.refuse_second_outcome()`;
  const owner = new Owner(seedModel.modelId, 2);
  let next: Owner | undefined;
  try {
    const ready = await owner.next("ready");
    owner.call({ kind: "submit", id: "a", request: a });
    owner.call({ kind: "submit", id: "b", request: b });
    const batch = await owner.next("batch");
    assert.deepEqual(batch.keys, [a.idempotencyKey, b.idempotencyKey], "Both decisions must be in the failed write");
    assert.deepEqual(batch.revisions, [seedModel.revision + 1, seedModel.revision + 2]);
    owner.call({ kind: "write" });
    const failures = [await owner.next("failed"), await owner.next("failed")];
    assert.deepEqual(failures.map(f => f.id).sort(), ["a", "b"]);
    for (const failure of failures) {
      assert(failure.isBroken);
      assert.match(failure.reason, /drill rejected the second answer/);
    }
    assert(!owner.sawReply(), "Any remaining outcome means a failed batch reported success");
    assert.equal(canonicalJson(await durable(sql, seedModel.modelId)), canonicalJson(before), "Failed batch left a revision, model row, journal entry or durable answer");
    await owner.dispose();
    await sql`drop trigger formal_recovery_refuse_second on bim.command_outcomes`;
    await expireNaturally(sql, seedModel.modelId);
    next = new Owner(seedModel.modelId, 2);
    const recovered = await next.next("ready");
    assert.equal(recovered.generation, ready.generation + 1);
    assert.equal(recovered.revision, seedModel.revision);
    next.call({ kind: "submit", id: "a", request: a });
    next.call({ kind: "submit", id: "b", request: b });
    await checkWrite(sql, seedModel, next, batch.keys, 0);
    next.call({ kind: "release-replies" });
    for (const [id, i] of [["a", 1], ["b", 2]] as const) {
      const reply: Extract<Event, { kind: "reply" }> = await next.next("reply");
      assert(reply.id === id && reply.outcome.status === "committed");
      assert.equal(reply.outcome.revision, seedModel.revision + i);
    }
    return "failed two-decision batch: no durable rows changed and neither acknowledged, same two requests succeeded after restart";
  } finally {
    await owner.dispose();
    await next?.dispose();
  }
}

async function main(): Promise<void> {
  installFirstPartyAddOns();
  const model = process.argv[3];
  if (process.argv[2] === "--worker" && model) {
    await worker(model, Number(process.argv[4]));
    return;
  }
  const cases = new Map([
    ["durable-replay", durableReplay], ["journal-parity", journalParity], ["failed-batch", failedBatch],
    ["authority-restart", liveAuthorityRestart], ["checkpoint-parity", checkpointParity],
  ]);
  const only = process.argv[2];
  assert(process.argv.length <= 3 && (!only || cases.has(only)), "Unrecognized recovery drill case");
  const sql = connect(fixtureUrl(), 4);
  try {
    await assertFixture(sql);
    for (const [name, test] of cases) {
      if (!only || name === only) console.log("PASS " + await test(sql));
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
