import type { Command } from "@permitzip/bim-kernel";

/** Unissued guidance for exercising the actual action receipt over the Showcase MCP route. */
export function actionReviewShowcaseCommands(): readonly Command[] {
  const sheetId = "sheet-g706-action-review";
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  return [
    { type: "create_sheet", sheetId, number: "G-706", name: "SCRIPT ACTION REVIEW", discipline: "general", group: "Coordination", sortOrder: 706 },
    { type: "create_text_note", itemId: "note-g706-action-review", ownerId: sheetId, at: { x: 90, y: 112 }, width: 445, textSize: 4, paragraphs: [
      paragraph("SCRIPT ACTION REVIEW / SYNTHETIC AND NOT ISSUED", true),
      paragraph("1. Fetch the action-receipt-review script and run it against this Showcase model."),
      paragraph("2. Preview its model changes. Check the revision and declared reads in the action receipt."),
      paragraph("3. The IFC export is excluded. No file is written and no model revision changes while previewing."),
      paragraph("4. Apply the unchanged preview through the ordinary approval gate. The saved receipt identifies observed writes."),
      paragraph("5. If any reviewed input moved, preview again. A blocked or unconfirmed write is not marked applied."),
    ] },
  ];
}
