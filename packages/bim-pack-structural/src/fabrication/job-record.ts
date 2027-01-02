// SPDX-License-Identifier: Apache-2.0
import { asElementId, draftElements, finish, guard, isLiveElement, recordsOfKinds, refuse, TrackedReader, unitSystemOf, type BimElement, type ElementKindItem, type ModelElementBase } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { readFrameJob } from "./frame-request";
import { FABRICATION_TEXT } from "./request";

/**
 * A steel fabrication job kept in the model: which members it is for and the connection designs somebody stated for them.
 * It holds no shape, place, mark or result, since those are worked out from the members each time. So a job can never
 * show steel that is no longer there. What was given out is a `struct.fabrication_issue` under the same name.
 */
export const FABRICATION_JOB = "struct.fabrication_job", SAVE_FABRICATION_JOB = "struct.save_fabrication_job", DELETE_FABRICATION_JOB = "struct.delete_fabrication_job";
/** The largest stored job, as JSON. */
export const FABRICATION_JOB_MAX_BYTES = 256 * 1024;

const id = z.string().min(1).max(200), request = z.looseObject({ members: z.array(id).min(1) }), fields = { job: FABRICATION_TEXT, request };
const command = z.strictObject({ type: z.literal(SAVE_FABRICATION_JOB), id, ...fields }), removal = z.strictObject({ type: z.literal(DELETE_FABRICATION_JOB), id });
const stored = z.looseObject({ id, kind: z.literal(FABRICATION_JOB), ...fields });
export type SaveFabricationJob = z.input<typeof command>;
/** `request` is what `frameSolids` and `framePackage` take. The issues of the job are kept under its name. */
export interface FabricationJob { readonly id: string; readonly job: string; readonly request: Readonly<Record<string, unknown>> & { readonly members: readonly string[] } }
interface FabricationJobElement extends ModelElementBase { readonly kind: typeof FABRICATION_JOB; readonly job: string; readonly request: z.output<typeof request> }
const element = z.custom<BimElement>((v) => stored.safeParse(v).success, { message: "not a fabrication job" });

export const fabricationJobId = (job: string): string => `fabrication-job--${job.toLowerCase().replace(/[^a-z0-9]+/g, (c) => `-${[...c].map((q) => q.charCodeAt(0).toString(16)).join("")}-`)}`;
/** The jobs a model keeps, by name. A damaged one is named, never passed over. */
export function fabricationJobs(model: Pick<ModelState, "elements">): { readonly jobs: readonly FabricationJob[]; readonly damaged: readonly string[] } {
  const jobs: FabricationJob[] = [], damaged: string[] = [];
  for (const el of recordsOfKinds(model.elements, [FABRICATION_JOB])) {
    if (!isLiveElement(el)) continue;
    const r = stored.safeParse(el);
    if (r.success) jobs.push({ id: r.data.id, job: r.data.job, request: r.data.request }); else damaged.push(el.id);
  }
  return { jobs: jobs.sort((a, b) => a.job.localeCompare(b.job)), damaged };
}

/** An issue belongs to one set of files, and what to write is asked each time, so neither is part of a kept job. */
const NOT_KEPT = ["issue", "previous", "output", "keepAs"] as const;
/** The edit that keeps a job, or changes the one of that name. */
export function saveFabricationJob(job: string, asked: Readonly<Record<string, unknown>> & { readonly members: readonly string[] }): SaveFabricationJob {
  return { type: SAVE_FABRICATION_JOB, id: fabricationJobId(job), job, request: { ...Object.fromEntries(Object.entries(asked).filter(([k, v]) => v !== undefined && !NOT_KEPT.some((n) => n === k))), members: [...asked.members] } };
}

export const FABRICATION_JOB_ROW: ElementKindItem = {
  kind: FABRICATION_JOB, label: "Steel fabrication job", nature: "intent", upgrade: { newForOlderPeers: true },
  read: (el) => (stored.safeParse(el).success ? { ok: true } : { ok: false, reason: "Store the job's name and its request." }),
};
export const SAVE_FABRICATION_JOB_COMMAND: PackCommandDef = {
  type: SAVE_FABRICATION_JOB, schema: command,
  execute(model, input) {
    return guard(() => {
      const parsed = command.safeParse(input);
      if (!parsed.success) refuse("invalid_value", `The fabrication job is not valid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}.`);
      const { type: _type, id: key, ...data } = parsed.data, { job, request: asked } = data;
      if (JSON.stringify(data).length > FABRICATION_JOB_MAX_BYTES) refuse("invalid_value", `This job is larger than ${FABRICATION_JOB_MAX_BYTES / 1024} KiB. Give shapes.catalogue only the rows it uses, or split the frame into more jobs.`);
      if (key !== fabricationJobId(job)) refuse("invalid_value", `${job} is kept as ${fabricationJobId(job)}.`);
      const extra = NOT_KEPT.filter((k) => k in asked);
      if (extra.length) refuse("invalid_value", `A kept job has no ${extra.join(" or ")}.`);
      const read = readFrameJob(asked, unitSystemOf(model));
      if ("problems" in read) refuse("invalid_value", `${read.problems.slice(0, 5).join(". ")}.`);
      const reader = new TrackedReader(model), elementId = asElementId(key), was = reader.find(elementId);
      for (const m of asked.members) { const el = reader.find(asElementId(m)); if (!el || !isLiveElement(el) || (el.kind !== "beam" && el.kind !== "column")) refuse("element_not_found", `${m} is no beam or column of this model.`, [asElementId(m)]); }
      const working = draftElements(model.elements), kept: FabricationJobElement = { ...(was && isLiveElement(was) ? { id: was.id, version: was.version, authoredRev: was.authoredRev } : { id: elementId, version: 0, authoredRev: {} }), kind: FABRICATION_JOB, ...data };
      working[elementId] = element.parse(kept);
      return finish(reader, working, [elementId], [], () => [], { summary: [`${was ? "Changed" : "Kept"} fabrication job ${job}, ${asked.members.length} members, not for fabrication.`] });
    });
  },
};
export const DELETE_FABRICATION_JOB_COMMAND: PackCommandDef = {
  type: DELETE_FABRICATION_JOB, schema: removal,
  execute(model, input) {
    return guard(() => {
      const parsed = removal.safeParse(input);
      if (!parsed.success) refuse("invalid_value", "Name the fabrication job to remove.");
      const reader = new TrackedReader(model), key = asElementId(parsed.data.id), el = reader.get(key);
      if (!isLiveElement(el) || String(el.kind) !== FABRICATION_JOB) refuse("element_not_found", "Choose a fabrication job of this model.", [key]);
      const working = draftElements(model.elements);
      delete working[key];
      return finish(reader, working, [], [], () => [], { removedIds: [key], summary: ["Removed a fabrication job. Its members and the issues given out stay."] });
    });
  },
};
