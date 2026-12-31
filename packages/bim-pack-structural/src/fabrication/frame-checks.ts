// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, type UnitSystem } from "@permitzip/bim-kernel";
import { csvRows, near, samePoints, type Check, type ExpectedPiece } from "./checks";
import type { FrameCoreResult, FrameSteel } from "./core.js";
import type { ExpectedBase, ExpectedJoint, ExpectedMember } from "./frame-expected";
import type { Vec3 } from "./frame-joints";
import type { ExpectedLink } from "./frame-link";
import { jobBolts, jobParts, jobWelds, type JobPart } from "./frame-parts";
import { SAME_MM } from "./request";

/**
 * Checks across a whole job, against `frame-expected.ts`. A missing input is a gap, and leaves pieces out. A failed check
 * means something here is wrong, so it stops the whole job.
 */
export interface ExpectedJob { readonly joints: readonly ExpectedJoint[]; /** Connections of every other kind. */ readonly links: readonly ExpectedLink[]; readonly bases: readonly ExpectedBase[]; readonly members: readonly ExpectedMember[] }

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at = (a: Vec3, b: Vec3): boolean => samePoints([a], [b]);
const parallel = (a: Vec3, b: Vec3): boolean => Math.abs(Math.abs(dot(a, b)) - 1) < 1e-9;
const off = (p: Vec3, line: Vec3, along: Vec3): number => { const d = minus(p, line), k = dot(d, along); return Math.hypot(d[0] - along[0] * k, d[1] - along[1] * k, d[2] - along[2] * k); };

/** What the copied code built, piece by piece and joint by joint. */
export function checkFrameBuilt(core: FrameSteel, e: ExpectedJob, units: UnitSystem, missing: readonly string[] = []): readonly Check[] {
  const pieces: string[] = [], places: string[] = [], fit: string[] = [], fasteners: string[] = [], clear: string[] = [];
  const no = (list: string[], bad: boolean, words: string) => { if (bad) list.push(words); };
  const parts = new Map(core.parts.map((p) => [p.id, p])), placed = new Map(core.placed.map((p) => [p.id, p])), wanted = [...e.members.map((m) => m.member.id), ...jobParts(e).map((p) => p.id)];
  no(pieces, core.errors.length > 0, core.errors.join("; "));
  no(pieces, core.parts.length !== wanted.length || new Set(wanted).size !== wanted.length || wanted.some((id) => !parts.has(id)), "the pieces are not the members and plates of this job");
  no(pieces, missing.length > 0, `the sheets lack the text for ${missing.join(", ")}`);
  for (const { member: m, piece, startCut, weightKg } of e.members) {
    const p = parts.get(m.id), q = placed.get(m.id);
    if (!p || !q) continue;
    const holes = [...e.joints.filter((j) => j.beam === m.id).flatMap((j) => j.beamHoles.map((h) => [...h, j.spec.holeDiameter, 0])), ...e.links.flatMap((l) => l.holes.filter((h) => h.member === m.id).map((h) => [...h.at, h.diameter, h.face === "web" ? 0 : 1000]))];
    no(pieces, p.type !== m.kind || p.cuts !== (piece.copes?.length ?? 0) || p.holes.some((h) => !h.round) || p.profile.toUpperCase() !== m.section.name.toUpperCase() || p.material !== m.grade, `${m.id} has a section, grade, cut or hole that was not asked for`);
    const cuts = core.copes.filter((c) => c.id === m.id);
    no(pieces, cuts.length !== (piece.copes?.length ?? 0) || (piece.copes ?? []).some((c) => !cuts.some((g) => g.end === c.end && g.side === "top" && near(g.length, c.length) && near(g.depth, c.depth) && near(g.radius, c.radius))), `${m.id} does not have the copes asked for`);
    no(pieces, !near(p.lengthMm, piece.lengthMm), `${m.id} is ${fineLengthText(p.lengthMm, units)} long, ${fineLengthText(Math.abs(p.lengthMm - piece.lengthMm), units)} from what the model gives`);
    no(pieces, !near(p.weightKg, weightKg, weightKg / 200), `${m.id} weighs ${p.weightKg} kg, not ${weightKg}`);
    const start = [0, 1, 2].map((i) => (m.origin[i] ?? 0) + (m.axes.x[i] ?? 0) * startCut);
    no(places, !samePoints([q.start], [start]) || dot(q.x, m.axes.x) < 1 - 1e-9 || !parallel(q.v, m.axes.v), `${m.id} is not where the model has it`);
    no(places, !samePoints(p.holes.map((h) => [...h.world, h.diameter, h.face === "web" ? 0 : 1000]), holes), `${m.id}'s holes are not where the model and the designs put them`);
  }
  const usedHoles = new Map<string, string>(), links = new Map(e.links.map((l) => [l.key, l])), use = (name: string, key: string) => { no(fit, usedHoles.has(name), `${usedHoles.get(name)} and ${key} share a hole`); usedHoles.set(name, key); };
  // A joint can have a plate at the web and others at the flanges. Each bolt and weld there belongs to the one that asks for it.
  const linked = (b: FrameCoreResult["bolts"][number]): boolean => links.get(b.connection)?.bolts.some((w) => at(w.head, b.head)) ?? false, welded = (w: FrameCoreResult["welds"][number]): boolean => links.get(w.connection)?.parts.some((p) => w.between.includes(p.id)) ?? false;
  for (const l of e.links) {
    const bolts = core.bolts.filter((b) => b.connection === l.key && linked(b)), welds = core.welds.filter((w) => w.connection === l.key && welded(w));
    for (const want of l.parts) {
      const p = parts.get(want.id), q = placed.get(want.id), { piece } = want, flat = piece.profile === "B";
      if (!p || !q) continue;
      no(pieces, p.cuts > 0 || !near(p.lengthMm, piece.lengthMm) || (flat ? p.type !== "plate" || !near(p.widthMm ?? Number.NaN, piece.heightMm) || !near(p.thicknessMm ?? Number.NaN, piece.thicknessMm) : p.profile.toUpperCase() !== want.section?.name.toUpperCase()) || p.material !== piece.grade || p.holes.some((h) => !h.round) || !near(p.weightKg, want.weightKg, want.weightKg / 200), `${want.id} has a size, section, grade, weight or cut that was not asked for`);
      // An angle's two legs point one way each. A plate is the same from either face.
      no(places, !at(q.middle, want.at) || !parallel(q.x, want.axes.x) || (flat ? !parallel(q.u, want.axes.u) || !parallel(q.v, want.axes.v) : dot(q.u, want.axes.u) < 1 - 1e-9 || dot(q.v, want.axes.v) < 1 - 1e-9), `${want.id} is not where its design puts it`);
      no(places, !samePoints(p.holes.map((h) => [...h.world, h.diameter]), want.holes.map((h) => [...h, piece.holeMm])), `${want.id} has a hole missing or out of place`);
    }
    no(fasteners, bolts.length !== l.bolts.length || l.bolts.some((w, i) => { const b = bolts[i]; return !b || !at(b.head, w.head) || !at(b.axis, w.axis) || b.shop !== w.shop || !near(b.diameter, w.diameter) || !near(b.length, w.length) || !near(b.grip, w.grip) || b.grade !== w.grade; }), `the bolts at ${l.key} are not the number, place, size, length, grip or grade asked for`);
    no(fasteners, welds.length !== l.welds.length || l.welds.some((w) => { const got = welds.find((q) => [...q.between].sort().join() === [...w.between].sort().join()); return !got || got.kind !== "fillet" || (w.sides === "both" ? !got.both : !got.around) || !near(got.size, w.size) || !near(got.length, w.length, 0.5); }), `the welds at ${l.key} are not the fillets asked for`);
    for (const w of l.bolts) for (const id of w.through) {
      const own = parts.get(id)?.holes.flatMap((h, i) => (off(h.world, w.head, w.axis) <= SAME_MM && Math.abs(dot(minus(h.world, w.head), w.axis)) <= w.length ? [`${id}#${i}`] : [])) ?? [];
      no(fit, parts.has(id) && own.length !== 1, `a bolt at ${l.key} does not have one hole in ${id} in line with it`);
      for (const name of own) use(name, l.key);
    }
  }
  for (const j of e.joints) {
    const s = j.spec, p = parts.get(j.plateId), q = placed.get(j.plateId), beam = parts.get(j.beam), bolts = core.bolts.filter((b) => b.connection === j.key && !linked(b)), welds = core.welds.filter((w) => w.connection === j.key && !welded(w));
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
      for (const t of through) for (const { name } of t) use(name, j.key);
    }
  }
  for (const b of e.bases) {
    const s = b.spec, p = parts.get(b.plateId), q = placed.get(b.plateId), rods = core.bolts.filter((r) => r.connection === b.key), welds = core.welds.filter((w) => w.connection === b.key), washers = b.washerIds.flatMap((id) => { const w = parts.get(id); return w ? [w] : []; });
    if (p && q) {
      no(pieces, p.type !== "plate" || p.cuts > 0 || !near(p.lengthMm, s.plateLength) || !near(p.widthMm ?? Number.NaN, s.plateWidth) || !near(p.thicknessMm ?? Number.NaN, s.plateThickness) || p.material !== s.plateGrade || p.holes.some((h) => !h.round), `the base plate at ${b.column} has a size, grade or cut that was not asked for`);
      no(places, !at(q.middle, b.plateAt) || !parallel(q.x, b.axes.along) || !parallel(q.u, b.axes.across) || !parallel(q.v, b.axes.up), `the base plate at ${b.column} is not where its design puts it`);
      no(places, !samePoints(p.holes.map((h) => [...h.world, h.diameter]), b.holes.map((h) => [...h, s.holeDiameter])), `the base plate at ${b.column} has a hole missing or out of place`);
    }
    no(pieces, washers.some((w) => w.cuts > 0 || !near(w.lengthMm, s.washerSize) || !near(w.widthMm ?? Number.NaN, s.washerSize) || !near(w.thicknessMm ?? Number.NaN, s.washerThickness) || w.material !== s.plateGrade || w.holes.length !== 1 || !near(w.holes[0]?.diameter ?? Number.NaN, s.washerHole)), `a washer at ${b.column} has a size, grade or hole that was not asked for`);
    no(places, !samePoints(b.washerIds.map((id) => placed.get(id)?.middle ?? []), b.washersAt), `the washers at ${b.column} do not sit on their rods`);
    no(fasteners, rods.length !== 4 || rods.some((r) => r.kind !== "ANCHORBOLT" || !near(r.diameter, s.rodDiameter) || !near(r.length, b.rodLengthMm) || r.grade !== s.rodGrade), `the anchor rods at ${b.column} are not the number, size, length or grade asked for`);
    no(places, !samePoints(rods.map((r) => r.head), b.rodTops) || rods.some((r) => !at(r.axis, [0, 0, -1])), `the anchor rods at ${b.column} are not where their design puts them`);
    const [weld] = welds;
    no(fasteners, welds.length !== 1 || !weld || weld.kind !== "fillet" || !weld.around || !near(weld.size, s.weldSize) || !near(weld.length, b.weldLengthMm, 0.5) || [...weld.between].sort().join() !== [b.column, b.plateId].sort().join(), `the weld at ${b.column}'s foot is not one fillet all around it, at the size asked for`);
    for (const r of rods) for (const part of [...(p ? [p] : []), ...washers]) {
      const own = part.holes.map((h, i) => ({ h, name: `${part.id}#${i}` })).filter(({ h }) => off(h.world, r.head, r.axis) <= SAME_MM);
      if (part === p) no(fit, own.length !== 1, `an anchor rod at ${b.column} does not have one hole in the base plate in line with it`);
      for (const { name } of own) use(name, b.key);
    }
  }
  no(fit, core.parts.flatMap((p) => p.holes.map((_, i) => `${p.id}#${i}`)).some((name) => !usedHoles.has(name)), "a hole has no bolt or rod");
  no(fasteners, core.bolts.length !== jobBolts(e).length + 4 * e.bases.length || core.welds.length !== jobWelds(e).length, "there are bolts or welds that belong to no joint");
  for (const c of core.clashes) clear.push(`${c.a} runs ${fineLengthText(c.depthMm, units)} into ${c.b}`);
  return [
    { check: "Every member and plate, with the section, sizes, grade and weight asked for", problems: pieces },
    { check: "Every piece and hole is where the Mutiny model and its design put it, within 0.01 mm", problems: places },
    { check: "Every bolt and rod lines up with one hole in each piece it goes through, and no hole is shared or left over", problems: fit },
    { check: "Bolt, anchor rod and weld sizes and counts at each joint and base", problems: fasteners },
    { check: "No piece runs into another", problems: clear },
  ];
}

/** Turned half round about its length, its width and its depth, a wide flange or a tube is the same piece. */
const TURNS = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]] as const;
/** A channel only end for end about its width, and an angle in no way. */
const SAME_TURNS: Readonly<Record<ExpectedPiece["profile"], readonly (typeof TURNS)[number][]>> = { I: TURNS, RHS: TURNS, CHS: TURNS, B: TURNS, C: [TURNS[0], TURNS[2]], L: [TURNS[0]] };
interface Shape { readonly key: string; readonly turns: readonly (typeof TURNS)[number][]; readonly lengthMm: number; readonly points: readonly { readonly tag: string; readonly at: Vec3 }[] }
function sameShape(a: Shape, b: Shape, tolerance: number): boolean {
  if (a.key !== b.key || !near(a.lengthMm, b.lengthMm, tolerance) || a.points.length !== b.points.length) return false;
  const tags = [...new Set([...a.points, ...b.points].map((p) => p.tag))];
  return a.turns.some(([x, u, v]) => tags.every((tag) => samePoints(
    a.points.filter((p) => p.tag === tag).map(({ at: [px, pu, pv] }) => [x > 0 ? px : a.lengthMm - px, pu * u, pv * v]), b.points.filter((p) => p.tag === tag).map((p) => p.at), tolerance)));
}
const plateShape = (p: ExpectedPiece): Shape => ({ turns: TURNS, key: JSON.stringify(["plate", p.thicknessMm, p.heightMm, p.grade]), lengthMm: p.lengthMm, points: p.holes.map((h) => ({ tag: `hole ${p.holeMm}`, at: [h.x, h.y - p.heightMm / 2, 0] })) });
/** A hole by the part of the section it goes through. */
const holeIn = (p: ExpectedPiece, h: ExpectedPiece["holes"][number]): Vec3 => (!h.face || h.face === "web" ? [h.x, 0, h.y - p.heightMm / 2] : [h.x, h.y - p.flangeMm / 2, h.face === "top" ? p.heightMm / 2 : -p.heightMm / 2]);
const partShape = (p: JobPart): Shape => (p.section ? { turns: SAME_TURNS[p.section.kind], key: JSON.stringify(["part", p.section.digest, p.section.name.toUpperCase(), p.piece.grade]), lengthMm: p.piece.lengthMm, points: p.piece.holes.map((h) => ({ tag: `hole ${p.piece.holeMm}`, at: holeIn(p.piece, h) })) } : plateShape(p.piece));
const memberShape = ({ member: m, piece }: ExpectedMember): Shape => ({ turns: SAME_TURNS[m.section.kind], key: JSON.stringify([m.kind, m.section.digest, m.section.name.toUpperCase(), m.grade]), lengthMm: piece.lengthMm, points: [
  ...piece.holes.map((h) => ({ tag: `hole ${h.diameter ?? piece.holeMm}`, at: holeIn({ ...piece, heightMm: m.section.depth, flangeMm: m.section.flangeWidth }, h) })),
  ...(piece.copes ?? []).map((c) => ({ tag: `cope radius ${c.radius}`, at: [c.end === "start" ? c.length : piece.lengthMm - c.length, 0, m.section.depth / 2 - c.depth] as const })),
] });

/** Pieces and assemblies compared one with another: those that share a mark have to be the same, and those that do not have to differ. */
export function checkFrameMarks(core: FrameSteel, e: ExpectedJob): Check {
  const problems: string[] = [], markOf = new Map(core.marks.flatMap((q) => q.ids.map((id) => [id, q.mark] as const))), others = jobParts(e);
  const shapes = new Map<string, Shape>([...e.members.map((m) => [m.member.id, memberShape(m)] as const), ...others.map((p) => [p.id, partShape(p)] as const)]);
  // What ships loose is an assembly of its own.
  const assemblies = new Map([...others.flatMap((p): [string, Shape][] => (p.shipsOn === null ? [[p.id, partShape(p)]] : [])), ...e.members.map((m): [string, Shape] => {
    const own = memberShape(m), local = (p: Vec3): Vec3 => { const d = minus(p, m.member.origin); return [dot(d, m.member.axes.x) - m.startCut, dot(d, m.member.axes.u), dot(d, m.member.axes.v)]; };
    const on = others.filter((p) => p.shipsOn === m.member.id).flatMap((p) => [p.at, ...p.holes].map((q, i) => ({ tag: `${i ? "hole" : "middle"} of ${markOf.get(p.id)}, ${p.weldSize === null ? "bolted" : `weld ${p.weldSize}`}`, at: local(q) })));
    return [m.member.id, { ...own, points: [...own.points, ...on] }];
  })]);
  const written = /^[A-Za-z]{1,3}\d+$/;
  const compare = (what: string, rows: readonly { readonly mark: string; readonly count: number; readonly ids: readonly string[] }[], known: ReadonlyMap<string, Shape>) => {
    const ids = rows.flatMap((r) => r.ids);
    if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) problems.push(`the ${what} marks do not cover every ${what} once`);
    if (new Set(rows.map((r) => r.mark)).size !== rows.length || rows.some((r) => !written.test(r.mark) || r.count !== r.ids.length)) problems.push(`a ${what} mark is repeated, miscounted or not letters and a number`);
    for (const [i, r] of rows.entries()) {
      const first = known.get(r.ids[0] ?? "");
      for (const id of r.ids.slice(1)) { const other = known.get(id); if (!first || !other || !sameShape(first, other, 2 * SAME_MM)) problems.push(`${r.ids[0]} and ${id} share ${r.mark} and are not the same ${what}`); }
      for (const s of rows.slice(0, i)) { const other = known.get(s.ids[0] ?? ""); if (first && other && sameShape(first, other, SAME_MM / 10)) problems.push(`${s.mark} and ${r.mark} are the same ${what}`); }
    }
  };
  compare("piece", core.marks, shapes);
  compare("assembly", core.assemblies, assemblies);
  for (const a of core.assemblies) for (const id of a.ids) {
    const want = [markOf.get(id), ...others.filter((p) => p.shipsOn === id).map((p) => markOf.get(p.id))].sort().join();
    if ([...a.members].sort().join() !== want) problems.push(`${a.mark} does not hold ${id} and what is fixed to it in the shop`);
  }
  return { check: "Pieces and assemblies that share a mark are the same, weld sizes included, and those that do not are different", problems };
}

/** The lists, read back and counted again. */
export function checkFrameLists(csv: string, core: FrameCoreResult, e: ExpectedJob, label: string, gaps: readonly string[], size: (mm: number) => string, inches: boolean): Check {
  const rows = csvRows(csv), problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  const count = <T>(items: readonly T[], key: (t: T) => string, n: (t: T) => number = () => 1) => { const m = new Map<string, number>(); for (const t of items) m.set(key(t), (m.get(key(t)) ?? 0) + n(t)); return m; };
  const same = (got: ReadonlyMap<string, number>, want: ReadonlyMap<string, number>, tolerance = 0) => got.size === want.size && [...want].every(([k, v]) => Math.abs((got.get(k) ?? Number.NaN) - v) <= tolerance);
  no(!csv.startsWith(label), "are not labeled");
  no(gaps.some((g) => !rows.some((r) => r[0] === g)), "do not say what is missing");
  /** The rows under one heading, without the row of column names. */
  const under = (title: string) => { const i = rows.findIndex((r) => r.length === 1 && r[0] === title), rest = rows.slice(i + 2), end = rest.findIndex((r) => r.length < 2); return i < 0 ? [] : end < 0 ? rest : rest.slice(0, end); };
  const material = under("Material").filter((r) => r[0] !== "Total"), assemblies = under("Assemblies");
  no(material.length !== core.marks.length || !same(count(material, (r) => r[0] ?? "", (r) => Number(r[5])), count(core.marks, (m) => m.mark, (m) => m.ids.length)), "do not list each piece mark once with its quantity");
  no(assemblies.length !== core.assemblies.length || !same(count(assemblies, (r) => r[0] ?? "", (r) => Number(r[3])), count(core.assemblies, (m) => m.mark, (m) => m.ids.length)), "do not list each assembly mark once with its quantity");
  const weight = (e.members.reduce((n, m) => n + m.weightKg, 0) + jobParts(e).reduce((n, p) => n + p.weightKg, 0)) * (inches ? 2.2046226 : 1), total = Number(rows.filter((r) => r[0] === "Total")[0]?.[7]);
  no(!near(total, weight, weight / 200), `add up to ${total}, not ${weight.toFixed(1)}`);
  const bolts = rows.filter((r) => r[0] === "Bolt"), key = (r: readonly string[]) => r.slice(0, 3).join("|");
  no(!same(count(bolts, (r) => key(r.slice(1)), (r) => Number(r[4])), count(jobBolts(e), (b) => [size(b.diameter), size(b.length), b.grade].join("|"))), "do not list the bolts of every joint");
  no(!same(count(rows.filter((r) => r[0] === "Anchor rod"), (r) => key(r.slice(1)), (r) => Number(r[4])), count(e.bases, ({ spec: s, rodLengthMm }) => [size(s.rodDiameter), size(rodLengthMm), s.rodGrade].join("|"), () => 4)), "do not list the anchor rods of every base");
  const welds = rows.filter((r) => r[0] === "fillet, both sides");
  no(!same(count(rows.filter((r) => r[0] === "fillet, all around"), (r) => r[1] ?? "", (r) => Number(r[2])), count(jobWelds(e).filter((w) => w.sides === "around"), (w) => size(w.size))), "do not list every shop weld that goes all around");
  no(!same(count(welds, (r) => r[1] ?? "", (r) => Number(r[2])), count(jobWelds(e).filter((w) => w.sides === "both"), (w) => size(w.size))), "do not list the shop weld of every plate");
  return { check: "Material, assembly, bolt, anchor rod and weld lists, read back from the file and counted again", problems };
}

