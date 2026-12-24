import "../mutinybim/lib";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { copyOfShowcase } from "@permitzip/bim-first-party/seed";
import { applyModelChange } from "@permitzip/bim-kernel";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { starterModel } from "../../../apps/mutinybim-web/src/models";
import { openDb } from "../../../apps/mutinybim-web/src/db";
const MODEL = "m-large-merge";
void (async () => {
  const dir = process.argv[2]!;
  await rm(dir, { recursive: true, force: true }); await mkdir(path.join(dir, "models"), { recursive: true });
  const base = copyOfShowcase(MODEL);
  const el: Record<string, any> = Object.fromEntries(Object.entries(base.elements).filter(([, e]) => !(e as any).deleted));
  const kinds = (k: string) => Object.values(el).filter(e => e.kind === k);
  const drop = (id: string) => { delete el[id]; };
  // 75 sheets: those with the most drawn views first
  const vps = kinds("viewport");
  const viewOf = (id: string) => el[id];
  const score = (s: any) => vps.filter(v => v.sheetId === s.id).reduce((n, v) => n + (["floor_plan", "ceiling_plan", "section", "elevation"].includes(viewOf(v.viewId)?.viewType) ? 1 : 0), 0);
  const pick = process.argv[3] ?? "spread";
  const sheets = kinds("sheet").sort((a, b) => a.number.localeCompare(b.number));
  const keep = new Set((pick === "spread" ? sheets.filter((_, i) => i % 3 === 0) : sheets.sort((a, b) => score(b) - score(a))).slice(0, 75).map(s => s.id));
  for (const s of sheets) if (!keep.has(s.id)) drop(s.id);
  for (const v of vps) if (!keep.has(v.sheetId)) drop(v.id);
  const shown = new Set(kinds("sheet").flatMap(s => s.viewIds));
  for (const v of kinds("view")) if (!shown.has(v.id) && !v.parentViewId) drop(v.id);
  for (const d of kinds("drawing_item")) if (!el[d.ownerId]) drop(d.id);
  // MEP: whole systems out until about 1,200 pieces are left
  const mep = () => kinds("run_segment").length + kinds("run_fitting").length;
  const bySys = new Map<string, any[]>();
  for (const e of [...kinds("run_segment"), ...kinds("run_fitting")]) bySys.set(e.systemId, [...(bySys.get(e.systemId) ?? []), e]);
  for (const [, list] of [...bySys].sort((a, b) => a[1].length - b[1].length).reverse().filter((_, i) => i % 2 === 0)) { if (mep() <= 1200) break; for (const e of list) drop(e.id); }
  for (const [, list] of bySys) { if (mep() <= 1200) break; for (const e of list) drop(e.id); }
  for (const l of kinds("service_link")) if (JSON.stringify(l).match(/"elementId":"([^"]+)"/g)?.some(m => !el[m.slice(13, -1)])) drop(l.id);
  { const used = new Set(Object.values(el).map(e => e.systemId)); for (const m of kinds("mep_system")) if (!used.has(m.id)) drop(m.id); for (const l of kinds("service_link").slice(100)) drop(l.id); for (const c of kinds("organization").slice(40)) void c; }
  // small framing in the building
  const bm = el["bm-l2-a1"];
  for (let i = 0; i < 560; i++) { const x = (i % 70) * 406, y = Math.floor(i / 70) * 3000;
    const s = { x, y }, e = { x: x + 38, y: y + 900 };
    el[`stud-${i}`] = { ...bm, id: `stud-${i}`, values: { mark: `S-${i}` }, start: s, end: e, placement: { ...bm.placement, start: s, end: e } }; }
  // questions
  const q = kinds("question")[0];
  for (let i = kinds("question").length; i < 54; i++) el[`qq-${i}`] = { ...q, id: `qq-${i}`, number: `RFI-${900 + i}`, externalRefs: [] };
  // drawing items, on the views that are kept
  const items = kinds("drawing_item").filter(d => d.points?.length);
  for (let i = 0; kinds("drawing_item").length < 2800; i += 50) for (let k = i; k < i + 50; k++) { const d = items[k % items.length]; const o = 40 * (1 + Math.floor(k / items.length));
    el[`note-${k}`] = { ...d, id: `note-${k}`, points: d.points.map((p: any) => ({ ...p, x: p.x + o, y: p.y + o })) }; }
  // the rest: placed parts of the existing types
  const parts = kinds("part").filter(p => p.position);
  for (let i = 0; Object.keys(el).length < 7800; i++) { const p = parts[i % parts.length]; el[`eq-${i}`] = { ...p, id: `eq-${i}`, mark: `E-${i}`, position: { ...p.position, x: p.position.x + 60_000 + 500 * (i % 40), y: p.position.y } }; delete el[`eq-${i}`].connections; }
  const c: Record<string, number> = {}; for (const e of Object.values(el)) c[e.kind] = (c[e.kind] ?? 0) + 1;
  console.log(Object.keys(el).length, "mep", mep(), Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 16).map(x => x.join(":")).join(" "));

  if (process.argv[4] === "house") {
    // A wood-framed building of made-up parts, drawn whole on sections, elevations and 3D views.
    const X0 = 1_500_000, Y0 = 0, W = 60_000, D = 18_000, H = 3_000;
    const lvl = "L1", at = (x: number, y: number) => ({ x: X0 + x, y: Y0 + y });
    const partition = { level: "Level 1", zone: "Z1", discipline: "architecture" };
    const src = copyOfShowcase(MODEL).elements as Record<string, any>;
    for (const t of ["s606-t1", "s606-t2"]) el[t] = src[t];
    const truss = Object.values(src).find(e => e.kind === "part" && (e.typeId ?? e.partTypeId ?? e.type) === "s606-t1");
    if (!truss) throw new Error("no truss " + Object.keys(Object.values(src).find(e => e.kind === "part")).join());
    for (let i = 0; i < 100; i++) el[`h-truss-${i}`] = { ...truss, id: `h-truss-${i}`, mark: `T-${i}`, position: { ...truss.position, ...at(i * 600, 4_000) }, groupId: undefined };
    const roof = Object.values(src).filter(e => e.kind === "architecture.roof").sort((a, b) => (b.zones?.length ?? 0) - (a.zones?.length ?? 0) || JSON.stringify(b).length - JSON.stringify(a).length)[0];
    const xs = roof.outline.map((p: any) => p.x), ys = roof.outline.map((p: any) => p.y); const ox = Math.min(...xs), oy = Math.min(...ys);
    const mv = (o: any, dx: number, dy: number): any => Array.isArray(o) ? o.map(v => mv(v, dx, dy)) : o && typeof o === "object" ? (typeof o.x === "number" && typeof o.y === "number" ? { ...o, x: o.x + dx, y: o.y + dy } : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, mv(v, dx, dy)]))) : o;
    for (let i = 0; i < 16; i++) el[`h-roof-${i}`] = { ...mv(roof, X0 + (i % 8) * 7_000 - ox, Y0 + Math.floor(i / 8) * 9_000 - oy), id: `h-roof-${i}` };
    const wall = Object.values(src).filter(e => e.kind === "wall" && e.typeId && e.start && e.end && !e.provenance).sort((a, b) => JSON.stringify(el[b.typeId] ?? "").length - JSON.stringify(el[a.typeId] ?? "").length)[0];
    const place = (e: any, a: any, b: any) => ({ ...e, start: a, end: b, ...(e.placement ? { placement: { ...e.placement, start: a, end: b } } : {}) });
    let w = 0; const wl = (a: any, b: any) => { el[`h-wall-${w}`] = { ...place(wall, a, b), id: `h-wall-${w}`, groupId: undefined }; w++; };
    for (let i = 0; i < 12; i++) { wl(at(i * 5_000, 0), at((i + 1) * 5_000, 0)); wl(at(i * 5_000, D), at((i + 1) * 5_000, D)); wl(at(i * 5_000, 0), at(i * 5_000, D)); }
    for (let i = 0; i < 560; i++) { const k = i % 140, row = Math.floor(i / 140); const a = at(k * 420, row * 6_000), b = at(k * 420 + 38, row * 6_000 + 90);
      el[`stud-${i}`] = { ...bm, id: `stud-${i}`, values: { mark: `S-${i}` }, start: a, end: b, placement: { ...bm.placement, start: a, end: b } }; }
    const fine = Object.values(src).filter(e => e.kind === "part" && e.position && el[e.typeId ?? e.type]).slice(0, 400);
    for (let i = 0; i < 160; i++) { const f = fine[(i * 7) % fine.length]; el[`h-eq-${i}`] = { ...f, id: `h-eq-${i}`, position: { ...f.position, ...at(1_000 + (i % 40) * 1_450, 1_500 + Math.floor(i / 40) * 4_000) }, groupId: undefined, links: undefined, connections: undefined }; }
    const sv = src["view-elev-south"], tv = src["view-a203-3d"], sh = kinds("sheet")[0], vp = kinds("viewport")[0], pv = src["view-plan-l1"];
    const hide = Object.keys(el).filter(id => id.startsWith("h-eq") || id.startsWith("stud")).slice(0, 340);
    const own = kinds("sheet"); let n = 0;
    const put = (v: any) => { const s = own[n % own.length]; el[v.id] = v; el[s.id] = { ...el[s.id], viewIds: [...el[s.id].viewIds, v.id] }; el[`h-vp-${n}`] = { ...vp, id: `h-vp-${n}`, sheetId: s.id, viewId: v.id, scale: v.props.scale }; n++; };
    for (let i = 0; i < 20; i++) { const across = i % 2 === 0; const a = across ? at(3_000 * i, -2_000) : at(-2_000, 1_000 * i), b = across ? at(3_000 * i, D + 2_000) : at(W + 2_000, 1_000 * i);
      put({ ...sv, id: `h-sec-${i}`, name: `Section ${i}`, viewType: "section", cropMin: { x: 0, y: -1000 }, cropMax: { x: across ? D + 4000 : W + 4000, y: 9_000 }, props: { ...sv.props, scale: 96, detailLevel: "fine", section: { start: a, end: b, depthMm: 70_000, direction: across ? -1 : 1 } } }); }
    for (let i = 0; i < 6; i++) put({ ...sv, id: `h-elev-${i}`, name: `Elevation ${i}`, cropMin: { x: 0, y: -1000 }, cropMax: { x: W + 4000, y: 9_000 }, props: { ...sv.props, scale: 96, detailLevel: "fine", section: { start: at(-2_000, -2_000 - i), end: at(W + 2_000, -2_000 - i), depthMm: 70_000, direction: 1 } } });
    for (let i = 0; i < 8; i++) put({ ...pv, id: `h-plan-${i}`, name: `Plan ${i}`, cropMin: at(i * 3_000 - 2_000, -2_000), cropMax: at(W + 2_000, D + 2_000), props: { ...pv.props, scale: 96, detailLevel: "fine", hiddenElementIds: hide } });
    const tp = JSON.parse(JSON.stringify(tv.props)); console.log("3d props", JSON.stringify(tp).slice(0, 400));
    for (let i = 0; i < 6; i++) put({ ...tv, id: `h-3d-${i}`, name: `3D ${i}`, cropMin: at(-2_000, -2_000), cropMax: at(W + 2_000, D + 2_000), props: { ...tp, scale: 96, detailLevel: "fine", groupDisplay: undefined, cropBox3d: { center: { ...at(30_000, 9_000), z: 4_500 }, halfSize: { x: 32_000, y: 11_000, z: 5_500 }, rotationDeg: 0 }, camera3d: { ...tp.camera3d, eye: { ...at(-30_000 + i * 1_000, -51_000), z: 50_000 }, target: { ...at(30_000 + i * 1_000, 9_000), z: 4_500 }, orthoHeightMm: 60_000 } } });
    for (const q2 of kinds("question")) el[q2.id] = { ...q2, text: "A made-up question with a long text. ".repeat(40) };
  }

  const host = await InMemoryBranchHost.start(starterModel(MODEL, "blank"));
  const userId = randomUUID();
  const main = (await host.main.sequencer.head());
  const ref = await host.registry.create({ baseModelId: MODEL, baseRevision: main.revision, createdBy: userId, name: "Whole building" });
  const snap = JSON.parse(JSON.stringify(await host.snapshot()));
  const all = Object.values(JSON.parse(JSON.stringify(el))) as any[]; const revs = 83; const own: any[] = [];
  const actor = { id: userId, kind: "human", name: "Robin" };
  for (let r = 0; r < revs; r++) { const part = all.filter((_, i) => i % revs === r);
    own.push({ revision: main.revision + r + 1, baseRevision: main.revision + r, idempotencyKey: `k-${r}`, actor, command: { type: "set_tag_text", tagId: "x", text: "x" }, elements: part, readSet: {}, authored: [], intents: [], rebased: false, committedAt: new Date(0).toISOString(), removedIds: [], before: Object.fromEntries(part.map(e => [e.id, null])) }); }
  snap.copies[ref.modelId] = own;
  await writeFile(path.join(dir, "models", `${MODEL}.json`), JSON.stringify({ format: "mutinybim-web/model@2", host: snap }));
  const db = openDb(path.join(dir, "accounts.sqlite"));
  await db.createUser({ id: userId, displayName: "Robin", email: "robin@example.test", passwordHash: null });
  await db.createModel({ id: MODEL, ownerId: userId, name: "Sample campus" });
  await db.close?.();
  await writeFile(path.join(dir, "meta.json"), JSON.stringify({ userId, branchId: ref.branchId, model: MODEL }));
  process.exit(0);
})();
