// SPDX-License-Identifier: Apache-2.0
import { buildDeliverableMatrix, payloadDigest, utf8Bytes, type Command, type DeliverableTemplate, type ModelState } from "@permitzip/bim-kernel";

/** Synthetic checklist. No model content is issued or recorded as approved. */
export function showcaseDeliverableMatrix(model: ModelState): readonly Command[] {
  const phase = "permit";
  const template: DeliverableTemplate = {
    id: "showcase-demo-deliverables", version: "1",
    rules: [
      { phases: [phase], disciplines: ["architecture", "mechanical"],
        requirements: [{ id: "scope-report", label: "Scope report", kind: "report", requiredStanding: "reviewed" }] },
      { phases: [phase], disciplines: ["architecture"], requirements: [
        { id: "plan", label: "Level 1 plan PDF", kind: "sheet", sheetId: "sheet-a101", requiredStanding: "reviewed" },
        { id: "editable", label: "Editable design", kind: "editable", requiredStanding: "received" },
      ] },
      { phases: [phase], disciplines: ["mechanical"],
        requirements: [{ id: "loads", label: "Load calculation", kind: "calculation", requiredStanding: "signed" }] },
    ],
    waivers: [{ phase, discipline: "mechanical", deliverable: "scope-report", decisionRef: "Demo waiver W-01",
      reason: "The architect owns the consolidated report." }],
  };
  const makeArtifact = (sourceId: string) => ({ sourceId, revision: "sample-1", digest: payloadDigest(utf8Bytes("synthetic: " + sourceId)) });
  const plan = { phase, discipline: "architecture", deliverable: "plan", receiptRef: "Demo receipt R-01", sheetId: "sheet-a101", artifact: makeArtifact("demo-plan.pdf") };
  const editable = { phase, discipline: "architecture", deliverable: "editable", receiptRef: "Demo receipt R-02", artifact: makeArtifact("demo-model.ifc") };
  const loads = { phase, discipline: "mechanical", deliverable: "loads", receiptRef: "Demo receipt R-03", artifact: makeArtifact("demo-load-summary.pdf") };
  const result = buildDeliverableMatrix(model, template, { receipts: [plan, editable, loads],
    reviews: [{ phase, discipline: "architecture", deliverable: "plan", reviewRef: "Demo review V-01", artifact: plan.artifact }] });
  const id = "sheet-g902-deliverables";
  return [
    { type: "create_sheet", sheetId: id, number: "G-902", name: "Permit deliverable checklist", discipline: "general", group: "General",
      titleBlock: "ansi_b_mutinybim", sortOrder: 902 },
    {
      type: "create_text_note", itemId: "note-g902-deliverables-head", ownerId: id, at: { x: 30, y: 30 }, width: 315, textSize: 8,
      paragraphs: [{ runs: [{ text: "PERMIT DELIVERABLES", bold: true }] }],
    },
    {
      type: "create_text_note", itemId: "note-g902-deliverables", ownerId: id, at: { x: 30, y: 53 }, width: 315, textSize: 4.7,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC SHOWCASE ONLY", bold: true }] },
        ...result.rows.map((row) => ({ runs: [
          { text: row.discipline + " / " + row.label + " — ", bold: true },
          { text: row.status + (row.waiver ? ` (${row.waiver.decisionRef})` : row.receipt ? ` (${row.receipt.receiptRef})` : "") },
        ] })),
        { runs: [{ text: `${result.outstanding.length} rows still need action. The waiver clears only the mechanical scope report.` }] },
        { runs: [{ text: "Signed is separate. Only a trusted approval bound to the exact file can establish it. This sheet does not authorize issue." }] },
      ],
    },
  ];
}
