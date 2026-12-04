import type { Command } from "@permitzip/bim-kernel";
import { pinApprovedSchedule, previewScheduleRebase, type ScheduleCalendarWindow } from "@permitzip/bim-kernel/schedules";

const anchor = { id: "notice-to-proceed", date: "2026-01-01" };
const main = { id: "main", label: "Main monthly plan", unit: "month", offset: 1, bands: [
  { id: "review", label: "Prepare scope", phase: "pre_implementation", start: -1, endExclusive: 0 },
  { id: "assembly", label: "Building assembly", phase: "implementation", start: 0, endExclusive: 1 },
] };
const supplier = { id: "supplier", label: "Supplier weekly plan", parentId: "main", unit: "week", offset: -1, bands: [
  { id: "handoff", label: "Supply handoff", phase: "pre_implementation", start: -2, endExclusive: -1 },
  { id: "install", label: "Equipment installation", phase: "implementation", start: 1, endExclusive: 3 },
] };
const approved = { id: "sample-program", revision: "approved-1", status: "approved", anchor, lanes: [{ ...main, offset: 0 }] };
const proposed = { id: approved.id, revision: "working-2", status: "proposed", anchor, basedOn: pinApprovedSchedule(approved), lanes: [main, supplier] };

export function scheduleRebaseShowcaseCommands(): readonly Command[] {
  const report = previewScheduleRebase({ approved, proposed, targetAnchor: "2026-03-01" });
  const when = (window: ScheduleCalendarWindow) => window.kind === "dated" ? `${window.start} to ${window.endExclusive}` : "unresolved";
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  const sheetId = "sheet-g711-schedule-rebase";
  return [
    { type: "create_sheet", sheetId, number: "G-711", name: "NESTED SCHEDULE REBASE PREVIEW", discipline: "general", group: "Coordination", sortOrder: 711 },
    { type: "create_text_note", itemId: "note-g711-schedule-rebase", ownerId: sheetId, at: { x: 90, y: 120 }, width: 430, textSize: 4, paragraphs: [
      paragraph("SYNTHETIC ONLY  /  APPROVED BASELINE AND WORKING REBASE", true),
      paragraph(`Approved (${report.approved.pin.revision}): ${report.approved.lanes[0]!.bands[1]!.label} ${when(report.approved.lanes[0]!.bands[1]!.window)}`),
      paragraph(`Working (${report.proposed.pin.revision}): use the same anchor, proposed as ${report.proposed.requestedAnchor}. Period ends are exclusive.`),
      ...report.proposed.lanes.flatMap((axis) => [paragraph(axis.label, true), ...axis.bands.map((range) =>
        paragraph(`${range.label}: ${when(range.before)} → ${when(range.after)}${range.phase === "pre_implementation" ? " (held fixed)" : ""}`))]),
      paragraph("Read-only comparison. No source dates are applied. No completion inferred.", true),
    ] },
  ];
}
