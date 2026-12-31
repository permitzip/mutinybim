// SPDX-License-Identifier: Apache-2.0
import { csvField } from "@permitzip/bim-kernel/schedules";
import { csvRows, type Check } from "./checks";
import type { FrameCoreResult } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import type { FootState, JointState, MemberState } from "./frame-joints";
import type { JobChanges } from "./frame-record";
import { notStated, type FrameJob } from "./frame-request";

/** The job's registers as spreadsheets: pieces, assemblies, field bolts joint by joint, drawings, what is left out, and what was checked. */
export type ExceptionKind = "missing_input" | "not_stated" | "unsupported" | "withheld" | "note" | "not_covered" | "changed";
/** One thing a person has to know before using these files, and what it is about. */
export interface FrameException { readonly kind: ExceptionKind; readonly about: string; readonly says: string }
export interface DrawingRow { readonly number: string; readonly title: string; readonly kind: string; readonly revision: string; readonly date: string; readonly state: "new" | "changed" | "unchanged"; readonly file: string }

type Cell = string | number;
const csv = (head: string, columns: readonly string[], rows: readonly (readonly Cell[])[]): string => [[head], [], columns, ...rows].map((r) => r.map((c) => csvField(String(c), typeof c === "string")).join(",")).join("\r\n") + "\r\n";
const mm = (v: number): number => Number(v.toFixed(3));

export interface RegisterInput {
  readonly head: string; readonly job: FrameJob; readonly members: readonly MemberState[]; readonly joints: readonly JointState[]; readonly feet: readonly FootState[]; readonly expected: ExpectedJob;
  readonly core: FrameCoreResult; readonly drawings: readonly DrawingRow[]; readonly exceptions: readonly FrameException[];
}

export const pieceRegister = ({ head, members, expected: e, core }: RegisterInput): string => {
  const mark = new Map(core.marks.flatMap((q) => q.ids.map((id) => [id, q.mark] as const))), held = new Map(core.assemblies.flatMap((q) => q.ids.map((id) => [id, q.mark] as const))), made = new Map(e.members.map((m) => [m.member.id, m])), parts = new Map(core.parts.map((p) => [p.id, p]));
  const plate = (id: string, name: string, from: string, on: string) => { const p = parts.get(id); return [id, name, from, "included", mark.get(id) ?? "", held.get(on) ?? "", p?.profile ?? "", p?.material ?? "", mm(p?.lengthMm ?? 0), mm(p?.weightKg ?? 0), p?.holes.length ?? 0]; };
  return csv(head, ["Piece", "Name", "Comes from", "State", "Piece mark", "Assembly mark", "Section", "Grade", "Length (mm)", "Weight (kg)", "Holes"], [
    ...members.map((s) => { const m = made.get(s.id); return [s.id, s.name, "member in the model", m ? "included" : "withheld", mark.get(s.id) ?? "", held.get(s.id) ?? "", m?.member.section.name ?? "", m?.piece.grade ?? "", m ? mm(m.piece.lengthMm) : "", m ? mm(m.weightKg) : "", m?.piece.holes.length ?? ""]; }),
    ...e.joints.map((j) => plate(j.plateId, "single plate", `${j.key}, specification ${j.spec.design.document} ${j.spec.design.revision}`, j.support)),
    ...e.bases.flatMap((b) => [plate(b.plateId, "base plate", `${b.key}, specification ${b.spec.design.document} ${b.spec.design.revision}`, b.column), ...b.washerIds.map((id) => plate(id, "plate washer, ships loose", b.key, id))]),
  ]);
};

const NONE = "not stated";
/** How many and of what grade, or that nobody stated it. */
const loose = (each: number | undefined, of: number, grade: string | undefined): readonly [Cell, Cell] => (each === 0 ? [0, ""] : [each === undefined ? NONE : each * of, grade ?? NONE]);
/** Every place a bolt or rod goes, so the field can count them joint by joint. */
export const boltRegister = ({ head, expected: e, core }: RegisterInput): string => {
  const held = new Map(core.assemblies.flatMap((q) => q.ids.map((id) => [id, q.mark] as const))), plate = new Map(core.marks.flatMap((q) => q.ids.map((id) => [id, q.mark] as const)));
  return csv(head, ["Joint", "Fastener", "Quantity", "Diameter (mm)", "Length (mm)", "Grip (mm)", "Hole (mm)", "Grade", "Nuts", "Nut grade", "Washers", "Washer grade", "Installation", "Joins", "To", "Plate mark"], [
    ...e.joints.map((j) => [j.key, "field bolt", j.spec.boltRows, mm(j.spec.boltDiameter), mm(j.spec.boltLength), mm(j.gripMm), mm(j.spec.holeDiameter), j.spec.boltGrade, ...loose(j.spec.fastening?.nutsPerBolt, j.spec.boltRows, j.spec.fastening?.nutGrade), ...loose(j.spec.fastening?.washersPerBolt, j.spec.boltRows, j.spec.fastening?.washerGrade), j.spec.fastening?.installation ?? NONE, held.get(j.beam) ?? "", held.get(j.support) ?? "", plate.get(j.plateId) ?? ""]),
    ...e.bases.map((b) => [b.key, "anchor rod", 4, mm(b.spec.rodDiameter), mm(b.rodLengthMm), "", mm(b.spec.holeDiameter), b.spec.rodGrade, ...loose(b.spec.rodHardware?.nutsPerRod, 4, b.spec.rodHardware?.nutGrade), 4, `plate washer, ${b.spec.plateGrade}`, b.spec.rodHardware?.setting ?? NONE, held.get(b.column) ?? "", "concrete, by others", plate.get(b.plateId) ?? ""]),
  ]);
};

export const drawingRegister = ({ head, drawings }: RegisterInput): string => csv(head, ["Drawing", "Title", "Kind", "Revision", "Date", "State", "File"], drawings.map((d) => [d.number, d.title, d.kind, d.revision || "none", d.date, d.state, d.file]));
export const exceptionReport = ({ head, exceptions }: RegisterInput): string => csv(head, ["Kind", "About", "What it says"], exceptions.map((x) => [x.kind, x.about, x.says]));
export const validationReport = (head: string, checks: readonly Check[], notCovered: readonly string[]): string => csv(head, ["Result", "Check"], [...checks.map((c) => [c.problems.length ? "failed" : "passed", c.check]), ...notCovered.map((n) => ["not checked", n])]);

/** The registers, read back and counted against the job and against each other. */
export function checkRegisters(files: { readonly pieces: string; readonly bolts: string; readonly drawings: string; readonly exceptions: string }, r: RegisterInput, names: readonly string[]): Check {
  const problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); }, body = (s: string) => csvRows(s).slice(3).filter((row) => row.length > 1);
  const pieces = body(files.pieces), included = pieces.filter((row) => row[3] === "included"), bolts = body(files.bolts), drawings = body(files.drawings), tally = (rows: readonly (readonly string[])[], at: number) => { const m = new Map<string, number>(); for (const row of rows) m.set(row[at] ?? "", (m.get(row[at] ?? "") ?? 0) + 1); return m; };
  no(Object.values(files).some((s) => !csvRows(s)[0]?.[0]?.startsWith("NOT FOR FABRICATION")), "a register is not labeled");
  no(new Set(pieces.map((row) => row[0])).size !== pieces.length || included.length !== r.core.parts.length || pieces.length - included.length !== r.members.length - r.expected.members.length, "the piece register does not have every piece once");
  const marks = tally(included, 4);
  no(marks.size !== r.core.marks.length || r.core.marks.some((m) => marks.get(m.mark) !== m.ids.length), "the piece register and the material list count a mark differently");
  for (const [kind, want] of [["field bolt", r.core.bolts.filter((b) => b.kind !== "ANCHORBOLT").length], ["anchor rod", r.core.bolts.filter((b) => b.kind === "ANCHORBOLT").length]] as const) no(bolts.filter((row) => row[1] === kind).reduce((n, row) => n + Number(row[2]), 0) !== want, `the bolt register does not add up to ${want} ${kind}s`);
  const sheets = names.filter((n) => n.endsWith(".pdf"));
  no(new Set(drawings.map((row) => row[6])).size !== drawings.length || drawings.length !== sheets.length || drawings.some((row) => !sheets.includes(row[6] ?? "")), "the drawing register does not name every drawing once");
  no(new Set(drawings.map((row) => row[0])).size !== drawings.length, "two drawings have one number");
  no(body(files.exceptions).length !== r.exceptions.length, "the exception report has lost a line");
  return { check: "Piece, bolt, drawing and exception registers, read back and counted against the job and each other", problems };
}

/** What a person has to know, from the job's own findings. */
export function exceptionsOf({ job, members, joints, feet, grids, notes, warnings, notCovered, changes, north, reused }: {
  readonly reused: readonly string[];
  readonly north: number | null;
  readonly job: FrameJob; readonly members: readonly { readonly id: string; readonly state: string; readonly reasons: readonly string[] }[]; readonly joints: readonly JointState[]; readonly feet: readonly FootState[]; readonly grids: boolean;
  readonly notes: readonly string[]; readonly warnings: readonly { readonly ref: string; readonly text: string }[]; readonly notCovered: readonly string[]; readonly changes: JobChanges | null;
}): readonly FrameException[] {
  const open = [...joints, ...feet].flatMap((j) => (j.status === "ready" ? [] : j.reasons.map((says): FrameException => ({ kind: j.status === "unsupported" ? "unsupported" : "missing_input", about: j.key, says }))));
  const used = new Set([...joints, ...feet].flatMap((j) => (j.status === "ready" && j.specification ? [j.specification] : []))), left = [...job.specifications.values(), ...job.baseSpecifications.values()].flatMap((s) => (s.status === "ready" && used.has(s.name) ? notStated(s.value).map((k): FrameException => ({ kind: "not_stated", about: s.name, says: `${s.value.kind === "single_plate" ? "fastening" : "rodHardware"}.${k} is not stated, so the drawings and the bolt register say so` })) : []));
  return [
    ...reused.map((id): FrameException => ({ kind: "changed", about: id, says: "its ID was used again since the last issue. It is another member, so it takes over no mark, revision or other history" })), ...left, ...(north === null ? [{ kind: "not_stated" as const, about: "the plans", says: "the model does not say where true north is, so no plan shows it. Set it with set_true_north, and read \"site\" in the script's reads.kinds" }] : []),
    ...(["project", "job", "drawnBy"] as const).flatMap((k) => (job.titleBlock[k] ? [] : [{ kind: "not_stated" as const, about: "the title blocks", says: `titleBlock.${k} is not stated` }])),
    ...job.missing.map((says): FrameException => ({ kind: "missing_input", about: "the whole job", says })), ...open,
    ...members.flatMap((m) => (m.state === "withheld" ? [{ kind: "withheld" as const, about: m.id, says: m.reasons.join(". ") || "left out" }] : [])),
    ...(job.bases ? [] : [{ kind: "not_covered" as const, about: "every column's base", says: "the job leaves column bases out, so there is no base plate, anchor rod or anchor rod plan" }]),
    ...(grids ? [] : [{ kind: "note" as const, about: "grid lines", says: "no straight grid line passes through these columns square to the model's axes, so there are no elevations, the plans show no grid and any anchor rods are placed from the model's origin" }]),
    ...notes.map((says): FrameException => ({ kind: "note", about: "the model", says })),
    ...warnings.map((w): FrameException => ({ kind: "note", about: w.ref, says: `${w.text} (a rule of thumb in the drawing code, not an AISC check)` })),
    ...(changes?.members.flatMap((m) => (m.change === "unchanged" ? [] : [{ kind: "changed" as const, about: m.id, says: `${m.change} since revision ${changes.from}${m.what.length ? `: ${m.what.join(", ")}` : ""}` }])) ?? []),
    ...notCovered.map((says): FrameException => ({ kind: "not_covered", about: "the whole job", says })),
  ];
}
