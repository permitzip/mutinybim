// SPDX-License-Identifier: Apache-2.0

import { planWallFacePartCopy, type WallFacePartCopyBasis } from "@permitzip/bim-kernel";
import { measureIn, type Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import { onUneditedInput } from "./working";

export interface StoreyWallFacePartCopySpec {
  readonly circuit?: { readonly sourceLinkId: string; readonly copyLinkId: string; readonly panelId: string; readonly position: number };
  readonly sourcePartId: string;
  readonly sourceWallId: string;
  readonly targetWallId: string;
  readonly copyId: string;
  readonly targetStation: Measure;
  readonly targetSide: 1 | -1;
  /** Supplying the reviewed digest stages this exact copy. Omit it for read-only review. */
  readonly reviewDigest?: string;
}

export type StoreyWallFacePartCopyReview =
  | { readonly state: "not_checked" | "refused"; readonly reason: string }
  | { readonly state: "reviewed" | "staged"; readonly basis: WallFacePartCopyBasis; readonly reviewDigest: string };

export function storeyWallFacePartCopy(ctx: ScriptContext, spec: StoreyWallFacePartCopySpec): StoreyWallFacePartCopyReview {
  return onUneditedInput(ctx, "building.storeyWallFacePartCopy", (model, slice) => {
    if (!model || slice?.complete !== true) return { state: "not_checked", reason: "Read the complete saved model before staging mounted parts. Review it before proposing any other edits." };
    if (spec.targetStation.kind !== "length") return { state: "refused", reason: "Supply a destination station as a length." };
    const selection = { ...(spec.circuit ? { circuit: spec.circuit } : {}), sourcePartId: spec.sourcePartId, sourceWallId: spec.sourceWallId, targetWallId: spec.targetWallId,
      copyId: spec.copyId, targetSide: spec.targetSide, targetStationMm: measureIn(spec.targetStation, "mm") };
    const plan = planWallFacePartCopy(model, selection);
    if (!plan.ok) return { state: "refused", reason: plan.error.message };
    if (spec.reviewDigest === undefined) return { state: "reviewed", basis: plan.basis, reviewDigest: plan.reviewDigest };
    if (spec.reviewDigest !== plan.reviewDigest) return { state: "refused", reason: "This saved model, selected part or destination no longer matches the reviewed remap. Review it again." };
    ctx.reviewActions();
    ctx.edit({ type: "copy_wall_face_part_to_storey", selection,
      expected: { modelId: plan.basis.modelId, revision: plan.basis.revision }, reviewDigest: plan.reviewDigest });
    return { state: "staged", basis: plan.basis, reviewDigest: plan.reviewDigest };
  });
}
