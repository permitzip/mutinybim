import { canonicalJson } from "../canonical";
import type { SpaceDesignCommand } from "../spaces/space-commands";
import type { ModelState } from "../types";
import { normalizeDrawingFeatures, planAlignedDrawingUnderlay, type AcceptedDrawingCoordinates } from "./coordinate-setup";
import type { DrawingIntakeReceipt } from "./drawing-intake";
import { acceptDrawingReplacement, reviewDrawingRevision, type DrawingImpactTarget, type DrawingReplacementDecision, type DrawingReplacementState, type DrawingRevisionForReview, type DrawingRevisionPin, type DrawingRevisionReview } from "./drawing-diff";

export interface AlignedDrawingReviewInput {
  readonly receipt: DrawingIntakeReceipt;
  readonly coordinates: AcceptedDrawingCoordinates;
}

function normalized(input: AlignedDrawingReviewInput): DrawingRevisionForReview {
  if (input.receipt.geometry !== "linework") throw new Error("This receipt does not have supported linework to compare. Obtain vector evidence before reviewing the replacement.");
  return normalizeDrawingFeatures(input.receipt, input.coordinates);
}

function coverage(input: AlignedDrawingReviewInput) {
  return { receiptId: input.receipt.id, geometry: input.receipt.geometry, warnings: [...input.receipt.warnings], referencesNotCompared: input.receipt.references.map((ref) => ({ ...ref })) };
}

/** Review the linework that the two readers actually obtained, and expose every intake limitation beside it. */
export function reviewAlignedDrawingRevisions(before: AlignedDrawingReviewInput, after: AlignedDrawingReviewInput, options: { readonly gridMm: number; readonly targets?: readonly DrawingImpactTarget[] }) {
  const old = normalized(before);
  const next = normalized(after);
  if (canonicalJson(before.coordinates.setup.site) !== canonicalJson(after.coordinates.setup.site)) throw new Error("The drawings were accepted in different shared site frames. Review their coordinates in the same frame before comparing them.");
  return { review: reviewDrawingRevision(old, next, options), coverage: { before: coverage(before), after: coverage(after) } };
}

function samePin(a: DrawingRevisionPin, b: DrawingRevisionPin): boolean {
  return a.receiptId === b.receiptId && a.coordinateSetupId === b.coordinateSetupId
    && a.source.key === b.source.key && a.source.revision === b.source.revision && a.source.digest === b.source.digest && a.source.format === b.source.format
    && a.frame.modelId === b.frame.modelId && a.frame.levelId === b.frame.levelId;
}

export interface AcceptedDrawingReplacementPlan {
  /** Persist this pointer/history only after the caller applies the commands successfully as one edit batch. */
  readonly stateAfterApply: DrawingReplacementState;
  readonly commands: readonly SpaceDesignCommand[];
}

/** Plan a replacement using existing underlay commands. Prior traced references still name the old underlay. */
export function planAcceptedDrawingReplacement(
  model: Pick<ModelState, "modelId" | "elements">,
  state: DrawingReplacementState,
  review: DrawingRevisionReview,
  acceptance: DrawingReplacementDecision,
  next: AlignedDrawingReviewInput,
  underlays: { readonly previousId: string; readonly replacementId: string },
): AcceptedDrawingReplacementPlan {
  const old = model.elements[underlays.previousId];
  if (old?.kind !== "drawing_underlay" || model.modelId !== review.before.frame.modelId || old.levelId !== review.before.frame.levelId
    || old.source.provider !== "pinned-drawing" || old.source.ref !== `${review.before.receiptId}/${review.before.coordinateSetupId}`) throw new Error("The current underlay no longer matches the reviewed drawing. Review the current drawing again.");
  if (!underlays.replacementId.trim() || model.elements[underlays.replacementId]) throw new Error("Use a new underlay identifier so the prior drawing stays in the model's history.");
  if (!samePin(normalized(next), review.after)) throw new Error("The proposed replacement is not the exact receipt and coordinates that were reviewed.");

  const impacted = new Map<string, number>();
  for (const change of review.changes) for (const { ref } of change.impacts) if (ref.frame.modelId === model.modelId) impacted.set(ref.elementId, ref.elementVersion);
  for (const [id, version] of impacted) {
    const element = model.elements[id];
    if (!element || element.version !== version || ("deleted" in element && element.deleted)) throw new Error(`Impacted element ${id} changed after the drawing review. Review the replacement again.`);
  }
  const stateAfterApply = acceptDrawingReplacement(state, review, acceptance);
  const commands: SpaceDesignCommand[] = [...planAlignedDrawingUnderlay(model, next.receipt, next.coordinates, underlays.replacementId)];
  if (!old.hidden) commands.push({ type: "edit_underlay", underlayId: old.id, hidden: true });
  return { stateAfterApply, commands };
}
