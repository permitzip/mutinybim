/**
 * @jest-environment node
 *
 * Security regression tests for GHSA-g8jw-8r3m-gc39 Findings 2 & 4:
 * - Agent-key connections cannot impersonate humans or another user's agent;
 *   local placeholder actors are canonicalized by the server and adopted via
 *   `welcome.actor`.
 * - Already-joined SyncHub connections cannot swap actor identity/kind/provider
 *   via a second `hello` frame or bypass the agent merge gate.
 */
import { actorSchema, type Actor } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import {
  InMemoryCommitStore,
  MERGE_NEEDS_PERSON,
  Sequencer,
  SyncClient,
  SyncHub,
  agentActor,
  clientMessageSchema,
  mergeSessionHandler,
  principalForAgentKey,
  SavedInMemoryCommitStore,
  type HubConnection,
} from "../src";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";

async function makeHub(
  authorize: NonNullable<ConstructorParameters<typeof SyncHub>[1]>["authorize"],
  merge?: NonNullable<ConstructorParameters<typeof SyncHub>[1]>["merge"],
) {
  const store = new InMemoryCommitStore(createDemoModel());
  const sequencer = await Sequencer.start(store);
  const hub = new SyncHub(sequencer, { authorize, merge });
  return { store, sequencer, hub };
}

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("principalForAgentKey (Finding 2)", () => {
  it("refuses human actors even when claiming the key owner's own id", () => {
    const decision = principalForAgentKey({ id: ALICE_ID, name: "Alice", kind: "human" }, ALICE_ID, {
      allowLocalPlaceholder: true,
    });
    expect(decision.ok).toBe(false);
  });

  it("refuses agent actors claiming another person's id", () => {
    const decision = principalForAgentKey(agentActor(BOB_ID, "run-1", "Spoofed"), ALICE_ID, {
      allowLocalPlaceholder: true,
    });
    expect(decision.ok).toBe(false);
  });

  it("refuses actors claiming a foreign provider", () => {
    const decision = principalForAgentKey(
      { ...agentActor(ALICE_ID, "run-1", "Agent"), provider: "other.idp" },
      ALICE_ID,
      { allowLocalPlaceholder: true },
    );
    expect(decision.ok).toBe(false);
  });

  it("accepts exact owner agent actors and canonicalizes local-user only when opted in", () => {
    const exact = principalForAgentKey(agentActor(ALICE_ID, "run-1", "My Agent"), ALICE_ID);
    expect(exact).toEqual({
      ok: true,
      actor: { id: `agent:${ALICE_ID}:run-1`, name: "My Agent", kind: "agent" },
    });

    const deniedPlaceholder = principalForAgentKey(agentActor("local-user", "run-2", "CLI"), ALICE_ID);
    expect(deniedPlaceholder.ok).toBe(false);

    const canonicalized = principalForAgentKey(agentActor("local-user", "run-2", "CLI"), ALICE_ID, {
      allowLocalPlaceholder: true,
    });
    expect(canonicalized).toEqual({
      ok: true,
      actor: { id: `agent:${ALICE_ID}:run-2`, name: "CLI", kind: "agent" },
    });
  });

  it("SyncClient adopts server-canonicalized welcome.actor and commits carry it", async () => {
    const { hub, store } = await makeHub(async (hello) => {
      const decision = principalForAgentKey(hello.actor, ALICE_ID, { allowLocalPlaceholder: true });
      if (!decision.ok) return { ok: false, reason: decision.reason };
      return {
        ok: true,
        principal: {
          actorId: decision.actor.id,
          actorKind: decision.actor.kind,
          canonicalActor: decision.actor,
          canWrite: true,
        },
      };
    });

    let live = false;
    let client!: SyncClient;
    const conn: HubConnection = {
      id: "conn-1",
      send(raw) {
        setImmediate(() => client.receive(raw));
      },
    };
    client = new SyncClient(
      {
        send(raw) {
          setImmediate(() => void hub.handle(conn, raw));
        },
        close() {
          hub.leave(conn);
        },
      },
      agentActor("local-user", "run-cli", "Local CLI"),
      {
        onStatus(status) {
          if (status === "live") live = true;
        },
      },
      60_000,
      { token: "key-token" },
    );
    hub.join(conn);
    client.opened();

    await until(() => live);

    const req = client.submit({
      type: "create_level",
      levelId: "lvl-sec",
      name: "Canonical Level",
      elevationMm: 0,
    });
    expect(req.ok).toBe(true);

    await until(() => store.headWithHistory().history.length >= 1);
    const history = store.headWithHistory().history;
    expect(history).toHaveLength(1);
    expect(history[0]!.actor).toEqual({
      id: `agent:${ALICE_ID}:run-cli`,
      name: "Local CLI",
      kind: "agent",
    });

    client.dispose();
  });
});

describe("SyncHub immutable connection identity (Finding 4)", () => {
  it("holds unsaved revisions for every peer bound to the same canonical actor", async () => {
    const actor = agentActor(ALICE_ID, "run-shared", "Alice Agent");
    const start = createDemoModel("site-canonical-visibility");
    let releaseSave!: () => void;
    let saveStarted!: () => void;
    const started = new Promise<void>((resolve) => { saveStarted = resolve; });
    const saved = new Promise<void>((resolve) => { releaseSave = resolve; });
    const sequencer = await Sequencer.start(new SavedInMemoryCommitStore(start, [], async () => {
      saveStarted();
      await saved;
    }));
    const hub = new SyncHub(sequencer);
    const first: HubConnection = { id: "conn-alias-a", send() {} };
    const second: HubConnection = { id: "conn-alias-b", send() {} };
    hub.join(first, { actorId: "principal-alias-a", canonicalActor: actor, canWrite: true });
    hub.join(second, { actorId: "principal-alias-b", canonicalActor: actor, canWrite: true });

    const revision = start.revision + 1;
    const commit = sequencer.submit({
      idempotencyKey: "canonical-visibility-1",
      baseRevision: start.revision,
      actor,
      command: { type: "create_level", levelId: "lvl-canonical-visibility", name: "Canonical visibility", elevationMm: 0 },
    });
    await started;

    const visibleRevision = (connectionId: string, head: number) =>
      (hub as unknown as { visibleRevision(id: string, revision: number): number }).visibleRevision(connectionId, head);
    expect(visibleRevision(first.id, revision)).toBe(revision - 1);
    expect(visibleRevision(second.id, revision)).toBe(revision - 1);

    releaseSave();
    await expect(commit).resolves.toMatchObject({ status: "committed", revision });
    expect(visibleRevision(first.id, revision)).toBe(revision);
    expect(visibleRevision(second.id, revision)).toBe(revision);
  });

  it("refuses a second hello that tries to change actor id, kind, or provider", async () => {
    const alice: Actor = { id: ALICE_ID, name: "Alice", kind: "human" };
    const agent = agentActor(ALICE_ID, "run-9", "Alice Agent");
    const { hub } = await makeHub(async (hello) => ({
      ok: true,
      principal: {
        actorId: hello.actor.id,
        actorKind: hello.actor.kind,
        canonicalActor: hello.actor,
        canWrite: true,
      },
    }));

    const sent: unknown[] = [];
    const conn: HubConnection = {
      id: "conn-rehello",
      send(raw: string) {
        sent.push(JSON.parse(raw));
      },
    };
    hub.join(conn);

    await hub.handle(conn, JSON.stringify({
      type: "hello",
      lastRevision: 0,
      actor: agent,
      token: "tok",
    }));
    expect(sent.some((m) => (m as { type?: string }).type === "welcome")).toBe(true);

    sent.length = 0;
    await hub.handle(conn, JSON.stringify({
      type: "hello",
      lastRevision: 0,
      actor: alice,
      token: "tok",
    }));
    expect(sent).toContainEqual(expect.objectContaining({ type: "denied" }));

    // Trying to submit a command claiming kind: "human" after joining as an agent must be refused.
    sent.length = 0;
    await hub.handle(conn, JSON.stringify({
      type: "command",
      request: {
        idempotencyKey: "spoof-kind-1",
        baseRevision: 0,
        actor: { id: agent.id, name: "Fake Human", kind: "human" },
        command: { type: "create_level", levelId: "lvl-bad", name: "Bad", elevationMm: 0 },
      },
    }));
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: "outcome",
        idempotencyKey: "spoof-kind-1",
        outcome: expect.objectContaining({
          status: "rejected",
          error: expect.objectContaining({ code: "forbidden" }),
        }),
      }),
    );
  });

  it("blocks an agent connection from bypassing the merge gate via re-hello or spoofed human kind", async () => {
    const aliceHuman: Actor = { id: ALICE_ID, name: "Alice", kind: "human" };
    const aliceAgent = agentActor(ALICE_ID, "run-merge", "Alice Agent");
    const merge = mergeSessionHandler({
      sides: async () => {
        throw new Error("sides should never be reached by an agent merge_apply");
      },
      source: {
        read: async () => ({ ok: true, approvals: [] }),
      } as unknown as Parameters<typeof mergeSessionHandler>[0]["source"],
      lander: () => ({
        land: async () => ({ ok: true, revision: 1 }),
      }) as unknown as ReturnType<Parameters<typeof mergeSessionHandler>[0]["lander"]>,
      who: () => ({ userId: ALICE_ID, token: "tok", canEdit: true }),
    });

    const { hub } = await makeHub(
      async (hello) => ({
        ok: true,
        principal: {
          actorId: hello.actor.id,
          actorKind: hello.actor.kind,
          canonicalActor: hello.actor,
          canWrite: true,
        },
      }),
      merge,
    );

    const sent: unknown[] = [];
    const conn: HubConnection = {
      id: "conn-merge",
      send(raw: string) {
        sent.push(JSON.parse(raw));
      },
    };
    hub.join(conn);

    // Join as an agent.
    await hub.handle(conn, JSON.stringify({
      type: "hello",
      lastRevision: 0,
      actor: aliceAgent,
      token: "tok",
    }));
    expect(sent.some((m) => (m as { type?: string }).type === "welcome")).toBe(true);

    // Attempt re-hello swap to human — must be denied!
    sent.length = 0;
    await hub.handle(conn, JSON.stringify({
      type: "hello",
      lastRevision: 0,
      actor: aliceHuman,
      token: "tok",
    }));
    expect(sent).toContainEqual(expect.objectContaining({ type: "denied" }));

    // Even after re-hello attempt, merge_apply still sees bound actorKind = "agent" and enforces MERGE_NEEDS_PERSON.
    sent.length = 0;
    await hub.handle(conn, JSON.stringify({
      type: "merge_apply",
      requestId: "req-merge-1",
      proposalId: "33333333-3333-4333-8333-333333333333",
    }));
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: "merge_refused",
        requestId: "req-merge-1",
        message: MERGE_NEEDS_PERSON,
      }),
    );
  });

  it("caps actor.id length at 200 characters across actorSchema, hello, command, and presence (Item 4)", () => {
    const okId = "a".repeat(200);
    const tooLongId = "a".repeat(201);

    expect(actorSchema.safeParse({ id: okId, name: "Alice", kind: "human" }).success).toBe(true);
    expect(actorSchema.safeParse({ id: tooLongId, name: "Alice", kind: "human" }).success).toBe(false);

    expect(
      clientMessageSchema.safeParse({
        type: "hello",
        lastRevision: 0,
        actor: { id: tooLongId, name: "Alice", kind: "human" },
      }).success,
    ).toBe(false);

    expect(
      clientMessageSchema.safeParse({
        type: "presence",
        presence: {
          actor: { id: tooLongId, name: "Alice", kind: "human" },
          activity: { kind: "idle" },
        },
      }).success,
    ).toBe(false);

    expect(
      clientMessageSchema.safeParse({
        type: "command",
        request: {
          idempotencyKey: "test-key-000001",
          baseRevision: 0,
          actor: { id: tooLongId, name: "Alice", kind: "human" },
          command: { type: "create_level", levelId: "lvl-1", name: "L1", elevationMm: 0 },
        },
      }).success,
    ).toBe(false);
  });
});
