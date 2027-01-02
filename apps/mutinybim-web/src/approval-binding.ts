// SPDX-License-Identifier: Apache-2.0
import { parseBranchModelId } from "@permitzip/bim-kernel";
import type { ApprovalProposal } from "@permitzip/bim-mcp";

/** The identity of a decision that can be resumed after the client reconnects. */
export function hostedApprovalBinding(proposal: ApprovalProposal, userId: string, grantId: string, cli: boolean) {
  const modelId = proposal.modelId ?? "";
  // Only the verified merge path pins the complete action (including the note),
  // revisions, part digests, review version and effective disclosure policy.
  // A different assistant grant must never take over this decision.
  if (proposal.tool === "bim_apply_output" && proposal.approvesBranchMerge && proposal.outputEvidence) {
    return {
      version: "mutiny-hosted-merge-approval/v1",
      userId, grantId, projectId: proposal.projectId, modelId,
      ...proposal.outputEvidence,
    };
  }
  const displayed = { tool: proposal.tool, modelId, summary: proposal.summary, reasons: proposal.reasons ?? [], ...(proposal.previewBinding ? { previewBinding: proposal.previewBinding } : {}), ...(proposal.reviewedActionReceipt ? { reviewedActionReceipt: proposal.reviewedActionReceipt } : {}) };
  // Keep the checked identity in the retry key. Similar-looking actions
  // may queue different files, target a different branch or use a different revision.
  const binding = proposal.outputEvidence ? {
    version: "mutiny-hosted-output-approval/v1",
    userId,
    projectId: proposal.projectId,
    target: parseBranchModelId(modelId) ?? { baseModelId: modelId, branchId: null },
    ...displayed,
    ...proposal.outputEvidence,
  } : displayed;
  return cli || proposal.pullComment ? { grantId, binding } : binding;
}
