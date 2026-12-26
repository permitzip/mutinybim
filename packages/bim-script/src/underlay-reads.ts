import {
  allUnderlays,
  lengthText,
  resolveUnderlayFrame,
  underlayPointToModel3d,
  unitSystemOf,
  type DrawingUnderlay,
  type ModelState,
  type UnderlayVectorData,
} from "@permitzip/bim-kernel";
import { measure, type Measure } from "@permitzip/bim-units";
import { ScriptRunError } from "./context";
import type { PlanPoint } from "./kit-building";

/**
 * Reads from a linked drawing's stored vectors (`documents.linkCad`, or a
 * vector PDF or CAD file linked in the editor). They only read: they place
 * nothing and change nothing. Positions come back in model millimetres
 * through the drawing's own calibration and placement.
 */

/** A calibrated vector drawing on a level, and how its source points land in the model. */
export interface PlanUnderlay {
  readonly underlay: DrawingUnderlay;
  readonly vectors: UnderlayVectorData;
  readonly levelId: string;
  /** `"pdf-point"` for a vector PDF, the CAD drawing unit otherwise. */
  readonly sourceUnit: string;
  /** A source point (PDF points or CAD units) in model millimetres. */
  readonly toModel: (x: number, y: number) => { readonly x: number; readonly y: number };
  /** Whether a source layer index is one of the layers asked for (every layer when none were). */
  readonly onLayer: (layerIndex: number) => boolean;
  readonly layerName: (layerIndex: number) => string;
  /** A model length in the model's display units, for messages. */
  readonly length: (mm: number) => string;
}

/** Finds a linked drawing by id or name and checks that it is a calibrated vector drawing on a level. */
export function planUnderlay(model: ModelState, ref: string, layers: readonly string[] | undefined, helper: string): PlanUnderlay {
  const want = ref.trim().toLowerCase();
  const linked = allUnderlays(model.elements);
  // An exact id wins over a drawing whose source name happens to equal it.
  const u = linked.find((d) => d.id === ref) ?? linked.find((d) => d.source.name.trim().toLowerCase() === want);
  if (!u) throw new ScriptRunError(`${helper}: no linked drawing is called "${ref}". documents.underlays(ctx) lists them; link one with documents.linkCad.`);
  if (u.source.format === "image" || !u.vectors) {
    throw new ScriptRunError(`${helper}: "${u.source.name}" is a picture, not linework. Link the vector PDF or the CAD file instead.`);
  }
  if (!u.calibration) {
    throw new ScriptRunError(`${helper}: "${u.source.name}" has no scale yet. Calibrate it, or link it with a paperScale, before reading positions from it.`);
  }
  if (u.placement && u.placement.kind !== "level") {
    throw new ScriptRunError(`${helper}: "${u.source.name}" is placed on a ${u.placement.kind.replace("_", " ")}, not a level. Read plans from a drawing linked onto a level.`);
  }
  const frame = resolveUnderlayFrame(model.elements, u);
  const levelId = u.placement?.levelId ?? u.levelId;
  if (!frame || model.elements[levelId]?.kind !== "level") {
    throw new ScriptRunError(`${helper}: the level "${u.source.name}" sits on is not in this script's reads. Add levels: true to the script's reads.`);
  }
  const vectors = u.vectors;
  const names = vectors.layers.map((l) => l.name);
  let wanted: ReadonlySet<number> | null = null;
  if (layers && layers.length > 0) {
    const idx = new Set<number>();
    for (const name of layers) {
      const key = name.trim().toLowerCase();
      const hits = names.flatMap((n, i) => (n.trim().toLowerCase() === key ? [i] : []));
      if (hits.length === 0) throw new ScriptRunError(`${helper}: "${u.source.name}" has no layer "${name}". Its layers are ${names.map((n) => `"${n}"`).join(", ")}.`);
      for (const i of hits) idx.add(i);
    }
    wanted = idx;
  }
  const cal = u.calibration;
  const units = unitSystemOf(model);
  return {
    underlay: u,
    vectors,
    levelId,
    sourceUnit: u.source.format === "pdf" ? "pdf-point" : (vectors.cadUnit ?? "drawing unit"),
    toModel: (x, y) => {
      const p = underlayPointToModel3d(frame, cal, { x, y });
      return { x: Math.round(p.x * 10) / 10 + 0, y: Math.round(p.y * 10) / 10 + 0 };
    },
    onLayer: (i) => wanted === null || wanted.has(i),
    layerName: (i) => names[i] ?? String(i),
    length: (mm) => lengthText(mm, units),
  };
}

export interface ReadDrawingTagsSpec {
  /**
   * Tag prefixes to read, as drawn before the number: `["WC", "LAV", "SK"]`
   * reads `WC-1`, `LAV 2` and `SK1`. Letters only.
   */
  readonly prefixes: readonly string[];
  /** Read text on these layers only (layer names as `documents.underlays` lists them). Default: every layer. */
  readonly layers?: readonly string[];
}

export interface DrawingTag {
  /** The tag as `PREFIX-NUMBER`, upper case: `"WC-1"`. */
  readonly mark: string;
  readonly prefix: string;
  /** The text exactly as the drawing holds it. */
  readonly text: string;
  /** Where the tag's text is anchored, in the model, on the drawing's level. */
  readonly at: PlanPoint;
  /** Where that position came from. Only the tag's own text so far: no fixture symbol was looked for. */
  readonly locatedBy: "tag_text";
  /** The text anchor in the drawing's own units (`sourceUnit` on the read). */
  readonly source: { readonly x: number; readonly y: number };
  readonly layer: string;
}

export interface DrawingTagRead {
  readonly underlayId: string;
  readonly underlayName: string;
  /** The level the drawing is on: place what the tags name there. */
  readonly levelId: string;
  readonly sourceUnit: string;
  /** Every tag read, sorted by mark, then left to right, then bottom to top. */
  readonly tags: readonly DrawingTag[];
  /** How many times each mark appears on the drawing. */
  readonly counts: readonly { readonly mark: string; readonly count: number }[];
  /** What was seen but not read, in plain words. */
  readonly notes: readonly string[];
}

const TAG_LIKE = /^([A-Z]{1,6})-(\d{1,4}[A-Z]?)$/;

function markOrder(a: string, b: string): number {
  const [pa = "", na = ""] = a.split("-");
  const [pb = "", nb = ""] = b.split("-");
  if (pa !== pb) return pa < pb ? -1 : 1;
  const d = parseInt(na, 10) - parseInt(nb, 10);
  if (d !== 0) return d;
  return na < nb ? -1 : na > nb ? 1 : 0;
}

/** Reads tags such as `WC-1` or `LAV-2` from a linked drawing's text, each with where it sits in the model. */
export function readDrawingTags(model: ModelState, ref: string, spec: ReadDrawingTagsSpec): DrawingTagRead {
  const helper = "documents.readDrawingTags";
  const prefixes = [...new Set(spec.prefixes.map((p) => p.trim().toUpperCase()))];
  if (prefixes.length === 0) throw new ScriptRunError(`${helper}: give the tag prefixes to read, for example prefixes: ["WC", "LAV", "SK"].`);
  const bad = prefixes.find((p) => !/^[A-Z]{1,6}$/.test(p));
  if (bad !== undefined) throw new ScriptRunError(`${helper}: "${bad}" is not a tag prefix. Give the letters before the number, one to six of them ("WC", not "WC-").`);
  const plan = planUnderlay(model, ref, spec.layers, helper);
  const asked = new RegExp(`^(${prefixes.join("|")})[- ]?(\\d{1,4}[A-Z]?)$`);
  const tags: DrawingTag[] = [];
  const unasked = new Map<string, string[]>();
  for (const t of plan.vectors.texts ?? []) {
    if (!plan.onLayer(t.layerIndex)) continue;
    const text = t.text.trim().replace(/\s+/g, " ").toUpperCase();
    const [, hitPrefix, hitNumber] = asked.exec(text) ?? [];
    if (hitPrefix && hitNumber) {
      const p = plan.toModel(t.x, t.y);
      tags.push({
        mark: `${hitPrefix}-${hitNumber}`,
        prefix: hitPrefix,
        text: t.text,
        at: { x: measure("length", p.x, "mm"), y: measure("length", p.y, "mm") },
        locatedBy: "tag_text",
        source: { x: t.x, y: t.y },
        layer: plan.layerName(t.layerIndex),
      });
      continue;
    }
    const like = TAG_LIKE.exec(text);
    const likePrefix = like?.[1];
    if (likePrefix) unasked.set(likePrefix, [...(unasked.get(likePrefix) ?? []), text]);
  }
  tags.sort((a, b) => markOrder(a.mark, b.mark) || a.source.x - b.source.x || a.source.y - b.source.y);
  const counts = new Map<string, number>();
  for (const t of tags) counts.set(t.mark, (counts.get(t.mark) ?? 0) + 1);
  const name = plan.underlay.source.name;
  const notes: string[] = [];
  for (const p of prefixes) {
    if (!tags.some((t) => t.prefix === p)) notes.push(`No ${p} tags were read on "${name}". Check the prefix as drawn, or the layers read.`);
  }
  for (const [p, texts] of [...unasked].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const seen = [...new Set(texts)].sort(markOrder);
    const one = texts.length === 1;
    notes.push(`${texts.length} tag${one ? "" : "s"} with the prefix ${p} (${seen.slice(0, 3).join(", ")}${seen.length > 3 ? ", ..." : ""}) ${one ? "was" : "were"} not read. Add "${p}" to prefixes to read ${one ? "it" : "them"}.`);
  }
  return {
    underlayId: plan.underlay.id,
    underlayName: name,
    levelId: plan.levelId,
    sourceUnit: plan.sourceUnit,
    tags,
    counts: [...counts].sort(([a], [b]) => markOrder(a, b)).map(([mark, count]) => ({ mark, count })),
    notes,
  };
}

export interface ReadFixtureSymbolsSpec {
  /** Read linework on these layers only (the fixture layer, say). Default: every layer. */
  readonly layers?: readonly string[];
}

export interface FixtureSymbol {
  /** A sink: an outline holding one to three drain circles. A locker bank: an outline split into three or more equal leaves, with no drain. */
  readonly kind: "sink" | "locker_bank" | "water_closet" | "lavatory" | "shower" | "floor_drain";
  /** The outline's centre in the model, on the drawing's level. */
  readonly at: PlanPoint;
  /**
   * The outline's long side, counter-clockwise from the model's x axis, 0 to 180 degrees. It says nothing of which
   * way the fixture faces, and a part type's long side may be its local y: see `backDeg` for a water closet.
   */
  readonly rotationDeg: number;
  /**
   * A water closet only: the way from its bowl to its tank (the fixture's back), counter-clockwise from the model's
   * x axis, 0 to 360 degrees. A starter part type keeps its back on local +y, so place it at `backDeg - 90`.
   */
  readonly backDeg?: number;
  /** Along the long side. */
  readonly width: Measure;
  /** Across it. */
  readonly depth: Measure;
  /** A sink's bowls: one per drain circle. */
  readonly bowls?: number;
  /** A locker bank's leaves. */
  readonly leaves?: number;
  /** What in the linework made it this kind, in plain words. */
  readonly evidence: string;
}

export interface FixtureSymbolRead {
  readonly underlayId: string;
  readonly underlayName: string;
  readonly levelId: string;
  readonly sourceUnit: string;
  /** Every symbol read, left to right, then bottom to top. */
  readonly symbols: readonly FixtureSymbol[];
  /** Outlines seen but not read as a known symbol, in plain words. Nothing is guessed. */
  readonly notes: readonly string[];
}

interface Seg {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

/** Outline sizes read as one symbol, in model mm. A room or a wall run is larger; a drain or a tap is smaller. */
const LONG_MM: readonly [number, number] = [300, 6000];
const SHORT_MM: readonly [number, number] = [250, 1200];
/** Drain circle radius, model mm. */
const DRAIN_MM: readonly [number, number] = [15, 75];

/** The item at `i`, which the caller has already bounded; a slip throws instead of reading undefined. */
function itemAt<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new RangeError(`No item at ${i} of ${list.length}.`);
  return item;
}

const segLen = (s: Seg) => Math.hypot(s.bx - s.ax, s.by - s.ay);

/** A run of at least eight connected segments that closes on itself, every point on one circle. */
function circleOf(chain: readonly Seg[], tol: number): { cx: number; cy: number; r: number } | null {
  if (chain.length < 8) return null;
  const first = itemAt(chain, 0);
  const last = itemAt(chain, chain.length - 1);
  if (Math.hypot(last.bx - first.ax, last.by - first.ay) > tol) return null;
  let cx = 0;
  let cy = 0;
  for (const s of chain) {
    cx += s.ax;
    cy += s.ay;
  }
  cx /= chain.length;
  cy /= chain.length;
  const r = chain.reduce((sum, s) => sum + Math.hypot(s.ax - cx, s.ay - cy), 0) / chain.length;
  if (!(r > 0)) return null;
  for (const s of chain) {
    if (Math.abs(Math.hypot(s.ax - cx, s.ay - cy) - r) > Math.max(0.03 * r, tol)) return null;
    if (segLen(s) > 0.8 * r) return null;
  }
  return { cx, cy, r };
}

/** Merge collinear lines that touch or overlap into one. */
function mergeCollinear(lines: readonly Seg[], tol: number): Seg[] {
  const out: Seg[] = [];
  const used = new Array<boolean>(lines.length).fill(false);
  for (let i = 0; i < lines.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const l0 = itemAt(lines, i);
    const d0 = segLen(l0) || 1;
    let ux = (l0.bx - l0.ax) / d0;
    let uy = (l0.by - l0.ay) / d0;
    if (ux < -1e-9 || (Math.abs(ux) <= 1e-9 && uy < 0)) {
      ux = -ux;
      uy = -uy;
    }
    const along = (x: number, y: number) => (x - l0.ax) * ux + (y - l0.ay) * uy;
    const off = (x: number, y: number) => -(x - l0.ax) * uy + (y - l0.ay) * ux;
    let lo = Math.min(along(l0.ax, l0.ay), along(l0.bx, l0.by));
    let hi = Math.max(along(l0.ax, l0.ay), along(l0.bx, l0.by));
    let grew = true;
    while (grew) {
      grew = false;
      for (let j = 0; j < lines.length; j++) {
        if (used[j]) continue;
        const l = itemAt(lines, j);
        if (Math.abs(off(l.ax, l.ay)) > tol || Math.abs(off(l.bx, l.by)) > tol) continue;
        const a = along(l.ax, l.ay);
        const b = along(l.bx, l.by);
        if (Math.min(a, b) > hi + tol || Math.max(a, b) < lo - tol) continue;
        lo = Math.min(lo, a, b);
        hi = Math.max(hi, a, b);
        used[j] = true;
        grew = true;
      }
    }
    out.push({ ax: l0.ax + lo * ux, ay: l0.ay + lo * uy, bx: l0.ax + hi * ux, by: l0.ay + hi * uy });
  }
  return out;
}

/**
 * The lines, plus each line's spans between the ends of other lines that meet it. A fixture drawn against a longer
 * wall line on the same layer keeps its own back edge: the span between its two corners. Spans longer than
 * `maxSpan` are left out, as no outline read uses them.
 */
function withJunctionSpans(lines: readonly Seg[], tol: number, maxSpan: number): Seg[] {
  const cell = Math.max(tol, 50);
  const endsNear = endIndex(lines, cell);
  const out: Seg[] = [...lines];
  lines.forEach((l, k) => {
    const len = segLen(l);
    if (len <= tol) return;
    const ux = (l.bx - l.ax) / len;
    const uy = (l.by - l.ay) / len;
    const stops = new Set<number>();
    // Other lines' ends lying on this line, strictly between its own ends. Look along it a grid cell at a time.
    const steps = Math.ceil(len / cell);
    const candidates = new Set<number>();
    for (let t = 0; t <= steps; t++) for (const c of endsNear(l.ax + (ux * len * t) / steps, l.ay + (uy * len * t) / steps)) candidates.add(c);
    for (const c of candidates) {
      if (c === k) continue;
      const o = itemAt(lines, c);
      for (const [x, y] of [[o.ax, o.ay], [o.bx, o.by]] as const) {
        const along = (x - l.ax) * ux + (y - l.ay) * uy;
        const off = -(x - l.ax) * uy + (y - l.ay) * ux;
        if (Math.abs(off) <= tol && along > tol && along < len - tol) stops.add(Math.round(along * 1000) / 1000);
      }
    }
    if (stops.size === 0) return;
    const at = [0, ...[...stops].sort((a, b) => a - b), len];
    for (let p = 0; p < at.length; p++) {
      for (let q = p + 1; q < at.length; q++) {
        const from = itemAt(at, p);
        const to = itemAt(at, q);
        if ((p === 0 && q === at.length - 1) || to - from <= tol) continue;
        if (to - from > maxSpan + tol) break;
        out.push({ ax: l.ax + ux * from, ay: l.ay + uy * from, bx: l.ax + ux * to, by: l.ay + uy * to });
      }
    }
  });
  return out;
}

interface Outline {
  readonly cx: number;
  readonly cy: number;
  /** Unit vector along the long side. */
  readonly ux: number;
  readonly uy: number;
  readonly long: number;
  readonly short: number;
  readonly sides: readonly number[];
}

/** Line ends bucketed on a grid, so the lines meeting a point are found without scanning every line. */
function endIndex(lines: readonly Seg[], cellSize: number): (x: number, y: number) => readonly number[] {
  const cell = Math.max(cellSize, 1e-6);
  const key = (gx: number, gy: number) => `${gx},${gy}`;
  const grid = new Map<string, number[]>();
  lines.forEach((l, k) => {
    for (const [x, y] of [[l.ax, l.ay], [l.bx, l.by]] as const) {
      const id = key(Math.floor(x / cell), Math.floor(y / cell));
      const list = grid.get(id);
      if (list) list.push(k);
      else grid.set(id, [k]);
    }
  });
  return (x, y) => {
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    const out = new Set<number>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const k of grid.get(key(gx + dx, gy + dy)) ?? []) out.add(k);
    return [...out];
  };
}

/**
 * Rectangles: two parallel lines with the same extent, joined at both ends by lines across. Only sides from
 * `minSide` to `maxSide` are tried, each line is paired only with lines of about its own length, and the lines
 * across are looked up by their ends rather than by scanning every line.
 */
function rectangles(lines: readonly Seg[], tol: number, minSide: number, maxSide: number): Outline[] {
  const found: Outline[] = [];
  const near = (x: number, y: number, px: number, py: number) => Math.hypot(x - px, y - py) <= tol;
  const joins = (k: number, p: readonly [number, number], q: readonly [number, number]) => {
    const l = itemAt(lines, k);
    return (near(l.ax, l.ay, p[0], p[1]) && near(l.bx, l.by, q[0], q[1])) || (near(l.ax, l.ay, q[0], q[1]) && near(l.bx, l.by, p[0], p[1]));
  };
  const endsNear = endIndex(lines, tol);
  const joining = (i: number, j: number, p: readonly [number, number], q: readonly [number, number]) =>
    endsNear(p[0], p[1]).filter((k) => k !== i && k !== j && joins(k, p, q)).sort((x, y) => x - y)[0] ?? -1;
  const byLength = lines
    .map((l, k) => ({ k, len: segLen(l) }))
    .filter((e) => e.len > tol && e.len >= minSide - tol && e.len <= maxSide + tol)
    .sort((x, y) => x.len - y.len || x.k - y.k);
  const seen = new Set<string>();
  for (let m = 0; m < byLength.length; m++) {
    const { k: i, len: la } = itemAt(byLength, m);
    const a = itemAt(lines, i);
    const ux = (a.bx - a.ax) / la;
    const uy = (a.by - a.ay) / la;
    for (let n = m + 1; n < byLength.length && itemAt(byLength, n).len - la <= tol; n++) {
      const { k: j, len: lb } = itemAt(byLength, n);
      const b = itemAt(lines, j);
      if (Math.abs(((b.bx - b.ax) / lb) * uy - ((b.by - b.ay) / lb) * ux) > 0.01) continue;
      // b's ends, matched to a's start and end by which lies across from which.
      const across = (x: number, y: number) => (x - a.ax) * ux + (y - a.ay) * uy;
      const [bs, be]: [readonly [number, number], readonly [number, number]] =
        Math.abs(across(b.ax, b.ay)) <= tol ? [[b.ax, b.ay], [b.bx, b.by]] : [[b.bx, b.by], [b.ax, b.ay]];
      if (Math.abs(across(bs[0], bs[1])) > tol || Math.abs(across(be[0], be[1]) - la) > tol) continue;
      const gap = Math.abs(-(bs[0] - a.ax) * uy + (bs[1] - a.ay) * ux);
      if (gap <= tol || gap < minSide - tol || gap > maxSide + tol) continue;
      const start = joining(i, j, [a.ax, a.ay], bs);
      if (start < 0) continue;
      const end = joining(i, j, [a.bx, a.by], be);
      if (end < 0) continue;
      const key = [i, j, start, end].sort((x, y) => x - y).join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      const cx = (a.ax + a.bx + bs[0] + be[0]) / 4;
      const cy = (a.ay + a.by + bs[1] + be[1]) / 4;
      const sides = [i, j, start, end];
      if (la >= gap) found.push({ cx, cy, ux, uy, long: la, short: gap, sides });
      else {
        const nx = (bs[0] - a.ax) / gap;
        const ny = (bs[1] - a.ay) / gap;
        found.push({ cx, cy, ux: nx, uy: ny, long: gap, short: la, sides });
      }
    }
  }
  return found;
}

/** A point in an outline's own frame: along its long side and across it, from its centre. */
function local(o: Outline, x: number, y: number): { u: number; v: number } {
  const dx = x - o.cx;
  const dy = y - o.cy;
  return { u: dx * o.ux + dy * o.uy, v: -dx * o.uy + dy * o.ux };
}

const inside = (o: Outline, x: number, y: number, margin = 0) => {
  const p = local(o, x, y);
  return Math.abs(p.u) < o.long / 2 - margin && Math.abs(p.v) < o.short / 2 - margin;
};

/**
 * Reads plumbing fixture and locker symbols from a linked drawing's linework.
 * The fixture-symbols convention includes a sink (an outline holding one to three drain
 * circles, one per bowl) and a locker bank (an outline split by full-depth
 * lines into three or more equal leaves, with no drain). Anything else of
 * that size is listed in `notes`.
 */
export function readFixtureSymbols(model: ModelState, ref: string, spec: ReadFixtureSymbolsSpec = {}): FixtureSymbolRead {
  const helper = "plumbing.readFixtureSymbols";
  const plan = planUnderlay(model, ref, spec.layers, helper);
  const raw: Seg[] = [];
  for (const [ax, ay, bx, by, layer] of plan.vectors.segments) {
    if (!plan.onLayer(layer)) continue;
    const a = plan.toModel(ax, ay);
    const b = plan.toModel(bx, by);
    raw.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
  }
  const tol = 2;

  // 1. Drain circles: runs of connected short segments that close on one circle.
  const inCircle = new Array<boolean>(raw.length).fill(false);
  const bowls: { cx: number; cy: number; r: number }[] = [];
  const drains: { cx: number; cy: number; r: number }[] = [];
  let i = 0;
  while (i < raw.length) {
    let j = i + 1;
    while (j < raw.length && Math.hypot(itemAt(raw, i).ax - itemAt(raw, j - 1).bx, itemAt(raw, i).ay - itemAt(raw, j - 1).by) > 0.5 && Math.hypot(itemAt(raw, j).ax - itemAt(raw, j - 1).bx, itemAt(raw, j).ay - itemAt(raw, j - 1).by) <= 0.5) j++;
    const c = circleOf(raw.slice(i, j), tol);
    if (c && c.r >= DRAIN_MM[0] && c.r <= 250) {
      (c.r <= DRAIN_MM[1] ? drains : bowls).push(c);
      for (let k = i; k < j; k++) inCircle[k] = true;
    }
    i = j;
  }

  // 2. Outlines: rectangles of a fixture's size, outermost only (a bowl drawn inside a sink is part of the sink).
  const lines = withJunctionSpans(mergeCollinear(raw.filter((_, k) => !inCircle[k]), tol), tol, LONG_MM[1]);
  const sized = rectangles(lines, tol, 98, LONG_MM[1]).filter((o) => (o.long >= LONG_MM[0] && o.long <= LONG_MM[1] && o.short >= SHORT_MM[0] && o.short <= SHORT_MM[1]) || (o.short >= 98 && o.long <= 202 && Math.abs(o.long - o.short) <= tol));
  const outer = sized.filter((o) => !sized.some((p) => p !== o && p.long * p.short > o.long * o.short && inside(p, o.cx, o.cy)));

  const symbols: FixtureSymbol[] = [];
  const notes: string[] = [];
  const mmM = (v: number) => measure("length", Math.round(v * 10) / 10 + 0, "mm");
  for (const o of outer.sort((a, b) => a.cx - b.cx || a.cy - b.cy)) {
    const held = drains.filter((d) => inside(o, d.cx, d.cy, d.r));
    // Full-depth lines across the outline, inside it.
    const cuts = lines
      .filter((l, k) => !o.sides.includes(k) && Math.abs(segLen(l) - o.short) <= tol)
      .map((l) => ({ a: local(o, l.ax, l.ay), b: local(o, l.bx, l.by) }))
      .filter(({ a, b }) => Math.abs(a.u - b.u) <= tol && Math.abs(Math.abs(a.v - b.v) - o.short) <= tol && Math.abs(a.v + b.v) <= 2 * tol && Math.abs(a.u) < o.long / 2 - tol)
      .map(({ a, b }) => (a.u + b.u) / 2)
      .sort((x, y) => x - y);
    const edges = [-o.long / 2, ...cuts, o.long / 2];
    const leaves = edges.slice(1).map((e, k) => e - itemAt(edges, k));
    const even = leaves.every((w) => Math.abs(w - o.long / leaves.length) <= Math.max(tol, 0.03 * (o.long / leaves.length)));
    const deg = ((Math.atan2(o.uy, o.ux) * 180) / Math.PI + 360) % 180;
    const centre = { x: Math.round(o.cx * 10) / 10 + 0, y: Math.round(o.cy * 10) / 10 + 0 };
    const base = { at: { x: mmM(centre.x), y: mmM(centre.y) }, rotationDeg: Math.round(deg * 10) / 10 + 0, width: mmM(o.long), depth: mmM(o.short) };
    const size = `${plan.length(o.long)} x ${plan.length(o.short)}`;
    const where = `(${plan.length(centre.x)}, ${plan.length(centre.y)})`;
    // Distinct linework in the worked legend. A tray and a grate both
    // have a central drain and two full diagonals, at different scales.
    const rings = bowls.filter((b) => inside(o, b.cx, b.cy, b.r));
    const drain = held.length === 1 ? held[0] : undefined;
    const ring = rings.length === 1 ? rings[0] : undefined;
    const centred = drain && Math.hypot(drain.cx - o.cx, drain.cy - o.cy) <= tol;
    const concentric = ring && drain && Math.hypot(ring.cx - drain.cx, ring.cy - drain.cy) <= tol;
    const diagonals = lines.filter((l) => {
      const a = local(o, l.ax, l.ay);
      const b = local(o, l.bx, l.by);
      return Math.abs(a.u + b.u) <= tol && Math.abs(a.v + b.v) <= tol &&
        Math.abs(Math.abs(a.u) - o.long / 2) <= tol && Math.abs(Math.abs(a.v) - o.short / 2) <= tol;
    });
    const tank = cuts[0];
    if (diagonals.length === 2 && centred && !rings.length && !cuts.length && (o.long < 250 || o.short >= 748)) {
      symbols.push({ kind: o.long < 250 ? "floor_drain" : "shower", ...base, evidence: "Two corner diagonals and a central drain in a " + size + " outline" });
    } else if (concentric && centred && !cuts.length && !diagonals.length && o.long <= 800 && o.short >= 300) {
      symbols.push({ kind: "lavatory", ...base, evidence: "A circular basin and drain centred in a vanity outline" });
    } else if (concentric && ring && cuts.length === 1 && tank !== undefined && !diagonals.length && o.long >= 550 && o.long <= 900 &&
      o.short >= 300 && o.short <= 550 && Math.abs(tank) >= o.long / 6 && Math.abs(tank) <= o.long / 3 &&
      local(o, ring.cx, ring.cy).u * Math.sign(tank) < 0 && Math.abs(local(o, ring.cx, ring.cy).u - tank) > ring.r) {
      const back = ((Math.atan2(o.uy * Math.sign(tank), o.ux * Math.sign(tank)) * 180) / Math.PI + 360) % 360;
      symbols.push({ kind: "water_closet", ...base, backDeg: Math.round(back * 10) / 10 + 0, evidence: "A tank divider opposite a circular bowl and drain" });
    } else if (diagonals.length || rings.length || o.long < 250 || (held.length === 1 && o.short >= 748)) {
      notes.push("Unresolved fixture outline at " + where + ". Check the drawing legend.");
    } else if (held.length >= 1 && held.length <= 3) {
      const n = held.length;
      symbols.push({
        kind: "sink",
        ...base,
        bowls: n,
        evidence: `${n} drain circle${n === 1 ? "" : "s"} inside the outline${cuts.length > 0 ? `, so its ${cuts.length + 1} compartments are bowls, not leaves` : ""}`,
      });
    } else if (held.length === 0 && leaves.length >= 3 && even) {
      symbols.push({ kind: "locker_bank", ...base, leaves: leaves.length, evidence: `${leaves.length} equal leaves between ${cuts.length} full-depth lines, and no drain` });
    } else {
      notes.push(
        `A ${size} outline at ${where} was not read as a sink or a locker bank: it holds ${held.length} drain circle${held.length === 1 ? "" : "s"} and ${leaves.length} ${even ? "equal" : "unequal"} part${leaves.length === 1 ? "" : "s"}. Place it by hand if it is a fixture.`,
      );
    }
  }
  return { underlayId: plan.underlay.id, underlayName: plan.underlay.source.name, levelId: plan.levelId, sourceUnit: plan.sourceUnit, symbols, notes };
}
