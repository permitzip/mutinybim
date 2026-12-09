import { z } from "zod";
import { isBranchId, parseBranchModelId } from "./branches/types";
import type { ModelState } from "./types";

/** An explicit handoff is an identity/revision receipt, never geometry or authorization to edit. */
export const ASSISTANT_SELECTION_MAX = 50;
const id = z.string().min(1).max(200).refine((value) => [...value].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127), "Identifiers cannot contain control characters.");

export const assistantSelectionContextSchema = z.strictObject({
  version: z.literal(1),
  project_id: id,
  model_id: id,
  branch_id: z.string().refine(isBranchId).nullable(),
  revision: z.number().int().min(0),
  view: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("plan") }),
    z.strictObject({ kind: z.literal("3d") }),
    z.strictObject({ kind: z.literal("view"), id }),
    z.strictObject({ kind: z.literal("sheet"), id }),
  ]),
  element_ids: z.array(id).min(1).max(ASSISTANT_SELECTION_MAX).refine((ids) => new Set(ids).size === ids.length, "Selection IDs must be unique."),
});

export type AssistantSelectionContext = z.infer<typeof assistantSelectionContextSchema>;

/** Checks only explicitly named records, in both the editor's saved view and the model server session. */
export function checkAssistantSelection(
  context: AssistantSelectionContext,
  projectId: string,
  model: Pick<ModelState, "modelId" | "revision" | "elements">,
): { readonly code: "selection_context_mismatch" | "stale_selection_context"; readonly message: string } | null {
  const branch = parseBranchModelId(model.modelId)?.branchId ?? null;
  if (context.project_id !== projectId || context.model_id !== model.modelId || context.branch_id !== branch) {
    return { code: "selection_context_mismatch", message: "That selection belongs to a different project, model or branch. Open the selection's original model. Nothing was retargeted." };
  }
  if (model.revision !== context.revision) {
    return { code: "stale_selection_context", message: `The selection was attached at Rev ${context.revision}, but this model is at Rev ${model.revision}. Ask the person to attach the selection again.` };
  }
  if (context.element_ids.some((id) => {
    const element = model.elements[id];
    return !Object.hasOwn(model.elements, id) || !element || ("deleted" in element && element.deleted);
  })) {
    return { code: "selection_context_mismatch", message: "Some attached elements are not available in this saved model or read area. Use the full model or ask the person to attach the selection again." };
  }
  if ("id" in context.view && model.elements[context.view.id]?.kind !== context.view.kind) {
    return { code: "selection_context_mismatch", message: "The attached view isn't available in this saved model or read area. Ask the person to attach the selection again." };
  }
  return null;
}
