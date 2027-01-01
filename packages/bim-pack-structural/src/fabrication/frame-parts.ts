// SPDX-License-Identifier: Apache-2.0
import type { ExpectedPiece } from "./checks";
import type { ExpectedJob } from "./frame-checks";
import { baseWeight, plateWeight, washerWeight } from "./frame-expected";
import type { Vec3 } from "./frame-joints";
import type { DesignSource, Fastening } from "./frame-request";
import type { MemberSectionMm } from "./section-profile";

/**
 * Every piece, bolt and weld of a job that is not a member, one after another, whichever kind of connection it is from.
 * What only counts, lists or places them needs to know no more than this.
 */
export interface JobPart {
  readonly id: string; readonly joint: string; readonly role: "plate" | "base plate" | "plate washer" | "end plate" | "clip angle" | "flange plate" | "flange splice plate" | "web splice plate";
  readonly piece: ExpectedPiece; readonly at: Vec3; readonly axes: { readonly x: Vec3; readonly u: Vec3; readonly v: Vec3 }; readonly holes: readonly Vec3[]; readonly weightKg: number;
  /** The member it leaves the shop on, or null when it ships loose. */
  readonly shipsOn: string | null;
  /** The weld that holds it, or null when bolts do. */
  readonly weldSize: number | null; readonly section: MemberSectionMm | null; readonly design: DesignSource;
}
export function jobParts(e: ExpectedJob): readonly JobPart[] {
  return [
    ...e.joints.map((j): JobPart => ({ id: j.plateId, joint: j.key, role: "plate", piece: j.plate, at: j.plateAt, axes: { x: j.axes.up, u: j.axes.out, v: j.axes.through }, holes: j.plateHoles, weightKg: plateWeight(j.spec), shipsOn: j.support, weldSize: j.spec.weldSize, section: null, design: j.spec.design })),
    ...e.bases.flatMap((b): JobPart[] => {
      const axes = { x: b.axes.along, u: b.axes.across, v: b.axes.up }, same = { joint: b.key, axes, section: null, design: b.spec.design };
      return [{ ...same, id: b.plateId, role: "base plate", piece: b.plate, at: b.plateAt, holes: b.holes, weightKg: baseWeight(b.spec), shipsOn: b.column, weldSize: b.spec.weldSize }, ...b.washerIds.map((id, i): JobPart => { const at = b.washersAt[i] ?? b.plateAt; return { ...same, id, role: "plate washer", piece: b.washer, at, holes: [at], weightKg: washerWeight(b.spec), shipsOn: null, weldSize: null }; })];
    }),
    ...e.links.flatMap((l) => l.parts.map((p): JobPart => ({ ...p, joint: l.key, weldSize: l.welds.find((w) => w.between[1] === p.id)?.size ?? null, design: l.spec.design }))),
  ];
}

export interface JobBolt { readonly id: string; readonly joint: string; readonly diameter: number; readonly length: number; readonly grip: number; readonly grade: string; readonly hole: number; readonly shop: boolean; readonly axis: Vec3; readonly fastening: Fastening; readonly through: readonly string[]; /** On the outer face of the plate it goes through first, and the way it runs. */ readonly start: Vec3; readonly runs: Vec3; readonly holes: readonly { readonly piece: string; readonly id: string; readonly at: Vec3 }[] }
const beside = (p: Vec3, way: Vec3, by: number): Vec3 => [p[0] + way[0] * by, p[1] + way[1] * by, p[2] + way[2] * by];
/** Bolts by joint, numbered on through a joint with two kinds of connection in it. */
export function jobBolts(e: ExpectedJob): readonly JobBolt[] {
  const had = new Map<string, number>(), next = (key: string): number => { const n = (had.get(key) ?? 0) + 1; had.set(key, n); return n; };
  const parts = new Map(e.links.flatMap((l) => l.parts.map((p) => [p.id, p] as const)));
  return [
    ...e.joints.flatMap((j) => j.beamHoles.map((at, i): JobBolt => ({ id: `${j.key}/bolt-${next(j.key)}`, joint: j.key, diameter: j.spec.boltDiameter, length: j.spec.boltLength, grip: j.gripMm, grade: j.spec.boltGrade, hole: j.spec.holeDiameter, shop: false, axis: j.axes.through, fastening: j.spec.fastening ?? {}, through: [j.beam, j.plateId], start: beside(j.plateHoles[i] ?? at, j.axes.through, j.spec.plateThickness / 2), runs: beside([0, 0, 0], j.axes.through, -1),
      holes: [{ piece: j.beam, id: `${j.key}/beam/hole-${i + 1}`, at }, { piece: j.plateId, id: `${j.key}/plate/hole-${i + 1}`, at: j.plateHoles[i] ?? at }] }))),
    ...e.links.flatMap((l) => l.bolts.map((b): JobBolt => {
      const n = next(l.key), inLine = (p: Vec3): boolean => { const d = [p[0] - b.head[0], p[1] - b.head[1], p[2] - b.head[2]] as const, k = d[0] * b.axis[0] + d[1] * b.axis[1] + d[2] * b.axis[2]; return Math.abs(k) <= b.length && Math.hypot(d[0] - b.axis[0] * k, d[1] - b.axis[1] * k, d[2] - b.axis[2] * k) < 0.01; };
      return { id: `${l.key}/bolt-${n}`, joint: l.key, diameter: b.diameter, length: b.length, grip: b.grip, grade: b.grade, hole: l.spec.holeDiameter, shop: b.shop, axis: b.axis, fastening: l.spec.fastening ?? {}, through: b.through, start: b.head, runs: b.axis,
        holes: b.through.flatMap((piece, k) => { const at = (parts.get(piece)?.holes ?? l.holes.filter((h) => h.member === piece).map((h) => h.at)).find(inLine); return at ? [{ piece, id: `${l.key}/hole-${n}-${k + 1}`, at }] : []; }) };
    })),
  ];
}

export interface JobWeld { readonly id: string; readonly joint: string; readonly size: number; readonly length: number; readonly between: readonly [string, string]; readonly sides: "both" | "around"; /** Where one on both sides runs, in the middle of the plate's thickness, and the way from there into the plate. */ readonly line: { readonly at: Vec3; readonly along: Vec3; readonly length: number; readonly into: Vec3; readonly thickness: number } | null }
export function jobWelds(e: ExpectedJob): readonly JobWeld[] {
  const had = new Map<string, number>(), named = (key: string): string => { const n = (had.get(key) ?? 0) + 1; had.set(key, n); return `${key}/weld${n > 1 ? `-${n}` : ""}`; };
  return [
    ...e.bases.map((b): JobWeld => ({ id: named(b.key), joint: b.key, size: b.spec.weldSize, length: b.weldLengthMm, between: [b.column, b.plateId], sides: "around", line: null })),
    ...e.joints.map((j): JobWeld => ({ id: named(j.key), joint: j.key, size: j.spec.weldSize, length: j.weldLengthMm, between: [j.support, j.plateId], sides: "both", line: { at: beside(j.plateAt, j.axes.out, -j.spec.plateWidth / 2), along: j.axes.up, length: j.spec.plateHeight, into: j.axes.out, thickness: j.spec.plateThickness } })),
    ...e.links.flatMap((l) => l.welds.map((w): JobWeld => {
      const p = w.sides === "both" ? l.parts.find((q) => q.id === w.between[1]) : undefined;
      return { id: named(l.key), joint: l.key, size: w.size, length: w.length, between: w.between, sides: w.sides, line: p ? { at: beside(p.at, p.axes.x, -p.piece.lengthMm / 2), along: p.axes.u, length: p.piece.heightMm, into: p.axes.x, thickness: p.piece.thicknessMm } : null };
    })),
  ];
}

export interface JobHole { readonly id: string; readonly joint: string; readonly piece: string; readonly at: Vec3; readonly axis: Vec3; readonly diameter: number; readonly bolt: string; readonly type: string | null }
/** Every hole with the bolt or anchor rod that goes through it. */
export function jobHoles(e: ExpectedJob): readonly JobHole[] {
  return [
    ...jobBolts(e).flatMap((b) => b.holes.map((h): JobHole => ({ id: h.id, joint: b.joint, piece: h.piece, at: h.at, axis: b.axis, diameter: b.hole, bolt: b.id, type: b.fastening.holeType ?? null }))),
    ...e.bases.flatMap((b) => [
      ...b.holes.map((at, i): JobHole => ({ id: `${b.key}/plate/hole-${i + 1}`, joint: b.key, piece: b.plateId, at, axis: b.axes.up, diameter: b.spec.holeDiameter, bolt: `${b.key}/rod-${i + 1}`, type: null })),
      ...b.washersAt.map((at, i): JobHole => ({ id: `${b.key}/washer-${i + 1}/hole-1`, joint: b.key, piece: b.washerIds[i] ?? "", at, axis: b.axes.up, diameter: b.spec.washerHole, bolt: `${b.key}/rod-${i + 1}`, type: null })),
    ]),
  ];
}
