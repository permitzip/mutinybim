// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, sha384Digest, unitSystemOf, utf8Bytes, levelOf } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import type { PackReadScope } from "@permitzip/bim-pack/runtime";
import { checkDxf, checkNc1, checkSheet, inchText, type Check } from "./checks";
import { BASE_PLATE_SETTINGS, runFrameCore, SHEAR_PLATE_SETTINGS, type CoreLevel, type FrameCoreResult } from "./core.js";
import { checkFrameBuilt, checkFrameLists, checkFrameMarks, type ExpectedJob } from "./frame-checks";
import { expectedBase, expectedJoint, expectedMember, type ExpectedBase, type ExpectedJoint, type ExpectedMember } from "./frame-expected";
import { readFrame, type FootState, type FrameRead, type JointState, type MemberState } from "./frame-joints";
import { checkFabricationIfc } from "./frame-ifc";
import { checkJobFiles, jobManifest, MANIFEST_NAME, type JobFile } from "./frame-manifest";
import { readFrameJob, type FrameJob } from "./frame-request";
import { changesFrom, JOB_RECORD, RECORD_NAME, RECORD_VERSION, type JobChanges, type JobRecord } from "./frame-record";
import { boltRegister, checkRegisters, drawingRegister, exceptionReport, exceptionsOf, pieceRegister, validationReport, type DrawingRow, type FrameException, type RegisterInput } from "./frame-reports";
import { checkAnchorSheet, checkAssemblySheet, checkElevations, checkFieldSheets, checkPlan, unreadable } from "./frame-sheets";
import { coreState } from "./frame-state";
import { FABRICATION_LABEL, sectionProblems } from "./shear-plate";

/**
 * Fabrication files for a steel frame of beams and columns joined by single plates, with a base plate under each column.
 * The model gives the members, the request gives the connection designs, and the copied code details and draws them.
 * Nothing is stored in the model. What is short of
 * an input is left out by name, when that was asked for. A failed check leaves no file at all. An experiment, so every
 * output says NOT FOR FABRICATION.
 */
export const FRAME_NOTE = "Experimental output. Marks are provisional and can change next time";
/** With an issue, marks stay with their steel from one set of files to the next. */
export const ISSUED_NOTE = "Experimental output. Marks are kept by this job's record alone";
export const FRAME_NOT_COVERED = [
  "No connection strength, bolt, weld, rod, member, frame stability or erection check was made, by AISC 360 or any other standard. Each design is used as its document states it.",
  "Splices, braces, moment connections, slopes and skews are not covered. A beam is coped only at its top, and only at a girder's web.",
  "Only beams and columns in the model are looked for around these members. Decks, hangers, stairs, facades and other parts fixed to them are not.",
  "Camber, mill and shop tolerances, finish, bolt installation, weld procedures and holes for erection are not on the drawings.",
  "The NC1 and DXF files were read back by a checker made for this package. No machine has read them.",
  "Concrete, reinforcement, edge distances and the setting tolerance of anchor rods are not looked at.",
] as const;
/** What is true of marks without an issue. */
const UNRECORDED = "Marks come from this job alone. They are not compared with any other steel in the model.", RECORDED = "Marks and revisions come from the record given with this job. They are not stored in the model or compared with any other job.";

export interface FrameJointReport {
  readonly id: string; readonly beam: string; readonly end: "start" | "end"; readonly support: string | null; readonly position: string | null; readonly specification: string | null;
  readonly geometry: "ready" | "missing_input" | "unsupported"; readonly engineering: string; readonly release: "not_released"; readonly reasons: readonly string[];
}
export interface FrameReport {
  readonly status: typeof FABRICATION_LABEL; readonly note: string;
  /** True when every joint and member is ready, so `complete_job` can be exported. */
  readonly complete: boolean;
  /** Inputs the whole job needs, whichever joints are ready. */
  readonly missing: readonly string[];
  readonly joints: readonly FrameJointReport[];
  readonly members: readonly { readonly id: string; readonly name: string; readonly state: "included" | "withheld"; readonly reasons: readonly string[] }[];
  readonly pieces: readonly { readonly provisionalMark: string; readonly piece: string; readonly profile: string; readonly grade: string; readonly quantity: number; readonly lengthMm: number; readonly weightKg: number }[];
  readonly assemblies: readonly { readonly provisionalMark: string; readonly pieces: readonly string[]; readonly quantity: number; readonly weightKg: number }[];
  readonly bases: readonly { readonly id: string; readonly column: string; readonly specification: string | null; readonly geometry: "ready" | "missing_input" | "unsupported"; readonly engineering: string; readonly release: "not_released"; readonly reasons: readonly string[] }[];
  readonly totals: { readonly pieces: number; readonly weightKg: number; readonly bolts: number; readonly anchorRods: number; readonly holes: number; readonly weldLengthMm: number };
  /** Every drawing with its number and revision. */
  readonly drawings: readonly DrawingRow[];
  /** What a person has to know before using the files, each named by what it is about. */
  readonly exceptions: readonly FrameException[];
  /** With `issue`: what is different from the files given out before. */
  readonly changes: JobChanges | null;
  readonly checks: readonly { readonly check: string; readonly passed: true }[];
  readonly warnings: readonly string[]; readonly notCovered: readonly string[];
}
export interface FramePackage { readonly report: FrameReport; readonly files: readonly { readonly name: string; readonly data: Uint8Array | string }[] }
export interface FrameOptions {
  readonly timeStamp?: string; readonly scope?: PackReadScope;
  /** For tests: changes what the copied code gave before it is checked. */
  readonly tamper?: (core: FrameCoreResult) => FrameCoreResult;
}

interface Settled { readonly job: FrameJob; readonly members: readonly MemberState[]; readonly joints: readonly JointState[]; readonly feet: readonly FootState[]; readonly grids: FrameRead["grids"]; readonly expected: ExpectedJob; readonly withheld: readonly string[]; readonly notes: readonly string[]; readonly complete: boolean }

/** Every joint and member with its status, and the geometry of all that is ready. */
function settle(model: ModelState, job: FrameJob, scope: PackReadScope | undefined): Settled | { readonly problems: readonly string[] } {
  const read = readFrame(model, job, scope);
  if ("problems" in read) return read;
  const known = new Set(read.joints.map((j) => j.key)), lost = [...job.assigned.keys()].filter((k) => !known.has(k));
  const problems = lost.map((k) => `joints names ${k}, which is not a beam end in this job`), units = unitSystemOf(model);
  const members = read.members.map((s): MemberState => { const off = s.member ? sectionProblems(s.id, s.member.section, units) : []; return off.length ? { ...s, status: "unsupported", reasons: [...s.reasons, ...off], member: null } : s; });
  const byId = new Map(members.map((s) => [s.id, s.member])), shop = job.fabricator, ready: ExpectedJoint[] = [];
  const joints = read.joints.map((j): JointState => {
    const spec = j.specification === null ? undefined : job.specifications.get(j.specification), beam = byId.get(j.beam), support = j.support === null ? null : byId.get(j.support);
    if (spec?.support && j.position && spec.support !== j.position) problems.push(`${j.key} is given ${spec.name}, a design for a ${spec.support}. This joint is a ${j.position}`);
    if (j.status !== "ready" || spec?.status !== "ready") return j;
    if (!beam || !support) return { ...j, status: "unsupported", reasons: [...j.reasons, "a member here has a section the drawing code has other sizes for"] };
    const e = expectedJoint(j, beam, support, spec.value, shop ?? { source: "", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ANSI-B" });
    if ("problems" in e) return { ...j, status: "unsupported", reasons: e.problems.map((p) => `the stated sizes do not fit: ${p}`) };
    ready.push(e.expected);
    return j;
  });
  const bases: ExpectedBase[] = [], feet = read.feet.map((f): FootState => {
    const spec = f.specification === null ? undefined : job.baseSpecifications.get(f.specification), column = byId.get(f.column);
    if (f.status !== "ready" || spec?.status !== "ready") return f;
    if (!column) return { ...f, status: "unsupported", reasons: [...f.reasons, "this column has a section the drawing code has other sizes for"] };
    const e = expectedBase(f, column, spec.value);
    if ("problems" in e) return { ...f, status: "unsupported", reasons: e.problems.map((p) => `the stated sizes do not fit: ${p}`) };
    bases.push(e.expected);
    return f;
  });
  if (problems.length) return { problems };
  const blocked = new Set([...joints, ...feet].filter((j) => j.status !== "ready").flatMap((j) => j.touches));
  const made = members.flatMap((s): ExpectedMember[] => (s.member && !blocked.has(s.id) ? [expectedMember(s.member, ready, bases)] : []));
  const short = new Set(made.filter((m) => m.piece.lengthMm <= 0).map((m) => m.member.id));
  if (short.size) return { problems: [...short].map((id) => `${id} is too short for the connections at its ends`) };
  const withheld = members.filter((s) => !made.some((m) => m.member.id === s.id)).map((s) => s.id);
  return { job, members, joints, feet, grids: read.grids, expected: { joints: ready, bases, members: made }, withheld, notes: read.notes, complete: !withheld.length && [...joints, ...feet].every((j) => j.status === "ready") && !job.missing.length };
}

/** The levels the job's own members are placed on, for the elevations. A model holds many others, such as ceilings and other buildings' floors. */
function levelsOf(model: ModelState, members: readonly MemberState[]): readonly CoreLevel[] {
  const under = members.flatMap((m) => { const e = model.elements[m.id], level = e && levelOf(model.elements, e); return level ? [level] : []; });
  const levels = [...new Set(under)].map((l): CoreLevel => ({ name: l.name, z: l.elevationMm })).sort((a, b) => a.z - b.z || a.name.localeCompare(b.name));
  return levels.filter((l, i) => i === 0 || l.z - (levels[i - 1]?.z ?? 0) > 1);
}

const stated = (d: { readonly basis: string; readonly document: string; readonly revision: string }): string => `${d.basis === "synthetic_example" ? "a made-up example, " : ""}${d.document} revision ${d.revision}, as stated, not checked here`;
const baseReport = (s: Settled): FrameReport["bases"] => s.feet.map((f) => {
  const spec = f.specification === null ? undefined : s.job.baseSpecifications.get(f.specification);
  return { id: f.key, column: f.column, specification: f.specification, geometry: f.status, reasons: f.reasons, release: "not_released", engineering: spec?.status === "ready" ? stated(spec.value.design) : "no complete design is stated" };
});
const jointReport = (s: Settled) => s.joints.map((j): FrameJointReport => {
  const spec = j.specification === null ? undefined : s.job.specifications.get(j.specification);
  return { id: j.key, beam: j.beam, end: j.end, support: j.support, position: j.position, specification: j.specification, geometry: j.status, reasons: j.reasons, release: "not_released",
    engineering: spec?.status === "ready" ? stated(spec.value.design) : "no complete design is stated" };
});

/** Why these files cannot be given out under the revision asked for. */
function issueProblems(job: FrameJob, modelId: string): readonly string[] {
  const { issue, previous } = job, last = previous?.revisions.at(-1);
  if (!issue || !previous || !last) return [];
  const given = previous.revisions.find((r) => r.revision === issue.revision);
  return [
    ...(previous.model === modelId ? [] : ["previous is the record of another model"]),
    ...(given ? [`revision ${issue.revision} was already given out on ${given.date}. Files under one revision never change, so use a new one`] : []),
    ...(issue.date < last.date ? [`issue.date is before revision ${last.revision}, given out on ${last.date}`] : []),
  ];
}

/** This issue's record, for the next one to go on from. */
function recordOf(job: FrameJob, model: ModelState, expected: ExpectedJob, core: FrameCoreResult, files: readonly JobFile[]): JobRecord | null {
  if (!job.issue || !core.log) return null;
  const { revision, date, note } = job.issue, mark = new Map(core.marks.flatMap((m) => m.ids.map((id) => [id, m.mark] as const))), held = new Map(core.assemblies.flatMap((a) => a.ids.map((id) => [id, a.mark] as const)));
  // A beam is placed by its top, which a new section leaves where it was.
  const spot = (m: ExpectedMember, along: number): [number, number, number] => { const { origin: o, axes: { x, v }, kind, section } = m.member, up = kind === "beam" ? section.depth / 2 : 0; return [o[0] + x[0] * along + v[0] * up, o[1] + x[1] * along + v[1] * up, o[2] + x[2] * along + v[2] * up].map((v) => Number(v.toFixed(3)) + 0) as [number, number, number]; };
  // A machine file goes with its piece's drawing. The lists and the 3D model are for the whole job, so they are written anew each time.
  const revOf = new Map(core.drawings.map((d) => [d.id, d.rev])), sheetOf = (f: JobFile) => f.sheet ?? `shop:${f.of[0] ?? ""}`;
  return JOB_RECORD.parse({
    status: FABRICATION_LABEL, recordVersion: RECORD_VERSION, model: String(model.modelId), revisions: [...(job.previous?.revisions ?? []), { revision, date, note, modelRevision: Number(model.revision) }], sheets: core.log, marks: core.kept,
    members: expected.members.map((m) => ({
      id: m.member.id, kind: m.member.kind, section: m.member.section.name, grade: m.member.grade, at: spot(m, 0), to: spot(m, m.member.modelLength), turn: Number(Math.atan2(m.member.axes.u[1], m.member.axes.u[0]).toFixed(6)) + 0, mark: mark.get(m.member.id), assembly: held.get(m.member.id),
      steel: sha384Digest(utf8Bytes(JSON.stringify([Number(m.piece.lengthMm.toFixed(3)), m.piece.holes.map((h) => [Number(h.x.toFixed(3)), Number(h.y.toFixed(3)), h.diameter]), m.piece.copes ?? []]))).slice(7, 23),
    })),
    files: files.map((f) => ({ name: f.name, sha384: sha384Digest(typeof f.data === "string" ? utf8Bytes(f.data) : f.data), rev: f.shows === "lists" || f.shows === "model" ? revision : revOf.get(sheetOf(f)) ?? "" })),
  });
}

/**
 * The report, and every file when at least one piece is ready. `timeStamp` is printed on the drawings; without one they
 * state no date. Problems mean the request is wrong or a check failed, and then there is no file.
 */
export function framePackage(model: ModelState, input: unknown, options: FrameOptions = {}): FramePackage | { readonly problems: readonly string[] } {
  const asked = readFrameJob(input, unitSystemOf(model));
  if ("problems" in asked) return asked;
  const s = settle(model, asked.job, options.scope);
  if ("problems" in s) return s;
  const { job, expected } = s, wrongIssue = issueProblems(job, String(model.modelId));
  if (wrongIssue.length) return { problems: wrongIssue };
  // Given out files carry the issue's own day, so the same issue is written the same way every time.
  const date = job.issue ? `${job.issue.date}T00:00:00.000Z` : options.timeStamp ?? null, shop = job.fabricator, note = job.issue ? ISSUED_NOTE : FRAME_NOTE, notCovered = [...FRAME_NOT_COVERED, job.issue ? RECORDED : UNRECORDED];
  if (date !== null && Number.isNaN(Date.parse(date))) return { problems: ["the time stamp is not a date"] };
  const open = [...s.joints, ...s.feet].filter((j) => j.status !== "ready"), held = new Set(s.withheld);
  const base = {
    status: FABRICATION_LABEL, note: `${note}.`, complete: s.complete, missing: job.missing, joints: jointReport(s), bases: baseReport(s),
    members: s.members.map((m) => ({ id: m.id, name: m.name, state: held.has(m.id) ? "withheld" as const : "included" as const, reasons: m.reasons.length ? m.reasons : held.has(m.id) ? open.filter((j) => j.touches.includes(m.id)).map((j) => `${j.key} is not ready`) : [] })),
    notCovered,
  };
  const found = (changes: JobChanges | null, warnings: FrameCoreResult["warnings"]) => exceptionsOf({ job, members: base.members, joints: s.joints, feet: s.feet, grids: s.grids.x.length + s.grids.y.length > 0, notes: s.notes, warnings, notCovered, changes });
  if (job.missing.length || !shop || !expected.members.length) return { files: [], report: { ...base, pieces: [], assemblies: [], totals: { pieces: 0, weightKg: 0, bolts: 0, anchorRods: 0, holes: 0, weldLengthMm: 0 }, drawings: [], exceptions: found(null, []), changes: null, checks: [], warnings: s.notes } };

  const gaps = [
    ...(s.complete ? [] : [`PARTIAL: ${s.withheld.length} of ${s.members.length} members withheld, ${open.filter((j) => "beam" in j).length} of ${s.joints.length} joints not ready${s.feet.length ? `, ${open.filter((j) => !("beam" in j)).length} of ${s.feet.length} bases not ready` : ""}`]),
    ...(!job.bases && expected.members.some((m) => m.member.kind === "column") ? ["COLUMN BASE DETAILS ARE MISSING"] : []),
  ];
  const listGaps = [...gaps, ...s.withheld.map((id) => `Withheld: ${id}`), ...open.map((j) => `Not ready: ${j.key}`)];
  const inches = shop.drawingUnits === "feet_inches", size = (mm: number): string => (inches ? inchText(mm) : String(mm)), state = coreState(s.members, expected, s.grids, shop, String(model.modelId));
  for (const [type, settings] of [["sheartab", SHEAR_PLATE_SETTINGS], ["baseplate", BASE_PLATE_SETTINGS]] as const) {
    const given = state.connections.find((c) => c.type === type)?.params, unset = given ? settings.filter((k) => given[k] === undefined) : [];
    if (unset.length) return { problems: [`the drawing code would choose its own ${unset.join(", ")}`] };
  }
  let core: FrameCoreResult;
  try {
    core = runFrameCore({
      state, withheld: s.withheld, names: s.members.map((m) => [m.id, m.name]), units: inches ? "ftin" : "mm", paper: shop.paper, label: FABRICATION_LABEL, note, modelRevision: Number(model.revision), gaps, listGaps, date, legible: (pdf) => !unreadable(pdf).length,
      erection: levelsOf(model, s.members), issue: job.issue, previous: job.previous && { sheets: job.previous.sheets, marks: job.previous.marks },
    });
  } catch (error) {
    return { problems: [`the drawing code stopped: ${error instanceof Error ? error.message : String(error)}`] };
  }
  core = options.tamper?.(core) ?? core;
  const warnings = core.warnings.map((w) => ({ ref: w.ref, text: w.text.replace(/(\d+(?:\.\d+)?) mm\b/g, (_, v: string) => fineLengthText(Number(v), unitSystemOf(model))) }));
  const failed = (checks: readonly Check[]) => checks.flatMap((c) => c.problems.map((p) => `${c.check}: ${p}`));
  const built = [...checkFrameBuilt(core, expected, unitSystemOf(model)), checkFrameMarks(core, expected)];
  if (failed(built).length) return { problems: failed(built) };

  const members = new Map(expected.members.map((m) => [m.member.id, m])), plates = new Map(expected.joints.map((j) => [j.plateId, j])), bases = new Map(expected.bases.map((b) => [b.plateId, b])), washers = new Map(expected.bases.flatMap((b) => b.washerIds.map((id) => [id, b] as const)));
  const stem = (what: string, mark: string) => `NOT-FOR-FABRICATION_${s.complete ? "" : "PARTIAL_"}${what}_${mark}`, mm = inches ? "" : " mm";
  const files: JobFile[] = [], checks: Check[] = [...built], pieces: FrameReport["pieces"][number][] = [], words = [FABRICATION_LABEL, note, ...gaps], sheetFiles = new Map<string, string>();
  const drawn = (id: string, name: string, shows: JobFile["shows"], of: readonly string[], data: Uint8Array) => { files.push({ name, shows, of, data, sheet: id }); sheetFiles.set(id, name); };
  for (const row of core.marks) {
    const id = row.ids[0] ?? "", member = members.get(id), plate = plates.get(id), foot = bases.get(id), loose = washers.get(id), made = core.pieces.find((p) => p.mark === row.mark), one = member?.piece ?? plate?.plate ?? foot?.plate ?? loose?.washer;
    if (!made || !("pdf" in made) || !one) return { problems: [made?.refused ?? `no drawing was made for ${row.mark}`] };
    const e = { ...one, quantity: row.ids.length }, kind = member?.member.kind ?? "plate", sizes = [...new Set(e.holes.map((h) => h.diameter ?? e.holeMm))];
    const holeWords = sizes.map((d) => `${e.holes.filter((h) => (h.diameter ?? e.holeMm) === d).length} x Ø${size(d)} in the ${member ? "web" : "plate"}`);
    const weld = plate ? [`Weld: ${size(plate.spec.weldSize)}${mm} fillet, both sides of the plate to its support`] : foot ? [`Weld: ${size(foot.spec.weldSize)}${mm} fillet, all around the column to its base plate`] : [], copes = (e.copes ?? []).map((c) => `Cope ${size(c.length)} x ${size(c.depth)}, R${size(c.radius)}`);
    const crowded = unreadable(made.pdf);
    if (crowded.length) return { problems: crowded.map((p) => `the sheet of ${row.mark} ${p}`) };
    checks.push(checkNc1(made.nc1, e, row.mark, FABRICATION_LABEL), checkSheet(made.pdf, made.nc1, e, [...words, ...(made.rev ? [`${row.mark}  rev ${made.rev}`, ...(job.issue?.revision === made.rev ? [job.issue.date, job.issue.note] : [])] : [row.mark]), e.grade, String(e.quantity), ...holeWords, ...weld, ...copes], `Drawing of ${kind} ${row.mark}`, inches));
    drawn(`shop:${row.mark}`, `${stem(kind, row.mark)}.pdf`, "piece", [row.mark], made.pdf);
    files.push({ name: `${stem(kind, row.mark)}.nc1`, shows: "machine_file", of: [row.mark], data: made.nc1 });
    if (kind === "plate") { checks.push(checkDxf(made.dxf ?? "", e, row.mark, FABRICATION_LABEL)); files.push({ name: `${stem(kind, row.mark)}.dxf`, shows: "cutting_file", of: [row.mark], data: made.dxf ?? "" }); }
    pieces.push({ provisionalMark: row.mark, piece: foot ? "base plate" : loose ? "plate washer" : kind, profile: member ? row.profile : `${size(e.thicknessMm)} x ${size(e.heightMm)} plate`, grade: e.grade, quantity: e.quantity, lengthMm: Number(e.lengthMm.toFixed(3)), weightKg: Number((core.parts.find((p) => p.id === id)?.weightKg ?? 0).toFixed(3)) });
  }
  const welded = core.assemblies.filter((a) => a.members.length > 1), of = (kind: string) => core.sheets.filter((q) => q.kind === kind);
  if (of("assembly").length !== welded.length) return { problems: ["an assembly has no sheet"] };
  for (const a of welded) {
    const sheet = of("assembly").find((q) => q.name === a.mark), main = members.get(a.ids[0] ?? "");
    if (!sheet || !main) return { problems: [`no sheet was made for ${a.mark}`] };
    checks.push(checkAssemblySheet(sheet.pdf, a, core, main, expected.joints.filter((j) => j.support === main.member.id), expected.bases.find((b) => b.column === main.member.id), words, size, inches));
    drawn(sheet.id, `${stem("assembly", a.mark)}.pdf`, "assembly", [a.mark], sheet.pdf);
  }
  const labels = s.members.flatMap(({ id, name, member: m }) => (m ? [{ label: `${name} ${held.has(id) ? "WITHHELD" : core.assemblies.find((a) => a.ids.includes(id))?.mark} ${m.section.name.replace(/(?<=\d)X/g, "x")}`, from: m.origin, to: [0, 1, 2].map((i) => (m.origin[i] ?? 0) + (m.axes.x[i] ?? 0) * m.modelLength) }] : []));
  const plans = of("plan").map((p) => p.pdf);
  checks.push(checkPlan(plans, labels, words), checkElevations(of("elevation"), s.grids, labels, levelsOf(model, s.members).map((l) => l.name), words), checkFieldSheets(of("field").map((f) => f.pdf), plans, expected, core, words, size, inches), checkAnchorSheet(of("anchor").map((f) => f.pdf), expected, core, s.grids, words, size, inches));
  for (const p of core.sheets) if (p.kind !== "assembly") drawn(p.id, `${stem(p.name, p.number)}.pdf`, p.kind, core.assemblies.map((a) => a.mark), p.pdf);
  checks.push(checkFrameLists(core.lists, core, expected, FABRICATION_LABEL, listGaps, size, inches), checkFabricationIfc(core.ifc, expected, core));
  files.push({ name: `${stem("lists", "material-assemblies-bolts-welds")}.csv`, shows: "lists", of: core.marks.map((m) => m.mark), data: core.lists }, { name: `${stem("model", "3D")}.ifc`, shows: "model", of: core.assemblies.map((a) => a.mark), data: core.ifc });

  const record = recordOf(job, model, expected, core, files), changes = record && job.previous ? changesFrom(job.previous, record) : null, exceptions = found(changes, warnings);
  const drawings = core.drawings.map((d): DrawingRow => ({ number: d.number, title: d.title, kind: d.kind, revision: d.rev, date: d.date, state: !job.previous ? "new" : !d.changed ? "unchanged" : job.previous.sheets.some((x) => x.sheet === d.id) ? "changed" : "new", file: sheetFiles.get(d.id) ?? "" }));
  const register: RegisterInput = { head: `${FABRICATION_LABEL}. ${note}. Mutiny model revision ${Number(model.revision)}${job.issue ? `, issue ${job.issue.revision}` : ""}`, job, members: s.members, joints: s.joints, feet: s.feet, expected, core, drawings, exceptions };
  const written = { pieces: pieceRegister(register), bolts: boltRegister(register), drawings: drawingRegister(register), exceptions: exceptionReport(register) };
  checks.push(checkRegisters(written, register, files.map((f) => f.name)));
  const problems = failed(checks);
  if (problems.length) return { problems };
  const LAST = checkJobFiles([]).check, all = core.marks.map((m) => m.mark);
  files.push(...Object.entries(written).map(([what, data]): JobFile => ({ name: `${stem("register", what)}.csv`, shows: "register", of: all, data })), { name: `${stem("register", "checks")}.csv`, shows: "register", of: all, data: validationReport(register.head, [...checks, { check: LAST, problems: [] }], notCovered) });
  if (record) files.push({ name: RECORD_NAME, shows: "record", of: all, data: `${JSON.stringify(record)}\n` });
  const manifest = jobManifest({ job, request: input, revision: Number(model.revision), complete: s.complete, timeStamp: date, members: s.members.map((m) => ({ ...m, reasons: base.members.find((q) => q.id === m.id)?.reasons ?? [] })), joints: s.joints, feet: s.feet, expected, core, files, checks: [...checks.map((c) => c.check), LAST], gaps: listGaps, notCovered, note: `${note}.` });
  const out = [...files.map(({ name, data }) => ({ name, data })), { name: MANIFEST_NAME, data: manifest }], last = checkJobFiles(out);
  if (last.problems.length) return { problems: failed([last]) };
  const rods = core.bolts.filter((b) => b.kind === "ANCHORBOLT").length;
  return { files: out, report: {
    ...base, pieces, drawings, exceptions, changes,
    assemblies: core.assemblies.map((a) => ({ provisionalMark: a.mark, pieces: a.members, quantity: a.count, weightKg: Number(a.weightKg.toFixed(3)) })),
    totals: { pieces: core.parts.length, weightKg: Number(core.parts.reduce((n, p) => n + p.weightKg, 0).toFixed(3)), bolts: core.bolts.length - rods, anchorRods: rods, holes: core.parts.reduce((n, p) => n + p.holes.length, 0), weldLengthMm: Number(core.welds.reduce((n, w) => n + w.length, 0).toFixed(3)) },
    checks: [...checks, last].map((c) => ({ check: c.check, passed: true })),
    warnings: [...s.notes, ...warnings.map((w) => `${w.ref}: ${w.text} (a rule of thumb in the drawing code, not an AISC check)`)],
  } };
}
