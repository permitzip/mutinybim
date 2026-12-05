import type { Command } from "@permitzip/bim-kernel";

/** A deliberately unissued sheet for the local drawing-pair and milestone workflow. */
export const SHOWCASE_COORDINATION_SHEET = "Q-208";

export function showcaseCoordinationPlate(): readonly Command[] {
  return [
    { type: "create_sheet", sheetId: "sheet-q208-cad", number: SHOWCASE_COORDINATION_SHEET, name: "DRAWING COORDINATION REVIEW",
      discipline: "general", group: "Coordination", sortOrder: 808 },
    { type: "create_text_note", itemId: "note-q208-cad", ownerId: "sheet-q208-cad", at: { x: 41, y: 52 }, width: 625,
      paragraphs: [
        { runs: [{ text: "DRAWING COORDINATION · REVIEW COPY", bold: true }] },
        { runs: [{ text: "This synthetic Showcase plate is not an issued package. The design author's drawings stay authoritative." }] },
        { runs: [{ text: "1. On a level plan, open Spaces → Add drawing. Review the matching DXF and PDF, declared reference files, and common control points. Save a revised pair for review without placing it." }] },
        { runs: [{ text: "2. Review drawing R02 against R01. The coordination register keeps locations and owners, marks affected inputs stale, and lists only current accepted openings." }] },
        { runs: [{ text: "3. Prepare the selected sheet and cited revisions as a local handoff. Compare the exact receipt and then approve or decline. Keep competing signed claims visible in the clarification ledger." }] },
        { runs: [{ text: "4. Under Manage → Coordination playback, open the pinned native snapshots. Review the current and prior milestones in the common frame. A planned finish never implies a site observation." }] },
      ],
    },
    { type: "add_question", questions: [{ questionId: "showcase-drawing-coordination-question", text: "Are the current source, structural and services reviews all pinned to the same opening location?",
      askOf: "Coordination reviewer", anchor: { elementIds: ["w-l1-core"] } }] },
  ];
}
