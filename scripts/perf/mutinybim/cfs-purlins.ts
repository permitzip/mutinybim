/**
 * Z purlins at a chosen number of roofs: each 30 ft deep, seven lapped lines over
 * frames 25 ft apart, every roof with its own live load so nothing worked out for
 * one serves another. A measurement to plan from: nothing here has a budget.
 *
 *   node --expose-gc --import tsx scripts/perf/mutinybim/cfs-purlins.ts --roofs=20 --spans=3 [--samples=5]
 *
 * Run one size per process, alone on the machine. Prints one `@@perf-result` JSON line.
 */
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { compareCfsPurlins } from "../../../packages/bim-pack-structural/src/cfs/cfs-purlin-options";
import { cfsPurlinLayoutOf, cfsPurlinsOf } from "../../../packages/bim-pack-structural/src/cfs/cfs-purlin-from-model";
import { cfsPurlinDesignValues, isCfsPurlins, readCfsPurlinSettings } from "../../../packages/bim-pack-structural/src/cfs/cfs-purlin-settings";
import { LAP, LIGHT, purlinRoof, ZEE } from "../../../packages/bim-pack-structural/__tests__/fixtures/purlins";
import { emit, memoryMB, round } from "./lib";

type Elements = Record<string, BimElement>;
const arg = (name: string, fallback: number): number => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback);
const [roofs, spans, samples] = [arg("roofs", 20), arg("spans", 3), arg("samples", 5)];
const median = (v: readonly number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
const time = (f: () => void): number => { const t = performance.now(); f(); return performance.now() - t; };

const main = async (): Promise<void> => {
  const frames = Array.from({ length: spans + 1 }, (_, k) => k * 25);
  const end = spans * 25 + 0.5;
  const one: ModelState = await purlinRoof({ frames, outline: [[-0.5, 0], [end, 0], [end, 30], [-0.5, 30]] });
  const own = new Set(Object.values(one.elements).filter((e) => e.kind !== "level" && e.kind !== "determination").map((e) => e.id));
  const shift = (v: unknown, tag: string, dy: number): unknown => {
    if (typeof v === "string") { let s = v; for (const id of own) s = s === id ? `${id}${tag}` : s.replaceAll(`"${id}"`, `"${id}${tag}"`); return s; }
    if (Array.isArray(v)) return v.map((x) => shift(x, tag, dy));
    if (v && typeof v === "object") { const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shift(x, tag, dy)])); return typeof o.x === "number" && typeof o.y === "number" ? { ...o, y: o.y + dy } : o; }
    return v;
  };
  const loaded = (el: BimElement, psf: number): BimElement => {
    const design = readCfsPurlinSettings(el).settings.design;
    const out = design ? cfsPurlinDesignValues({ ...design, loads: { ...design.loads, roofLivePsf: psf } }) : { refused: "no design" };
    if ("refused" in out || el.kind !== "component") throw new Error("the bay has no loads");
    return { ...el, values: { ...el.values, ...out.values } } as BimElement;
  };
  const build = (first: number): Elements => Object.fromEntries([
    ...Object.values(one.elements).filter((e) => !own.has(e.id)).map((e) => [e.id, e] as const),
    ...Array.from({ length: roofs }, (_, k) => [...own].map((id) => { const e = shift(one.elements[id], `-${k}`, k * 20_000) as BimElement; return [e.id, isCfsPurlins(e) ? loaded(e, first + k * 0.013) : e] as const; })).flat(),
  ]);
  const sets = (els: Elements) => Object.values(els).filter(isCfsPurlins);
  const readAll = (els: Elements) => sets(els).map((e) => cfsPurlinsOf(els, e, "imperial"));

  readAll(build(9)); // Warm the engine on loads nothing below uses.
  const before = memoryMB();
  const [layout, first, repeat, unrelated, local]: [number[], number[], number[], number[], number[]] = [[], [], [], [], []];
  let lines = 0, reworked = 0, last: Elements = {};
  for (let s = 0; s < samples; s++) {
    const els = build(12 + s);
    layout.push(time(() => { for (const e of sets(els)) cfsPurlinLayoutOf(els, e); }));
    first.push(time(() => { lines = readAll(els).reduce((n, r) => n + (r?.lines.length ?? 0), 0); }));
    repeat.push(time(() => { readAll(els); }));
    // Something elsewhere is added: every set is asked for again.
    const more: Elements = { ...els, away: { ...(els["F1-0"] as BimElement), id: "away", start: { x: 9e6, y: 9e6 }, end: { x: 9e6, y: 9.01e6 } } as BimElement };
    unrelated.push(time(() => { readAll(more); }));
    // One roof's load changes.
    const was = new Map(sets(more).map((e) => [e.id, cfsPurlinsOf(more, e, "imperial")?.rows[0]?.result]));
    const edited: Elements = { ...more, "ZP-0": loaded(more["ZP-0"] as BimElement, 8 + s * 0.1) };
    local.push(time(() => { readAll(edited); }));
    reworked = sets(edited).filter((e) => cfsPurlinsOf(edited, e, "imperial")?.rows[0]?.result !== was.get(e.id)).length;
    last = edited;
  }
  const after = memoryMB();
  let searched = "";
  const search = time(() => {
    const r = compareCfsPurlins(last, loaded(last["ZP-0"] as BimElement, 16), { sections: [ZEE, LIGHT], spacingsMm: [1219.2, 1371.6, 1524], joints: ["meet", LAP, { ...LAP, leftFt: 3, rightFt: 3 }], carries: { support: "Synthetic", panel: "Synthetic", load: "Synthetic" } }, "imperial");
    searched = "refused" in r ? r.refused : r.searched.said;
  });
  emit({
    suite: "batch", network: "in-process", participants: 1,
    workload: { roofs, spans, lines, samples, setsWorkedOutAgain: reworked, searched, heapBeforeMB: before.heap, heapAfterMB: after.heap, rssMB: after.rss } as never,
    samples: Object.entries({ layout, first, repeat, unrelated, local, search: [search] }).map(([k, v]) => ({ metric: `struct.cfs.purlins.${k}`, values: v.map((x) => round(x)) })),
  } as never);
  console.log(Object.entries({ layout, first, repeat, unrelated, local, search: [search] }).map(([k, v]) => `${k} ${round(median(v))} ms`).join(", "));
};
void main();
