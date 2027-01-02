// SPDX-License-Identifier: Apache-2.0
import { printedName } from "./section-profile";
import { fineLengthText, sha384Digest, unitSystemOf, utf8Bytes, levelOf } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import type { PackReadScope } from "@permitzip/bim-pack/runtime";
import { boltClearances, boltRoom, clearanceWords, roomGap, roomWords, type BoltRoom, type JointClearance, type Purpose } from "./frame-clearance";
import { checkLayouts, layoutOf } from "./frame-layout";
import { checkDxf, checkNc1, checkSheet, inchText, type Check, type ExpectedPiece } from "./checks";
import { CONNECTION_SETTINGS, runFrameCore, type CoreLevel, type FrameCoreResult, type FrameSteel } from "./core.js";
import { checkFrameBuilt, checkFrameLists, checkFrameMarks, type ExpectedJob } from "./frame-checks";
import { expectedBase, expectedJoint, expectedMember, type ExpectedBase, type ExpectedJoint, type ExpectedMember } from "./frame-expected";
import { readFrame, topOf, type FootState, type FrameRead, type JointState, type MemberState } from "./frame-joints";
import { expectedLink, expectedSplice, sharedHoles, type ExpectedLink } from "./frame-link";
import { checkFabricationIfc, unverifiedInModel, type IfcCoverage } from "./frame-ifc";
import { expectedInModel, type JobAxes } from "./job-axes";
import { ifcFacts, type FileOrigin } from "./frame-ifc-facts";
import { checkJobFiles, jobManifest, MANIFEST_NAME, type JobFile } from "./frame-manifest";
import { readFrameJob, type FrameJob } from "./frame-request";
import { FABRICATION_ISSUE, fabricationIssues, saveFabricationIssue, type FabricationIssue, type SaveFabricationIssue } from "./issue-record";
import type { OpenRelation } from "./frame-relations";
import { steelRequirements } from "./frame-ifc-requirements";
import { checkIdentityMap, identityMap } from "./frame-identity-map";
import { changesFrom, JOB_RECORD, RECORD_NAME, RECORD_VERSION, withoutReused, type JobChanges, type JobRecord } from "./frame-record";
import { accessRegister, boltRegister, checkRegisters, drawingRegister, exceptionReport, exceptionsOf, pieceRegister, validationReport, type DrawingRow, type FrameException, type RegisterInput } from "./frame-reports";
import { checkAnchorSheet, checkAssemblySheet, checkElevations, checkFieldSheets, checkPlan, WELD_WORDS } from "./frame-sheets";
import { jobParts } from "./frame-parts";
import { checkBeamEnds, checkHardware, checkHeights, checkParts, checkPlateWeld, checkScales, checkSides, checkWeldSymbols } from "./frame-facts";
import { checkBills } from "./frame-bill";
import { drawingWords, lettered, unreadable } from "./frame-page";
import { coreState } from "./frame-state";
import { FABRICATION_LABEL, sectionProblems } from "./shear-plate";

/**
 * Fabrication files for a steel frame of beams and columns joined by single plates, with a base plate under each column.
 * The model gives the members, the request gives the connection designs, and the copied code details and draws them.
 * Making files changes nothing in the model. With `keepAs` the report has the edit that keeps the issue in it. What is short of
 * an input is left out by name, when that was asked for. A failed check leaves no file at all. An experiment, so every
 * output says NOT FOR FABRICATION.
 */
export const FRAME_NOTE = "Experimental output. Marks are provisional and can change next time";
/** With an issue, marks stay with their steel from one set of files to the next. */
export const ISSUED_NOTE = "Experimental output. Marks are kept by this job's record alone";
export const FRAME_NOT_COVERED = [
  "No connection strength, bolt, weld, rod, member, frame stability or erection check was made, by AISC 360 or any other standard. Each design is used as its document states it.",
  "Braces, gussets, seats, stiffeners, haunches, welded splices, slopes and skews are not covered. A beam is coped only at its top, only at a girder's web, and only for a single plate.",
  "Only beams and columns in the model are looked for around these members. Decks, hangers, stairs, facades and other parts fixed to them are not.",
  "Camber, mill and shop tolerances, finish, weld procedures and holes for erection are not on the drawings.",
  "Room for bolts is checked only straight along each bolt, for the stated head, nut, washer and tool sizes, and only against this job's own steel. Holding the other end, hands, turning the tool and bringing it in from the side are not checked.",
  "The NC1 and DXF files were read back by a checker made for this package. No machine has read them.",
  "Concrete, reinforcement, edge distances and the setting tolerance of anchor rods are not looked at.",
] as const;
/** What is true of marks without an issue. */
const UNRECORDED = "Marks come from this job alone. They are not compared with any other steel in the model.", RECORDED = "Marks and revisions come from this job's record. They are not compared with any other job.";

export interface FrameJointReport {
  readonly id: string; readonly beam: string; readonly end: "start" | "end"; readonly support: string | null; readonly position: string | null; readonly specification: string | null;
  readonly geometry: "ready" | "missing_input" | "unsupported" | "blocked"; readonly engineering: string; readonly release: "not_released"; readonly reasons: readonly string[];
  /** Whether the bolts have room to be put in and tightened, for the stated sizes only. Null until the joint has all its geometry. */
  readonly boltAccess: { readonly result: "PASS" | "FAIL" | "NOT CHECKED"; readonly scenario: string; readonly method: string | null; readonly envelope: string | null; readonly answers: JointClearance["answers"] } | null;
}
export interface FrameReport {
  readonly status: typeof FABRICATION_LABEL; readonly note: string;
  /** True when every joint and member is ready, so `complete_job` can be exported. */
  readonly complete: boolean;
  /** `validated` only for a complete job asked for as `validated_job` with room for the bolts at every joint. Everything else is a preview. Neither is release for fabrication. */
  readonly purpose: Purpose;
  /** Room for the bolts over the whole job, with every joint that is not a PASS. */
  readonly boltRoom: BoltRoom;
  /** Inputs the whole job needs, whichever joints are ready. */
  readonly missing: readonly string[];
  readonly joints: readonly FrameJointReport[];
  readonly members: readonly { readonly id: string; readonly name: string; readonly state: "included" | "withheld"; readonly reasons: readonly string[] }[];
  readonly pieces: readonly { readonly provisionalMark: string; readonly piece: string; readonly profile: string; readonly grade: string; readonly quantity: number; readonly lengthMm: number; readonly weightKg: number }[];
  readonly assemblies: readonly { readonly provisionalMark: string; readonly pieces: readonly string[]; readonly quantity: number; readonly weightKg: number }[];
  readonly bases: readonly { readonly id: string; readonly column: string; readonly specification: string | null; readonly geometry: FootState["status"]; readonly engineering: string; readonly release: "not_released"; readonly reasons: readonly string[] }[];
  readonly totals: { readonly pieces: number; readonly weightKg: number; readonly bolts: number; readonly anchorRods: number; readonly holes: number; readonly weldLengthMm: number };
  /** Every drawing with its number and revision. */
  readonly drawings: readonly DrawingRow[];
  /** What a person has to know before using the files, each named by what it is about. */
  readonly exceptions: readonly FrameException[];
  /** With `issue`: what is different from the files given out before. */
  readonly changes: JobChanges | null;
  /** With `keepAs`: the edit that keeps this issue in the model, or null when the model has it already. */
  readonly keep: SaveFabricationIssue | null;
  readonly checks: readonly { readonly check: string; readonly passed: true }[];
  /** What the 3D model file holds against what the job calls for, and every relation that cannot be written with what it lacks. Null without files. */
  readonly modelFile: { readonly scope: "every member asked for" | "PARTIAL: what is withheld is not in the file and was not checked"; readonly entities: readonly IfcCoverage[]; readonly relations: readonly IfcCoverage[]; readonly open: readonly OpenRelation[] } | null;
  readonly warnings: readonly string[]; readonly notCovered: readonly string[];
}
export interface FramePackage { readonly report: FrameReport; readonly files: readonly { readonly name: string; readonly data: Uint8Array | string }[] }
export interface FrameOptions {
  readonly timeStamp?: string; readonly scope?: PackReadScope;
  /** For tests: changes what the copied code gave before it is checked. */
  readonly tamper?: (core: FrameCoreResult) => FrameCoreResult;
}

export interface Settled { readonly job: FrameJob; readonly members: readonly MemberState[]; readonly joints: readonly JointState[]; readonly feet: readonly FootState[]; readonly grids: FrameRead["grids"]; readonly expected: ExpectedJob; readonly clearance: readonly JointClearance[]; readonly withheld: readonly string[]; readonly notes: readonly string[]; readonly complete: boolean; readonly axes: JobAxes }

/** Every joint and member with its status, and the geometry of all that is ready. */
export function settle(model: ModelState, job: FrameJob, scope: PackReadScope | undefined): Settled | { readonly problems: readonly string[] } {
  const read = readFrame(model, job, scope);
  if ("problems" in read) return read;
  const known = new Set(read.joints.map((j) => j.key)), lost = [...job.assigned.keys()].filter((k) => !known.has(k));
  const problems = lost.map((k) => `joints names ${k}, which is not a beam end in this job`), units = unitSystemOf(model);
  const members = read.members.map((s): MemberState => { const off = s.member && !s.member.section.own ? sectionProblems(s.id, s.member.section, units) : []; return off.length ? { ...s, status: "unsupported", reasons: [...s.reasons, ...off], member: null } : s; });
  const byId = new Map(members.map((s) => [s.id, s.member])), shop = job.fabricator, fits: ExpectedJoint[] = [], linksThatFit: ExpectedLink[] = [];
  const tried = read.joints.map((j): JointState => {
    const spec = j.specification === null ? undefined : job.specifications.get(j.specification), beam = byId.get(j.beam), support = j.support === null ? null : byId.get(j.support);
    if (spec?.support && j.position && spec.support !== j.position) problems.push(`${j.key} is given ${spec.name}, a design for a ${spec.support}. This joint is a ${j.position}`);
    const link = j.specification === null ? undefined : job.links.get(j.specification);
    if (j.status !== "ready" || (spec?.status !== "ready" && link?.status !== "ready")) return j;
    if (!beam || !support) return { ...j, status: "unsupported", reasons: [...j.reasons, "a member here has a section the drawing code has other sizes for"] };
    const misfit = (words: readonly string[]): JointState => ({ ...j, status: "unsupported", reasons: words.map((p) => `the stated sizes do not fit: ${p}`) });
    // A joint with plates on its beam's flanges has a single plate at the web, of its own design.
    const plate = spec?.status === "ready" ? spec : link?.status === "ready" && link.value.kind === "moment_plates" ? job.specifications.get(link.value.webSpecification) : undefined;
    const e = plate?.status === "ready" ? expectedJoint(j, beam, support, plate.value, shop ?? { source: "", plateSide: "left_from_support", drawingUnits: "feet_inches", paper: "ARCH-D" }) : null;
    if (e && "problems" in e) return misfit(e.problems);
    if (link?.status === "ready") {
      const l = j.splice ? expectedSplice(j.splice, beam, support, link.value, units) : expectedLink(j, beam, support, link.value, e?.expected ?? null);
      if ("problems" in l) return misfit(l.problems);
      linksThatFit.push(l.expected);
    }
    if (e) fits.push(e.expected);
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
  const shared = sharedHoles(fits, linksThatFit, byId), ready = fits.filter((j) => !shared.has(j.key)), linked = linksThatFit.filter((l) => !shared.has(l.key));
  const fitted = tried.map((j): JointState => { const why = shared.get(j.key); return why ? { ...j, status: "unsupported", reasons: [why] } : j; });
  // Looked at with every member and joint that is known, also those that will be left out. Their steel is there all the same.
  const whole = members.flatMap((s) => (s.member ? [expectedMember(s.member, ready, bases, linked)] : [])), specOf = new Map(fitted.map((j) => [j.key, j.specification ?? ""]));
  const clearance = boltClearances({ joints: ready.map((j) => ({ ...j, specification: specOf.get(j.key) ?? "" })), links: linked.map((l) => ({ ...l, specification: specOf.get(l.key) ?? "" })), bases, members: whole.filter((m) => m.piece.lengthMm > 0), open: fitted.filter((j) => j.status !== "ready"), unknown: members.filter((s) => !s.member).map((s) => s.id), units: job.fabricator ? (job.fabricator.drawingUnits === "feet_inches" ? "imperial" : "metric") : units });
  const stuck = new Map(clearance.filter((c) => c.result === "FAIL").map((c) => [c.joint, c]));
  const joints = fitted.map((j): JointState => { const c = stuck.get(j.key); return c ? { ...j, status: "blocked", reasons: c.answers.filter((a) => a.result === "FAIL").map((a) => `its bolts have no room as stated. ${a.why}`) } : j; });
  const kept = ready.filter((j) => !stuck.has(j.key)), links = linked.filter((l) => !stuck.has(l.key)), blocked = new Set([...joints, ...feet].filter((j) => j.status !== "ready").flatMap((j) => j.touches));
  const made = members.flatMap((s): ExpectedMember[] => (s.member && !blocked.has(s.id) ? [expectedMember(s.member, kept, bases, links)] : []));
  const short = new Set(made.filter((m) => m.piece.lengthMm <= 0).map((m) => m.member.id));
  if (short.size) return { problems: [...short].map((id) => `${id} is too short for the connections at its ends`) };
  const withheld = members.filter((s) => !made.some((m) => m.member.id === s.id)).map((s) => s.id), left = new Set(withheld);
  return { job, members, joints, feet, grids: read.grids, // A base joins nothing but its column, so its plate, washers and rods are left out with it.
    expected: { joints: kept, links, bases: bases.filter((b) => !left.has(b.column)), members: made }, clearance, withheld, notes: read.notes, axes: read.axes, complete: !withheld.length && [...joints, ...feet].every((j) => j.status === "ready") && !job.missing.length };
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
  const spec = j.specification === null ? undefined : s.job.specifications.get(j.specification) ?? s.job.links.get(j.specification), room = s.clearance.find((c) => c.joint === j.key);
  return { boltAccess: room ? { result: room.result, scenario: room.scenario, method: room.method, envelope: room.envelope, answers: room.answers } : null, id: j.key, beam: j.beam, end: j.end, support: j.support, position: j.position, specification: j.specification, geometry: j.status, reasons: j.reasons, release: "not_released",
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

export interface History { readonly job: FrameJob; readonly given: FabricationIssue | null; readonly previousId: string | null; readonly reused: readonly string[]; readonly modelRevision: number }
/** The job with the issues it goes on from: the ones the model keeps, or the record in the request. */
export function historyOf(model: ModelState, job: FrameJob, members: readonly MemberState[], scope: PackReadScope | undefined): History | { readonly problems: readonly string[] } {
  let previous = job.previous, given: FabricationIssue | null = null, previousId: string | null = null;
  if (job.keepAs !== null) {
    if (scope && !scope.holdsAll(FABRICATION_ISSUE)) return { problems: [`keepAs needs the earlier issues of this job. Add "${FABRICATION_ISSUE}" to the script's reads.kinds`] };
    const line = fabricationIssues(model, job.keepAs);
    if ("problems" in line) return line;
    const at = line.issues.findIndex((i) => i.record.revisions.at(-1)?.revision === job.issue?.revision), before = line.issues[at < 0 ? line.issues.length - 1 : at - 1];
    if (previous && line.issues.length) return { problems: [`the model already keeps issues of ${job.keepAs}. Leave previous out`] };
    given = line.issues[at] ?? null;
    if (given && at < line.issues.length - 1) return { problems: [`revision ${job.issue?.revision} of ${job.keepAs} was followed by revision ${line.issues.at(-1)?.record.revisions.at(-1)?.revision}. Its record is in ${given.id}`] };
    const unsaved = given ? [] : members.filter((m) => scope?.unsaved?.(m.id)).map((m) => m.id);
    if (unsaved.length) return { problems: [`keepAs names the saved model revision the files are for, and this script itself changes ${unsaved.slice(0, 5).join(", ")}${unsaved.length > 5 ? ` and ${unsaved.length - 5} more` : ""}. Apply those changes first, then give out the files in another script`] };
    if (before) { previous = before.record; previousId = before.id; }
  }
  const now = members.flatMap((m) => { const el = model.elements[m.id]; return el && (el.kind === "beam" || el.kind === "column") ? [{ id: m.id, kind: el.kind, version: el.version }] : []; }), clean = previous && withoutReused(previous, now);
  return { job: { ...job, previous: clean?.record ?? null }, given, previousId, reused: clean?.reused ?? [], modelRevision: given?.record.revisions.at(-1)?.modelRevision ?? Number(model.revision) };
}
/** Files given out once are the same each time they are written. A difference means the steel, the job or this program changed. */
function notAsGiven(given: FabricationIssue, now: JobRecord, output: FrameJob["output"]): readonly string[] {
  const { purpose } = given.record, asked = output === null ? undefined : now.purpose, last = given.record.revisions.at(-1)?.revision;
  if (asked !== undefined && asked !== (purpose ?? "preview")) return [`revision ${last} was given out ${purpose ? `as ${purpose}` : "before issues said whether room for their bolts was validated"}, so it cannot be given out as ${asked} now. Use a new revision`];
  const was = new Map(given.record.files.map((f) => [f.name, f.sha384])), is = new Map(now.files.map((f) => [f.name, f.sha384])), off = [...new Set([...was.keys(), ...is.keys()])].filter((n) => was.get(n) !== is.get(n)), said = given.record.revisions.at(-1);
  return off.length || JSON.stringify(said) !== JSON.stringify(now.revisions.at(-1)) ? [`revision ${said?.revision} was already given out on ${said?.date}, and the steel or the job is not as it was then: ${off.slice(0, 4).join(", ") || "its date or note"}${off.length > 4 ? ` and ${off.length - 4} more files differ` : ""}. Files under one revision never change, so use a new one`] : [];
}

/** Where each member is, what it is and what is cut in it, as an issue keeps it. */
export function memberRecords(model: ModelState, expected: ExpectedJob, core: FrameSteel): JobRecord["members"] {
  const mark = new Map(core.marks.flatMap((m) => m.ids.map((id) => [id, m.mark] as const))), held = new Map(core.assemblies.flatMap((a) => a.ids.map((id) => [id, a.mark] as const)));
  // A beam is placed by its top, which a new section leaves where it was.
  const spot = (m: ExpectedMember, along: number): [number, number, number] => { const { origin: o, axes: { x, v }, kind, section } = m.member, up = kind === "beam" && !section.own ? section.depth / 2 : 0; return [o[0] + x[0] * along + v[0] * up, o[1] + x[1] * along + v[1] * up, o[2] + x[2] * along + v[2] * up].map((v) => Number(v.toFixed(3)) + 0) as [number, number, number]; };
  return expected.members.map((m) => ({
    id: m.member.id, kind: m.member.kind, section: m.member.section.name, grade: m.member.grade, at: spot(m, 0), to: spot(m, m.member.modelLength), turn: Number(Math.atan2(m.member.axes.u[1], m.member.axes.u[0]).toFixed(6)) + 0, mark: mark.get(m.member.id) ?? "", assembly: held.get(m.member.id) ?? "", version: model.elements[m.member.id]?.version,
    steel: sha384Digest(utf8Bytes(JSON.stringify([Number(m.piece.lengthMm.toFixed(3)), m.piece.holes.map((h) => [Number(h.x.toFixed(3)), Number(h.y.toFixed(3)), h.diameter, ...(h.face && h.face !== "web" ? [h.face] : [])]), m.piece.copes ?? [], ...(m.member.section.own ? [m.member.section.digest] : [])]))).slice(7, 23),
  }));
}
/** This issue's record, for the next one to go on from. */
function recordOf(job: FrameJob, model: ModelState, expected: ExpectedJob, clearance: readonly JointClearance[], core: FrameCoreResult, files: readonly JobFile[], modelRevision: number, purpose: Purpose): JobRecord | null {
  if (!job.issue || !core.log) return null;
  const { revision, date, note } = job.issue;
  // A machine file goes with its piece's drawing. The lists and the 3D model are for the whole job, so they are written anew each time.
  const revOf = new Map(core.drawings.map((d) => [d.id, d.rev])), sheetOf = (f: JobFile) => f.sheet ?? `shop:${f.of[0] ?? ""}`;
  return JOB_RECORD.parse({
    status: FABRICATION_LABEL, recordVersion: RECORD_VERSION, model: String(model.modelId), revisions: [...(job.previous?.revisions ?? []), { revision, date, note, modelRevision }], sheets: core.log, marks: core.kept,
    members: memberRecords(model, expected, core),
    boltAccess: clearance.map((c) => ({ joint: c.joint, result: c.result, digest: sha384Digest(utf8Bytes(JSON.stringify([c.scenario, c.method, c.envelope, c.answers.map((a) => [a.question, a.result, a.part, ...[a.radial, a.axial].map((r) => r && [r.required.toFixed(2), r.available.toFixed(2)])])]))).slice(7, 23) })), purpose,
    files: files.map((f) => ({ name: f.name, sha384: sha384Digest(typeof f.data === "string" ? utf8Bytes(f.data) : f.data), rev: f.shows === "lists" || f.shows === "model" ? revision : revOf.get(sheetOf(f)) ?? "" })),
  });
}

/** How many holes of each size a piece's own drawing says there are, and in which part of it. */
const holeCounts = (e: ExpectedPiece, size: (mm: number) => string): readonly string[] => {
  const n = new Map<string, number>();
  for (const h of e.holes) { const face = h.face ?? "web", at = e.profile === "B" ? "plate" : e.profile === "L" ? (face === "web" ? "leg of the elevation" : "other leg") : face === "web" ? "web" : `${face} flange`, key = `Ø${size(h.diameter ?? e.holeMm)} in the ${at}`; n.set(key, (n.get(key) ?? 0) + 1); }
  return [...n].map(([what, k]) => `${k} x ${what}`);
};

/**
 * The report, and every file when at least one piece is ready. `timeStamp` is printed on the drawings; without one they
 * state no date. Problems mean the request is wrong or a check failed, and then there is no file.
 */
export function framePackage(model: ModelState, input: unknown, options: FrameOptions = {}): FramePackage | { readonly problems: readonly string[] } {
  const asked = readFrameJob(input, unitSystemOf(model));
  if ("problems" in asked) return asked;
  const s = settle(model, asked.job, options.scope);
  if ("problems" in s) return s;
  const site = model.elements["site"], fromPlan = site?.kind === "site" && (options.scope?.holdsAll("site") ?? true) ? site.trueNorthDeg : null;
  // Up a sheet is the job's own y.
  const { axes } = s, north = fromPlan === null || !axes.turnDeg ? fromPlan : ((((fromPlan + axes.turnDeg + 180) % 360) + 360) % 360) - 180;
  const past = historyOf(model, s.job, s.members, options.scope);
  if ("problems" in past) return past;
  const { expected } = s, { job, given, modelRevision } = past, wrongIssue = issueProblems(job, String(model.modelId));
  if (wrongIssue.length) return { problems: wrongIssue };
  // Given out files carry the issue's own day, so the same issue is written the same way every time.
  const date = job.issue ? `${job.issue.date}T00:00:00.000Z` : options.timeStamp ?? null, shop = job.fabricator, note = job.issue ? ISSUED_NOTE : FRAME_NOTE, notCovered = [...FRAME_NOT_COVERED, ...unverifiedInModel(s.expected), job.issue ? RECORDED : UNRECORDED];
  if (date !== null && Number.isNaN(Date.parse(date))) return { problems: ["the time stamp is not a date"] };
  const open = [...s.joints, ...s.feet].filter((j) => j.status !== "ready"), room = boltRoom(s.clearance, s.joints.flatMap((j) => (j.status === "ready" ? [j.key] : []))), purpose: Purpose = job.output === "validated_job" && s.complete && room.open.length === 0 ? "validated" : "preview", held = new Set(s.withheld);
  const base = {
    status: FABRICATION_LABEL, note: `${note}.`, complete: s.complete, purpose, boltRoom: room, missing: job.missing, joints: jointReport(s), bases: baseReport(s),
    members: s.members.map((m) => ({ id: m.id, name: m.name, state: held.has(m.id) ? "withheld" as const : "included" as const, reasons: m.reasons.length ? m.reasons : held.has(m.id) ? open.filter((j) => j.touches.includes(m.id)).map((j) => `${j.key} is not ready`) : [] })),
    notCovered,
  };
  const found = (changes: JobChanges | null, warnings: FrameCoreResult["warnings"]) => exceptionsOf({ clearance: s.clearance, reused: past.reused, job, members: base.members, joints: s.joints, feet: s.feet, grids: s.grids.x.length + s.grids.y.length > 0, notes: s.notes, warnings, notCovered, changes, north });
  if (job.missing.length || !shop || !expected.members.length) return { files: [], report: { ...base, pieces: [], assemblies: [], totals: { pieces: 0, weightKg: 0, bolts: 0, anchorRods: 0, holes: 0, weldLengthMm: 0 }, drawings: [], exceptions: found(null, []), changes: null, keep: null, checks: [], modelFile: null, warnings: s.notes } };

  const gaps = [
    ...(s.complete ? [] : [`PARTIAL: ${s.withheld.length} of ${s.members.length} members withheld, ${open.filter((j) => "beam" in j).length} of ${s.joints.length} joints not ready${s.feet.length ? `, ${open.filter((j) => !("beam" in j)).length} of ${s.feet.length} bases not ready` : ""}`]),
    ...(!job.bases && expected.members.some((m) => m.member.kind === "column") ? ["COLUMN BASE DETAILS ARE MISSING"] : []),
    ...roomGap(room),
  ];
  const listGaps = [...gaps, ...s.withheld.map((id) => `Withheld: ${id}`), ...open.map((j) => `Not ready: ${j.key}`), ...room.open.map((j) => `Room for bolts ${j.result}: ${j.joint}`)];
  const inches = shop.drawingUnits === "feet_inches", size = (mm: number): string => (inches ? inchText(mm) : String(mm)), across = (mm: number): string => (inches ? inchText(mm, 96) : String(mm)), state = coreState(s.members, expected, s.grids, shop, String(model.modelId));
  for (const { type, params } of state.connections) {
    const unset = CONNECTION_SETTINGS[type].filter((k) => params[k] === undefined);
    if (unset.length) return { problems: [`the drawing code would choose its own ${unset.join(", ")}`] };
  }
  const rooms = new Map(s.clearance.map((c) => [c.joint, { room: clearanceWords(c) }]));
  const from: FileOrigin = { model: String(model.modelId), revision: modelRevision, complete: s.complete, issue: job.issue }, said = ifcFacts(expected, from, axes.turnDeg), inModel = expectedInModel(expected, axes);
  let core: FrameCoreResult;
  try {
    core = runFrameCore({
      state, facts: said, withheld: s.withheld, names: s.members.map((m) => [m.id, m.name]), units: inches ? "ftin" : "mm", paper: shop.paper, label: FABRICATION_LABEL, note, modelRevision, gaps, listGaps, date, legible: (pdf) => !unreadable(pdf).length,
      erection: levelsOf(model, s.members), titleBlock: job.titleBlock, north, turnDeg: axes.turnDeg, issue: job.issue,
      hardware: new Map([...expected.links.map((l) => [l.key, { ...l.spec.fastening, ...rooms.get(l.key) }] as const), ...expected.joints.map((j) => [j.key, { ...j.spec.fastening, ...rooms.get(j.key) }] as const), ...expected.bases.map((b) => [b.key, b.spec.rodHardware ?? {}] as const)]), previous: job.previous && { sheets: job.previous.sheets, marks: job.previous.marks },
    });
  } catch (error) {
    return { problems: [`the drawing code stopped: ${error instanceof Error ? error.message : String(error)}`] };
  }
  core = options.tamper?.(core) ?? core;
  const warnings = core.warnings.map((w) => ({ ref: w.ref, text: w.text.replace(/(\d+(?:\.\d+)?) mm\b/g, (_, v: string) => fineLengthText(Number(v), unitSystemOf(model))) }));
  const failed = (checks: readonly Check[]) => checks.flatMap((c) => c.problems.map((p) => `${c.check}: ${p}`));
  const built = [...checkFrameBuilt(core, expected, unitSystemOf(model), core.missingText), checkFrameMarks(core, expected)];
  if (failed(built).length) return { problems: failed(built) };

  const members = new Map(expected.members.map((m) => [m.member.id, m])), parts = jobParts(expected), partOf = new Map(parts.map((p) => [p.id, p]));
  const stem = (what: string, mark: string) => `NOT-FOR-FABRICATION_${s.complete ? "" : "PARTIAL_"}${what}_${mark}`, mm = inches ? "" : " mm";
  const files: JobFile[] = [], checks: Check[] = [...built], pieces: FrameReport["pieces"][number][] = [], words = [FABRICATION_LABEL, note, ...gaps], sheetFiles = new Map<string, string>(), refusedNc1 = new Map<string, string>();
  const drawn = (id: string, name: string, shows: JobFile["shows"], of: readonly string[], data: Uint8Array) => { files.push({ name, shows, of, data, sheet: id }); sheetFiles.set(id, name); };
  for (const row of core.marks) {
    const id = row.ids[0] ?? "", member = members.get(id), part = partOf.get(id), made = core.pieces.find((p) => p.mark === row.mark), one = member?.piece ?? part?.piece;
    if (!made || !("pdf" in made) || !one) return { problems: [made?.refused ?? `no drawing was made for ${row.mark}`] };
    const e = { ...one, quantity: row.ids.length }, kind = member?.member.kind ?? (part?.section ? "angle" : "plate"), holeWords = holeCounts(e, size);
    const weld = part?.weldSize ? [`Weld: ${size(part.weldSize)}${mm} fillet, ${WELD_WORDS[part.role] ?? ""}`] : [], copes = (e.copes ?? []).map((c) => `Cope ${size(c.length)} x ${size(c.depth)}, R${size(c.radius)}`);
    const crowded = unreadable(made.pdf);
    if (crowded.length) return { problems: crowded.map((p) => `the sheet of ${row.mark} ${p}`) };
    if (made.nc1 !== null) checks.push(checkNc1(made.nc1, e, row.mark, FABRICATION_LABEL)); else refusedNc1.set(row.mark, made.refusedNc1 ?? "no reason given");
    checks.push(checkSheet(drawingWords(made.pdf), made.nc1, e, [`Shop drawing ${row.mark}`, ...holeWords, ...weld, ...copes].map(lettered), `Drawing of ${kind} ${row.mark}`, inches, part?.weldSize ? [part.weldSize] : []));
    if (part?.weldSize && (part.role === "plate" || part.role === "flange plate")) checks.push(checkPlateWeld(made.pdf, row.mark, part, { size, across, inches }));
    drawn(`shop:${row.mark}`, `${stem(kind, row.mark)}.pdf`, "piece", [row.mark], made.pdf);
    if (made.nc1 !== null) files.push({ name: `${stem(kind, row.mark)}.nc1`, shows: "machine_file", of: [row.mark], data: made.nc1 });
    if (kind === "plate") { checks.push(checkDxf(made.dxf ?? "", e, row.mark, FABRICATION_LABEL)); files.push({ name: `${stem(kind, row.mark)}.dxf`, shows: "cutting_file", of: [row.mark], data: made.dxf ?? "" }); }
    pieces.push({ provisionalMark: row.mark, piece: part?.role ?? kind, profile: member || part?.section ? row.profile : `${size(e.thicknessMm)} x ${size(e.heightMm)} plate`, grade: e.grade, quantity: e.quantity, lengthMm: Number(e.lengthMm.toFixed(3)), weightKg: Number((core.parts.find((p) => p.id === id)?.weightKg ?? 0).toFixed(3)) });
  }
  const welded = core.assemblies.filter((a) => a.members.length > 1), of = (kind: string) => core.sheets.filter((q) => q.kind === kind);
  if (of("assembly").length !== welded.length) return { problems: ["an assembly has no sheet"] };
  for (const a of welded) {
    const sheet = of("assembly").find((q) => q.name === a.mark), main = members.get(a.ids[0] ?? "");
    if (!sheet || !main) return { problems: [`no sheet was made for ${a.mark}`] };
    checks.push(checkAssemblySheet(sheet.pdf, a, core, main, parts.filter((p) => p.shipsOn === main.member.id), expected.bases.find((b) => b.column === main.member.id), size, inches));
    checks.push(checkWeldSymbols(sheet.pdf, a, main.member.id, expected, { size, across, inches }));
    drawn(sheet.id, `${stem("assembly", a.mark)}.pdf`, "assembly", [a.mark], sheet.pdf);
  }
  const labels = s.members.flatMap(({ id, name, member: m }) => (m ? [{ mark: held.has(id) ? undefined : core.assemblies.find((a) => a.ids.includes(id))?.mark, label: `${held.has(id) ? `${name} WITHHELD` : core.assemblies.find((a) => a.ids.includes(id))?.mark} ${printedName(m.section)}`, name, top: m.kind === "beam" ? topOf(m) : null, from: m.origin, to: [0, 1, 2].map((i) => (m.origin[i] ?? 0) + (m.axes.x[i] ?? 0) * m.modelLength) }] : []));
  const plans = of("plan").map((p) => p.pdf);
  checks.push(checkPlan(plans, labels, size, inches), checkElevations(of("elevation"), s.grids, labels, levelsOf(model, s.members).map((l) => l.name), size, inches), checkFieldSheets(of("field").map((f) => f.pdf), plans, expected, core, size, inches), checkAnchorSheet(of("anchor").map((f) => f.pdf), expected, core, s.grids, size, across, inches));
  const numbers = new Map(core.drawings.map((d) => [d.id, d])), billed = [...core.pieces.flatMap((p) => ("pdf" in p ? [{ id: `shop:${p.mark}`, pdf: p.pdf }] : [])), ...core.sheets].map(({ id, pdf }) => { const d = numbers.get(id); return { kind: d?.kind ?? "", number: d?.number ?? "", rev: d?.rev ?? "", title: d?.title ?? "", pdf }; }), facts = { size, across, inches };
  checks.push(checkBills(billed, expected, core, { across, says: words, issue: job.issue, titleBlock: [job.titleBlock.project, job.titleBlock.job, job.titleBlock.drawnBy].filter((v) => v !== undefined), labels, size, inches }));
  checks.push(checkLayouts(billed), checkScales(billed, s.grids), checkParts(billed, expected), checkHardware(billed, expected, facts), checkHeights(billed, expected, core, s.grids, facts), checkSides(billed, expected, core, s.grids), checkBeamEnds(billed, expected, facts));
  for (const p of core.sheets) if (p.kind !== "assembly") drawn(p.id, `${stem(p.name, p.number)}.pdf`, p.kind, core.assemblies.map((a) => a.mark), p.pdf);
  const inFile = checkFabricationIfc(core.ifc, inModel, { origin: from, steel: core, units: unitSystemOf(model) });
  checks.push(checkFrameLists(core.lists, core, expected, FABRICATION_LABEL, listGaps, size, inches), ...inFile.checks);
  files.push({ name: `${stem("lists", "material-assemblies-bolts-welds")}.csv`, shows: "lists", of: core.marks.map((m) => m.mark), data: core.lists }, { name: `${stem("model", "3D")}.ifc`, shows: "model", of: core.assemblies.map((a) => a.mark), data: core.ifc });

  const record = recordOf(job, model, inModel, s.clearance, core, files, modelRevision, purpose), changes = record && job.previous ? changesFrom(job.previous, record) : null, exceptions = [...[...refusedNc1].map(([mark, why]): FrameException => ({ kind: "unsupported", about: mark, says: `no machine file: ${why}. Its drawing, its line in the lists and its solid in the 3D model are made` })), ...found(changes, warnings)];
  const drawings = core.drawings.map((d): DrawingRow => ({ number: d.number, title: d.title, kind: d.kind, revision: d.rev, date: d.date, state: !job.previous ? "new" : !d.changed ? "unchanged" : job.previous.sheets.some((x) => x.sheet === d.id) ? "changed" : "new", file: sheetFiles.get(d.id) ?? "", layout: layoutOf(billed.find((q) => q.number === d.number)?.pdf ?? new Uint8Array(), d.kind) }));
  const identity = `${JSON.stringify(identityMap({ model, origin: from, members: s.members, expected: inModel, core, files, drawings, manifest: MANIFEST_NAME }))}\n`;
  checks.push(checkIdentityMap(identity, inFile.inFile, inFile.relationIds, files.map((f) => f.name)));
  const register: RegisterInput = { head: `${FABRICATION_LABEL}. ${note}. Mutiny model revision ${modelRevision}${job.issue ? `, issue ${job.issue.revision}` : ""}. ${purpose === "validated" ? "Validated for room for bolts alone" : "Preview, not validated"}. ${roomWords(room)}`, job, members: s.members, joints: s.joints, feet: s.feet, expected, core, clearance: s.clearance, drawings, exceptions };
  const written = { pieces: pieceRegister(register), bolts: boltRegister(register), access: accessRegister(register), drawings: drawingRegister(register), exceptions: exceptionReport(register) };
  checks.push(checkRegisters(written, register, files.map((f) => f.name)));
  const problems = [...failed(checks), ...(given && record ? notAsGiven(given, record, job.output) : [])];
  if (problems.length) return { problems };
  const LAST = checkJobFiles([]).check, all = core.marks.map((m) => m.mark);
  files.push(...Object.entries(written).map(([what, data]): JobFile => ({ name: `${stem("register", what)}.csv`, shows: "register", of: all, data })), { name: `${stem("register", "checks")}.csv`, shows: "register", of: all, data: validationReport(register.head, [...checks, { check: LAST, problems: [] }], notCovered) });
  const modelFile: FrameReport["modelFile"] = { scope: s.complete ? "every member asked for" : "PARTIAL: what is withheld is not in the file and was not checked", entities: inFile.entities, relations: inFile.relations, open: inFile.open };
  files.push({ name: `${stem("model", "information-requirements")}.ids`, shows: "requirements", of: all, data: steelRequirements(inModel) });
  files.push({ name: `${stem("model", "identity-map")}.json`, shows: "identity", of: all, data: identity });
  if (record) files.push({ name: RECORD_NAME, shows: "record", of: all, data: `${JSON.stringify(given?.record ?? record)}\n` });
  const manifest = jobManifest({ job, request: input, revision: modelRevision, complete: s.complete, purpose, boltRoom: room, timeStamp: date, members: s.members.map((m) => ({ ...m, reasons: base.members.find((q) => q.id === m.id)?.reasons ?? [] })), joints: s.joints.map((j) => ({ ...j, at: axes.placeInModel(j.at), away: axes.wayInModel(j.away) })), feet: s.feet, expected: inModel, clearance: s.clearance, core, files, refusedNc1, checks: [...checks.map((c) => c.check), LAST], gaps: listGaps, notCovered, modelFile, note: `${note}.` });
  const out = [...files.map(({ name, data }) => ({ name, data })), { name: MANIFEST_NAME, data: manifest }], last = checkJobFiles(out);
  if (last.problems.length) return { problems: failed([last]) };
  const rods = core.bolts.filter((b) => b.kind === "ANCHORBOLT").length;
  return { files: out, report: {
    ...base, pieces, drawings, exceptions, changes, keep: record && job.keepAs !== null && !given ? saveFabricationIssue(job.keepAs, past.previousId, record) : null,
    assemblies: core.assemblies.map((a) => ({ provisionalMark: a.mark, pieces: a.members, quantity: a.count, weightKg: Number(a.weightKg.toFixed(3)) })),
    totals: { pieces: core.parts.length, weightKg: Number(core.parts.reduce((n, p) => n + p.weightKg, 0).toFixed(3)), bolts: core.bolts.length - rods, anchorRods: rods, holes: core.parts.reduce((n, p) => n + p.holes.length, 0), weldLengthMm: Number(core.welds.reduce((n, w) => n + w.length, 0).toFixed(3)) },
    modelFile,
    checks: [...checks, last].map((c) => ({ check: c.check, passed: true })),
    warnings: [...s.notes, ...warnings.map((w) => `${w.ref}: ${w.text} (a rule of thumb in the drawing code, not an AISC check)`)],
  } };
}
