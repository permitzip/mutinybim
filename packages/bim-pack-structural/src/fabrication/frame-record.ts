// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";

/**
 * What one set of files leaves behind for the next: every mark and the steel it was given to, every sheet with its
 * revisions and what it showed, and the members they were made from. It travels in the ZIP and comes back as `previous`,
 * so a mark stays with its steel and a sheet that did not change is written again byte for byte.
 */
export const RECORD_VERSION = 1;
export const RECORD_NAME = "NOT-FOR-FABRICATION_job-record.json";
const text = z.string().min(1).max(300), count = z.number().int().nonnegative();
const SHEET = z.strictObject({
  sheet: text, number: z.string().max(60), rev: z.string().max(3), date: z.iso.date(), note: z.string().max(60), hash: z.string().max(20),
  /** What the sheet also says beside its drawing: its quantity, and what is left out of the job. */
  says: z.string().max(4000), modelRevision: count, parts: z.record(z.string(), z.string().max(16)).optional(),
});
const MARK = z.strictObject({ id: text, m: z.string().max(12), p: count, s: z.string().regex(/^[0-9A-F]{16}$/), ids: z.array(text).max(20_000) });
const MEMBER = z.strictObject({ id: text, kind: z.enum(["beam", "column"]), section: text, grade: text, at: z.tuple([z.number(), z.number(), z.number()]), to: z.tuple([z.number(), z.number(), z.number()]), turn: z.number(), mark: z.string().max(12), assembly: z.string().max(12), steel: text,
  /** How often the model had changed this member. One made again under the same ID starts over. */
  version: count.optional() });
const FILE = z.strictObject({ name: text, sha384: z.string().regex(/^sha384:[0-9a-f]{96}$/), rev: z.string().max(3) });
export const JOB_RECORD = z.strictObject({
  status: z.literal("NOT FOR FABRICATION"), recordVersion: z.literal(RECORD_VERSION), model: text,
  revisions: z.array(z.strictObject({ revision: z.string().max(3), date: z.iso.date(), note: z.string().max(60), modelRevision: count })).min(1).max(200),
  /** Every time each sheet was given out, oldest first. */
  sheets: z.array(SHEET).max(20_000), marks: z.array(MARK).max(20_000), members: z.array(MEMBER).max(1000), files: z.array(FILE).max(20_000),
  /** Whether each joint's bolts had room to be put in and tightened, as this issue left it. Older records have none. */
  boltAccess: z.array(z.strictObject({ joint: text, result: z.enum(["PASS", "FAIL", "NOT CHECKED"]), digest: z.string().max(16) })).max(2000).optional(),
  /** What this issue was given out as. Older records have none, and are never read as validated. */
  purpose: z.enum(["preview", "validated"]).optional(),
});
export type JobRecord = z.infer<typeof JOB_RECORD>;
export type SheetIssue = JobRecord["sheets"][number];
export type KeptMark = JobRecord["marks"][number];
export type RecordMember = JobRecord["members"][number];

export type Change = "new" | "changed" | "unchanged" | "removed";
export interface JobChanges {
  readonly from: string; readonly to: string;
  readonly members: readonly { readonly id: string; readonly change: Change; readonly what: readonly string[] }[];
  readonly marks: readonly { readonly mark: string; readonly change: Change; readonly what: readonly string[] }[];
  /** Joints whose bolts have another answer, or other room around them, than before. */
  readonly boltAccess: readonly { readonly joint: string; readonly from: string; readonly to: string }[];
  /** Every sheet and machine file. `previous` is the revision that was given out before. */
  readonly files: readonly { readonly name: string; readonly change: Change; readonly revision: string | null; readonly previous: string | null }[];
}

const apart = (a: readonly number[], b: readonly number[]): boolean => a.some((v, i) => Math.abs(v - (b[i] ?? Number.NaN)) > 0.01);

type Known = Pick<RecordMember, "id" | "kind" | "version">;
/** True when a member's ID now belongs to another member: made again after the record, or of another kind. */
const reused = (was: Known, is: Known | undefined): boolean => is !== undefined && (was.kind !== is.kind || (was.version !== undefined && is.version !== undefined && is.version < was.version));
/** A record without what it says of members whose IDs were used again, so a new member takes over no mark and no history. */
export function withoutReused(record: JobRecord, now: readonly Known[]): { readonly record: JobRecord; readonly reused: readonly string[] } {
  const by = new Map(now.map((m) => [m.id, m])), gone = new Set(record.members.filter((m) => reused(m, by.get(m.id))).map((m) => m.id));
  return { reused: [...gone], record: gone.size ? { ...record, members: record.members.filter((m) => !gone.has(m.id)), marks: record.marks.map((m) => ({ ...m, ids: m.ids.filter((id) => !gone.has(id)) })) } : record };
}

/** What is different from the files given out before, member by member, mark by mark and file by file. */
export function changesFrom(before: JobRecord, now: JobRecord): JobChanges {
  const both = <T>(a: readonly T[], b: readonly T[], key: (t: T) => string): readonly (readonly [string, T | undefined, T | undefined])[] => {
    const was = new Map(a.map((t) => [key(t), t])), is = new Map(b.map((t) => [key(t), t]));
    return [...new Set([...was.keys(), ...is.keys()])].map((k) => [k, was.get(k), is.get(k)]);
  };
  const kind = (was: unknown, is: unknown, what: readonly string[]): Change => (!was ? "new" : !is ? "removed" : what.length ? "changed" : "unchanged");
  const members = both(before.members, now.members, (m) => m.id).map(([id, was, is]) => {
    const what = !was || !is ? [] : [
      // An edit raises a member's version, so one that differs at the version it had was not edited. A person has to look.
      ...(was.version && was.version === is.version && (was.section !== is.section || apart(was.at.slice(0, 2), is.at.slice(0, 2)) || apart(was.to.slice(0, 2), is.to.slice(0, 2))) ? [`differs with no edit of ${id} itself, so its type, its grid or its level changed, or its ID was used again`] : []),
      ...(was.section !== is.section ? [`section ${was.section} to ${is.section}`] : []), ...(was.grade !== is.grade ? [`grade ${was.grade} to ${is.grade}`] : []),
      ...(apart(was.at, is.at) || apart(was.to, is.to) || Math.abs(was.turn - is.turn) > 1e-6 ? ["place, length or turn in the model"] : []),
      ...(was.steel !== is.steel ? ["its own cuts, holes or length"] : []), ...(was.mark !== is.mark ? [`piece mark ${was.mark} to ${is.mark}`] : []), ...(was.assembly !== is.assembly ? [`assembly mark ${was.assembly} to ${is.assembly}`] : []),
    ];
    return { id, change: kind(was, is, what), what };
  });
  const marks = both(before.marks, now.marks, (m) => m.id).map(([id, was, is]) => {
    const what = !was || !is ? [] : [...(was.s !== is.s ? ["its steel"] : []), ...(was.ids.length !== is.ids.length ? [`${was.ids.length} to ${is.ids.length} of them`] : [])];
    return { mark: id.slice(id.indexOf(":") + 1), change: kind(was, is, what), what };
  });
  const boltAccess = !before.boltAccess ? [] : both(before.boltAccess, now.boltAccess ?? [], (j) => j.joint).flatMap(([joint, was, is]) => (was?.result === is?.result && was?.digest === is?.digest ? [] : [{ joint, from: was?.result ?? "not in the job", to: is?.result ?? "not in the job" }]));
  const files = both(before.files, now.files, (f) => f.name).map(([name, was, is]) => ({ name, change: kind(was, is, was?.sha384 !== is?.sha384 ? ["content"] : []), revision: is?.rev ?? null, previous: was?.rev ?? null }));
  return { from: before.revisions.at(-1)?.revision ?? "", to: now.revisions.at(-1)?.revision ?? "", members, marks, boltAccess, files };
}
