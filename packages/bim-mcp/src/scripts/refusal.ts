import type { ModelState } from "@permitzip/bim-kernel";
import { MAX_REFUSAL_ELEMENT_IDS, type ModelSlice, type ScriptRefusal } from "@permitzip/bim-script";

/**
 * A refusal as an agent reads it, beside the sentence (which is unchanged):
 * who refused, the kernel's code when the kernel did, and the element ids.
 *
 * With the head and the slice the run read, two more things are true or not
 * and are said when they are:
 *
 * - `not_in_model`: ids the refusal names that the model doesn't hold. The
 *   stopped run made them (and nothing was applied), or they don't exist; a
 *   read of them finds nothing.
 * - `outside_reads`: elements that are in the model but were not in what the
 *   script read. The kernel decided the step on the script's slice, so its
 *   sentence can say "does not exist" or "is no longer there" about an
 *   element the model holds. Reading it (its kind in `reads.kinds`, or its id
 *   in `reads.ids`) is the fix, not a change to the model.
 */
export interface RefusalBody {
  readonly source: ScriptRefusal["source"];
  readonly code?: string;
  readonly element_ids: readonly string[];
  readonly step?: number;
  readonly command?: string;
  readonly not_in_model?: readonly string[];
  readonly outside_reads?: readonly { readonly id: string; readonly kind: string }[];
  readonly reads_hint?: string;
}

/** Where a refusal was decided: the model's head, and (for a step refused inside a run) the slice of it the script read. */
export interface RefusalRun {
  readonly head: ModelState;
  readonly slice?: ModelSlice;
}

/** Elements listed as outside the script's reads in one answer. */
const MAX_OUTSIDE_READS = 10;
/** The kernel's codes for "something this step needs isn't there": the ones a short slice causes. */
const MISSING_CODES: ReadonlySet<string> = new Set(["element_not_found", "disconnected"]);

export const READS_HINT = "These are in the model but not in what the script read, so the refusal may be about the script's reads, not the model. Add their kinds to reads.kinds (or their ids to reads.ids) and run again.";

/** Every string inside `value` (an element's own fields), bounded. */
function stringsIn(value: unknown, out: Set<string>, budget: { left: number }, depth = 0): void {
  if (budget.left-- <= 0 || depth > 10) return;
  if (typeof value === "string") {
    out.add(value);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const v of Array.isArray(value) ? value : Object.values(value)) stringsIn(v, out, budget, depth + 1);
}

/**
 * The elements a refusal is about, or that those elements point to, that the
 * model holds and the slice doesn't. Ids only: nothing here reads a sentence.
 */
function outsideReads(ids: readonly string[], head: ModelState, slice: ModelSlice): { id: string; kind: string }[] {
  const found = new Map<string, string>();
  const note = (id: string) => {
    const el = head.elements[id];
    if (el && !slice.elements[id] && !found.has(id)) found.set(id, el.kind);
  };
  for (const id of ids) note(id);
  const budget = { left: 5000 };
  for (const id of ids) {
    const inSlice = slice.elements[id];
    if (!inSlice) continue;
    const refs = new Set<string>();
    stringsIn(inSlice, refs, budget);
    for (const ref of refs) if (ref !== id) note(ref);
  }
  return [...found.entries()].slice(0, MAX_OUTSIDE_READS).map(([id, kind]) => ({ id, kind }));
}

export function refusalBody(refusal: ScriptRefusal, run?: RefusalRun): RefusalBody {
  const ids = refusal.elementIds.slice(0, MAX_REFUSAL_ELEMENT_IDS);
  const notInModel = run ? ids.filter((id) => !run.head.elements[id]) : [];
  const short = refusal.source === "reads" || (refusal.source === "kernel" && refusal.code !== undefined && MISSING_CODES.has(refusal.code));
  const outside = run?.slice && short ? outsideReads(ids, run.head, run.slice) : [];
  return {
    source: refusal.source,
    ...(refusal.code !== undefined ? { code: refusal.code } : {}),
    element_ids: ids,
    ...(refusal.step !== undefined ? { step: refusal.step } : {}),
    ...(refusal.command !== undefined ? { command: refusal.command } : {}),
    ...(notInModel.length > 0 ? { not_in_model: notInModel } : {}),
    ...(outside.length > 0 ? { outside_reads: outside, reads_hint: READS_HINT } : {}),
  };
}

/** The kernel refusing a whole batch on the head (at check or at apply), in the same shape. Decided on the head, so the script's reads are not in question. */
export function kernelRefusalBody(code: string, elementIds: readonly string[], head?: ModelState): RefusalBody {
  return refusalBody({ source: "kernel", code, elementIds }, head ? { head } : undefined);
}
