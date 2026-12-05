// SPDX-License-Identifier: Apache-2.0
import { constructionStages, sha256HexOf, stageMembersOf, type Command, type ModelState } from "@permitzip/bim-kernel";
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

function dayMs(iso: string): number {
  return Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
}

function buildGanttVectorCommands(model: ModelState, sheetId: string): Command[] {
  const stages = constructionStages(model.elements);
  const members = stageMembersOf(model.elements);

  // Sheet paper mm coordinates (lower-right quadrant of Arch D G-721, clear of left table)
  const gx0 = 385;
  const gx1 = 762;
  const labelW = 108;
  const plotX0 = gx0 + labelW;
  const plotX1 = gx1 - 6;
  const gy0 = 300;
  const headerH = 18;
  const rowH = 26;

  const tMin = dayMs("2026-04-01");
  const tMax = dayMs("2027-03-01");
  const xAt = (iso: string) => {
    const frac = Math.max(0, Math.min(1, (dayMs(iso) - tMin) / (tMax - tMin)));
    return Math.round((plotX0 + frac * (plotX1 - plotX0)) * 10) / 10;
  };

  type GanttRow =
    | { readonly kind: "bar"; readonly id: string; readonly label: string; readonly sub: string; readonly start: string; readonly finish: string; readonly pattern: "solid" | "diagonal" | "crosshatch"; readonly grey: number }
    | { readonly kind: "milestone"; readonly id: string; readonly label: string; readonly sub: string; readonly date: string };

  const stageById = new Map<string, (typeof stages)[number]>(stages.map((s) => [String(s.id), s]));
  const stBar = (id: string, shortLabel: string, fallbackStart: string, fallbackFinish: string, pattern: "solid" | "diagonal" | "crosshatch", grey: number): GanttRow => {
    const s = stageById.get(id);
    const start = s?.stage.plannedStart ?? fallbackStart;
    const finish = s?.stage.plannedFinish ?? fallbackFinish;
    const count = members.byStage.get(id)?.size ?? 0;
    const days = Math.max(1, Math.round((dayMs(finish) - dayMs(start)) / 86_400_000));
    return { kind: "bar", id, label: shortLabel, sub: `${count} elements · ${days}d`, start, finish, pattern, grey };
  };

  const rows: readonly GanttRow[] = [
    stBar("esc-stage-1", "1. Site E&SC Clearing", "2026-04-01", "2026-06-15", "solid", 0.72),
    stBar("esc-stage-2", "2. Site E&SC Stabilization", "2026-06-16", "2026-09-30", "solid", 0.58),
    { kind: "bar", id: "procure-mep", label: "3. Procure 2N Gear/Chillers", sub: "Long-lead procurement", start: "2026-07-01", finish: "2026-11-30", pattern: "diagonal", grey: 0.45 },
    stBar("stage-campus-b-shell", "4. Bldg B Shell & Framing", "2026-10-01", "2026-12-15", "solid", 0.35),
    { kind: "milestone", id: "ms-struct", label: "5. Structural Milestone Draw", sub: "2026-12-15 milestone", date: "2026-12-15" },
    stBar("stage-campus-b-mep", "6. Bldg B 2N MEP & Cooling", "2026-12-16", "2027-02-15", "solid", 0.18),
  ];

  const gy1 = gy0 + headerH + rows.length * rowH + 14;
  const cmds: Command[] = [
    // Outer chart border & header banner
    { type: "add_drawing_item", itemId: "gantt-frame", ownerId: sheetId, shape: "rect", points: [{ x: gx0, y: gy0 }, { x: gx1, y: gy1 }], lineStyle: { weight: "medium" } },
    {
      type: "add_drawing_item",
      itemId: "gantt-header-bg",
      ownerId: sheetId,
      shape: "region",
      points: [{ x: gx0, y: gy0 }, { x: gx1, y: gy0 }, { x: gx1, y: gy0 + headerH }, { x: gx0, y: gy0 + headerH }],
      fill: { pattern: "solid", grey: 0.9, tone: "halftone" },
    },
    { type: "add_drawing_item", itemId: "gantt-header-rule", ownerId: sheetId, shape: "line", points: [{ x: gx0, y: gy0 + headerH }, { x: gx1, y: gy0 + headerH }], lineStyle: { weight: "medium" } },
    { type: "add_drawing_item", itemId: "gantt-label-div", ownerId: sheetId, shape: "line", points: [{ x: plotX0, y: gy0 + 8 }, { x: plotX0, y: gy1 }], lineStyle: { weight: "thin" } },
    { type: "add_drawing_item", itemId: "gantt-title", ownerId: sheetId, shape: "text", points: [{ x: gx0 + 4, y: gy0 + 6 }], text: "4D CONSTRUCTION GANTT TIMELINE (APR 2026 – FEB 2027)", textSize: 2.8 },
  ];

  // Vertical month gridlines & ticks
  const months = [
    ["2026-04-01", "APR"], ["2026-05-01", "MAY"], ["2026-06-01", "JUN"], ["2026-07-01", "JUL"],
    ["2026-08-01", "AUG"], ["2026-09-01", "SEP"], ["2026-10-01", "OCT"], ["2026-11-01", "NOV"],
    ["2026-12-01", "DEC"], ["2027-01-01", "JAN"], ["2027-02-01", "FEB"],
  ] as const;
  for (const [iso, lbl] of months) {
    const mx = xAt(iso);
    cmds.push(
      { type: "add_drawing_item", itemId: `gantt-mgrid-${lbl}`, ownerId: sheetId, shape: "line", points: [{ x: mx, y: gy0 + headerH }, { x: mx, y: gy1 - 12 }], lineStyle: { weight: "thin", pattern: "dashed" } },
      { type: "add_drawing_item", itemId: `gantt-mlbl-${lbl}`, ownerId: sheetId, shape: "text", points: [{ x: mx + 1.5, y: gy0 + 15 }], text: lbl, textSize: 2.0 },
    );
  }

  // Swimlane rows & Gantt bars
  rows.forEach((row, idx) => {
    const ry0 = gy0 + headerH + idx * rowH;
    const ryMid = ry0 + rowH / 2;
    const ry1 = ry0 + rowH;
    cmds.push(
      { type: "add_drawing_item", itemId: `gantt-rowrule-${idx}`, ownerId: sheetId, shape: "line", points: [{ x: gx0, y: ry1 }, { x: gx1, y: ry1 }], lineStyle: { weight: "thin" } },
      { type: "add_drawing_item", itemId: `gantt-lbl-${row.id}`, ownerId: sheetId, shape: "text", points: [{ x: gx0 + 3, y: ry0 + 10 }], text: row.label, textSize: 2.2 },
      { type: "add_drawing_item", itemId: `gantt-sub-${row.id}`, ownerId: sheetId, shape: "text", points: [{ x: gx0 + 3, y: ry0 + 18 }], text: row.sub, textSize: 1.8 },
    );

    if (row.kind === "bar") {
      const bx0 = xAt(row.start);
      const bx1 = Math.max(bx0 + 6, xAt(row.finish));
      const by0 = ryMid - 5.5;
      const by1 = ryMid + 5.5;
      cmds.push(
        {
          type: "add_drawing_item",
          itemId: `gantt-bar-${row.id}`,
          ownerId: sheetId,
          shape: "region",
          points: [{ x: bx0, y: by0 }, { x: bx1, y: by0 }, { x: bx1, y: by1 }, { x: bx0, y: by1 }],
          fill: { pattern: row.pattern, grey: row.grey, spacingMm: 1.8, tone: "ink" },
          lineStyle: { weight: "medium" },
        },
        {
          type: "add_drawing_item",
          itemId: `gantt-bar-dates-${row.id}`,
          ownerId: sheetId,
          shape: "text",
          points: [{ x: bx0 + 1.5, y: by1 + 4.5 }],
          text: `${row.start.slice(5)}..${row.finish.slice(5)}`,
          textSize: 1.7,
        },
      );
    } else {
      const mx = xAt(row.date);
      const r = 4.5;
      cmds.push(
        {
          type: "add_drawing_item",
          itemId: `gantt-ms-${row.id}`,
          ownerId: sheetId,
          shape: "region",
          points: [{ x: mx, y: ryMid - r }, { x: mx + r, y: ryMid }, { x: mx, y: ryMid + r }, { x: mx - r, y: ryMid }],
          fill: { pattern: "solid", grey: 0.1, tone: "ink" },
          lineStyle: { weight: "medium" },
        },
        {
          type: "add_drawing_item",
          itemId: `gantt-ms-lbl-${row.id}`,
          ownerId: sheetId,
          shape: "text",
          points: [{ x: mx + 6.5, y: ryMid + 1.5 }],
          text: row.date,
          textSize: 1.9,
        },
      );
    }
  });

  cmds.push({
    type: "add_drawing_item",
    itemId: "gantt-legend",
    ownerId: sheetId,
    shape: "text",
    points: [{ x: gx0 + 4, y: gy1 - 4 }],
    text: "LEGEND: Solid Bars = Native Model 4D Construction Stages   |   Hatched = Procurement Lead Time   |   Diamond = Payment Milestone",
    textSize: 1.8,
  });

  return cmds;
}

/**
 * Sheet G-721: Campus 4D Construction Sequencing Plan, Staged QTO Table & Vector Gantt Timeline.
 */
export function activityMapShowcaseCommands(model: ModelState): readonly Command[] {
  const report = mapConstructionActivities(model, { activitySource, mappingSource, activities, links });
  const stageWindow = new Map<string, string>(constructionStages(model.elements).map((s) => [String(s.id), `${s.stage.plannedStart ?? "TBD"} -> ${s.stage.plannedFinish ?? "TBD"}`]));
  const sheetId = "sheet-g721-activity-map";
  const p = (text: string, bold = false) => ({ runs: [{ text, bold }] });

  const activityRows = report.activities.flatMap((item) =>
    item.links.length === 0
      ? [`${item.label} | ${item.kind.toUpperCase()} | — | — | Non-geometric`]
      : item.links.map((link) => {
          const basis = link.purpose === "context" ? "Context" : `${link.quantityRefs.length} live QTO refs`;
          return `${item.label} | ${item.kind.toUpperCase()} | ${link.stageId} | ${stageWindow.get(link.stageId) ?? "Planned"} | ${basis}`;
        }),
  );

  const stageRows = report.stages.flatMap((stage) => {
    if (stage.status !== "found") return [`${stage.stageId} | Unavailable | 0 | —`];
    const topBreakdown = stage.quantities
      .slice(0, 2)
      .map((ref) => `${ref.groupLabel}: ${ref.amount.value} ${ref.amount.unit}`)
      .join("; ");
    return [`${stage.stageId} | ${stage.name} | ${stage.visibleMemberCount} els | ${topBreakdown || "—"}`];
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
    { type: "create_sheet", sheetId, number: "G-721", name: "CAMPUS 4D SEQUENCING & GANTT SCHEDULE", discipline: "general", group: "Coordination", sortOrder: 721 },
    { type: "place_viewport", viewportId: "vp-4d-phase1", sheetId, viewId: "view-4d-phase1", center: { x: 215, y: 175 } },
    { type: "place_viewport", viewportId: "vp-4d-phase2", sheetId, viewId: "view-4d-phase2", center: { x: 565, y: 175 } },

    // Left lower half: structured 4D Master Schedule & Staged QTO tables
    {
      type: "create_text_note",
      itemId: "note-g721-activity-map",
      ownerId: sheetId,
      at: { x: 40, y: 300 },
      width: 332,
      textSize: 2.1,
      paragraphs: [
        p("CAMPUS 4D SCHEDULE & NATIVE MODEL STAGE MAP", true),
        p("Schedule Activity | Type | Linked Stage | Planned Window | Quantity Basis"),
        ...activityRows.map((row) => p(row)),
        p("Section: Native Model Stage Quantity Breakdown"),
        p("Stage ID | Stage Name | Members | Key Staged Quantities"),
        ...stageRows.map((row) => p(row)),
        p(`INFO: Open Manage -> Construction stages in the editor for the interactive 4D Gantt timeline and phase linkage.`),
      ],
    },

    // Right lower half: native vector 4D Gantt Bar Chart!
    ...buildGanttVectorCommands(model, sheetId),
  ];
}
