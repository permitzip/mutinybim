// SPDX-License-Identifier: Apache-2.0
import type { Vec2 } from "@permitzip/bim-kernel";
import { z } from "zod";

/**
 * Loads on part of a steel floor or roof, placed on plan: over an area (even,
 * or falling off along a line as a snow drift does), along a line (a
 * partition), or at a point (a unit's foot). And load cases: the same framing
 * under other loads, such as snow on one side of a ridge.
 *
 * Every number is the engineer's, for the stated combination. Nothing here
 * works out how deep a drift or a pond is.
 */

const plan = z.number().finite().min(-1_000_000).max(1_000_000);
const at = z.strictObject({ x: plan, y: plan });
const amount = z.number().finite().nonnegative().max(100_000);
const words = z.string().trim().min(3).max(200);
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,15}$/, "is a short name such as P1");

export const cfsPlacedLoadSchema = z.strictObject({
  id: name,
  /** One of: an area of plan, a line, or a point. */
  area: z.array(at).min(3).max(24).optional(), line: z.tuple([at, at]).optional(), point: at.optional(),
  /** What is always there, and what may be there or not: psf on an area, plf on a line, lb at a point. */
  steady: amount.default(0), pattern: amount.default(0),
  /** The same two in service, where they differ. */
  service: z.strictObject({ steady: amount.default(0), pattern: amount.default(0) }).optional(),
  /** Areas only: all of the load where `from` is, falling evenly to this fraction of it at `to`. */
  taper: z.strictObject({ from: at, to: at, fraction: z.number().finite().min(0).max(1).default(0) }).optional(),
  /** The load cases it acts in. Absent: the first loads and every case. */
  cases: z.array(name).min(1).max(6).optional(),
  source: words,
}).refine((l) => [l.area, l.line, l.point].filter((x) => x !== undefined).length === 1, "is one of an area, a line or a point").refine((l) => !l.taper || l.area !== undefined, "tapers only over an area")
  .refine((l) => !l.taper || Math.hypot(l.taper.to.x - l.taper.from.x, l.taper.to.y - l.taper.from.y) > 1, "tapers between two different places").refine((l) => l.steady + l.pattern > 0, "has no load");
export type CfsPlacedLoad = z.output<typeof cfsPlacedLoadSchema>;

const psf = z.number().finite().nonnegative().max(2000);
const onPlan = z.strictObject({ steadyPsf: psf, patternPsf: psf, service: z.strictObject({ steadyPsf: psf.default(0), patternPsf: psf }).optional() });
export const cfsLoadCaseSchema = z.strictObject({
  id: name, label: words,
  /** In place of the first loads over the whole floor or roof. Absent: those stay. */
  everywhere: onPlan.optional(),
  /** In place of both on single roof planes, by the plane's id (f0, f1 ...). */
  planes: z.record(z.string().regex(/^(r\d{1,2})?f\d{1,3}[a-z]?$/, "is a roof plane such as f0, or r2f0 on the second of two joined roofs"), onPlan).default({}),
  source: words,
});
export type CfsLoadCase = z.output<typeof cfsLoadCaseSchema>;
export type CfsOnPlan = z.output<typeof onPlan>;

/** Steady, pattern, and both in service. */
export type Four = readonly [number, number, number, number];
export const fourOf = (l: Pick<CfsPlacedLoad, "steady" | "pattern" | "service">): Four => [l.steady, l.pattern, l.service?.steady ?? l.steady, l.service?.pattern ?? l.pattern];

/** One member the deck lies on, in its region's own frame: across at `at`, along from t0 to t1. */
export interface LoadedLine { readonly key: string; readonly at: number; readonly t0: number; readonly t1: number }
export interface LoadedRegion {
  readonly outline: readonly Vec2[];
  /** Parts another roof is built over: a load on plan there is on that roof, and not on this deck. */
  readonly covered?: readonly (readonly Vec2[])[];
  /** Along the members, and across them. */
  readonly d: Vec2; readonly c: Vec2;
  readonly lines: readonly LoadedLine[];
  readonly inside: (at: number, t: number) => boolean;
  /** Deck a member holds to one side at a place along it. */
  readonly side: (line: LoadedLine, t: number, way: 1 | -1) => number;
}
/** What a placed load puts on one member: along part of it, and at places, mm from its low end. */
export interface MemberShare { readonly strips: { readonly from: number; readonly to: number; readonly plf: Four }[]; readonly points: { readonly atMm: number; readonly lb: Four }[] }

const FT = 304.8;
/** The longest piece a load is read in along a member. */
const PIECE = 300;
const REACH = 300;
const dot = (p: Vec2, v: Vec2): number => p.x * v.x + p.y * v.y;
const times = (v: Four, f: number): Four => [v[0] * f, v[1] * f, v[2] * f, v[3] * f];

/** The lengths across the members at `t` that lie in a ring, as pairs. */
export function chords(ring: readonly Vec2[], d: Vec2, c: Vec2, t: number): [number, number][] {
  const xs = ring.flatMap((p, i) => {
    const q = ring[(i + 1) % ring.length] ?? p;
    const [tp, tq] = [dot(p, d), dot(q, d)];
    return (tp <= t) === (tq <= t) ? [] : [dot(p, c) + ((t - tp) / (tq - tp)) * (dot(q, c) - dot(p, c))];
  }).sort((a, b) => a - b);
  return xs.flatMap((x, i): [number, number][] => { const y = xs[i + 1]; return i % 2 === 0 && y !== undefined ? [[x, y]] : []; });
}

/** The same, less what another roof covers. */
const open = (ring: readonly Vec2[], r: LoadedRegion, t: number): [number, number][] => (r.covered ?? []).reduce<[number, number][]>((all, cover) => chords(cover, r.d, r.c, t).reduce((left, [c0, c1]) =>
  left.flatMap(([x0, x1]): [number, number][] => (c1 <= x0 || c0 >= x1 ? [[x0, x1]] : [...(c0 > x0 ? [[x0, c0] as [number, number]] : []), ...(c1 < x1 ? [[c1, x1] as [number, number]] : [])])), all), chords(ring, r.d, r.c, t));

/**
 * Puts a load on the members under it, and says how much of it, in lb, found none.
 *
 * An area gives each member what lies on the deck it holds, as the floor's own load does. A line or a point is carried
 * by the deck to the member on either side as a simple span would, and past the last member with its lever. No load is
 * shared any further, which a stiff deck would do.
 */
export function placeOnMembers(load: CfsPlacedLoad, regions: readonly LoadedRegion[]): { readonly on: ReadonlyMap<string, MemberShare>; readonly placedLb: number; readonly missedLb: number } {
  const on = new Map<string, MemberShare>();
  const share = (key: string): MemberShare => { const had = on.get(key); if (had) return had; const made: MemberShare = { strips: [], points: [] }; on.set(key, made); return made; };
  const four = fourOf(load);
  const both = load.steady + load.pattern;
  let placed = 0;

  if (load.area) {
    const { area, taper } = load;
    const run = taper ? { x: taper.to.x - taper.from.x, y: taper.to.y - taper.from.y } : null;
    const partAt = (p: Vec2): number => (!taper || !run ? 1 : 1 + (taper.fraction - 1) * Math.max(0, Math.min(1, ((p.x - taper.from.x) * run.x + (p.y - taper.from.y) * run.y) / (run.x ** 2 + run.y ** 2))));
    /** Loaded width of a member's own deck at one place, each length of it times how much of the load is there. */
    const width = (r: LoadedRegion, l: LoadedLine, t: number, reach = t): number => {
      const [lo, hi] = [l.at - r.side(l, t, -1), l.at + r.side(l, t, 1)];
      return open(area, r, reach).reduce((sum, [x0, x1]) => {
        const [a, b] = [Math.max(lo, x0), Math.min(hi, x1)];
        // Thirds, so a load that stops falling part of the way over is still read closely.
        return b - a < 0.01 ? sum : sum + [1, 3, 5].reduce((s, n) => { const x = a + ((b - a) * n) / 6; return s + (partAt({ x: r.c.x * x + r.d.x * reach, y: r.c.y * x + r.d.y * reach }) * (b - a)) / 3; }, 0);
      }, 0);
    };
    for (const r of regions) {
      const marks = [...area, ...r.outline, ...(r.covered ?? []).flat()].map((p) => dot(p, r.d));
      for (const l of r.lines) {
        const cuts = [...new Set([l.t0, l.t1, ...marks.filter((t) => t > l.t0 + 1 && t < l.t1 - 1)])].sort((a, b) => a - b);
        for (const [i, t1] of cuts.slice(1).entries()) {
          const t0 = cuts[i] ?? t1;
          const n = Math.max(1, Math.ceil((t1 - t0) / PIECE));
          for (let k = 0; k < n; k++) {
            const [from, to] = [t0 + ((t1 - t0) * k) / n, t0 + ((t1 - t0) * (k + 1)) / n];
            const w = width(r, l, (from + to) / 2);
            if (w < 0.01) continue;
            const strips = share(l.key).strips;
            const last = strips[strips.length - 1];
            const plf = times(four, w / FT);
            if (last && Math.abs(last.to - (from - l.t0)) < 0.01 && last.plf.every((v, j) => Math.abs(v - (plf[j] ?? 0)) < 1e-6)) strips[strips.length - 1] = { ...last, to: to - l.t0 };
            else strips.push({ from: from - l.t0, to: to - l.t0, plf });
            placed += (both * w * (to - from)) / FT ** 2;
          }
        }
        // Deck past a member's end that is still its own: over a header, a rim or half a ridge.
        for (const [end, way] of [[l.t0, -1], [l.t1, 1]] as const) {
          let gap = 0;
          while (gap < REACH && r.inside(l.at, end + way * (gap + 5)) && !r.lines.some((o) => o !== l && Math.abs(o.at - l.at) < 5 && end + way * (gap + 5) > o.t0 && end + way * (gap + 5) < o.t1)) gap += 10;
          if (gap < 1 || gap >= REACH) continue;
          // Between two members end to end, half each.
          const met = r.lines.some((o) => o !== l && Math.abs(o.at - l.at) < 5 && Math.abs((way > 0 ? o.t0 : o.t1) - end) < REACH);
          const reach = met ? gap / 2 : gap;
          const w = width(r, l, end - way * 2, end + (way * reach) / 2);
          if (w < 0.01) continue;
          const lb = (w * reach) / FT ** 2;
          share(l.key).points.push({ atMm: end - l.t0, lb: times(four, lb) });
          placed += both * lb;
        }
      }
    }
    // What the whole of it weighs, by the same reading: square pieces of its own box.
    return { on, placedLb: placed, missedLb: Math.max(0, both * weigh(area, partAt) - placed) };
  }

  /** A little of a line, or a point, to the members either side. False when no deck is there. */
  const drop = (p: Vec2, amountOf: Four, spread: number): boolean => {
    for (const r of regions) {
      const [x, t] = [dot(p, r.c), dot(p, r.d)];
      if (!r.inside(x, t) || (r.covered ?? []).some((c) => chords(c, r.d, r.c, t).some(([x0, x1]) => x > x0 && x < x1))) continue;
      const near = r.lines.map((l) => ({ l, off: l.at - x, past: Math.max(0, l.t0 - t, t - l.t1) })).filter((n) => n.past < REACH);
      const left = near.filter((n) => n.off <= 0.5).sort((a, b) => b.off - a.off || a.past - b.past)[0];
      const right = near.filter((n) => n.off > 0.5).sort((a, b) => a.off - b.off || a.past - b.past)[0];
      const give = (n: NonNullable<typeof left>, f: number) => { if (f > 1e-9) put(n.l, Math.max(n.l.t0, Math.min(n.l.t1, t)) - n.l.t0, times(amountOf, f), spread); };
      if (left && right) {
        if (left.off > -0.5) give(left, 1);
        else { const gap = right.off - left.off; give(left, right.off / gap); give(right, -left.off / gap); }
        return true;
      }
      const last = left ?? right;
      if (!last) continue;
      // Past the last member the deck levers on it from the one before.
      const before = near.filter((n) => Math.abs(n.l.at - last.l.at) > 1).sort((a, b) => Math.abs(a.l.at - last.l.at) - Math.abs(b.l.at - last.l.at))[0];
      give(last, 1 + (before ? Math.abs(last.off) / Math.abs(before.l.at - last.l.at) : 0));
      return true;
    }
    return false;
  };
  const pieces = new Map<string, Map<number, { at: number; lb: Four; lo: number; hi: number }>>();
  const put = (l: LoadedLine, atMm: number, lb: Four, spread: number): void => {
    if (!spread) { share(l.key).points.push({ atMm, lb }); return; }
    const own = pieces.get(l.key) ?? new Map<number, { at: number; lb: Four; lo: number; hi: number }>();
    pieces.set(l.key, own);
    const bin = Math.floor(atMm / PIECE);
    const had = own.get(bin);
    const sum = (a: Four, b: Four): Four => [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]];
    const weight = (v: Four) => v[0] + v[1] + v[2] + v[3];
    own.set(bin, had ? { lb: sum(had.lb, lb), at: (had.at * weight(had.lb) + atMm * weight(lb)) / (weight(had.lb) + weight(lb)), lo: Math.min(had.lo, atMm), hi: Math.max(had.hi, atMm) } : { at: atMm, lb, lo: atMm, hi: atMm });
  };

  if (load.point) return drop(load.point, four, 0) ? { on, placedLb: both, missedLb: 0 } : { on, placedLb: 0, missedLb: both };
  const [a, b] = load.line ?? [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(L / 25));
  for (let k = 0; k < n; k++) {
    const f = (k + 0.5) / n;
    const lb = L / n / FT;
    if (drop({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, times(four, lb), L / n)) placed += both * lb;
  }
  // A line along a member is many small loads: they are gathered a foot at a time, each at its own middle.
  for (const [key, own] of pieces) for (const p of own.values()) share(key).points.push({ atMm: p.at, lb: p.lb });
  return { on, placedLb: placed, missedLb: Math.max(0, (both * L) / FT - placed) };
}

/** The area of a ring in square feet, each part times how much of the load is on it. */
function weigh(ring: readonly Vec2[], part: (p: Vec2) => number): number {
  const [d, c] = [{ x: 0, y: 1 }, { x: 1, y: 0 }];
  const ys = [...new Set(ring.map((p) => p.y))].sort((a, b) => a - b);
  let sum = 0;
  ys.slice(1).forEach((y1, i) => {
    const y0 = ys[i] ?? y1;
    const n = Math.max(1, Math.ceil((y1 - y0) / 50));
    for (let k = 0; k < n; k++) {
      const y = y0 + ((y1 - y0) * (k + 0.5)) / n;
      for (const [x0, x1] of chords(ring, d, c, y)) for (const m of [1, 3, 5, 7, 9]) sum += (part({ x: x0 + ((x1 - x0) * m) / 10, y }) * (x1 - x0) * (y1 - y0)) / 5 / n;
    }
  });
  return sum / FT ** 2;
}
