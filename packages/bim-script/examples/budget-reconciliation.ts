// SPDX-License-Identifier: Apache-2.0
// Compare the synthetic retained snapshots with no model edits and no rates.
// npm run example -- budget-reconciliation
import { cost, defineScript, type CostReport } from "@permitzip/bim-script";

const scope = { projectId: "sample-building", scopeId: "phase-1", basis: "direct-costs-before-tax", currency: "USD" };
const budget: CostReport = { id: "approved-budget", revision: "R2", kind: "approved_budget", scope, lines: [
  { category: "Shell", line: "Framing", sourceLine: "Budget!B12:F12", amount: { minor: 10000, currency: "USD" } },
  { category: "Shell", line: "Lining", sourceLine: "Budget!B13:F13", amount: { minor: 1000, currency: "USD" } },
  { category: "Services", line: "Equipment", sourceLine: "Budget!B17:F17", amount: { minor: 2000, currency: "USD" } },
] };
const estimate: CostReport = { id: "detail-estimate", revision: "R5", kind: "detail_estimate", scope, lines: [
  { category: "Shell", line: "Framing", sourceLine: "Detail!B4:G4", amount: { minor: 4500, currency: "USD" }, objectIds: ["frame-01"] },
  { category: "Shell", line: "Framing", sourceLine: "Detail!B5:G5", amount: { minor: 5501, currency: "USD" }, objectIds: ["frame-02"] },
  { category: "Services", line: "Equipment", sourceLine: "Detail!B8:G8", amount: { minor: 2500, currency: "USD" }, objectIds: ["equip-01"] },
] };

// These pins came from the retained structured inputs, not the current comparison run.
const budgetDigest = "sha256:f8c4ad76c3749f0aaebc68f126f2e6fc623c24dcc1f9406c271d0462ca0bbef6";
const estimateDigest = "sha256:e9f0a401b60ceb87edb8c3b1ae0cf5f17980cbd9322e1ff4e665f182609d8de1";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const report = cost.reconcile({ report: budget, digest: budgetDigest }, { report: estimate, digest: estimateDigest },
      { roundingTolerance: { minor: 1, currency: "USD" } });
    ctx.report("Budget reconciliation", report);
  },
});
