// SPDX-License-Identifier: Apache-2.0
import { asElementId, draftElements, finish, guard, isLiveElement, refuse, TrackedReader, type BimElement, type ElementKindItem, type ModelElementBase } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { FABRICATION_TEXT } from "./request";
import { JOB_RECORD, type JobRecord } from "./frame-record";

/**
 * One issue of a job's fabrication files, kept in the model as an element of its own: which revision it was, the model
 * revision its steel was read at, and the job record with every mark, sheet, member and file digest. It is history and
 * says nothing about how the steel is now. The members stay the only model of the steel. An issue is written once. The
 * next revision is another element that names this one, so an earlier issue can always be read again.
 */
export const FABRICATION_ISSUE = "struct.fabrication_issue";
export const SAVE_FABRICATION_ISSUE = "struct.save_fabrication_issue";
/** The largest stored issue, as JSON. */
export const FABRICATION_ISSUE_MAX_BYTES = 256 * 1024;

const id = z.string().min(1).max(200);
const fields = { job: FABRICATION_TEXT, previousId: id.nullable(), record: JOB_RECORD };
const command = z.strictObject({ type: z.literal(SAVE_FABRICATION_ISSUE), id, ...fields });
const stored = z.looseObject({ id, kind: z.literal(FABRICATION_ISSUE), ...fields });
export type SaveFabricationIssue = z.input<typeof command>;
export interface FabricationIssue { readonly id: string; readonly job: string; readonly previousId: string | null; readonly record: JobRecord }
interface FabricationIssueElement extends ModelElementBase { readonly kind: typeof FABRICATION_ISSUE; readonly job: string; readonly previousId: string | null; readonly record: JobRecord }

const element = z.custom<BimElement>((v) => stored.safeParse(v).success, { message: "not a fabrication issue" });
/** The same job and revision always have the same id, so one revision cannot be saved twice, whoever saves it. */
export const fabricationIssueId = (job: string, revision: string): string => `fabrication-issue--${job.toLowerCase().replace(/[^a-z0-9]+/g, (c) => `-${[...c].map((q) => q.charCodeAt(0).toString(16)).join("")}-`)}--${revision}`;

/** A job's issues, oldest first, each going on from the one before. A damaged or broken line of them is a problem, never an empty history. */
export function fabricationIssues(model: Pick<ModelState, "elements">, job: string): { readonly issues: readonly FabricationIssue[] } | { readonly problems: readonly string[] } {
  const found: FabricationIssue[] = [];
  for (const el of Object.values(model.elements)) {
    if (String(el.kind) !== FABRICATION_ISSUE || !isLiveElement(el)) continue;
    const r = stored.safeParse(el);
    if (!r.success) return { problems: [`the stored fabrication issue ${el.id} is damaged, so nothing can go on from it`] };
    if (r.data.job === job) found.push({ id: r.data.id, job: r.data.job, previousId: r.data.previousId, record: r.data.record });
  }
  const issues: FabricationIssue[] = [];
  for (let at: string | null = null; issues.length < found.length; at = issues.at(-1)?.id ?? null) {
    const next = found.filter((f) => f.previousId === at), [one] = next;
    if (!one || next.length > 1) return { problems: [next.length > 1 ? `${next.map((f) => f.id).join(" and ")} both go on from the same issue of ${job}. Keep one of them` : `an earlier issue of ${job} is missing from the model, so its marks and revisions cannot be trusted. Undo its removal`] };
    issues.push(one);
  }
  return { issues };
}

/** The edit that keeps a new issue. */
export const saveFabricationIssue = (job: string, previousId: string | null, record: JobRecord): SaveFabricationIssue => ({ type: SAVE_FABRICATION_ISSUE, id: fabricationIssueId(job, record.revisions.at(-1)?.revision ?? ""), job, previousId, record });

export const FABRICATION_ISSUE_ROW: ElementKindItem = {
  kind: FABRICATION_ISSUE, label: "Issue of fabrication files, not for fabrication", nature: "intent", upgrade: { newForOlderPeers: true },
  read: (el) => (stored.safeParse(el).success ? { ok: true } : { ok: false, reason: "Store the job, the issue before it and the job record." }),
};

export const SAVE_FABRICATION_ISSUE_COMMAND: PackCommandDef = {
  type: SAVE_FABRICATION_ISSUE, schema: command,
  execute(model, input) {
    return guard(() => {
      const parsed = command.safeParse(input);
      if (!parsed.success) refuse("invalid_value", `The fabrication issue is not valid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}.`);
      const { type: _type, id: key, ...data } = parsed.data, { job, previousId, record } = data, now = record.revisions.at(-1), revision = now?.revision ?? "";
      if (JSON.stringify(data).length > FABRICATION_ISSUE_MAX_BYTES) refuse("invalid_value", `This issue is larger than ${FABRICATION_ISSUE_MAX_BYTES / 1024} KiB. Split the frame into more jobs.`);
      if (record.model !== String(model.modelId)) refuse("invalid_value", "This issue was made from another model.");
      if (key !== fabricationIssueId(job, revision)) refuse("invalid_value", `Revision ${revision} of ${job} is kept as ${fabricationIssueId(job, revision)}.`);
      const reader = new TrackedReader(model), elementId = asElementId(key);
      if (reader.find(elementId)) refuse("already_exists", `Revision ${revision} of ${job} was already given out. An issue never changes, so use a new revision.`, [elementId]);
      const line = fabricationIssues(model, job);
      if ("problems" in line) refuse("invalid_value", `${line.problems.join(". ")}.`);
      const last = line.issues.at(-1) ?? null, before = last?.record.revisions ?? [];
      if ((last?.id ?? null) !== previousId) refuse("invalid_value", `The last issue of ${job} is ${last ? `revision ${before.at(-1)?.revision}` : "not in the model"}. Make the files again from it.`);
      if (last && JSON.stringify(record.revisions.slice(0, -1)) !== JSON.stringify(before)) refuse("invalid_value", `This issue does not go on from the last one of ${job}.`);
      if (Number(now?.modelRevision) > Number(model.revision)) refuse("invalid_value", "This issue names a model revision that does not exist yet.");
      const working = draftElements(model.elements), kept: FabricationIssueElement = { id: elementId, version: 0, authoredRev: {}, kind: FABRICATION_ISSUE, ...data };
      working[elementId] = element.parse(kept);
      return finish(reader, working, [elementId], [], () => [], { summary: [`Kept fabrication issue ${revision} of ${job}, not for fabrication.`] });
    });
  },
};
