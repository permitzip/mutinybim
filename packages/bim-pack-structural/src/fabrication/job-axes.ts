// SPDX-License-Identifier: Apache-2.0
import type { Vec2 } from "@permitzip/bim-kernel/types";
import type { FrameBeam, FrameColumn } from "../frame";
import type { ExpectedJob } from "./frame-checks";
import type { Vec3 } from "./frame-joints";

/**
 * A building does not have to stand along the model's x and y. A job is worked out and drawn along its own steel, so its
 * plans and elevations stand square on their sheets, and every place in its files is given in the model again.
 */
export interface JobAxes {
  /** Degrees counterclockwise from the model's x to the job's own, over -45 and up to 45. */
  readonly turnDeg: number;
  readonly toJob: (p: Vec2) => Vec2;
  readonly placeInModel: (p: Vec3) => Vec3; readonly wayInModel: (p: Vec3) => Vec3;
}
/** Two directions this close are one. A job this close to the model's own axes is not turned at all. */
const SAME_DEG = 0.001;
const quarter = (deg: number): number => { const r = deg - 90 * Math.round(deg / 90); return r <= -45 ? r + 90 : r; };
/** Turning leaves a trace past any steel's own accuracy, which would make two equal pieces differ. */
const clean = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;

export function axesTurned(turnDeg: number): JobAxes {
  if (turnDeg === 0) return { turnDeg, toJob: (p) => p, placeInModel: (p) => p, wayInModel: (p) => p };
  const a = (turnDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), back = (p: Vec3): Vec3 => [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
  return { turnDeg, toJob: (p) => ({ x: clean(p.x * c + p.y * s), y: clean(p.y * c - p.x * s) }), placeInModel: back, wayInModel: back };
}

/** The direction most of the job's beams run, by length, or its columns stand where it has no beams. */
export function jobAxes(beams: readonly FrameBeam[], columns: readonly { readonly rotationDeg: number }[]): JobAxes {
  const all = beams.length ? beams.map((b) => { const x = b.end.x - b.start.x, y = b.end.y - b.start.y; return { deg: quarter((Math.atan2(y, x) * 180) / Math.PI), weight: Math.hypot(x, y) }; }) : columns.map((k) => ({ deg: quarter(k.rotationDeg), weight: 1 }));
  const groups: { deg: number; weight: number }[] = [];
  for (const q of [...all].sort((p, r) => p.deg - r.deg)) { const g = groups.find((k) => Math.abs(quarter(k.deg - q.deg)) <= SAME_DEG); if (g) g.weight += q.weight; else groups.push({ ...q }); }
  // Where two directions hold the same steel, the one nearer the model's own axes.
  const best = groups.reduce<{ deg: number; weight: number } | null>((b, g) => (!b || g.weight > b.weight + 1 || (g.weight > b.weight - 1 && Math.abs(g.deg) < Math.abs(b.deg)) ? g : b), null);
  return axesTurned(!best || Math.abs(best.deg) <= SAME_DEG ? 0 : best.deg);
}
export const beamInJob = (b: FrameBeam, axes: JobAxes): FrameBeam => (axes.turnDeg ? { ...b, start: axes.toJob(b.start), end: axes.toJob(b.end) } : b);
export const columnInJob = (c: FrameColumn, axes: JobAxes): FrameColumn => (axes.turnDeg ? { ...c, position: axes.toJob(c.position) } : c);

/** Everything a job is expected to have, at its places in the model. */
export function expectedInModel(e: ExpectedJob, axes: JobAxes): ExpectedJob {
  if (!axes.turnDeg) return e;
  const at = axes.placeInModel, way = axes.wayInModel;
  return {
    joints: e.joints.map((j) => ({ ...j, axes: { out: way(j.axes.out), up: way(j.axes.up), through: way(j.axes.through) }, plateAt: at(j.plateAt), plateHoles: j.plateHoles.map(at), beamHoles: j.beamHoles.map(at) })),
    bases: e.bases.map((b) => ({ ...b, plateAt: at(b.plateAt), axes: { along: way(b.axes.along), across: way(b.axes.across), up: way(b.axes.up) }, holes: b.holes.map(at), washersAt: b.washersAt.map(at), rodTops: b.rodTops.map(at) })),
    links: e.links.map((l) => ({ ...l, parts: l.parts.map((p) => ({ ...p, at: at(p.at), axes: { x: way(p.axes.x), u: way(p.axes.u), v: way(p.axes.v) }, holes: p.holes.map(at) })), holes: l.holes.map((h) => ({ ...h, at: at(h.at) })), bolts: l.bolts.map((b) => ({ ...b, head: at(b.head), axis: way(b.axis) })) })),
    members: e.members.map((m) => ({ ...m, member: { ...m.member, origin: at(m.member.origin), axes: { x: way(m.member.axes.x), u: way(m.member.axes.u), v: way(m.member.axes.v) } } })),
  };
}
