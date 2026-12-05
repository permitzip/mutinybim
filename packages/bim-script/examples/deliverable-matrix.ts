// SPDX-License-Identifier: Apache-2.0
// Render a synthetic deliverables checklist. The matrix itself is read-only.
// npm run example -- deliverable-matrix
import { defineScript, documents, type DeliverableTemplate } from "@permitzip/bim-script";

const phase = "permit";
const template: DeliverableTemplate = {
  id: "sample-permit-matrix", version: "1",
  rules: [
    { phases: [phase], disciplines: ["architecture", "mechanical"],
      requirements: [{ id: "summary", label: "Scope report", kind: "report", requiredStanding: "reviewed" }] },
    { phases: [phase], disciplines: ["architecture"], requirements: [
      { id: "plan", label: "Plan PDF", kind: "sheet", sheetId: "demo-plan-source", requiredStanding: "reviewed" },
      { id: "editable", label: "Editable design", kind: "editable", requiredStanding: "received" },
    ] },
    { phases: [phase], disciplines: ["mechanical"],
      requirements: [{ id: "calc", label: "Load calculation", kind: "calculation", requiredStanding: "signed" }] },
  ],
  waivers: [{ phase, discipline: "mechanical", deliverable: "summary", decisionRef: "sample-waiver-1", reason: "The scope report is part of the architect's handoff." }],
};

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet"] },
  parameters: {},
  run(ctx) {
    // In a real review, measure this hash from the retained PDF. This fixture is synthetic.
    const pageHash = "3".repeat(64);
    const plan = documents.issuedDeliverableReceipt({ phase, discipline: "architecture", deliverable: "plan" },
      { kind: "drawing_set", issueId: "sample-issue-1", modelId: "reference-design", modelRevision: 7,
        sheetFiles: [{ sheetId: "demo-plan-source", file: "sample-plan.pdf", sha256: pageHash }] },
      { modelId: "reference-design", sheetId: "demo-plan-source", digest: "sha256:" + pageHash });
    const editable = { phase, discipline: "architecture", deliverable: "editable", receiptRef: "sample-model-intake",
      artifact: { sourceId: "sample-plan.ifc", revision: "5", digest: "sha256:" + "4".repeat(64) } };
    const matrix = documents.deliverableMatrix(ctx, template, { receipts: [plan, editable],
      reviews: [{ phase, discipline: "architecture", deliverable: "plan", reviewRef: "sample-review-7", artifact: plan.artifact }] });
    ctx.report("Declared deliverables", matrix);

    // Optional demo display. Omit these edits to get only the report.
    const sheet = documents.sheet(ctx, { number: "G-992", name: "Synthetic deliverable matrix" });
    ctx.edit({ type: "create_text_note", itemId: ctx.id("deliverables"), ownerId: sheet, at: { x: 70, y: 120 }, width: 500, textSize: 5,
      paragraphs: [{ runs: [{ text: "DECLARED DELIVERABLES — DEMO", bold: true }] },
        ...matrix.rows.map((row) => ({ runs: [{ text: row.phase + " / " + row.discipline + " / " + row.label + " — " + row.status }] })),
        { runs: [{ text: "This matrix is not an approval to issue." }] }] });
    ctx.note({ publicNote: "Place a synthetic deliverable matrix for review without issuing a package." });
    ctx.label("Show the synthetic deliverable matrix");
  },
});
