// SPDX-License-Identifier: Apache-2.0
import { near, readSheet, type Check } from "./checks";
import type { FrameCoreAssembly, FrameCoreResult } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import { jobBolts, jobParts, type JobPart } from "./frame-parts";
import { footOf, type FrameRead } from "./frame-joints";
import { drawingOf, printedColumn, type Drawn } from "./frame-page";
import { heightText } from "./frame-sheets";

/** Facts of the finished sheets that no other check reads back: scales, how drawings refer to each other, weld symbols, nuts and washers, and the heights in the tables. */
export interface NumberedSheet { readonly kind: string; readonly number: string; readonly rev: string; readonly title: string; readonly pdf: Uint8Array }
export interface FactWords { readonly size: (mm: number) => string; readonly across: (mm: number) => string; readonly inches: boolean }

const PLANNED = new Set(["plan", "elevation", "anchor"]);
/** How many times smaller than the building a sheet says it is, or null when it does not say. */
export function scaleOf(words: string): number | null {
  const metric = /^1:(\d+(?:\.\d+)?)$/.exec(words), feet = /^(?:(\d+) )?(?:(\d+)\/(\d+)|(\d+))" = (\d+)'-0"$/.exec(words);
  if (metric) return Number(metric[1]);
  if (!feet) return null;
  const inch = feet[4] === undefined ? Number(feet[1] ?? 0) + Number(feet[2]) / Number(feet[3]) : Number(feet[4]);
  return (Number(feet[5]) * 12) / inch;
}

/** The scale each plan and elevation gives, measured on the finished sheet between the bubbles of its grid lines. */
export function checkScales(sheets: readonly NumberedSheet[], grids: FrameRead["grids"]): Check {
  const problems: string[] = [];
  for (const s of sheets.filter((q) => PLANNED.has(q.kind))) {
    const no = (bad: boolean, text: string) => { if (bad) problems.push(`${s.number} ${text}`); }, { texts, print } = drawingOf(s.pdf), said = texts.flatMap((t) => (/^(?:PLAN AT|ELEVATION ON|ANCHOR ROD PLAN)/.test(t.text) ? [t.text.split(/\s{2,}/).at(-1) ?? ""] : []))[0] ?? "", scale = scaleOf(said);
    if (scale === null) { no(true, "does not give its scale"); continue; }
    no(!printedColumn(s.pdf, s.number, s.rev).text.includes(said), "gives another scale in its title block than over its drawing");
    const middle = (t: Drawn): readonly [number, number] => [t.x + (t.c * t.width) / 2, t.y + (t.s * t.width) / 2];
    for (const list of [grids.x, grids.y]) {
      const found = list.flatMap((g) => texts.filter((t) => t.text === g.label).map((t) => ({ at: g.at, p: middle(t) })));
      for (const [i, a] of found.entries()) for (const b of found.slice(i + 1)) {
        const [dx, dy] = [b.p[0] - a.p[0], b.p[1] - a.p[1]], apart = Math.abs(b.at - a.at) / scale / print;
        // Two bubbles of one row, or of one column.
        if (a.at !== b.at && (Math.abs(dx) < 0.05 || Math.abs(dy) < 0.05)) no(!near(Math.hypot(dx, dy), apart, 0.3), `is not drawn at the ${said} it gives`);
      }
    }
  }
  return { check: "Scales: the scale each plan and elevation gives, measured between its grid lines on the finished sheet", problems: [...new Set(problems)] };
}

/** A building in parts: every part is there, and each match line names a drawing that names it back. */
export function checkParts(sheets: readonly NumberedSheet[], e: ExpectedJob): Check {
  const problems: string[] = [], names = new Map<string, ReadonlySet<string>>(), sees = new Map<string, readonly string[]>(), parts = new Map<string, { readonly number: string; readonly n: number; readonly of: number }[]>();
  for (const s of sheets.filter((q) => PLANNED.has(q.kind))) {
    const texts = drawingOf(s.pdf).texts.map((t) => t.text), part = /^(.*), (\d+) of (\d+)$/i.exec(s.title);
    if (part) {
      const name = `${s.kind} ${part[1]}`;
      parts.set(name, [...(parts.get(name) ?? []), { number: s.number, n: Number(part[2]), of: Number(part[3]) }]);
      if (s.kind !== "elevation" && !texts.includes("KEY PLAN")) problems.push(`${s.number} is one of ${part[3]} and has no key plan`);
    }
    if (s.kind === "plan") names.set(s.number, new Set(readSheet(s.pdf).flatMap((t) => t.text.split(/,\s*/)).map((t) => t.toUpperCase())));
    if (s.kind === "plan") sees.set(s.number, texts.flatMap((t) => /^MATCH LINE, SEE (.+)$/.exec(t)?.[1]?.split(", ") ?? []));
    // An elevation's match line names its line and the part that goes on.
    else for (const t of texts) { const next = /^MATCH LINE, SEE GRID (.+)$/.exec(t)?.[1]; if (next && !sheets.some((q) => q.kind === "elevation" && q !== s && q.title.toUpperCase().endsWith(`GRID ${next.toUpperCase()}`))) problems.push(`${s.number} goes on to grid ${next}, which is not drawn`); }
  }
  for (const [name, list] of parts) if (list.some((p) => p.of !== list.length) || new Set(list.map((p) => p.n)).size !== list.length || list.some((p) => p.n < 1 || p.n > p.of)) problems.push(`the ${name} does not have all its parts`);
  for (const [from, list] of sees) for (const to of list) if (!sees.get(to)?.includes(from)) problems.push(`${from} has a match line to ${to}, which has none back`);
  // Two members that are bolted together: on one drawing, or on two that name each other.
  const on = (id: string) => [...names].filter(([, all]) => all.has(id.toUpperCase())).map(([n]) => n);
  if (names.size > 1) for (const j of e.joints) { const a = on(j.beam), b = on(j.support); if (a.length && b.length && !a.some((n) => b.includes(n) || b.some((m) => sees.get(n)?.includes(m)))) problems.push(`${a.join(", ")} has ${j.beam} and no match line to ${b.join(", ")}, which has ${j.support}`); }
  return { check: "Drawings in parts: every part is there with its key plan, each match line names a drawing that names it back, and steel that is bolted together is on one drawing or on two that name each other", problems };
}

/** The welded edge of a plate's own sheet: the right one named, with the size and the length of the weld on both sides of its symbol. */
export function checkPlateWeld(pdf: Uint8Array, mark: string, p: JobPart, { across }: FactWords): Check {
  const { texts } = drawingOf(pdf), long = p.role === "plate" ? p.piece.lengthMm : p.piece.heightMm, [right, wrong] = p.role === "plate" ? ["WELDED EDGE", "WELDED END"] : ["WELDED END", "WELDED EDGE"], problems: string[] = [], has = (t: string | undefined) => texts.some((q) => q.text === t);
  if (!has(right) || has(wrong)) problems.push(`does not mark its ${right?.toLowerCase()}`);
  const sizes = texts.filter((t) => t.text === across(p.weldSize ?? 0)), found = sizes.filter((t) => texts.some((u) => u !== t && u.text === across(long) && Math.abs(u.y - t.y) < 0.05 && Math.abs(u.x - t.x) < 14));
  if (!found.some((t) => found.some((u) => Math.abs(u.x - t.x) < 4 && Math.abs(u.y - t.y) > 1 && Math.abs(u.y - t.y) < 6))) problems.push(`has no weld symbol for ${across(p.weldSize ?? 0)} x ${across(long)} on both sides`);
  return { check: `Welded edge of ${mark}: which one it is, and the size and length of its weld, read back from the PDF`, problems };
}

/** The weld symbols of an assembly's views: size and length on both sides of the line for a plate, and the size once around a column's foot. */
export function checkWeldSymbols(pdf: Uint8Array, a: FrameCoreAssembly, id: string, e: ExpectedJob, { size, across }: FactWords): Check {
  const { texts } = drawingOf(pdf), problems: string[] = [];
  const rows = (first: string, second: string) => texts.filter((t) => t.text === first && texts.some((u) => u.text === second && Math.abs(u.y - t.y) < 0.05 && u.x > t.x && u.x - t.x < 14)).map((t) => t);
  for (const [w, long] of new Map(e.joints.filter((j) => j.support === id).map((j) => [`${across(j.spec.weldSize)}|${across(j.spec.plateHeight)}`, [across(j.spec.weldSize), across(j.spec.plateHeight)] as const] as const)).values()) {
    const found = rows(w, long), both = found.some((t) => found.some((u) => u !== t && Math.abs(u.x - t.x) < 4 && Math.abs(u.y - t.y) > 1 && Math.abs(u.y - t.y) < 6));
    if (!both) problems.push(`has no weld symbol for ${w} x ${long} on both sides`);
  }
  for (const p of jobParts(e)) if (p.shipsOn === id && p.role === "flange plate" && p.weldSize !== null && !rows(across(p.weldSize), across(p.piece.heightMm)).length) problems.push(`has no weld symbol for ${across(p.weldSize)} x ${across(p.piece.heightMm)} at ${p.id}`);
  for (const p of jobParts(e)) if (p.shipsOn === id && p.role === "end plate" && p.weldSize !== null && !texts.some((t) => t.text === across(p.weldSize ?? 0) || t.text === size(p.weldSize ?? 0))) problems.push(`has no weld symbol for the ${size(p.weldSize)} weld around the beam's end at ${p.id}`);
  const base = e.bases.find((b) => b.column === id);
  if (base && !texts.some((t) => t.text === size(base.spec.weldSize) || t.text === across(base.spec.weldSize))) problems.push(`has no weld symbol for the ${size(base.spec.weldSize)} weld around the column's foot`);
  return { check: `Weld symbols of ${a.mark}: the size and length of each weld, on the sides it is made on`, problems };
}

/** Nuts and washers in every bill, counted from what the job states. What it does not state is said to be missing and is never counted. */
export function checkHardware(sheets: readonly NumberedSheet[], e: ExpectedJob, { size }: FactWords): Check {
  const problems: string[] = [], bills = (kind: string) => sheets.filter((s) => s.kind === kind).map((s) => printedColumn(s.pdf, s.number, s.rev));
  const want = new Map<string, number>(), add = (key: string, n: number) => want.set(key, (want.get(key) ?? 0) + n);
  let open = false, openRods = false;
  for (const b of jobBolts(e)) {
    if (b.shop) continue;
    const f = b.fastening, d = size(b.diameter);
    if (f.nutsPerBolt === undefined || !f.nutGrade || f.washersPerBolt === undefined || (f.washersPerBolt > 0 && !f.washerGrade)) open = true;
    if (f.nutsPerBolt && f.nutGrade) add(`bolt|NUT FOR Ø${d}|${f.nutGrade}`, f.nutsPerBolt);
    if (f.washersPerBolt && f.washerGrade) add(`bolt|WASHER FOR Ø${d}|${f.washerGrade}`, f.washersPerBolt);
  }
  for (const { spec: s } of e.bases) { const h = s.rodHardware ?? {}; if (h.nutsPerRod === undefined || !h.nutGrade) openRods = true; else add(`rod|NUT FOR Ø${size(s.rodDiameter)}|${h.nutGrade}`, 4 * h.nutsPerRod); }
  for (const [kind, of, at] of [["plan", "bolt", 0], ["field", "bolt", 2], ["anchor", "rod", 0]] as const) {
    const own = bills(kind), missing = of === "bolt" ? open : openRods, got = new Map<string, number>();
    for (const r of own.flatMap((b) => b.rows)) if (/^(?:NUT|WASHER) FOR /.test(r[at + 1] ?? "")) { const key = `${of}|${r[at + 1]}|${(r.at(-1) ?? "").toUpperCase()}`; got.set(key, (got.get(key) ?? 0) + Number(r[at])); }
    const wanted = new Map([...want].flatMap(([k, n]) => (k.startsWith(`${of}|`) ? [[k.toUpperCase().replace(/^\w+/, of), n] as const] : [])));
    for (const key of new Set([...wanted.keys(), ...got.keys()])) { const n = wanted.get(key) ?? 0, k = got.get(key) ?? 0; if (missing ? k > n : k !== n) problems.push(`the ${kind} drawings bill ${k} of ${key.split("|").slice(1).join(", ")}, and the job has ${n}`); }
    if (missing && own.length && !own.some((b) => /NOT STATED/.test(b.text))) problems.push(`the ${kind} drawings do not say that nuts or washers are not stated`);
  }
  return { check: "Nuts and washers: counted from what the job states on the plans, the field connections and the anchor rod plan, and said to be missing where it states none", problems };
}

/** The table of columns on the plans, and the section at each kind of base, against the model's heights and the stated rods. */
export function checkHeights(sheets: readonly NumberedSheet[], e: ExpectedJob, core: FrameCoreResult, grids: FrameRead["grids"], { size, across, inches }: FactWords): Check {
  const problems: string[] = [], on = (list: readonly { readonly label: string; readonly at: number }[], v: number) => list.find((g) => near(g.at, v, 0.5))?.label, h = (mm: number) => heightText(mm, inches, size);
  const rows = sheets.filter((s) => s.kind === "plan").flatMap((s) => printedColumn(s.pdf, s.number, s.rev).rows);
  if (rows.length) for (const { member: m } of e.members) {
    if (m.kind !== "column") continue;
    const row = on(grids.y, m.origin[1]), line = on(grids.x, m.origin[0]), mark = core.assemblies.find((a) => a.ids.includes(m.id))?.mark ?? "", base = e.bases.find((b) => b.column === m.id), top = h(footOf(m)[2] + m.modelLength);
    const own = rows.filter((r) => r[1] === mark && r[2] === top && r[0]?.toUpperCase() === (row && line ? `${row}/${line}` : m.name).toUpperCase() && (!base || r[3] === h(base.plateAt[2] + base.spec.plateThickness / 2)));
    if (!own.length) problems.push(`no plan lists ${m.id} with its top at ${top}${base ? " and the top of its base plate" : ""}`);
  }
  const said = sheets.filter((s) => s.kind === "anchor").flatMap((s) => drawingOf(s.pdf).texts.map((t) => t.text.toUpperCase()));
  for (const { spec: s, rodLengthMm, plateAt } of e.bases) {
    const [x, y] = [s.washerSize, s.washerThickness].map(across), want = [`GROUT ${size(s.groutThickness)}`, h(plateAt[2] + s.plateThickness / 2), size(s.rodProjection), size(s.rodEmbedment), size(rodLengthMm)].map((w) => w.toUpperCase());
    for (const w of want) if (!said.some((t) => t === w || t === `${w} MM`)) problems.push(`no section of a base gives ${w}`);
    if (!said.some((t) => t.includes(`Ø${size(s.rodDiameter)} X ${size(rodLengthMm)} ROD, ${s.rodGrade}`.toUpperCase()))) problems.push(`no section of a base names the Ø${size(s.rodDiameter)} rod, its length and its grade`);
    if (s.rodHardware?.nutsPerRod && !said.includes(`NUTS UNDER THE PLATE: ${s.rodHardware.nutsUnderPlate ?? "NOT STATED"}`)) problems.push("no section of a base says how many nuts go under its plate");
    if (!said.some((t) => t.startsWith("PLATE WASHER ") && t.includes(`${y} X ${x}`.toUpperCase()))) problems.push("no section of a base names its plate washers");
  }
  return { check: "Heights: the top of every column and base plate in the plans' tables, and the plate, grout and rods in the section at each kind of base", problems: [...new Set(problems)] };
}

const VIEWED: Readonly<Record<string, readonly [number, number]>> = { "LEFT SIDE": [-1, 0], "RIGHT SIDE": [1, 0], "BOTTOM SIDE": [0, -1], "TOP SIDE": [0, 1] };
/** Columns of one mark are one piece of steel. Seen from the side the plan's table gives each, their plates stand in the same places. */
export function checkSides(sheets: readonly NumberedSheet[], e: ExpectedJob, core: FrameCoreResult, grids: FrameRead["grids"]): Check {
  const problems: string[] = [], rows = sheets.filter((s) => s.kind === "plan").flatMap((s) => printedColumn(s.pdf, s.number, s.rev).rows), first = new Map<string, string>(), attached = jobParts(e);
  const on = (list: readonly { readonly label: string; readonly at: number }[], v: number) => list.find((g) => near(g.at, v, 0.5))?.label;
  for (const { member: m } of e.members) {
    const mark = core.assemblies.find((a) => a.ids.includes(m.id))?.mark ?? "", row = on(grids.y, m.origin[1]), line = on(grids.x, m.origin[0]), plates = attached.filter((p) => p.shipsOn === m.id && p.role !== "base plate");
    if (m.kind !== "column" || !row || !line || !plates.length) continue;
    const said = rows.find((r) => r[0] === `${row}/${line}` && r[1] === mark)?.[4] ?? "", from = VIEWED[said];
    if (!from) { if (!said) problems.push(`no plan says which side of ${m.id} its front view shows`); continue; }
    // Lying with its foot at the left, a column seen from this side has the viewer's left at the top of the sheet.
    const seen = JSON.stringify(plates.map(({ at: p, piece: plate }) => { const [x, y] = [p[0] - m.origin[0], p[1] - m.origin[1]]; return [x * from[1] - y * from[0], x * from[0] + y * from[1], p[2] - m.origin[2], plate.lengthMm, plate.heightMm].map((v) => Math.round(v)); }).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)));
    if ((first.get(mark) ?? seen) !== seen) problems.push(`the front view of ${mark} does not show the ${said.toLowerCase()} of ${m.id} as it shows its other columns`);
    first.set(mark, first.get(mark) ?? seen);
  }
  return { check: "Sides: columns of one mark have their plates in the same places, seen from the side the plan's table gives", problems };
}

/** Where a field detail measures the end of its beam from. Steel at a web is cut clear of the flanges, or coped to come up to the web itself. */
export function checkBeamEnds(sheets: readonly NumberedSheet[], e: ExpectedJob, { across }: FactWords): Check {
  const own = sheets.filter((s) => s.kind === "field"), found = new Set(own.flatMap((s) => drawingOf(s.pdf).texts.flatMap((t) => /BEAM END TO [^.]*/.exec(t.text.toUpperCase())?.[0] ?? [])));
  const wanted = new Set(e.joints.map(({ spec: s }) => `BEAM END TO ${s.support === "column_flange" || s.support === "column_wall" ? "THE FACE OF THE SUPPORT" : s.cope === "top" ? "THE FACE OF THE SUPPORT'S WEB" : "THE EDGE OF THE SUPPORT'S FLANGE"} ${across(s.beamEndGap)}`.toUpperCase().replace(/\..*/, "")).concat(e.links.flatMap(({ spec: s }) => (s.kind === "clip_angles" ? [`BEAM END TO THE FACE OF THE SUPPORT ${across(s.beamEndGap)}`.toUpperCase().replace(/\..*/, "")] : []))));
  const problems = own.length ? [...[...wanted].filter((w) => !found.has(w)).map((w) => `no field detail says "${w}"`), ...[...found].filter((w) => !wanted.has(w)).map((w) => `a field detail says "${w}", and no joint of the job is like that`)] : [];
  return { check: "Beam ends: each kind of field detail gives the gap at the beam's end, and the face or edge it is measured from", problems };
}
