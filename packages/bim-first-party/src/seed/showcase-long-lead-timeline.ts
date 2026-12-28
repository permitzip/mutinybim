// SPDX-License-Identifier: Apache-2.0
import { longLeadTimeline, longLeadTimelineScheduleDefinition, type Command, type ModelState } from "@permitzip/bim-kernel";
import { BILL_OF_MATERIALS_FAMILIES, BILL_OF_MATERIALS_LONG_LEAD_WEEKS } from "./showcase-bill-of-materials";

export const LONG_LEAD_TIMELINE_SHEET = "sheet-e154";
export const LONG_LEAD_TIMELINE_VIEW = "view-e154-long-lead-timeline";

/**
 * E-154: the Building B long-lead timeline (#2285, second step). It reads
 * the lead times E-153 stored on the equipment types and the 4D stage the
 * data hall equipment is assigned to (Phase 2B), and prints a live schedule
 * of the long-lead types with the stage's planned start (NEED BY) and that
 * date less the lead time (ORDER BY). The note's dates come from the same
 * read a script gets (`schedule.longLeadTimeline`). Run after E-153.
 */
export function showcaseLongLeadTimeline(model: ModelState): readonly Command[] {
  const timeline = longLeadTimeline(model.elements, { longLeadOverWeeks: BILL_OF_MATERIALS_LONG_LEAD_WEEKS, families: BILL_OF_MATERIALS_FAMILIES });
  const dated = timeline.rows.filter((r) => r.orderBy !== null);
  const first = dated[0];
  if (!first || dated.length !== 2 || dated.length !== timeline.rows.length) throw new Error(`showcase: E-154 expects two dated long-lead types, read ${dated.length} of ${timeline.rows.length}`);
  const definition = longLeadTimelineScheduleDefinition({
    name: "BUILDING B — LONG-LEAD ORDER-BY DATES BY 4D STAGE",
    longLeadOverWeeks: BILL_OF_MATERIALS_LONG_LEAD_WEEKS,
    families: BILL_OF_MATERIALS_FAMILIES,
  });
  return [
    { type: "create_view", viewId: LONG_LEAD_TIMELINE_VIEW, name: definition.name, viewType: "schedule", props: { discipline: "electrical", scheduleV2: definition } },
    { type: "create_sheet", sheetId: LONG_LEAD_TIMELINE_SHEET, number: "E-154", name: "BUILDING B — LONG-LEAD TIMELINE", discipline: "electrical", group: "Electrical", sortOrder: 354 },
    { type: "place_viewport", viewportId: "vp-e154-long-lead-timeline", sheetId: LONG_LEAD_TIMELINE_SHEET, viewId: LONG_LEAD_TIMELINE_VIEW, center: { x: 405, y: 260 } },
    {
      type: "create_text_note",
      itemId: "note-e154-long-lead-timeline",
      ownerId: LONG_LEAD_TIMELINE_SHEET,
      at: { x: 41, y: 58 },
      width: 680,
      paragraphs: [
        { runs: [{ text: "BUILDING B — LONG-LEAD TIMELINE AGAINST THE 4D STAGES", bold: true }] },
        { runs: [{ text: `Each type with a lead time over ${BILL_OF_MATERIALS_LONG_LEAD_WEEKS} weeks (stored on E-153 with its source) against the 4D stage that first needs it. NEED BY is that stage's planned start; ORDER BY is NEED BY less the lead time.` }] },
        { runs: [{ text: `First to order: ${first.label.split(":")[0]} by ${first.orderBy} (${first.leadTime.weeks} weeks before ${first.stage?.name ?? "its stage"} starts ${first.needBy}). Dates follow the stage and the lead time; none is typed in. Quotes are synthetic demo references.` }] },
      ],
    },
  ];
}
