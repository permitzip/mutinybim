// SPDX-License-Identifier: Apache-2.0
import type { ApprovalProposal } from "@permitzip/bim-mcp";
import { hostedApprovalBinding } from "../src/approval-binding";

const merge = {
  tool: "bim_apply_output", projectId: "local", modelId: "sample-building~ducts",
  approvesBranchMerge: true, summary: "Merge the ducts into Main", reasons: ["Please confirm."],
  tier: "ask_every_time", outputEvidence: { baseRevision: 4, previewHash: "action-a", outputHash: "plan-a" },
} as const satisfies ApprovalProposal;
const key = (proposal: ApprovalProposal, user = "owner", grant = "assistant") =>
  hostedApprovalBinding(proposal, user, grant, false);

test("a checked merge resumes across wording changes only for the same authorized decision", () => {
  const original = key(merge);
  expect(key({ ...merge, summary: "Merge the ducts into Main. Private notes stay on the branch.", reasons: ["Confirm merge."] })).toEqual(original);
  expect(key(merge, "another")).not.toEqual(original);
  expect(key(merge, "owner", "another")).not.toEqual(original);
  for (const change of [{ modelId: "sample-building~pipes" }, { projectId: "another" }, { approvesBranchMerge: undefined }]) {
    expect(key({ ...merge, ...change })).not.toEqual(original);
  }
  for (const change of [{ baseRevision: 5 }, { previewHash: "action-b" }, { outputHash: "plan-b" }]) {
    expect(key({ ...merge, outputEvidence: { ...merge.outputEvidence, ...change } })).not.toEqual(original);
  }
});

test("requests without verified merge evidence still bind the exact text", () => {
  for (const p of [{ ...merge, approvesBranchMerge: undefined }, { ...merge, outputEvidence: undefined }]) {
    expect(key({ ...p, summary: "Another operation" })).not.toEqual(key(p));
  }
});
