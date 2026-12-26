// SPDX-License-Identifier: Apache-2.0
// One person's page among the others: the real sync client, walk, figures and driven parts, 60 frames a second.
// What it costs is counted in this thread's own time. The graphics card's part is not in it: nothing is painted.
import { performance } from "node:perf_hooks";
import { WebSocket } from "ws";
import { setPartMeshProvider } from "@permitzip/bim-kernel";
import { MeshCache } from "@permitzip/bim-geometry";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { nodeManifoldEngine } from "../../packages/bim-geometry/testing/node-manifold";
import { FRAME, Page } from "../../packages/bim-viewer-3d/__tests__/support/walk-pages";
import { place } from "./serve-place";

const [port = "", batch = ""] = process.argv.slice(2);
void batch;

async function main() {
  installFirstPartyAddOns();
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  Object.defineProperty(globalThis, "Element", { value: class {}, configurable: true });
  const { x, y } = place(0);
  const [sx, sz] = [x / 1000, -y / 1000];
  const page = new Page({ actor: { id: "watcher", name: "Watcher", kind: "human" }, modelId: "showcase-demo", draws: (id) => id.startsWith("crowd-"), eye: [sx - 1.8, 1.65, sz + 0.3], look: [sx, 0.9, sz + 0.3] });
  const socket = new WebSocket(`ws://127.0.0.1:${port}/sync`, { perMessageDeflate: false });
  let [reading, messages] = [0, 0];
  const frames: number[] = [], whole: number[] = [];
  await new Promise<void>((resolve, reject) => { socket.on("open", () => resolve()); socket.on("error", reject); });
  let readThisFrame = 0;
  socket.on("message", (data) => {
    const from = performance.now();
    page.client.receive(data.toString());
    const took = performance.now() - from;
    reading += took;
    readThisFrame += took;
    messages += 1;
  });
  page.connect((data) => socket.send(data));
  while (!page.model) await new Promise((r) => setTimeout(r, 20));
  page.start();
  let since = performance.now();
  let last = since;
  const loop = () => {
    const from = performance.now();
    const gap = Math.min(0.1, (from - last) / 1000);
    last = from;
    page.frame(from, gap || FRAME);
    const took = performance.now() - from;
    frames.push(took);
    whole.push(took + readThisFrame);
    readThisFrame = 0;
    setTimeout(loop, Math.max(0, FRAME * 1000 - (performance.now() - from)));
  };
  loop();
  process.on("message", (m) => {
    if (m === "drive") { page.use(); return; }
    if (m !== "read") return;
    const seconds = (performance.now() - since) / 1000;
    const stat = (list: number[]) => { list.sort((a, b) => a - b); const q = (p: number) => +(list[Math.min(list.length - 1, Math.floor(p * list.length))] ?? 0).toFixed(2); return { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) }; };
    process.send?.({ fps: frames.length / seconds, frameMs: stat(frames), withReadingMs: stat(whole), readMsPerSec: reading / seconds, perSec: messages / seconds, others: page.others, driving: page.driving(), drawn: [...Array(500).keys()].filter((i) => page.drawn(`crowd-${i}`)).length });
    frames.length = whole.length = 0;
    reading = messages = 0;
    since = performance.now();
  });
  process.send?.({ ready: true });
}
void main();
