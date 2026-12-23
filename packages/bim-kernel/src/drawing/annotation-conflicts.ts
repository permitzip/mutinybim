import { unitSystemOf } from "../display-units";
import { DEFAULT_DETAIL_SCALE, type DrawingItem } from "../documents";
import { documentIndex } from "../commands/views";
import { viewCrop } from "../crop";
import { drawDetailItem } from "../annotation/detailing";
import { paperTextWidth } from "../annotation/annotations";
import { boxToPaper, type TextBlock } from "../annotation/text-note";
import type { ModelState, Vec2 } from "../types";
import type { Primitive } from "./sheet";
import { buildViewScene } from "./views";

/**
 * Read-only annotation conflict analysis for a drawing view.
 *
 * It reports where annotation graphics collide: leader against leader, leader against text, text against text, text
 * against linework, and annotation against a dimension. It reads the view's own scene (the geometry that prints), changes
 * nothing, moves nothing and corrects nothing. It is trade-neutral: no rule names a discipline, a detail or a layout.
 *
 * Contract, for the tools that consume it (anchors, routing, placement, avoidance):
 * - Everything is in paper millimetres, with the view's scale and, when the view is unrotated, model coordinates.
 * - A conflict names the items involved (`itemId`), each one's role, where it is, how bad it is, whether the result is
 *   exact or approximate and why, and how the linework was attributed.
 * - Intentional relationships are not conflicts: a leader touching its own note, leaders that end at one shared point,
 *   a leader's own arrowhead, linework hidden by a text mask. They are counted in `excluded` so nothing is silent.
 * - A class that cannot be detected reliably is listed under `unsupported`, never guessed.
 */

export type AnnotationConflictType = "leader_leader" | "leader_text" | "text_text" | "text_linework" | "annotation_dimension";

/** What an involved piece of the drawing is. */
export type AnnotationPartRole = "leader" | "arrowhead" | "note_text" | "dimension_line" | "dimension_text" | "free_text" | "linework" | "hatch";

export type AnnotationSeverity = "error" | "warning" | "info";

export interface AnnotationConflictPart {
  /** The drawing item, or null when the scene does not say which item drew it (see `attribution`). */
  readonly itemId: string | null;
  readonly role: AnnotationPartRole;
  /** The text involved, when there is one. */
  readonly text?: string;
  /** `item`: the owner is recorded in the scene. `matched`: re-drawn from the item and matched exactly. `inferred`: lies inside the item's region. `none`: not attributable. */
  readonly attribution: "item" | "matched" | "inferred" | "none";
  /** The pen of the linework involved, when it is linework. */
  readonly pen?: string;
}

export interface AnnotationConflictLocation {
  /** A point, a segment or a polygon, in paper mm. */
  readonly kind: "point" | "segment" | "polygon";
  readonly paperMm: readonly Vec2[];
  /** The same in the view's model mm; absent when the view is turned. */
  readonly modelMm?: readonly Vec2[];
}

export interface AnnotationConflict {
  /** Stable for the same drawing: type, the two parts' items and a running number. */
  readonly id: string;
  readonly type: AnnotationConflictType;
  /** The finer kind: `crossing`, `overlap`, `touch`, `inside` or `overlaps_text`. */
  readonly kind: string;
  readonly viewId: string;
  readonly sheetId?: string;
  readonly a: AnnotationConflictPart;
  readonly b: AnnotationConflictPart;
  /** Every distinct item id involved, sorted. */
  readonly itemIds: readonly string[];
  readonly location: AnnotationConflictLocation;
  /** Overlap area in paper mm², for text overlaps. */
  readonly areaMm2?: number;
  /** Length of one part inside the other, in paper mm, for a line through text. */
  readonly lengthMm?: number;
  /** How many separate crossings or overlapping lines this one conflict stands for. */
  readonly count: number;
  /** `error`: unreadable. `warning`: degraded. `info`: cosmetic or likely deliberate. */
  readonly severity: AnnotationSeverity;
  readonly exactness: "exact" | "approximate";
  /** Why the result is approximate, when it is. */
  readonly basis?: string;
  /** True when the text involved is masked (the mask hides what is under it). */
  readonly masked?: boolean;
}

export interface AnnotationConflictOptions {
  /** Also report text over hatching, as `info`. Default false: hatching under text is rarely a defect. */
  readonly includeHatch?: boolean;
  /** Paper mm a text box is shrunk by before testing linework, so touching an underline is not a hit. Default 0.25. */
  readonly textClearanceMm?: number;
  /** Paper mm within which two ends count as one point (a shared target, a joint). Default 0.2. */
  readonly endToleranceMm?: number;
  /** Smallest text overlap to report, in paper mm². Default 0.1. */
  readonly minOverlapAreaMm2?: number;
  /** Lowest severity to return. Default `info`. */
  readonly minSeverity?: AnnotationSeverity;
  /** Also return every annotation shape the analysis used, for tools that place things. Default false. */
  readonly includeInventory?: boolean;
  /** The sheet the view is placed on, carried into each conflict for context. */
  readonly sheetId?: string;
}

export interface AnnotationInventoryEntry {
  readonly itemId: string | null;
  readonly role: AnnotationPartRole;
  readonly text?: string;
  /** Paper-mm outline: a text line's box, or the points of a segment. */
  readonly paperMm: readonly Vec2[];
  readonly masked?: boolean;
}

export interface UnsupportedConflictClass {
  readonly class: string;
  readonly reason: string;
}

export interface AnnotationConflictReport {
  readonly viewId: string;
  readonly sheetId?: string;
  /** Model mm per paper mm. */
  readonly scale: number;
  readonly turned: boolean;
  readonly clean: boolean;
  readonly counts: Readonly<Record<AnnotationConflictType, number>> & { readonly total: number; readonly error: number; readonly warning: number; readonly info: number };
  readonly conflicts: readonly AnnotationConflict[];
  /** What the analysis looked at. */
  readonly analyzed: { readonly notes: number; readonly leaderSegments: number; readonly dimensions: number; readonly textBoxes: number; readonly lineworkSegments: number; readonly attributedLinework: number };
  /** Relationships that looked like conflicts and were left out as intentional. */
  readonly excluded: { readonly ownNoteLeaders: number; readonly sharedLeaderEnds: number; readonly jointsAndArrowheads: number; readonly lineworkUnderMask: number; readonly hatchUnderText: number };
  readonly unsupported: readonly UnsupportedConflictClass[];
  readonly inventory?: readonly AnnotationInventoryEntry[];
}

const SEVERITY_RANK: Record<AnnotationSeverity, number> = { info: 0, warning: 1, error: 2 };
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pr = (p: Vec2): Vec2 => ({ x: r3(p.x), y: r3(p.y) });

// ── geometry (paper mm) ──────────────────────────────────────────────────────

interface Seg {
  readonly a: Vec2;
  readonly b: Vec2;
}

const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const len = (s: Seg): number => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);

type SegHit = { readonly kind: "cross"; readonly at: Vec2; readonly distA: number; readonly distB: number } | { readonly kind: "overlap"; readonly from: Vec2; readonly to: Vec2; readonly length: number };

/** Where two segments meet: a point (with how far it is from the nearest end of each segment), a collinear overlap, or null. */
function intersect(p: Seg, q: Seg): SegHit | null {
  const r = sub(p.b, p.a);
  const s = sub(q.b, q.a);
  const lp = Math.hypot(r.x, r.y);
  const lq = Math.hypot(s.x, s.y);
  if (lp < 1e-9 || lq < 1e-9) return null;
  const denom = cross(r, s);
  const qp = sub(q.a, p.a);
  if (Math.abs(denom) < 1e-9 * lp * lq) {
    // parallel: only collinear segments can overlap
    if (Math.abs(cross(qp, r)) > 1e-4 * lp) return null;
    const ua = ((q.a.x - p.a.x) * r.x + (q.a.y - p.a.y) * r.y) / (lp * lp);
    const ub = ((q.b.x - p.a.x) * r.x + (q.b.y - p.a.y) * r.y) / (lp * lp);
    const lo = Math.max(0, Math.min(ua, ub));
    const hi = Math.min(1, Math.max(ua, ub));
    if (hi - lo <= 1e-9) return null;
    return { kind: "overlap", from: { x: p.a.x + r.x * lo, y: p.a.y + r.y * lo }, to: { x: p.a.x + r.x * hi, y: p.a.y + r.y * hi }, length: (hi - lo) * lp };
  }
  const t = cross(qp, s) / denom;
  const u = cross(qp, r) / denom;
  const eps = 1e-9;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
  return { kind: "cross", at: { x: p.a.x + r.x * t, y: p.a.y + r.y * t }, distA: Math.min(t, 1 - t) * lp, distB: Math.min(u, 1 - u) * lq };
}

type Poly = readonly Vec2[];

function area(poly: Poly): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** The polygon wound counter-clockwise on the page's axes, so the clip tests below share one orientation. */
const ccw = (poly: Poly): Poly => (area(poly) < 0 ? [...poly].reverse() : poly);

/** Sutherland–Hodgman: `subject` clipped by a convex `clip`. */
function clipPolygon(subject: Poly, clip: Poly): Vec2[] {
  const c = ccw(clip);
  let out: Vec2[] = [...subject];
  for (let i = 0; i < c.length && out.length > 0; i++) {
    const a = c[i] as Vec2;
    const b = c[(i + 1) % c.length] as Vec2;
    const inside = (p: Vec2) => cross(sub(b, a), sub(p, a)) >= -1e-9;
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const cur = input[j] as Vec2;
      const prev = input[(j + input.length - 1) % input.length] as Vec2;
      const ci = inside(cur);
      const pi = inside(prev);
      if (ci !== pi) {
        const hit = intersect({ a: prev, b: cur }, { a: { x: a.x + (a.x - b.x) * 1e4, y: a.y + (a.y - b.y) * 1e4 }, b: { x: b.x + (b.x - a.x) * 1e4, y: b.y + (b.y - a.y) * 1e4 } });
        if (hit && hit.kind === "cross") out.push(hit.at);
      }
      if (ci) out.push(cur);
    }
  }
  return out;
}

/** The part of a segment inside a convex polygon (Cyrus–Beck), or null. */
function clipSegmentToPolygon(s: Seg, poly: Poly): Seg | null {
  const c = ccw(poly);
  const d = sub(s.b, s.a);
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < c.length; i++) {
    const a = c[i] as Vec2;
    const b = c[(i + 1) % c.length] as Vec2;
    const e = sub(b, a);
    const num = cross(e, sub(s.a, a));
    const den = cross(e, d);
    if (Math.abs(den) < 1e-12) {
      if (num < 0) return null;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return { a: { x: s.a.x + d.x * t0, y: s.a.y + d.y * t0 }, b: { x: s.a.x + d.x * t1, y: s.a.y + d.y * t1 } };
}

/** `poly` pulled in by `by` on every side (a rectangle only: its corners move toward the centre along each axis). */
function shrinkQuad(q: Poly, by: number): Poly | null {
  const cx = q.reduce((a, p) => a + p.x, 0) / q.length;
  const cy = q.reduce((a, p) => a + p.y, 0) / q.length;
  const w = Math.hypot((q[1] as Vec2).x - (q[0] as Vec2).x, (q[1] as Vec2).y - (q[0] as Vec2).y);
  const h = Math.hypot((q[3] as Vec2).x - (q[0] as Vec2).x, (q[3] as Vec2).y - (q[0] as Vec2).y);
  if (w <= 2 * by || h <= 2 * by) return null;
  const kx = (w - 2 * by) / w;
  const ky = (h - 2 * by) / h;
  const ux = sub(q[1] as Vec2, q[0] as Vec2);
  const uy = sub(q[3] as Vec2, q[0] as Vec2);
  const o = { x: cx - (ux.x * kx + uy.x * ky) / 2, y: cy - (ux.y * kx + uy.y * ky) / 2 };
  return [o, { x: o.x + ux.x * kx, y: o.y + ux.y * kx }, { x: o.x + ux.x * kx + uy.x * ky, y: o.y + ux.y * kx + uy.y * ky }, { x: o.x + uy.x * ky, y: o.y + uy.y * ky }];
}

/** True when `pt` lies on the segment, within 0.05 paper mm. */
function onSegment(pt: Vec2, s: Seg): boolean {
  const d = sub(s.b, s.a);
  const l2 = d.x * d.x + d.y * d.y;
  if (l2 < 1e-12) return Math.hypot(pt.x - s.a.x, pt.y - s.a.y) < 0.05;
  const t = Math.max(0, Math.min(1, ((pt.x - s.a.x) * d.x + (pt.y - s.a.y) * d.y) / l2));
  return Math.hypot(pt.x - (s.a.x + d.x * t), pt.y - (s.a.y + d.y * t)) < 0.05;
}

function pointInPolygon(p: Vec2, poly: Poly, tol = 1e-6): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Vec2;
    const b = poly[j] as Vec2;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x + tol) inside = !inside;
  }
  return inside;
}

// ── scene reading ────────────────────────────────────────────────────────────

interface AnnotSeg extends Seg {
  readonly owner: string;
  readonly role: "leader" | "arrowhead" | "dimension_line";
}

interface TextBox {
  readonly owner: string | null;
  readonly role: "note_text" | "dimension_text" | "free_text";
  readonly text: string;
  readonly quad: Poly;
  readonly masked: boolean;
  readonly exact: boolean;
}

interface Line {
  readonly seg: Seg;
  readonly pen: string;
  readonly itemId: string | null;
  readonly role: "linework" | "hatch";
  readonly attribution: "matched" | "inferred" | "none";
}

const segKey = (a: Vec2, b: Vec2): string => {
  const ka = `${r3(a.x)},${r3(a.y)}`;
  const kb = `${r3(b.x)},${r3(b.y)}`;
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
};

function noteLineBoxes(block: TextBlock): TextBox[] {
  const out: TextBox[] = [];
  for (const line of block.layout.lines) {
    const text = line.pieces.map((p) => p.text).join("").trim();
    if (!text) continue;
    out.push({
      owner: block.itemId,
      role: "note_text",
      text,
      quad: [
        boxToPaper(block, { x: line.left, y: line.top }),
        boxToPaper(block, { x: line.right, y: line.top }),
        boxToPaper(block, { x: line.right, y: line.top + line.height }),
        boxToPaper(block, { x: line.left, y: line.top + line.height }),
      ],
      masked: block.mask === true,
      exact: true,
    });
  }
  return out;
}

/** A text primitive's box: measured width, estimated height (cap height plus descender), turned about its anchor. */
function primitiveTextBox(p: Extract<Primitive, { kind: "text" }>, role: TextBox["role"]): TextBox {
  const w = Math.max(paperTextWidth(p.text, p.size), p.size * 0.5);
  const x0 = p.anchor === "start" ? p.at.x : p.anchor === "end" ? p.at.x - w : p.at.x - w / 2;
  const y0 = p.vAlign === "middle" ? p.at.y - p.size * 0.6 : p.at.y - p.size;
  const y1 = p.vAlign === "middle" ? p.at.y + p.size * 0.6 : p.at.y + p.size * 0.25;
  const rad = ((p.rotate ?? 0) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const turn = (x: number, y: number): Vec2 => ({ x: p.at.x + (x - p.at.x) * c - (y - p.at.y) * s, y: p.at.y + (x - p.at.x) * s + (y - p.at.y) * c });
  return { owner: p.noteId ?? null, role, text: p.text, quad: [turn(x0, y0), turn(x0 + w, y0), turn(x0 + w, y1), turn(x0, y1)], masked: p.mask === true, exact: false };
}

const SUPPORTED_ITEM_SHAPES: ReadonlySet<string> = new Set(["line", "rect", "circle", "arc", "polyline", "spline", "region", "component", "batt", "break_line"]);

// ── analysis ─────────────────────────────────────────────────────────────────

/**
 * The annotation conflicts in a view. Pure and read-only: the same model gives the same report. Throws only for a view
 * that does not exist; every other input yields a report (an empty view is clean).
 */
export function analyzeAnnotationConflicts(model: ModelState, viewId: string, options: AnnotationConflictOptions = {}): AnnotationConflictReport {
  const view = model.elements[viewId];
  if (!view || view.kind !== "view" || view.deleted) throw new Error(`View ${viewId} does not exist`);
  const minRank = SEVERITY_RANK[options.minSeverity ?? "info"];
  const clearance = options.textClearanceMm ?? 0.25;
  const endTol = options.endToleranceMm ?? 0.2;
  const minArea = options.minOverlapAreaMm2 ?? 0.1;

  const { scene, frame } = buildViewScene(model, view.id);
  const turned = Boolean(frame.rotationDeg);
  const toModel = (p: Vec2): Vec2 => ({ x: r3(frame.modelCenter.x + (p.x - frame.center.x) * frame.scale), y: r3(frame.modelCenter.y - (p.y - frame.center.y) * frame.scale) });
  const where = (kind: AnnotationConflictLocation["kind"], pts: readonly Vec2[]): AnnotationConflictLocation => ({ kind, paperMm: pts.map(pr), ...(turned ? {} : { modelMm: pts.map((p) => toModel(p)) }) });

  const items = (documentIndex(model).itemsByOwner.get(view.id) ?? []).filter((it) => !it.deleted);
  const byId = new Map<string, DrawingItem>(items.map((it) => [it.id, it]));
  const ownerShape = (id: string | undefined): string | null => (id ? (byId.get(id)?.shape ?? null) : null);

  // Annotation geometry the scene records an owner for.
  const annot: AnnotSeg[] = [];
  const texts: TextBox[] = [];
  const dimensionItems = new Set<string>();
  const noteItems = new Set<string>();
  let otherAnnotationPrims = 0;
  for (const p of scene.primitives) {
    const shape = ownerShape(p.noteId);
    if (!p.noteId) continue;
    if (shape === "text") {
      noteItems.add(p.noteId);
      if (p.kind === "line") annot.push({ a: p.a, b: p.b, owner: p.noteId, role: "leader" });
      else if (p.kind === "fill") for (let i = 0; i < p.points.length; i++) annot.push({ a: p.points[i] as Vec2, b: p.points[(i + 1) % p.points.length] as Vec2, owner: p.noteId, role: "arrowhead" });
    } else if (shape === "dimension") {
      dimensionItems.add(p.noteId);
      if (p.kind === "line") annot.push({ a: p.a, b: p.b, owner: p.noteId, role: "dimension_line" });
      else if (p.kind === "fill") for (let i = 0; i < p.points.length; i++) annot.push({ a: p.points[i] as Vec2, b: p.points[(i + 1) % p.points.length] as Vec2, owner: p.noteId, role: "dimension_line" });
      else if (p.kind === "text" && p.text.trim()) texts.push(primitiveTextBox(p, "dimension_text"));
    } else otherAnnotationPrims += 1;
  }
  for (const block of scene.textBlocks ?? []) {
    noteItems.add(block.itemId);
    texts.push(...noteLineBoxes(block));
  }
  for (const p of scene.primitives) if (p.kind === "text" && p.text.trim() && !p.noteId) texts.push(primitiveTextBox(p, "free_text"));

  // Linework: lines the scene does not give to an annotation, attributed to items by re-drawing each item and matching.
  const owned = new Map<string, string>();
  const plain: Array<{ seg: Seg; id: string }> = [];
  const regionPolys: Array<{ id: string; poly: Poly }> = [];
  if (view.viewType === "detail") {
    const crop = viewCrop(view);
    const cx = (crop.min.x + crop.max.x) / 2;
    const cy = (crop.min.y + crop.max.y) / 2;
    const toPaper = (pt: Vec2): Vec2 => ({ x: frame.center.x + (pt.x - cx) / frame.scale, y: frame.center.y - (pt.y - cy) / frame.scale });
    for (const it of items) {
      if (!SUPPORTED_ITEM_SHAPES.has(it.shape)) continue;
      // A plain line or rectangle is drawn by the view's own painter, not the detail painter: it is matched by where it lies.
      const a0 = it.points[0];
      const b0 = it.points[1];
      if ((it.shape === "line" || it.shape === "rect") && a0 && b0) {
        const pa = toPaper(a0);
        const pb = toPaper(b0);
        const edges: Seg[] = it.shape === "line" ? [{ a: pa, b: pb }] : [{ a: pa, b: toPaper({ x: b0.x, y: a0.y }) }, { a: toPaper({ x: b0.x, y: a0.y }), b: pb }, { a: pb, b: toPaper({ x: a0.x, y: b0.y }) }, { a: toPaper({ x: a0.x, y: b0.y }), b: pa }];
        for (const e of edges) plain.push({ seg: e, id: it.id });
        continue;
      }
      const drawn: Primitive[] = [];
      if (!drawDetailItem({ unitSystem: unitSystemOf(model), toPaper, scale: frame.scale ?? DEFAULT_DETAIL_SCALE, prims: drawn }, it)) continue;
      for (const pr2 of drawn) if (pr2.kind === "line") {
        const k = segKey(pr2.a, pr2.b);
        if (!owned.has(k)) owned.set(k, it.id);
      }
      if (it.shape === "region" && it.points.length >= 3 && !it.fill?.masking && (it.fill?.pattern !== "solid" || it.styleRef)) regionPolys.push({ id: it.id, poly: it.points.map(toPaper) });
    }
  }
  const lines: Line[] = [];
  let attributed = 0;
  for (const p of scene.primitives) {
    if (p.kind !== "line" || p.noteId) continue;
    const seg = { a: p.a, b: p.b };
    const id = owned.get(segKey(p.a, p.b)) ?? plain.find((q) => onSegment(p.a, q.seg) && onSegment(p.b, q.seg))?.id ?? null;
    let itemId = id;
    let attribution: Line["attribution"] = id ? "matched" : "none";
    let role: Line["role"] = "linework";
    const owner = id ? byId.get(id) : undefined;
    // A region's own outline is linework; any other line inside a region that carries a pattern is its hatching.
    if (!id) {
      const mid = { x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2 };
      const home = regionPolys.find((r) => pointInPolygon(mid, r.poly) && pointInPolygon(p.a, r.poly, 0.05) && pointInPolygon(p.b, r.poly, 0.05));
      if (home) {
        itemId = home.id;
        attribution = "inferred";
        role = "hatch";
      }
    } else if (owner?.shape === "region" && !isRegionEdge(owner, p, frame, viewCrop(view))) {
      role = "hatch";
    }
    if (id) attributed += 1;
    lines.push({ seg, pen: p.pen, itemId, role, attribution });
  }

  const conflicts: AnnotationConflict[] = [];
  const excluded = { ownNoteLeaders: 0, sharedLeaderEnds: 0, jointsAndArrowheads: 0, lineworkUnderMask: 0, hatchUnderText: 0 };
  const partOf = (owner: string | null, role: AnnotationPartRole, extra: Partial<AnnotationConflictPart> = {}): AnnotationConflictPart => ({ itemId: owner, role, attribution: owner ? "item" : "none", ...extra });
  const counter = new Map<string, number>();
  const push = (c: Omit<AnnotationConflict, "id" | "viewId" | "sheetId" | "itemIds">): void => {
    const ids = [...new Set([c.a.itemId, c.b.itemId].filter((x): x is string => x !== null))].sort();
    const base = `${c.type}/${c.a.itemId ?? "?"}/${c.b.itemId ?? "?"}`;
    const n = (counter.get(base) ?? 0) + 1;
    counter.set(base, n);
    if (SEVERITY_RANK[c.severity] < minRank) return;
    conflicts.push({ ...c, id: `${base}#${n}`, viewId: view.id, ...(options.sheetId ? { sheetId: options.sheetId } : {}), itemIds: ids });
  };

  // 1. Leader against leader, and annotation against a dimension's lines. Every hit between the same two items is one conflict.
  interface SegHitGroup { type: AnnotationConflictType; kind: string; s: AnnotSeg; t: AnnotSeg; loc: AnnotationConflictLocation; length?: number; count: number; rank: number }
  const segGroups = new Map<string, SegHitGroup>();
  for (let i = 0; i < annot.length; i++) {
    for (let j = i + 1; j < annot.length; j++) {
      const s = annot[i] as AnnotSeg;
      const t = annot[j] as AnnotSeg;
      const sDim = s.role === "dimension_line";
      const tDim = t.role === "dimension_line";
      if (sDim && tDim) continue; // dimension against dimension is not a class this analysis reports
      const same = s.owner === t.owner;
      // A note's leader always meets its own arrowhead.
      if (same && (s.role === "arrowhead" || t.role === "arrowhead") && s.role !== t.role) {
        if (intersect(s, t)) excluded.jointsAndArrowheads += 1;
        continue;
      }
      const hit = intersect(s, t);
      if (!hit) continue;
      const dim = sDim || tDim;
      let kind: string;
      let loc: AnnotationConflictLocation;
      let length: number | undefined;
      if (hit.kind === "cross") {
        const nearA = hit.distA <= endTol;
        const nearB = hit.distB <= endTol;
        if (nearA && nearB) {
          if (same) excluded.jointsAndArrowheads += 1;
          else excluded.sharedLeaderEnds += 1;
          continue;
        }
        if (same && (nearA || nearB)) {
          excluded.jointsAndArrowheads += 1;
          continue;
        }
        kind = nearA || nearB ? "touch" : "crossing";
        loc = where("point", [hit.at]);
      } else {
        if (same && hit.length <= endTol) continue;
        kind = "overlap";
        loc = where("segment", [hit.from, hit.to]);
        length = hit.length;
      }
      const [lo, hi] = s.owner <= t.owner ? [s, t] : [t, s];
      const type: AnnotationConflictType = dim ? "annotation_dimension" : "leader_leader";
      const key = `${type}|${lo.owner}|${hi.owner}`;
      // Prefer reporting the leader lines themselves over an arrowhead edge, and a crossing over a touch.
      const rank = (s.role === "arrowhead" || t.role === "arrowhead" ? 0 : 2) + (kind === "touch" ? 0 : 1);
      const g = segGroups.get(key);
      if (!g) segGroups.set(key, { type, kind, s: lo, t: hi, loc, ...(length !== undefined ? { length } : {}), count: 1, rank });
      else {
        g.count += 1;
        if (rank > g.rank) Object.assign(g, { kind, s: lo, t: hi, loc, rank, ...(length !== undefined ? { length } : {}) });
      }
    }
  }
  for (const [, g] of [...segGroups.entries()].sort(([x], [y]) => x.localeCompare(y))) {
    push({
      type: g.type,
      kind: g.kind,
      a: partOf(g.s.owner, g.s.role),
      b: partOf(g.t.owner, g.t.role),
      location: g.loc,
      ...(g.length !== undefined ? { lengthMm: r3(g.length) } : {}),
      count: g.count,
      severity: g.kind === "touch" ? "info" : "warning",
      exactness: "exact",
    });
  }

  // 2. Leader (or dimension line) against another item's text.
  const grouped = new Map<string, { seg: AnnotSeg; box: TextBox; spans: Seg[]; length: number }>();
  for (const box of texts) {
    const quad = shrinkQuad(box.quad, Math.min(clearance, 0.1)) ?? box.quad;
    for (const seg of annot) {
      if (box.owner !== null && seg.owner === box.owner) {
        if (seg.role === "leader" || seg.role === "arrowhead") excluded.ownNoteLeaders += 1;
        continue;
      }
      const inside = clipSegmentToPolygon(seg, quad);
      if (!inside || len(inside) < 0.05) continue;
      const dim = seg.role === "dimension_line" || box.role === "dimension_text";
      const key = `${dim ? "d" : "l"}|${seg.owner}|${seg.role}|${box.owner ?? `free:${box.text}`}|${box.role}`;
      const g = grouped.get(key) ?? { seg, box, spans: [], length: 0 };
      g.spans.push(inside);
      g.length += len(inside);
      grouped.set(key, g);
    }
  }
  for (const [key, g] of [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const dim = key.startsWith("d|");
    const first = g.spans[0] as Seg;
    push({
      type: dim ? "annotation_dimension" : "leader_text",
      kind: "inside",
      a: partOf(g.seg.owner, g.seg.role === "dimension_line" ? "dimension_line" : g.seg.role),
      b: partOf(g.box.owner, g.box.role, { text: g.box.text }),
      location: where("segment", [first.a, first.b]),
      lengthMm: r3(g.length),
      count: g.spans.length,
      severity: g.box.masked ? "warning" : "error",
      exactness: g.box.exact ? "exact" : "approximate",
      ...(g.box.exact ? {} : { basis: "The text's height is estimated from its size; its width is measured." }),
      ...(g.box.masked ? { masked: true } : {}),
    });
  }

  // 3. Text against text.
  const pairs = new Map<string, { a: TextBox; b: TextBox; area: number; best: Poly; bestArea: number; n: number }>();
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i] as TextBox;
      const b = texts[j] as TextBox;
      if (a.owner !== null && a.owner === b.owner) continue;
      const poly = clipPolygon(a.quad, b.quad);
      const ar = poly.length >= 3 ? Math.abs(area(poly)) : 0;
      if (ar < minArea) continue;
      const key = `${a.owner ?? `free:${a.text}`}|${b.owner ?? `free:${b.text}`}`;
      const g = pairs.get(key) ?? { a, b, area: 0, best: poly, bestArea: ar, n: 0 };
      g.area += ar;
      g.n += 1;
      if (ar > g.bestArea) {
        g.best = poly;
        g.bestArea = ar;
      }
      pairs.set(key, g);
    }
  }
  for (const [, g] of [...pairs.entries()].sort(([x], [y]) => x.localeCompare(y))) {
    const dim = g.a.role === "dimension_text" || g.b.role === "dimension_text";
    const exact = g.a.exact && g.b.exact;
    push({
      type: dim && !(g.a.role === "dimension_text" && g.b.role === "dimension_text") ? "annotation_dimension" : "text_text",
      kind: "overlaps_text",
      a: partOf(g.a.owner, g.a.role, { text: g.a.text }),
      b: partOf(g.b.owner, g.b.role, { text: g.b.text }),
      location: where("polygon", g.best),
      areaMm2: r3(g.area),
      count: g.n,
      severity: "error",
      exactness: exact ? "exact" : "approximate",
      ...(exact ? {} : { basis: "A dimension's text height is estimated from its size; its width is measured." }),
      ...(g.a.masked || g.b.masked ? { masked: true } : {}),
    });
  }

  // 4. Text against linework.
  const hitMap = new Map<string, { box: TextBox; line: Line; spans: Seg[]; length: number }>();
  for (const box of texts) {
    const quad = shrinkQuad(box.quad, clearance);
    if (!quad) continue;
    for (const ln of lines) {
      const inside = clipSegmentToPolygon(ln.seg, quad);
      if (!inside || len(inside) < 0.05) continue;
      if (box.masked) {
        excluded.lineworkUnderMask += 1;
        continue;
      }
      if (ln.role === "hatch" && !options.includeHatch) {
        excluded.hatchUnderText += 1;
        continue;
      }
      const key = `${box.owner ?? `free:${box.text}`}|${box.role}|${ln.itemId ?? "none"}|${ln.role}|${ln.pen}`;
      const g = hitMap.get(key) ?? { box, line: ln, spans: [], length: 0 };
      g.spans.push(inside);
      g.length += len(inside);
      hitMap.set(key, g);
    }
  }
  for (const [, g] of [...hitMap.entries()].sort(([x], [y]) => x.localeCompare(y))) {
    const first = g.spans[0] as Seg;
    const heavy = g.line.pen === "heavy" || g.line.pen === "wide" || g.line.pen === "medium";
    push({
      type: g.box.role === "dimension_text" ? "annotation_dimension" : "text_linework",
      kind: "crossing",
      a: partOf(g.box.owner, g.box.role, { text: g.box.text }),
      b: { itemId: g.line.itemId, role: g.line.role, attribution: g.line.attribution, pen: g.line.pen },
      location: where("segment", [first.a, first.b]),
      lengthMm: r3(g.length),
      count: g.spans.length,
      severity: g.line.role === "hatch" ? "info" : heavy ? "warning" : "info",
      exactness: g.box.exact ? "exact" : "approximate",
      ...(g.box.exact ? {} : { basis: "The text's height is estimated from its size; its width is measured." }),
    });
  }

  conflicts.sort((x, y) => (x.type === y.type ? x.id.localeCompare(y.id) : x.type.localeCompare(y.type)));
  const counts = { leader_leader: 0, leader_text: 0, text_text: 0, text_linework: 0, annotation_dimension: 0, total: 0, error: 0, warning: 0, info: 0 };
  for (const c of conflicts) {
    counts[c.type] += 1;
    counts[c.severity] += 1;
    counts.total += 1;
  }

  const unsupported: UnsupportedConflictClass[] = [
    { class: "leader_linework", reason: "A leader crossing drawn geometry is conventional and is not reported. Only leader-to-leader, leader-to-text and text-to-linework are." },
    { class: "tags_and_symbol_markers", reason: "The scene does not attribute a tag's or a symbol's geometry to its item, so a marker is only seen as unattributed linework or text." },
    { class: "annotation_over_filled_regions", reason: "Text over a filled region is not a conflict this analysis can judge: whether the region should hide or show what is on it is the drawing's intent." },
    { class: "dimension_to_dimension", reason: "Crossing dimension strings are not reported; dimension text overlapping other text is." },
    { class: "sheet_level_annotations", reason: "Only the annotations inside a view are analysed. Items placed directly on a sheet are outside it." },
    ...(turned ? [{ class: "model_coordinates", reason: "The view is turned, so conflicts are located in paper millimetres only." }] : []),
    ...(view.viewType !== "detail" ? [{ class: "linework_attribution", reason: "Linework is attributed to items only in detail views; in other views it is reported as unattributed." }] : []),
    ...(otherAnnotationPrims > 0 ? [{ class: "other_annotation_primitives", reason: `${otherAnnotationPrims} primitives belong to annotations that are not notes or dimensions and were not analysed.` }] : []),
  ];

  const inventory: AnnotationInventoryEntry[] | undefined = options.includeInventory
    ? [
        ...annot.map((s): AnnotationInventoryEntry => ({ itemId: s.owner, role: s.role, paperMm: [pr(s.a), pr(s.b)] })),
        ...texts.map((t): AnnotationInventoryEntry => ({ itemId: t.owner, role: t.role, text: t.text, paperMm: t.quad.map(pr), ...(t.masked ? { masked: true } : {}) })),
      ]
    : undefined;

  return {
    viewId: view.id,
    ...(options.sheetId ? { sheetId: options.sheetId } : {}),
    scale: frame.scale,
    turned,
    clean: conflicts.every((c) => c.severity === "info"),
    counts,
    conflicts,
    analyzed: { notes: noteItems.size, leaderSegments: annot.filter((s) => s.role === "leader").length, dimensions: dimensionItems.size, textBoxes: texts.length, lineworkSegments: lines.length, attributedLinework: attributed },
    excluded,
    unsupported,
    ...(inventory ? { inventory } : {}),
  };
}

/** True when a scene line is one edge of the region's own outline (rather than a hatch line inside it). */
function isRegionEdge(region: DrawingItem, p: Extract<Primitive, { kind: "line" }>, frame: { readonly center: Vec2; readonly scale: number }, crop: { readonly min: Vec2; readonly max: Vec2 }): boolean {
  const cx = (crop.min.x + crop.max.x) / 2;
  const cy = (crop.min.y + crop.max.y) / 2;
  const toPaper = (pt: Vec2): Vec2 => ({ x: frame.center.x + (pt.x - cx) / frame.scale, y: frame.center.y - (pt.y - cy) / frame.scale });
  const pts = region.points.map(toPaper);
  const k = segKey(p.a, p.b);
  for (let i = 0; i < pts.length; i++) if (segKey(pts[i] as Vec2, pts[(i + 1) % pts.length] as Vec2) === k) return true;
  return false;
}
