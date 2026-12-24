import { randomUUID, createHash } from "node:crypto"; import { cp, readFile, rm } from "node:fs/promises"; import path from "node:path"; import { spawn, execFileSync } from "node:child_process";
import { openDb } from "../../../apps/mutinybim-web/src/db";
// The hosted app itself, signed in, on a disposable copy: how long pages wait while a pull request preview runs its checks; then a restart mid-run.
void (async () => {
  const [fx, port, mode] = [process.argv[2]!, process.argv[3]!, process.argv[4] ?? "preview"]; const dir = `${fx}-live-${port}`; await rm(dir, { recursive: true, force: true }); await cp(fx, dir, { recursive: true });
  const meta = JSON.parse(await readFile(path.join(fx, "meta.json"), "utf8")); const token = randomUUID() + randomUUID(); const db = openDb(path.join(dir, "accounts.sqlite"));
  await db.createSession(createHash("sha256").update(token).digest("hex"), meta.userId, new Date(Date.now() + 3.6e6), "password"); await db.close();
  const origin = `http://127.0.0.1:${port}`; const headers = { cookie: `mutinybim_session=${token}`, origin, "x-merge-user": meta.userId, "content-type": "application/json" };
  const log: string[] = []; const srv = spawn("taskset", ["-c", "0,1", process.execPath, "--max-old-space-size=3072", "--import", "tsx", "apps/mutinybim-web/src/server.ts"], { env: { ...process.env, MUTINYBIM_WEB_PORT: port, MUTINYBIM_WEB_DATA: dir, MUTINYBIM_WEB_SCRIPTS: "off" }, stdio: ["ignore", "pipe", "pipe"] });
  srv.stdout.on("data", d => log.push(String(d))); srv.stderr.on("data", d => log.push(String(d))); let gone: string | null = null; srv.on("exit", (c, s) => { gone = `${c ?? s}`; });
  try {
    for (let i = 0; i < 600 && !gone; i++) { if (await fetch(`${origin}/healthz`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 500)); }
    console.log("## up", gone ?? "ok", "pid", srv.pid);
    const post = async (request: object) => { const r = await fetch(`${origin}/api/hosted/merges`, { method: "POST", headers, body: JSON.stringify({ projectId: meta.model, request }) }); return { status: r.status, body: await r.json() as any }; };
    const w: Record<string, number[]> = {}; let on = true;
    const probe = async (name: string, url: string) => { const l = w[name] = [] as number[]; while (on) { const t = performance.now(); const r = await fetch(origin + url, { headers: { ...headers, connection: "close" } }).catch(() => null); await r?.text().catch(() => null); l.push(r?.ok ? performance.now() - t : -1); await new Promise(r => setTimeout(r, 300)); } };
    const list = await post({ action: "pullList" }); console.log("## first read", list.status);
    const probes = [probe("healthz", "/healthz"), probe("models page", "/models")]; await new Promise(r => setTimeout(r, 3000));
    const t = performance.now(); const asks = [post({ action: "pullCreate", branchId: meta.branchId, title: "Whole building", body: "", draft: true, reviewerIds: [], branchHead: Number(process.env.HEAD_REV), mainHead: 0 })]; if (mode !== "preview") asks.push(post({ action: "pullCreate", branchId: meta.branchId, title: "Whole building", body: "", draft: true, reviewerIds: [], branchHead: Number(process.env.HEAD_REV), mainHead: 0 }));
    if (mode === "stop") { await new Promise(r => setTimeout(r, 25000)); console.log("## children", execFileSync("sh", ["-c", `ps -o pid,rss,args --ppid ${srv.pid} | cut -c1-90; pgrep -P ${srv.pid}`]).toString().trim().split("\n").length); const s = performance.now(); process.kill(srv.pid!, "SIGTERM"); const rs = await Promise.all(asks.map(a => a.catch(e => ({ status: 0, body: String(e.cause ?? e) })))); for (const r of rs) console.log("## asked answered", r.status, JSON.stringify(r.body).slice(0, 220)); while (!gone) await new Promise(r => setTimeout(r, 50)); console.log("## server ended", gone, "after", Math.round(performance.now() - s), "ms"); on = false; }
    else { for (const r of await Promise.all(asks)) { const c = r.body.checks ?? r.body.preview?.checks ?? r.body.pull?.checks; console.log("## preview", r.status, Math.round(performance.now() - t), "ms", Object.keys(r.body).join(), JSON.stringify(c ? { complete: c.complete, total: c.total, sheets: c.sheets?.length, words: c.words } : r.body).slice(0, 300)); } on = false; await Promise.all(probes); }
    for (const [k, l] of Object.entries(w)) { const s = l.filter(x => x >= 0).sort((a, b) => a - b); console.log("##", k, "asked", l.length, "failed", l.length - s.length, "median", Math.round(s[s.length >> 1]!), "p90", Math.round(s[Math.floor(s.length * .9)]!), "longest", Math.round(s.at(-1)!), "over 5 s", s.filter(x => x > 5000).length); }
    console.log(log.join("").split("\n").filter(l => !/^\s*(id|at) /.test(l)).slice(0, 40).map(l => "log> " + l.slice(0, 200)).join("\n"));
  } finally { if (!gone) srv.kill("SIGTERM"); await new Promise(r => setTimeout(r, 4000)); if (!gone) srv.kill("SIGKILL"); await rm(dir, { recursive: true, force: true }); process.exit(0); }
})();
