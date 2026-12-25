// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";

/**
 * G-930: which of four chosen records an IFC export of the Showcase writes as its own object. A read-only script
 * names them in `documents.exportModel(ctx, { format: "ifc", recordEvidenceIds })` and reads
 * `metadata.record_evidence`: a wall comes back `checked` with its GlobalId, a grid line `unsupported` (it is one axis
 * of the IFC grid), a sheet `not_checked` (sheets are issued as PDFs) and an ID nothing has `not_found`.
 *
 * The table names what the writer says for each one. `ifc-record-evidence-showcase.test.ts` (bim-ifc) exports the
 * Showcase with these IDs and holds the table to the writer's answer.
 */
const SHEET = "sheet-g930-ifc-record-evidence";
const TABLE = "view-g930-ifc-record-evidence";
export const IFC_RECORD_EVIDENCE_SHOWCASE_SHEET = SHEET;

/** The records the sheet checks, in the order the script names them, with the state the writer reports. */
export const IFC_RECORD_EVIDENCE_ROWS = [
  { id: "w-l1-core", what: "Level 1 core wall", state: "checked", means: "Written as its own IFC wall; the file's GlobalId is returned." },
  { id: "grid-a", what: "Grid line A", state: "unsupported", means: "Written as one axis of the IFC grid, not as an object of its own." },
  { id: "sheet-a101", what: "Sheet A-101", state: "not_checked", means: "A drawing, not a built thing: issue sheets as PDFs." },
  { id: "no-such-record", what: "An ID nothing has", state: "not_found", means: "No record the file could hold has this ID." },
] as const;

/** Sheet G-930: the four records, what each is, and what the IFC writer reports for it. */
export function showcaseIfcRecordEvidenceSheet(): Command[] {
  const columns = [
    { key: "id", label: "RECORD ID" },
    { key: "what", label: "RECORD" },
    { key: "state", label: "RECORD_EVIDENCE STATE" },
    { key: "means", label: "WHAT IT MEANS" },
  ];
  const rows = IFC_RECORD_EVIDENCE_ROWS.map((r) => ({ id: r.id, what: r.what, state: r.state, means: r.means }));
  return [
    {
      type: "create_view", viewId: TABLE, name: "IFC record evidence", viewType: "schedule",
      props: {
        discipline: "general",
        scheduleV2: {
          name: "IFC record evidence",
          source: { kind: "static", columns: columns.map((c) => ({ ...c })), rows },
          columns: columns.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.2, emptyText: "—" },
          footerNotes: ["Checked against the IFC writer on the Showcase. Run the ifc-record-evidence example for the GlobalIds."],
        },
      },
    },
    { type: "create_sheet", sheetId: SHEET, number: "G-930", name: "IFC RECORD EVIDENCE", discipline: "general", group: "General", sortOrder: 930, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g930-ifc-record-evidence", ownerId: SHEET, at: { x: 19, y: 21 }, width: 320, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "ASK AN IFC EXPORT WHETHER CHOSEN RECORDS ARE IN THE FILE, AND WITH WHICH GLOBALID.", bold: true }] },
        { runs: [{ text: "A read-only script names 1 to 32 exact record IDs: documents.exportModel(ctx, { format: \"ifc\", recordEvidenceIds: [\"w-l1-core\", \"grid-a\", \"sheet-a101\", \"no-such-record\"] })." }] },
        { runs: [{ text: "The file's metadata.record_evidence has one row per ID, in order. The bytes of the file are the same with or without it. It does not check the IFC schema, geometry, properties or links." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g930-ifc-record-evidence", sheetId: SHEET, viewId: TABLE, center: { x: 160, y: 130 }, title: "none" },
  ];
}
