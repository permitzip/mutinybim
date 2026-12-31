// SPDX-License-Identifier: Apache-2.0
import { near, printedMm, readSheet, rowPlaces, type Check } from "./checks";
import { sheetTextWidth, type FrameCoreAssembly, type FrameCoreResult } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import type { ExpectedBase, ExpectedJoint, ExpectedMember } from "./frame-expected";
import type { FrameRead } from "./frame-joints";

/** Checks on the assembly, erection, field connection and anchor rod sheets, read back from the finished PDFs. */
type Line = readonly [number, number, number, number];
/** Some words, from the foot of their first letter, along (c, s) for `width` and up for `high`. */
interface Drawn { readonly text: string; readonly x: number; readonly y: number; readonly c: number; readonly s: number; readonly width: number; readonly high: number }

/** A little inside the letters, so that touching is not overlapping. */
const INSET = 0.15;

function drawn(pdf: Uint8Array): { readonly texts: readonly Drawn[]; readonly lines: readonly Line[] } {
  const source = Array.from(pdf, (b) => String.fromCharCode(b)).join(""), lines: Line[] = [], texts: Drawn[] = [];
  let first: readonly [number, number] | null = null, at: readonly [number, number] | null = null;
  const to = (x: number, y: number) => { if (at) lines.push([at[0], at[1], x, y]); at = [x, y]; };
  for (const row of source.split("\n")) {
    const bold = /\/F2 1 Tf ([-\d. ]+) Tm/.test(row), item = row.startsWith("BT ") ? readSheet(Uint8Array.from(row, (c) => c.charCodeAt(0)))[0] : undefined;
    if (item?.text.trim()) {
      const m = / Tf ([-\d.]+) ([-\d.]+) /.exec(row), c = Number(m?.[1]), s = Number(m?.[2]), h = Math.hypot(c, s), width = sheetTextWidth(item.text, h, bold);
      texts.push({ text: item.text, x: item.x, y: item.y, c: c / h, s: s / h, width, high: h * 0.7 });
      continue;
    }
    const n = row.split(" ").map(Number);
    if (row.endsWith(" m")) { at = [n[0] ?? 0, n[1] ?? 0]; first = at; } else if (row.endsWith(" l")) to(n[0] ?? 0, n[1] ?? 0); else if (row.endsWith(" c")) to(n[4] ?? 0, n[5] ?? 0);
    else if (row.startsWith("h ") && first) to(first[0], first[1]);
  }
  return { texts, lines };
}

/** True when a line passes through some words, however they are turned. */
function through([ax, ay, bx, by]: Line, t: Drawn): boolean {
  const along = (x: number, y: number) => (x - t.x) * t.c + (y - t.y) * t.s, up = (x: number, y: number) => (y - t.y) * t.c - (x - t.x) * t.s;
  let from = 0, till = 1;
  for (const [p, q, end] of [[along(ax, ay), along(bx, by), t.width], [up(ax, ay), up(bx, by), t.high]] as const) {
    if (Math.abs(q - p) < 1e-9) { if (p <= INSET || p >= end - INSET) return false; continue; }
    const a = (INSET - p) / (q - p), b = (end - INSET - p) / (q - p);
    from = Math.max(from, Math.min(a, b)); till = Math.min(till, Math.max(a, b));
  }
  return from < till;
}
/** The middle of some words and their length, as lines: enough to find any other words over them. */
const strokes = (t: Drawn): readonly Line[] => [INSET, t.high / 2, t.high - INSET].map((up) => [t.x - t.s * up, t.y + t.c * up, t.x - t.s * up + t.c * t.width, t.y + t.c * up + t.s * t.width]);

/** Words printed over other words, or with a line through them. */
export function unreadable(pdf: Uint8Array): readonly string[] {
  const { texts, lines } = drawn(pdf);
  return texts.flatMap((t, i) => [
    ...texts.slice(0, i).filter((u) => strokes(u).some((l) => through(l, t)) || strokes(t).some((l) => through(l, u))).map((u) => `prints "${t.text}" over "${u.text}"`),
    ...(lines.some((l) => through(l, t)) ? [`has a line through "${t.text}"`] : []),
  ]);
}

/** Every word that has to be there, each as often as it is asked for. */
function lacks(printed: readonly string[], words: readonly string[]): readonly string[] {
  const left = [...printed];
  return words.flatMap((w) => { const i = left.indexOf(w); if (i < 0) return [`does not print "${w}"`]; left.splice(i, 1); return []; });
}
const tally = <T>(items: readonly T[], key: (t: T) => string): readonly (readonly [string, number])[] => { const m = new Map<string, number>(); for (const t of items) m.set(key(t), (m.get(key(t)) ?? 0) + 1); return [...m]; };

/** True when some figures printed one after another put these positions where they belong, from either end. */
function dimensioned(printed: readonly string[], at: readonly number[], inches: boolean): boolean {
  const end = at.at(-1) ?? 0, back = at.map((v) => end - v).reverse();
  return printed.some((_, i) => Array.from({ length: at.length - 1 }, (_n, k) => printed.slice(i, i + k + 1)).some((row) => row.length && (rowPlaces(row, at, inches) || rowPlaces(row, back, inches))));
}

/** One assembly: its pieces with their quantities, its welds, field bolts and anchor rods, and where each plate sits along the member. */
export function checkAssemblySheet(pdf: Uint8Array, a: FrameCoreAssembly, core: FrameCoreResult, main: ExpectedMember, joints: readonly ExpectedJoint[], base: ExpectedBase | undefined, words: readonly string[], size: (mm: number) => string, inches: boolean): Check {
  const items = readSheet(pdf), printed = items.map((t) => t.text), markOf = (id: string) => core.marks.find((m) => m.ids.includes(id))?.mark ?? "", step = inches ? 25.4 / 16 : 1, mm = inches ? "" : " mm";
  const own = markOf(main.member.id), foot = base ? markOf(base.plateId) : "", plates = [...tally(joints, (j) => markOf(j.plateId)), ...(base ? [[foot, 1] as const] : [])], welds = tally(joints, (j) => `${size(j.spec.weldSize)}${mm} fillet weld, both sides of the plate to its support (${own} to ${markOf(j.plateId)})`);
  const bolts = tally(joints.flatMap((j) => j.beamHoles.map(() => j)), (j) => `bolt Ø${size(j.spec.boltDiameter)} x ${size(j.spec.boltLength)} ${j.spec.boltGrade}`);
  const problems = [...lacks(printed, [...words, `Assembly ${a.mark}`, own, ...plates.map(([m]) => m), ...welds.map(([w, n]) => `${w}${n > 1 ? `, ${n} places` : ""}.`), ...bolts.map(([b, n]) => `${n} x ${b}`),
    ...(base ? [`${size(base.spec.weldSize)}${mm} fillet weld, all around the column to its base plate (${own} to ${foot}).`, `4 x anchor rod Ø${size(base.spec.rodDiameter)} x ${size(base.rodLengthMm)} ${base.spec.rodGrade}`] : [])]), ...unreadable(pdf)];
  if (!printed.includes(`Part list, for one assembly. ${a.count} required`)) problems.push(`does not say ${a.count} are to be made`);
  // The row of the part list that starts with each mark says how many there are.
  for (const [mark, n] of [[own, 1] as const, ...plates]) if (!items.some((t) => t.text === mark && items.some((q) => q.text === String(n) && near(q.y, t.y, 0.01) && q.x > t.x && q.x - t.x < 45))) problems.push(`does not list ${n} of ${mark}`);
  // A column's sheet starts at the underside of its base plate.
  const under = base?.spec.plateThickness ?? 0, from = (p: readonly number[]) => p.reduce((n, v, i) => n + (v - (main.member.origin[i] ?? 0)) * (main.member.axes.x[i] ?? 0), 0) - main.startCut + under;
  // A plate seen on its edge and under 30 mm thick is dimensioned to its face nearer the start.
  const edges = joints.flatMap((j) => { const flat = Math.abs(j.axes.up[2] * main.member.axes.x[2]) > 0.5, half = (flat ? j.spec.plateHeight : j.spec.plateThickness) / 2, at = from(j.plateAt); return !flat && 2 * half < 30 ? [at - half] : [at - half, at + half]; });
  const stations = [0, under, ...edges, under + main.piece.lengthMm].sort((x, y) => x - y).filter((v, i, all) => i === 0 || v - (all[i - 1] ?? 0) > 0.5);
  // Running positions stand on end under the view, and all stop at one height.
  const running = new Map<number, { readonly x: number; readonly mm: number }[]>();
  for (const t of drawn(pdf).texts) { const value = t.s > 0.999 ? printedMm(t.text, inches) : null, key = Math.round((t.y + t.width) * 5); if (value !== null) running.set(key, [...(running.get(key) ?? []), { x: t.x, mm: value }]); }
  if (![...running.values()].some((row) => row.length === stations.length && row.sort((p, q) => p.x - q.x).every((s, i) => near(s.mm, stations[i] ?? 0, step / 2 + 0.01)))) problems.push(`does not dimension the plates at ${stations.map(size).join(", ")} along the member`);
  if (base) for (const [length, spacing] of [[base.spec.plateLength, base.spec.rodSpacingAlongDepth], [base.spec.plateWidth, base.spec.rodSpacingAcross]] as const) if (!dimensioned(printed, [0, (length - spacing) / 2, (length + spacing) / 2, length], inches)) problems.push(`does not dimension the base plate's holes at ${size(spacing)}`);
  return { check: `Assembly sheet ${a.mark}: labels, pieces, quantities, welds, bolts, rods and the place of each plate, read back from the PDF, with no words printed over`, problems };
}

/** The plan: every member once by its own name, with its assembly mark or as withheld. */
export function checkPlan(plans: readonly Uint8Array[], members: readonly { readonly label: string }[], words: readonly string[]): Check {
  const printed = plans.map((p) => readSheet(p).map((t) => t.text)), problems = plans.flatMap((p, i) => [...lacks(printed[i] ?? [], words), ...unreadable(p)]);
  for (const [label, n] of tally(members, (m) => m.label)) if (printed.reduce((k, texts) => k + texts.filter((t) => t === label).length, 0) < n) problems.push(`does not show "${label}"`);
  return { check: "Plan: every member by its name in the model, with its assembly mark or as withheld, with no words printed over", problems };
}

/** The elevations: every column and beam that stands on a grid line, by name and mark, and the lines and levels themselves. */
export function checkElevations(sheets: readonly { readonly name: string; readonly pdf: Uint8Array }[], grids: FrameRead["grids"], members: readonly { readonly from: readonly number[]; readonly to: readonly number[]; readonly label: string }[], levels: readonly string[], words: readonly string[]): Check {
  const problems: string[] = [], lines = [...grids.x.map((g) => ({ ...g, k: 0, cross: grids.y })), ...grids.y.map((g) => ({ ...g, k: 1, cross: grids.x }))];
  for (const { label, at, k, cross } of lines) {
    const own = members.filter((m) => near(m.from[k] ?? Number.NaN, at, 1) && near(m.to[k] ?? Number.NaN, at, 1)), sheet = sheets.find((s) => s.name === `grid-${label}`);
    if (!sheet) { if (own.length) problems.push(`grid ${label} has no elevation`); continue; }
    const printed = readSheet(sheet.pdf).map((t) => t.text);
    problems.push(...[...lacks(printed, [...words, ...own.map((m) => m.label), ...cross.map((g) => g.label), ...levels]), ...unreadable(sheet.pdf)].map((p) => `grid ${label} ${p}`));
  }
  return { check: "Elevations: every member on each grid line by its name and mark, with the levels and crossing lines, with no words printed over", problems };
}

/** The field connections: one detail of each kind, with its bolts, plate and places, and its number on the plan. */
export function checkFieldSheets(sheets: readonly Uint8Array[], plans: readonly Uint8Array[], e: ExpectedJob, core: FrameCoreResult, words: readonly string[], size: (mm: number) => string, inches: boolean): Check {
  const problems: string[] = [], markOf = (id: string) => core.marks.find((m) => m.ids.includes(id))?.mark ?? "", D = /^D\d+$/, seen = new Map<string, readonly string[]>();
  for (const pdf of sheets) {
    const all = readSheet(pdf).map((t) => t.text), starts = all.flatMap((t, i) => (D.test(t) ? [i] : []));
    problems.push(...lacks(all, words), ...unreadable(pdf));
    for (const [n, i] of starts.entries()) { if (seen.has(all[i] ?? "")) problems.push(`has two details ${all[i]}`); seen.set(all[i] ?? "", all.slice(i + 1, starts[n + 1] ?? all.length)); }
  }
  const kindOf = (j: ExpectedJoint) => `${j.spec.boltRows} x bolt Ø${size(j.spec.boltDiameter)} x ${size(j.spec.boltLength)} ${j.spec.boltGrade}|${markOf(j.plateId)}`, wanted = new Map(tally(e.joints, kindOf)), found = new Map<string, number>();
  for (const [name, texts] of seen) {
    const count = Number(texts.map((t) => /^(\d+) required: /.exec(t)?.[1]).find((v) => v) ?? Number.NaN), key = [...wanted.keys()].find((k) => { const [bolts = "", plate = ""] = k.split("|"); return texts.includes(bolts) && texts.some((t) => t.startsWith(`1 × ${plate}  `)); }), j = e.joints.find((q) => kindOf(q) === key);
    if (!key || !j) { problems.push(`${name} shows bolts or a plate that no joint has`); continue; }
    found.set(key, (found.get(key) ?? 0) + count);
    const { plateWidth, plateHeight, boltLineFromSupport, boltVerticalEdge, boltPitch, boltRows } = j.spec;
    if (!dimensioned(texts, [0, boltLineFromSupport, plateWidth], inches) || !dimensioned(texts, [0, ...Array.from({ length: boltRows }, (_, i) => boltVerticalEdge + i * boltPitch), plateHeight], inches)) problems.push(`${name} does not dimension its bolts from the support and the plate's edges`);
  }
  if (found.size !== wanted.size || [...wanted].some(([k, n]) => found.get(k) !== n)) problems.push("the details do not stand for every joint once");
  const called = plans.flatMap((p) => readSheet(p).map((t) => t.text)).filter((t) => D.test(t));
  if (called.length < e.joints.length || new Set(called).size !== seen.size || called.some((t) => !seen.has(t))) problems.push("the plan does not call out a detail at every joint");
  return { check: "Field connections: one detail for each kind of joint, with its bolts, plate, dimensions and count, called out on the plan", problems };
}

/** A height above the model's zero, signed and with its feet, as the sheets write it. */
const heightText = (mm: number, inches: boolean, size: (v: number) => string): string => { const t = size(Math.abs(mm)); return `${mm < 0 ? "-" : "+"}${!inches || t.includes("'") ? t : `0'-${/^\d+\//.test(t) ? "0 " : ""}${t}`}`; };

/** The anchor rod plan: each base at its grid lines with its plate, rods and height, the rods' sizes and the pattern they are set to. */
export function checkAnchorSheet(sheets: readonly Uint8Array[], e: ExpectedJob, core: FrameCoreResult, grids: FrameRead["grids"], words: readonly string[], size: (mm: number) => string, inches: boolean): Check {
  const check = "Anchor rod plan: every base at its grid lines, with its plate, rods, pattern and height, read back from the PDF";
  if (!e.bases.length) return { check, problems: sheets.length ? ["there is an anchor rod plan and no base in this job"] : [] };
  if (!sheets.length) return { check, problems: ["there is no anchor rod plan"] };
  const pages = sheets.map((pdf) => readSheet(pdf).map((t) => t.text)), printed = pages.flat(), problems = sheets.flatMap((pdf, i) => [...lacks(pages[i] ?? [], words), ...unreadable(pdf)]), follows = (row: readonly (string | null)[]) => printed.some((_, i) => row.every((w, k) => w === null || printed[i + k] === w));
  const on = (list: readonly { readonly label: string; readonly at: number }[], v: number) => list.find((g) => near(g.at, v, 0.5))?.label;
  for (const b of e.bases) {
    const s = b.spec, [x, y, z] = b.plateAt, row = on(grids.y, y), line = on(grids.x, x), mark = core.assemblies.find((a) => a.ids.includes(b.column))?.mark ?? "";
    // Away from the grid the plan gives the column's own place, which is not checked here.
    if (!follows([row && line ? `${row}/${line}` : null, mark, null, `PL${size(s.plateThickness)}x${size(s.plateWidth)} x ${size(s.plateLength)}`, null, heightText(z + s.plateThickness / 2, inches, size)])) problems.push(`does not list the base of ${b.column} at ${row && line ? `${row}/${line}` : "its place"} with its plate and height`);
    for (const [length, spacing] of [[s.plateLength, s.rodSpacingAlongDepth], [s.plateWidth, s.rodSpacingAcross]] as const) if (!dimensioned(printed, [0, (length - spacing) / 2, (length + spacing) / 2, length], inches)) problems.push(`does not dimension the rods of ${b.column} at ${size(spacing)}`);
  }
  for (const [row, n] of tally(e.bases, ({ spec: s, rodLengthMm }) => [size(s.rodDiameter), size(rodLengthMm), size(s.rodProjection), size(s.rodEmbedment), size(s.groutThickness), s.rodGrade].join("|"))) if (printed.reduce((sum, w, i) => sum + (row.split("|").every((v, k) => printed[i + 1 + k] === v) ? Number(w) : 0), 0) !== 4 * n) problems.push(`does not list ${4 * n} rods of ${row.replaceAll("|", ", ")}`);
  for (const list of [grids.x, grids.y]) { const at = list.map((g) => g.at - (list[0]?.at ?? 0)); if (at.length > 1 && !dimensioned(printed, at, inches)) problems.push("does not dimension the grid lines"); }
  // Each pattern mark stands beside its detail, in the table and at its own column.
  if (printed.filter((t) => /^BP\d+$/.test(t)).length < 2 * e.bases.length) problems.push("does not mark the pattern at every column");
  return { check, problems };
}
