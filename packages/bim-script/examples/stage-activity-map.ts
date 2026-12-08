/**
 * Review synthetic activity and link records against the Showcase construction
 * stages. If the script receives only a model slice, it reports the links but
 * withholds stage quantities. Run with preview_sample_sheet false for no edits.
 */
import { defineScript, documents, drafting, units } from "@permitzip/bim-script";

const activities = [
  { id: "install-controls", label: "Install site controls", kind: "work", locator: { kind: "record", key: "install-controls" } },
  { id: "verify-controls", label: "Review site controls", kind: "work", locator: { kind: "record", key: "verify-controls" } },
  { id: "payment", label: "Release a planned payment", kind: "payment", locator: { kind: "record", key: "payment" } },
  { id: "procure", label: "Order control supplies", kind: "procurement", locator: { kind: "record", key: "procure" } },
  { id: "handover", label: "Witness the control handover", kind: "milestone", locator: { kind: "page", page: 5, section: "Handover" } },
  { id: "supplier", label: "Receive supplier confirmation", kind: "milestone", locator: { kind: "record", key: "supplier" } },
];
const links = [
  { activityId: "install-controls", stageId: "esc-stage-1", locator: { kind: "record", key: "m1" }, purpose: "quantity_basis", measures: ["qto.count"], attribution: "primary" },
  { activityId: "install-controls", stageId: "esc-stage-2", locator: { kind: "record", key: "m2" }, purpose: "context" },
  { activityId: "verify-controls", stageId: "esc-stage-1", locator: { kind: "record", key: "m3" }, purpose: "quantity_basis", measures: ["qto.count"], attribution: "reference" },
  { activityId: "handover", stageId: "esc-stage-1", locator: { kind: "record", key: "m4" }, purpose: "quantity_basis", measures: ["qto.count"], attribution: "reference" },
];
// Bytes of each synthetic source are its JSON.stringify array above.
const activitySource = { id: "synthetic-planned-controls", revision: "schedule-1", digest: "sha256:0b65673db312f0912e0a5d915ad485ed55dd38f7b9b375e1bbcc48447a372079" };
const mappingSource = { id: "synthetic-control-links", revision: "links-1", digest: "sha256:276807fd57917f50e8eb396e2d2c0446bf9e72847391cacb9889988e16e27236" };

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["construction_stage", "wall", "opening", "zone", "part", "element_type", "sheet", "drawing_item"] },
  parameters: { preview_sample_sheet: { type: "boolean", label: "Preview synthetic mapping notes sheet", default: true } },
  run(ctx, v) {
    const report = documents.mapConstructionActivities(ctx, { activitySource, mappingSource, activities, links });
    ctx.report("Planned-only activity and construction stage map", report);
    if (!v.preview_sample_sheet) return;
    ctx.note({ publicNote: "Add a synthetic activity mapping note for review. No stages, quantity records or actual progress are changed." });
    ctx.label("Preview synthetic activity mapping notes only");
    const sheet = documents.sheet(ctx, { number: "G-722", name: "Synthetic activity-to-stage map" });
    const status = (kind: string) => kind === "withheld_incomplete_slice" ? "quantity withheld from partial model" : kind.replace(/_/g, " ");
    const lines = report.activities.flatMap((item) => {
      const label = item.geometry === "non_geometric" ? `${item.label} (no geometry)` : item.label;
      return item.links.length === 0 ? [label] : item.links.map((link) =>
        `${label} → ${link.stageId}: ${status(link.quantityStatus)}${link.attribution ? ` (${link.attribution})` : ""}`);
    });
    drafting.note(ctx, { view: sheet, at: { x: units.mm(90), y: units.mm(120) }, width: units.mm(380), textHeight: units.mm(4),
      text: ["SYNTHETIC ACTIVITY MAP  /  PLANNED ONLY", ...lines, "A shared quantity reference is not another quantity."].join("\n") });
  },
});
