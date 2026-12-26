// SPDX-License-Identifier: Apache-2.0
// node tools/crowd/run.mjs --people 2,10,25,50,100 [--machines 50] [--model yard|showcase] [--seconds 8] [--out file.json]
// Everything runs on this computer: one server, one real page, and drivers in their own processes.
import { fork } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: o } = parseArgs({ options: { people: { type: "string", default: "2,10,25,50,100" }, machines: { type: "string", default: "1000" }, model: { type: "string", default: "yard" }, seconds: { type: "string", default: "8" }, out: { type: "string" }, workers: { type: "string", default: "2" }, nowatch: { type: "boolean", default: false } } });
const steps = o.people.split(",").map(Number);
const machines = Math.min(Number(o.machines), steps.at(-1) + 1);
const start = (file, args) => fork(path.join(here, file), args.map(String), { execArgv: ["--import", "tsx", "--max-old-space-size=4096"], stdio: ["ignore", "inherit", "inherit", "ipc"] });
const ask = async (child, what) => { child.send(what); return (await once(child, "message"))[0]; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = start("serve.ts", [o.model, machines]);
const [{ port }] = await once(server, "message");
const watcher = o.nowatch ? null : start("watch.ts", [port]);
if (watcher) await once(watcher, "message");
const workers = Array.from({ length: Number(o.workers) }, () => start("drive.ts", [port]));
await Promise.all(workers.map((w) => once(w, "message")));
let here_ = 0;
const rows = [];
console.log(`${cpus()[0].model}, ${cpus().length} cores, node ${process.version}, model ${o.model}, ${machines} forklifts`);
for (const people of steps) {
  const add = [];
  // Machine 0 is the watcher's. Anyone past the last machine walks.
  for (; here_ < people - (watcher ? 1 : 0); here_++) add.push([here_, here_ + 1 < machines ? here_ + 1 : -1]);
  const joined = performance.now();
  await Promise.all(workers.map((w, k) => { const mine = add.filter((_, i) => i % workers.length === k); return mine.length ? ask(w, { add: mine }) : null; }));
  const joinMs = performance.now() - joined;
  await sleep(2000);
  await Promise.all([ask(server, "read"), watcher && ask(watcher, "read"), ...workers.map((w) => ask(w, { read: true }))]);
  await sleep(Number(o.seconds) * 1000);
  const [{ stats }, page, ...lates] = await Promise.all([ask(server, "read"), watcher && ask(watcher, "read"), ...workers.map((w) => ask(w, { read: true }))]);
  const row = { people, joinMs: Math.round(joinMs), server: stats, page, late: lates.map((l) => l.late) };
  rows.push(row);
  const f = (n, d = 1) => (n === null || n === undefined ? "-" : n.toFixed(d));
  console.log(`${String(people).padStart(4)} people | server ${f(stats.cpu * 100, 0)}% cpu, loop p99 ${f(stats.lagP99Ms)} ms, in ${f(stats.inPerSec, 0)}/s, out ${f(stats.outPerSec, 0)}/s ${f(stats.outMBps, 2)} MB/s, waiting ${f(stats.waitingMB, 2)} MB, rss ${f(stats.rssMB, 0)} | late p50 ${lates.map((l) => l.late.p50).join("/")} p95 ${lates.map((l) => l.late.p95).join("/")} ms${page ? ` | page ${f(page.fps, 0)} fps, frame p50 ${page.frameMs.p50} p95 ${page.frameMs.p95} ms, reading ${f(page.readMsPerSec, 0)} ms/s of ${f(page.perSec, 0)} msgs, sees ${page.others} people ${page.drawn} machines` : ""}`);
}
if (o.out) writeFileSync(o.out, JSON.stringify({ cpu: cpus()[0].model, cores: cpus().length, node: process.version, at: new Date().toISOString(), args: o, rows }, null, 1));
for (const child of [server, watcher, ...workers]) child?.kill("SIGKILL");
process.exit(0);
