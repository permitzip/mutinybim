import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { on, once } from "node:events";
import { createServer, type Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { WebSocket } from "ws";
import { KEY_REUSED_MESSAGE, SyncClient, type ServerMessage } from "@permitzip/bim-sync";
import type { Actor, ModelState } from "@permitzip/bim-kernel";

async function listen(server: Server): Promise<number> {
  const ready = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await ready;
  const address = server.address();
  assert(address && typeof address !== "string");
  return address.port;
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

async function waitReady(child: ChildProcess, port: number, commit: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    assert(child.exitCode === null && child.signalCode === null, "Authority exited before readiness");
    const response = await fetch("http://127.0.0.1:" + port + "/health", { signal: AbortSignal.timeout(1_000) })
      .then(async res => res.ok ? await res.json() as { commit?: string } : null, () => null);
    if (response?.commit === commit) return;
    await delay(50);
  }
  throw new Error("Authority did not become ready");
}

async function stopAuthority(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit", { signal: AbortSignal.timeout(8_000) });
  child.kill("SIGTERM");
  try {
    const [code, signal] = await exited;
    assert.equal(code, 0, "Authority exited without its normal shutdown: " + String(signal));
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) {
      const killed = once(child, "exit", { signal: AbortSignal.timeout(5_000) });
      child.kill("SIGKILL");
      await killed;
    }
    throw error;
  }
}

/** Real editor client plus its wire messages, using the same shape as native-live-sockets.ts. */
class Peer {
  readonly socket: WebSocket;
  readonly client: SyncClient;
  private readonly messages: ReturnType<typeof on>;
  readonly disconnected: Promise<unknown[]>;

  constructor(port: number, modelId: string, token: string, actor: Actor) {
    this.socket = new WebSocket("ws://127.0.0.1:" + port + "/sync?model=" + encodeURIComponent(modelId));
    this.messages = on(this.socket, "message", { close: ["close"], signal: AbortSignal.timeout(30_000) });
    this.disconnected = once(this.socket, "close", { signal: AbortSignal.timeout(30_000) });
    // The message iterator surfaces errors during join. The close promise is only awaited on restart.
    void this.disconnected.catch(() => undefined);
    this.client = new SyncClient(this.socket, actor, {}, 60_000, { modelId, token, clientSessionId: "formal-live-session" });
    this.socket.on("open", () => this.client.opened());
    this.socket.on("message", raw => this.client.receive(raw.toString()));
    this.socket.on("close", () => this.client.closed());
  }

  async next<T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
    for (;;) {
      const event = await this.messages.next();
      assert(!event.done, "Socket closed before " + type);
      const message: ServerMessage = JSON.parse(event.value[0].toString());
      if (message.type === type) return message as Extract<ServerMessage, { type: T }>;
      if (message.type === "denied") throw new Error(message.reason);
      if (message.type === "unavailable" || message.type === "error") throw new Error(message.message);
    }
  }

  async close(): Promise<void> {
    this.client.dispose();
    this.socket.terminate();
    await this.messages.return?.();
  }
}

/** The exact crash cutpoint is covered by the worker drill. This covers the shipping server, wire and restart. */
export async function replayThroughLiveAuthority(input: {
  dbUrl: string;
  seed: ModelState;
  durable: () => Promise<unknown>;
  leaseGeneration: () => Promise<number>;
}): Promise<string> {
  const { dbUrl, seed, durable, leaseGeneration } = input;
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...await exportJWK(publicKey), kid: "recovery-drill", alg: "ES256" };
  const keys = createServer((request, response) => {
    if (request.url !== "/jwks") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys: [jwk] }));
  });
  const actor: Actor = { id: randomUUID(), name: "Synthetic restart editor", kind: "human" };
  let running: ChildProcess | undefined;
  let peer: Peer | undefined;
  try {
    const issuer = "http://127.0.0.1:" + await listen(keys);
    const token = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: jwk.kid })
      .setIssuer(issuer).setAudience("authenticated").setSubject(actor.id).setExpirationTime("5m").sign(privateKey);
    const slot = createServer();
    const port = await listen(slot);
    await close(slot);

    async function start(): Promise<ChildProcess> {
      const commit = "formal-restart-" + randomUUID();
      const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
        stdio: ["ignore", "inherit", "inherit"],
        env: {
          ...process.env, PORT: String(port), BIM_AUTHORITY_BIND_HOST: "127.0.0.1",
          BIM_AUTHORITY_COMMIT: commit, BIM_AUTHORITY_SERVED_MODELS: seed.modelId, BIM_AUTHORITY_PREWARM: "0",
          MUTINYBIM_AUTH_MODE: "hosted", MUTINYBIM_LOCAL_STACK: "1", MUTINYBIM_DB_URL: dbUrl,
          MUTINYBIM_AUTHORIZER_MODULE: "./src/host/single-user.ts",
          MUTINYBIM_SINGLE_USER_ID: actor.id, MUTINYBIM_SINGLE_USER_ISSUER: issuer,
          MUTINYBIM_SINGLE_USER_JWKS_URL: issuer + "/jwks",
        },
      });
      running = child;
      await waitReady(child, port, commit);
      return child;
    }

    const original = await start();
    peer = new Peer(port, seed.modelId, token, actor);
    assert.equal((await peer.next("welcome")).model.revision, seed.revision);
    const generation = await leaseGeneration();
    const command = { type: "create_level", levelId: "formal-live-level", name: "Synthetic restart deck", elevationMm: 10_000 } as const;
    const initial = peer.client.submit(command, { idempotencyKey: "formal-live-save-key" });
    assert(initial.ok, "Client must send the original command");
    const reply = await peer.next("outcome");
    assert.equal(reply.idempotencyKey, initial.request.idempotencyKey);
    assert(reply.outcome.status === "committed");
    assert.equal(reply.outcome.revision, seed.revision + 1);
    const saved = await durable();

    await stopAuthority(original);
    await peer.disconnected;
    await peer.close();
    const restarted = await start();
    assert.notEqual(restarted.pid, original.pid, "A distinct server process must open the model");
    peer = new Peer(port, seed.modelId, token, actor);
    const { model } = await peer.next("welcome");
    assert.equal(model.revision, reply.outcome.revision);
    assert.equal(await leaseGeneration(), generation + 1);
    const level = model.elements[command.levelId];
    assert(level?.kind === "level" && level.name === command.name);
    // Bypass only the new local prediction (which sees an existing level), not the wire or server.
    peer.socket.send(JSON.stringify({ type: "command", request: initial.request }));
    const retried = await peer.next("outcome");
    assert.deepEqual(retried, reply);
    peer.socket.send(JSON.stringify({
      type: "command", request: { ...initial.request, command: { ...command, name: "Wrong payload" } },
    }));
    const refused = await peer.next("outcome");
    assert(refused.outcome.status === "rejected");
    assert.equal(refused.outcome.error.message, KEY_REUSED_MESSAGE);
    assert.deepEqual(await durable(), saved, "A reconnect retry must not duplicate or change the durable state");
    return "shipping authority restarted (" + original.pid + " -> " + restarted.pid +
      "), WebSocket reopened revision " + model.revision + ", retry returned the same answer and mismatched payload was refused";
  } finally {
    try {
      await peer?.close();
    } finally {
      try {
        if (running) await stopAuthority(running);
      } finally {
        await close(keys);
      }
    }
  }
}
