/** @jest-environment node */
import { DEFAULT_SETTINGS, type Actor, type ModelState } from "@permitzip/bim-kernel";
import { DurableLog, GroupCommitMemoryStore, Sequencer, SyncClient, SyncHub } from "../src";

const author: Actor = { id: "author", name: "Author", kind: "human" };
const observer: Actor = { id: "observer", name: "Observer", kind: "human" };

function empty(): ModelState {
  return { modelId: "welcome-save-lifecycle", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function latch() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

class GatedLog extends DurableLog {
  readonly started = latch();
  readonly writable = latch();

  override wait(): Promise<void> {
    this.started.open();
    return this.writable.promise;
  }
}

function page(hub: SyncHub, id: string, actor: Actor) {
  const received: Array<{ type: string; model?: ModelState; revision?: number; durableRevision?: number }> = [];
  const welcomed = latch();
  const conn = {
    id,
    send: (raw: string) => {
      const message = JSON.parse(raw) as (typeof received)[number];
      received.push(message);
      if (message.type === "welcome") welcomed.open();
    },
  };
  hub.join(conn, { actorId: actor.id, canWrite: true });
  return {
    received,
    welcomed: welcomed.promise,
    hello: () => hub.handle(conn, JSON.stringify({ type: "hello", actor, lastRevision: -1 })),
    head: () => hub.handle(conn, JSON.stringify({ type: "heartbeat", lastRevision: 1 })),
    leave: () => hub.leave(conn),
  };
}

describe("welcome and heartbeat across a normal save", () => {
  it("welcomes a second session at the same revision its next head check sees", async () => {
    const log = new GatedLog(empty());
    const store = new GroupCommitMemoryStore(log);
    const sequencer = await Sequencer.start(store, { windowMs: 0 });
    const hub = new SyncHub(sequencer);
    const editor = page(hub, "editor", author);
    await editor.hello();
    const save = sequencer.submit({
      idempotencyKey: "first-floor-save", baseRevision: (await store.head()).revision, actor: author,
      command: { type: "create_level", levelId: "floor", name: "Floor", elevationMm: 0 },
    });
    await log.started.promise;
    const second = page(hub, "second", author);
    const teammate = page(hub, "teammate", observer);
    try {
      await second.hello();
      await teammate.hello();
      expect(second.received.filter((message) => message.type === "welcome")).toHaveLength(0);
      expect(teammate.received).toContainEqual(expect.objectContaining({
        type: "welcome", model: expect.objectContaining({ revision: 1 }), durableRevision: 0,
      }));
      log.writable.open();
      await expect(save).resolves.toMatchObject({ status: "committed", revision: 1 });
      await second.welcomed;
      await second.head();
      expect(second.received.filter((message) => message.type === "welcome")).toEqual([
        expect.objectContaining({ model: expect.objectContaining({ revision: 1 }), durableRevision: 1 }),
      ]);
      expect(second.received.at(-1)).toMatchObject({ type: "head", revision: 1 });
    } finally {
      log.writable.open();
      await save;
      editor.leave();
      second.leave();
      teammate.leave();
    }
  });

  it("retries a transient initial snapshot read and sends exactly one welcome", async () => {
    const sequencer = await Sequencer.start(new GroupCommitMemoryStore(new DurableLog(empty())), { windowMs: 0 });
    const hub = new SyncHub(sequencer);
    const first = page(hub, "first", author);
    const read = jest.spyOn(sequencer, "headSnapshot").mockRejectedValueOnce(new Error("temporarily unavailable"));
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      await first.hello();
      expect(first.received.map((message) => message.type)).toEqual(["unavailable"]);
      await first.welcomed;
      expect(first.received.map((message) => message.type)).toEqual(["unavailable", "welcome"]);
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      first.leave();
      read.mockRestore();
      log.mockRestore();
    }
  });

  it("checks the new socket's head only after welcome and resends the same pending save key", () => {
    const sent: Array<{ type: string; request?: { idempotencyKey: string }; lastRevision?: number }> = [];
    const client = new SyncClient({ send: (raw) => sent.push(JSON.parse(raw)), close: () => {} }, author, {}, 60_000, {
      clientSessionId: "welcome-save-reconnect", meter: null,
    });
    const welcome = JSON.stringify({ type: "welcome", model: empty(), durableRevision: 0 });
    try {
      client.opened();
      client.receive(welcome);
      expect(client.submit({ type: "create_level", levelId: "floor", name: "Floor", elevationMm: 0 }, {
        idempotencyKey: "pending-floor-save",
      }).ok).toBe(true);
      client.closed();
      sent.length = 0;
      client.opened();
      client.checkHead();
      expect(sent.map((message) => message.type)).toEqual(["hello"]);
      expect(client.pendingCount()).toBe(1);
      client.receive(welcome);
      client.checkHead();
      expect(sent).toEqual([
        expect.objectContaining({ type: "hello" }),
        expect.objectContaining({ type: "command", request: expect.objectContaining({ idempotencyKey: "pending-floor-save" }) }),
        expect.objectContaining({ type: "heartbeat", lastRevision: 0 }),
      ]);
    } finally {
      client.closed();
    }
  });
});
