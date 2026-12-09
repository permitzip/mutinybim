// SPDX-License-Identifier: Apache-2.0
/** Preview a fictional new workspace from structure alone. The sample review sheet is optional to apply. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const template = documents.sealProjectTemplate({
      scope: "reference-template", key: "sample-clinic", revision: "v1", name: "Synthetic design structure",
      methodRefs: [{ scope: "shared-method", key: "review", revision: "v1", sha256: "sha256:" + "a".repeat(64) }],
      phases: [{ id: "design", number: "01", name: "Design" }],
      disciplines: [{ id: "review", name: "Review", optional: true }, { id: "design", name: "Design", optional: false }],
      folders: [{ id: "review", path: "01-review", phaseId: "design", disciplineId: "review" },
        { id: "design", path: "02-design", phaseId: "design", disciplineId: "design" }],
      deliverables: [{ id: "review", number: "D-01", phaseId: "design", disciplineId: "review", folderId: "review", kind: "register", review: "required" },
        { id: "drawing", number: "D-02", phaseId: "design", disciplineId: "design", folderId: "design", kind: "drawing", review: "independent" }],
      policy: { originalHandling: "link-original", modelWrites: "preview-and-approve", publishing: "manual-approval", draftDistribution: "by-audience" },
    });
    const a = documents.previewProjectTemplate(template, "first", []);
    const old = { ...a, credentials: { token: "fictional-test-token" }, values: { client: "fictional-test-client" }, liveEvidence: [{ id: "fixture-old-page" }] };
    const b = documents.previewProjectTemplate(documents.extractProjectTemplate(old), "second", ["review"]);
    ctx.report("Value-free project setup", { first: a, second: b });
    const report = documents.sheet(ctx, { number: "Q-002", name: "Synthetic project structure preview" });
    ctx.edit({ type: "create_text_note", itemId: ctx.id("reference-proof"), ownerId: report, at: { x: 41, y: 52 }, width: 625,
      paragraphs: [
        { runs: [{ text: "PROJECT REFERENCE · SYNTHETIC", bold: true }] },
        { runs: [{ text: `First project: ${a.deliverables.map((item) => `${item.number} ${item.state}`).join(", ")}.` }] },
        { runs: [{ text: `Second project: ${b.deliverables.map((item) => `${item.number} ${item.state}`).join(", ")}.` }] },
      ] });
    ctx.note({ publicNote: "This synthetic notes sheet shows a stable reserved slot and a value-free new workspace." });
    ctx.label("Preview two workspaces from one reusable structure, with no imported project data");
  },
});
