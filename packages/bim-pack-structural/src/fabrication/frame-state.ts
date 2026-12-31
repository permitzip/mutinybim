// SPDX-License-Identifier: Apache-2.0
import type { CoreConnection, CoreLevel, CoreMember, CoreProfile, CoreState } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import { rootOf } from "./frame-expected";
import { topOf, type FrameRead, type JobMember, type MemberState, type Vec3 } from "./frame-joints";
import type { MemberSectionMm } from "./section-profile";
import type { FabricatorPreferences } from "./frame-request";

const ring = (points: MemberSectionMm["outline"]): readonly (readonly [number, number])[] => points.map((p) => [p.x, p.y]);
/** A section the drawing code has no row for: its own contour, sizes and weight, under the name the model gives it. */
export function coreProfile(s: MemberSectionMm): CoreProfile {
  const { kind, depth, width, web, flange, slope, root, toe, outside, inside } = s.sizes, curves = { ...(root ? { r: root } : {}), ...(toe ? { toe } : {}), ...(slope ? { slope } : {}) };
  return {
    name: s.name, kind, family: "model", source: "model", loops: [ring(s.outline), ...(s.hole ? [[...ring(s.hole)].reverse()] : [])], area: s.areaMm2, perimeter: s.aroundMm, massPub: s.massKgPerM, massFrom: s.massSource, digest: s.digest, ...(s.inexact.length ? { inexact: s.inexact.join(", ") } : {}), ...(s.simplified.length ? { simplified: s.simplified.join(", ") } : {}),
    ...(kind === "I" || kind === "C" ? { d: depth, bf: width, tw: web, tf: flange, ...curves } : kind === "L" ? { h: depth, b: width, t: web, ...curves } : kind === "RHS" ? { h: depth, b: width, t: web, ro: outside, ri: inside } : { D: depth, t: web }),
  };
}

/** How far a piece is turned about its own length from the way the copied code lays one: depth up, or along x where it stands. Degrees. */
function turnOf(m: JobMember): number {
  const { x, u } = m.axes, stands = Math.abs(x[2]) > 0.5, v0: Vec3 = stands ? [1, 0, 0] : [0, 0, 1], u0: Vec3 = [v0[1] * x[2] - v0[2] * x[1], v0[2] * x[0] - v0[0] * x[2], v0[0] * x[1] - v0[1] * x[0]], dot = (a: Vec3) => u[0] * a[0] + u[1] * a[1] + u[2] * a[2];
  return (Math.atan2(dot(v0), dot(u0)) * 180) / Math.PI + 0;
}

/** The job as the copied code takes it: the model's own members and grid lines, and each stated design as settings. */
export function coreState(members: readonly MemberState[], expected: ExpectedJob, grids: FrameRead["grids"], shop: FabricatorPreferences, name: string): CoreState {
  const byId = new Map(members.map((m) => [m.id, m.member]));
  const plain = { phase: 1, holes: [], cuts: [] } as const, tops = [...new Set(members.flatMap((m) => (m.member?.kind === "beam" ? [topOf(m.member)] : [])))].sort((a, b) => a - b);
  const add = (m: JobMember, along: number, up: number): Vec3 => [m.origin[0] + m.axes.x[0] * along, m.origin[1] + m.axes.x[1] * along, m.origin[2] + m.axes.x[2] * along + up];
  const steel = members.flatMap(({ member: m }): CoreMember[] => {
    if (!m) return [];
    // A base plate goes under the column's own foot, so where the model's foot is the top of the plate the column is given longer by it.
    const base = expected.bases.find((b) => b.column === m.id), flat = m.kind === "beam" && !m.section.own, up = flat ? m.section.depth / 2 : 0, down = base ? base.spec.plateThickness - base.cutBack : 0, rises = m.axes.x[2] >= 0;
    // A column's depth runs along y at 0 degrees in Mutiny and along x in the copied code.
    return [{ ...plain, id: m.id, type: m.kind, name: m.name, profile: m.section.name, material: m.grade, start: add(m, rises ? -down : 0, up), end: add(m, m.modelLength + (rises ? 0 : down), up), rotation: m.section.own ? turnOf(m) : m.kind === "beam" ? 0 : (Math.atan2(m.axes.u[1], m.axes.u[0]) * 180) / Math.PI + 90, position: flat ? "top" : "middle" }];
  });
  const plates = expected.joints.map((j): CoreConnection => {
    const p = j.spec, beam = byId.get(j.beam), support = byId.get(j.support), atStart = j.key.endsWith(":start"), depth = beam?.section.depth ?? 0, coped = p.cope === "top";
    // At a web the copied code adds the way past the support's flange to the plate's width and the bolts' place itself, unless the beam is coped.
    const past = support && p.support !== "column_flange" && !coped ? (support.section.flangeWidth - support.section.webThickness) / 2 : 0, middle = p.firstBoltBelowBeamTop + ((p.boltRows - 1) * p.boltPitch) / 2;
    // On a coped beam it measures from the middle of the web that is left clear of the lower root.
    const left = coped && beam ? (beam.section.flangeThickness + rootOf(beam) - (p.copeDepth ?? 0)) / 2 : 0;
    return { id: j.key, type: "sheartab", beam: j.beam, end: atStart ? "start" : "end", column: j.support, params: {
      tp: p.plateThickness, width: p.plateWidth - past, plateGrade: p.plateGrade, edge: p.boltVerticalEdge, eh: p.boltLineFromSupport - past, ev: depth / 2 - middle - left,
      boltD: p.boltDiameter, hole: p.holeDiameter, grade: p.boltGrade, boltL: p.boltLength, rows: p.boltRows, pitch: p.boltPitch, weld: p.weldSize, gap: p.beamEndGap,
      flip: atStart === (shop.plateSide === "left_from_support") ? 0 : 1, out: p.support === "column_web" ? 1 : 0,
      girder: coped ? 1 : 0, copeL: p.copeLength ?? 0, copeD: p.copeDepth ?? 0, copeR: p.copeRadius ?? 0,
      // Shapes this job does not cover, switched off by name.
      allowance: 0, full: 0, lift: 0, slot: 0, slotUp: 0, plumb: 0, baseH: 0, baseW: 0, neckR: 0,
    } };
  });
  const bases = expected.bases.map((e): CoreConnection => {
    const b = e.spec;
    return { id: e.key, type: "baseplate", column: e.column, params: {
      tp: b.plateThickness, length: b.plateLength, width: b.plateWidth, plateGrade: b.plateGrade, hole: b.holeDiameter, rodD: b.rodDiameter, grade: b.rodGrade, sx: b.rodSpacingAlongDepth, sy: b.rodSpacingAcross,
      projection: b.rodProjection, embed: b.rodEmbedment, grout: b.groutThickness, weld: b.weldSize, washers: 1, washerSize: b.washerSize, washerT: b.washerThickness,
      stiffeners: 0, stiffT: 0, stiffH: 0, lugD: 0, lugT: 0, lugW: 0,
    } };
  });
  // One plan shows the beams whose tops are within a meter of each other.
  const levels = tops.reduce<number[]>((all, z) => (all.length && z - (all[0] ?? 0) <= 1000 ? all : [z, ...all]), []).reverse();
  return { name, elevDepth: shop.drawingUnits === "feet_inches" ? 914.4 : 1000, members: steel, connections: [...plates, ...bases], footings: [], stairs: [], bolts: [], profiles: [...new Map(members.flatMap(({ member: m }) => (m?.section.own ? [[m.section.name.toUpperCase(), coreProfile(m.section)] as const] : []))).values()], plant: [], levels: levels.map((z, i): CoreLevel => ({ name: levels.length > 1 ? `beam tops ${i + 1}` : "beam tops", z })), grids, phases: [{ n: 1, name: "" }], numbering: { perPhase: false }, issues: [], seq: 1 };
}
