// SPDX-License-Identifier: Apache-2.0
// One model server on this computer alone, wired as packages/bim-devserver wires its own, with a count of what it does.
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { WebSocketServer } from "ws";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { InMemoryCommitStore, Sequencer, SyncHub } from "@permitzip/bim-sync";
import { place } from "./serve-place";
import { showcaseDrivablePartsSheet } from "../../packages/bim-first-party/src/seed/showcase-drivable-parts";

function forklift(): PartTypeDefinition {
  for (const c of showcaseDrivablePartsSheet()) if (c.type === "place_part" && c.mark === "TRUCK-1" && c.partType) return c.partType;
  throw new Error("no forklift");
}

function build(kind: string, machines: number): ModelState {
  installFirstPartyAddOns();
  let model: ModelState = kind === "showcase" ? createShowcaseDemoModel("showcase-demo") : { modelId: "showcase-demo", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const run = (command: Command) => {
    const done = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!done.ok) throw new Error(`${command.type}: ${done.error.message}`);
    model = { ...done.model, revision: model.revision };
  };
  if (kind !== "showcase") run({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  for (let i = 0; i < machines; i++) run({ type: "place_part", partId: `crowd-${i}`, typeId: "crowd-forklift-type", levelId: "L1", position: place(i), mark: `CROWD-${i}`, ...(i === 0 ? { partType: forklift() } : {}) } as Command);
  return model;
}

async function main() {
  const [kind = "yard", machines = "2", port = "0"] = process.argv.slice(2);
  const model = build(kind, Number(machines));
  const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore(model)));
  const wss = new WebSocketServer({ host: "127.0.0.1", port: Number(port), path: "/sync", maxPayload: 8 * 1024 * 1024 });
  let [got, sent, refusedDrives] = [0, 0, 0];
  wss.on("connection", (socket) => {
    const conn = { id: randomUUID(), send: (data: string) => { sent += 1; socket.send(data); } };
    hub.join(conn);
    let queue: Promise<void> = Promise.resolve();
    socket.on("message", (data) => {
      got += 1;
      const raw = data.toString();
      queue = queue.then(() => hub.handle(conn, raw)).catch((err: unknown) => console.error("message failed", err));
    });
    socket.on("close", () => { queue = queue.then(() => hub.leave(conn)); });
    socket.on("error", () => undefined);
  });
  await once(wss, "listening");
  const at = wss.address();
  if (!at || typeof at === "string") throw new Error("no port");

  const delay = monitorEventLoopDelay({ resolution: 5 });
  delay.enable();
  let [cpu, elu, since, bytes] = [process.cpuUsage(), performance.eventLoopUtilization(), performance.now(), hub.metrics.bytesOut];
  const read = () => {
    const [cpuNow, eluNow, now] = [process.cpuUsage(cpu), performance.eventLoopUtilization(elu), performance.now()];
    const seconds = (now - since) / 1000;
    const out = {
      seconds, cpu: (cpuNow.user + cpuNow.system) / 1e6 / seconds, busy: eluNow.utilization, lagP99Ms: delay.percentile(99) / 1e6, lagMaxMs: delay.max / 1e6,
      inPerSec: got / seconds, outPerSec: sent / seconds, outMBps: (hub.metrics.bytesOut - bytes) / 1e6 / seconds,
      waitingMB: [...wss.clients].reduce((sum, s) => sum + s.bufferedAmount, 0) / 1e6, rssMB: process.memoryUsage().rss / 1e6, refusedDrives, people: wss.clients.size,
    };
    [cpu, elu, since, bytes, got, sent, refusedDrives] = [process.cpuUsage(), performance.eventLoopUtilization(), now, hub.metrics.bytesOut, 0, 0, 0];
    delay.reset();
    return out;
  };
  process.on("message", (m) => { if (m === "read") process.send?.({ stats: read(), joins: hub.metrics.joins.slice(-3) }); });
  process.send?.({ port: at.port });
  if (!process.send) console.log(`ws://127.0.0.1:${at.port}/sync, model ${model.modelId}, ${Object.keys(model.elements).length} elements`);
}
void main();
