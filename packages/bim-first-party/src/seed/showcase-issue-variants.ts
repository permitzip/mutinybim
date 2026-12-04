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
    { id: "owner", name: "Owner review", projectLabel: "Sample building", monochrome: false, sheets: [
      { sheetId: planSheet, number: "G-903", title: "Owner plan review",
        views: [{ viewportId, title: "Selected walls", wallIds: [common, extra] }], noteIds: [commonNote, extraNote] },
      { sheetId: appendix, number: "G-904", title: "Owner appendix", views: [], noteIds: [appendixNote] },
    ] },
    { id: "submission", name: "Submission review", projectLabel: "Sample building", monochrome: true, sheets: [
      { sheetId: planSheet, number: "G-903", title: "Submission plan review",
        views: [{ viewportId, title: "Selected walls", wallIds: [common] }], noteIds: [commonNote] },
    ] },
  ];
}

const note = (itemId: string, ownerId: string, y: number, words: string): Command => ({
  type: "create_text_note", itemId, ownerId, at: { x: 32, y }, width: 310, textSize: 4.7, paragraphs: [{ runs: [{ text: words }] }],
});

export const SHOWCASE_ISSUE_VARIANT_COMMANDS: readonly Command[] = [
  { type: "create_view", viewId: "view-g903-variant-source", name: "Shared source floor plan", viewType: "floor_plan",
    crop: { min: { x: -1100, y: -1100 }, max: { x: 7100, y: 6800 } }, props: { level: "Level 1", scale: 64, discipline: "architecture" } },
  { type: "create_sheet", sheetId: planSheet, number: "G-903", name: "Variant review source", discipline: "general", group: "General",
    sortOrder: 903, titleBlock: "ansi_b_mutinybim" },
  { type: "place_viewport", viewportId, sheetId: planSheet, viewId: "view-g903-variant-source", center: { x: 160, y: 137 } },
  note(commonNote, planSheet, 31, "COMMON SYNTHETIC NOTE — include in both variants."),
  note(extraNote, planSheet, 44, "OWNER-ONLY SYNTHETIC NOTE — omit from submission."),
  note("note-g903-guide", planSheet, 219, "Review source only. The owner chooses two walls and this plan plus the appendix. The submission chooses one wall and only this plan. Both use the same frozen source."),
  { type: "create_sheet", sheetId: appendix, number: "G-904", name: "Variant owner appendix source", discipline: "general", group: "General",
    sortOrder: 904, titleBlock: "ansi_b_mutinybim" },
  note(appendixNote, appendix, 38, "SYNTHETIC OWNER APPENDIX — an extra owner page, not part of submission."),
  note("note-g904-guide", appendix, 224, "This is preflight material, not an issue or signature."),
];
