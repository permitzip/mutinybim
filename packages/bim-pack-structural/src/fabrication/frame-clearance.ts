// SPDX-License-Identifier: Apache-2.0
import { areaConvexPieces, clipConvexHalfPlane, fineLengthText, type SectionPoint, type UnitSystem } from "@permitzip/bim-kernel";
import type { ExpectedBase, ExpectedJoint, ExpectedMember } from "./frame-expected";
import type { JobMember, JointState, Vec3 } from "./frame-joints";
import type { ExpectedLink } from "./frame-link";
import type { BoltAccess, Fastening } from "./frame-request";
import type { LinkKind } from "./link-request";

/**
 * Whether each field bolt can be put in and tightened, by the room there is around it in the job's own steel. Four
 * separate questions: does it fit its holes, can it be pushed in from the stated side, can its nut and washers go on, and
 * does the stated tool reach what is turned. Everything moves straight along the bolt. No size of a head, nut, washer or
 * tool is known here: what is not stated is not checked, and never passes. Nothing here is about strength. Millimeters.
 */
export const CLEARANCE_QUESTIONS = ["fit", "entry", "nut", "tool"] as const;
export type ClearanceQuestion = (typeof CLEARANCE_QUESTIONS)[number];
const REACH = { words: "the tool reaches what it turns", next: "Ask the erector about a tool with a smaller envelope or turning the other end, or whoever made the connection design about another bolt line" };
export const QUESTION_WORDS: Readonly<Record<ClearanceQuestion, string>> = { fit: "the bolt fits its holes", entry: "the bolt can be put in from the stated side", nut: "the nut and washers can be put on", tool: REACH.words };
export type ClearanceResult = "PASS" | "FAIL" | "NOT CHECKED";
/** What is needed and what there is. `atLeast` means nothing was met as far as this looked. */
export interface Room { readonly required: number; readonly available: number; readonly atLeast: boolean }
export interface ClearanceAnswer {
  readonly question: ClearanceQuestion; readonly result: ClearanceResult; readonly why: string;
  /** Out from the bolt's middle, and along it from the face of the steel. */
  readonly radial: Room | null; readonly axial: Room | null;
  /** The steel in the way, or nearest to it. */
  readonly part: string | null; readonly side: "plate" | "beam_web" | null; readonly from: string | null; readonly next: string | null;
}
export interface BoltClearance { readonly bolt: number; readonly toward: Vec3; readonly answers: readonly ClearanceAnswer[] }
export interface JointClearance {
  readonly joint: string; readonly specification: string; readonly result: ClearanceResult;
  /** The worst bolt's answer to each question. */
  readonly answers: readonly (ClearanceAnswer & { readonly bolt: number })[];
  readonly bolts: readonly BoltClearance[];
  /** What a PASS here holds for, and no more. */
  readonly scenario: string; readonly method: string | null; readonly envelope: string | null;
}

const SAME = 0.001, LOOK = 150, FAR = 1500;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const go = (p: Vec3, ...steps: readonly (readonly [Vec3, number])[]): Vec3 => steps.reduce<Vec3>((s, [d, k]) => [s[0] + d[0] * k, s[1] + d[1] * k, s[2] + d[2] * k], p);
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** A convex block of steel: a flat shape pushed along a line. */
interface Block {
  readonly part: string; readonly low: readonly Vec3[]; readonly high: readonly Vec3[];
  /** Always there when these bolts go in: it is on one of the two assemblies being joined, or is a bolt of the same group. */
  readonly always: boolean;
  /** False for something known to be there whose real size nobody stated. */
  readonly sized: boolean;
}
type Named = Pick<Block, "part" | "always" | "sized">;
const block = (of: Named, ring: readonly SectionPoint[], at: Vec3, u: Vec3, v: Vec3, along: Vec3, length: number): Block => { const low = ring.map((p) => go(at, [u, p.x], [v, p.y])); return { ...of, low, high: low.map((p) => go(p, [along, length])) }; };
const slab = (x0: number, x1: number, y0: number, y1: number): readonly SectionPoint[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
/** A round bar as a many-sided one just outside it. */
const round = (r: number): readonly SectionPoint[] => Array.from({ length: 48 }, (_, i) => ({ x: (r / Math.cos(Math.PI / 48)) * Math.cos((Math.PI * i) / 24), y: (r / Math.cos(Math.PI / 48)) * Math.sin((Math.PI * i) / 24) }));

/** Bolts that go through the same steel the same way: a single plate's, or some of another connection's. */
interface Group {
  readonly key: string; readonly specification: string; readonly beam: string; readonly support: string; readonly axes: ExpectedJoint["axes"]; readonly gripMm: number;
  readonly spec: Pick<ExpectedJoint["spec"], "boltDiameter" | "holeDiameter" | "boltLength" | "plateThickness" | "fastening">;
  /** For every bolt, the middle of the steel behind the plate, and its hole that is farthest off the bolt's line. */
  readonly beamHoles: readonly Vec3[]; readonly plateHoles: readonly Vec3[]; readonly plateAt: Vec3;
  /** How many bolts of the joint come before these, and what the two sides are called. */
  readonly before: number; readonly words: Readonly<Record<"plate" | "beam_web", string>>; readonly shop: boolean;
}
const SIDES = { plate: "the plate's side", beam_web: "the beam web's side" } as const;
const PIECE_SIDE: Readonly<Record<LinkKind, string>> = { end_plate: "the end plate's side", clip_angles: "the angle's side", moment_plates: "the flange plate's side", splice_plates: "the splice plate's side" };
function linkGroups(l: ExpectedLink, specification: string, before: number): readonly Group[] {
  const parts = new Map(l.parts.map((p) => [p.id, p] as const)), sets = new Map<string, ExpectedLink["bolts"][number][]>();
  for (const b of l.bolts) { const k = JSON.stringify([b.shop, b.axis.map((v) => v.toFixed(6)), b.grip, b.length, b.through]); sets.set(k, [...(sets.get(k) ?? []), b]); }
  // One row of bolts through a splice's web or flange is one set, whichever of the two members it is in.
  let n = before;
  return [...sets.values()].map((bolts): Group => {
    const [one] = bolts as [ExpectedLink["bolts"][number]], part = parts.get(one.through[0] ?? "") as ExpectedLink["parts"][number], t = part.piece.thicknessMm, through: Vec3 = [-one.axis[0], -one.axis[1], -one.axis[2]], tilt: Vec3 = Math.abs(through[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const up = unit(go(tilt, [through, -dot(tilt, through)])), out = cross(up, through), first = n, middles = bolts.map((b) => go(b.head, [b.axis, t + (b.grip - t) / 2]));
    n += bolts.length;
    const off = (p: Vec3, q: Vec3) => { const d: Vec3 = [p[0] - q[0], p[1] - q[1], p[2] - q[2]]; return Math.hypot(...go(d, [through, -dot(d, through)])); }, nearestTo = (p: Vec3, list: readonly Vec3[]) => list.reduce<Vec3 | null>((a, b) => (a && off(a, p) <= off(b, p) ? a : b), null);
    // Each piece's own hole for this bolt. The one that is off the most decides whether the bolt goes through.
    const holes = middles.map((p) => one.through.flatMap((id) => { const h = nearestTo(p, parts.get(id)?.holes ?? l.holes.filter((q) => q.member === id).map((q) => q.at)); return h ? [h] : []; }).reduce((a, b) => (off(a, p) >= off(b, p) ? a : b), p));
    const mean = (i: 0 | 1 | 2) => middles.reduce((sum, p) => sum + p[i], 0) / middles.length;
    return { key: l.key, specification, beam: l.members[0], support: l.members[1], axes: { up, out, through }, gripMm: one.grip, beamHoles: middles, plateHoles: holes, plateAt: [mean(0), mean(1), mean(2)], before: first, shop: one.shop, words: { plate: PIECE_SIDE[l.kind], beam_web: "the other side" },
      spec: { boltDiameter: one.diameter, holeDiameter: l.spec.holeDiameter, boltLength: one.length, plateThickness: t, ...(l.spec.fastening ? { fastening: l.spec.fastening } : {}) } };
  });
}
/** The plates and angles of a connection, and its shop welds. */
function linkBlocks(l: ExpectedLink, beam: ExpectedMember | undefined, always: boolean, piecesOf: (s: JobMember["section"]) => readonly (readonly SectionPoint[])[]): readonly Block[] {
  const named = (what: string): Named => ({ part: `${what} at ${l.key}`, always, sized: true }), out: Block[] = [];
  for (const p of l.parts) {
    const { x, u, v } = p.axes, long = p.piece.lengthMm, wide = p.piece.heightMm, t = p.piece.thicknessMm;
    if (p.section) for (const ring of piecesOf(p.section)) out.push(block(named(`the ${p.role}`), ring, go(p.at, [x, -long / 2]), u, v, x, long));
    else out.push(block(named(`the ${p.role}`), slab(-long / 2, long / 2, -wide / 2, wide / 2), go(p.at, [v, -t / 2]), x, u, v, t));
    for (const w of l.welds) {
      const leg = [{ x: 0, y: 0 }, { x: w.size, y: 0 }, { x: 0, y: w.size }];
      if (w.between[1] !== p.id) continue;
      if (w.sides === "both") for (const k of [1, -1]) out.push(block(named(`the weld of the ${p.role}`), leg, go(p.at, [x, -long / 2], [u, -wide / 2], [v, (k * t) / 2]), x, [v[0] * k, v[1] * k, v[2] * k], u, wide));
      // All around the beam's end, along each edge of its section.
      else if (beam) { const { section, axes, origin } = beam.member, ring = section.outline, end = go(p.at, [v, t / 2]), at = go(origin, [axes.x, dot([end[0] - origin[0], end[1] - origin[1], end[2] - origin[2]], axes.x)]), turn = Math.sign(ring.reduce((sum, a, i) => { const b = ring[(i + 1) % ring.length] ?? a; return sum + a.x * b.y - b.x * a.y; }, 0)) || 1;
        ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length] ?? a, dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy); if (length < SAME) return; const along = go([0, 0, 0], [axes.u, dx / length], [axes.v, dy / length]), normal = go([0, 0, 0], [axes.u, (turn * dy) / length], [axes.v, (-turn * dx) / length]); out.push(block(named("the weld of the beam's end"), leg, go(at, [axes.u, a.x], [axes.v, a.y]), normal, v, along, length)); }); }
    }
  }
  return out;
}

/** A member's steel as it leaves the shop, cut back and coped. */
function memberBlocks(m: ExpectedMember, of: Named, pieces: readonly (readonly SectionPoint[])[]): readonly Block[] {
  const { axes: { x, u, v }, origin, section: s } = m.member, start = go(origin, [x, m.startCut]), length = m.piece.lengthMm, out: Block[] = [];
  const run = (from: number, to: number, shapes: readonly (readonly SectionPoint[])[]) => { if (to - from > SAME) for (const ring of shapes) if (ring.length > 2) out.push(block(of, ring, go(start, [x, from]), u, v, x, to - from)); };
  const cut = (end: "start" | "end") => m.piece.copes?.find((c) => c.end === end), a = cut("start"), z = cut("end");
  run(a?.length ?? 0, length - (z?.length ?? 0), pieces);
  for (const c of [a, z]) {
    if (!c) continue;
    const foot = s.depth / 2 - c.depth, first = c.end === "start", inner = first ? c.length : length - c.length, w = s.webThickness / 2;
    run(first ? 0 : inner, first ? c.length : length, pieces.map((ring) => clipConvexHalfPlane(ring, (p) => foot - p.y)));
    // The steel left in the cope's rounded corner lies inside this wedge.
    const back = first ? -c.radius : c.radius, corner = go(start, [x, inner], [v, foot]);
    if (c.radius > 0) out.push(block(of, [{ x: 0, y: 0 }, { x: back, y: 0 }, { x: 0, y: c.radius }], go(corner, [u, -w]), x, v, u, 2 * w));
  }
  return out;
}

function plateBlocks(j: ExpectedJoint, always: boolean): readonly Block[] {
  const { up, out, through } = j.axes, { plateWidth: w, plateHeight: h, plateThickness: t, weldSize } = j.spec, edge = go(j.plateAt, [out, -w / 2], [up, -h / 2]);
  const weld = (side: 1 | -1) => block({ part: `the weld of the plate at ${j.key}`, always, sized: true }, [{ x: 0, y: 0 }, { x: weldSize, y: 0 }, { x: 0, y: weldSize }], go(edge, [through, (side * t) / 2]), out, [through[0] * side, through[1] * side, through[2] * side], up, h);
  return [block({ part: `the plate at ${j.key}`, always, sized: true }, slab(-w / 2, w / 2, -h / 2, h / 2), go(j.plateAt, [through, -t / 2]), out, up, through, t), weld(1), weld(-1)];
}

const NONE_STATED: Fastening = {};
/** How the bolts of a joint sit, from its own stated hardware. */
function sitting(j: Group) {
  const f = j.spec.fastening ?? NONE_STATED, a: BoltAccess = f.access ?? {}, side = a.headSide, washers = f.washersPerBolt, place = (f.washerPlace ?? "").toLowerCase();
  const at = place.includes("turned") ? (a.turned ? [a.turned] : []) : (["head", "nut"] as const).filter((k) => new RegExp(`\\b${k}`).test(place));
  // One goes where the design says. Two go one on each side, or both on the one side it names.
  const split = washers === 0 ? { head: 0, nut: 0 } : washers === undefined || (washers === 1 && at.length !== 1) || (washers === 2 && !at.length) ? null : { head: at.length === 2 ? 1 : at[0] === "head" ? washers : 0, nut: at.length === 2 ? 1 : at[0] === "nut" ? washers : 0 };
  const webFace = j.gripMm - j.spec.plateThickness - (j.gripMm - j.spec.plateThickness) / 2, faces = { plate: webFace + j.spec.plateThickness, beam_web: webFace };
  return { f, a, side, washers, split, faces, stick: split && a.washerThickness !== undefined ? j.spec.boltLength - j.gripMm - (split.head + split.nut) * a.washerThickness : washers === 0 ? j.spec.boltLength - j.gripMm : null };
}
type Sitting = ReturnType<typeof sitting>;
const away = (j: Group, side: "plate" | "beam_web"): Vec3 => { const k = side === "plate" ? 1 : -1, t = j.axes.through; return [t[0] * k, t[1] * k, t[2] * k]; };
const other = (side: "plate" | "beam_web"): "plate" | "beam_web" => (side === "plate" ? "beam_web" : "plate");

/** A bolt that is already in, seen by the bolts around it: its head and its nut end. */
function boltBlocks(j: Group, i: number, s: Sitting, always: boolean): readonly Block[] {
  const at = j.beamHoles[i], { a, side, split, stick } = s, d = j.spec.boltDiameter, u = j.axes.out, v = j.axes.up;
  if (!at) return [];
  const known = side !== undefined && split !== null && stick !== null && a.headAcross !== undefined && a.headHeight !== undefined && a.nutAcross !== undefined && a.nutHeight !== undefined && (s.washers === 0 || a.washerAcross !== undefined), of: Named = { part: `${j.shop ? "a shop bolt" : `bolt ${j.before + i + 1}`} at ${j.key}`, always, sized: known };
  // Its real outline is not stated, so what comes near it is left open. Three diameters is only how far that reaches.
  if (!known) return (["plate", "beam_web"] as const).map((k) => block(of, round(1.5 * d), go(at, [away(j, k), s.faces[k]]), u, v, away(j, k), j.spec.boltLength + d));
  const washer = a.washerAcross ?? 0, thick = a.washerThickness ?? 0, end = { head: { side, r: a.headAcross ?? 0, tall: split.head * thick + (a.headHeight ?? 0), n: split.head }, nut: { side: other(side), r: a.nutAcross ?? 0, tall: split.nut * thick + Math.max(stick, (a.nutHeight ?? 0) * (s.f.nutsPerBolt ?? 1)), n: split.nut } };
  return [end.head, end.nut].flatMap((e) => { const way = away(j, e.side), face = go(at, [way, s.faces[e.side]]); return [block(of, round(e.r / 2), face, u, v, way, e.tall), ...(e.n ? [block(of, round(washer / 2), face, u, v, way, e.n * thick)] : [])]; });
}

/** A block seen along a bolt: across it in two directions, and away from the face. */
interface Seen { readonly of: Block; readonly low: readonly Vec3[]; readonly high: readonly Vec3[]; readonly from: number; readonly to: number }
const seenFrom = (b: Block, face: Vec3, u: Vec3, v: Vec3, way: Vec3): Seen => { const see = (p: Vec3): Vec3 => { const d: Vec3 = [p[0] - face[0], p[1] - face[1], p[2] - face[2]]; return [dot(d, u), dot(d, v), dot(d, way)]; }, low = b.low.map(see), high = b.high.map(see), z = [...low, ...high].map((p) => p[2]); return { of: b, low, high, from: Math.min(...z), to: Math.max(...z) }; };

/** How near the bolt's own line a block comes between two distances from the face. */
function nearest(s: Seen, from: number, to: number): number {
  if (s.to <= from + SAME || s.from >= to - SAME) return Infinity;
  const flat: SectionPoint[] = [], n = s.low.length, keep = (p: Vec3) => { if (p[2] >= from && p[2] <= to) flat.push({ x: p[0], y: p[1] }); };
  const side = (p: Vec3 | undefined, q: Vec3 | undefined) => { if (!p || !q) return; for (const z of [from, to]) if ((p[2] - z) * (q[2] - z) < 0) { const k = (z - p[2]) / (q[2] - p[2]); flat.push({ x: p[0] + (q[0] - p[0]) * k, y: p[1] + (q[1] - p[1]) * k }); } };
  for (let i = 0; i < n; i++) { const a = s.low[i], b = s.high[i]; if (a) keep(a); if (b) keep(b); side(a, s.low[(i + 1) % n]); side(b, s.high[(i + 1) % n]); side(a, b); }
  return fromMiddle(flat);
}
/** From the origin to the smallest convex shape around some points, or zero inside it. */
function fromMiddle(points: readonly SectionPoint[]): number {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y), turn = (o: SectionPoint, a: SectionPoint, b: SectionPoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: readonly SectionPoint[]) => { const out: SectionPoint[] = []; for (const p of list) { while (out.length > 1 && turn(out[out.length - 2] as SectionPoint, out[out.length - 1] as SectionPoint, p) <= 1e-9) out.pop(); out.push(p); } return out.slice(0, -1); };
  const hull = [...half(sorted), ...half([...sorted].reverse())];
  if (!hull.length) return points[0] ? Math.hypot(points[0].x, points[0].y) : Infinity;
  let inside = hull.length > 2, best = Infinity;
  hull.forEach((p, i) => { const q = hull[(i + 1) % hull.length] ?? p, x = q.x - p.x, y = q.y - p.y, k = Math.max(0, Math.min(1, -(p.x * x + p.y * y) / (x * x + y * y || 1))); best = Math.min(best, Math.hypot(p.x + x * k, p.y + y * k)); if (turn(p, q, { x: 0, y: 0 }) < 0) inside = false; });
  return inside ? 0 : best;
}
/** How far out from the face a block first comes within a distance of the bolt's line. */
function first(s: Seen, radius: number, to: number): number {
  const start = Math.max(0, s.from);
  if (nearest(s, 0, to) >= radius - SAME) return Infinity;
  let clear = start, met = to;
  for (let i = 0; i < 40; i++) { const mid = (clear + met) / 2; if (nearest(s, 0, mid) < radius - SAME) met = mid; else clear = mid; }
  return clear;
}

/** One round space that has to be empty, along the bolt from the face of the steel. */
interface Space { readonly from: number; readonly to: number; readonly radius: number }
interface Look { readonly radial: Room; readonly axial: Room; readonly part: string | null; readonly hit: Block | null; readonly open: Block | null }
/** The tightest of the spaces a step needs, with what is in it. */
function look(spaces: readonly Space[], seen: readonly Seen[], ignore: (b: Block) => boolean, settled: (b: Block) => boolean): Look {
  let worst: { readonly space: Space; readonly at: Seen | null; readonly room: number } | null = null, hit: Block | null = null, open: Block | null = null;
  const near = seen.filter((s) => !ignore(s.of));
  for (const space of spaces) for (const s of near) {
    const room = nearest(s, space.from, space.to), short = room < space.radius - SAME;
    if (short && settled(s.of)) { if (!hit || !worst || room - space.radius < worst.room - worst.space.radius) { worst = { space, at: s, room }; hit = s.of; } } else if (short) open = open ?? s.of;
    else if (!hit && room < Infinity && (!worst || room - space.radius < worst.room - worst.space.radius)) worst = { space, at: s, room };
  }
  const widest = spaces.reduce((a, b) => (b.radius > a.radius ? b : a)), space = worst?.space ?? widest, end = Math.max(...spaces.map((s) => s.to)), blocking = hit ? near.filter((s) => settled(s.of)) : near.filter((s) => settled(s.of) || !hit), limit = end + LOOK;
  const reach = Math.min(...blocking.map((s) => first(s, space.radius, limit)), Infinity), far = space.radius + LOOK, room = worst?.room ?? Infinity;
  return { hit, open, part: worst?.at?.of.part ?? null, radial: { required: space.radius, available: Math.min(room, far), atLeast: room > far }, axial: { required: hit ? space.to : end, available: Math.min(reach, limit), atLeast: reach === Infinity } };
}

const NEXT: Readonly<Record<ClearanceQuestion, string>> = {
  fit: "Ask whoever made the connection design about the hole and bolt sizes",
  entry: "Ask whoever made the connection design about the other head side, another bolt length or another bolt line",
  nut: "Ask whoever made the connection design about the bolt length, the other head side or another bolt line",
  tool: REACH.next,
};
const list = (v: readonly string[]): string => v.join(", ");
const RANK: Readonly<Record<ClearanceResult, number>> = { PASS: 0, "NOT CHECKED": 1, FAIL: 2 };
const worstOf = (r: readonly ClearanceResult[]): ClearanceResult => r.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "PASS");

export interface ClearanceInput {
  /** Every joint and base whose geometry is known, and every member with its joints' cuts, also those the job leaves out. */
  readonly joints: readonly (ExpectedJoint & { readonly specification: string })[]; readonly links: readonly (ExpectedLink & { readonly specification: string })[]; readonly bases: readonly ExpectedBase[]; readonly members: readonly ExpectedMember[];
  /** Joints that are not ready, whose steel is not known. */
  readonly open: readonly Pick<JointState, "key" | "at">[];
  /** Members of the job whose section or place is not known. */
  readonly unknown: readonly string[];
  /** How the answers give their lengths. */
  readonly units: UnitSystem;
}

export function boltClearances(input: ClearanceInput): readonly JointClearance[] {
  const shapes = new Map<JobMember["section"], readonly (readonly SectionPoint[])[]>(), spans = input.members.map((m) => { const a = m.member.origin, x = m.member.axes.x, r = Math.hypot(m.member.section.depth, m.member.section.flangeWidth) / 2; return { m, a, x, length: m.member.modelLength, r }; });
  const piecesOf = (s: JobMember["section"]) => { const had = shapes.get(s); if (had) return had; const made = areaConvexPieces(s.outline, s.hole ? [s.hole] : []); shapes.set(s, made); return made; };
  const blocks = new Map<string, readonly Block[]>(), steelOf = (m: ExpectedMember) => { const had = blocks.get(m.member.id); if (had) return had; const made = memberBlocks(m, { part: `${m.member.id}, ${m.member.section.name}`, always: false, sized: true }, piecesOf(m.member.section)); blocks.set(m.member.id, made); return made; };
  const mm = (v: number): string => fineLengthText(v, input.units), singles = input.joints.map((j): Group => ({ ...j, before: 0, words: SIDES, shop: false }));
  const count = new Map(singles.map((g) => [g.key, g.beamHoles.length])), every = [...singles, ...input.links.flatMap((l) => linkGroups(l, l.specification, count.get(l.key) ?? 0))], sits = new Map(every.map((g) => [g, sitting(g)] as const)), memberOf = new Map(input.members.map((m) => [m.member.id, m]));
  const pieces = new Map(input.links.map((l) => [l, linkBlocks(l, memberOf.get(l.members[0]), false, piecesOf)] as const));
  const found = every.filter((g) => !g.shop).map((j): JointClearance => {
    const s = sits.get(j) as Sitting, middle = j.plateAt, near = (p: Vec3, r: number) => Math.hypot(p[0] - middle[0], p[1] - middle[1], p[2] - middle[2]) <= r + FAR;
    const own = new Set([j.beam, j.support]), around: Block[] = [];
    for (const { m, a, x, length, r } of spans) {
      const k = Math.max(0, Math.min(length, dot([middle[0] - a[0], middle[1] - a[1], middle[2] - a[2]], x)));
      if (near(go(a, [x, k]), r)) around.push(...steelOf(m).map((b) => (own.has(m.member.id) ? { ...b, always: true } : b)));
    }
    // A plate is welded on in the shop, so it is there whenever the member it is on is.
    for (const q of input.joints) if (near(q.plateAt, 500)) around.push(...plateBlocks(q, own.has(q.support)));
    // Shop bolts come with their beam. Other field bolts of this joint may be in already.
    for (const q of every) if (q !== j && near(q.plateAt, 500)) around.push(...q.beamHoles.flatMap((_, i) => boltBlocks(q, i, sits.get(q) as Sitting, q.shop ? own.has(q.beam) : q.key === j.key)));
    for (const l of input.links) if (l.parts.some((p) => near(p.at, 500))) { const there = l.key === j.key || l.parts.every((p) => p.shipsOn !== null && own.has(p.shipsOn)); around.push(...(pieces.get(l) ?? []).map((b) => (there ? { ...b, always: true } : b))); }
    for (const b of input.bases) if (near(b.plateAt, 500)) {
      const { along, across, up } = b.axes, there = own.has(b.column), { plateLength: l, plateWidth: w, plateThickness: t, washerSize: q, rodProjection } = b.spec;
      around.push(block({ part: `the base plate of ${b.column}`, always: there, sized: true }, slab(-l / 2, l / 2, -w / 2, w / 2), go(b.plateAt, [up, -t / 2]), along, across, up, t));
      for (const h of b.holes) around.push(block({ part: `an anchor rod of ${b.column}`, always: there, sized: false }, slab(-q / 2, q / 2, -q / 2, q / 2), go(h, [up, t / 2]), along, across, up, rodProjection));
    }
    const vague = [...input.unknown.map((id) => `the steel of ${id} is not known`), ...input.open.filter((o) => near(o.at, 0)).map((o) => `the connection at ${o.key} is not known yet`)];
    const bolts = j.beamHoles.map((_, i) => ({ bolt: j.before + i + 1, toward: s.side ? away(j, other(s.side)) : j.axes.through, answers: boltAnswers(j, i, s, [...around, ...j.beamHoles.flatMap((_b, n) => (n === i ? [] : boltBlocks(j, n, s, true)))], vague, mm) }));
    const answers = CLEARANCE_QUESTIONS.map((q) => bolts.map((b) => ({ bolt: b.bolt, answer: b.answers.find((a) => a.question === q) as ClearanceAnswer })).reduce((a, b) => (worse(b.answer, a.answer) ? b : a))).map(({ bolt, answer }) => ({ ...answer, bolt }));
    const { a, f } = s, envelope = a.tool ? `${a.tool.name ? `${a.tool.name}, ` : ""}${a.tool.steps.map((t) => `${mm(t.diameter)} across for ${mm(t.length)}`).join(", then ")}, with ${mm(a.tool.radialClearance)} around and ${mm(a.tool.axialClearance)} behind (${SOURCE[a.tool.source.basis]}, ${a.tool.source.document} revision ${a.tool.source.revision})` : null;
    const standing = a.steelInPlace === "whole_job" ? "with all of this job's steel in place" : a.steelInPlace === "this_joint" ? "with only the two pieces it joins in place" : "whichever of this job's steel is in place";
    return { joint: j.key, specification: j.specification, result: worstOf(answers.map((x) => x.result)), answers, bolts, method: f.installation ?? null, envelope, scenario: `Field bolts put in ${s.side ? `from ${j.words[s.side]}` : "from a side nobody stated"}, straight along the bolt, ${standing}` };
  });
  return [...new Set(found.map((c) => c.joint))].map((key) => together(found.filter((c) => c.joint === key)));
}
export const SOURCE = { manufacturer_data: "maker's data, as stated", shop_envelope: "the shop's own envelope", synthetic_example: "synthetic, for tests only" } as const;
const margin = (a: ClearanceAnswer): number => (a.radial ? a.radial.available - a.radial.required : 0);
const worse = (a: ClearanceAnswer, b: ClearanceAnswer): boolean => RANK[a.result] > RANK[b.result] || (a.result === b.result && margin(a) < margin(b) - SAME);

/** One answer for a joint whose bolts go through more than one place. */
function together(all: readonly JointClearance[]): JointClearance {
  const [one, ...more] = all as [JointClearance, ...JointClearance[]], said = (of: (c: JointClearance) => string | null) => [...new Set(all.map(of).filter((v) => v !== null))].join("; ") || null;
  if (!more.length) return one;
  return { ...one, specification: [...new Set(all.map((c) => c.specification))].join(", "), result: worstOf(all.map((c) => c.result)), bolts: all.flatMap((c) => c.bolts), scenario: said((c) => c.scenario) ?? "", method: said((c) => c.method), envelope: said((c) => c.envelope),
    answers: CLEARANCE_QUESTIONS.map((q) => all.map((c) => c.answers.find((a) => a.question === q) as JointClearance["answers"][number]).reduce((a, b) => (worse(b, a) ? b : a))) };
}

function boltAnswers(j: Group, i: number, s: Sitting, around: readonly Block[], vague: readonly string[], mm: (v: number) => string): readonly ClearanceAnswer[] {
  const { a, f, side, split, washers } = s, hole = j.beamHoles[i] as Vec3, through = j.plateHoles[i] as Vec3, d = j.spec.boltDiameter, nuts = f.nutsPerBolt;
  // Off its line in one piece, a hole has that much less room for the bolt.
  const gap: Vec3 = [through[0] - hole[0], through[1] - hole[1], through[2] - hole[2]], along = dot(gap, j.axes.through), off = Math.hypot(...go(gap, [j.axes.through, -along])), free = (j.spec.holeDiameter - off) / 2, fits = free >= d / 2 - SAME;
  const none = { axial: null, part: null, side: null, from: null } as const;
  const fit: ClearanceAnswer = { question: "fit", ...none, result: fits ? "PASS" : "FAIL", radial: { required: d / 2, available: free, atLeast: false }, why: fits ? `the bolt is ${mm(2 * free - d)} smaller than its holes, which line up` : "the bolt does not go through both holes", next: fits ? null : NEXT.fit };
  const wants = (need: Readonly<Record<string, unknown>>) => Object.entries(need).flatMap(([k, v]) => (v === undefined || v === null ? [k] : []));
  const washersKnown = { washersPerBolt: washers, ...(washers === 0 ? {} : { "washerPlace (the head or the nut)": split, "access.washerAcross": a.washerAcross, "access.washerThickness": a.washerThickness }) };
  const thick = a.washerThickness ?? 0, wide = washers ? a.washerAcross ?? 0 : 0;
  // An unstated sequence matters only where steel that may not be up yet is in the way.
  const ignore = (b: Block) => a.steelInPlace === "this_joint" && !b.always, settled = (b: Block) => b.sized && (b.always || a.steelInPlace === "whole_job");
  const ask = (question: ClearanceQuestion, at: "plate" | "beam_web" | undefined, missing: readonly string[], spaces: () => readonly Space[], what: string): ClearanceAnswer => {
    const blank = { question, radial: null, axial: null, part: null, side: at ?? null, from: at ? j.words[at] : null } as const;
    if (missing.length || !at) return { ...blank, result: "NOT CHECKED", why: `not stated: ${list(missing)}`, next: `State ${list(missing)} in the connection's fastening` };
    const way = away(j, at), u = unit(j.axes.out), v = cross(way, u), face = go(hole, [way, s.faces[at]]), need = spaces(), found = look(need, around.map((b) => seenFrom(b, face, u, v, way)), ignore, settled), { radial, axial, part, hit, open } = found, shown = { question, radial, axial, part, side: at, from: j.words[at] } as const;
    if (hit) return { ...shown, result: "FAIL", why: `${what} on ${j.words[at]} needs ${mm(radial.required)} around the bolt's middle out to ${mm(axial.required)} from the steel. ${hit.part} is ${mm(radial.available)} away, from ${mm(axial.available)} out`, next: NEXT[question] };
    if (open) return { ...shown, part: open.part, result: "NOT CHECKED", why: open.sized ? `${open.part} is in the way if it is up before these bolts go in, and access.steelInPlace does not say` : `${open.part} is near, and its nut and washer sizes are not stated`, next: open.sized ? "State access.steelInPlace: whole_job or this_joint" : "State the sizes of the bolts, nuts and washers near this one" };
    if (vague.length) return { ...shown, result: "NOT CHECKED", why: `nothing known is in the way, but ${list(vague)}`, next: "Complete the job's members and connections" };
    return { ...shown, result: "PASS", why: `${what} on ${j.words[at]} has room in this job's steel, for the stated sizes only`, next: null };
  };
  const clear = a.insertClearance ?? 0, headAt = side, nutAt = side && other(side);
  const entry = ask("entry", headAt, wants({ "access.headSide": side, "access.headAcross": a.headAcross, "access.headHeight": a.headHeight, "access.insertClearance": a.insertClearance, ...washersKnown }),
    () => [{ from: 0, to: j.spec.boltLength + (a.headHeight ?? 0) + clear, radius: Math.max(a.headAcross ?? 0, split?.head ? wide : 0) / 2 + clear }], "Pushing the bolt in");
  const nutNeeds = wants({ "access.headSide": side, "access.nutAcross": a.nutAcross, "access.nutHeight": a.nutHeight, "access.insertClearance": a.insertClearance, nutsPerBolt: nuts, ...washersKnown }), tall = (a.nutHeight ?? 0) * (nuts ?? 1), stick = s.stick ?? 0, under = (split?.nut ?? 0) * thick;
  let nut = ask("nut", nutAt, nutNeeds, () => [{ from: 0, to: under + Math.max(stick, 0) + tall + clear, radius: Math.max(a.nutAcross ?? 0, split?.nut ? wide : 0) / 2 + clear }], "Fitting the nut and washers");
  if (!nutNeeds.length && stick < tall - SAME) nut = { ...nut, result: "FAIL", radial: null, axial: { required: j.spec.boltLength - stick + tall, available: j.spec.boltLength, atLeast: false }, part: null, why: `the bolt is ${mm(j.spec.boltLength)} long, and its grip, washers and nut take ${mm(j.spec.boltLength - stick + tall)}`, next: NEXT.nut };
  const turned = a.turned, toolAt = turned && side && (turned === "head" ? side : other(side)), based = (turned === "head" ? split?.head ?? 0 : split?.nut ?? 0) * thick;
  // The tool is put on over the end of the bolt, so it starts farther out than where it works.
  const travel = turned === "head" ? a.headHeight ?? 0 : Math.max(stick, tall);
  const tool = ask("tool", toolAt || undefined, wants({ "access.headSide": side, "access.turned": turned, "access.tool": a.tool, "installation (how the bolt is tightened)": f.installation, ...(turned === "head" ? { "access.headHeight": a.headHeight } : { "access.nutHeight": a.nutHeight, nutsPerBolt: nuts }), ...washersKnown }),
    () => { let from = based; return (a.tool?.steps ?? []).map((t, n, all) => { const space = { from, to: from + t.length + travel + (n === all.length - 1 ? a.tool?.axialClearance ?? 0 : 0), radius: t.diameter / 2 + (a.tool?.radialClearance ?? 0) }; from += t.length; return space; }); }, `Putting the tool on the ${turned ?? "nut"}`);
  return [fit, entry, nut, tool];
}

/** What a joint's detail says about it, in short lines. The register has the rest. */
export function clearanceWords(c: JointClearance): readonly string[] {
  const by = new Map(c.answers.map((a) => [a.question, a])), entry = by.get("entry"), tool = by.get("tool"), goesIn = worstOf([entry, by.get("nut")].map((a) => a?.result ?? "NOT CHECKED")), open = c.answers.filter((a) => a.result === "NOT CHECKED"), unstated = open.some((a) => a.why.startsWith("not stated"));
  return [
    `Room for bolts to go in${entry?.from ? ` from ${entry.from}` : ""}: ${goesIn}.`,
    `Room to tighten them${tool?.from ? ` from ${tool.from}` : ""}: ${tool?.result ?? "NOT CHECKED"}.`,
    ...(c.result === "PASS" ? ["PASS is for the stated sizes and tool only. See the bolt access register."] : open.length ? [`${unstated ? "Not every size, side, tool and method is stated" : "It depends on steel or sizes not stated"}. See the bolt access register.`] : []),
  ];
}

/** What a set of files is for. Validated speaks of the room for its bolts and nothing else, and is never release for fabrication. */
export type Purpose = "preview" | "validated";
export interface BoltRoom {
  /** The worst answer of any joint that has its geometry. Null where nothing is bolted. */
  readonly result: ClearanceResult | null;
  readonly joints: number;
  /** Every joint that is not a PASS, with each answer it lacks. */
  readonly open: readonly { readonly joint: string; readonly result: ClearanceResult; readonly says: readonly string[] }[];
}
/** `ready` names every joint whose geometry is ready. One with no answer was not looked at, so it is not checked. */
export function boltRoom(clearance: readonly JointClearance[], ready: readonly string[]): BoltRoom {
  const answered = new Set(clearance.map((c) => c.joint)), none = ready.filter((k) => !answered.has(k)), results = [...clearance.map((c) => c.result), ...none.map((): ClearanceResult => "NOT CHECKED")];
  return {
    result: results.length ? worstOf(results) : null, joints: results.length,
    open: [...none.map((joint) => ({ joint, result: "NOT CHECKED" as const, says: ["the room for its bolts was not looked at"] })), ...clearance.flatMap((c) => (c.result === "PASS" ? [] : [{ joint: c.joint, result: c.result, says: c.answers.flatMap((a) => (a.result === "PASS" ? [] : [`${QUESTION_WORDS[a.question]}: ${a.result}. ${a.why}.${a.next ? ` ${a.next}` : ""}`])) }]))],
  };
}
/** The line every sheet carries while room for bolts is open, or none. It gives no count, so one more joint does not revise every sheet. */
export const roomGap = (r: BoltRoom): readonly string[] => (["NOT CHECKED", "FAIL"] as const).flatMap((k) => (r.open.some((j) => j.result === k) ? [`PREVIEW: ${k === "FAIL" ? "BOLTS WITHOUT ROOM" : "ROOM FOR BOLTS NOT CHECKED"}`] : []));
/** The same in a sentence with the counts, for the registers and the export's own message. */
export const roomWords = (r: BoltRoom): string => {
  const at = (result: ClearanceResult): number => r.open.filter((j) => j.result === result).length;
  return r.result === null ? "Nothing is bolted" : r.open.length ? `Room for bolts: ${(["FAIL", "NOT CHECKED"] as const).flatMap((k) => (at(k) ? [`${k} at ${at(k)}`] : [])).join(", ")} of ${r.joints} joints` : `Room for bolts: PASS at all ${r.joints} joints, for the stated sizes, tool and steel only`;
};
