/**
 * Preview five independent synthetic project and publication fields.
 * Report-only mode changes nothing. The normal preview stages a source-
 * witnessed registry and a fresh unissued title-block draft for approval.
 */
import { defineScript, documents, drafting, units, type PublicationMetadataInput } from "@permitzip/bim-script";

// Synthetic fixture bytes: "Synthetic practice project brief revision 02".
const source = { documentId: "practice-project-brief", revision: "02",
  sha256: "fa2ee134ff539474ba407a18cd99666f07c54daa9eb7951056c61f2f52f189df", locator: { kind: "page" as const, page: 2 } };
const input: PublicationMetadataInput = {
  claims: [
    { field: "client_address", state: "masked", source },
    { field: "site_location", state: "confirmed", value: "Fictional Parcel West", source, reviewRef: "sample-site-review", use: "draft-paper" },
    { field: "official_contact", state: "confirmed", value: "Synthetic internal contact", source, reviewRef: "sample-role-review", use: "registry-only" },
    { field: "contract_id", state: "unconfirmed", aliasOf: "drawing_project_code", source },
    { field: "drawing_project_code", state: "confirmed", value: "SAMPLE-A17", source, reviewRef: "sample-drawing-review", use: "draft-paper" },
  ],
  draft: { number: "G-705", name: "Synthetic draft publication metadata" },
};

export default defineScript({
  kind: "layout",
  reads: { kinds: ["organization", "sheet", "drawing_item"] },
  parameters: { preview_sample_sheet: { type: "boolean", label: "Preview a fresh synthetic draft", default: true } },
  run(ctx, values) {
    const report = documents.previewPublicationMetadata(ctx, input);
    ctx.report("Sourced publication fields", report);
    if (!values.preview_sample_sheet) return;
    ctx.label("Review synthetic publication metadata and stage one draft sheet");
    ctx.note({ publicNote: "Record the synthetic publication evidence and prepare a fresh unissued draft." });
    const { draftId } = documents.stagePublicationMetadata(ctx, input, report.digest);
    if (draftId) drafting.note(ctx, { view: draftId, at: { x: units.mm(90), y: units.mm(100) }, width: units.mm(435), textHeight: units.mm(4),
      text: ["SYNTHETIC PUBLICATION DRAFT  /  NOT ISSUED",
        ...report.fields.map((field) => `${field.label}: ${field.state}`)].join("\n") });
  },
});
