// SPDX-License-Identifier: Apache-2.0
import type { UnitSystem } from "@permitzip/bim-kernel";
import { fineLengthText } from "@permitzip/bim-kernel";
import type { ExpectedPiece } from "./checks";
import type { ExpectedJoint } from "./frame-expected";
import type { JobPart } from "./frame-parts";
import { footOf, topOf, type JobMember, type JointState, type Vec3 } from "./frame-joints";
import { spliceKey, tipOf, type SpliceState } from "./frame-splice";
import type { ClipAngleSpecification, EndPlateSpecification, LinkKind, LinkSpecification, MomentPlateSpecification, SpliceSpecification } from "./link-request";
import { angleSection, type MemberSectionMm } from "./section-profile";

/**
 * Where every plate, angle, hole, bolt and weld of a connection has to be, worked out from the model and the stated
 * design alone, for every kind that is not a single plate or a base plate. Each kind is written out here as pieces,
 * holes, bolts and welds, so the checks, lists and files need to know nothing of the kinds themselves.
 */
export interface LinkPart {
  readonly id: string; readonly role: JobPart["role"]; readonly piece: ExpectedPiece;
  /** Its middle, and its own length, width and thickness (an angle's two legs) in the model. */
  readonly at: Vec3; readonly axes: { readonly x: Vec3; readonly u: Vec3; readonly v: Vec3 };
  readonly holes: readonly Vec3[];
  /** The member it leaves the shop on, or null when it ships loose. */
  readonly shipsOn: string | null;
  readonly section: MemberSectionMm | null; readonly weightKg: number;
}
export type HoleFace = "web" | "top" | "bottom";
export interface LinkHole { readonly member: string; readonly at: Vec3; readonly diameter: number; readonly face: HoleFace }
export interface LinkBolt { readonly head: Vec3; readonly axis: Vec3; readonly diameter: number; readonly length: number; readonly grip: number; readonly grade: string; readonly shop: boolean; /** Every piece it goes through. */ readonly through: readonly string[] }
export interface LinkWeld { readonly size: number; readonly length: number; readonly between: readonly [string, string]; readonly sides: "both" | "around" }
export interface ExpectedLink {
  readonly key: string; readonly kind: LinkKind; readonly members: readonly [string, string]; readonly spec: LinkSpecification;
  /** Of the first of its members. */
  readonly beamDepth: number;
  readonly parts: readonly LinkPart[]; readonly holes: readonly LinkHole[]; readonly bolts: readonly LinkBolt[]; readonly welds: readonly LinkWeld[];
  readonly cutBacks: readonly { readonly member: string; readonly end: "start" | "end"; readonly by: number }[];
}
export type LinkResult = { readonly expected: ExpectedLink } | { readonly problems: readonly string[] };

export const LINK_WORDS: Readonly<Record<LinkKind, string>> = { end_plate: "end plate", clip_angles: "pair of clip angles", moment_plates: "pair of flange plates", splice_plates: "bolted splice" };

const STEEL_KG_PER_MM3 = 7850e-9, UP: Vec3 = [0, 0, 1];
const plus = (p: Vec3, ...more: readonly (readonly [Vec3, number])[]): Vec3 => more.reduce<Vec3>((s, [d, k]) => [s[0] + d[0] * k, s[1] + d[1] * k, s[2] + d[2] * k], p);
const times = (a: Vec3, k: number): Vec3 => [a[0] * k + 0, a[1] * k + 0, a[2] * k + 0], dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** From a section's middle to where its flange or web is flat and clear of the curve. */
const curve = (m: JobMember): number => m.section.flangeThickness + m.section.sizes.root;
const row = (n: number, pitch: number): readonly number[] => Array.from({ length: n }, (_, i) => ((n - 1) / 2 - i) * pitch);

interface PlateAt { readonly id: string; readonly role: JobPart["role"]; readonly at: Vec3; readonly x: Vec3; readonly u: Vec3; readonly v: Vec3; readonly long: number; readonly wide: number; readonly thick: number; readonly grade: string; readonly hole: number; /** Along x and u, from the plate's middle. */ readonly spots: readonly (readonly [number, number])[]; readonly shipsOn: string | null }
const plate = (p: PlateAt): LinkPart => ({
  id: p.id, role: p.role, at: p.at, axes: { x: p.x, u: p.u, v: p.v }, shipsOn: p.shipsOn, section: null, weightKg: p.long * p.wide * p.thick * STEEL_KG_PER_MM3, holes: p.spots.map(([a, b]) => plus(p.at, [p.x, a], [p.u, b])),
  piece: { lengthMm: p.long, heightMm: p.wide, flangeMm: 0, flangeThicknessMm: 0, thicknessMm: p.thick, profile: "B", grade: p.grade, quantity: 1, holeMm: p.hole, holes: p.spots.map(([a, b]) => ({ x: a + p.long / 2, y: b + p.wide / 2 })) },
});
interface Ends { readonly joint: JointState; readonly beam: JobMember; readonly support: JobMember }
/** The side of a column's flange, or its web, that a beam comes to: how far out it is, how thick, and which face it is of the column's own. */
function faceTo({ joint, support: s }: Ends): { readonly off: number; readonly thick: number; readonly face: HoleFace; readonly at: number } {
  const web = joint.position !== "column_flange", { section } = s;
  // A hole in a flange is placed on the flange's outside, one in a web in the middle of it.
  return web ? { off: section.webThickness / 2, thick: section.webThickness, face: "web", at: 0 } : { off: section.depth / 2, thick: section.flangeThickness, face: dot(joint.away, s.axes.v) > 0 ? "top" : "bottom", at: section.depth / 2 };
}
const endOf = (key: string): "start" | "end" => (key.endsWith(":start") ? "start" : "end");
/** What does not fit on a column or a girder, for something this wide and between these heights that is held against it. */
function supportProblems({ joint, support: s, beam }: Ends, wide: number, high: number, low: number, what: string): readonly string[] {
  const out: string[] = [], no = (bad: boolean, words: string) => { if (bad) out.push(words); }, web = joint.position !== "column_flange", x = s.section;
  if (s.kind === "column") {
    no(wide > (web ? x.depth - 2 * curve(s) : x.flangeWidth) + 1e-6, `${what} is wider than ${s.id}'s ${web ? "web between its flanges" : "flange"}`);
    no(web && beam.section.flangeWidth > x.depth - 2 * x.flangeThickness, `${beam.id} is wider than the space between ${s.id}'s flanges`);
    no(high > footOf(s)[2] + s.modelLength || low < footOf(s)[2], `${what} runs past the end of ${s.id}`);
  } else {
    const top = topOf(s), under = top - x.depth;
    no(high > top - curve(s) || low < under + curve(s), `${what} runs into ${s.id}'s flange, or the curve beside it`);
    no(joint.at[2] > top - x.flangeThickness - 5 || joint.at[2] - beam.section.depth < under + x.flangeThickness + 5, `${beam.id} does not fit between ${s.id}'s flanges, and a cope with clip angles is not covered`);
  }
  return out;
}

function endPlate(e: Ends, s: EndPlateSpecification): LinkResult {
  const { joint: j, beam, support } = e, b = beam.section, face = faceTo(e), across: Vec3 = [j.away[1], -j.away[0], 0], problems = [...supportProblems(e, s.plateWidth, j.at[2] + s.plateAboveBeam, j.at[2] + s.plateAboveBeam - s.plateHeight, "the end plate")], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  no(s.plateHeight < b.depth + s.plateAboveBeam, "the plate stops above the beam's lower flange");
  no(s.plateWidth < b.flangeWidth + 2 * s.weldSize, "the plate is not wide enough for the weld around the beam's flanges");
  const r = s.holeDiameter / 2, heights = row(s.boltRows, s.boltPitch), middle = plus(j.at, [UP, s.plateAboveBeam - s.plateHeight / 2]), at = plus(middle, [j.away, face.off + s.plateThickness / 2]);
  no(s.boltGauge / 2 - r < b.webThickness / 2 + s.weldSize, "a hole runs into the weld on the beam's web"); no(face.face !== "web" && s.boltGauge / 2 - r < support.section.webThickness / 2 + support.section.sizes.root, `a hole runs into ${support.id}'s web, or the curve beside it`);
  // The rows clear each of the beam's flanges and the weld round it.
  no(heights.some((h) => [1, -1].some((side) => Math.abs(middle[2] + h - (j.at[2] - b.depth / 2 + (side * (b.depth - b.flangeThickness)) / 2)) < b.flangeThickness / 2 + s.weldSize + r && s.boltGauge / 2 - r < b.flangeWidth / 2 + s.weldSize)), "a row of bolts runs into one of the beam's flanges or its weld");
  const grip = s.plateThickness + face.thick, spots = heights.flatMap((h) => [1, -1].map((k) => [h, (k * s.boltGauge) / 2] as const));
  no(s.boltLength <= grip, "boltLength is no longer than the steel it goes through");
  if (problems.length) return { problems };
  const id = `${j.key}.plate`, spot = ([h, w]: readonly [number, number], out: number) => plus(middle, [UP, h], [across, w], [j.away, out]);
  return { expected: {
    key: j.key, kind: s.kind, members: [beam.id, support.id], spec: s, beamDepth: b.depth, cutBacks: [{ member: beam.id, end: endOf(j.key), by: face.off + s.plateThickness }],
    parts: [plate({ id, role: "end plate", at, x: UP, u: across, v: j.away, long: s.plateHeight, wide: s.plateWidth, thick: s.plateThickness, grade: s.plateGrade, hole: s.holeDiameter, spots, shipsOn: beam.id })],
    holes: spots.map((p) => ({ member: support.id, at: spot(p, face.at), diameter: s.holeDiameter, face: face.face })),
    bolts: spots.map((p) => ({ head: spot(p, face.off + s.plateThickness), axis: times(j.away, -1), diameter: s.boltDiameter, length: s.boltLength, grip, grade: s.boltGrade, shop: false, through: [id, support.id] })),
    welds: [{ size: s.weldSize, length: b.aroundMm, between: [beam.id, id], sides: "around" }],
  } };
}

function clipAngles(e: Ends, s: ClipAngleSpecification): LinkResult {
  const { joint: j, beam, support } = e, b = beam.section, face = faceTo(e), { angle: a } = s, half = b.webThickness / 2, top = j.at[2] - s.angleTopBelowBeamTop;
  const problems = [...supportProblems(e, 2 * (half + a.legOnSupport), top, top - s.angleLength, "the pair of angles")], no = (bad: boolean, words: string) => { if (bad) problems.push(words); }, r = s.holeDiameter / 2;
  no(s.angleTopBelowBeamTop < curve(beam) || s.angleTopBelowBeamTop + s.angleLength > b.depth - curve(beam), `the angles run into ${beam.id}'s flange, or the curve beside it`);
  no(face.face !== "web" && half + s.supportBoltsFromWeb - r < support.section.webThickness / 2 + support.section.sizes.root, `a hole runs into ${support.id}'s web, or the curve beside it`);
  no(face.face !== "web" && half + s.supportBoltsFromWeb + r >= support.section.flangeWidth / 2, `a hole runs through the edge of ${support.id}'s flange`);
  const inner = b.webThickness + 2 * a.thickness, outer = a.thickness + face.thick, clear = j.position === "column_web" ? support.section.flangeWidth / 2 : 0;
  no(s.beamBoltLength <= inner || s.supportBoltLength <= outer, "a bolt is no longer than the steel it goes through"); no(clear > 0 && b.flangeWidth > support.section.depth - 2 * support.section.flangeThickness, `${beam.id} does not go between ${support.id}'s flanges`);
  if (problems.length) return { problems };
  const wide = beam.axes.u, heights = row(s.boltRows, s.boltPitch), middle = plus(j.at, [UP, -s.angleTopBelowBeamTop - s.angleLength / 2]), long = a.legOnBeam >= a.legOnSupport, section = angleSection(a.name, a);
  const parts = [1, -1].map((side, i): LinkPart => {
    const out = times(wide, side), [u, v] = long ? [out, j.away] : [j.away, out], x: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], at = plus(middle, [j.away, face.off + a.legOnBeam / 2], [out, half + a.legOnSupport / 2]);
    // One leg lies on the beam's web and the other on the support. Each hole is in the middle of its leg's thickness.
    const spots = heights.flatMap((h) => [{ h, on: "beam" as const }, { h, on: "support" as const }]), up = x[2] > 0 ? 1 : -1;
    return { id: `${j.key}.angle${i + 1}`, role: "clip angle", at, axes: { x, u, v }, shipsOn: beam.id, section, weightKg: (section.massKgPerM * s.angleLength) / 1000,
      holes: spots.map(({ h, on }) => (on === "beam" ? plus(middle, [UP, h], [j.away, face.off + s.beamBoltsFromSupport], [out, half + a.thickness / 2]) : plus(middle, [UP, h], [j.away, face.off + a.thickness / 2], [out, half + s.supportBoltsFromWeb]))),
      // The longer leg is the one a machine file calls its height. Distances are from the heel.
      piece: { lengthMm: s.angleLength, heightMm: section.depth, flangeMm: section.flangeWidth, flangeThicknessMm: a.thickness, thicknessMm: a.thickness, profile: "L", radiusMm: a.rootRadius, grade: s.angleGrade, quantity: 1, holeMm: s.holeDiameter,
        holes: spots.map(({ h, on }) => ({ x: s.angleLength / 2 + up * h, y: on === "beam" ? s.beamBoltsFromSupport : s.supportBoltsFromWeb, face: (on === "beam") === long ? "web" as const : "bottom" as const })) } };
  });
  const ids = parts.map((p) => p.id), away = times(j.away, -1);
  return { expected: {
    key: j.key, kind: s.kind, members: [beam.id, support.id], spec: s, beamDepth: b.depth, parts, welds: [], cutBacks: [{ member: beam.id, end: endOf(j.key), by: face.off + s.beamEndGap }],
    holes: heights.flatMap((h): LinkHole[] => [{ member: beam.id, at: plus(middle, [UP, h], [j.away, face.off + s.beamBoltsFromSupport]), diameter: s.holeDiameter, face: "web" }, ...[1, -1].map((side) => ({ member: support.id, at: plus(middle, [UP, h], [j.away, face.at], [wide, side * (half + s.supportBoltsFromWeb)]), diameter: s.holeDiameter, face: face.face }))]),
    bolts: [
      ...[1, -1].flatMap((side, i) => heights.map((h): LinkBolt => ({ head: plus(middle, [UP, h], [j.away, face.off + a.thickness], [wide, side * (half + s.supportBoltsFromWeb)]), axis: away, diameter: s.boltDiameter, length: s.supportBoltLength, grip: outer, grade: s.boltGrade, shop: false, through: [ids[i] ?? "", support.id] }))),
      ...heights.map((h): LinkBolt => ({ head: plus(middle, [UP, h], [j.away, face.off + s.beamBoltsFromSupport], [wide, half + a.thickness]), axis: times(wide, -1), diameter: s.boltDiameter, length: s.beamBoltLength, grip: inner, grade: s.boltGrade, shop: true, through: [...ids, beam.id] })),
    ],
  } };
}

function momentPlates(e: Ends, s: MomentPlateSpecification, web: ExpectedJoint): LinkResult {
  const { joint: j, beam, support } = e, b = beam.section, face = faceTo(e), problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); }, r = s.holeDiameter / 2, first = web.spec.beamEndGap + s.firstBoltFromBeamEnd;
  no(Math.abs(s.plateLength - first - (s.boltRows - 1) * s.boltPitch - s.boltEndEdge) > 0.01, "plateLength is not the web design's beamEndGap with firstBoltFromBeamEnd, the rows and boltEndEdge");
  no(web.spec.plateGrade !== s.plateGrade, "plateGrade is not the web design's. One grade for the whole joint is covered");
  no(s.plateWidth > support.section.flangeWidth, `the flange plates are wider than ${support.id}'s flange`); no(s.boltGauge / 2 + r >= b.flangeWidth / 2, `a hole runs through the edge of ${beam.id}'s flange`);
  no(s.boltGauge / 2 - r < b.webThickness / 2 + b.sizes.root, `a hole runs into ${beam.id}'s web, or the curve beside it`);
  no(j.at[2] + s.plateThickness + s.weldSize > footOf(support)[2] + support.modelLength || j.at[2] - b.depth - s.plateThickness - s.weldSize < footOf(support)[2], `a flange plate runs past the end of ${support.id}`);
  const grip = s.plateThickness + b.flangeThickness;
  no(s.boltLength <= grip, "boltLength is no longer than the steel it goes through");
  if (problems.length) return { problems };
  const across = beam.axes.u, middle = plus(j.at, [UP, -b.depth / 2]), outs = Array.from({ length: s.boltRows }, (_, i) => first + i * s.boltPitch).flatMap((o) => [1, -1].map((k) => [o, (k * s.boltGauge) / 2] as const));
  const sides = [{ up: 1, id: `${j.key}.top`, face: "top" as const }, { up: -1, id: `${j.key}.bottom`, face: "bottom" as const }];
  return { expected: {
    key: j.key, kind: s.kind, members: [beam.id, support.id], spec: s, beamDepth: b.depth, cutBacks: [],
    parts: sides.map(({ up, id }) => plate({ id, role: "flange plate", at: plus(middle, [UP, (up * (b.depth + s.plateThickness)) / 2], [j.away, face.off + s.plateLength / 2]), x: j.away, u: across, v: UP, long: s.plateLength, wide: s.plateWidth, thick: s.plateThickness, grade: s.plateGrade, hole: s.holeDiameter, spots: outs.map(([o, w]) => [o - s.plateLength / 2, w]), shipsOn: support.id })),
    holes: sides.flatMap(({ up, face: on }) => outs.map(([o, w]) => ({ member: beam.id, at: plus(middle, [UP, (up * b.depth) / 2], [j.away, face.off + o], [across, w]), diameter: s.holeDiameter, face: on }))),
    bolts: sides.flatMap(({ up, id }) => outs.map(([o, w]) => ({ head: plus(middle, [UP, up * (b.depth / 2 + s.plateThickness)], [j.away, face.off + o], [across, w]), axis: times(UP, -up), diameter: s.boltDiameter, length: s.boltLength, grip, grade: s.boltGrade, shop: false, through: [id, beam.id] }))),
    welds: sides.map(({ id }) => ({ size: s.weldSize, length: 2 * s.plateWidth, between: [support.id, id] as const, sides: "both" as const })),
  } };
}

/** One connection at a beam's end. `web` is the plate that joins its web, where the kind has one of its own design. */
export function expectedLink(joint: JointState, beam: JobMember, support: JobMember, s: LinkSpecification, web: ExpectedJoint | null): LinkResult {
  if (s.kind === "splice_plates") return { problems: ["a splice joins two members end to end, and this is a beam's end on its support"] };
  if (s.support !== joint.position) return { problems: [`its design is for a ${s.support}, and this is a ${joint.position ?? "joint"}`] };
  if (s.kind === "end_plate") return endPlate({ joint, beam, support }, s);
  if (s.kind === "clip_angles") return clipAngles({ joint, beam, support }, s);
  return web ? momentPlates({ joint, beam, support }, s, web) : { problems: ["the plate at its web has no complete design"] };
}

interface NamedHole { readonly key: string; readonly member: string; readonly at: Vec3; readonly diameter: number; readonly face: HoleFace }
/** Joints that put holes through the same steel of a member, each with the other: angles on both sides of a web, for one. Bolts two joints share are not covered. */
export function sharedHoles(joints: readonly ExpectedJoint[], links: readonly ExpectedLink[], members: ReadonlyMap<string, JobMember | null>): ReadonlyMap<string, string> {
  const holes: readonly NamedHole[] = [...joints.flatMap((j) => j.beamHoles.map((at) => ({ key: j.key, member: j.beam, at, diameter: j.spec.holeDiameter, face: "web" as const }))), ...links.flatMap((l) => l.holes.map((h) => ({ ...h, key: l.key })))];
  const by = new Map<string, NamedHole[]>(), out = new Map<string, string>();
  for (const h of holes) { const k = `${h.member}|${h.face}`; by.set(k, [...(by.get(k) ?? []), h]); }
  for (const [k, own] of by) {
    const m = members.get(own[0]?.member ?? "");
    if (!m || own.every((h) => h.key === own[0]?.key)) continue;
    const across = k.endsWith("|web") ? m.axes.u : m.axes.v;
    for (const [i, a] of own.entries()) for (const b of own.slice(i + 1)) {
      if (a.key === b.key) continue;
      const d = minus(a.at, b.at), off = dot(d, across);
      if (Math.sqrt(Math.max(0, dot(d, d) - off * off)) < (a.diameter + b.diameter) / 2) for (const [x, y] of [[a, b], [b, a]] as const) out.set(x.key, `${y.key} has holes through the same steel of ${m.id}. Bolts shared by two connections are not covered`);
    }
  }
  return out;
}

/** A bolted splice of two pieces of one section. */
export function expectedSplice(ends: SpliceState, a: JobMember, b: JobMember, s: LinkSpecification, units: UnitSystem): LinkResult {
  if (s.kind !== "splice_plates") return { problems: [`its design is for a beam's end, a ${LINK_WORDS[s.kind]}`] };
  return splicePlates(ends, a, b, s, units);
}
function splicePlates(ends: SpliceState, a: JobMember, b: JobMember, s: SpliceSpecification, units: UnitSystem): LinkResult {
  const x = a.section, problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); }, r = s.holeDiameter / 2, key = spliceKey(ends);
  if (x.kind !== "I" || b.section.kind !== "I") return { problems: ["a splice is covered only between two wide flanges"] };
  no(x.digest !== b.section.digest || x.name.toUpperCase() !== b.section.name.toUpperCase(), `${a.id} is ${x.name} and ${b.id} is ${b.section.name}. Only a splice of one section is covered`);
  no(a.kind !== b.kind, "a beam and a column do not make one member"); no(dot(a.axes.v, b.axes.v) < 0.9999999, `${b.id} is turned about its length against ${a.id}`);
  const out = times(a.axes.x, ends.aEnd === "end" ? 1 : -1), from = tipOf(a, ends.aEnd), apart = dot(minus(tipOf(b, ends.bEnd), from), out), middle = plus(from, [out, apart / 2]);
  no(apart > s.endGap + 0.01, `the model leaves ${fineLengthText(apart, units)} between the two ends, more than endGap`);
  no(Math.abs(s.flangePlateWidth) > x.flangeWidth + 0.01, "the flange plates are wider than the flanges"); no(s.flangeBoltGauge / 2 - r < x.webThickness / 2 + x.sizes.root, "a hole in a flange runs into the web, or the curve beside it");
  no(s.webPlateHeight > x.depth - 2 * (x.flangeThickness + x.sizes.root), "the web plates run into the curve beside a flange");
  const flangeGrip = x.flangeThickness + s.flangePlateThickness, webGrip = x.webThickness + 2 * s.webPlateThickness;
  no(s.flangeBoltLength <= flangeGrip || s.webBoltLength <= webGrip, "a bolt is no longer than the steel it goes through");
  if (problems.length) return { problems };
  const { u: U, v: V } = a.axes, sides = [1, -1] as const, owner = (side: number) => (side < 0 ? a : b), cut = (s.endGap - apart) / 2;
  const both = [-1, 1] as const, flangeSpots = both.flatMap((side) => Array.from({ length: s.flangeBoltRows }, (_, i) => side * (s.endGap / 2 + s.flangeBoltEdge + i * s.flangeBoltPitch))).flatMap((o) => both.map((k) => [o, (k * s.flangeBoltGauge) / 2] as const));
  const webSpots = both.flatMap((side) => Array.from({ length: s.webBoltColumns }, (_, i) => side * (s.endGap / 2 + s.webBoltEdge + i * s.webBoltColumnPitch))).flatMap((o) => row(s.webBoltRows, s.webBoltPitch).map((h) => [o, h] as const));
  const size = { diameter: s.boltDiameter, grade: s.boltGrade, shop: false } as const, half = x.depth / 2, web = x.webThickness / 2;
  return { expected: {
    key, kind: s.kind, members: [a.id, b.id], spec: s, beamDepth: x.depth, welds: [], cutBacks: [{ member: a.id, end: ends.aEnd, by: cut }, { member: b.id, end: ends.bEnd, by: cut }],
    parts: [
      ...sides.map((k) => plate({ id: `${key}.${k > 0 ? "ft" : "fb"}`, role: "flange splice plate", at: plus(middle, [V, k * (half + s.flangePlateThickness / 2)]), x: out, u: U, v: V, long: s.flangePlateLength, wide: s.flangePlateWidth, thick: s.flangePlateThickness, grade: s.plateGrade, hole: s.holeDiameter, spots: flangeSpots, shipsOn: null })),
      ...sides.map((k) => plate({ id: `${key}.${k > 0 ? "w1" : "w2"}`, role: "web splice plate", at: plus(middle, [U, k * (web + s.webPlateThickness / 2)]), x: out, u: V, v: U, long: s.webPlateLength, wide: s.webPlateHeight, thick: s.webPlateThickness, grade: s.plateGrade, hole: s.holeDiameter, spots: webSpots, shipsOn: null })),
    ],
    holes: [
      ...sides.flatMap((k) => flangeSpots.map(([o, w]) => { const m = owner(o); return { member: m.id, at: plus(middle, [out, o], [U, w], [V, k * half]), diameter: s.holeDiameter, face: k > 0 ? "top" as const : "bottom" as const }; })),
      ...webSpots.map(([o, h]) => ({ member: owner(o).id, at: plus(middle, [out, o], [V, h]), diameter: s.holeDiameter, face: "web" as const })),
    ],
    bolts: [
      ...sides.flatMap((k) => flangeSpots.map(([o, w]) => ({ ...size, head: plus(middle, [out, o], [U, w], [V, k * (half + s.flangePlateThickness)]), axis: times(V, -k), length: s.flangeBoltLength, grip: flangeGrip, through: [`${key}.${k > 0 ? "ft" : "fb"}`, owner(o).id] }))),
      ...webSpots.map(([o, h]) => ({ ...size, head: plus(middle, [out, o], [V, h], [U, web + s.webPlateThickness]), axis: times(U, -1), length: s.webBoltLength, grip: webGrip, through: [`${key}.w1`, `${key}.w2`, owner(o).id] })),
    ],
  } };
}
