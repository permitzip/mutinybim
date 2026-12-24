import "../mutinybim/lib";
import { readFile } from "node:fs/promises"; import path from "node:path";
import { sheetProof } from "@permitzip/bim-kernel";
import { initPartGeometry } from "@permitzip/bim-editor/contracts/bim/part-geometry";
import { ModelStore } from "../../../apps/mutinybim-web/src/models";
// How the cost of one section grows with what stands one behind another: <fixture> <view> <what> <counts...>
void (async () => {
  const [fx, id, what, ...counts] = process.argv.slice(2) as string[]; await initPartGeometry();
  const meta = JSON.parse(await readFile(path.join(fx!, "meta.json"), "utf8")); const store = new ModelStore(path.join(fx!, "models"));
  await (await store.host(meta.model)).open(`${meta.model}~${meta.branchId}`);
  const m = (await store.headFor(meta.model, `${meta.model}~${meta.branchId}`))! as any; const E = m.elements;
  const v = E[id!]; const view = v.props.section && process.env.FLIP ? { ...v, props: { ...v.props, section: { ...v.props.section, direction: -v.props.section.direction } } } : v;
  const sheet = { ...Object.values<any>(E).find(e => e.kind === "sheet"), id: "one", viewIds: [id] };
  const vp = { ...Object.values<any>(E).find(e => e.kind === "viewport" && e.viewId === id), id: "one-vp", sheetId: "one" };
  const keep = Object.fromEntries(Object.entries<any>(E).filter(([k, e]) => ["level", "part_type", "element_type", "material", "organization"].includes(e.kind)));
  type P2 = [number, number];
  /** The part of a convex or simple outline on one side of a line. */
  const clip = (ring: P2[], side: (q: P2) => number): P2[] => ring.flatMap((p, i) => {
    const q = ring[(i + 1) % ring.length]!, a = side(p), b = side(q); const out: P2[] = a >= 0 ? [p] : [];
    if ((a > 0 && b < 0) || (a < 0 && b > 0)) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    return out;
  });
  const typeWith = (base: any, tid: string, f: (g: any) => any[]) => ({ ...base, id: tid, definition: { ...base.definition, geometry: base.definition.geometry.flatMap(f) } });
  /** Every member as two half-deep pieces: twice the edges and faces. */
  const halves = (g: any): any[] => {
    if (!g.profile) return [g]; const r: P2[] = g.profile; let far = [r[0]!, r[1]!] as [P2, P2], d = 0;
    for (const a of r) for (const b of r) if (Math.hypot(a[0] - b[0], a[1] - b[1]) > d) { d = Math.hypot(a[0] - b[0], a[1] - b[1]); far = [a, b]; }
    let e = [r[0]!, r[1]!] as [P2, P2], l = 0; r.forEach((a, i) => { const b = r[(i + 1) % r.length]!; const k = Math.hypot(a[0] - b[0], a[1] - b[1]); if (k > l) { l = k; e = [a, b]; } });
    const mid: P2 = [(far[0][0] + far[1][0]) / 2, (far[0][1] + far[1][1]) / 2]; const side = (q: P2) => (e[1][0] - e[0][0]) * (q[1] - mid[1]) - (e[1][1] - e[0][1]) * (q[0] - mid[0]);
    return [clip(r, side), clip(r, (q) => -side(q))].filter((p) => p.length > 2).map((profile) => ({ ...g, profile }));
  };
  /** The same truss, cut off at a length. */
  const cutAt = (len: number) => (g: any): any[] => { if (!g.profile) return [g]; const p = clip(g.profile, (q) => len - q[0]); return p.length > 2 ? [{ ...g, profile: p }] : []; };
  const wide = (k: number) => (g: any): any[] => [g.profile ? { ...g, profile: g.profile.map((q: P2) => [q[0] * k, q[1]]) } : g];
  const mode = process.env.CASE ?? "same"; const t1 = E["s606-t1"], t2 = E["s606-t2"];
  for (let k = 0; what === "truss" && k < Math.max(...counts.map(Number)); k++) {
    const g = mode === "fine" ? (k ? null : halves) : mode === "lengths" ? cutAt(8000 - k * 7.3) : mode === "stretched" ? wide(1 + k * 0.0004) : null;
    if (g) keep[`tt-${k}`] = typeWith(t1, `tt-${k}`, g);
  }
  keep["tt-short"] = typeWith(t1, "tt-short", cutAt(6000)); void t2;
  const typeOf = (i: number) => mode === "fine" ? "tt-0" : mode === "lengths" || mode === "stretched" ? `tt-${i}` : mode === "mixed" ? ["s606-t1", "s606-t2", "tt-short"][i % 3] : "s606-t1";
  const shift = (i: number) => mode === "offset" ? ((i * 37) % 101) / 101 * Number(process.env.JITTER ?? 0.4) : mode === "outOfLine" ? ((i * 37) % 101) * 0.25 : 0;
  for (const c of counts) {
    const els: any = { ...keep, [id!]: view, one: sheet, "one-vp": vp }; const n = Number(c);
    for (let i = 0; i < n; i++) { const b = E[`h-${what}-${i % 100}`] ?? E[`${what}-${i}`]; const p = b.position; els[`x-${i}`] = p ? { ...b, id: `x-${i}`, ...(what === "truss" ? { typeId: typeOf(i) } : {}), rotationDeg: Number(process.env.TURN ?? 90), position: { ...p, x: 1_500_000 + 300 + i * (59_000 / n), y: p.y + shift(i) } } : { ...b, id: `x-${i}` }; }
    (globalThis as any).__c = undefined; const t = performance.now(); const u = process.cpuUsage(); sheetProof({ ...m, elements: els }, "one"); const cpu = process.cpuUsage(u);
    console.log(mode, n, "wall", Math.round(performance.now() - t), "cpu", Math.round((cpu.user + cpu.system) / 1000), JSON.stringify((globalThis as any).__c ?? {}), "rss", Math.round(process.memoryUsage().rss / 2 ** 20));
  }
  process.exit(0);
})();
