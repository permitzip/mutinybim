// SPDX-License-Identifier: Apache-2.0
// Simulated drivers. Each says exactly what a page at the wheel says, twelve times a second, and reads nothing but the clock in what it hears.
import type { Socket } from "node:net";
import { WebSocket } from "ws";
import { clientProtocol } from "@permitzip/bim-sync";
import { place } from "./serve-place";

const [port = "", spread = "near"] = process.argv.slice(2);
const HZ = 12;
/** Send time travels in the pose, so a reader can tell how old it is. */
const STAMP = 1e7;
const late: number[] = [];
let heardBytes = 0;
const drivers: { stop(): void }[] = [];

function driver(i: number, machine: number | null): Promise<void> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/sync`, { perMessageDeflate: false });
  const actor = { id: `crowd-${i}`, name: `Driver ${i}`, kind: "human" };
  const home = place(machine ?? i);
  let tick = 0;
  const say = () => {
    const t = (tick++ / HZ) * 0.6;
    // Round a 2 m circle on their own slab, or on foot beside it.
    const [xMm, yMm] = [Math.round(2000 * Math.sin(t) * 100) / 100, Date.now() % STAMP];
    const pose = { x: home.x / 1000 + 2 * Math.sin(t), y: 0, z: -home.y / 1000 + 2 * Math.cos(t), yaw: Math.atan2(Math.sin(t), Math.cos(t)), pitch: -0.12345678901234567, eyeHeight: 1.6500000000000001, avatar: "default" };
    const states = machine === null ? {} : { states: [{ id: `crowd-${machine}`, use: "drive", value: 1, drive: { pose: { xMm, yMm, headingDeg: Math.round((t * 57.3 % 180) * 100) / 100 }, floor: { backMm: 0, frontMm: 0 }, controls: { lift: 120.5 } } }] };
    socket.send(JSON.stringify({ type: "presence", presence: { actor, activity: { kind: "idle", walk: { ...pose, ...states } } } }));
  };
  return new Promise((resolve, reject) => {
    socket.on("error", reject);
    socket.on("open", () => socket.send(JSON.stringify({ type: "hello", actor, lastRevision: -1, modelId: "showcase-demo", interest: { areas: [{ level: "nobody-stands-here" }] }, protocol: clientProtocol() })));
    socket.on("message", (data) => {
      const text = data.toString();
      if (!text.startsWith('{"type":"welcome"') && !text.startsWith('{"type":"welcome_part"')) return;
      // From here on only bytes are read, so that a hundred pages' reading isn't what is measured.
      const raw = (socket as unknown as { _socket: Socket })._socket;
      raw.removeAllListeners("data");
      let skip = 0;
      raw.on("data", (chunk: Buffer) => {
        heardBytes += chunk.length;
        if (skip++ % 20 !== 0) return;
        const found = chunk.lastIndexOf('"yMm":');
        const said = found < 0 ? NaN : Number.parseFloat(chunk.subarray(found + 6, found + 18).toString("latin1"));
        if (Number.isFinite(said)) late.push((Date.now() % STAMP) - said);
      });
      let timer: NodeJS.Timeout;
      const begin = setTimeout(() => { say(); timer = setInterval(say, 1000 / HZ); }, Math.random() * (1000 / HZ));
      drivers.push({ stop: () => { clearTimeout(begin); clearInterval(timer); socket.terminate(); } });
      resolve();
    });
  });
}

process.on("message", (m: { add?: [number, number][]; read?: true }) => {
  if (m.add) void Promise.all(m.add.map(([i, machine]) => driver(i, machine < 0 ? null : machine))).then(() => process.send?.({ added: m.add?.length }));
  if (m.read) {
    late.sort((a, b) => a - b);
    const q = (p: number) => late[Math.min(late.length - 1, Math.floor(p * late.length))] ?? null;
    process.send?.({ late: { n: late.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: late.at(-1) ?? null }, heardBytes });
    late.length = 0;
    heardBytes = 0;
  }
});
void spread;
process.send?.({ ready: true });
