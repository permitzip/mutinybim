// SPDX-License-Identifier: Apache-2.0
import type { ExpectedPiece } from "./checks";
import { coreSection } from "./core.js";
import type { FabricatorPreferences, PlateSpecification } from "./frame-request";
import type { JobMember, JointState, Vec3 } from "./frame-joints";

/**
 * Where every piece, hole, bolt and weld of a job has to be, worked out from the model and the stated designs alone. The
 * finished files are checked against this, so nothing here may come from the copied drawing code but its fillet radii.
 */
export interface ExpectedJoint {
  readonly key: string; readonly beam: string; readonly support: string; readonly plateId: string; readonly spec: PlateSpecification;
  readonly plate: ExpectedPiece;
  /** The plate's own middle, and the way it runs out from its support and through its thickness, in the model. */
  readonly plateAt: Vec3; readonly axes: { readonly up: Vec3; readonly out: Vec3; readonly through: Vec3 };
  /** One of each for every bolt, top to bottom. */
  readonly beamHoles: readonly Vec3[]; readonly plateHoles: readonly Vec3[];
  /** From the beam's own point in the model to where it is cut, along the beam. */
  readonly cutBack: number;
  readonly weldLengthMm: number; readonly gripMm: number;
}
export interface ExpectedMember { readonly member: JobMember; readonly piece: ExpectedPiece; readonly startCut: number; readonly weightKg: number }

const STEEL_KG_PER_MM3 = 7850e-9;
export const plateId = (jointKey: string): string => `${jointKey}.plate`;
export const plateWeight = (p: PlateSpecification): number => p.plateThickness * p.plateWidth * p.plateHeight * STEEL_KG_PER_MM3;
const plus = (p: Vec3, ...more: readonly (readonly [Vec3, number])[]): Vec3 => more.reduce<Vec3>((s, [d, k]) => [s[0] + d[0] * k, s[1] + d[1] * k, s[2] + d[2] * k], p);
const clear = (m: JobMember): number => m.section.flangeThickness + (coreSection(m.section.name)?.rootRadius ?? 0);

/** One joint's geometry, or why the stated sizes do not fit where they were put. */
export function expectedJoint(joint: JointState, beam: JobMember, support: JobMember, spec: PlateSpecification, shop: FabricatorPreferences): { readonly expected: ExpectedJoint } | { readonly problems: readonly string[] } {
  const problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  no(spec.support !== joint.position, `its design is for a ${spec.support}, and this is a ${joint.position ?? "joint"}`);
  const s = support.section, b = beam.section, web = spec.support !== "column_flange", face = web ? s.webThickness / 2 : s.depth / 2, tip = web ? s.flangeWidth / 2 : s.depth / 2, cutBack = tip + spec.beamEndGap;
  const top = joint.at[2], plateTop = top - spec.plateTopBelowBeamTop, plateFoot = plateTop - spec.plateHeight, bolts = face + spec.boltLineFromSupport;
  no(bolts - cutBack <= spec.holeDiameter / 2, `the bolts are ${web ? "not far enough past the support's flanges" : "too close to the support"}, so the holes run through the beam's end`);
  no(spec.plateTopBelowBeamTop < clear(beam) || spec.plateTopBelowBeamTop + spec.plateHeight > b.depth - clear(beam), `the plate runs into ${beam.id}'s flange, or the curve beside it`);
  no(spec.boltLength <= spec.plateThickness + b.webThickness, "boltLength is no longer than the steel it goes through");
  const reach = b.webThickness / 2 + spec.plateThickness + spec.weldSize;
  if (support.kind === "column") {
    no(reach > (web ? s.depth / 2 - clear(support) : s.flangeWidth / 2), `the plate and its weld are wider than ${support.id}'s ${web ? "web between its flanges" : "flange"}`);
    no(plateTop > support.origin[2] + support.modelLength || plateFoot < support.origin[2], `the plate runs past the end of ${support.id}`);
  } else {
    const high = support.origin[2] + s.depth / 2, low = high - s.depth;
    no(plateTop > high - clear(support) || plateFoot < low + clear(support), `the plate runs into ${support.id}'s flange, or the curve beside it`);
    // Within 5 mm of a flange the copied code cuts the beam clear of it, as this position means. A shallower beam would run in to the web.
    no(top <= high - s.flangeThickness - 5 && top - b.depth >= low + s.flangeThickness + 5, `${beam.id} fits between ${support.id}'s flanges. Only a beam cut clear of them is covered`);
  }
  if (problems.length) return { problems };
  const left: Vec3 = [-joint.away[1], joint.away[0], 0], side = shop.plateSide === "left_from_support" ? 1 : -1, through: Vec3 = [left[0] * side, left[1] * side, 0], off = (b.webThickness + spec.plateThickness) / 2;
  const heights = Array.from({ length: spec.boltRows }, (_, i) => -spec.firstBoltBelowBeamTop - i * spec.boltPitch), up: Vec3 = [0, 0, 1];
  return { expected: {
    key: joint.key, beam: beam.id, support: support.id, plateId: plateId(joint.key), spec, cutBack,
    plate: { lengthMm: spec.plateHeight, heightMm: spec.plateWidth, flangeMm: 0, flangeThicknessMm: 0, thicknessMm: spec.plateThickness, profile: "B", grade: spec.plateGrade, quantity: 1, holeMm: spec.holeDiameter,
      holes: heights.map((_, i) => ({ x: spec.boltVerticalEdge + i * spec.boltPitch, y: spec.boltLineFromSupport })) },
    plateAt: plus(joint.at, [joint.away, face + spec.plateWidth / 2], [through, off], [up, -spec.plateTopBelowBeamTop - spec.plateHeight / 2]), axes: { up, out: joint.away, through },
    beamHoles: heights.map((h) => plus(joint.at, [joint.away, bolts], [up, h])), plateHoles: heights.map((h) => plus(joint.at, [joint.away, bolts], [through, off], [up, h])),
    weldLengthMm: 2 * spec.plateHeight, gripMm: spec.plateThickness + b.webThickness,
  } };
}

/** A member as it leaves the shop: cut back at each joint, with that joint's holes. */
export function expectedMember(m: JobMember, joints: readonly ExpectedJoint[]): ExpectedMember {
  const own = m.kind === "beam" ? joints.filter((j) => j.beam === m.id) : [], cut = (end: string) => own.find((j) => j.key === `${m.id}:${end}`)?.cutBack ?? 0, startCut = cut("start"), lengthMm = m.modelLength - startCut - cut("end");
  const holes = own.flatMap((j) => j.beamHoles.map((h) => ({ h, diameter: j.spec.holeDiameter }))).map(({ h, diameter }) => { const d = [h[0] - m.origin[0], h[1] - m.origin[1], h[2] - m.origin[2]] as const, dot = (a: Vec3) => d[0] * a[0] + d[1] * a[1] + d[2] * a[2]; return { x: dot(m.axes.x) - startCut, y: dot(m.axes.v) + m.section.depth / 2, diameter }; });
  return { member: m, startCut, weightKg: (m.section.massKgPerM * lengthMm) / 1000, piece: {
    lengthMm, heightMm: m.section.depth, flangeMm: m.section.flangeWidth, flangeThicknessMm: m.section.flangeThickness, thicknessMm: m.section.webThickness, profile: "I", grade: m.grade, quantity: 1, holeMm: own[0]?.spec.holeDiameter ?? 0, holes,
  } };
}
