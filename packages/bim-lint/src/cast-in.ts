// SPDX-License-Identifier: Apache-2.0
import type { BimElement } from "@permitzip/bim-kernel";
import { aabbOfPoints, aabbOverlap, distance, facetDepthMm, growAabb, planarHull, type Convex, type P3 } from "./geometry/convex";
import { boreEntries } from "./shapes";

/**
 * A part cast into another element (`PartInstance.castInId`: a reinforcing
 * cage in its pier) overlaps that one element by design. Only what stands
 * inside it is by design: what comes out is measured here and is reported.
 *
 * A sleeve is the other way round. It is hollow right through, and has to come
 * out at both faces of its host (`seatOf`). Where it does, the concrete was
 * poured round it, so what stands in its bore meets no concrete (`inBoreOf`).
 */

/** The one element a part says it is cast into. */
export function castInHost(el: BimElement | undefined): string | undefined {
  return el?.kind === "part" ? el.castInId : undefined;
}

/** True when either of a pair says it is cast into the other. */
export function isCastInPair(a: BimElement | undefined, b: BimElement | undefined): boolean {
  return !!a && !!b && (castInHost(a) === b.id || castInHost(b) === a.id);
}

interface Plane {
  readonly n: P3;
  readonly at: number;
}

const dot = (a: P3, b: P3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** Below this a piece cut off is only rounding, mm. */
const EPS_MM = 1e-6;

/** The faces of a convex piece, each moved out by `growMm`. A piece keeps one normal for two opposite faces. */
function planesOf(piece: Convex, growMm: number): Plane[] {
  return piece.normals.flatMap((n) => {
    let lo = Infinity, hi = -Infinity;
    for (const p of piece.points) {
      const d = dot(n, p);
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    return [{ n, at: hi + growMm }, { n: { x: -n.x, y: -n.y, z: -n.z }, at: growMm - lo }];
  });
}

/** The corners of a convex piece on each side of a plane. Null: nothing there. */
function splitAt(points: readonly P3[], { n, at }: Plane): { readonly out: readonly P3[] | null; readonly kept: readonly P3[] | null } {
  const past = points.map((p) => dot(n, p) - at);
  if (past.every((d) => d <= EPS_MM)) return { out: null, kept: points };
  if (past.every((d) => d >= -EPS_MM)) return { out: points, kept: null };
  const [ax, ay, az] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
  const u = ax >= ay && ax >= az ? "y" : "x";
  const v = az > ax && az > ay ? "y" : "z";
  const cut: { x: number; y: number; point: P3 }[] = [];
  for (const [i, p] of points.entries()) {
    const dp = past[i] ?? 0;
    if (dp <= 0) continue;
    for (const [j, q] of points.entries()) {
      const dq = past[j] ?? 0;
      if (dq > 0) continue;
      const t = dp / (dp - dq);
      const point = { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y), z: p.z + t * (q.z - p.z) };
      cut.push({ x: point[u], y: point[v], point });
    }
  }
  const rim = planarHull(cut).map(({ point }) => point);
  return { out: [...points.filter((_, i) => (past[i] ?? 0) > 0), ...rim], kept: [...points.filter((_, i) => (past[i] ?? 0) < 0), ...rim] };
}

/** How far a cast-in part stands out of its host, and where. */
export interface PastHost {
  /** The farthest any of it is from the host's solid, mm. */
  readonly mm: number;
  readonly at: P3;
  /** None of it is in the host. */
  readonly whollyOut: boolean;
}

/**
 * What of `part` stands more than `toleranceMm` outside `host`. The host is
 * all its pieces together, so a bar crossing from one lift or footing step to
 * the next is inside, and one in a hole or notch in it is not. Null: it all
 * stands in the host.
 */
export function pastHost(part: readonly Convex[], host: readonly Convex[], toleranceMm: number): PastHost | null {
  // A round host is drawn by corners on its curve, so its real side stands this much past them.
  const grow = toleranceMm + facetDepthMm(host);
  const solids = host.map((piece) => ({ piece, box: growAabb(aabbOfPoints(piece.points), grow), planes: planesOf(piece, grow) }));
  let worst: { mm: number; at: P3 } | null = null;
  let inside = false;
  for (const { points } of part) {
    let left: (readonly P3[])[] = [points];
    for (const solid of solids) {
      if (!left.length) break;
      const next: (readonly P3[])[] = [];
      for (const bit of left) {
        if (!aabbOverlap(aabbOfPoints(bit), solid.box)) {
          next.push(bit);
          continue;
        }
        const outs: (readonly P3[])[] = [];
        let kept: readonly P3[] | null = bit;
        for (const plane of solid.planes) {
          if (!kept) break;
          const split = splitAt(kept, plane);
          if (split.out) outs.push(split.out);
          kept = split.kept;
        }
        // Nothing of it in this solid: keep it whole, not in the pieces the planes cut.
        if (!kept) next.push(bit);
        else {
          inside = true;
          next.push(...outs);
        }
      }
      left = next;
    }
    for (const at of left.flat()) {
      const mm = Math.min(...host.map((piece) => distance({ points: [at], normals: [], edges: [] }, piece)));
      if (!worst || mm > worst.mm) worst = { mm, at };
    }
  }
  return worst && { ...worst, whollyOut: !inside };
}

/** A stretch of a line inside a host, from and to, mm along it. */
type Stretch = readonly [from: number, to: number];

/** Where the endless line through `a` and `b` is inside a host's solid, in order, touching pieces joined. */
function stretchesIn(a: P3, b: P3, host: readonly Convex[]): Stretch[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: (b.z - a.z) / length };
  const found: Stretch[] = [];
  for (const piece of host) {
    let from = -Infinity, to = Infinity;
    for (const { n, at } of planesOf(piece, 0)) {
      const rate = dot(n, u), room = at - dot(n, a);
      if (Math.abs(rate) < 1e-9) {
        if (room < 0) to = -Infinity;
      } else if (rate > 0) to = Math.min(to, room / rate);
      else from = Math.max(from, room / rate);
    }
    if (to - from > EPS_MM) found.push([from, to]);
  }
  const joined: Stretch[] = [];
  for (const next of found.sort((p, q) => p[0] - q[0])) {
    const last = joined.at(-1);
    if (last && next[0] <= last[1] + EPS_MM) joined[joined.length - 1] = [last[0], Math.max(last[1], next[1])];
    else joined.push(next);
  }
  return joined;
}

/** A sleeve that goes right through its host. */
export interface SeatedSleeve {
  readonly origin: P3;
  /** Unit direction of its bore, from the entry end. */
  readonly axis: P3;
  /** The part of its length that is in the host, mm from the entry end. */
  readonly from: number;
  readonly to: number;
}

/** Why a sleeve doesn't go right through the host it is cast into. */
export interface UnseatedSleeve {
  /** `out`: none of it is in the host. `partly`: one side of it is past the host's edge. `short`: an end stops inside. */
  readonly fault: "out" | "partly" | "short";
  /** How much host is left past the end that stops short, mm. */
  readonly mm: number;
  readonly at: P3;
}

/**
 * How a hollow part stands in the host it is cast into. Every line along its
 * wall has to enter the host and leave it again within the sleeve's length.
 * Null: the part has no bore, so it is no sleeve.
 */
export function seatOf(sleeve: readonly Convex[], host: readonly Convex[], toleranceMm: number): SeatedSleeve | UnseatedSleeve | null {
  if (boreEntries(sleeve).length === 0) return null;
  const lines = sleeve.flatMap(({ points }) => {
    const half = points.length / 2;
    return points.slice(0, half).flatMap((a, i) => {
      const b = points[i + half];
      return b ? [{ a, b }] : [];
    });
  });
  const first = lines[0];
  if (!first) return null;
  const length = Math.hypot(first.b.x - first.a.x, first.b.y - first.a.y, first.b.z - first.a.z);
  let from = Infinity, to = -Infinity, short = 0, shortAt = first.a, missed: P3 | null = null, touched = false;
  for (const { a, b } of lines) {
    const inside = stretchesIn(a, b, host).filter(([lo, hi]) => Math.min(hi, length) - Math.max(lo, 0) > toleranceMm);
    if (inside.length === 0) missed ??= a;
    for (const [lo, hi] of inside) {
      touched = true;
      from = Math.min(from, lo);
      to = Math.max(to, hi);
      if (-lo > short) [short, shortAt] = [-lo, a];
      if (hi - length > short) [short, shortAt] = [hi - length, b];
    }
  }
  if (!touched) return { fault: "out", mm: 0, at: first.a };
  if (missed) return { fault: "partly", mm: 0, at: missed };
  if (short > toleranceMm) return { fault: "short", mm: short, at: shortAt };
  const { a, b } = first;
  return { origin: a, axis: { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: (b.z - a.z) / length }, from, to };
}

/**
 * Whether all of a body that is level with the host, along the sleeve, stands
 * in the sleeve's bore. Then it meets the sleeve's air and not the host. A
 * body that only just fits is let through: whether it hits the sleeve itself is
 * the clash check between those two.
 */
export function inBoreOf(body: readonly Convex[], sleeve: readonly Convex[], seat: SeatedSleeve): boolean {
  const { axis, origin } = seat;
  const start = dot(axis, origin);
  const near: Plane = { n: { x: -axis.x, y: -axis.y, z: -axis.z }, at: -(start + seat.from) };
  const far: Plane = { n: axis, at: start + seat.to };
  // Seen along the bore: drop the axis's largest component. A straight line stays straight.
  const [ax, ay, az] = [Math.abs(axis.x), Math.abs(axis.y), Math.abs(axis.z)];
  const flat = (p: P3) => {
    const t = dot(axis, p) - start;
    const q = { x: p.x - t * axis.x, y: p.y - t * axis.y, z: p.z - t * axis.z };
    return ax >= ay && ax >= az ? { u: q.y, v: q.z } : ay >= az ? { u: q.x, v: q.z } : { u: q.x, v: q.y };
  };
  const slack = facetDepthMm(sleeve) + facetDepthMm(body) + 0.5;
  const level = body.flatMap(({ points }) => {
    const past = splitAt(points, near).kept;
    return (past && splitAt(past, far).kept) ?? [];
  }).map(flat);
  return level.length > 0 && boreEntries(sleeve).some((ring) => {
    const rim = planarHull(ring.map((p) => { const { u, v } = flat(p); return { x: u, y: v }; }));
    // A bore with a corner turned inwards isn't its own hull: say nothing about it.
    if (rim.length < 3 || rim.length < new Set(ring.map((p) => { const { u, v } = flat(p); return `${u.toFixed(3)},${v.toFixed(3)}`; })).size) return false;
    const turn = Math.sign(rim.reduce((sum, p, i) => { const q = rim[(i + 1) % rim.length] ?? p; return sum + p.x * q.y - q.x * p.y; }, 0));
    return level.every(({ u, v }) => rim.every((p, i) => {
      const q = rim[(i + 1) % rim.length] ?? p;
      const side = Math.hypot(q.x - p.x, q.y - p.y);
      return side < 1e-9 || (turn * ((q.x - p.x) * (v - p.y) - (q.y - p.y) * (u - p.x))) / side >= -slack;
    }));
  });
}
