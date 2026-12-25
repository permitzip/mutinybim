// SPDX-License-Identifier: Apache-2.0
import { lengthText, unitSystemOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import { reviewPlantSpread, SITE_LAYOUT_CLASS } from "@permitzip/bim-pack-civil";

/** C-104: which mature spreads overlap or cross the parcel line, read from the plants as `civil.plantSpread` reads them. */
export function showcasePlantSpreadNote(model: ModelState): Command {
  // The plants this sheet schedules.
  const plantIds = Object.values(model.elements).flatMap((el) => (el.kind === "part" && el.classId === SITE_LAYOUT_CLASS.plant ? [el.id] : []));
  const review = reviewPlantSpread(model, { plantIds });
  if ("refused" in review) throw new Error(`Showcase: ${review.refused}`);
  const text = (mm: number): string => lengthText(mm, unitSystemOf(model));
  const nameOf = (id: string): string => review.assessed.find((p) => p.plantId === id)?.mark ?? id;
  const [widest] = review.overlaps;
  const [farthest] = review.boundary.crossings;
  const lines = [
    `${review.assessed.length} plants have one stored spread each. ${review.overlaps.length} pairs overlap${widest ? `, most at ${nameOf(widest.a)} and ${nameOf(widest.b)}: ${text(widest.overlapMm)}` : ""}.`,
    `${review.boundary.crossings.length} reach over the parcel line${farthest ? `, most at ${nameOf(farthest.plantId)}: ${text(farthest.beyondMm)}` : ""}.`,
    `${review.unassessed.length} not assessed: one symbol stands for several plants. An overlap is information, not a violation. Script: civil.plantSpread.`,
  ];
  return {
    type: "create_text_note", itemId: "note-c104-plant-spread", ownerId: "sheet-c104", at: { x: 45, y: 465 }, width: 350, textSize: 3,
    paragraphs: [{ runs: [{ text: "MATURE SPREAD", bold: true }] }, ...lines.map((line) => ({ runs: [{ text: line }] }))],
  };
}
