// SPDX-License-Identifier: Apache-2.0
import { unitSystemOf } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import type { PackReadScope } from "@permitzip/bim-pack/runtime";
import { checkNc1, checkSheet, inchText, type Check } from "./checks";
import { runFrameCore, SHEAR_PLATE_SETTINGS, type CoreConnection, type CoreMember, type CoreState, type FrameCoreResult } from "./core.js";
import { checkFrameBuilt, checkFrameLists, checkFrameMarks, type ExpectedJob } from "./frame-checks";
import { expectedJoint, expectedMember, type ExpectedJoint, type ExpectedMember } from "./frame-expected";
import { readFrame, type JobMember, type JointState, type MemberState, type Vec3 } from "./frame-joints";
import { checkJobFiles, jobManifest, MANIFEST_NAME, type JobFile } from "./frame-manifest";
import { readFrameJob, type FabricatorPreferences, type FrameJob } from "./frame-request";
import { checkAssemblySheet, checkPlan, unreadable } from "./frame-sheets";
import { FABRICATION_LABEL, sectionProblems } from "./shear-plate";

/**
 * Fabrication files for a steel frame of beams and columns joined by single plates. The model gives the members, the
 * request gives the connection designs, and the copied code draws them. Nothing is stored in the model. What is short of
 * an input is left out by name, when that was asked for. A failed check leaves no file at all. An experiment, so every
 * output says NOT FOR FABRICATION.
 */
export const FRAME_NOTE = "Experimental output. TEMP marks are provisional and are not piece marks";
export const FRAME_NOT_COVERED = [
  "No connection strength, bolt, weld, member or erection check was made, by AISC 360 or any other standard. Each design is used as its document states it.",
  "Column bases, anchor rods, splices, braces, copes, slopes and skews are not covered. A column's sheet and machine file have no base detail.",
  "Only beams and columns in the model are looked for around these members. Decks, hangers, stairs, facades and other parts fixed to them are not.",
  "TEMP marks come from this job alone. They are not compared with any other steel in the model.",
  "Camber, shop tolerances, finish and holes for erection are not on the drawings.",
  "The NC1 files were read back by a checker made for this package. No machine has read them.",
] as const;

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
  readonly totals: { readonly pieces: number; readonly weightKg: number; readonly bolts: number; readonly holes: number; readonly weldLengthMm: number };
  readonly checks: readonly { readonly check: string; readonly passed: true }[];
  readonly warnings: readonly string[]; readonly notCovered: readonly string[];
}
export interface FramePackage { readonly report: FrameReport; readonly files: readonly { readonly name: string; readonly data: Uint8Array | string }[] }
export interface FrameOptions {
  readonly timeStamp?: string; readonly scope?: PackReadScope;
  /** For tests: changes what the copied code gave before it is checked. */
  readonly tamper?: (core: FrameCoreResult) => FrameCoreResult;
}

interface Settled { readonly job: FrameJob; readonly members: readonly MemberState[]; readonly joints: readonly JointState[]; readonly expected: ExpectedJob; readonly withheld: readonly string[]; readonly notes: readonly string[]; readonly complete: boolean }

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
  if (problems.length) return { problems };
  const blocked = new Set(joints.filter((j) => j.status !== "ready").flatMap((j) => j.touches));
  const made = members.flatMap((s): ExpectedMember[] => (s.member && !blocked.has(s.id) ? [expectedMember(s.member, ready)] : []));
  const short = new Set(made.filter((m) => m.piece.lengthMm <= 0).map((m) => m.member.id));
  if (short.size) return { problems: [...short].map((id) => `${id} is too short for the connections at its ends`) };
  const withheld = members.filter((s) => !made.some((m) => m.member.id === s.id)).map((s) => s.id);
  return { job, members, joints, expected: { joints: ready, members: made }, withheld, notes: read.notes, complete: !withheld.length && joints.every((j) => j.status === "ready") && !job.missing.length };
}

function coreState(s: Settled, shop: FabricatorPreferences): CoreState {
  const plain = { phase: 1, holes: [], cuts: [] } as const, tops = [...new Set(s.members.flatMap((m) => (m.member?.kind === "beam" ? [m.member.origin[2] + m.member.section.depth / 2] : [])))].sort((a, b) => a - b);
  const add = (m: JobMember, along: number, up: number): Vec3 => [m.origin[0] + m.axes.x[0] * along, m.origin[1] + m.axes.x[1] * along, m.origin[2] + m.axes.x[2] * along + up];
  const members = s.members.flatMap(({ member: m }): CoreMember[] => {
    if (!m) return [];
    const up = m.kind === "beam" ? m.section.depth / 2 : 0;
    // A column's depth runs along y at 0 degrees in Mutiny and along x in the copied code.
    return [{ ...plain, id: m.id, type: m.kind, name: m.name, profile: m.section.name, material: m.grade, start: add(m, 0, up), end: add(m, m.modelLength, up), rotation: m.kind === "beam" ? 0 : (Math.atan2(m.axes.u[1], m.axes.u[0]) * 180) / Math.PI + 90, position: m.kind === "beam" ? "top" : "middle" }];
  });
  const connections = s.expected.joints.map((j): CoreConnection => {
    const p = j.spec, beam = s.members.find((m) => m.id === j.beam)?.member, support = s.members.find((m) => m.id === j.support)?.member, atStart = j.key.endsWith(":start");
    // At a web the copied code adds the way past the support's flange to the plate's width and the bolts' place itself.
    const past = support && p.support !== "column_flange" ? (support.section.flangeWidth - support.section.webThickness) / 2 : 0, middle = p.firstBoltBelowBeamTop + ((p.boltRows - 1) * p.boltPitch) / 2;
    return { id: j.key, type: "sheartab", beam: j.beam, end: atStart ? "start" : "end", column: j.support, params: {
      tp: p.plateThickness, width: p.plateWidth - past, plateGrade: p.plateGrade, edge: p.boltVerticalEdge, eh: p.boltLineFromSupport - past, ev: (beam?.section.depth ?? 0) / 2 - middle,
      boltD: p.boltDiameter, hole: p.holeDiameter, grade: p.boltGrade, boltL: p.boltLength, rows: p.boltRows, pitch: p.boltPitch, weld: p.weldSize, gap: p.beamEndGap,
      flip: atStart === (shop.plateSide === "left_from_support") ? 0 : 1, out: p.support === "column_web" ? 1 : 0,
      // Shapes this job does not cover, switched off by name.
      allowance: 0, girder: 0, full: 0, lift: 0, slot: 0, slotUp: 0, plumb: 0, baseH: 0, baseW: 0, neckR: 0,
    } };
  });
  // One plan shows the beams whose tops are within a meter of each other.
  const levels = tops.reduce<number[]>((all, z) => (all.length && z - (all[0] ?? 0) <= 1000 ? all : [z, ...all]), []).reverse();
  return { members, connections, footings: [], stairs: [], bolts: [], profiles: [], plant: [], levels: levels.map((z, i) => ({ name: levels.length > 1 ? `beam tops ${i + 1}` : "beam tops", z })), grids: { x: [], y: [] }, phases: [{ n: 1, name: "" }], numbering: { perPhase: false }, issues: [], seq: 1 };
}

const jointReport = (s: Settled) => s.joints.map((j): FrameJointReport => {
  const spec = j.specification === null ? undefined : s.job.specifications.get(j.specification);
  return { id: j.key, beam: j.beam, end: j.end, support: j.support, position: j.position, specification: j.specification, geometry: j.status, reasons: j.reasons, release: "not_released",
    engineering: spec?.status === "ready" ? `${spec.value.design.basis === "synthetic_example" ? "a made-up example, " : ""}${spec.value.design.document} revision ${spec.value.design.revision}, as stated, not checked here` : "no complete design is stated" };
});

/**
 * The report, and every file when at least one piece is ready. `timeStamp` is printed on the drawings; without one they
 * state no date. Problems mean the request is wrong or a check failed, and then there is no file.
 */
export function framePackage(model: ModelState, input: unknown, options: FrameOptions = {}): FramePackage | { readonly problems: readonly string[] } {
  const asked = readFrameJob(input, unitSystemOf(model));
  if ("problems" in asked) return asked;
  const s = settle(model, asked.job, options.scope);
  if ("problems" in s) return s;
  const date = options.timeStamp ?? null, { job, expected } = s, shop = job.fabricator;
  if (date !== null && Number.isNaN(Date.parse(date))) return { problems: ["the time stamp is not a date"] };
  const open = s.joints.filter((j) => j.status !== "ready"), held = new Set(s.withheld);
  const base = {
    status: FABRICATION_LABEL, note: `${FRAME_NOTE}.`, complete: s.complete, missing: job.missing, joints: jointReport(s),
    members: s.members.map((m) => ({ id: m.id, name: m.name, state: held.has(m.id) ? "withheld" as const : "included" as const, reasons: m.reasons.length ? m.reasons : held.has(m.id) ? open.filter((j) => j.touches.includes(m.id)).map((j) => `${j.key} is not ready`) : [] })),
    notCovered: FRAME_NOT_COVERED,
  };
  if (job.missing.length || !shop || !expected.members.length) return { files: [], report: { ...base, pieces: [], assemblies: [], totals: { pieces: 0, weightKg: 0, bolts: 0, holes: 0, weldLengthMm: 0 }, checks: [], warnings: s.notes } };

  const gaps = [
    ...(s.complete ? [] : [`PARTIAL: ${s.withheld.length} of ${s.members.length} members withheld, ${open.length} of ${s.joints.length} joints not ready`]),
    ...(expected.members.some((m) => m.member.kind === "column") ? ["COLUMN BASE DETAILS ARE MISSING"] : []),
  ];
  const listGaps = [...gaps, ...s.withheld.map((id) => `Withheld: ${id}`), ...open.map((j) => `Not ready: ${j.key}`)];
  const inches = shop.drawingUnits === "feet_inches", size = (mm: number): string => (inches ? inchText(mm) : String(mm)), state = coreState(s, shop);
  const given = state.connections[0]?.params ?? {}, unset = state.connections.length ? SHEAR_PLATE_SETTINGS.filter((k) => given[k] === undefined) : [];
  if (unset.length) return { problems: [`the drawing code would choose its own ${unset.join(", ")}`] };
  let core: FrameCoreResult;
  try {
    core = runFrameCore({ state, withheld: s.withheld, names: s.members.map((m) => [m.id, m.name]), units: inches ? "ftin" : "mm", paper: shop.paper, label: FABRICATION_LABEL, note: FRAME_NOTE, origin: `Mutiny model revision ${model.revision}`, gaps, listGaps, date, legible: (pdf) => !unreadable(pdf).length });
  } catch (error) {
    return { problems: [`the drawing code stopped: ${error instanceof Error ? error.message : String(error)}`] };
  }
  core = options.tamper?.(core) ?? core;
  const failed = (checks: readonly Check[]) => checks.flatMap((c) => c.problems.map((p) => `${c.check}: ${p}`));
  const built = [...checkFrameBuilt(core, expected, unitSystemOf(model)), checkFrameMarks(core, expected)];
  if (failed(built).length) return { problems: failed(built) };

  const members = new Map(expected.members.map((m) => [m.member.id, m])), plates = new Map(expected.joints.map((j) => [j.plateId, j])), stem = (what: string, mark: string) => `NOT-FOR-FABRICATION_${s.complete ? "" : "PARTIAL_"}${what}_${mark}`;
  const profiles = new Map(s.members.flatMap((m) => (m.member ? [[m.id, m.member.section.name.replace(/(?<=\d)X/g, "x")] as const] : [])));
  const files: JobFile[] = [], checks: Check[] = [...built], pieces: FrameReport["pieces"][number][] = [], words = [FABRICATION_LABEL, FRAME_NOTE, ...gaps];
  for (const row of core.marks) {
    const id = row.ids[0] ?? "", member = members.get(id), plate = plates.get(id), made = core.pieces.find((p) => p.mark === row.mark), one = member?.piece ?? plate?.plate;
    if (!made || !("pdf" in made) || !one) return { problems: [made?.refused ?? `no drawing was made for ${row.mark}`] };
    const e = { ...one, quantity: row.ids.length }, kind = member?.member.kind ?? "plate", sizes = [...new Set(e.holes.map((h) => h.diameter ?? e.holeMm))];
    const holeWords = sizes.map((d) => `${e.holes.filter((h) => (h.diameter ?? e.holeMm) === d).length} x Ø${size(d)} in the ${plate ? "plate" : "web"}`);
    const crowded = unreadable(made.pdf);
    if (crowded.length) return { problems: crowded.map((p) => `the sheet of ${row.mark} ${p}`) };
    checks.push(checkNc1(made.nc1, e, row.mark, FABRICATION_LABEL), checkSheet(made.pdf, made.nc1, e, [...words, row.mark, e.grade, String(e.quantity), ...holeWords, ...(plate ? [`Weld: ${size(plate.spec.weldSize)}${inches ? "" : " mm"} fillet, both sides of the plate to its support`] : [])], `Drawing of ${kind} ${row.mark}`, inches));
    files.push({ name: `${stem(kind, row.mark)}.pdf`, shows: "piece", of: [row.mark], data: made.pdf }, { name: `${stem(kind, row.mark)}.nc1`, shows: "machine_file", of: [row.mark], data: made.nc1 });
    pieces.push({ provisionalMark: row.mark, piece: kind, profile: plate ? `${size(plate.spec.plateThickness)} x ${size(plate.spec.plateWidth)} plate` : row.profile, grade: e.grade, quantity: e.quantity, lengthMm: Number(e.lengthMm.toFixed(3)), weightKg: Number((core.parts.find((p) => p.id === id)?.weightKg ?? 0).toFixed(3)) });
  }
  const welded = core.assemblies.filter((a) => a.members.length > 1);
  if (core.assemblySheets.length !== welded.length) return { problems: ["an assembly has no sheet"] };
  for (const a of welded) {
    const sheet = core.assemblySheets.find((q) => q.mark === a.mark), main = members.get(a.ids[0] ?? "");
    if (!sheet || !main) return { problems: [`no sheet was made for ${a.mark}`] };
    checks.push(checkAssemblySheet(sheet.pdf, a, core, main, expected.joints.filter((j) => j.support === main.member.id), words, size, inches));
    files.push({ name: `${stem("assembly", a.mark)}.pdf`, shows: "assembly", of: [a.mark], data: sheet.pdf });
  }
  checks.push(checkPlan(core.plans.map((p) => p.pdf), s.members.flatMap((m) => (m.member ? [{ label: `${m.name} ${held.has(m.id) ? "WITHHELD" : core.assemblies.find((a) => a.ids.includes(m.id))?.mark} ${profiles.get(m.id)}` }] : [])), words));
  for (const p of core.plans) files.push({ name: `${stem(p.name, "marked")}.pdf`, shows: "plan", of: core.assemblies.map((a) => a.mark), data: p.pdf });
  checks.push(checkFrameLists(core.lists, core, expected, FABRICATION_LABEL, listGaps, size, inches));
  files.push({ name: `${stem("lists", "material-assemblies-bolts-welds")}.csv`, shows: "lists", of: core.marks.map((m) => m.mark), data: core.lists });
  const problems = failed(checks);
  if (problems.length) return { problems };
  const LAST = checkJobFiles([]).check;
  const manifest = jobManifest({ job, request: input, revision: Number(model.revision), complete: s.complete, timeStamp: date, members: s.members.map((m) => ({ ...m, reasons: base.members.find((q) => q.id === m.id)?.reasons ?? [] })), joints: s.joints, expected, core, files, checks: [...checks.map((c) => c.check), LAST], gaps: listGaps, notCovered: FRAME_NOT_COVERED, note: `${FRAME_NOTE}.` });
  const all = [...files.map(({ name, data }) => ({ name, data })), { name: MANIFEST_NAME, data: manifest }], last = checkJobFiles(all);
  if (last.problems.length) return { problems: failed([last]) };
  return { files: all, report: {
    ...base, pieces,
    assemblies: core.assemblies.map((a) => ({ provisionalMark: a.mark, pieces: a.members, quantity: a.count, weightKg: Number(a.weightKg.toFixed(3)) })),
    totals: { pieces: core.parts.length, weightKg: Number(core.parts.reduce((n, p) => n + p.weightKg, 0).toFixed(3)), bolts: core.bolts.length, holes: core.parts.reduce((n, p) => n + p.holes.length, 0), weldLengthMm: Number(core.welds.reduce((n, w) => n + w.length, 0).toFixed(3)) },
    checks: [...checks, last].map((c) => ({ check: c.check, passed: true })),
    warnings: [...s.notes, ...core.warnings.map((w) => `${w.ref}: ${w.text} (a rule of thumb in the drawing code, not an AISC check)`)],
  } };
}
