// SPDX-License-Identifier: Apache-2.0
import { sha384Digest, utf8Bytes } from "@permitzip/bim-kernel";
import { z } from "zod";
import { csvRows, readNc1, type Check } from "./checks";
import type { BoltRoom, JointClearance, Purpose } from "./frame-clearance";
import type { FrameCoreResult } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import { baseWeight, plateWeight, washerWeight } from "./frame-expected";
import { jobBolts, jobParts, jobWelds } from "./frame-parts";
import type { FootState, JointState, MemberState, Vec3 } from "./frame-joints";
import type { FrameJob } from "./frame-request";
import type { MemberSectionMm } from "./section-profile";

/**
 * The job's own record, `job-manifest.json`: every joint, piece, hole, bolt, weld, assembly and file, and what is still
 * missing. Version 0 and experimental, so its form can change. It names things by the model's IDs and the joint they
 * belong to. Marks are provisional and only point at them.
 */
export const MANIFEST_VERSION = 0;
export const MANIFEST_NAME = "NOT-FOR-FABRICATION_job-manifest.json";
export interface JobFile { readonly name: string; readonly shows: "piece" | "assembly" | "plan" | "elevation" | "field" | "anchor" | "machine_file" | "cutting_file" | "lists" | "register" | "model" | "record" | "identity" | "requirements"; readonly of: readonly string[]; readonly data: Uint8Array | string; readonly sheet?: string }

const text = z.string(), place = z.tuple([z.number(), z.number(), z.number()]), readiness = z.enum(["ready", "missing_input", "unsupported", "blocked"]), ROOM = z.enum(["PASS", "FAIL", "NOT CHECKED"]);
const MANIFEST = z.looseObject({
  status: z.literal("NOT FOR FABRICATION"), manifestVersion: z.literal(MANIFEST_VERSION),
  job: z.looseObject({ complete: z.boolean(), output: text, purpose: z.enum(["preview", "validated"]), boltRoom: z.looseObject({ result: ROOM.nullable(), joints: z.number(), open: z.array(z.looseObject({ joint: text, result: ROOM })) }) }),
  joints: z.array(z.looseObject({ id: text, beam: text, support: text.nullable(), geometry: readiness, reasons: z.array(text), boltAccess: z.looseObject({ result: ROOM }).nullish() })),
  bases: z.array(z.looseObject({ id: text, column: text, geometry: readiness, reasons: z.array(text) })),
  pieces: z.array(z.looseObject({ id: text, state: z.enum(["included", "withheld"]), provisionalMark: text.nullable(), assembly: text.nullable() })),
  holes: z.array(z.looseObject({ id: text, joint: text, piece: text, at: place })),
  bolts: z.array(z.looseObject({ id: text, joint: text, pieces: z.array(text), holes: z.array(text) })),
  anchorRods: z.array(z.looseObject({ id: text, joint: text, pieces: z.array(text), holes: z.array(text) })),
  welds: z.array(z.looseObject({ id: text, joint: text, pieces: z.array(text) })),
  assemblies: z.array(z.looseObject({ provisionalMark: text, quantity: z.number(), each: z.array(z.looseObject({ main: text, attached: z.array(text) })) })),
  withoutMachineFile: z.array(z.looseObject({ provisionalMark: text, reason: text })),
  files: z.array(z.looseObject({ name: text, shows: text, of: z.array(text), sha384: text })),
});

const round = (v: number): number => Number(v.toFixed(3)) + 0, spot = (p: Vec3): Vec3 => [round(p[0]), round(p[1]), round(p[2])], way = (p: Vec3): Vec3 => [Number(p[0].toFixed(6)) + 0, Number(p[1].toFixed(6)) + 0, Number(p[2].toFixed(6)) + 0];
const bytesOf = (data: Uint8Array | string): Uint8Array => (typeof data === "string" ? utf8Bytes(data) : data);

export interface ManifestInput {
  readonly job: FrameJob; readonly request: unknown; readonly revision: number; readonly complete: boolean; readonly purpose: Purpose; readonly boltRoom: BoltRoom; readonly timeStamp: string | null;
  readonly members: readonly MemberState[]; readonly joints: readonly JointState[]; readonly feet: readonly FootState[]; readonly expected: ExpectedJob; readonly clearance: readonly JointClearance[]; readonly core: FrameCoreResult;
  readonly files: readonly JobFile[]; /** Marks no machine file is made for, and why. */ readonly refusedNc1: ReadonlyMap<string, string>; readonly checks: readonly string[]; readonly gaps: readonly string[]; readonly notCovered: readonly string[]; /** What the 3D model file holds against what the job calls for. */ readonly modelFile: unknown; readonly note: string;
}

/** Where a section's geometry is from, for one Mutiny's own catalog does not have. */
const sectionRecord = (s: MemberSectionMm) => (s.own ? { sectionGeometry: { kind: s.kind, depthMm: round(s.depth), widthMm: round(s.flangeWidth), webOrWallMm: round(s.webThickness), flangeMm: round(s.flangeThickness), areaMm2: round(s.areaMm2), kgPerM: round(s.massKgPerM), source: s.source, weightFrom: s.massSource, exact: !s.inexact.length, missing: s.inexact, notShown: s.simplified, digest: s.digest } } : {});

/** What the bolts of a joint have room for, by its tightest bolt. */
const accessRecord = (c: JointClearance | undefined) => c && { result: c.result, scenario: c.scenario, method: c.method, envelope: c.envelope, answers: c.answers.map((a) => ({ question: a.question, result: a.result, bolt: a.bolt, why: a.why, part: a.part })) };

export function jobManifest(m: ManifestInput): string {
  const mark = new Map(m.core.marks.flatMap((q) => q.ids.map((id) => [id, q.mark] as const))), included = new Map(m.expected.members.map((x) => [x.member.id, x]));
  const assembly = new Map(m.core.assemblies.flatMap((q) => q.ids.map((id) => [id, q.mark] as const)));
  const axes = (a: { readonly along: Vec3; readonly across: Vec3; readonly through: Vec3 }) => ({ along: way(a.along), across: way(a.across), through: way(a.through) });
  const ownIds = new Set(m.expected.links.flatMap((l) => l.parts.map((p) => p.id))), parts = jobParts(m.expected), linked = parts.filter((p) => ownIds.has(p.id)), bolts = jobBolts(m.expected), inLink = new Map(m.expected.links.map((l) => [l.key, new Set([...l.members, ...l.parts.map((p) => p.id)])] as const));
  const holes = m.expected.joints.flatMap((j) => ([["beam", j.beam, j.beamHoles], ["plate", j.plateId, j.plateHoles]] as const).flatMap(([role, piece, at]) => at.map((p, i) => ({ id: `${j.key}/${role}/hole-${i + 1}`, joint: j.key, piece, diameterMm: j.spec.holeDiameter, at: spot(p), axis: way(j.axes.through) }))));
  const baseHoles = m.expected.bases.flatMap((b) => [
    ...b.holes.map((p, i) => ({ id: `${b.key}/plate/hole-${i + 1}`, joint: b.key, piece: b.plateId, diameterMm: b.spec.holeDiameter, at: spot(p), axis: way(b.axes.up) })),
    ...b.washersAt.map((p, i) => ({ id: `${b.key}/washer-${i + 1}/hole-1`, joint: b.key, piece: b.washerIds[i] ?? "", diameterMm: b.spec.washerHole, at: spot(p), axis: way(b.axes.up) })),
  ]);
  // In a joint with both kinds of plate, a hole of the single plate's own keeps the name it has above.
  const named = new Set(holes.map((h) => h.id)), linkHoles = bolts.flatMap((b) => (inLink.has(b.joint) ? b.holes.filter((h) => !named.has(h.id)).map((h) => ({ id: h.id, joint: b.joint, piece: h.piece, diameterMm: b.hole, at: spot(h.at), axis: way(b.axis) })) : []));
  const record = {
    status: "NOT FOR FABRICATION", note: m.note, manifestVersion: MANIFEST_VERSION, units: { length: "mm", weight: "kg", places: "model coordinates, x east, y north, z up" },
    job: { complete: m.complete, output: m.job.output ?? "ready_pieces", purpose: m.purpose, boltRoom: m.boltRoom, modelRevision: m.revision, madeAt: m.timeStamp, columnBases: m.job.bases ? "in this job" : "not in this job: every column's base detail is missing", issue: m.job.issue,  request: m.request },
    statements: { geometry: "ready, missing_input, unsupported or blocked at each joint, decided here", boltAccess: "PASS, FAIL or NOT CHECKED at each joint. A PASS is for the stated sizes, tool envelope and steel in place only", purpose: "validated only for a complete job asked for as validated_job whose every joint reads PASS for room for its bolts. It covers that room alone, not anchor rods, erection or strength, and releases nothing. Every other job is a preview", engineering: "each design as stated by its document and revision, not checked here", release: "not_released" },
    joints: m.joints.map((j) => { const spec = j.specification === null ? undefined : m.job.specifications.get(j.specification) ?? m.job.links.get(j.specification); return {
      id: j.key, beam: j.beam, end: j.end, support: j.support, position: j.position, specification: j.specification, geometry: j.status, reasons: j.reasons,
      engineering: spec?.status === "ready" ? { ...spec.value.design, state: "as stated, not checked here" } : null, release: "not_released", at: spot(j.at), awayFromSupport: way(j.away), boltAccess: accessRecord(m.clearance.find((c) => c.joint === j.key)),
    }; }),
    bases: m.feet.map((f) => { const spec = f.specification === null ? undefined : m.job.baseSpecifications.get(f.specification); return { id: f.key, column: f.column, specification: f.specification, geometry: f.status, reasons: f.reasons, engineering: spec?.status === "ready" ? { ...spec.value.design, state: "as stated, not checked here" } : null, release: "not_released" }; }),
    pieces: [
      ...m.members.map((s) => { const e = included.get(s.id); return { id: s.id, from: { member: s.id }, name: s.name, kind: s.member?.kind ?? "member", state: e ? "included" : "withheld", reasons: s.reasons, provisionalMark: mark.get(s.id) ?? null, assembly: assembly.get(s.id) ?? null,
        ...(e ? { section: e.member.section.name, ...sectionRecord(e.member.section), grade: e.piece.grade, lengthMm: round(e.piece.lengthMm), weightKg: round(e.weightKg), start: spot([0, 1, 2].map((i) => (e.member.origin[i] ?? 0) + (e.member.axes.x[i] ?? 0) * e.startCut) as [number, number, number]), axes: axes({ along: e.member.axes.x, across: e.member.axes.u, through: e.member.axes.v }) } : {}) }; }),
      ...m.expected.joints.map((j) => ({ id: j.plateId, from: { joint: j.key }, name: `plate at ${j.key}`, kind: "plate", state: "included", reasons: [], provisionalMark: mark.get(j.plateId) ?? null, assembly: assembly.get(j.support) ?? null,
        thicknessMm: j.spec.plateThickness, widthMm: j.spec.plateWidth, lengthMm: j.spec.plateHeight, grade: j.spec.plateGrade, weightKg: round(plateWeight(j.spec)), middle: spot(j.plateAt), axes: axes({ along: j.axes.up, across: j.axes.out, through: j.axes.through }) })),
      ...m.expected.bases.flatMap((b) => { const along = axes({ along: b.axes.along, across: b.axes.across, through: b.axes.up }), s = b.spec; return [
        { id: b.plateId, from: { joint: b.key }, name: `base plate of ${b.column}`, kind: "base plate", state: "included", reasons: [], provisionalMark: mark.get(b.plateId) ?? null, assembly: assembly.get(b.column) ?? null, thicknessMm: s.plateThickness, widthMm: s.plateWidth, lengthMm: s.plateLength, grade: s.plateGrade, weightKg: round(baseWeight(s)), middle: spot(b.plateAt), axes: along },
        ...b.washerIds.map((id, i) => ({ id, from: { joint: b.key }, name: `washer ${i + 1} of ${b.column}, ships loose`, kind: "plate washer", state: "included", reasons: [], provisionalMark: mark.get(id) ?? null, assembly: assembly.get(id) ?? null, thicknessMm: s.washerThickness, widthMm: s.washerSize, lengthMm: s.washerSize, grade: s.plateGrade, weightKg: round(washerWeight(s)), middle: spot(b.washersAt[i] ?? b.plateAt), axes: along })),
      ]; }),
      ...linked.map((p) => ({ id: p.id, from: { joint: p.joint }, name: `${p.role} at ${p.joint}${p.shipsOn === null ? ", ships loose" : ""}`, kind: p.role, state: "included", reasons: [], provisionalMark: mark.get(p.id) ?? null, assembly: assembly.get(p.shipsOn ?? p.id) ?? null,
        ...(p.section ? { section: p.section.name, ...sectionRecord(p.section) } : { thicknessMm: p.piece.thicknessMm, widthMm: p.piece.heightMm }), lengthMm: round(p.piece.lengthMm), grade: p.piece.grade, weightKg: round(p.weightKg), middle: spot(p.at), axes: axes({ along: p.axes.x, across: p.axes.u, through: p.axes.v }) })),
    ],
    holes: [...holes, ...baseHoles, ...linkHoles],
    bolts: bolts.map((b) => ({ id: b.id, joint: b.joint, placed: b.shop ? "shop" : "field", pieces: b.through, holes: b.holes.map((h) => h.id), diameterMm: b.diameter, lengthMm: b.length, gripMm: round(b.grip), grade: b.grade })),
    anchorRods: m.expected.bases.flatMap((b) => b.rodTops.map((p, i) => ({ id: `${b.key}/rod-${i + 1}`, joint: b.key, placed: "in concrete, by others", pieces: [b.plateId, b.washerIds[i] ?? ""], holes: [`${b.key}/plate/hole-${i + 1}`, `${b.key}/washer-${i + 1}/hole-1`], diameterMm: b.spec.rodDiameter, lengthMm: round(b.rodLengthMm), top: spot(p), projectionMm: b.spec.rodProjection, embedmentMm: b.spec.rodEmbedment, groutMm: b.spec.groutThickness, grade: b.spec.rodGrade }))),
    welds: jobWelds(m.expected).map((w) => ({ id: w.id, joint: w.joint, placed: "shop", pieces: w.between, type: w.sides === "around" ? "fillet_all_around" : "fillet_both_sides", sizeMm: w.size, lengthMm: round(w.length) })),
    assemblies: m.core.assemblies.map((a) => ({ provisionalMark: a.mark, quantity: a.count, weightKg: round(a.weightKg), each: a.ids.map((id) => ({ main: id, attached: parts.filter((p) => p.shipsOn === id).map((p) => p.id) })) })),
    withoutMachineFile: [...m.refusedNc1].map(([provisionalMark, reason]) => ({ provisionalMark, reason })),
    files: m.files.map((f) => ({ name: f.name, shows: f.shows, of: f.of, sha384: sha384Digest(bytesOf(f.data)) })),
    checks: m.checks.map((check) => ({ check, passed: true })), modelFile: m.modelFile, gaps: m.gaps, notCovered: m.notCovered,
  };
  return `${JSON.stringify(record, null, 2)}\n`;
}

/** Opens the finished files as a stranger would and holds each against the manifest: digests, quantities and every reference. */
export function checkJobFiles(files: readonly { readonly name: string; readonly data: Uint8Array | string }[]): Check {
  const check = "The manifest agrees with every file: digests, quantities, and every joint, piece, hole, bolt, weld and assembly it names";
  const own = files.find((f) => f.name === MANIFEST_NAME);
  let stored: unknown = null;
  try { stored = JSON.parse(typeof own?.data === "string" ? own.data : ""); } catch { /* the schema says so below */ }
  const parsed = MANIFEST.safeParse(stored);
  if (!parsed.success) return { check, problems: [`the manifest is missing or damaged at ${parsed.error.issues[0]?.path.join(".") || "its start"}`] };
  const m = parsed.data, problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  const others = files.filter((f) => f.name !== MANIFEST_NAME), named = new Map(m.files.map((f) => [f.name, f]));
  no(named.size !== m.files.length || others.length !== named.size || others.some((f) => !named.has(f.name)), "the manifest does not name every file once");
  for (const f of others) no(named.get(f.name)?.sha384 !== sha384Digest(bytesOf(f.data)), `${f.name} is not the file the manifest was made with`);
  const joints = new Set([...m.joints, ...m.bases].map((j) => j.id)), pieces = new Map(m.pieces.map((p) => [p.id, p])), holes = new Map(m.holes.map((h) => [h.id, h]));
  for (const [what, list] of [["joint", m.joints], ["piece", m.pieces], ["hole", m.holes], ["bolt", m.bolts], ["anchor rod", m.anchorRods], ["weld", m.welds]] as const) no(new Set(list.map((x) => x.id)).size !== list.length, `two ${what}s have one ID`);
  for (const x of [...m.holes, ...m.bolts, ...m.anchorRods, ...m.welds]) no(!joints.has(x.joint), `${x.id} is at ${x.joint}, which is not a joint`);
  for (const h of m.holes) no(!pieces.has(h.piece), `${h.id} is in ${h.piece}, which is not a piece`);
  for (const x of [...m.bolts, ...m.anchorRods, ...m.welds]) no(new Set(x.pieces).size < 2 || new Set(x.pieces).size !== x.pieces.length || x.pieces.some((p) => !pieces.has(p)), `${x.id} does not join two pieces or more`);
  const fasteners = [...m.bolts, ...m.anchorRods], used = fasteners.flatMap((b) => b.holes);
  no(used.length !== holes.size || new Set(used).size !== used.length || fasteners.some((b) => b.holes.some((h) => !b.pieces.includes(holes.get(h)?.piece ?? "") || holes.get(h)?.joint !== b.joint)), "the bolts and holes do not pair up");
  const included = m.pieces.filter((p) => p.state === "included"), marks = new Map<string, number>();
  for (const p of included) marks.set(p.provisionalMark ?? "", (marks.get(p.provisionalMark ?? "") ?? 0) + 1);
  no(m.pieces.some((p) => (p.state === "included") !== (p.provisionalMark !== null)), "a piece is included without a mark, or withheld with one");
  no(m.job.complete !== (included.length === m.pieces.length && [...m.joints, ...m.bases].every((j) => j.geometry === "ready")), "the manifest calls the job complete when it is not, or the other way round");
  const rooms = m.joints.flatMap((j) => (j.boltAccess || j.geometry === "ready" ? [{ joint: j.id, result: j.boltAccess?.result ?? "NOT CHECKED" as const }] : [])), notPassed = rooms.filter((r) => r.result !== "PASS"), said = m.job.boltRoom;
  no(said.joints !== rooms.length || said.open.length !== notPassed.length || notPassed.some((r) => !said.open.some((q) => q.joint === r.joint && q.result === r.result)) || said.result !== ((["FAIL", "NOT CHECKED", "PASS"] as const).find((k) => rooms.some((r) => r.result === k)) ?? null), "the manifest sums up the room for bolts differently from its joints");
  no(m.job.purpose === "validated" && (!m.job.complete || notPassed.length > 0 || m.job.output !== "validated_job"), "the manifest calls the job validated while room for its bolts is not a PASS at every joint");
  const nc1 = new Map(others.filter((f) => f.name.endsWith(".nc1")).map((f) => { const r = readNc1(typeof f.data === "string" ? f.data : ""); return [r.mark, r.quantity] as const; }));
  const without = new Set(m.withoutMachineFile.map((x) => x.provisionalMark));
  no(nc1.size + without.size !== marks.size || [...marks].some(([k, n]) => (without.has(k) ? nc1.has(k) : nc1.get(k) !== n)), "the machine files do not make each included piece once, less the marks it names as having none");
  for (const a of m.assemblies) {
    no(a.quantity !== a.each.length, `${a.provisionalMark} has the wrong quantity`);
    no(new Set(a.each.map((x) => [pieces.get(x.main)?.provisionalMark, ...x.attached.map((p) => pieces.get(p)?.provisionalMark).sort()].join())).size !== 1, `${a.provisionalMark} holds different pieces from one to the next`);
  }
  const mains = m.assemblies.flatMap((a) => a.each.map((x) => x.main)), attached = m.assemblies.flatMap((a) => a.each.flatMap((x) => x.attached));
  no([...mains, ...attached].some((id) => pieces.get(id)?.state !== "included") || new Set([...mains, ...attached]).size !== mains.length + attached.length, "an assembly holds a piece that is withheld, unknown or in two places");
  no(included.some((p) => !mains.includes(p.id) && !attached.includes(p.id) && p.assembly !== null), "a piece names an assembly that does not hold it");
  const lists = others.filter((f) => f.name.endsWith(".csv") && f.name.includes("_lists_")).flatMap((f) => csvRows(typeof f.data === "string" ? f.data : "")), bolts = lists.filter((r) => r[0] === "Bolt").reduce((n, r) => n + Number(r[4]), 0);
  const rods = lists.filter((r) => r[0] === "Anchor rod").reduce((n, r) => n + Number(r[4]), 0);
  no(rods !== m.anchorRods.length, `the lists have ${rods} anchor rods and the manifest ${m.anchorRods.length}`);
  no(bolts !== m.bolts.length, `the lists have ${bolts} bolts and the manifest ${m.bolts.length}`);
  const plates = included.filter((p) => p["thicknessMm"] !== undefined), cut = others.filter((f) => f.name.endsWith(".dxf")).length;
  no(cut !== new Set(plates.map((p) => p.provisionalMark)).size, "there is not one cutting file for each kind of plate");
  return { check, problems };
}
