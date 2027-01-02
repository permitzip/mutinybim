// SPDX-License-Identifier: Apache-2.0
import { readSheet, type SheetText } from "./checks";
import { sheetTextWidth } from "./core.js";
import { columnStart } from "./sheet-template.js";

/** What a finished sheet prints, read back from its PDF: page by page, the drawing apart from the column kept for the bill of materials and the title block. */
export type Line = readonly [number, number, number, number];
/** Some words, from the foot of their first letter, along (c, s) for `width` and up for `high`. */
export interface Drawn { readonly text: string; readonly x: number; readonly y: number; readonly c: number; readonly s: number; readonly width: number; readonly high: number }

/** Some words as a sheet letters them: in capitals, except a mark, a size, a grade and a unit. */
export const lettered = (words: string): string => words.split(/(\s+|,|\(|\))/).map((w) => (/\d|^(?:x|mm|kg|lb|Gr)$/.test(w) ? w : w.toUpperCase())).join("");
/** A name with a line touching it counts as struck through. A figure may stand right between the ticks of its own dimension. */
const inset = (t: Drawn) => (/[A-Za-z]/.test(t.text) ? -0.1 : 0.15);

/** The largest sheets are printed this much larger than the layout the rules here are written for, by the paper's width in inches. */
const PRINTED = new Map([[36, 1.8], [34, 1.7]]);
const printOf = (width: number): number => PRINTED.get(Math.round(width / 25.4)) ?? 1;

/** The words and lines of a page, in the layout's millimeters. */
export function drawn(pdf: Uint8Array, k = 1): { readonly texts: readonly Drawn[]; readonly lines: readonly Line[]; readonly weights: readonly number[] } {
  const source = Array.from(pdf, (b) => String.fromCharCode(b)).join(""), lines: Line[] = [], weights: number[] = [], texts: Drawn[] = [];
  let pen = 0;
  let first: readonly [number, number] | null = null, at: readonly [number, number] | null = null;
  const point = (x = 0, y = 0): readonly [number, number] => [x / k, y / k], to = ([x, y]: readonly [number, number]) => { if (at) { lines.push([at[0], at[1], x, y]); weights.push(pen); } at = [x, y]; };
  for (const row of source.split("\n")) {
    const bold = /\/F2 1 Tf ([-\d. ]+) Tm/.test(row), item = row.startsWith("BT ") ? readSheet(Uint8Array.from(row, (c) => c.charCodeAt(0)))[0] : undefined;
    if (item?.text.trim()) {
      const m = / Tf ([-\d.]+) ([-\d.]+) /.exec(row), c = Number(m?.[1]), s = Number(m?.[2]), size = Math.hypot(c, s), h = size / k, width = sheetTextWidth(item.text, h, bold);
      texts.push({ text: item.text, x: item.x / k, y: item.y / k, c: c / size, s: s / size, width, high: h * 0.7 });
      continue;
    }
    const n = row.split(" ").map(Number);
    if (/^[\d.]+ w$/.test(row)) pen = (n[0] ?? 0) / k;
    if (row.endsWith(" m")) { at = point(n[0], n[1]); first = at; } else if (row.endsWith(" l")) to(point(n[0], n[1])); else if (row.endsWith(" c")) to(point(n[4], n[5]));
    else if (row.startsWith("h ") && first) to(first);
  }
  return { texts, lines, weights };
}

/** True when a line passes through some words, however they are turned. */
function through([ax, ay, bx, by]: Line, t: Drawn): boolean {
  const along = (x: number, y: number) => (x - t.x) * t.c + (y - t.y) * t.s, up = (x: number, y: number) => (y - t.y) * t.c - (x - t.x) * t.s;
  const INSET = inset(t);
  let from = 0, till = 1;
  for (const [p, q, end] of [[along(ax, ay), along(bx, by), t.width], [up(ax, ay), up(bx, by), t.high]] as const) {
    if (Math.abs(q - p) < 1e-9) { if (p <= INSET || p >= end - INSET) return false; continue; }
    const a = (INSET - p) / (q - p), b = (end - INSET - p) / (q - p);
    from = Math.max(from, Math.min(a, b)); till = Math.min(till, Math.max(a, b));
  }
  return from < till;
}
/** The middle of some words and their length, as lines: enough to find any other words over them. */
const strokes = (t: Drawn): readonly Line[] => [0.15, t.high / 2, t.high - 0.15].map((up) => [t.x - t.s * up, t.y + t.c * up, t.x - t.s * up + t.c * t.width, t.y + t.c * up + t.s * t.width]);

/** Words printed over other words, or with a line through them. */
export function unreadable(pdf: Uint8Array): readonly string[] {
  const { print } = paperSize(pdf);
  return pagesOf(pdf).map((p) => drawn(p, print)).flatMap(({ texts, lines }) => texts.flatMap((t, i) => [
    ...texts.slice(0, i).filter((u) => strokes(u).some((l) => through(l, t)) || strokes(t).some((l) => through(l, u))).map((u) => `prints "${t.text}" over "${u.text}"`),
    ...(lines.some((l) => through(l, t)) ? [`has a line through "${t.text}"`] : []),
  ]));
}

/** Each page's own drawing instructions. */
export function pagesOf(pdf: Uint8Array): readonly Uint8Array[] {
  const source = Array.from(pdf, (b) => String.fromCharCode(b)).join(""), found = [...source.matchAll(/\nstream\n([^]*?)\nendstream/g)].map((m) => Uint8Array.from(m[1] ?? "", (c) => c.charCodeAt(0)));
  return found.length ? found : [pdf];
}
/** The layout's width and height in millimeters, and how much larger it is printed. */
export function paperSize(pdf: Uint8Array): { readonly width: number; readonly height: number; readonly print: number } {
  const m = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(Array.from(pdf.subarray(0, 3000), (b) => String.fromCharCode(b)).join(""));
  const wide = (Number(m?.[1]) * 25.4) / 72, print = printOf(wide);
  return { width: wide / print, height: (Number(m?.[2]) * 25.4) / 72 / print, print };
}
/** The words of the drawing itself with their lengths, in the layout's millimeters, and how much larger it is printed. */
export function drawingOf(pdf: Uint8Array): { readonly texts: readonly Drawn[]; readonly print: number } {
  const { width, print } = paperSize(pdf), start = columnStart(width), first = pagesOf(pdf)[0];
  return { print, texts: first ? drawn(first, print).texts.filter((t) => t.x < start) : [] };
}
/** The words of the drawing itself, without its bill and title block. */
export function drawingWords(pdf: Uint8Array): readonly SheetText[] {
  const { width, print } = paperSize(pdf), start = columnStart(width), first = pagesOf(pdf)[0];
  return first ? drawn(first, print).texts.filter((t) => t.x < start).map((t) => ({ text: t.text, x: t.x, y: t.y, turned: Math.abs(t.s) > 1e-6, end: { x: t.x + t.c * t.width, y: t.y + t.s * t.width } })) : [];
}

export interface PrintedColumn {
  /** Every row of the column from the top down, over all pages: the words that stand on one line, from the left. */
  readonly rows: readonly (readonly string[])[];
  /** All of it as one text, so a sentence is found however its lines were turned. */
  readonly text: string;
  readonly pages: number;
  readonly problems: readonly string[];
}
/** How far the frame stands in from the paper's edge, and how near is on it. */
export const EDGE = 10;
const ON = 0.3;
/** The column at the right: the bill of materials at its top, the title block at its foot, and nothing of the drawing in it. */
export function printedColumn(pdf: Uint8Array, number: string, rev: string): PrintedColumn {
  const { width, height, print } = paperSize(pdf), start = columnStart(width), wide = width - EDGE - start, problems: string[] = [], rows: (readonly string[])[] = [], pages = pagesOf(pdf);
  for (const [i, page] of pages.entries()) {
    const { texts, lines } = drawn(page, print), column = texts.filter((t) => i > 0 || t.x >= start - ON), lineOf = new Map<string, Drawn[]>();
    for (const t of texts) {
      const xs = [t.x, t.x + t.c * t.width, t.x - t.s * t.high, t.x + t.c * t.width - t.s * t.high], ys = [t.y, t.y + t.s * t.width, t.y + t.c * t.high, t.y + t.s * t.width + t.c * t.high];
      if (Math.min(...xs) < start - ON && Math.max(...xs) > start + ON) problems.push(`prints "${t.text}" into the column kept for the bill and the title block`);
      if (Math.min(...xs) < EDGE - ON || Math.max(...xs) > width - EDGE + ON || Math.min(...ys) < EDGE - ON || Math.max(...ys) > height - EDGE + ON) problems.push(`prints "${t.text}" outside its frame`);
    }
    if (lines.some(([ax, , bx]) => Math.min(ax, bx) < start - ON && Math.max(ax, bx) > start + ON)) problems.push("draws a line into the column kept for the bill and the title block");
    // The later pages have more columns of the bill beside the first. Each is read down before the next.
    for (const t of column) { const key = `${Math.max(0, Math.floor((width - EDGE - t.x) / (wide + 4)))}|${(height - t.y).toFixed(2).padStart(8, "0")}`; lineOf.set(key, [...(lineOf.get(key) ?? []), t]); }
    const read = [...lineOf].sort(([p], [q]) => (p < q ? -1 : 1)).map(([, row]) => row.sort((p, q) => p.x - q.x)), foot = read.find((row) => row[0]?.text === number && (row[0]?.y ?? 99) < 20), head = read[0]?.[0];
    if (head?.text !== `BILL OF MATERIALS${i ? ", CONTINUED" : ""}` || head.x < start || head.y < height - 25) problems.push("has no bill of materials at its top right");
    if (!foot || (foot[0]?.x ?? 0) < start || foot.map((t) => t.text).join("|") !== [number, rev || "-", `${i + 1} OF ${pages.length}`].join("|")) problems.push(`has no title block at its bottom right that says ${number}, ${rev ? `revision ${rev}` : "no revision"}`);
    rows.push(...read.map((row) => row.map((t) => t.text)));
  }
  const text = rows.map((r) => r.join(" ")).join(" ");
  for (const s of ["CHECKED BY", "APPROVED BY"]) if (!text.includes(s)) problems.push(`does not say ${s}`);
  // The two answers stand on one row of the title block. Looked for anywhere, a line about bolts that are not checked would pass for them.
  for (const s of ["NOT CHECKED", "NOT APPROVED"]) if (!rows.some((r) => r.includes("NOT CHECKED") && r.includes("NOT APPROVED"))) problems.push(`does not say ${s}`);
  return { rows, text, pages: pages.length, problems };
}
