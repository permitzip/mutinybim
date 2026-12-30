// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, type UnitSystem } from "@permitzip/bim-kernel";
import { csvRows, near, samePoints, type Check, type ExpectedPiece } from "./checks";
import type { FrameCoreResult } from "./core.js";
import { plateWeight, type ExpectedJoint, type ExpectedMember } from "./frame-expected";
import type { Vec3 } from "./frame-joints";
import { SAME_MM } from "./request";

/**
 * Checks across a whole job, against `frame-expected.ts`. A missing input is a gap, and leaves pieces out. A failed check
 * means something here is wrong, so it stops the whole job.
 */
export interface ExpectedJob { readonly joints: readonly ExpectedJoint[]; readonly members: readonly ExpectedMember[] }

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at = (a: Vec3, b: Vec3): boolean => samePoints([a], [b]);
const parallel = (a: Vec3, b: Vec3): boolean => Math.abs(Math.abs(dot(a, b)) - 1) < 1e-9;
const off = (p: Vec3, line: Vec3, along: Vec3): number => { const d = minus(p, line), k = dot(d, along); return Math.hypot(d[0] - along[0] * k, d[1] - along[1] * k, d[2] - along[2] * k); };

/** What the copied code built, piece by piece and joint by joint. */
export function checkFrameBuilt(core: FrameCoreResult, e: ExpectedJob, units: UnitSystem): readonly Check[] {
  const pieces: string[] = [], places: string[] = [], fit: string[] = [], fasteners: string[] = [], clear: string[] = [];
  const no = (list: string[], bad: boolean, words: string) => { if (bad) list.push(words); };
  const parts = new Map(core.parts.map((p) => [p.id, p])), placed = new Map(core.placed.map((p) => [p.id, p])), wanted = [...e.members.map((m) => m.member.id), ...e.joints.map((j) => j.plateId)];
  no(pieces, core.errors.length > 0, core.errors.join("; "));
  no(pieces, core.parts.length !== wanted.length || new Set(wanted).size !== wanted.length || wanted.some((id) => !parts.has(id)), "the pieces are not the members and plates of this job");
  no(pieces, core.missingText.length > 0, `the sheets lack the text for ${core.missingText.join(", ")}`);
  for (const { member: m, piece, startCut, weightKg } of e.members) {
    const p = parts.get(m.id), q = placed.get(m.id);
    if (!p || !q) continue;
    const holes = e.joints.filter((j) => j.beam === m.id).flatMap((j) => j.beamHoles.map((h) => [...h, j.spec.holeDiameter]));
    no(pieces, p.type !== m.kind || p.cuts > 0 || p.holes.some((h) => !h.round || h.face !== "web") || p.profile.toUpperCase() !== m.section.name.toUpperCase() || p.material !== m.grade, `${m.id} has a section, grade, cut or hole that was not asked for`);
    no(pieces, !near(p.lengthMm, piece.lengthMm), `${m.id} is ${fineLengthText(p.lengthMm, units)} long, ${fineLengthText(Math.abs(p.lengthMm - piece.lengthMm), units)} from what the model gives`);
    no(pieces, !near(p.weightKg, weightKg, weightKg / 200), `${m.id} weighs ${p.weightKg} kg, not ${weightKg}`);
    const start = [0, 1, 2].map((i) => (m.origin[i] ?? 0) + (m.axes.x[i] ?? 0) * startCut);
    no(places, !samePoints([q.start], [start]) || dot(q.x, m.axes.x) < 1 - 1e-9 || !parallel(q.v, m.axes.v), `${m.id} is not where the model has it`);
    no(places, !samePoints(p.holes.map((h) => [...h.world, h.diameter]), holes), `${m.id}'s holes are not where the model and the designs put them`);
  }
  const usedHoles = new Map<string, string>();
  for (const j of e.joints) {
    const s = j.spec, p = parts.get(j.plateId), q = placed.get(j.plateId), beam = parts.get(j.beam), bolts = core.bolts.filter((b) => b.connection === j.key), welds = core.welds.filter((w) => w.connection === j.key);
    if (p && q) {
      no(pieces, p.type !== "plate" || p.cuts > 0 || !near(p.lengthMm, s.plateHeight) || !near(p.widthMm ?? Number.NaN, s.plateWidth) || !near(p.thicknessMm ?? Number.NaN, s.plateThickness) || p.material !== s.plateGrade || p.holes.some((h) => !h.round), `the plate at ${j.key} has a size, grade or cut that was not asked for`);
      no(places, !at(q.middle, j.plateAt) || !parallel(q.x, j.axes.up) || !parallel(q.u, j.axes.out) || !parallel(q.v, j.axes.through), `the plate at ${j.key} is not where its design puts it`);
      no(places, !samePoints(p.holes.map((h) => [...h.world, h.diameter]), j.plateHoles.map((h) => [...h, s.holeDiameter])), `the plate at ${j.key} has a hole missing or out of place`);
    }
    no(fasteners, bolts.length !== s.boltRows || bolts.some((b) => !near(b.diameter, s.boltDiameter) || !near(b.length, s.boltLength) || !near(b.grip, j.gripMm) || b.grade !== s.boltGrade), `the bolts at ${j.key} are not the number, size, length, grip or grade asked for`);
    const [weld] = welds;
    no(fasteners, welds.length !== 1 || !weld || weld.kind !== "fillet" || !weld.both || !near(weld.size, s.weldSize) || !near(weld.length, j.weldLengthMm) || [...weld.between].sort().join() !== [j.support, j.plateId].sort().join(), `the weld at ${j.key} is not one fillet on both sides of the plate, at the size asked for, to ${j.support}`);
    // Each bolt goes through one hole in the beam and one in the plate, in line with it, with the two pieces touching. No other bolt uses either.
    for (const b of bolts) {
      const through = [...(beam ? [beam] : []), ...(p ? [p] : [])].map((part) => part.holes.map((h, i) => ({ h, name: `${part.id}#${i}` })).filter(({ h }) => off(h.world, b.head, b.axis) <= SAME_MM && Math.abs(dot(minus(h.world, b.head), b.axis)) <= b.length));
      const [a, z] = through.map((t) => t[0]);
      no(fit, through.some((t) => t.length !== 1), `a bolt at ${j.key} does not have one hole in each piece in line with it`);
      if (a && z) no(fit, !near(Math.abs(dot(minus(a.h.world, z.h.world), b.axis)), j.gripMm / 2), `the plate and beam at ${j.key} do not touch`);
      for (const t of through) for (const { name } of t) { no(fit, usedHoles.has(name), `${usedHoles.get(name)} and ${j.key} share a hole`); usedHoles.set(name, j.key); }
    }
  }
  no(fit, core.parts.flatMap((p) => p.holes.map((_, i) => `${p.id}#${i}`)).some((name) => !usedHoles.has(name)), "a hole has no bolt");
  no(fasteners, core.bolts.length !== e.joints.reduce((n, j) => n + j.spec.boltRows, 0) || core.welds.length !== e.joints.length, "there are bolts or welds that belong to no joint");
  for (const c of core.clashes) clear.push(`${c.a} runs ${fineLengthText(c.depthMm, units)} into ${c.b}`);
  return [
    { check: "Every member and plate, with the section, sizes, grade and weight asked for", problems: pieces },
    { check: "Every piece and hole is where the Mutiny model and its design put it, within 0.01 mm", problems: places },
    { check: "Every bolt lines up with one hole in the beam and one in the plate, and no hole is shared", problems: fit },
    { check: "Bolt and weld sizes and counts at each joint", problems: fasteners },
    { check: "No piece runs into another", problems: clear },
  ];
}

/** Turned half round about its length, its width and its depth, a rolled piece is the same piece. */
const TURNS = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]] as const;
interface Shape { readonly key: string; readonly lengthMm: number; readonly points: readonly { readonly tag: string; readonly at: Vec3 }[] }
function sameShape(a: Shape, b: Shape, tolerance: number): boolean {
  if (a.key !== b.key || !near(a.lengthMm, b.lengthMm, tolerance) || a.points.length !== b.points.length) return false;
  const tags = [...new Set([...a.points, ...b.points].map((p) => p.tag))];
  return TURNS.some(([x, u, v]) => tags.every((tag) => samePoints(
    a.points.filter((p) => p.tag === tag).map(({ at: [px, pu, pv] }) => [x > 0 ? px : a.lengthMm - px, pu * u, pv * v]), b.points.filter((p) => p.tag === tag).map((p) => p.at), tolerance)));
}
const plateShape = (p: ExpectedPiece): Shape => ({ key: JSON.stringify(["plate", p.thicknessMm, p.heightMm, p.grade]), lengthMm: p.lengthMm, points: p.holes.map((h) => ({ tag: `hole ${p.holeMm}`, at: [h.x, h.y - p.heightMm / 2, 0] })) });
const memberShape = ({ member: m, piece }: ExpectedMember): Shape => ({ key: JSON.stringify([m.kind, m.section.name, m.grade]), lengthMm: piece.lengthMm, points: piece.holes.map((h) => ({ tag: `hole ${h.diameter ?? piece.holeMm}`, at: [h.x, 0, h.y - m.section.depth / 2] })) });

/** Pieces and assemblies compared one with another: those that share a mark have to be the same, and those that do not have to differ. */
export function checkFrameMarks(core: FrameCoreResult, e: ExpectedJob): Check {
  const problems: string[] = [], markOf = new Map(core.marks.flatMap((q) => q.ids.map((id) => [id, q.mark] as const)));
  const shapes = new Map<string, Shape>([...e.members.map((m) => [m.member.id, memberShape(m)] as const), ...e.joints.map((j) => [j.plateId, plateShape(j.plate)] as const)]);
  const assemblies = new Map(e.members.map((m): [string, Shape] => {
    const own = memberShape(m), local = (p: Vec3): Vec3 => { const d = minus(p, m.member.origin); return [dot(d, m.member.axes.x) - m.startCut, dot(d, m.member.axes.u), dot(d, m.member.axes.v)]; };
    const welded = e.joints.filter((j) => j.support === m.member.id).flatMap((j) => [j.plateAt, ...j.plateHoles].map((p, i) => ({ tag: `${i ? "hole" : "middle"} of ${markOf.get(j.plateId)}, weld ${j.spec.weldSize}`, at: local(p) })));
    return [m.member.id, { ...own, points: [...own.points, ...welded] }];
  }));
  const compare = (what: string, rows: readonly { readonly mark: string; readonly count: number; readonly ids: readonly string[] }[], known: ReadonlyMap<string, Shape>) => {
    const ids = rows.flatMap((r) => r.ids);
    if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) problems.push(`the ${what} marks do not cover every ${what} once`);
    if (new Set(rows.map((r) => r.mark)).size !== rows.length || rows.some((r) => !r.mark.startsWith("TEMP-") || r.count !== r.ids.length)) problems.push(`a ${what} mark is repeated, miscounted or not written as provisional`);
    for (const [i, r] of rows.entries()) {
      const first = known.get(r.ids[0] ?? "");
      for (const id of r.ids.slice(1)) { const other = known.get(id); if (!first || !other || !sameShape(first, other, 2 * SAME_MM)) problems.push(`${r.ids[0]} and ${id} share ${r.mark} and are not the same ${what}`); }
      for (const s of rows.slice(0, i)) { const other = known.get(s.ids[0] ?? ""); if (first && other && sameShape(first, other, SAME_MM / 10)) problems.push(`${s.mark} and ${r.mark} are the same ${what}`); }
    }
  };
  compare("piece", core.marks, shapes);
  compare("assembly", core.assemblies, assemblies);
  for (const a of core.assemblies) for (const id of a.ids) {
    const want = [markOf.get(id), ...e.joints.filter((j) => j.support === id).map((j) => markOf.get(j.plateId))].sort().join();
    if ([...a.members].sort().join() !== want) problems.push(`${a.mark} does not hold ${id} and the plates welded to it`);
  }
  return { check: "Pieces and assemblies that share a provisional mark are the same, weld sizes included, and those that do not are different", problems };
}

/** The lists, read back and counted again. */
export function checkFrameLists(csv: string, core: FrameCoreResult, e: ExpectedJob, label: string, gaps: readonly string[], size: (mm: number) => string, inches: boolean): Check {
  const rows = csvRows(csv), problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  const count = <T>(items: readonly T[], key: (t: T) => string, n: (t: T) => number = () => 1) => { const m = new Map<string, number>(); for (const t of items) m.set(key(t), (m.get(key(t)) ?? 0) + n(t)); return m; };
  const same = (got: ReadonlyMap<string, number>, want: ReadonlyMap<string, number>, tolerance = 0) => got.size === want.size && [...want].every(([k, v]) => Math.abs((got.get(k) ?? Number.NaN) - v) <= tolerance);
  no(!csv.startsWith(label), "are not labeled");
  no(gaps.some((g) => !rows.some((r) => r[0] === g)), "do not say what is missing");
  const material = rows.filter((r) => r[0]?.startsWith("TEMP-") && !r[0].startsWith("TEMP-ASM-")), assemblies = rows.filter((r) => r[0]?.startsWith("TEMP-ASM-"));
  no(material.length !== core.marks.length || !same(count(material, (r) => r[0] ?? "", (r) => Number(r[5])), count(core.marks, (m) => m.mark, (m) => m.ids.length)), "do not list each piece mark once with its quantity");
  no(assemblies.length !== core.assemblies.length || !same(count(assemblies, (r) => r[0] ?? "", (r) => Number(r[3])), count(core.assemblies, (m) => m.mark, (m) => m.ids.length)), "do not list each assembly mark once with its quantity");
  const weight = (e.members.reduce((n, m) => n + m.weightKg, 0) + e.joints.reduce((n, j) => n + plateWeight(j.spec), 0)) * (inches ? 2.2046226 : 1), total = Number(rows.filter((r) => r[0] === "Total")[0]?.[7]);
  no(!near(total, weight, weight / 200), `add up to ${total}, not ${weight.toFixed(1)}`);
  const bolts = rows.filter((r) => r[0] === "Bolt"), key = (r: readonly string[]) => r.slice(0, 3).join("|");
  no(!same(count(bolts, (r) => key(r.slice(1)), (r) => Number(r[4])), count(e.joints, ({ spec: s }) => [size(s.boltDiameter), size(s.boltLength), s.boltGrade].join("|"), (j) => j.spec.boltRows)), "do not list the bolts of every joint");
  const welds = rows.filter((r) => r[0] === "fillet, both sides");
  no(!same(count(welds, (r) => r[1] ?? "", (r) => Number(r[2])), count(e.joints, (j) => size(j.spec.weldSize))), "do not list the shop weld of every plate");
  return { check: "Material, assembly, bolt and weld lists, read back from the file and counted again", problems };
}

