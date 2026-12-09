// SPDX-License-Identifier: Apache-2.0
/** An unissued synthetic review of provided observations. The local host checks the original files. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    ctx.label("Review what blocks a synthetic submission package");
    ctx.note({ publicNote: "Record the located synthetic blockers without copying the matched string into the issue review sheet." });
    const blocked = documents.reviewAudienceIssue("submission", [
      { id: "obsolete-supplier", category: "old_supplier_code", phrase: "SYNTH-OLD-117", audiences: ["submission"] },
    ], [
      { artifactId: "drawing-A1", at: "PDF page 2, text line 4", text: "Internal note: Synthetic drafting reminder" },
      { artifactId: "fixture-X1", at: "Worksheet 3 cell C9", text: "SYNTH-OLD-117" },
      { artifactId: "fixture-X1", at: "Worksheet 3", observation: "hidden_sheet" },
      { artifactId: "manual", at: "Original artifact bytes", observation: "source_missing" },
    ]);
    const review = documents.sheet(ctx, { number: "G-123", name: "ISSUE AUDIENCE REVIEW" });
    ctx.edit({ type: "create_text_note", itemId: ctx.id("audience-review"), ownerId: review, at: { x: 41, y: 58 }, width: 650,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC SUBMISSION PREFLIGHT • NOT ISSUED", bold: true }] },
        ...blocked.findings.map((item) => ({ runs: [{ text: item.artifactId + " • " + item.at + " • " + item.code }] })),
      ],
    });
    ctx.report("Review supplied observations only", blocked);
  },
});
