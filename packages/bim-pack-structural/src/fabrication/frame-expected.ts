// SPDX-License-Identifier: Apache-2.0
import type { ExpectedPiece } from "./checks";
import type { BaseSpecification, FabricatorPreferences, PlateSpecification } from "./frame-request";
import { footOf, topOf, type FootState, type JobMember, type JointState, type Vec3 } from "./frame-joints";
import type { ExpectedLink } from "./frame-link";
import { ringsApart } from "./section-contour";

/**
 * Where every piece, hole, bolt and weld of a job has to be, worked out from the model and the stated designs alone. The
 * finished files are checked against this, so nothing here may come from the copied drawing code but a catalog wide flange's fillet.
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
/** A column's foot: its plate, with a washer and a rod at each hole. The plate's axes run along the column's depth, across its flanges and up. */
export interface ExpectedBase {
  readonly key: string; readonly column: string; readonly plateId: string; readonly washerIds: readonly string[]; readonly spec: BaseSpecification;
  readonly plate: ExpectedPiece; readonly washer: ExpectedPiece;
  readonly plateAt: Vec3; readonly axes: { readonly along: Vec3; readonly across: Vec3; readonly up: Vec3 };
  /** At the middle of the plate's thickness, and of the washer's. */
  readonly holes: readonly Vec3[]; readonly washersAt: readonly Vec3[];
  readonly rodTops: readonly Vec3[]; readonly rodLengthMm: number;
  /** How far the column's steel is cut short of its foot in the model. */
  readonly cutBack: number; readonly weldLengthMm: number;
}
export interface ExpectedMember { readonly member: JobMember; readonly piece: ExpectedPiece; readonly startCut: number; readonly weightKg: number }

const STEEL_KG_PER_MM3 = 7850e-9;
export const plateId = (jointKey: string): string => `${jointKey}.plate`;
export const plateWeight = (p: PlateSpecification): number => p.plateThickness * p.plateWidth * p.plateHeight * STEEL_KG_PER_MM3;
const plus = (p: Vec3, ...more: readonly (readonly [Vec3, number])[]): Vec3 => more.reduce<Vec3>((s, [d, k]) => [s[0] + d[0] * k, s[1] + d[1] * k, s[2] + d[2] * k], p);
export const baseWeight = (b: BaseSpecification): number => b.plateThickness * b.plateLength * b.plateWidth * STEEL_KG_PER_MM3;
export const washerWeight = (b: BaseSpecification): number => b.washerThickness * b.washerSize ** 2 * STEEL_KG_PER_MM3;
/** The curve between a rolled piece's web and flange. */
export const rootOf = (m: JobMember): number => m.section.sizes.root;
const clear = (m: JobMember): number => m.section.flangeThickness + rootOf(m);

/** One joint's geometry, or why the stated sizes do not fit where they were put. */
export function expectedJoint(joint: JointState, beam: JobMember, support: JobMember, spec: PlateSpecification, shop: FabricatorPreferences): { readonly expected: ExpectedJoint } | { readonly problems: readonly string[] } {
  const problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  no(spec.support !== joint.position, `its design is for a ${spec.support}, and this is a ${joint.position ?? "joint"}`);
  const s = support.section, b = beam.section, wall = spec.support === "column_wall", web = spec.support !== "column_flange" && !wall, onWide = wall && Math.abs(joint.away[0] * support.axes.u[0] + joint.away[1] * support.axes.u[1]) > 0.5, face = web ? s.webThickness / 2 : onWide ? s.flangeWidth / 2 : s.depth / 2, coped = spec.cope === "top", tip = coped ? face : web ? s.flangeWidth / 2 : face, cutBack = tip + spec.beamEndGap;
  const top = joint.at[2], plateTop = top - spec.plateTopBelowBeamTop, plateFoot = plateTop - spec.plateHeight, bolts = face + spec.boltLineFromSupport;
  no(bolts - cutBack <= spec.holeDiameter / 2, `the bolts are ${web ? "not far enough past the support's flanges" : "too close to the support"}, so the holes run through the beam's end`);
  no(spec.plateTopBelowBeamTop < clear(beam) || spec.plateTopBelowBeamTop + spec.plateHeight > b.depth - clear(beam), `the plate runs into ${beam.id}'s flange, or the curve beside it`);
  no(spec.boltLength <= spec.plateThickness + b.webThickness, "boltLength is no longer than the steel it goes through");
  const reach = b.webThickness / 2 + spec.plateThickness + spec.weldSize;
  if (support.kind === "column") {
    // A tube's wall is flat only between its corners.
    no(reach > (web ? s.depth / 2 - clear(support) : wall ? (onWide ? s.depth : s.flangeWidth) / 2 - s.sizes.outside : s.flangeWidth / 2), `the plate and its weld are wider than ${support.id}'s ${web ? "web between its flanges" : wall ? "wall between its corners" : "flange"}`);
    no(plateTop > footOf(support)[2] + support.modelLength || plateFoot < footOf(support)[2], `the plate runs past the end of ${support.id}`);
  } else {
    const high = topOf(support), low = high - s.depth;
    no(plateTop > high - clear(support) || plateFoot < low + clear(support), `the plate runs into ${support.id}'s flange, or the curve beside it`);
    if (coped) {
      const { copeLength = 0, copeDepth = 0 } = spec;
      no(top - b.depth < low + s.flangeThickness + 5, `${beam.id} runs into ${support.id}'s lower flange, and only its top is coped`);
      no(top - copeDepth > high - s.flangeThickness, `the cope is not deep enough to clear ${support.id}'s top flange`);
      no(copeLength + cutBack <= s.flangeWidth / 2, `the cope is not long enough to clear ${support.id}'s top flange`);
      no(top <= high - s.flangeThickness - 5, `${beam.id} is clear of ${support.id}'s top flange, so it needs no cope`);
      no(b.depth - copeDepth <= b.flangeThickness, `the cope leaves none of ${beam.id}'s web`);
    } else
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

/** One column's foot, or why the stated sizes do not fit it. */
export function expectedBase(foot: FootState, column: JobMember, b: BaseSpecification): { readonly expected: ExpectedBase } | { readonly problems: readonly string[] } {
  const problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); }, s = column.section;
  no(b.plateLength < s.depth + 2 * b.weldSize || b.plateWidth < s.flangeWidth + 2 * b.weldSize, `the plate is too small for ${column.id} and the weld around it`);
  // A washer has to sit flat on the plate, clear of the steel and its weld.
  const w = b.washerSize / 2, washerAt = (u: number, v: number) => [[-w, -w], [w, -w], [w, w], [-w, w]].map(([p = 0, q = 0]) => ({ x: u + p, y: v + q }));
  no([-1, 1].some((i) => [-1, 1].some((j) => ringsApart(washerAt((j * b.rodSpacingAcross) / 2, (i * b.rodSpacingAlongDepth) / 2), s.outline) < b.weldSize - 1e-6)), `the rods' washers run into ${column.id} or its weld`);
  no(b.rodSpacingAlongDepth / 2 + b.washerSize / 2 > b.plateLength / 2 || b.rodSpacingAcross / 2 + b.washerSize / 2 > b.plateWidth / 2, "the washers hang over the edge of the plate");
  if (problems.length) return { problems };
  const foot0 = footOf(column), under = foot0[2] - (b.modelFoot === "plate_top" ? b.plateThickness : 0), foot3: Vec3 = [foot0[0], foot0[1], under], up: Vec3 = [0, 0, 1], along = column.axes.v, across = column.axes.u, half = [b.rodSpacingAlongDepth / 2, b.rodSpacingAcross / 2] as const;
  const spots = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const, at = (z: number) => spots.map(([i, j]) => plus(foot3, [along, i * half[0]], [across, j * half[1]], [up, z]));
  return { expected: {
    key: foot.key, column: column.id, plateId: plateId(foot.key), washerIds: spots.map((_, i) => `${foot.key}.w${i + 1}`), spec: b, axes: { along, across, up }, plateAt: plus(foot3, [up, b.plateThickness / 2]),
    plate: { lengthMm: b.plateLength, heightMm: b.plateWidth, flangeMm: 0, flangeThicknessMm: 0, thicknessMm: b.plateThickness, profile: "B", grade: b.plateGrade, quantity: 1, holeMm: b.holeDiameter, holes: spots.map(([i, j]) => ({ x: b.plateLength / 2 + i * half[0], y: b.plateWidth / 2 + j * half[1] })) },
    washer: { lengthMm: b.washerSize, heightMm: b.washerSize, flangeMm: 0, flangeThicknessMm: 0, thicknessMm: b.washerThickness, profile: "B", grade: b.plateGrade, quantity: 1, holeMm: b.washerHole, holes: [{ x: b.washerSize / 2, y: b.washerSize / 2 }] },
    holes: at(b.plateThickness / 2), washersAt: at(b.plateThickness + b.washerThickness / 2), rodTops: at(b.plateThickness + b.rodProjection), rodLengthMm: b.rodProjection + b.plateThickness + b.groutThickness + b.rodEmbedment,
    cutBack: b.modelFoot === "plate_top" ? 0 : b.plateThickness,
    // Once around the outside of the section, along its curves.
    weldLengthMm: s.aroundMm,
  } };
}

/** A member as it leaves the shop: cut back at each joint, with that joint's holes. */
export function expectedMember(m: JobMember, joints: readonly ExpectedJoint[], bases: readonly ExpectedBase[] = [], links: readonly ExpectedLink[] = []): ExpectedMember {
  const own = m.kind === "beam" ? joints.filter((j) => j.beam === m.id) : [], cut = (end: string) => (own.find((j) => j.key === `${m.id}:${end}`)?.cutBack ?? 0) + links.reduce((n, l) => n + l.cutBacks.reduce((k, c) => k + (c.member === m.id && c.end === end ? c.by : 0), 0), 0), under = m.kind === "column" ? bases.find((b) => b.column === m.id)?.cutBack ?? 0 : 0, startCut = cut("start") + (m.axes.x[2] > 0 ? under : 0), lengthMm = m.modelLength - under - cut("start") - cut("end");
  const holes = [...own.flatMap((j) => j.beamHoles.map((h) => ({ h, diameter: j.spec.holeDiameter, face: "web" as const }))), ...links.flatMap((l) => l.holes.flatMap((h) => (h.member === m.id ? [{ h: h.at, diameter: h.diameter, face: h.face }] : [])))].map(({ h, diameter, face }) => { const d = [h[0] - m.origin[0], h[1] - m.origin[1], h[2] - m.origin[2]] as const, dot = (a: Vec3) => d[0] * a[0] + d[1] * a[1] + d[2] * a[2]; return { x: dot(m.axes.x) - startCut, diameter, ...(face === "web" ? { y: dot(m.axes.v) + m.section.depth / 2 } : { y: dot(m.axes.u) + m.section.flangeWidth / 2, face }) }; });
  const copes = own.flatMap(({ spec: s, key }) => (s.cope === "top" ? [{ end: key.endsWith(":start") ? "start" as const : "end" as const, length: s.copeLength ?? 0, depth: s.copeDepth ?? 0, radius: s.copeRadius ?? 0 }] : []));
  return { member: m, startCut, weightKg: (m.section.massKgPerM * lengthMm) / 1000, piece: {
    lengthMm, heightMm: m.section.depth, flangeMm: m.section.flangeWidth, flangeThicknessMm: m.section.flangeThickness, thicknessMm: m.section.webThickness, profile: m.section.kind, radiusMm: m.section.kind === "RHS" ? m.section.sizes.outside : rootOf(m), grade: m.grade, quantity: 1, holeMm: holes[0]?.diameter ?? 0, holes, ...(copes.length ? { copes } : {}),
  } };
}
