// SPDX-License-Identifier: Apache-2.0
import { near, printedMm, readSheet, rowPlaces, type Check } from "./checks";
import type { FrameCoreAssembly, FrameCoreResult } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import type { ExpectedBase, ExpectedJoint, ExpectedMember } from "./frame-expected";
import type { FrameRead } from "./frame-joints";
import { drawingWords, drawn, lettered, unreadable } from "./frame-page";

/** Checks on the assembly, erection, field connection and anchor rod sheets, read back from the finished PDFs. */
/** Every word that has to be there, each as often as it is asked for. */
function lacks(printed: readonly string[], words: readonly string[]): readonly string[] {
  const left = [...printed];
  return words.map(lettered).flatMap((w) => { const i = left.indexOf(w); if (i < 0) return [`does not print "${w}"`]; left.splice(i, 1); return []; });
}
const tally = <T>(items: readonly T[], key: (t: T) => string): readonly (readonly [string, number])[] => { const m = new Map<string, number>(); for (const t of items) m.set(key(t), (m.get(key(t)) ?? 0) + 1); return [...m]; };

/** True when some figures printed one after another put these positions where they belong, from either end. */
function dimensioned(printed: readonly string[], at: readonly number[], inches: boolean): boolean {
  const end = at.at(-1) ?? 0, back = at.map((v) => end - v).reverse();
  return printed.some((_, i) => Array.from({ length: at.length - 1 }, (_n, k) => printed.slice(i, i + k + 1)).some((row) => row.length && (rowPlaces(row, at, inches) || rowPlaces(row, back, inches))));
}

/** One assembly: its pieces, its welds, and where each plate sits along the member. */
export function checkAssemblySheet(pdf: Uint8Array, a: FrameCoreAssembly, core: FrameCoreResult, main: ExpectedMember, joints: readonly ExpectedJoint[], base: ExpectedBase | undefined, size: (mm: number) => string, inches: boolean): Check {
  const printed = drawingWords(pdf).flatMap((t) => (/^[a-z]\d+(, [a-z]\d+)+$/.test(t.text) ? t.text.split(", ") : [t.text])), markOf = (id: string) => core.marks.find((m) => m.ids.includes(id))?.mark ?? "", step = inches ? 25.4 / 16 : 1, mm = inches ? "" : " mm";
  const own = markOf(main.member.id), foot = base ? markOf(base.plateId) : "", plates = [...tally(joints, (j) => markOf(j.plateId)), ...(base ? [[foot, 1] as const] : [])], welds = tally(joints, (j) => `${size(j.spec.weldSize)}${mm} fillet weld, both sides of the plate to its support (${own} to ${markOf(j.plateId)})`);
  const problems = [...lacks(printed, [`Assembly ${a.mark}`, own, ...plates.map(([m]) => m), ...welds.map(([w, n]) => `${w}${n > 1 ? `, ${n} places` : ""}.`),
    ...(base ? [`${size(base.spec.weldSize)}${mm} fillet weld, all around the column to its base plate (${own} to ${foot}).`] : [])]), ...unreadable(pdf)];
  if (!printed.some((t) => t.endsWith(`. ${a.count} REQUIRED`))) problems.push(`does not say ${a.count} are to be made`);
  // A column's sheet starts at the underside of its base plate.
  const under = base?.spec.plateThickness ?? 0, from = (p: readonly number[]) => p.reduce((n, v, i) => n + (v - (main.member.origin[i] ?? 0)) * (main.member.axes.x[i] ?? 0), 0) - main.startCut + under;
  // A plate seen on its edge and under 30 mm thick is dimensioned to its face nearer the start.
  const edges = joints.flatMap((j) => { const flat = Math.abs(j.axes.up[2] * main.member.axes.x[2]) > 0.5, half = (flat ? j.spec.plateHeight : j.spec.plateThickness) / 2, at = from(j.plateAt); return !flat && 2 * half < 30 ? [at - half] : [at - half, at + half]; });
  const stations = [0, under, ...edges, under + main.piece.lengthMm].sort((x, y) => x - y).filter((v, i, all) => i === 0 || v - (all[i - 1] ?? 0) > 0.5);
  // Running positions stand on end under the view, and all stop at one height.
  const running = new Map<number, { readonly x: number; readonly mm: number }[]>();
  for (const t of drawn(pdf).texts) { const value = t.s > 0.999 ? printedMm(t.text, inches) : null, key = Math.round((t.y + t.width) * 5); if (value !== null) running.set(key, [...(running.get(key) ?? []), { x: t.x, mm: value }]); }
  if (![...running.values()].some((row) => row.length === stations.length && row.sort((p, q) => p.x - q.x).every((s, i) => near(s.mm, stations[i] ?? 0, step / 2 + 0.01)))) problems.push(`does not dimension the plates at ${stations.map(size).join(", ")} along the member`);
  if (base) for (const [length, spacing] of [[base.spec.plateLength, base.spec.rodSpacingAlongDepth], [base.spec.plateWidth, base.spec.rodSpacingAcross]] as const) if (!dimensioned(printed, [0, (length - spacing) / 2, length / 2, (length + spacing) / 2, length], inches)) problems.push(`does not dimension the base plate's holes at ${size(spacing)}`);
  return { check: `Assembly sheet ${a.mark}: labels, pieces, welds and the place of each plate, read back from the PDF, with no words printed over`, problems };
}

/** The plan: every member once by its own name, with its assembly mark or as withheld. */
export function checkPlan(plans: readonly Uint8Array[], members: readonly { readonly label: string; readonly top: number | null; readonly to: readonly number[]; readonly from: readonly number[] }[], size: (mm: number) => string, inches: boolean): Check {
  // A column's top is on the line under its name.
  const printed = plans.map((p) => { const texts = drawingWords(p).map((t) => t.text); return texts.map((t, i) => (texts[i + 1]?.startsWith("T.O. COL ") ? `${t}|${texts[i + 1]}` : t)); }), problems = plans.flatMap((p) => unreadable(p));
  const said = (m: (typeof members)[number]) => (m.top === null ? `${lettered(m.label)}|T.O. COL ${heightText(Math.max(m.from[2] ?? 0, m.to[2] ?? 0), inches, size)}` : `${lettered(m.label)} [${heightText(m.top, inches, size)}]`);
  for (const [label, n] of tally(members, said)) if (printed.reduce((k, texts) => k + texts.filter((t) => t === label).length, 0) < n) problems.push(`does not show "${label.replace("|", ", ")}"`);
  return { check: "Plan: every member by its assembly mark or as withheld, with its section and the top of its steel, with no words printed over", problems };
}

/** The elevations: every column and beam that stands on a grid line, by name and mark, and the lines and levels themselves. */
export function checkElevations(sheets: readonly { readonly name: string; readonly pdf: Uint8Array }[], grids: FrameRead["grids"], members: readonly { readonly from: readonly number[]; readonly to: readonly number[]; readonly label: string; readonly top: number | null }[], levels: readonly string[], size: (mm: number) => string, inches: boolean): Check {
  const problems: string[] = [], lines = [...grids.x.map((g) => ({ ...g, k: 0, cross: grids.y })), ...grids.y.map((g) => ({ ...g, k: 1, cross: grids.x }))];
  for (const { label, at, k, cross } of lines) {
    const own = members.filter((m) => near(m.from[k] ?? Number.NaN, at, 1) && near(m.to[k] ?? Number.NaN, at, 1)), drawn = sheets.filter((s) => s.name.replace(/-\d+-of-\d+$/, "") === `grid-${label}`);
    if (!drawn.length) { if (own.length) problems.push(`grid ${label} has no elevation`); continue; }
    const printed = drawn.flatMap((s) => drawingWords(s.pdf).map((t) => t.text));
    problems.push(...[...lacks(printed, [...own.map((m) => (m.top === null ? m.label : `${m.label}, T.O.S. ${heightText(m.top, inches, size)}`)), ...cross.map((g) => g.label)]), ...levels.filter((l) => !printed.some((t) => t.split(" / ").includes(lettered(l)))).map((l) => `does not show the level ${l}`), ...drawn.flatMap((s) => unreadable(s.pdf))].map((p) => `grid ${label} ${p}`));
  }
  return { check: "Elevations: every member on each grid line by its name and mark, with the levels and crossing lines, with no words printed over", problems };
}

/** The field connections: one detail of each kind, with its bolts, plate and places, and its number on the plan. */
export function checkFieldSheets(sheets: readonly Uint8Array[], plans: readonly Uint8Array[], e: ExpectedJob, core: FrameCoreResult, size: (mm: number) => string, inches: boolean): Check {
  const problems: string[] = [], markOf = (id: string) => core.marks.find((m) => m.ids.includes(id))?.mark ?? "", D = /^D\d+$/, seen = new Map<string, readonly string[]>();
  for (const pdf of sheets) {
    const all = drawingWords(pdf).map((t) => t.text), starts = all.flatMap((t, i) => (D.test(t) ? [i] : []));
    problems.push(...unreadable(pdf));
    for (const [n, i] of starts.entries()) { if (seen.has(all[i] ?? "")) problems.push(`has two details ${all[i]}`); seen.set(all[i] ?? "", all.slice(i + 1, starts[n + 1] ?? all.length)); }
  }
  const kindOf = (j: ExpectedJoint) => `${j.spec.boltRows} x BOLT Ø${size(j.spec.boltDiameter)} x ${size(j.spec.boltLength)} ${j.spec.boltGrade}|${markOf(j.plateId)}`, wanted = new Map(tally(e.joints, kindOf)), found = new Map<string, number>();
  for (const [name, texts] of seen) {
    const count = Number(texts.map((t) => /^(\d+) REQUIRED: /.exec(t)?.[1]).find((v) => v) ?? Number.NaN), key = [...wanted.keys()].find((k) => { const [bolts = "", plate = ""] = k.split("|"); return texts.includes(bolts) && texts.some((t) => t.startsWith(`1 × ${plate}  `)); }), j = e.joints.find((q) => kindOf(q) === key);
    if (!key || !j) { problems.push(`${name} shows bolts or a plate that no joint has`); continue; }
    found.set(key, (found.get(key) ?? 0) + count);
    const { plateWidth, plateHeight, boltLineFromSupport, boltVerticalEdge, boltPitch, boltRows } = j.spec;
    if (!dimensioned(texts, [0, boltLineFromSupport, plateWidth], inches) || !dimensioned(texts, [0, ...Array.from({ length: boltRows }, (_, i) => boltVerticalEdge + i * boltPitch), plateHeight], inches)) problems.push(`${name} does not dimension its bolts from the support and the plate's edges`);
  }
  if (found.size !== wanted.size || [...wanted].some(([k, n]) => found.get(k) !== n)) problems.push("the details do not stand for every joint once");
  const called = plans.flatMap((p) => drawingWords(p).map((t) => t.text)).filter((t) => D.test(t));
  if (called.length < e.joints.length || new Set(called).size !== seen.size || called.some((t) => !seen.has(t))) problems.push("the plan does not call out a detail at every joint");
  return { check: "Field connections: one detail for each kind of joint, with its bolts, plate, dimensions and count, called out on the plan", problems };
}

/** A height above the model's zero, signed and with its feet, as the sheets write it. */
export const heightText = (mm: number, inches: boolean, size: (v: number) => string): string => { const t = size(inches ? Math.abs(mm) : Math.round(Math.abs(mm))); return `${mm < 0 ? "-" : "+"}${!inches || t.includes("'") ? t : `0'-${/^\d+\//.test(t) ? "0 " : ""}${t}`}`; };

/** The anchor rod plan: each base at its grid lines with its plate, rods and height, the rods' sizes and the pattern they are set to. */
export function checkAnchorSheet(sheets: readonly Uint8Array[], e: ExpectedJob, core: FrameCoreResult, grids: FrameRead["grids"], size: (mm: number) => string, across: (mm: number) => string, inches: boolean): Check {
  const check = "Anchor rod plan: every base at its grid lines, with its plate, rods, pattern and height, read back from the PDF";
  if (!e.bases.length) return { check, problems: sheets.length ? ["there is an anchor rod plan and no base in this job"] : [] };
  if (!sheets.length) return { check, problems: ["there is no anchor rod plan"] };
  const printed = sheets.flatMap((pdf) => readSheet(pdf).map((t) => t.text)), problems = sheets.flatMap((pdf) => unreadable(pdf)), follows = (row: readonly (string | null)[]) => printed.some((_, i) => row.every((w, k) => w === null || printed[i + k] === w));
  const on = (list: readonly { readonly label: string; readonly at: number }[], v: number) => list.find((g) => near(g.at, v, 0.5))?.label;
  for (const [top, n] of tally(e.bases, (b) => `T.O. PL ${heightText(b.plateAt[2] + b.spec.plateThickness / 2, inches, size)}`)) if (printed.filter((t) => t === top).length !== n) problems.push(`does not give the top of ${n} plates as ${top}`);
  for (const b of e.bases) {
    const s = b.spec, [x, y, z] = b.plateAt, row = on(grids.y, y), line = on(grids.x, x), mark = core.assemblies.find((a) => a.ids.includes(b.column))?.mark ?? "";
    // Away from the grid the plan gives the column's own place, which is not checked here.
    if (!follows([row && line ? `${row}/${line}` : null, mark, null, `PL${across(s.plateThickness)}x${across(s.plateWidth)} x ${across(s.plateLength)}`, null, heightText(z + s.plateThickness / 2, inches, size)])) problems.push(`does not list the base of ${b.column} at ${row && line ? `${row}/${line}` : "its place"} with its plate and height`);
    for (const [length, spacing] of [[s.plateLength, s.rodSpacingAlongDepth], [s.plateWidth, s.rodSpacingAcross]] as const) if (!dimensioned(printed, [0, (length - spacing) / 2, length / 2, (length + spacing) / 2, length], inches)) problems.push(`does not dimension the rods of ${b.column} at ${size(spacing)}`);
  }
  for (const [row, n] of tally(e.bases, ({ spec: s, rodLengthMm }) => [size(s.rodDiameter), size(rodLengthMm), size(s.rodProjection), size(s.rodEmbedment), size(s.groutThickness), s.rodGrade].join("|"))) if (printed.reduce((sum, w, i) => sum + (row.split("|").every((v, k) => printed[i + 1 + k] === v) ? Number(w) : 0), 0) !== 4 * n) problems.push(`does not list ${4 * n} rods of ${row.replaceAll("|", ", ")}`);
  // Each sheet dimensions the grid lines between the bases it lists.
  for (const pdf of sheets) {
    const words = readSheet(pdf).map((t) => t.text);
    for (const [list, k] of [[grids.x, 0], [grids.y, 1]] as const) {
      const own = e.bases.filter((b) => { const row = on(grids.y, b.plateAt[1]), line = on(grids.x, b.plateAt[0]); return row !== undefined && line !== undefined && words.includes(`${row}/${line}`); }).map((b) => b.plateAt[k]);
      const at = (sheets.length > 1 ? list.filter((g) => g.at > Math.min(...own) - 1 && g.at < Math.max(...own) + 1) : list).map((g, _i, all) => g.at - (all[0]?.at ?? 0));
      if (at.length > 1 && !dimensioned(words, at, inches)) problems.push("does not dimension the grid lines");
    }
  }
  // Each pattern mark stands beside its detail, in the table and at its own column.
  if (printed.filter((t) => /^BP\d+$/.test(t)).length < 2 * e.bases.length) problems.push("does not mark the pattern at every column");
  return { check, problems };
}
