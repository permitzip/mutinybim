/** @jest-environment node */
import { canonicalJson, type Actor, type Command, type ModelState } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { InMemoryCommitStore, Sequencer, SyncClient, SyncHub, type ClientMessage, type CommitOutcome, type ConnectionStatus, type ServerMessage } from "../src";

/** Hold only named wire frames. All requests still go through the real hub and sequencer. */
async function fixture() {
  const store = new InMemoryCommitStore(createDemoModel());
  const hub = new SyncHub(await Sequencer.start(store));
  const inflight: Promise<void>[] = [];

  async function drain(): Promise<void> {
    for (let round = 0; inflight.length; round++) {
      if (round === 30) throw new Error("The test transport did not settle in 30 request rounds");
      await Promise.all(inflight.splice(0));
    }
  }

  function attach(id: string) {
    const actor: Actor = { id, name: id, kind: "human" };
    const incoming: ServerMessage[] = [];
    const outgoing: ClientMessage[] = [];
    const outcomes: { key: string; outcome: CommitOutcome }[] = [];
    const remote: number[] = [];
    const statuses: ConnectionStatus[] = [];
    let open = false;
    let hold: ((frame: ServerMessage) => boolean) | undefined;
    const conn = { id, send: (text: string) => {
      const frame = JSON.parse(text) as ServerMessage;
      if (hold?.(frame)) incoming.push(frame);
      else client.receive(text);
    } };
    const send = (text: string) => {
      if (!open) return;
      outgoing.push(JSON.parse(text) as ClientMessage);
      inflight.push(hub.handle(conn, text));
    };
    const disconnect = () => {
      if (!open) return;
      open = false;
      hub.leave(conn);
      client.closed();
    };
    const client = new SyncClient({ send, close: disconnect }, actor, {
      onOutcome: (request, outcome) => outcomes.push({ key: request.idempotencyKey, outcome }),
      onRemoteChange: (revision) => remote.push(revision),
      onStatus: (status) => statuses.push(status),
    }, 60_000, { clientSessionId: id, meter: null });
    function connect() {
      if (open) throw new Error(`${id} is already connected`);
      open = true;
      hub.join(conn);
      client.opened();
    }
    function edit(command: Command, key: string) {
      const result = client.submit(command, { idempotencyKey: key });
      if (!result.ok) throw new Error(result.error.message);
      return result.request;
    }
    connect();
    return { client, incoming, outgoing, outcomes, remote, statuses, connect, disconnect, edit,
      hold: (predicate?: (frame: ServerMessage) => boolean) => { hold = predicate; },
      replay: (message: ClientMessage) => send(JSON.stringify(message)),
      deliver: (frame: ServerMessage) => client.receive(JSON.stringify(frame)) };
  }

  const a = attach("Avery"), b = attach("Quinn");
  await drain();
  return { a, b, store, drain, dispose: () => { a.client.dispose(); b.client.dispose(); } };
}

const terminal = (terminalId: string, cfm: number): Command => ({ type: "set_terminal_cfm", terminalId, cfm });
function value(model: ModelState | null, id: string): number {
  const el = model?.elements[id];
  if (el?.kind !== "terminal") throw new Error(`Missing terminal ${id}`);
  // Both the legacy wire shape and its lifted authored value are valid.
  const cfm = el.values?.["mechanical.airflow"] ?? el.cfm;
  if (typeof cfm !== "number") throw new Error(`Missing airflow for ${id}`);
  return cfm;
}

test("a missing or out-of-order frame is repaired, and delayed duplicates stay inert after reconnect", async () => {
  const { a, b, store, drain, dispose } = await fixture();
  try {
    b.hold(frame => frame.type === "changeset");
    for (const [i, cfm] of [401, 402, 403].entries()) {
      a.edit(terminal("sd-1", cfm), `recover-wire-${i + 1}`);
      await drain();
    }
    const frames = b.incoming.splice(0);
    expect(frames).toMatchObject([1, 2, 3].map(revision => ({ type: "changeset", changeset: { revision } })));
    b.hold();
    // Revision 2 overtakes 1. Revision 3 is dropped. Neither can be
    // reconstructed from the delivered frames alone.
    b.deliver(frames[1]!);
    b.deliver(frames[1]!);
    expect(b.client.confirmedRevision()).toBe(0);
    expect(b.statuses.at(-1)).toBe("catching_up");
    expect(b.outgoing).toContainEqual({ type: "sync", fromRevision: 0 });
    await drain();
    expect(b.remote).toEqual([1, 2, 3]);
    expect(b.statuses.at(-1)).toBe("live");
    expect(value(b.client.confirmedModel(), "sd-1")).toBe(403);
    expect(canonicalJson(b.client.confirmedModel())).toBe(canonicalJson(await store.head()));
    expect(canonicalJson(a.client.confirmedModel())).toBe(canonicalJson(await store.head()));

    b.disconnect();
    b.connect();
    await drain();
    for (const i of [1, 0, 2, 1]) b.deliver(frames[i]!);
    expect(b.remote).toEqual([1, 2, 3]);
    expect(b.client.confirmedRevision()).toBe(3);
    expect(canonicalJson(b.client.confirmedModel())).toBe(canonicalJson(await store.head()));
  } finally { dispose(); }
});

test("offline edits settle once: conflict rolls back only the refused prediction, while a disjoint save survives", async () => {
  const { a, b, store, drain, dispose } = await fixture();
  try {
    b.disconnect();
    const clash = b.edit(terminal("sd-1", 401), "recover-offline-clash");
    const independent = b.edit(terminal("sd-2", 377), "recover-offline-disjoint");
    expect(b.client.saveState()).toMatchObject({ pending: 2 });
    expect(value(b.client.view(), "sd-1")).toBe(401);
    expect(value(b.client.view(), "sd-2")).toBe(377);
    expect(await store.changesSince(0)).toEqual([]);
    expect(b.outgoing.filter(message => message.type === "command")).toEqual([]);

    const remote = a.edit(terminal("sd-1", 433), "recover-offline-other-actor");
    await drain();
    expect(value(a.client.confirmedModel(), "sd-1")).toBe(433);
    b.hold(frame => frame.type === "outcome" && frame.idempotencyKey === clash.idempotencyKey);
    b.connect();
    await drain();
    expect(b.incoming).toHaveLength(1);
    expect(b.incoming[0]).toMatchObject({ type: "outcome", outcome: { status: "rejected", error: { code: "conflict" } } });
    expect(value(b.client.confirmedModel(), "sd-1")).toBe(433);
    expect(value(b.client.view(), "sd-1")).toBe(401);
    expect(value(b.client.confirmedModel(), "sd-2")).toBe(377);
    expect(b.client.saveState()).toMatchObject({ pending: 1 });

    b.hold();
    b.deliver(b.incoming[0]!);
    b.deliver(b.incoming[0]!);
    for (const request of [clash, independent]) b.replay({ type: "command", request });
    await drain();
    expect(b.outcomes).toEqual([
      { key: independent.idempotencyKey, outcome: expect.objectContaining({ status: "committed", revision: 2 }) },
      { key: clash.idempotencyKey, outcome: expect.objectContaining({ status: "rejected", error: expect.objectContaining({ code: "conflict", message: expect.any(String) }) }) },
    ]);
    expect((await store.changesSince(0)).map(change => change.idempotencyKey)).toEqual([remote.idempotencyKey, independent.idempotencyKey]);
    expect(b.client.saveState()).toEqual({ pending: 0, retrying: 0, message: null });
    expect(value(b.client.view(), "sd-1")).toBe(433);
    expect(value(b.client.view(), "sd-2")).toBe(377);
    expect(canonicalJson(b.client.view())).toBe(canonicalJson(await store.head()));
    expect(canonicalJson(a.client.view())).toBe(canonicalJson(await store.head()));
  } finally { dispose(); }
});

test("undo and redo one person's edit around another person's durable, unrelated change", async () => {
  const { a, b, store, drain, dispose } = await fixture();
  try {
    a.edit({ type: "create_level", levelId: "level-option-a", name: "Option A", elevationMm: 7600 }, "undo-create-option-a");
    await drain();
    b.edit({ type: "create_level", levelId: "level-option-b", name: "Option B", elevationMm: 9100 }, "undo-keep-option-b");
    await drain();
    const prior = (await store.head()).elements["level-option-b"];
    expect(prior).toMatchObject({ kind: "level", elevationMm: 9100 });
    a.edit({ type: "undo", revision: 1 }, "undo-option-a");
    await drain();
    expect((await store.head()).elements["level-option-a"]).toBeUndefined();
    expect((await store.head()).elements["level-option-b"]).toEqual(prior);
    a.edit({ type: "undo", revision: 3 }, "redo-option-a");
    await drain();
    const head = await store.head();
    expect(head.elements["level-option-a"]).toMatchObject({ kind: "level", elevationMm: 7600 });
    expect(head.elements["level-option-b"]).toEqual(prior);
    expect((await store.changesSince(0)).slice(2).map(change => ({ writes: change.elements.map(record => record.id), removals: change.removedIds ?? [] })))
      .toEqual([{ writes: [], removals: ["level-option-a"] }, { writes: ["level-option-a"], removals: [] }]);
    expect(canonicalJson(a.client.view())).toBe(canonicalJson(head));
    expect(canonicalJson(b.client.view())).toBe(canonicalJson(head));
  } finally { dispose(); }
});
