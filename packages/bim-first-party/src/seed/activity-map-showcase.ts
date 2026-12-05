// SPDX-License-Identifier: Apache-2.0
import { sha256HexOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import { mapConstructionActivities } from "@permitzip/bim-kernel/schedules";

const FT = 304.8;
const pt = (x: number, y: number) => ({ x: Math.round(x), y: Math.round(y) });

const activities = [
  { id: "install-controls", label: "Phase 1 — Install Site E&SC Controls", kind: "work", locator: { kind: "record", key: "install-controls" } },
  { id: "verify-controls", label: "Phase 1 — Verify E&SC & Stabilization", kind: "work", locator: { kind: "record", key: "verify-controls" } },
  { id: "build-campus-b-shell", label: "Phase 2A — Erect Building B Data Center Shell & Steel", kind: "work", locator: { kind: "cells", sheet: "CampusSchedule", range: "B14:F14" } },
  { id: "build-campus-b-mep", label: "Phase 2B — Install 2N Power, Trays, Busways & Cooling", kind: "work", locator: { kind: "cells", sheet: "CampusSchedule", range: "B18:F18" } },
  { id: "procure-busway", label: "Procure 2N Busway, Generators & Chillers", kind: "procurement", locator: { kind: "record", key: "procure-busway" } },
  { id: "payment-phase2", label: "Release Phase 2 Structural Milestone Draw", kind: "payment", locator: { kind: "record", key: "payment-phase2" } },
];

const links = [
  { activityId: "install-controls", stageId: "esc-stage-1", locator: { kind: "record", key: "m1" }, purpose: "quantity_basis", measures: ["qto.count"] },
  { activityId: "install-controls", stageId: "esc-stage-2", locator: { kind: "record", key: "m2" }, purpose: "context" },
  { activityId: "verify-controls", stageId: "esc-stage-1", locator: { kind: "record", key: "m3" }, purpose: "quantity_basis", measures: ["qto.count"] },
  { activityId: "build-campus-b-shell", stageId: "stage-campus-b-shell", locator: { kind: "cells", sheet: "StageLinks", range: "A4:D4" }, purpose: "quantity_basis", measures: ["qto.count"] },
  { activityId: "build-campus-b-mep", stageId: "stage-campus-b-mep", locator: { kind: "cells", sheet: "StageLinks", range: "A5:D5" }, purpose: "quantity_basis", measures: ["qto.count"] },
  { activityId: "build-campus-b-mep", stageId: "stage-campus-b-shell", locator: { kind: "cells", sheet: "StageLinks", range: "A6:D6" }, purpose: "context" },
];

const activitySource = { id: "campus-planned-schedule", revision: "schedule-r2", digest: `sha256:${sha256HexOf(JSON.stringify(activities))}` };
const mappingSource = { id: "campus-stage-links", revision: "links-r2", digest: `sha256:${sha256HexOf(JSON.stringify(links))}` };

const STAGE_WINDOW: Readonly<Record<string, string>> = {
  "esc-stage-1": "2026-04-01 -> 2026-06-15",
  "esc-stage-2": "2026-06-16 -> 2026-09-30",
  "stage-campus-b-shell": "2026-10-01 -> 2026-12-15",
  "stage-campus-b-mep": "2026-12-16 -> 2027-02-15",
};

/**
 * Sheet G-721: Campus 4D Construction Sequencing Plan & Staged Quantity Schedule.
 * Combines two live phased plan viewports (Phase 1 Building A/Site + Phase 2 Building B Data Center)
 * with bordered, header-filled structured CAD tables derived live from `mapConstructionActivities`.
 */
export function activityMapShowcaseCommands(model: ModelState): readonly Command[] {
  const report = mapConstructionActivities(model, { activitySource, mappingSource, activities, links });
  const sheetId = "sheet-g721-activity-map";
  const p = (text: string, bold = false) => ({ runs: [{ text, bold }] });

  const activityRows = report.activities.flatMap((item) =>
    item.links.length === 0
      ? [`${item.label} | ${item.kind.toUpperCase()} | — (non-geometric) | — | No geometry required`]
      : item.links.map((link) => {
          const basis = link.purpose === "context" ? "Context reference" : `${link.quantityRefs.length} live QTO refs`;
          return `${item.label} | ${item.kind.toUpperCase()} | ${link.stageId} | ${STAGE_WINDOW[link.stageId] ?? "Planned"} | ${basis}`;
        }),
  );

  const stageRows = report.stages.flatMap((stage) => {
    if (stage.status !== "found") return [`${stage.stageId} | Unavailable | 0 | —`];
    const topBreakdown = stage.quantities
      .slice(0, 3)
      .map((ref) => `${ref.groupLabel}: ${ref.amount.value} ${ref.amount.unit}`)
      .join("; ");
    return [`${stage.stageId} | ${stage.name} | ${stage.visibleMemberCount} elements | ${topBreakdown || "—"}`];
  });

  return [
    // Two live graphical 4D sequencing viewports across the top half of Arch D sheet G-721
    {
      type: "create_view",
      viewId: "view-4d-phase1",
      name: "4D Sequencing — Phase 1 (Site Clearing & Building A)",
      viewType: "floor_plan",
      crop: { min: pt(-48 * FT, -38 * FT), max: pt(96 * FT, 66 * FT) },
      props: { level: "Level 1", scale: 192, cutHeightMm: 1400, discipline: "architecture" },
    },
    {
      type: "create_view",
      viewId: "view-4d-phase2",
      name: "4D Sequencing — Phase 2 (Building B Data Center & Yard)",
      viewType: "floor_plan",
      crop: { min: pt(104 * FT, -14 * FT), max: pt(244 * FT, 98 * FT) },
      props: { level: "Level 1", scale: 192, cutHeightMm: 3400, discipline: "architecture" },
    },
    { type: "create_sheet", sheetId, number: "G-721", name: "CAMPUS 4D SEQUENCING & CONSTRUCTION STAGE MAP", discipline: "general", group: "Coordination", sortOrder: 721 },
    { type: "place_viewport", viewportId: "vp-4d-phase1", sheetId, viewId: "view-4d-phase1", center: { x: 215, y: 175 } },
    { type: "place_viewport", viewportId: "vp-4d-phase2", sheetId, viewId: "view-4d-phase2", center: { x: 565, y: 175 } },

    // Bordered, header-filled structured 4D Master Schedule & Staged QTO tables across the lower half
    {
      type: "create_text_note",
      itemId: "note-g721-activity-map",
      ownerId: sheetId,
      at: { x: 45, y: 300 },
      width: 680,
      textSize: 2.5,
      paragraphs: [
        p("CAMPUS 4D CONSTRUCTION SCHEDULE & NATIVE MODEL STAGE MAP", true),
        p("Schedule Activity | Type | Linked Model Stage | Planned Window | Quantity Basis"),
        ...activityRows.map((row) => p(row)),
        p("Section: Native Model Stage Quantity Breakdown (Shared References — Never Double-Counted)"),
        p("Stage ID | Stage Name | Members | Key Staged Element Quantities"),
        ...stageRows.map((row) => p(row)),
        p(`INFO: Pinned schedule ${report.sources.activities.id} (${report.sources.activities.revision}) + links (${report.sources.links.revision}) evaluated against model r${report.model.revision}. Use Manage -> Construction stages to inspect or assign elements interactively.`),
      ],
    },
  ];
}
