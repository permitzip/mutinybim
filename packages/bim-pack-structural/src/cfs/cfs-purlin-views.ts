// SPDX-License-Identifier: Apache-2.0
import { lengthText, pitchText, surfaceFaceRow, unitSystemOf, type BimElement, type ClassPlanGraphicsRow, type ClassSolidPart, type ClassSolidsRow, type FieldProvider, type ModelState, type PlanGraphic } from "@permitzip/bim-kernel";
import type { CalcSheetBuildRequest, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import type { BlockDependencyDef, PlayValuesRow } from "@permitzip/bim-pack/runtime";
import { printableCalcText as print } from "../calc-words";
import type { CfsPurlinCase } from "./cfs-purlin-input";
import { cfsPurlinCutList, cfsPurlinLayoutOf, cfsPurlinsOf, names, PURLINS_NOT_SHARED, type CfsPurlinsRead } from "./cfs-purlin-from-model";
import { pieceLofts, type PurlinLine } from "./cfs-purlin-layout";
import { CFS_PURLIN_CLASS, CFS_PURLIN_GUEST_KEYS, cfsPurlinGuestRecord, isCfsPurlins, readCfsPurlinSettings, type CfsPurlinJoint } from "./cfs-purlin-settings";

/** What a set of Z purlins or girts draws and prints: each piece as its flats, laps nested one in the other, and a schedule. */

const LABEL = "Steel purlins and girts";
const IN = 25.4;

/** Pieces that lap alternate sides, so one nests in the other. */
const nested = (line: PurlinLine, k: number): boolean => {
  let over = false;
  for (let q = 1; q <= k; q++) { const [a, b] = [line.pieces[q - 1], line.pieces[q]]; over = a !== undefined && b !== undefined && b.fromMm < a.toMm - 1 ? !over : false; }
  return over;
};

/** The faces of a flat swept straight, turned out. */
function prismFaces({ r0, r1 }: ReturnType<typeof pieceLofts>[number]): number[] {
  const n = r0.length;
  const [a, b, c, end] = [r0[0], r0[1], r0[2], r1[0]];
  if (!a || !b || !c || !end) return [];
  const [ux, uy, uz, vx, vy, vz] = [b.x - a.x, b.y - a.y, b.z - a.z, c.x - a.x, c.y - a.y, c.z - a.z];
  const along = (uy * vz - uz * vy) * (end.x - a.x) + (uz * vx - ux * vz) * (end.y - a.y) + (ux * vy - uy * vx) * (end.z - a.z);
  const faces = [
    ...Array.from({ length: n - 2 }, (_, k) => [0, k + 2, k + 1, n, n + k + 1, n + k + 2]).flat(),
    ...Array.from({ length: n }, (_, k) => { const q = (k + 1) % n; return [k, q, n + q, k, n + q, n + k]; }).flat(),
  ];
  return along >= 0 ? faces : faces.flatMap((_, k) => (k % 3 ? [] : [faces[k] ?? 0, faces[k + 2] ?? 0, faces[k + 1] ?? 0]));
}

export const CFS_PURLIN_BODY: ClassSolidsRow = {
  classId: CFS_PURLIN_CLASS, label: LABEL,
  solids(el, ctx) {
    const l = readCfsPurlinSettings(el).settings.layout;
    const laid = l ? cfsPurlinLayoutOf(ctx.elements, el) : null;
    if (!l || !laid) return [];
    return laid.lines.flatMap((line) => line.pieces.flatMap((p, k): ClassSolidPart[] => {
      const s = l.sections[p.section];
      if (!s) return [];
      const convex = pieceLofts(line, p, s, l.outerFlange, nested(line, k));
      const positionsMm: number[] = [];
      const indices: number[] = [];
      for (const loft of convex) {
        const from = positionsMm.length / 3;
        positionsMm.push(...[...loft.r0, ...loft.r1].flatMap((q) => [q.x, q.y, q.z]));
        indices.push(...prismFaces(loft).map((v) => v + from));
      }
      return [{ shape: { form: "mesh", positionsMm, indices, convex, category: "structure", role: "architecture" } }];
    }));
  },
};

/** Seen from above: both edges of the steel, the web, and a tick across it at each end of a piece, so a lap can be read. */
export const CFS_PURLIN_PLAN_GRAPHICS: ClassPlanGraphicsRow = {
  classId: CFS_PURLIN_CLASS, label: LABEL,
  planGraphics(el, ctx) {
    const l = ctx.detail === "coarse" ? null : readCfsPurlinSettings(el).settings.layout;
    const laid = l ? cfsPurlinLayoutOf(ctx.elements, el) : null;
    if (!l || !laid) return [];
    const out: PlanGraphic[] = [];
    // A girt set would print every line of the wall on top of each other: one pass shows them.
    for (const line of laid.role === "girt" ? laid.lines.slice(0, 1) : laid.lines) {
      line.pieces.forEach((p, k) => {
        const s = l.sections[p.section];
        if (!s) return;
        const lofts = pieceLofts(line, p, s, l.outerFlange, nested(line, k));
        const { along } = line.axes;
        const across = { x: -along.y, y: along.x };
        const all = lofts.flatMap((f) => [...f.r0]).map((q) => (q.x - line.start.x) * across.x + (q.y - line.start.y) * across.y);
        const at = (d: number, v: number) => ({ x: line.start.x + along.x * d + across.x * v, y: line.start.y + along.y * d + across.y * v });
        const [lo, hi] = [Math.min(...all), Math.max(...all)];
        out.push({ form: "polyline", points: [at(p.fromMm, lo), at(p.toMm, lo), at(p.toMm, hi), at(p.fromMm, hi)], closed: true, pen: "thin" });
        const web = (lofts[0]?.r0 ?? []).map((q) => (q.x - line.start.x) * across.x + (q.y - line.start.y) * across.y);
        if (laid.role === "purlin" && web.length) { const v = web.reduce((a, b) => a + b, 0) / web.length; out.push({ form: "polyline", points: [at(p.fromMm, v), at(p.toMm, v)], closed: false, pen: "thin" }); }
      });
    }
    return out;
  },
};

// ------------------------------------------------------------------ guests

/** Sizes, spacing and joints, so a guest's copy draws the same steel. No load, strength, evidence, bracing claim, source, maker or coating. */
export const CFS_PURLIN_PLAY_VALUES: PlayValuesRow = {
  id: "structural.cfs_purlins", keys: [],
  forClass: {
    classId: CFS_PURLIN_CLASS, keys: CFS_PURLIN_GUEST_KEYS,
    read(el, elements) {
      const { hostId, layout: l } = readCfsPurlinSettings(el).settings;
      const host = hostId ? elements[hostId] : undefined;
      if (!hostId || !host || !(host.kind === "wall" || surfaceFaceRow(host.kind)?.role === "roof")) return {};
      if (!l) return cfsPurlinGuestRecord(hostId, null);
      const plain = (j: CfsPurlinJoint): CfsPurlinJoint => (typeof j === "string" ? j : { leftFt: j.leftFt, rightFt: j.rightFt, drawnOnly: true });
      const { coating: _coating, ...rest } = l;
      return cfsPurlinGuestRecord(hostId, {
        ...rest, supports: l.supports.map((id) => (elements[id]?.kind === "beam" || elements[id]?.kind === "wall" || elements[id]?.kind === "column" ? id : "?")),
        sections: l.sections.map((s) => ({ ...s, source: "Not shared" })), joints: Array.isArray(l.joints) ? l.joints.map(plain) : plain(l.joints),
      });
    },
  },
};

// ------------------------------------------------------------------ inspector

type Field = NonNullable<FieldProvider["fields"]>[number];
const FROM = "Worked out from the roof or wall, its supports and the stated settings. Change those with structural.steelPurlins.";
const ENGINEERING: Readonly<Record<CfsPurlinsRead["engineering"], string>> = { none: "No loads stated: nothing is checked", open: "Checks still open", over: "A line is over its strength", complete: "Every check worked out" };
const row = (path: string, label: string, read: (r: CfsPurlinsRead) => string | null): Field => ({
  path, label, classes: [CFS_PURLIN_CLASS], valueType: "text", writer: { kind: "none", reason: FROM }, group: "Steel purlins and girts",
  read: (el, ctx) => { const r = cfsPurlinsOf(ctx.elements, el, ctx.unitSystem); return r ? read(r) : null; },
});
export const CFS_PURLIN_FIELD_PROVIDER: FieldProvider = {
  id: "struct.cfs_purlins",
  fields: [
    row("steel_purlins_host", "On", (r) => r.hostId),
    row("steel_purlins_sections", "Sections", (r) => r.settings.layout?.sections.map((s) => s.name).join(", ") ?? null),
    row("steel_purlins_lines", "Lines", (r) => String(r.lines.length)),
    row("steel_purlins_layout", "Layout", (r) => (r.complete ? "Complete" : "Not complete")),
    row("steel_purlins_engineering", "Engineering", (r) => (r.settings.drawingOnly ? `Not shown: ${PURLINS_NOT_SHARED}` : ENGINEERING[r.engineering])),
    row("steel_purlins_open", "Open items", (r) => { if (r.settings.drawingOnly) return null; const all = [...new Set(r.unresolved)]; return all.length ? `${all.length}: ${all[0]}` : "None"; }),
    row("steel_purlins_acceptance", "Acceptance", (r) => (r.settings.drawingOnly ? null : { none: "Not accepted", current: "Accepted for these inputs", stale: "Accepted for other inputs: check it again" }[r.choice])),
  ],
};

// ------------------------------------------------------------------ sheet

export const CFS_PURLIN_SHEET_ID = "struct.cfs_purlin_schedule";
const lb = (v: number) => `${Math.round(v).toLocaleString("en-US")} lb`;
const CASE_WORDS: Readonly<Record<CfsPurlinCase, string>> = { D: "Dead", Lr: "Roof live", S: "Snow", W: "Wind pressing", Wu: "Wind lifting" };

function jointText(j: CfsPurlinJoint | undefined, say: (mm: number) => string): string {
  if (!j || typeof j === "string") return j === "through" ? "One piece runs through" : "Pieces meet: simple spans";
  return `Lapped, ${say(j.leftFt * 12 * IN)} and ${say(j.rightFt * 12 * IN)} each side, ${"drawnOnly" in j ? "bolts not shared" : `${j.boltsEachEnd} web bolts of ${+j.bolt.diameterIn.toFixed(4)} in at each end`}`;
}

export function cfsPurlinSheet(model: ModelState, request: CalcSheetBuildRequest): CalcSheetSpec | { readonly refused: string } {
  const el = request.subjectId ? model.elements[request.subjectId] : undefined;
  const units = unitSystemOf(model);
  const read = el ? cfsPurlinsOf(model.elements, el, units) : null;
  if (!read) return { refused: "Pick a set of steel purlins or girts for this block." };
  const say = (mm: number) => lengthText(mm, units);
  const word = read.role === "girt" ? "Girts" : "Purlins";
  const CASE = { ...CASE_WORDS, ...(read.role === "girt" ? { Wu: "Wind pulling" } : {}) };
  const { layout: l, design: d } = read.settings;
  const lapped = read.rows.some((x) => x.result?.checks.some((c) => c.key === "lap_stiffness"));
  const state = !read.complete ? "INCOMPLETE" : lapped ? `${read.engineering === "over" ? "OVER STRENGTH, " : ""}PROVISIONAL, laps not proven` : read.engineering === "over" ? "OVER STRENGTH" : read.engineering === "complete" ? "every check worked out" : read.engineering === "none" ? "strength not checked" : "strength not fully checked";
  const accepted = read.choice === "current" ? (read.unresolved.length ? `ACCEPTED WITH ${read.unresolved.length} OPEN: ${read.despite ?? "no reason given"}` : "accepted for these loads") : read.choice === "stale" ? "ACCEPTED FOR OTHER LOADS, GEOMETRY OR EDITIONS" : "not accepted";
  const slope = Math.max(0, ...read.lines.map((x) => x.slope));
  const framing: string[][] = !l ? [["-", "NOT STATED"]] : [
    ...l.sections.map((s, k) => [`Section ${k + 1}`, `${print(s.name)}: ${s.depthIn} x ${s.topFlangeIn}${s.bottomFlangeIn === s.topFlangeIn ? "" : ` / ${s.bottomFlangeIn}`} x ${s.thicknessIn} in, lips ${s.lipIn} in at ${s.lipAngleDeg} deg. ${print(s.source)}`]),
    ["Spacing", l.atMm ? "Each line where it is stated" : `Not over ${say(l.spacingMm)}`], ...(slope > 0 ? [["Slope", pitchText(slope, units)]] : []),
    ["Outer flange points", l.outerFlange === "upslope" ? "Up" : "Down"],
    ...(Array.isArray(l.joints) ? l.joints.map((j, k) => [`At support ${k + 2}`, jointText(j, say)]) : [["At each inner support", jointText(l.joints, say)]]),
    ["Bears on", l.supports.join(", ")], ["Checks", print(state)], ["Acceptance", print(accepted)], ["Coating", l.coating ? print(l.coating) : "NOT STATED"],
  ];
  const r = d?.restraint;
  const conditions: string[][] = !d ? [["-", read.settings.drawingOnly ? "NOT SHARED" : "NO LOADS STATED"]] : [
    ["Method and steel", `${d.method}, Fy ${d.fyKsi} and Fu ${d.fuKsi} ksi: ${print(d.materialSource)}`],
    ["Dead", `${d.loads.deadPsf} psf on the surface${d.loads.selfWeight === "added" ? ", with each line's own weight added" : ", its own weight in that"}`],
    ...([["roofLivePsf", "Roof live"], ["snowPsf", "Snow"], ["windPressurePsf", CASE.W], ["windSuctionPsf", CASE.Wu]] as const).flatMap(([k, label]) => (d.loads[k] === undefined ? [] : [[label, `${d.loads[k]} psf`]])),
    ...Object.entries(d.loads.notActing).map(([k, why]) => [`${CASE[k as CfsPurlinCase]}: does not act`, print(why ?? "")]),
    ...Object.entries(d.lines ?? {}).map(([k, x]) => [`Line ${k} has its own`, print(x.source)]),
    ["Load source", `ASCE 7-${d.loads.edition}. ${print(d.loads.source)}`],
    ["Panel on the outer flange", r?.panel ? `Counted. ${print(r.panel.source)}. Its force goes to: ${print(r.panel.anchorage)}` : "NOT COUNTED: no evidence stated"],
    ["Bridging", r?.bridging ? `${r.bridging.perSpan} in each span. ${print(r.bridging.source)}. Its force goes to: ${print(r.bridging.anchorage)}` : "None counted"],
    ...(r?.throughFastened ? [["Panel screwed through", print(r.throughFastened.source)]] : []), ...(r?.tested ? [["Tested roof system", print(r.tested.report)]] : []), ...(r?.inflection ? [["Point of inflection as a brace", print(r.inflection.source)]] : []),
    ["At the supports", `On its ${d.support.on}. ${d.support.source ? print(d.support.source) : "CONNECTION NOT STATED"}. Held by: ${d.support.heldBy ? print(d.support.heldBy) : "NOT STATED"}`],
  ];
  const seen = [...new Map(read.lines.map((x) => [`${x.plane}|${x.spansMm.map(Math.round).join()}|${x.overhangMm.map(Math.round).join()}|${Math.round(x.tributaryMm)}`, x])).values()];
  const like = (x: PurlinLine) => read.lines.filter((y) => y.plane === x.plane && y.spansMm.length === x.spansMm.length && y.spansMm.every((v, k) => Math.round(v) === Math.round(x.spansMm[k] ?? 0)) && Math.round(y.tributaryMm) === Math.round(x.tributaryMm)).map((y) => y.key);
  const cap = (rows: string[][], n: number, wide: number): string[][] => (rows.length > n ? [...rows.slice(0, n), [`AND ${rows.length - n} MORE`, ...Array.from({ length: wide - 1 }, () => "-")]] : rows);
  const cuts = cfsPurlinCutList(read);
  return {
    template: CFS_PURLIN_SHEET_ID,
    title: `${word} of ${read.hostId ?? "?"}: ${state}`,
    inputs: [{ key: "lines", label: "Lines", unit: "1", bind: { from: "typed", value: read.lines.length }, basis: "laid out from the roof or wall and the supports named under it" }],
    lookups: [], steps: [], checks: [],
    citations: [
      { section: "AISI S100-16 (2020) with S2-20", note: !read.code.ok ? print(read.code.reason) : "Effective Width Method for local buckling, distortional buckling with the flanges alone, and H1 to H3 for loads together. Z-sections in bending, shear, crippling and at laps." },
      { section: "Laps", note: "The two sections share moment past the lap's bolts only as the lap's own limits allow. Moments are taken for a lap as stiff as both sections and for one under every published test found, and the worse counts. That is provisional: no test shows a lap here is between the two, so a lapped line is never fully checked." },
      { section: "Not covered", note: "Primary frames, columns, foundations, diaphragms, the panel itself, and the anchorage of the roof against rolling and sliding (S100 I6.4.1)." },
    ],
    sections: [
      { title: "Framing", headers: ["Item", "Stated"], rows: framing },
      { title: "Loads and what holds the steel", headers: ["Item", "Stated"], rows: conditions },
      { title: "Lines", headers: ["Lines", "Spans", "Overhangs", "Width carried"], rows: seen.length ? cap(seen.map((x) => [names(like(x)), x.spansMm.map(say).join(", "), x.overhangMm.some((v) => v > 0) ? x.overhangMm.map((v) => (v ? say(v) : "-")).join(" / ") : "-", say(x.tributaryMm)]), 20, 4) : [["-", "-", "-", "-"]] },
      { title: "Checks", headers: ["Lines", "Governs", "Combination", "Ratio", "Result"], rows: read.rows.length ? cap(read.rows.map((x) => {
        const worst = [...(x.result?.checks ?? [])].sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1))[0];
        return [names(x.lines), worst?.ratio != null ? print(worst.label) : "-", worst?.combination ? print(worst.combination) : "-", worst?.ratio != null ? worst.ratio.toFixed(2) : "-", x.status === "ok" ? "OK" : x.status === "over" ? "OVER" : "NOT FULLY CHECKED"];
      }), 20, 5) : [["-", "-", "-", "-", "NOT CHECKED"]] },
      ...(read.supportLoads.length ? [{ title: `Load brought to each support, square to the ${read.role === "girt" ? "wall" : "roof"}, unfactored`, headers: ["Support", "Lines", ...(Object.keys(CASE) as CfsPurlinCase[]).map((c) => CASE[c])], rows: cap(read.supportLoads.map((x) => [print(x.id), String(x.places.length), ...(Object.keys(CASE) as CfsPurlinCase[]).map((c) => (x.cases[c] === undefined ? "-" : lb(x.cases[c] ?? 0)))]), 24, 7) }] : []),
      { title: "Cut list", headers: ["Section", "Length", "Pieces", "Weight"], rows: cuts.length ? cap(cuts.map((c) => [print(c.section), say(c.lengthMm), String(c.count), lb(c.weightLb)]), 24, 4) : [["-", "-", "-", "-"]] },
      { title: "Steel weight (net)", headers: ["Item", "Weight"], rows: [["Sections as cut", lb(read.weight.steelLb)], ["Of that, in laps", lb(read.weight.lapsLb)], ["Bridging", lb(read.weight.bridgingLb)], ["Total", lb(read.weight.totalLb)]] },
      ...(read.external.length ? [{ title: "Checked elsewhere", headers: ["No.", "Item"], rows: read.external.map((x, k) => [String(k + 1), print(x)]) }] : []),
      { title: "Open items", headers: ["Severity", "Item"], rows: read.findings.length ? cap(read.findings.map((f) => [f.severity, print(f.message)]), 24, 2) : [["-", "none"]] },
    ],
    result: { key: "lines", label: `${word} laid out (a schedule, not a finding of compliance)` },
  };
}
export const CFS_PURLIN_SHEET: CalcSheetTemplateRow = { id: CFS_PURLIN_SHEET_ID, label: "Steel purlin or girt schedule and checks", discipline: "structure", subjectKinds: ["component"], build: (model, request) => cfsPurlinSheet(model, request) };

const READS: readonly string[] = ["wall", "beam", "column", "opening", "component", "determination", "level"];
export const CFS_PURLIN_BLOCK_DEPENDENCY: BlockDependencyDef = {
  id: CFS_PURLIN_SHEET_ID,
  collect(elements, id, out) {
    const el = elements[id];
    if (!el || !isCfsPurlins(el)) return false;
    out.add(el.id);
    for (const dep of cfsPurlinsOf(elements, el)?.dependsOn ?? []) { const other: BimElement | undefined = elements[dep]; if (other) out.add(other.id); }
    return true;
  },
  couldRead: (elements, id, candidate) => isCfsPurlins(elements[id]) && (READS.includes(candidate.kind) || surfaceFaceRow(candidate.kind)?.role === "roof"),
};
