import "../mutinybim/lib";
import { readFile } from "node:fs/promises"; import path from "node:path";
import { sheetProof, buildSheetSceneFor } from "@permitzip/bim-kernel";
import { initPartGeometry } from "@permitzip/bim-editor/contracts/bim/part-geometry";
import { createHash } from "node:crypto";
import { ModelStore } from "../../../apps/mutinybim-web/src/models";
void (async () => {
  const [fx, ...want] = process.argv.slice(2) as string[]; await initPartGeometry();
  const meta = JSON.parse(await readFile(path.join(fx!, "meta.json"), "utf8"));
  const store = new ModelStore(path.join(fx!, "models"));
  await (await store.host(meta.model)).open(`${meta.model}~${meta.branchId}`);
  const m = (await store.headFor(meta.model, `${meta.model}~${meta.branchId}`))! as any;
  if (process.env.HASH) { // Every sheet's printed lines and findings, one hash each, to compare two builds.
    for (const k of Object.keys(m.elements).filter(k => m.elements[k].kind === "sheet" && (!process.env.ONLY || process.env.ONLY.split(",").includes(m.elements[k].number)))) {
      const t = performance.now(); const scene: any = buildSheetSceneFor(m, k, { projectName: "" } as any); const ms = Math.round(performance.now() - t);
      if (process.env.DUMP) (await import('node:fs')).writeFileSync(`${process.env.DUMP}-${m.elements[k].number}.json`, JSON.stringify(scene, null, 1));
      console.log("H", m.elements[k].number, createHash("sha256").update(JSON.stringify(scene)).digest("hex").slice(0, 16), createHash("sha256").update(JSON.stringify(sheetProof(m, k))).digest("hex").slice(0, 16), scene.primitives.length, "|", ms);
    }
    process.exit(0);
  }
  for (const id of want.length ? want : ["h-sec-0", "h-sec-1", "h-elev-0", "h-plan-0", "h-3d-0"]) {
    const s = { ...m.elements[Object.keys(m.elements).find(k => m.elements[k].kind === "sheet")!], id: "one", viewIds: [id] };
    const vp = { ...Object.values<any>(m.elements).find(e => e.kind === "viewport" && e.viewId === id), id: "one-vp", sheetId: "one" };
    if (process.env.FLIP) { const v = m.elements[id]; m.elements = { ...m.elements, [id]: { ...v, props: { ...v.props, section: { ...v.props.section, direction: -v.props.section.direction } } } }; }
    for (const drop of ["none", "truss", "eq", "roof", "stud"]) {
      const els = Object.fromEntries(Object.entries<any>(m.elements).filter(([k, e]) => !(e.kind === "sheet" || e.kind === "viewport") && !k.startsWith(drop === "stud" ? "stud" : `h-${drop}`)));
      const mm = { ...m, elements: { ...els, one: s, "one-vp": vp } };
      let t = performance.now(); const scene: any = buildSheetSceneFor(mm, "one", { projectName: "" } as any); const a = performance.now() - t;
      t = performance.now(); const p = sheetProof(mm, "one"); console.log(id, "without", drop, "scene", Math.round(a), "proof", Math.round(performance.now() - t), "prims", (scene.primitives ?? scene.prims ?? []).length, "findings", p.findings.length);
      if (process.env.QUICK) break;
    }
  }
  process.exit(0);
})();
