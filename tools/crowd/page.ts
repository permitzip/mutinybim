// SPDX-License-Identifier: Apache-2.0
// What one page spends on a frame with N others at the wheel, in this process alone, no server. Processor time only: nothing is painted.
//   node --import tsx tools/crowd/page.ts 100
import { performance } from "node:perf_hooks";
import { DEFAULT_SETTINGS, executeCommand, setPartMeshProvider, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { MeshCache } from "@permitzip/bim-geometry";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { nodeManifoldEngine } from "../../packages/bim-geometry/testing/node-manifold";
import { FRAME, Page } from "../../packages/bim-viewer-3d/__tests__/support/walk-pages";
import { showcaseDrivablePartsSheet } from "../../packages/bim-first-party/src/seed/showcase-drivable-parts";
import { place } from "./serve-place";

async function main() {
  const n = Number(process.argv[2] ?? 100);
  installFirstPartyAddOns();
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  Object.defineProperty(globalThis, "Element", { value: class {}, configurable: true });
  let model: ModelState = { modelId: "page", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const type = showcaseDrivablePartsSheet().flatMap((c) => (c.type === "place_part" && c.mark === "TRUCK-1" && c.partType ? [c.partType] : []))[0];
  const run = (c: unknown) => { const done = withUpgradePolicy(() => true, () => executeCommand(model, c as Command)); if (!done.ok) throw new Error(done.error.message); model = done.model; };
  run({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  for (let i = 0; i <= n; i++) run({ type: "place_part", partId: `crowd-${i}`, typeId: "t", levelId: "L1", position: place(i), mark: `C-${i}`, ...(i === 0 ? { partType: type } : {}) });
  const { x, y } = place(0), [sx, sz] = [x / 1000, -y / 1000];
  const page = new Page({ actor: { id: "me", name: "Me", kind: "human" }, modelId: "page", eye: [sx - 1.8, 1.65, sz + 0.3], look: [sx, 0.9, sz + 0.3] });
  page.connect(() => undefined);
  page.client.receive(JSON.stringify({ type: "welcome", protocol: { version: 2, features: [] }, model }));
  page.start();
  const frames: number[] = [];
  let now = 0;
  for (let f = 0; f < 420; f++) {
    now += FRAME * 1000;
    if (f % 5 === 0) for (let i = 1; i <= n; i++) {
      const at = place(i), t = f / 100 + i;
      page.client.receive(JSON.stringify({ type: "presence", connectionId: `c${i}`, presence: { actor: { id: `p${i}`, name: `P${i}`, kind: "human" }, activity: { kind: "idle", walk: { x: at.x / 1000, y: 0, z: -at.y / 1000, yaw: 0, pitch: 0, eyeHeight: 1.65, states: [{ id: `crowd-${i}`, use: "drive", value: 1, drive: { pose: { xMm: 2000 * Math.sin(t), yMm: 0, headingDeg: (t * 57) % 180 }, floor: { backMm: 0, frontMm: 0 }, controls: { lift: 100 } } }] } } } }));
    }
    const from = performance.now();
    page.frame(now);
    if (f >= 120) frames.push(performance.now() - from);
  }
  frames.sort((a, b) => a - b);
  const q = (p: number) => frames[Math.floor(p * (frames.length - 1))]?.toFixed(2);
  console.log(`${n} others at the wheel: a frame takes p50 ${q(0.5)} ms, p95 ${q(0.95)} ms`);
  process.exit(0);
}
void main();
