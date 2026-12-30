// SPDX-License-Identifier: Apache-2.0
import { near, printedMm, readSheet, type Check } from "./checks";
import { sheetTextWidth, type FrameCoreAssembly, type FrameCoreResult } from "./core.js";
import type { ExpectedJoint, ExpectedMember } from "./frame-expected";

/** Checks on the assembly sheets and the plan, read back from the finished PDFs. */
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

/** One assembly: its pieces with their quantities, its welds and field bolts, and where each plate sits along the member. */
export function checkAssemblySheet(pdf: Uint8Array, a: FrameCoreAssembly, core: FrameCoreResult, main: ExpectedMember, joints: readonly ExpectedJoint[], words: readonly string[], size: (mm: number) => string, inches: boolean): Check {
  const items = readSheet(pdf), printed = items.map((t) => t.text), markOf = (id: string) => core.marks.find((m) => m.ids.includes(id))?.mark ?? "", step = inches ? 25.4 / 16 : 1, mm = inches ? "" : " mm";
  const own = markOf(main.member.id), plates = tally(joints, (j) => markOf(j.plateId)), welds = tally(joints, (j) => `${size(j.spec.weldSize)}${mm} fillet weld, both sides of the plate to its support (${own} to ${markOf(j.plateId)})`);
  const bolts = tally(joints.flatMap((j) => j.beamHoles.map(() => j)), (j) => `bolt Ø${size(j.spec.boltDiameter)} x ${size(j.spec.boltLength)} ${j.spec.boltGrade}`);
  const problems = [...lacks(printed, [...words, `Assembly ${a.mark}`, own, ...plates.map(([m]) => m), ...welds.map(([w, n]) => `${w}${n > 1 ? `, ${n} places` : ""}.`), ...bolts.map(([b, n]) => `${n} x ${b}`)]), ...unreadable(pdf)];
  if (!printed.some((t) => t.startsWith("Part list") && t.endsWith(` per assembly; ${a.count} off`))) problems.push(`does not say ${a.count} are to be made`);
  // The row of the part list that starts with each mark says how many there are.
  for (const [mark, n] of [[own, 1] as const, ...plates]) if (!items.some((t) => t.text === mark && items.some((q) => q.text === String(n) && near(q.y, t.y, 0.01) && q.x > t.x && q.x - t.x < 45))) problems.push(`does not list ${n} of ${mark}`);
  const from = (p: readonly number[]) => p.reduce((n, v, i) => n + (v - (main.member.origin[i] ?? 0)) * (main.member.axes.x[i] ?? 0), 0) - main.startCut;
  // A plate seen on its edge and under 30 mm thick is dimensioned to its face nearer the start.
  const edges = joints.flatMap((j) => { const flat = Math.abs(j.axes.up[2] * main.member.axes.x[2]) > 0.5, half = (flat ? j.spec.plateHeight : j.spec.plateThickness) / 2, at = from(j.plateAt); return !flat && 2 * half < 30 ? [at - half] : [at - half, at + half]; });
  const stations = [0, ...edges, main.piece.lengthMm].sort((x, y) => x - y).filter((v, i, all) => i === 0 || v - (all[i - 1] ?? 0) > 0.5);
  // Running positions stand on end under the view, and all stop at one height.
  const running = new Map<number, { readonly x: number; readonly mm: number }[]>();
  for (const t of drawn(pdf).texts) { const value = t.s > 0.999 ? printedMm(t.text, inches) : null, key = Math.round((t.y + t.width) * 5); if (value !== null) running.set(key, [...(running.get(key) ?? []), { x: t.x, mm: value }]); }
  if (![...running.values()].some((row) => row.length === stations.length && row.sort((p, q) => p.x - q.x).every((s, i) => near(s.mm, stations[i] ?? 0, step / 2 + 0.01)))) problems.push(`does not dimension the plates at ${stations.map(size).join(", ")} along the member`);
  return { check: `Assembly sheet ${a.mark}: labels, pieces, quantities, welds, bolts and the place of each plate, read back from the PDF, with no words printed over`, problems };
}

/** The plan: every member once by its own name, with its assembly mark or as withheld. */
export function checkPlan(plans: readonly Uint8Array[], members: readonly { readonly label: string }[], words: readonly string[]): Check {
  const printed = plans.map((p) => readSheet(p).map((t) => t.text)), problems = plans.flatMap((p, i) => [...lacks(printed[i] ?? [], words), ...unreadable(p)]);
  for (const [label, n] of tally(members, (m) => m.label)) if (printed.reduce((k, texts) => k + texts.filter((t) => t === label).length, 0) < n) problems.push(`does not show "${label}"`);
  return { check: "Plan: every member by its name in the model, with its provisional assembly mark or as withheld, with no words printed over", problems };
}
