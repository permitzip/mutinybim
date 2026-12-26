// SPDX-License-Identifier: Apache-2.0
// One person walks in where N people walk and M machines were left somewhere. How much is sent because of it? In this process, no sockets.
//   node --import tsx tools/crowd/arrive.ts 50 100
import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { clientProtocol, InMemoryCommitStore, Sequencer, SyncHub } from "@permitzip/bim-sync";
async function main() {
  const [n = 50, m = 100] = process.argv.slice(2).map(Number);
  const hub = new SyncHub(await Sequencer.start(new InMemoryCommitStore({ modelId: "m", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS })));
  let bytes = 0, messages = 0;
  const states = Array.from({ length: m }, (_, i) => ({ id: `crowd-${i}`, use: "drive", value: 0, drive: { pose: { xMm: 1234.56, yMm: 789.01, headingDeg: 12.34 }, floor: { backMm: 0, frontMm: 0 }, controls: { lift: 120.5 } } }));
  const conns = Array.from({ length: n + 1 }, (_, i) => ({ id: `c${i}`, send: (d: string) => { bytes += d.length; messages += 1; } }));
  const say = (i: number, more: object = {}) => hub.handle(conns[i]!, JSON.stringify({ type: "presence", presence: { actor: { id: `p${i}`, name: `P${i}`, kind: "human" }, activity: { kind: "idle", walk: { x: i, y: 0, z: 0, yaw: 0, pitch: 0, eyeHeight: 1.65, ...more } } } }));
  for (const [i, c] of conns.entries()) { hub.join(c); await hub.handle(c, JSON.stringify({ type: "hello", actor: { id: `p${i}`, name: `P${i}`, kind: "human" }, lastRevision: -1, modelId: "m", protocol: clientProtocol() })); }
  for (let i = 0; i < n; i++) await say(i);
  await new Promise((r) => setTimeout(r, 3500));
  await say(n);
  await new Promise((r) => setTimeout(r, 100));
  bytes = messages = 0;
  // Every page greets someone new with everything it knows (WalkTogether's greeting).
  for (let i = 0; i < n; i++) await say(i, { states });
  await new Promise((r) => setTimeout(r, 200));
  console.log(`1 arrival, ${n} walking, ${m} machines left about: ${messages} messages, ${(bytes / 1e6).toFixed(1)} MB`);
  process.exit(0);
}
void main();
