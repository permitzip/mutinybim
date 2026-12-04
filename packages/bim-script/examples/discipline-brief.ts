// SPDX-License-Identifier: Apache-2.0
/** Preview a fictional receiving discipline's brief and an optional synthetic review sheet. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const source = { id: "coordination-page", revision: "02", sha256: "sha256:" + "a".repeat(64) };
    const intake = {
      project: "Synthetic workspace",
      inventory: [{ pin: source, name: "Reviewed plan", project: "Synthetic workspace", group: "signed-original", codeHint: "A-10",
        opened: "complete", signatureEvidence: "sha256:" + "b".repeat(64) }],
      confirmations: [{ requirementId: "plan", pin: source, reviewedBy: "Synthetic reviewer" }],
      requirements: [{ id: "plan", label: "Approved plan", discipline: "structure", expectedKind: "signed-original", candidateCode: "A-10" },
        { id: "reactions", label: "Equipment reactions", discipline: "structure", expectedKind: "editable", candidateCode: "R-01" }],
    };
    const board = documents.projectIntakeBoard(intake);
    ctx.report("Review intake missing items", board.requirements.map((requirement) => ({ id: requirement.id, status: requirement.status })));
    const snapshot = documents.portableDisciplineBrief({
      intake, discipline: "structure", scope: ["Coordinate equipment opening"], permission: "preview-and-ask", importedInstructions: "truncated",
      facts: [{ id: "current", field: "Approved position", statement: "Opening aligns to the grid shown on the reviewed plan.", discipline: "structure", basis: source, visibility: "discipline" },
        { id: "private", field: "Private internal note", statement: "WITHHELD FICTIONAL INTERNAL CONTENT", discipline: "structure", basis: source, visibility: "internal" }],
      decisions: [{ id: "reactions", label: "Confirm the support reactions", ownerRole: "Designer" }],
    });
    ctx.report("Portable Markdown brief", snapshot.markdown);
    const sheet = documents.sheet(ctx, { number: "Q-006", name: "Synthetic discipline brief preview" });
    ctx.edit({ type: "create_text_note", itemId: ctx.id("brief-proof"), ownerId: sheet, at: { x: 41, y: 52 }, width: 625,
      paragraphs: [
        { runs: [{ text: "DISCIPLINE BRIEF · REVIEW COPY", bold: true }] },
        { runs: [{ text: `Readiness: ${snapshot.brief.readiness}. Required sources: ${snapshot.brief.confirmed.length} reviewed, ${snapshot.brief.missing.length} not confirmed.` }] },
        { runs: [{ text: "The brief showed one reviewed source revision and told the reviewer that the instructions were truncated." }] },
      ],
    });
    ctx.note({ publicNote: "This synthetic display sheet illustrates a discipline brief with missing inputs. It does not send anything." });
    ctx.label("Build a read-only discipline brief from confirmed evidence");
  },
});
