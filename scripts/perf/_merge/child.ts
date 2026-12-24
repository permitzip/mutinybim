import "../mutinybim/lib";
import { fork } from "node:child_process"; import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises"; import path from "node:path";
import { projectModelForAudience } from "@permitzip/bim-kernel"; import { mergeProposalChecksAsync } from "@permitzip/bim-lint";
import { initPartGeometry } from "@permitzip/bim-editor/contracts/bim/part-geometry";
import { ModelStore } from "../../../apps/mutinybim-web/src/models";
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
const r = (n: number) => Math.round(n);
void (async () => {
  const fx = process.argv[2]!, file = path.join(fx, "checks-in.json");
  if (process.argv[3] === "child") {
    let t = performance.now(); await initPartGeometry(); const init = performance.now() - t; t = performance.now();
    const { model, ids } = JSON.parse(await readFile(file, "utf8")); const parse = performance.now() - t; t = performance.now();
    const out = await mergeProposalChecksAsync(model, ids, {});
    console.log("child: up", r(performance.now()), "engine", r(init), "parse", r(parse), "checks", r(performance.now() - t), "rss", r(process.memoryUsage().rss / 2 ** 20)); process.send!(out); return;
  }
  await initPartGeometry(); const meta = JSON.parse(await readFile(path.join(fx, "meta.json"), "utf8")); const store = new ModelStore(path.join(fx, "models"));
  await (await store.host(meta.model)).open(`${meta.model}~${meta.branchId}`);
  const model = projectModelForAudience((await store.headFor(meta.model, `${meta.model}~${meta.branchId}`))!); const ids = Object.keys(model.elements);
  let last = performance.now(), hold = 0; const beat = setInterval(() => { const n = performance.now(); hold = Math.max(hold, n - last - 5); last = n; }, 5);
  const rest = () => new Promise(q => setTimeout(q, 40)); await rest(); hold = 0;
  const run = async (name: string, f: () => Promise<unknown>) => { hold = 0; const t = performance.now(); const out = await f(); const wall = performance.now() - t; await rest(); console.log(name, "wall", r(wall), "longest hold", r(hold), "answer", hash(out), JSON.stringify(out).length, "chars"); };
  await run("in a child process", async () => {
    const t = performance.now(); const text = JSON.stringify({ model, ids }); console.log("write the model:", r(performance.now() - t), "ms", r(text.length / 1e6), "MB"); await writeFile(file, text);
    return new Promise((ok, no) => { const c = fork(process.argv[1]!, [fx, "child"], { execArgv: ["--max-old-space-size=2048", "--import", "tsx"] }); c.on("message", m => { ok(m); c.disconnect(); }); c.on("exit", x => no(new Error(`left ${x}`))); });
  });
  await run("on the server's loop", () => mergeProposalChecksAsync(model, ids, {}));
  clearInterval(beat); process.exit(0);
})();
