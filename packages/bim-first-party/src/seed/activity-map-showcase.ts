import { sha256HexOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import { mapConstructionActivities } from "@permitzip/bim-kernel/schedules";

const activities = [
  { id: "install-controls", label: "Install site controls", kind: "work", locator: { kind: "record", key: "install-controls" } },
  { id: "verify-controls", label: "Review site controls", kind: "work", locator: { kind: "record", key: "verify-controls" } },
  { id: "payment", label: "Release a planned payment", kind: "payment", locator: { kind: "record", key: "payment" } },
  { id: "procure", label: "Order control supplies", kind: "procurement", locator: { kind: "record", key: "procure" } },
];
const links = [
  { activityId: "install-controls", stageId: "esc-stage-1", locator: { kind: "record", key: "m1" }, purpose: "quantity_basis", measures: ["qto.count"] },
  { activityId: "install-controls", stageId: "esc-stage-2", locator: { kind: "record", key: "m2" }, purpose: "context" },
  { activityId: "verify-controls", stageId: "esc-stage-1", locator: { kind: "record", key: "m3" }, purpose: "quantity_basis", measures: ["qto.count"] },
];
const activitySource = { id: "synthetic-planned-controls", revision: "schedule-1", digest: `sha256:${sha256HexOf(JSON.stringify(activities))}` };
const mappingSource = { id: "synthetic-control-links", revision: "links-1", digest: `sha256:${sha256HexOf(JSON.stringify(links))}` };

/** Use the existing staged Showcase records and full native takeoff, not invented totals. */
export function activityMapShowcaseCommands(model: ModelState): readonly Command[] {
  const report = mapConstructionActivities(model, { activitySource, mappingSource, activities, links });
  const lines = report.activities.flatMap((item) => item.links.length === 0
    ? [`${item.label}: no geometry`]
    : item.links.map((link) => `${item.label} → ${link.stageId}: ${link.purpose === "context" ? "context only" : `${link.quantityRefs.length} native count references`}`));
  const stageLines = report.stages.flatMap((stage) => stage.status !== "found" ? [`${stage.stageId}: unavailable`] : [
    `${stage.stageId} (record v${stage.recordVersion}): ${stage.visibleMemberCount} model members`,
    ...stage.quantities.map((ref) => `  ${ref.groupLabel}: ${ref.amount.value} ${ref.amount.unit} (${ref.measuredFrom})`),
  ]);
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  const sheetId = "sheet-g721-activity-map";
  return [
    { type: "create_sheet", sheetId, number: "G-721", name: "PLANNED ACTIVITY AND STAGE MAP", discipline: "general", group: "Coordination", sortOrder: 721 },
    { type: "create_text_note", itemId: "note-g721-activity-map", ownerId: sheetId, at: { x: 90, y: 120 }, width: 445, textSize: 4, paragraphs: [
      paragraph("SYNTHETIC PLANNING EVIDENCE  /  NOT FIELD PROGRESS", true),
      paragraph(`Activity source ${report.sources.activities.revision}, link source ${report.sources.links.revision}, native model r${report.model.revision}.`),
      ...lines.map((line) => paragraph(line)),
      paragraph("NATIVE QUANTITIES  /  SHARED REFERENCES, NOT ADDED ACROSS ACTIVITIES", true),
      ...stageLines.map((line) => paragraph(line)),
      paragraph("Read-only comparison. Payment and procurement do not need geometry.", true),
    ] },
  ];
}
