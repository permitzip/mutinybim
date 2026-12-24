/**
 * A cut wall as one closed body: its two faces, each with its holes, and the
 * sides between them. Nothing is drawn inside the wall. Drawn as the kernel's
 * blocks, every pair that touches has two sides buried there, and they show
 * along the seam as strips the full height of the wall. Pure, no three.js.
 */
import { signedPolygonArea, triangulatePolygon2, type ElementId, type HostElevation, type Vec2 } from "@permitzip/bim-kernel";
import { MM, type Vec3Tuple } from "./coords";
import type { Solid } from "./native-geometry";

/** Corners within this of a wall's end (mm) are on it. */
const END_MM = 0.02;

/** A ring on the face at one depth: at a mitred end its corners slide along the wall's base and top to where that face ends. */
function slideEnds(ring: readonly Vec2[], from: readonly [number, number], to: readonly [number, number]): readonly Vec2[] {
  if (from[0] === to[0] && from[1] === to[1]) return ring;
  const endOf = (p: Vec2): 0 | 1 | null => (Math.abs(p.x - from[0]) <= END_MM ? 0 : Math.abs(p.x - from[1]) <= END_MM ? 1 : null);
  return ring.map((p, i) => {
    const end = endOf(p);
    if (end === null) return p;
    const x = to[end];
    const along = [ring[(i + ring.length - 1) % ring.length], ring[(i + 1) % ring.length]].find((q) => q && endOf(q) !== end);
    return { x, y: along ? p.y + ((along.y - p.y) * (x - p.x)) / (along.x - p.x) : p.y };
  });
}

const turn = (o: Vec2, a: Vec2, b: Vec2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const same = (a: Vec2, b: Vec2): boolean => a.x === b.x && a.y === b.y;

/** Whether an edge stops the straight cut from `p` to `q`: crosses it, or has a corner on it. */
function blocksCut(p: Vec2, q: Vec2, a: Vec2, b: Vec2): boolean {
  const pa = turn(p, q, a), pb = turn(p, q, b);
  const on = (c: Vec2, side: number) => side === 0 && !same(c, p) && !same(c, q) && (c.x - p.x) * (c.x - q.x) + (c.y - p.y) * (c.y - q.y) < 0;
  if (on(a, pa) || on(b, pb)) return true;
  return pa * pb < 0 && turn(a, b, p) * turn(a, b, q) < 0;
}

/**
 * A counter-clockwise outline and its clockwise holes as one ring, cut open from each hole to the nearest corner it
 * can see. Holes are taken from the left, so what lies left of each is already in the ring and one corner of it is
 * always in sight. A corner where two cuts meet is in the ring twice, and only the copy facing the hole will do.
 */
function openHoles(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[]): readonly Vec2[] | null {
  let ring = [...outline];
  const left = holes
    .map((hole) => {
      const first = hole.reduce((best, p, i) => (p.x < (hole[best] as Vec2).x ? i : best), 0);
      return [...hole.slice(first), ...hole.slice(0, first)];
    })
    .sort((a, b) => (a[0] as Vec2).x - (b[0] as Vec2).x);
  for (const [n, hole] of left.entries()) {
    const from = hole[0] as Vec2;
    const stops = (to: Vec2, r: readonly Vec2[]) => r.some((a, i) => blocksCut(from, to, a, r[(i + 1) % r.length] as Vec2));
    const facing = (i: number): boolean => {
      const before = ring[(i + ring.length - 1) % ring.length] as Vec2, at = ring[i] as Vec2, after = ring[(i + 1) % ring.length] as Vec2;
      const leaving = turn(at, after, from) > 0, arriving = turn(before, at, from) > 0;
      return turn(before, at, after) > 0 ? leaving && arriving : leaving || arriving;
    };
    const far = (i: number) => Math.hypot((ring[i] as Vec2).x - from.x, (ring[i] as Vec2).y - from.y);
    const at = ring
      .map((_, i) => i)
      .filter((i) => (ring[i] as Vec2).x <= from.x)
      .sort((a, b) => far(a) - far(b))
      .find((i) => facing(i) && !stops(ring[i] as Vec2, ring) && !left.slice(n).some((r) => stops(ring[i] as Vec2, r)));
    if (at === undefined) return null;
    ring = [...ring.slice(0, at + 1), ...hole, from, ...ring.slice(at)];
  }
  return ring;
}

/** Triangles over a ring less its holes, counter-clockwise; null when they don't cover it exactly. */
function coverFace(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[]): { readonly points: readonly Vec2[]; readonly triangles: readonly number[] } | null {
  const points = openHoles(outline, holes);
  if (!points) return null;
  const triangles = triangulatePolygon2(points);
  let twice = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const a = points[triangles[t] as number] as Vec2;
    const b = points[triangles[t + 1] as number] as Vec2;
    const c = points[triangles[t + 2] as number] as Vec2;
    twice += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  }
  const area = holes.reduce((sum, h) => sum - Math.abs(signedPolygonArea(h)), Math.abs(signedPolygonArea(outline)));
  return triangles.length > 0 && Math.abs(twice / 2 - area) <= 1e-6 * area ? { points, triangles } : null;
}

/**
 * The part of a wall between two depths, `d0` < `d1`, in mm to the left of its line. `floorMm` is what the elevation's
 * heights are measured from. Null when a face can't be covered: draw the blocks.
 */
export function wallPlateSolid(elementId: ElementId, version: number, { joins, areas }: HostElevation, floorMm: number, d0: number, d1: number): Solid | null {
  const { startLeft, startRight, endLeft, endRight } = joins.faces;
  const ends = [Math.min(startLeft, startRight), Math.max(endLeft, endRight)] as const;
  const endsAt = (d: number): readonly [number, number] => {
    const t = d / joins.widthMm + 0.5;
    return [startRight + (startLeft - startRight) * t, endRight + (endLeft - endRight) * t];
  };
  const bodies: { readonly faces: readonly { readonly points: readonly Vec2[]; readonly triangles: readonly number[] }[]; readonly rings: readonly (readonly [readonly Vec2[], readonly Vec2[]])[] }[] = [];
  let corners = 0;
  let indexCount = 0;
  for (const { outline, holes } of areas) {
    const [o0, o1] = [slideEnds(outline, ends, endsAt(d0)), slideEnds(outline, ends, endsAt(d1))];
    const right = coverFace(o0, holes);
    const left = o1 === o0 ? right : coverFace(o1, holes);
    if (!right || !left) return null;
    const rings = [[o0, o1] as const, ...holes.map((h) => [h, h] as const)];
    const edges = rings.reduce((sum, [ring]) => sum + ring.length, 0);
    bodies.push({ faces: [right, left], rings });
    corners += right.points.length + left.points.length + 4 * edges;
    indexCount += right.triangles.length + left.triangles.length + 6 * edges;
  }
  if (indexCount === 0) return null;

  const world = new Float64Array(corners * 3);
  const indices = new Uint32Array(indexCount);
  const prismEnds: number[] = [];
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let v = 0;
  let w = 0;
  // Every face has its own corners, so the viewer's normals stay flat. Scene axes as `kernelToScene`.
  const corner = (p: Vec2, d: number): number => {
    const at = [
      (joins.start.x + joins.u.x * p.x + joins.n.x * d) * MM,
      (floorMm + p.y) * MM,
      -(joins.start.y + joins.u.y * p.x + joins.n.y * d) * MM,
    ] as const;
    for (const axis of [0, 1, 2] as const) {
      world[v * 3 + axis] = at[axis];
      lo[axis] = Math.min(lo[axis], at[axis]);
      hi[axis] = Math.max(hi[axis], at[axis]);
    }
    return v++;
  };
  for (const { faces, rings } of bodies) {
    // Counter-clockwise along the wall and up faces right, so the left face turns the other way.
    faces.forEach(({ points, triangles }, side) => {
      const first = v;
      for (const p of points) corner(p, side === 0 ? d0 : d1);
      for (let t = 0; t < triangles.length; t += 3) {
        indices[w++] = first + (triangles[t] as number);
        indices[w++] = first + (triangles[t + 1 + side] as number);
        indices[w++] = first + (triangles[t + 2 - side] as number);
      }
    });
    for (const [r0, r1] of rings) {
      for (let i = 0; i < r0.length; i++) {
        const k = (i + 1) % r0.length;
        const a = corner(r0[i] as Vec2, d0);
        const b = corner(r1[i] as Vec2, d1);
        const c = corner(r1[k] as Vec2, d1);
        const d = corner(r0[k] as Vec2, d0);
        indices.set([a, b, c, a, c, d], w);
        w += 6;
      }
    }
    prismEnds.push(w);
  }
  const center: Vec3Tuple = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const positions = Float32Array.from(world, (value, i) => value - (center[i % 3] as number));
  return { elementId, version, group: "wall", shape: "mesh", center, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], yaw: 0, mesh: { positions, indices, prismEnds } };
}
