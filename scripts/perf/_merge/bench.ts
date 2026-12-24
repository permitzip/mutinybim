import "../mutinybim/lib";
import { cp, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os"; import path from "node:path"; import { PerformanceObserver } from "node:perf_hooks";
import { onTimedWork, projectModelForAudience, evaluateRoutingZones, setPartMeshProvider, sheetProof, validateModelSteps, finishSteps } from "@permitzip/bim-kernel";
import { LintEngine, changedSheets, mergeProposalChecksAsync } from "@permitzip/bim-lint";
import { initPartGeometry } from "@permitzip/bim-editor/contracts/bim/part-geometry";
import { openDb } from "../../../apps/mutinybim-web/src/db";
import { ModelStore } from "../../../apps/mutinybim-web/src/models";
const [fx, mode] = process.argv.slice(2) as [string, string];
let last = performance.now(), block = 0;
setInterval(() => { const n = performance.now(); block = Math.max(block, n - last - 5); last = n; }, 5).unref();
let work = new Map<string, { ms: number; max: number; n: number }>();
let gc = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) gc += e.duration; }).observe({ entryTypes: ["gc"] });
onTimedWork(p => { const h = work.get(p.what) ?? { ms: 0, max: 0, n: 0 }; h.ms += p.ms; h.max = Math.max(h.max, p.ms); h.n++; work.set(p.what, h); });
async function run<T>(name: string, f: () => Promise<T> | T): Promise<T> {
  await new Promise(r => setTimeout(r, 30)); block = 0; last = performance.now(); work = new Map(); gc = 0;
  const c = process.cpuUsage(), t = performance.now();
  const v = await f();
  const wall = performance.now() - t, u = process.cpuUsage(c); const tail = performance.now() - last - 5;
  await new Promise(r => setTimeout(r, 10));
  console.log(`## ${name}: wall ${Math.round(wall)} cpu ${Math.round((u.user + u.system) / 1000)} hold ${Math.round(Math.max(block, tail))} gc ${Math.round(gc)} rss ${Math.round(process.memoryUsage().rss / 2 ** 20)}`);
  for (const [k, h] of [...work].sort((a, b) => b[1].ms - a[1].ms).slice(0, 9)) if (h.ms > 50) console.log(`     ${k}: ${Math.round(h.ms)} in ${h.n}, max ${Math.round(h.max)}`);
  return v;
}
void (async () => {
  const meta = JSON.parse(await readFile(path.join(fx, "meta.json"), "utf8")) as { userId: string; branchId: string; model: string };
  const dir = await mkdtemp(path.join(os.tmpdir(), "large-merge-")); await cp(fx, dir, { recursive: true });
  const db = openDb(path.join(dir, "accounts.sqlite"));
  const store = new ModelStore(path.join(dir, "models"), undefined, undefined, db);
  if (process.env.NOENGINE) setPartMeshProvider(null); else await initPartGeometry();
  const agent: any = { userId: meta.userId, actorId: `agent:${meta.userId}:run`, actorName: "Robin", mayComment: false, current: async () => true };
  const id = `${meta.model}~${meta.branchId}`;
  const book = (await run("open model", async () => { const host = await store.host(meta.model); await host.open(id); return store.mergesFor(meta.model); }))!;
  if (mode === "plan") {
    const plan = await run("preview 1 (cold)", () => book.planForAgent(agent, meta.branchId));
    console.log(plan.checks.words, JSON.stringify(plan.checks.checks), plan.parts.map(p => p.elementIds.length).join(), book.checkWork);
    await run("preview 2 (warm)", () => book.planForAgent(agent, meta.branchId));
    console.log(book.checkWork);
    const { pin } = plan;
    await run("save proposal", () => book.proposeForAgent(agent, pin));
  }
  if (mode === "two") {
    const at = performance.now(); const el = (n: string) => () => console.log(n, "answered at", Math.round(performance.now() - at), JSON.stringify(book.checkWork));
    const a = book.planForAgent(agent, meta.branchId).then(el("first")); await new Promise(r => setTimeout(r, 1000));
    const b = book.planForAgent(agent, meta.branchId).then(el("identical second, sent 1 s later"));
    const l = book.forAgent(agent, { action: "pullList" }).then(el("a pull list, sent 1 s later"));
    await Promise.all([a, b, l]);
  }
  if (mode === "stages") {
    const head = (await run("read head", () => store.headFor(meta.model, id)))!;
    const shared = await run("hold back notes", () => projectModelForAudience(head));
    const ids = Object.keys(shared.elements);
    const eng = new LintEngine();
    await run("clash", () => mergeProposalChecksAsync(shared, ids, { maxSheets: 0 }));
    await run("validation", () => { finishSteps(validateModelSteps(shared)); evaluateRoutingZones(shared); });
    const sheets = changedSheets(shared, ids); const each: [string, number][] = [];
    await run("print proof", async () => { for (const s of sheets.filter(s => !process.env.ONLY || (shared.elements[s] as any).number === process.env.ONLY)) { const t = performance.now(); const r = sheetProof(shared, s, {}); const ms = Math.round(performance.now() - t); each.push([r.sheetNumber, ms]); if (ms > 5000) console.log("   ", r.sheetNumber, ms, (shared.elements[s] as any).viewIds.join()); await new Promise(q => setTimeout(q, 0)); } });
    console.log(sheets.length, each.sort((a, b) => b[1] - a[1]).slice(0, 10).join(" "), "median", each[Math.floor(each.length / 2)]);
    void eng;
  }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
