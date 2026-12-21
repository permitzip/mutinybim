import type { Vec2 } from "@permitzip/bim-kernel";

/**
 * Polygon footprints for footings: reading, validating and joining an optional outline.
 *
 * A footing is a component whose plan is its `size` box turned by its rotation. It may also state an outline in
 * `struct.footing_outline`: a JSON list of [x, y] corners, mm, in the footing's own frame (relative to its position,
 * before its rotation). A footing without one is the rectangle it always was; this file is never read for it.
 * The outline is the footprint when stated. A footing made with one has its outline's bounding box as its `size`; a footing
 * changed by a join keeps the size it had (no command resizes a component) and every reader here takes its extent from the
 * outline, never `size`, so width and depth are read with `outlineExtent`.
 * Outlines are simple polygons only: no repeated corners, no crossing edges, no zero area. Concave is fine.
 */

export const FOOTING_OUTLINE_KEY = "struct.footing_outline";
/** The marks of footings a join absorbed, kept on the survivor as a record. */
export const FOOTING_JOINED_KEY = "struct.footing_joined_from";
export const OUTLINE_MIN_VERTICES = 3;
export const OUTLINE_MAX_VERTICES = 200;
/** Coordinates closer than this, mm, are the same point. */
export const SNAP_MM = 0.01;
/** Area under this, mm², is no area at all. */
export const MIN_AREA_MM2 = 1;

export type Pt = Vec2;
export type OutlineRead = { readonly kind: "none" } | { readonly kind: "ok"; readonly points: readonly Pt[] } | { readonly kind: "invalid"; readonly reason: string };

export const signedArea = (p: readonly Pt[]): number => {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i]!;
    const r = p[(i + 1) % p.length]!;
    a += q.x * r.y - r.x * q.y;
  }
  return a / 2;
};
export const polygonArea = (p: readonly Pt[]): number => Math.abs(signedArea(p));
export const perimeter = (p: readonly Pt[]): number => p.reduce((s, q, i) => s + Math.hypot(p[(i + 1) % p.length]!.x - q.x, p[(i + 1) % p.length]!.y - q.y), 0);
export const boundsOf = (p: readonly Pt[]) => {
  const xs = p.map((q) => q.x);
  const ys = p.map((q) => q.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};

const same = (a: Pt, b: Pt) => Math.abs(a.x - b.x) <= SNAP_MM && Math.abs(a.y - b.y) <= SNAP_MM;
const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Distance-based tests need a scale: lengths in mm. */
function onSegment(p: Pt, a: Pt, b: Pt): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len === 0) return same(p, a);
  if (Math.abs(cross(a, b, p)) / len > SNAP_MM) return false;
  const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (len * len);
  return t >= -SNAP_MM / len && t <= 1 + SNAP_MM / len;
}

/** Why this is not a simple polygon footprint, in words; null when it is one. */
export function outlineProblem(points: readonly Pt[]): string | null {
  if (points.length < OUTLINE_MIN_VERTICES) return `a footing outline needs at least ${OUTLINE_MIN_VERTICES} corners, and this has ${points.length}`;
  if (points.length > OUTLINE_MAX_VERTICES) return `a footing outline takes at most ${OUTLINE_MAX_VERTICES} corners, and this has ${points.length}`;
  if (points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return "a corner has a coordinate that is not a number";
  const n = points.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (same(points[i]!, points[j]!)) return `corners ${i + 1} and ${j + 1} are the same point`;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) {
        // Neighbouring edges meet only at their shared corner: a fold back along the edge is a crossing.
        const shared = j === i + 1 ? points[j]! : a;
        const other = j === i + 1 ? points[(j + 1) % n]! : points[j]!;
        const far = j === i + 1 ? a : b;
        if (Math.abs(cross(shared, far, other)) < SNAP_MM * Math.hypot(far.x - shared.x, far.y - shared.y) && (far.x - shared.x) * (other.x - shared.x) + (far.y - shared.y) * (other.y - shared.y) > 0) return `edges ${i + 1} and ${j + 1} fold back on each other`;
        continue;
      }
      const c = points[j]!;
      const d = points[(j + 1) % n]!;
      const d1 = cross(a, b, c);
      const d2 = cross(a, b, d);
      const d3 = cross(c, d, a);
      const d4 = cross(c, d, b);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return `edges ${i + 1} and ${j + 1} cross each other`;
      if (onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d)) return `edges ${i + 1} and ${j + 1} touch each other`;
    }
  }
  if (polygonArea(points) < MIN_AREA_MM2) return "the outline has no area (its corners are in a line)";
  return null;
}

/** The stored outline of a footing's values: none, valid corners, or why the stored text can't be used. */
export function readFootingOutline(values: unknown): OutlineRead {
  const raw = values && typeof values === "object" ? (values as Record<string, unknown>)[FOOTING_OUTLINE_KEY] : undefined;
  if (raw === undefined || raw === null || raw === "") return { kind: "none" };
  let parsed: unknown;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { kind: "invalid", reason: "the stored outline is not valid JSON" };
  }
  if (!Array.isArray(parsed) || !parsed.every((c) => Array.isArray(c) && c.length === 2 && typeof c[0] === "number" && typeof c[1] === "number")) return { kind: "invalid", reason: "the stored outline is not a list of [x, y] corners" };
  const points = (parsed as [number, number][]).map(([x, y]) => ({ x, y }));
  const problem = outlineProblem(points);
  return problem ? { kind: "invalid", reason: problem } : { kind: "ok", points };
}

/** The outline as stored text: counter-clockwise, rounded to 0.001 mm. Throws in words for an invalid one. */
export function outlineText(points: readonly Pt[]): string {
  const problem = outlineProblem(points);
  if (problem) throw new Error(`This footing outline can't be used: ${problem}.`);
  const ccw = signedArea(points) < 0 ? [...points].reverse() : [...points];
  return JSON.stringify(ccw.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000]));
}

export const rotate = (p: Pt, deg: number): Pt => {
  const r = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) };
};
/** A footing's local corner in world coordinates. */
export const toWorld = (local: Pt, position: Pt, rotationDeg: number): Pt => {
  const q = rotate(local, rotationDeg);
  return { x: position.x + q.x, y: position.y + q.y };
};
export const toLocal = (world: Pt, position: Pt, rotationDeg: number): Pt => rotate({ x: world.x - position.x, y: world.y - position.y }, -rotationDeg);

/** A footing's width and depth as its schedule reads them: the outline's bounding box when stated, else its size. */
export function outlineExtent(values: unknown, size: Pt): Pt {
  const o = readFootingOutline(values);
  if (o.kind !== "ok") return size;
  const b = boundsOf(o.points);
  return { x: b.maxX - b.minX, y: b.maxY - b.minY };
}

/** Whether a point is inside or on a polygon (`slack` mm outside still counts). */
export function containsPoint(poly: readonly Pt[], p: Pt, slack = 0): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (onSegment(p, a, b)) return true;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  if (inside) return true;
  if (slack <= 0) return false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2));
    if (Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y))) <= slack) return true;
  }
  return false;
}

/* ---------- union ---------- */

export type UnionResult = { readonly ok: true; readonly points: readonly Pt[] } | { readonly ok: false; readonly reason: "disjoint" | "touch_at_point" | "hole" | "invalid"; readonly message: string };

interface Seg {
  readonly a: Pt;
  readonly b: Pt;
}

/** Cut every edge of `poly` at each point where an edge of `other` crosses it or has a corner on it. */
function split(poly: readonly Pt[], other: readonly Pt[]): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const ts: number[] = [0, 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    for (let j = 0; j < other.length; j++) {
      const c = other[j]!;
      const d = other[(j + 1) % other.length]!;
      const ex = d.x - c.x;
      const ey = d.y - c.y;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) > 1e-12 * Math.sqrt(len2) * Math.hypot(ex, ey)) {
        const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / den;
        const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / den;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
      for (const q of [c, d]) if (onSegment(q, a, b)) ts.push(((q.x - a.x) * dx + (q.y - a.y) * dy) / len2);
    }
    ts.sort((x, y) => x - y);
    let prev = a;
    for (const t of ts) {
      if (t <= 0 || t > 1) continue;
      const p = t >= 1 ? b : { x: a.x + dx * t, y: a.y + dy * t };
      if (!same(prev, p)) out.push({ a: prev, b: p });
      prev = same(prev, p) ? prev : p;
    }
  }
  return out;
}

type Where = "inside" | "outside" | "on";
function locate(poly: readonly Pt[], p: Pt): Where {
  for (let i = 0; i < poly.length; i++) if (onSegment(p, poly[i]!, poly[(i + 1) % poly.length]!)) return "on";
  return containsPoint(poly, p) ? "inside" : "outside";
}

/**
 * The exact union of two simple polygons as one simple polygon. Both are put counter-clockwise first. Edges are cut at every
 * crossing, each piece kept when it lies outside the other polygon (a piece along a shared edge is kept once when the two run
 * the same way, and dropped when they run opposite ways, which is two footprints that only share an edge), and the pieces
 * are chained into one loop. More than one loop is a hole or two separate pieces, and a corner where the chain has two ways
 * on is two pieces meeting at a point: each is refused in words rather than guessed at.
 */
export function unionPolygons(first: readonly Pt[], second: readonly Pt[]): UnionResult {
  for (const p of [first, second]) {
    const problem = outlineProblem(p);
    if (problem) return { ok: false, reason: "invalid", message: `A footprint can't be joined: ${problem}.` };
  }
  const A = signedArea(first) < 0 ? [...first].reverse() : [...first];
  const B = signedArea(second) < 0 ? [...second].reverse() : [...second];
  const kept: Seg[] = [];
  const consider = (segs: Seg[], other: readonly Pt[], isFirst: boolean) => {
    for (const s of segs) {
      const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
      const w = locate(other, mid);
      if (w === "outside") kept.push(s);
      else if (w === "on") {
        // Same direction along the other's edge: shared boundary, keep the first polygon's copy only.
        const sameWay = other.some((c, i) => {
          const d = other[(i + 1) % other.length]!;
          return onSegment(mid, c, d) && (d.x - c.x) * (s.b.x - s.a.x) + (d.y - c.y) * (s.b.y - s.a.y) > 0;
        });
        if (sameWay && isFirst) kept.push(s);
      }
    }
  };
  consider(split(A, B), B, true);
  consider(split(B, A), A, false);
  if (kept.length === 0) return { ok: false, reason: "invalid", message: "The two footprints cancel out, so there is nothing to join." };
  // Is there any contact at all? Either an edge piece was dropped as inside/shared, or the edges crossed.
  const total = split(A, B).length + split(B, A).length;
  const touched = kept.length < total || A.some((p) => locate(B, p) !== "outside") || B.some((p) => locate(A, p) !== "outside");
  // Points within SNAP_MM of each other are one corner; a rounded grid key would split a pair that straddles a cell edge.
  const reps: Pt[] = [];
  const key = (p: Pt) => {
    let i = reps.findIndex((r) => same(r, p));
    if (i < 0) i = reps.push(p) - 1;
    return String(i);
  };
  const starts = new Map<string, Seg[]>();
  for (const s of kept) {
    const k = key(s.a);
    starts.set(k, [...(starts.get(k) ?? []), s]);
  }
  if (!touched && !A.some((p) => containsPoint(B, p)) && !B.some((p) => containsPoint(A, p))) return { ok: false, reason: "disjoint", message: "The footings don't touch or overlap, so they can't be joined into one footprint." };
  for (const list of starts.values()) {
    if (list.length > 1) return { ok: false, reason: "touch_at_point", message: "The footings meet only at a corner, so their union would pinch to a point. Overlap them or share an edge before joining." };
  }
  const used = new Set<Seg>();
  const loops: Pt[][] = [];
  for (const s0 of kept) {
    if (used.has(s0)) continue;
    const loop: Pt[] = [];
    let s: Seg | undefined = s0;
    while (s && !used.has(s)) {
      used.add(s);
      loop.push(s.a);
      s = starts.get(key(s.b))?.[0];
    }
    loops.push(loop);
  }
  if (loops.length !== 1) {
    const areas = loops.map((l) => signedArea(l));
    const holes = areas.some((a) => a < 0);
    return holes
      ? { ok: false, reason: "hole", message: "Joining these footings would leave a hole (an enclosed gap) inside the footprint. A footing here is one solid outline, so fill or move one of them first." }
      : { ok: false, reason: "disjoint", message: "The footings don't join into a single piece, so they can't be joined into one footprint." };
  }
  // Drop corners that sit on a straight line between their neighbours.
  const raw = loops[0]!;
  const points = raw.filter((p, i) => {
    const prev = raw[(i + raw.length - 1) % raw.length]!;
    const next = raw[(i + 1) % raw.length]!;
    return Math.abs(cross(prev, p, next)) > SNAP_MM * Math.hypot(next.x - prev.x, next.y - prev.y);
  });
  const problem = outlineProblem(points);
  if (problem) return { ok: false, reason: "invalid", message: `The joined outline isn't a simple polygon: ${problem}.` };
  return { ok: true, points };
}

/* ---------- stepped bottoms ---------- */

/** A footing's steps: JSON list of `{ thicknessMm, outlines }`, shallowest first, corners in the footing's own frame. */
export const FOOTING_STEPS_KEY = "struct.footing_steps";
export const STEPS_MAX = 8;
export const STEPS_MAX_CORNERS = 400;
/** Two depths closer than this, mm, are one depth. */
export const STEP_MIN_DELTA_MM = 0.5;

/**
 * One depth of a footing with a stepped bottom. `outlines` is the part of the footprint that is AT LEAST `thicknessMm`
 * deep, as separate simple polygons (a deeper stretch at each end of a shallower one is two). The first step is the
 * whole footprint (the same polygon as `struct.footing_outline`) at the shallowest depth; every later step lies inside the
 * one before. Every footing's top is the same plane, so each step's concrete is the slab between its depth and the
 * next shallower one: nothing is counted twice and nothing is given a depth it does not have.
 */
export interface FootingStep {
  readonly thicknessMm: number;
  readonly outlines: readonly (readonly Pt[])[];
}
export type StepsRead = { readonly kind: "none" } | { readonly kind: "ok"; readonly steps: readonly FootingStep[] } | { readonly kind: "invalid"; readonly reason: string };

/** Why these steps can't be used, in words; null when they can. */
export function stepsProblem(steps: readonly FootingStep[]): string | null {
  if (steps.length < 2) return "a stepped bottom needs at least two depths";
  if (steps.length > STEPS_MAX) return `a stepped bottom takes at most ${STEPS_MAX} depths, and this has ${steps.length}`;
  let corners = 0;
  for (const [i, step] of steps.entries()) {
    if (!Number.isFinite(step.thicknessMm) || !(step.thicknessMm > 0)) return `depth ${i + 1} is not a positive thickness`;
    if (i > 0 && !(step.thicknessMm - steps[i - 1]!.thicknessMm >= STEP_MIN_DELTA_MM)) return `depth ${i + 1} (${step.thicknessMm} mm) is not deeper than depth ${i} (${steps[i - 1]!.thicknessMm} mm)`;
    if (step.outlines.length === 0) return `depth ${i + 1} has no footprint`;
    if (i === 0 && step.outlines.length !== 1) return "the shallowest depth is the whole footprint, which is one polygon";
    for (const [j, o] of step.outlines.entries()) {
      corners += o.length;
      const why = outlineProblem(o);
      if (why) return `depth ${i + 1}, piece ${j + 1}: ${why}`;
    }
    for (let a = 0; a < step.outlines.length; a++) {
      for (let b = a + 1; b < step.outlines.length; b++) {
        const r = unionPolygons(step.outlines[a]!, step.outlines[b]!);
        if (r.ok) return `depth ${i + 1}: pieces ${a + 1} and ${b + 1} overlap or share an edge, so they are one piece`;
        if (r.reason === "invalid" || r.reason === "hole") return `depth ${i + 1}: pieces ${a + 1} and ${b + 1} can't sit together (${r.message})`;
      }
    }
    if (i > 0) {
      const above = steps[i - 1]!.outlines;
      for (const o of step.outlines) if (o.some((q) => !above.some((u) => containsPoint(u, q, SNAP_MM)))) return `depth ${i + 1} reaches outside the shallower depth above it`;
    }
  }
  if (corners > STEPS_MAX_CORNERS) return `the steps have ${corners} corners in all, over the ${STEPS_MAX_CORNERS} allowed`;
  return null;
}

/** The stored steps of a footing's values: none, valid steps, or why the stored text can't be used. */
export function readFootingSteps(values: unknown): StepsRead {
  const raw = values && typeof values === "object" ? (values as Record<string, unknown>)[FOOTING_STEPS_KEY] : undefined;
  if (raw === undefined || raw === null || raw === "") return { kind: "none" };
  let parsed: unknown;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { kind: "invalid", reason: "the stored steps are not valid JSON" };
  }
  const corner = (c: unknown): c is [number, number] => Array.isArray(c) && c.length === 2 && typeof c[0] === "number" && typeof c[1] === "number";
  if (!Array.isArray(parsed) || !parsed.every((s) => s && typeof s === "object" && typeof (s as { thicknessMm?: unknown }).thicknessMm === "number" && Array.isArray((s as { outlines?: unknown }).outlines) && (s as { outlines: unknown[] }).outlines.every((o) => Array.isArray(o) && o.every(corner)))) {
    return { kind: "invalid", reason: "the stored steps are not a list of { thicknessMm, outlines }" };
  }
  const steps: FootingStep[] = (parsed as { thicknessMm: number; outlines: [number, number][][] }[]).map((s) => ({ thicknessMm: s.thicknessMm, outlines: s.outlines.map((o) => o.map(([x, y]) => ({ x, y }))) }));
  const problem = stepsProblem(steps);
  return problem ? { kind: "invalid", reason: problem } : { kind: "ok", steps };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** Steps as stored text: pieces counter-clockwise, rounded to 0.001 mm. Throws in words for steps that can't be used. */
export function stepsText(steps: readonly FootingStep[]): string {
  const problem = stepsProblem(steps);
  if (problem) throw new Error(`These footing steps can't be used: ${problem}.`);
  return JSON.stringify(steps.map((s) => ({ thicknessMm: r3(s.thicknessMm), outlines: s.outlines.map((o) => (signedArea(o) < 0 ? [...o].reverse() : [...o]).map((p) => [r3(p.x), r3(p.y)])) })));
}

/** The footing's concrete, mm³: each depth's slab (its depth less the shallower one's) over the area that deep. Exact; counts nothing twice. */
export function stepsVolumeMm3(steps: readonly FootingStep[]): number {
  let volume = 0;
  let above = 0;
  for (const s of steps) {
    volume += s.outlines.reduce((a, o) => a + polygonArea(o), 0) * (s.thicknessMm - above);
    above = s.thicknessMm;
  }
  return volume;
}

/** The deepest bottom of a stepped footing, mm below its top. */
export const stepsDeepestMm = (steps: readonly FootingStep[]): number => steps[steps.length - 1]!.thicknessMm;

export type RegionResult = { readonly ok: true; readonly pieces: readonly (readonly Pt[])[] } | { readonly ok: false; readonly message: string };

/**
 * The union of several simple polygons as separate simple polygons: overlapping or edge-sharing ones are merged,
 * ones apart or meeting only at a corner stay separate pieces. A union that would enclose a hole is refused in words,
 * because a footing piece here is one solid outline.
 */
export function unionRegion(polys: readonly (readonly Pt[])[]): RegionResult {
  let pieces: Pt[][] = polys.map((p) => (signedArea(p) < 0 ? [...p].reverse() : [...p]));
  for (const p of pieces) {
    const why = outlineProblem(p);
    if (why) return { ok: false, message: `A footprint can't be used: ${why}.` };
  }
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const r = unionPolygons(pieces[i]!, pieces[j]!);
        if (r.ok) {
          pieces = [...pieces.filter((_, k) => k !== i && k !== j), [...r.points]];
          merged = true;
          break outer;
        }
        if (r.reason === "hole" || r.reason === "invalid") return { ok: false, message: r.message };
      }
    }
  }
  return { ok: true, pieces };
}
