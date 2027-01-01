/** @jest-environment node */
/**
 * #3500: a screen session opens the editor with access=view. On the local demo that connection is a viewer: the
 * server refuses its edits whatever it sends, the model revision does not move, and the session is told it may only look.
 */
import WebSocket from "ws";
import { clientProtocol, PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { startEphemeralServer } from "./start-ephemeral-server";
import { screenSessionRefusal, syncPrincipal, viewOnlyEditorUrl } from "../src/screen-session";

jest.setTimeout(120_000);

type Message = { type: string; [key: string]: unknown };

/** One `/sync` connection that has said hello; `next` waits for the first message of a type. */
async function connect(syncUrl: string, modelId: string, name: string) {
  const ws = new WebSocket(syncUrl);
  const seen: Message[] = [];
  const waiting: Array<{ type: string; resolve: (msg: Message) => void }> = [];
  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString()) as Message;
    const i = waiting.findIndex((w) => w.type === msg.type);
    if (i >= 0) waiting.splice(i, 1)[0]!.resolve(msg);
    else seen.push(msg);
  });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const next = (type: string) => {
    const i = seen.findIndex((m) => m.type === type);
    if (i >= 0) return Promise.resolve(seen.splice(i, 1)[0]!);
    return new Promise<Message>((resolve) => waiting.push({ type, resolve }));
  };
  const actor = { id: `local-${name.toLowerCase()}`, name, kind: "human" as const };
  // The whole welcome in one message: this test reads it directly.
  const base = clientProtocol();
  const protocol = { ...base, features: base.features.filter((f) => f !== PROTOCOL_FEATURES.welcomeParts) };
  ws.send(JSON.stringify({ type: "hello", actor, lastRevision: -1, modelId, protocol }));
  const welcome = await next("welcome") as Message & { model: { revision: number; elements: Record<string, { kind: string }> }; canWrite?: boolean };
  let n = 0;
  const submit = async (command: Record<string, unknown>, baseRevision: number) => {
    const idempotencyKey = `${actor.id}-${Date.now()}-${n++}`;
    ws.send(JSON.stringify({ type: "command", request: { idempotencyKey, baseRevision, actor, command } }));
    const reply = await next("outcome") as Message & { idempotencyKey: string; outcome: { status: string; revision?: number; error?: { code: string; message: string } } };
    expect(reply.idempotencyKey).toBe(idempotencyKey);
    return reply.outcome;
  };
  return { ws, welcome, submit };
}

test("only access=view makes a connection a viewer, and a screen session starts only on view", () => {
  expect(syncPrincipal("/sync?access=view&model=showcase-demo")).toEqual({ actorId: "*", canWrite: false, reportWriteAccess: true });
  expect(syncPrincipal("/sync")).toBeUndefined();
  expect(syncPrincipal("/sync?access=edit")).toBeUndefined();
  expect(syncPrincipal(undefined)).toBeUndefined();
  expect(viewOnlyEditorUrl("http://127.0.0.1:3751", "showcase-demo")).toBe("http://127.0.0.1:3751/m/showcase-demo?view=plan&access=view");
  expect(screenSessionRefusal("view")).toBeNull();
  expect(screenSessionRefusal("edit")).toContain("can change the model");
  expect(screenSessionRefusal("waiting")).toContain("hasn't said yet");
  expect(screenSessionRefusal(null)).toContain("hasn't said yet");
});

test("on the local demo, a viewer's delete of a selected level is refused and the revision does not change", async () => {
  const server = await startEphemeralServer("blank");
  const sockets: WebSocket[] = [];
  try {
    const modelId = "blank-demo";
    const syncUrl = `${server.origin.replace(/^http/, "ws")}/sync`;
    // An ordinary local session adds the element the viewer will have selected.
    const writer = await connect(syncUrl, modelId, "Writer");
    sockets.push(writer.ws);
    const levelId = "lvl-screen-3500";
    const made = await writer.submit({ type: "create_level", levelId, name: "SCREEN TEST", elevationMm: 9000 }, writer.welcome.model.revision);
    expect(made).toMatchObject({ status: "committed" });

    const viewer = await connect(`${syncUrl}?access=view`, modelId, "Screen");
    sockets.push(viewer.ws);
    // The session is told it may only look, so the editor greys out editing.
    expect(viewer.welcome.canWrite).toBe(false);
    const before = viewer.welcome.model.revision;
    expect(viewer.welcome.model.elements[levelId]).toBeDefined();
    const refused = await viewer.submit({ type: "delete_elements", ids: [levelId], policy: "cascade" }, before);
    expect(refused).toMatchObject({ status: "rejected", error: { code: "forbidden", message: expect.stringContaining("can view this model but not edit it") } });

    // Read back from a fresh client: nothing changed.
    const fresh = await connect(syncUrl, modelId, "Reader");
    sockets.push(fresh.ws);
    expect(fresh.welcome.model.revision).toBe(before);
    expect(fresh.welcome.model.elements[levelId]).toBeDefined();

    // The same delete from an ordinary session goes through, so the refusal was the role and not the request.
    expect(await fresh.submit({ type: "delete_elements", ids: [levelId], policy: "cascade" }, before)).toMatchObject({ status: "committed" });
  } finally {
    for (const ws of sockets) ws.close();
    await server.stop();
  }
});
