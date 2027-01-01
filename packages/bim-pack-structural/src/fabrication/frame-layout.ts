// SPDX-License-Identifier: Apache-2.0
import { fineLengthText } from "@permitzip/bim-kernel";
import type { Check } from "./checks";
import { drawn, EDGE, pagesOf, paperSize, type Drawn, type Line } from "./frame-page";
import { columnStart } from "./sheet-template.js";

/**
 * How well a finished sheet uses its room, measured on the PDF itself: where its views are, how large the main one is, and
 * whether the next larger scale would have fitted. White space alone is no fault. A main view that could have been drawn a
 * scale larger in the room it had is. All lengths are the layout's millimeters, before the largest sheets are printed larger.
 */
export interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
export interface SheetLayout {
  readonly kind: string;
  /** Inside the frame, left of the column for the bill, the stamps and the title block, and under the sheet's heading. */
  readonly usable: Box;
  /** Each group of lines and words that stands by itself, largest first. */
  readonly views: readonly Box[];
  readonly main: Box;
  /** The main view's steel alone, without its dimensions. */
  readonly steel: Box;
  readonly scale: string;
  /** The main view's share of the usable width and height, and the share of the usable area that all groups span together. */
  readonly width: number; readonly height: number; readonly spanned: number;
  /** The smallest distance between two views, between two dimension lines one beside the other, and the smallest letters in printed mm. */
  readonly viewGap: number; readonly dimensionGap: number; readonly letters: number;
  readonly outside: readonly string[];
  /** Words that end in dots: something was left out. */
  readonly cut: readonly string[];
  readonly verdict: "fills its room" | "full size" | "the next larger scale does not fit" | "undersized";
}

/** The share of the usable width or height at which a main view of each kind counts as filling its room. Under it, the next scale is tried. */
const FILLS: Readonly<Record<string, number>> = { shop: 0.85, assembly: 0.85, plan: 0.85, elevation: 0.85, field: 0.92, anchor: 0.85 };
/** The scales a view may take, as sizes of a foot in inches, and what the sheets call them. */
const SCALES: readonly (readonly [string, number])[] = [["FULL SIZE", 12], ["6\"", 6], ["3\"", 3], ["1 1/2\"", 1.5], ["1\"", 1], ["3/4\"", 0.75], ["1/2\"", 0.5], ["3/8\"", 0.375], ["1/4\"", 0.25], ["3/16\"", 0.1875], ["1/8\"", 0.125], ["3/32\"", 0.09375], ["1/16\"", 0.0625]];
const RATIOS = [1, 2, 2.5, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 500];
/** Where the heading of a sheet ends, from the top of the paper, and the widest room between lines of one view. */
const HEADING = 30, CELL = 2, REACH = 2, HEAVY = 0.3;
/** The least height of a capital on the printed sheet, mm: 3/32 in on the largest sheets, less on small ones. */
const LETTERS = (print: number) => (print > 1 ? 2.38 : 1.5);

const boxOf = (points: readonly (readonly [number, number])[]): Box => points.reduce<Box>((b, [x, y]) => ({ x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const cornersOf = (t: Drawn): readonly (readonly [number, number])[] => [[0, 0], [t.width, 0], [0, t.high], [t.width, t.high]].map(([a = 0, b = 0]) => [t.x + t.c * a - t.s * b, t.y + t.s * a + t.c * b]);
const over = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);

/** How much larger the next scale is than the printed one: 1 where there is none. */
export function nextLarger(text: string): number {
  const said = text.toUpperCase(), named = SCALES.findIndex(([s]) => said.endsWith(s === "FULL SIZE" ? s : ` ${s} = 1'-0"`)), ratio = Number(/ 1:([\d.]+)$/.exec(said)?.[1]);
  if (ratio) { const i = RATIOS.indexOf(ratio); return i > 0 ? ratio / (RATIOS[i - 1] ?? ratio) : 1; }
  // The two that end alike: 1/2" is also the end of 1 1/2".
  const i = named >= 0 && SCALES[named]?.[0] === "1/2\"" && / \d 1\/2" =/.test(said) ? 3 : named;
  return i > 0 ? (SCALES[i - 1]?.[1] ?? 1) / (SCALES[i]?.[1] ?? 1) : 1;
}
const SCALE = /(?:FULL SIZE| = 1'-0"| 1:[\d.]+)$/i;

/** Lines and words that stand together, found by how near they are and by nothing the drawing code says. */
function groupsOf(lines: readonly Line[], weights: readonly number[], texts: readonly Drawn[]): readonly { readonly box: Box; readonly steel: Box | null; readonly lines: number }[] {
  const at = new Map<string, number>(), parent: number[] = [], find = (i: number): number => { let k = i; while (parent[k] !== k) k = parent[k] ?? k; return k; };
  const items: { readonly points: readonly (readonly [number, number])[]; readonly heavy: boolean; readonly line: boolean; id: number }[] = [];
  const mark = (id: number, x: number, y: number) => {
    const i = Math.floor(x / CELL), j = Math.floor(y / CELL);
    for (let a = -REACH; a <= REACH; a++) for (let b = -REACH; b <= REACH; b++) { const near = at.get(`${i + a}|${j + b}`); if (near !== undefined) parent[find(near)] = find(id); }
    if (!at.has(`${i}|${j}`)) at.set(`${i}|${j}`, id);
  };
  const add = (points: readonly (readonly [number, number])[], walk: readonly Line[], heavy: boolean, line: boolean) => {
    const id = parent.length; parent.push(id); items.push({ points, heavy, line, id });
    for (const [ax, ay, bx, by] of walk) { const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / CELL)); for (let k = 0; k <= n; k++) mark(id, ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n); }
  };
  lines.forEach((l, i) => add([[l[0], l[1]], [l[2], l[3]]], [l], (weights[i] ?? 0) >= HEAVY, true));
  for (const t of texts) add(cornersOf(t), [[t.x, t.y, t.x + t.c * t.width, t.y + t.s * t.width]], false, false);
  const groups = new Map<number, typeof items>();
  for (const it of items) { const k = find(it.id); groups.set(k, [...(groups.get(k) ?? []), it]); }
  const found = [...groups.values()].map((own) => { const heavy = own.filter((q) => q.heavy); return { box: boxOf(own.flatMap((q) => q.points)), steel: heavy.length ? boxOf(heavy.flatMap((q) => q.points)) : null, lines: own.filter((q) => q.line).length }; });
  // A hole inside a plate, or a mark inside a view, belongs to what it stands in.
  for (let i = 0; i < found.length; i++) for (let j = i + 1; j < found.length; j++) {
    const a = found[i], b = found[j];
    if (!a || !b || over(a.box.x0, a.box.x1, b.box.x0, b.box.x1) <= 0 || over(a.box.y0, a.box.y1, b.box.y0, b.box.y1) <= 0) continue;
    const both = (p: Box, q: Box) => boxOf([[p.x0, p.y0], [p.x1, p.y1], [q.x0, q.y0], [q.x1, q.y1]]);
    found[i] = { box: both(a.box, b.box), steel: a.steel && b.steel ? both(a.steel, b.steel) : a.steel ?? b.steel, lines: a.lines + b.lines };
    found.splice(j, 1); i = -1; break;
  }
  return found;
}

/** The smallest distance between two dimension lines that run beside each other: a dimension line is a thin one that ends at a tick and has another. The lines from the steel to it run on past theirs. */
function dimensionGap(lines: readonly Line[], weights: readonly number[]): number {
  const ticks = lines.filter(([ax, ay, bx, by]) => Math.abs(Math.abs(bx - ax) - 1.8) < 0.02 && Math.abs(Math.abs(by - ay) - 1.8) < 0.02).map(([ax, ay, bx, by]) => [(ax + bx) / 2, (ay + by) / 2] as const);
  let least = Infinity;
  for (const across of [true, false]) {
    // Along the way the line runs, and at one place the other way.
    const spots = ticks.map(([x, y]) => (across ? { along: x, at: y } : { along: y, at: x }));
    const flat = lines.flatMap(([ax, ay, bx, by], i) => {
      const [a, b, at, end] = across ? [ax, bx, ay, by] : [ay, by, ax, bx];
      return (weights[i] ?? 1) < 0.2 && Math.abs(at - end) < 0.01 && Math.abs(a - b) > 3 ? [{ at, from: Math.min(a, b), to: Math.max(a, b) }] : [];
    }).filter((l) => { const on = spots.filter((t) => Math.abs(t.at - l.at) < 0.05 && t.along > l.from - 0.1 && t.along < l.to + 0.1); return on.length > 1 && on.some((t) => Math.min(Math.abs(t.along - l.from), Math.abs(t.along - l.to)) < 0.1); });
    flat.forEach((a, i) => { for (const b of flat.slice(i + 1)) if (Math.abs(a.at - b.at) > 0.05 && over(a.from, a.to, b.from, b.to) > 1) least = Math.min(least, Math.abs(a.at - b.at)); });
  }
  return least;
}

export function layoutOf(pdf: Uint8Array, kind: string): SheetLayout {
  const { width, height, print } = paperSize(pdf), right = columnStart(width), page = drawn(pagesOf(pdf)[0] ?? pdf, print), usable = { x0: EDGE, y0: EDGE, x1: right, y1: height - HEADING };
  // Neither the frame nor the column is the drawing.
  const framed = (a: number, b: number, c: number, d: number, lo: number, hi: number) => Math.abs(a - b) < 0.01 && Math.abs(c - d) > 0.5 * height - 40 && [lo, hi].some((v) => Math.abs(a - v) < 0.05);
  const own = page.lines.map((l, i) => ({ l, w: page.weights[i] ?? 0 })).filter(({ l: [ax, ay, bx, by] }) => Math.min(ax, bx) < right - 0.3 && !framed(ax, bx, ay, by, EDGE, right) && !framed(ay, by, ax, bx, EDGE, height - EDGE)), texts = page.texts.filter((t) => t.x < right - 0.3);
  const outside = [...texts.filter((t) => { const b = boxOf(cornersOf(t)); return b.x1 > right - 0.3 || b.x0 < EDGE || b.y0 < EDGE || b.y1 > height - EDGE; }).map((t) => t.text), ...own.filter(({ l: [ax, ay, bx, by] }) => Math.max(ax, bx) > right - 0.3 || Math.min(ax, bx) < EDGE || Math.min(ay, by) < EDGE || Math.max(ay, by) > height - EDGE).map(() => "a line")];
  const heading = texts.reduce<Drawn | null>((best, t) => (SCALE.test(t.text) && (!best || t.high > best.high) ? t : best), null), body = texts.filter((t) => t.y < usable.y1);
  const groups = groupsOf(own.map((q) => q.l), own.map((q) => q.w), body), drawnGroups = groups.filter((g): g is typeof g & { steel: Box } => g.steel !== null && g.lines > 3);
  const wide = (b: Box) => b.x1 - b.x0, tall = (b: Box) => b.y1 - b.y0, long = kind === "assembly" || kind === "shop", size = (b: Box) => (long ? wide(b) : wide(b) * tall(b));
  const main = drawnGroups.reduce((best, g) => (size(g.steel) > size(best.steel) ? g : best), drawnGroups[0] ?? { box: usable, steel: usable, lines: 0 });
  const f = heading ? nextLarger(heading.text) : 1, steel = main.steel, W = wide(usable), H = tall(usable);
  // The field details of one row grow together. On every other sheet the main view alone would.
  const grows = (g: (typeof groups)[number]) => g === main || (kind === "field" && g.steel !== null && g.lines > 3);
  const across = groups.filter((g) => over(g.box.y0, g.box.y1, main.box.y0, main.box.y1) > 1), gaps = 5 * (across.length + 1);
  const need = { w: across.reduce((n, g) => n + wide(g.box) + (grows(g) ? (f - 1) * wide(g.steel ?? g.box) : 0), gaps), h: tall(main.box) + (f - 1) * tall(steel) };
  // What stands over or under the main view keeps its height.
  const others = groups.filter((g) => !across.includes(g)).map((g) => [g.box.y0, g.box.y1] as const).sort((a, b) => a[0] - b[0]);
  let taken = 0, to = -Infinity;
  for (const [a, b] of others) { taken += Math.max(0, b - Math.max(a, to)); to = Math.max(to, b); }
  const share = { width: (kind === "field" ? across.reduce((n, g) => n + wide(g.box), 0) : wide(main.box)) / W, height: tall(main.box) / H };
  const boxes = groups.map((g) => g.box).sort((a, b) => wide(b) * tall(b) - wide(a) * tall(a)), all = boxOf(boxes.flatMap((b) => [[b.x0, b.y0], [b.x1, b.y1]] as const));
  const apart = drawnGroups.flatMap((a, i) => drawnGroups.slice(i + 1).map((b) => Math.hypot(Math.max(0, -over(a.box.x0, a.box.x1, b.box.x0, b.box.x1)), Math.max(0, -over(a.box.y0, a.box.y1, b.box.y0, b.box.y1)))));
  return {
    kind, usable, views: boxes, main: main.box, steel, scale: SCALE.exec(heading?.text ?? "") ? (/(?:FULL SIZE|(?:\d+ )?[\d/]+" = 1'-0"|1:[\d.]+)$/i.exec(heading?.text ?? "")?.[0] ?? "") : "", ...share, spanned: (wide(all) * tall(all)) / (W * H),
    viewGap: Math.min(...apart, Infinity), dimensionGap: dimensionGap(own.map((q) => q.l), own.map((q) => q.w)), letters: Math.min(...texts.map((t) => t.high)) * print, outside, cut: texts.filter((t) => /(…|\.\.\.|\x85)$/.test(t.text)).map((t) => t.text),
    verdict: f === 1 ? "full size" : Math.max(share.width, share.height) >= (FILLS[kind] ?? 0.85) ? "fills its room" : need.w > W || need.h + taken + 5 * (others.length ? 2 : 1) > H ? "the next larger scale does not fit" : "undersized",
  };
}

/** No sheet prints into the room kept for the bill, the stamps and the title block, sets two dimension lines on each other, or has letters too small to read. */
export function checkLayouts(sheets: readonly { readonly kind: string; readonly number: string; readonly pdf: Uint8Array }[]): Check {
  const problems = sheets.flatMap(({ kind, number, pdf }) => {
    const l = layoutOf(pdf, kind), least = LETTERS(paperSize(pdf).print);
    return [...l.outside.map((s) => `${number} draws ${s === "a line" ? s : `"${s}"`} outside its own room`), ...l.cut.map((s) => `${number} cuts off its words at "${s}"`), ...(l.letters < least - 0.01 ? [`${number} has letters ${fineLengthText(l.letters, "metric")} high, under ${fineLengthText(least, "metric")}`] : []), ...(l.dimensionGap < 2.2 ? [`${number} has two dimension lines ${fineLengthText(l.dimensionGap, "metric")} apart`] : [])];
  });
  return { check: "Layout of every sheet: nothing in the room kept for the bill, stamps and title block, no words cut off, no letters too small and no dimension lines on each other, measured on the PDF", problems };
}
