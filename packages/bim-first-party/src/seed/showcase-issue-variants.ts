// SPDX-License-Identifier: Apache-2.0
import type { Command, IssueVariantSelection } from "@permitzip/bim-kernel";

const planSheet = "sheet-g903-variant-source";
const appendix = "sheet-g904-variant-appendix";
const viewportId = "vp-g903-variant-source";
const common = "w-l1-s-west";
const extra = "w-l1-wet";
const commonNote = "note-g903-shared";
const extraNote = "note-g903-owner";
const appendixNote = "note-g904-owner";

/** The same selected floor plan serves both audiences. This synthetic source has no actual project secrets. */
export function showcaseIssueVariantSelections(): readonly IssueVariantSelection[] {
  return [
    {
      id: "owner",
      name: "Owner review",
      projectLabel: "Sample building",
      monochrome: false,
      sheets: [
        {
          sheetId: planSheet,
          number: "G-903",
          title: "Owner plan review",
          views: [{ viewportId, title: "Selected walls", wallIds: [common, extra] }],
          noteIds: [commonNote, extraNote],
        },
        { sheetId: appendix, number: "G-904", title: "Owner appendix", views: [], noteIds: [appendixNote] },
      ],
    },
    {
      id: "submission",
      name: "Submission review",
      projectLabel: "Sample building",
      monochrome: true,
      sheets: [
        {
          sheetId: planSheet,
          number: "G-903",
          title: "Submission plan review",
          views: [{ viewportId, title: "Selected walls", wallIds: [common] }],
          noteIds: [commonNote],
        },
      ],
    },
  ];
}

const note = (itemId: string, ownerId: string, y: number, words: string, textSize = 3.5): Command => ({
  type: "create_text_note",
  itemId,
  ownerId,
  at: { x: 22, y },
  width: 314,
  textSize,
  paragraphs: [{ runs: [{ text: words }] }],
});

export const SHOWCASE_ISSUE_VARIANT_COMMANDS: readonly Command[] = [
  {
    type: "create_view",
    viewId: "view-g903-variant-source",
    name: "Shared source floor plan",
    viewType: "floor_plan",
    crop: { min: { x: -1100, y: -1100 }, max: { x: 7100, y: 6800 } },
    props: { level: "Level 1", scale: 76, discipline: "architecture" },
  },
  {
    type: "create_sheet",
    sheetId: planSheet,
    number: "G-903",
    name: "VARIANT REVIEW SOURCE",
    discipline: "general",
    group: "General",
    sortOrder: 903,
    titleBlock: "ansi_b_mutinybim",
  },
  { type: "place_viewport", viewportId, sheetId: planSheet, viewId: "view-g903-variant-source", center: { x: 175, y: 136 } },
  note(commonNote, planSheet, 16, "COMMON SYNTHETIC NOTE — include in both Owner and Submission variants."),
  note(extraNote, planSheet, 25, "OWNER-ONLY SYNTHETIC NOTE — included in Owner review, omitted from Submission variant."),
  { type: "add_drawing_item", itemId: "g903-top-rule", ownerId: planSheet, shape: "line", points: [{ x: 22, y: 35 }, { x: 336, y: 35 }] },
  { type: "add_drawing_item", itemId: "g903-bot-rule", ownerId: planSheet, shape: "line", points: [{ x: 22, y: 234 }, { x: 336, y: 234 }] },
  note(
    "note-g903-guide",
    planSheet,
    238,
    "Review source only. Owner variant selects 2 walls + both notes + G-904 appendix (color). Submission variant selects 1 wall + common note only (monochrome). Both derive from one frozen snapshot.",
    3.3,
  ),
  {
    type: "create_sheet",
    sheetId: appendix,
    number: "G-904",
    name: "VARIANT OWNER APPENDIX",
    discipline: "general",
    group: "General",
    sortOrder: 904,
    titleBlock: "ansi_b_mutinybim",
  },
  { type: "add_drawing_item", itemId: "g904-frame", ownerId: appendix, shape: "rect", points: [{ x: 22, y: 20 }, { x: 336, y: 190 }] },
  { type: "add_drawing_item", itemId: "g904-hdr-rule", ownerId: appendix, shape: "line", points: [{ x: 22, y: 40 }, { x: 336, y: 40 }] },
  {
    type: "create_text_note",
    itemId: appendixNote,
    ownerId: appendix,
    at: { x: 28, y: 26 },
    width: 302,
    textSize: 3.7,
    paragraphs: [{ runs: [{ text: "SYNTHETIC OWNER APPENDIX — OWNER VARIANT ONLY (OMITTED FROM SUBMISSION)", bold: true }] }],
  },
  {
    type: "create_text_note",
    itemId: "note-g904-details",
    ownerId: appendix,
    at: { x: 28, y: 48 },
    width: 302,
    textSize: 3.6,
    paragraphs: [
      { runs: [{ text: "VARIANT COMPARISON MATRIX (ONE FROZEN SOURCE SNAPSHOT)", bold: true }] },
      { runs: [{ text: "• Owner Review Variant:  ", bold: true }, { text: "Includes G-903 (2 walls, common + owner notes, full color) + G-904 Owner Appendix." }] },
      { runs: [{ text: "• Permit Submission Variant:  ", bold: true }, { text: "Includes G-903 only (1 wall, common note only, monochrome). Excludes G-904 and owner-only notes." }] },
      { runs: [{ text: "• Verification:  ", bold: true }, { text: "Run the issue-variants script or CLI issue-variants command to preview both PDFs from the same immutable snapshot." }] },
    ],
  },
  note("note-g904-guide", appendix, 238, "This is preflight material, not an issue or signature.", 3.5),
];
