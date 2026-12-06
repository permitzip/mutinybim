// SPDX-License-Identifier: Apache-2.0
/** Unissued synthetic title blocks. To check a received PDF, use the local read-only review command. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet"] },
  parameters: {},
  run(ctx) {
    ctx.label("Bind separate reviewed project and contract numbers on a synthetic cover");
    ctx.note({ publicNote: "Use the reviewed identifiers on this unissued summary without assigning a signer." });
    const profile = {
      status: "reviewed" as const, source: { id: "synthetic-project-record", digest: "sha256:" + "a".repeat(64) },
      projectName: "Synthetic title review",
      projectNumber: { kind: "project_number" as const, value: "P-SYN-125" },
      contractNumber: { kind: "contract_number" as const, value: "AG-SYN-462" },
      disciplines: [{ discipline: "general", signatures: [{ field: "engineer_name" as const, expectation: "not_applicable" as const,
        reason: "Synthetic administrative cover only." }] }],
    };
    const cover = documents.sheet(ctx, { number: "G-125", name: "SYNTHETIC COVER AND DRAWING INDEX", discipline: "general" });
    documents.bindReviewedTitleBlock(ctx, cover, profile);
    const check = documents.reviewTitleBlock(profile, "general", [
      { field: "project_name", text: profile.projectName },
      { field: "project_number", text: profile.projectNumber.value },
      { field: "contract_number", text: profile.contractNumber.value },
      { field: "engineer_name", text: "" },
    ]);
    ctx.report("Review supplied fields only", check);
    ctx.edit({ type: "create_text_note", itemId: ctx.id("title-review"), ownerId: cover, at: { x: 41, y: 58 }, width: 650,
      paragraphs: [
        { runs: [{ text: "COVER AND INDEX • SYNTHETIC REVIEW COPY", bold: true }] },
        { runs: [{ text: "Project code P-SYN-125 and contract AG-SYN-462 are different fields. No signer has been assigned." }] },
      ],
    });
  },
});
