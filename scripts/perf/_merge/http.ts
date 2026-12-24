import "../mutinybim/lib";
import { spawn } from "node:child_process"; import { createHash } from "node:crypto"; import { readFile } from "node:fs/promises"; import { createServer } from "node:http"; import path from "node:path";
import { canonicalJson, projectModelForAudience } from "@permitzip/bim-kernel"; import { mergeProposalChecksAsync } from "@permitzip/bim-lint"; import { proposalChecksApart } from "@permitzip/bim-mcp";
import { initPartGeometry } from "@permitzip/bim-editor/contracts/bim/part-geometry"; import { ensureFirstPartyAddOns } from "@permitzip/bim-editor/contracts/building-model/installed-packs";
import { ModelStore } from "../../../apps/mutinybim-web/src/models";
// How long a real request waits while the checks of a large branch run: asked by another process, answered after three awaits.
void (async () => {
  const fx = process.argv[2]!; ensureFirstPartyAddOns(); await initPartGeometry(); const meta = JSON.parse(await readFile(path.join(fx, "meta.json"), "utf8")); const store = new ModelStore(path.join(fx, "models"));
  await (await store.host(meta.model)).open(`${meta.model}~${meta.branchId}`);
  const model = projectModelForAudience((await store.headFor(meta.model, `${meta.model}~${meta.branchId}`))!); const ids = Object.keys(model.elements);
  const server = createServer((_q, res) => void (async () => { await readFile(path.join(fx, "meta.json")); await new Promise(r => setImmediate(r)); await readFile(path.join(fx, "meta.json")); res.end("ok"); })());
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r)); const url = `http://127.0.0.1:${(server.address() as any).port}/`;
  const probe = () => { const c = spawn(process.execPath, ["-e", `const w=[];let on=true;process.stdin.on("data",()=>{on=false});(async()=>{while(on){const t=performance.now();await fetch(${JSON.stringify(url)},{headers:{connection:"close"}}).then(r=>r.text());w.push(performance.now()-t);await new Promise(r=>setTimeout(r,250))}console.log(JSON.stringify(w));process.exit()})()`], { stdio: ["pipe", "pipe", "inherit"] }); let out = ""; c.stdout.on("data", d => out += d); return () => new Promise<number[]>(r => { c.on("close", () => r(JSON.parse(out))); c.stdin.write("x"); }); };
  for (const how of (process.argv[3] ?? "apart,here").split(",")) {
    const stop = probe(); await new Promise(r => setTimeout(r, 1500)); const t = performance.now();
    const out = how === "apart" ? await proposalChecksApart(model, { changedIds: ids }) : await mergeProposalChecksAsync(model, ids, {});
    const wall = performance.now() - t; const w = (await stop()).sort((a, b) => a - b); const at = (q: number) => Math.round(w[Math.min(w.length - 1, Math.floor(w.length * q))]!);
    console.log("##", how, "checks", Math.round(wall), "ms; requests answered", w.length, "median", at(.5), "p90", at(.9), "longest", at(1), "| answer", createHash("sha256").update(canonicalJson(out)).digest("hex").slice(0, 12), out.sheets.length, "sheets, complete", out.complete);
  }
  process.exit(0);
})();
