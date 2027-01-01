// SPDX-License-Identifier: Apache-2.0
import type { SectionPoint } from "@permitzip/bim-kernel";

/**
 * What a cross-section is, read from its own contour: a wide flange, channel, angle, rectangular or round tube, with its
 * thicknesses, slopes and corner radii measured on it. Nothing here knows the size of any rolled shape. A contour that is
 * not one of these shapes throughout is not forced into one. Millimeters.
 */
export const SECTION_KINDS = ["I", "C", "L", "RHS", "CHS"] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];
/**
 * The sizes of a section as its own piece has it: depth along v, width along u. A channel's web is at the low side of u,
 * an angle's heel at the low side of both with its longer leg along v, and a tube's longer side is along v.
 */
export interface SectionSizes {
  readonly kind: SectionKind; readonly depth: number; readonly width: number;
  /** A web, an angle's leg or a tube's wall. */
  readonly web: number;
  /** In the middle of the part that stands out, where a flange slopes. */
  readonly flange: number;
  /** How much a flange thickens for each unit toward its web. */
  readonly slope: number;
  /** The curve between web and flange or between two legs, and at the tips. A tube has an outside and an inside corner. */
  readonly root: number; readonly toe: number; readonly outside: number; readonly inside: number;
}
/** How the contour in the model lies against the piece's own axes: quarter turns, and turned over. */
export interface SectionLie { readonly quarters: 0 | 1 | 2 | 3; readonly mirrored: boolean }
type Ring = readonly SectionPoint[];
interface Corner extends SectionPoint { readonly r: number }

/** A corner on the model's contour may be this far from the shape it is read as, mm. The model keeps 0.01. */
const ON_SHAPE_MM = 0.1;
/** A curve drawn as short lines may cut this far inside the true one, mm. */
const CHORD_MM = 0.5;
const ROUND_SIDES = 16;

export const ringArea = (ring: Ring): number => ring.reduce((n, p, i) => { const q = ring[(i + 1) % ring.length] ?? p; return n + (p.x * q.y - q.x * p.y) / 2; }, 0);
const box = (ring: Ring) => { const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };

/** The sharp corners of a shape with the radius at each, outside first and counter-clockwise. A round tube has none. */
function cornersOf(s: SectionSizes): readonly (readonly Corner[])[] {
  const b = s.width / 2, h = s.depth / 2, at = (x: number, y: number, r = 0): Corner => ({ x, y, r });
  if (s.kind === "RHS") {
    const ring = (x: number, y: number, r: number) => [at(-x, -y, r), at(x, -y, r), at(x, y, r), at(-x, y, r)];
    return [ring(b, h, s.outside), ring(b - s.web, h - s.web, s.inside)];
  }
  if (s.kind === "L") return [[at(-b, -h), at(b, -h), at(b, s.web - h, s.toe), at(s.web - b, s.web - h, s.root), at(s.web - b, h, s.toe), at(-b, h)]];
  const out = s.kind === "I" ? (s.width - s.web) / 2 : s.width - s.web, tip = h - s.flange + (s.slope * out) / 2, root = h - s.flange - (s.slope * out) / 2;
  if (s.kind === "C") return [[at(-b, -h), at(b, -h), at(b, -tip, s.toe), at(s.web - b, -root, s.root), at(s.web - b, root, s.root), at(b, tip, s.toe), at(b, h), at(-b, h)]];
  if (s.kind === "I") { const w = s.web / 2; return [[at(-b, -h), at(b, -h), at(b, -tip, s.toe), at(w, -root, s.root), at(w, root, s.root), at(b, tip, s.toe), at(b, h), at(-b, h), at(-b, tip, s.toe), at(-w, root, s.root), at(-w, -root, s.root), at(-b, -tip, s.toe)]]; }
  return [];
}

/** A rounded corner: where its curve starts and ends, its center, and half the angle between its sides. */
function curveAt(ring: readonly Corner[], i: number) {
  const n = ring.length, c = ring[i] as Corner, to = (q: Corner) => { const x = q.x - c.x, y = q.y - c.y, l = Math.hypot(x, y); return { x: x / l, y: y / l, l }; };
  const a = to(ring[(i + n - 1) % n] as Corner), z = to(ring[(i + 1) % n] as Corner), half = Math.acos(Math.max(-1, Math.min(1, a.x * z.x + a.y * z.y))) / 2, back = c.r / Math.tan(half), m = Math.hypot(a.x + z.x, a.y + z.y);
  return { c, a, z, half, back, way: { x: (a.x + z.x) / m, y: (a.y + z.y) / m }, turnsLeft: z.x * a.y - z.y * a.x > 0 };
}

/** The shape's own contour, each curve as lines that stay within `chord` of it. */
export function contourOf(s: SectionSizes, chord = 0.02): { readonly outline: Ring; readonly hole: Ring | null } {
  if (s.kind === "CHS") {
    const n = Math.min(240, Math.max(48, 4 * Math.ceil(Math.PI / 4 / Math.acos(1 - Math.min(0.5, chord / (s.depth / 2)))))), ring = (r: number) => Array.from({ length: n }, (_, i) => ({ x: r * Math.cos((2 * Math.PI * i) / n), y: r * Math.sin((2 * Math.PI * i) / n) }));
    return { outline: ring(s.depth / 2), hole: ring(s.depth / 2 - s.web) };
  }
  const rings = cornersOf(s).map((ring) => ring.flatMap((c, i): SectionPoint[] => {
    if (!(c.r > 0)) return [{ x: c.x, y: c.y }];
    const q = curveAt(ring, i), turn = Math.PI - 2 * q.half, steps = Math.max(2, Math.ceil(turn / (2 * Math.acos(1 - Math.min(0.5, chord / c.r))))), k = c.r / Math.sin(q.half), center = { x: c.x + q.way.x * k, y: c.y + q.way.y * k };
    const from = Math.atan2(c.y + q.a.y * q.back - center.y, c.x + q.a.x * q.back - center.x), sweep = q.turnsLeft ? turn : -turn;
    return Array.from({ length: steps + 1 }, (_, j) => ({ x: center.x + c.r * Math.cos(from + (sweep * j) / steps), y: center.y + c.r * Math.sin(from + (sweep * j) / steps) }));
  }));
  return { outline: rings[0] ?? [], hole: rings[1] ?? null };
}

/** The shape's own area, and the length of its outside contour, with true curves. */
export function shapeMeasures(s: SectionSizes): { readonly areaMm2: number; readonly aroundMm: number } {
  if (s.kind === "CHS") return { areaMm2: Math.PI * (s.depth - s.web) * s.web, aroundMm: Math.PI * s.depth };
  const measured = cornersOf(s).map((ring) => ring.reduce((sum, c, i) => {
    const q = curveAt(ring, i), turn = Math.PI - 2 * q.half, gone = c.r > 0 ? c.r * q.back - (c.r * c.r * turn) / 2 : 0;
    return { area: sum.area - (q.turnsLeft ? gone : -gone), around: sum.around + q.z.l - (c.r > 0 ? 2 * q.back - c.r * turn : 0) };
  }, { area: ringArea(ring), around: 0 }));
  return { areaMm2: (measured[0]?.area ?? 0) - (measured[1]?.area ?? 0), aroundMm: measured[0]?.around ?? 0 };
}

/** Where a line across the ring meets it, low to high: at one x, or at one y. */
function meets(ring: Ring, by: "x" | "y", at: number): readonly number[] {
  const other = by === "x" ? "y" : "x";
  return ring.flatMap((p, i) => { const q = ring[(i + 1) % ring.length] ?? p, a = p[by] - at, z = q[by] - at; return a < 0 === z < 0 ? [] : [p[other] + ((q[other] - p[other]) * a) / (a - z)]; }).sort((a, b) => a - b);
}
const toSegment = (p: SectionPoint, a: SectionPoint, b: SectionPoint): number => { const x = b.x - a.x, y = b.y - a.y, k = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1))); return Math.hypot(p.x - a.x - x * k, p.y - a.y - y * k); };
const farthest = (from: Ring, to: Ring): number => Math.max(...from.map((p) => Math.min(...to.map((a, i) => toSegment(p, a, to[(i + 1) % to.length] ?? a)))));

/** The radius of the curve that rounds a sharp corner, from the contour's own points on it. Zero where there are none. */
function radiusAt(points: Ring, sharp: readonly Corner[], i: number, reach: number): number {
  const q = curveAt(sharp, i), side = (w: SectionPoint, d: SectionPoint) => Math.abs(w.x * d.y - w.y * d.x), found: number[] = [];
  for (const p of points) {
    const w = { x: p.x - q.c.x, y: p.y - q.c.y }, ahead = w.x * q.way.x + w.y * q.way.y;
    if (Math.hypot(w.x, w.y) > reach || ahead <= 0 || side(w, q.a) < 0.05 || side(w, q.z) < 0.05) continue;
    // The larger circle that touches both sides and goes through this point.
    const k = 1 / Math.tan(q.half) ** 2, m = ahead / Math.sin(q.half), rest = m * m - k * (w.x ** 2 + w.y ** 2);
    if (rest >= 0) found.push((m + Math.sqrt(rest)) / k);
  }
  return found.sort((a, b) => a - b)[Math.floor(found.length / 2)] ?? 0;
}

const alike = (a: number | undefined, b: number | undefined): boolean => a !== undefined && b !== undefined && Math.abs(a - b) <= ON_SHAPE_MM;
const SHARP = { slope: 0, root: 0, toe: 0, outside: 0, inside: 0 };

/** The sizes of one kind measured on a contour that is centered and lies as that kind does, or null. */
function measure(kind: SectionKind, outline: Ring, hole: Ring | null): SectionSizes | null {
  const o = box(outline), depth = o.y1 - o.y0, width = o.x1 - o.x0;
  if (kind === "CHS") {
    const radius = (ring: Ring) => { const all = ring.map((p) => Math.hypot(p.x, p.y)), r = all.reduce((n, v) => n + v, 0) / all.length; return ring.length >= ROUND_SIDES && all.every((v) => Math.abs(v - r) <= 0.03) ? r : null; }, R = radius(outline), r = hole && radius(hole);
    return R && r && r < R ? { kind, depth: 2 * R, width: 2 * R, web: R - r, flange: R - r, ...SHARP } : null;
  }
  if (kind === "RHS") {
    if (!hole || depth < width - ON_SHAPE_MM) return null;
    const i = box(hole), wall = i.x0 - o.x0;
    if (![o.x1 - i.x1, i.y0 - o.y0, o.y1 - i.y1].every((t) => alike(t, wall))) return null;
    const flat: SectionSizes = { kind, depth, width, web: wall, flange: wall, ...SHARP }, [outer = [], inner = []] = cornersOf(flat), reach = width / 2;
    return { ...flat, outside: radiusAt(outline, outer, 0, reach), inside: radiusAt(hole, inner, 0, reach) };
  }
  if (hole) return null;
  if (kind === "L") {
    if (depth < width - ON_SHAPE_MM) return null;
    const flat = meets(outline, "x", o.x0 + width * 0.6), up = meets(outline, "y", o.y0 + depth * 0.6), t = (flat[1] ?? 0) - (flat[0] ?? 0);
    if (flat.length !== 2 || up.length !== 2 || !alike(t, (up[1] ?? 0) - (up[0] ?? 0)) || !alike(flat[0], o.y0) || !alike(up[0], o.x0)) return null;
    const s: SectionSizes = { kind, depth, width, web: t, flange: t, ...SHARP }, [ring = []] = cornersOf(s), reach = (width - t) / 2;
    return { ...s, root: radiusAt(outline, ring, 3, reach), toe: radiusAt(outline, ring, 2, t) };
  }
  const middle = meets(outline, "y", 0), web = (middle[1] ?? 0) - (middle[0] ?? 0), left = middle[0] ?? 0;
  if (middle.length !== 2 || (kind === "C" ? !alike(left, o.x0) : !alike(left, -web / 2)) || web > width / 2) return null;
  const from = left + web, out = o.x1 - from, across = (k: number) => { const y = meets(outline, "x", from + out * k); return y.length === 4 && alike(y[0], o.y0) && alike(y[3], o.y1) && alike((y[1] ?? 0) - o.y0, o.y1 - (y[2] ?? 0)) ? (y[1] ?? 0) - o.y0 : null; }, near = across(0.4), mid = across(0.5), far = across(0.6);
  if (near === null || mid === null || far === null) return null;
  const lean = (near - far) / (0.2 * out), s: SectionSizes = { kind, depth, width, web, flange: mid, ...SHARP, slope: Math.abs(lean) < 0.004 ? 0 : lean }, [ring = []] = cornersOf(s);
  return { ...s, root: radiusAt(outline, ring, 3, out * 0.6), toe: radiusAt(outline, ring, 2, out * 0.3) };
}

/** A point of the model's contour in the piece's own axes. */
export const layOver = ({ quarters, mirrored }: SectionLie) => { const [c, s] = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[quarters]; return (p: SectionPoint): SectionPoint => ({ x: (p.x * c + p.y * s) * (mirrored ? -1 : 1), y: p.y * c - p.x * s }); };
/** Kept without mirroring where it can be: a piece turned end for end is only named where no turn about its length does it. */
const LIES: readonly SectionLie[] = [false, true].flatMap((mirrored) => ([0, 2, 1, 3] as const).map((quarters) => ({ quarters, mirrored })));

export interface ReadContour { readonly sizes: SectionSizes; readonly lie: SectionLie; /** In the model's own section axes. */ readonly middle: SectionPoint; /** In the piece's own axes, about its middle, counter-clockwise. */ readonly outline: Ring; readonly hole: Ring | null }
/** The shape a contour is, or null when it is none of the ones known here. */
export function readContour(outline: Ring, hole: Ring | null): ReadContour | null {
  const b = box(outline), middle = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
  for (const kind of hole ? (["CHS", "RHS"] as const) : (["I", "C", "L"] as const)) for (const lie of LIES) {
    const over = layOver(lie), laid = (ring: Ring) => { const moved = ring.map((p) => over({ x: p.x - middle.x, y: p.y - middle.y })); return ringArea(moved) < 0 ? moved.reverse() : moved; };
    const own = laid(outline), inner = hole && laid(hole), sizes = measure(kind, own, inner);
    if (!sizes) continue;
    if (kind === "CHS") return { sizes, lie, middle, outline: own, hole: inner };
    const ideal = contourOf(sizes, 0.005), same = (got: Ring, want: Ring) => farthest(got, want) <= ON_SHAPE_MM && farthest(want, got) <= CHORD_MM;
    if (same(own, ideal.outline) && (!inner || (ideal.hole && same(inner, ideal.hole)))) return { sizes, lie, middle, outline: own, hole: inner };
  }
  return null;
}

const inside = (p: SectionPoint, ring: Ring): boolean => meets(ring, "y", p.y).filter((x) => x > p.x).length % 2 === 1;
const crosses = (a: SectionPoint, b: SectionPoint, c: SectionPoint, d: SectionPoint): boolean => { const side = (p: SectionPoint, q: SectionPoint, r: SectionPoint) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0; };
/** How far apart two filled rings are, and zero where they touch or overlap. */
export function ringsApart(a: Ring, b: Ring): number {
  const [p] = a, [q] = b, next = (ring: Ring, i: number): SectionPoint => ring[(i + 1) % ring.length] ?? { x: 0, y: 0 };
  if (!p || !q || inside(p, b) || inside(q, a) || a.some((v, i) => b.some((w, j) => crosses(v, next(a, i), w, next(b, j))))) return 0;
  const least = (from: Ring, to: Ring) => Math.min(...from.map((v) => Math.min(...to.map((w, i) => toSegment(v, w, next(to, i))))));
  return Math.min(least(a, b), least(b, a));
}
