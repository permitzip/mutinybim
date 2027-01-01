// SPDX-License-Identifier: Apache-2.0
import { renderCalcBlock } from "../blocks/calc-block";
import { parseStructuredBlockTable, renderStructuredTablePrimitives } from "../drawing/table-blocks";
import type { Command } from "../commands";
import { MAX_VIEW_HIDDEN_ELEMENTS, type TitleBlockType } from "../documents";
import { ISOMETRIC_CORNERS, stagedIsoViewCommands, stagedStepVisibility, type IsometricCorner } from "../drawing/staged-iso";
import { stagedIsoFrame } from "../drawing/staged-iso-frame";
import { sheetDrawingArea } from "../layout/drawing-area";
import type { PackRefusal } from "../packs/points";
import type { ModelState } from "../types";
import { boxAabb, printedBodiesInCrops } from "../view3d";
import { INSTALL_SEQUENCE_SHEET_ID, installSequenceOf, installSequenceSheetOptions, type InstallSequence, type InstallSequenceInput } from "./install-sequence";

export type InstallStepCorner = IsometricCorner;
export interface InstallStepPage {
  readonly number: string;
  readonly sheetId: string;
  readonly blockId: string;
  readonly viewId: string;
  readonly viewportId: string;
  readonly lookFrom: InstallStepCorner;
}

/**
 * A guide shares one frame and one print-geometry scan, even if the pages look
 * from different corners. As on a spool sheet, isolation is a snapshot: new
 * objects added inside the crop later may require updating the view's hides.
 */
export function installStepPageCommands(
  model: ModelState,
  input: InstallSequenceInput,
  pages: readonly InstallStepPage[],
  titleBlock: TitleBlockType = "arch_d_mutinybim",
): { readonly sequence: InstallSequence; readonly scale: number; readonly commands: readonly Command[] } | PackRefusal {
  const options = installSequenceSheetOptions(input);
  if ("refused" in options) return { refused: String(options.refused) };
  if (pages.length !== input.steps.length) return { refused: "Give one page per step." };
  const { min, max } = sheetDrawingArea({ props: { titleBlock } });
  const width = max.x - min.x;
  const height = max.y - min.y;
  if (width < 300 || height < 230) return { refused: `${titleBlock} has too little drawing space. Use ANSI B, ISO A3 or larger.` };
  const compact = width < 420;
  const maxWidthMm = Math.min(280, Math.floor(width * (compact ? 0.46 : 0.42)));
  const x = min.x + maxWidthMm + (compact ? 10 : 18);
  // Leave room for the viewport title and a margin on the right.
  const cell = { x, y: min.y + 6, width: max.x - x - 6, height: height - 32 };
  const sequence = installSequenceOf(model, input);
  const ids = [...new Set(sequence.steps.flatMap((s) => s.elementIds))];
  // Detail views print without a scale bar. Fit the closest whole denominator.
  const frame = stagedIsoFrame(model, ids, cell, { paddingMm: 80, scales: [] });
  if (!frame) return { refused: "No printable 3D frame fits this assembly. Check the step elements and their locations." };
  const [hits = []] = printedBodiesInCrops(model, [boxAabb(frame.cropBox)], "fine");

  const stages = stagedStepVisibility(hits.sort(), sequence.steps.map((s) => s.elementIds));
  const commands: Command[] = [];
  for (const [i, page] of pages.entries()) {
    const step = sequence.steps[i];
    const stage = stages[i];
    if (!step || !stage || !stage.hatched.length) return { refused: `Step ${i + 1} has no printable 3D body. Check its element ids or use installSheet with pictures: false.` };
    if (!ISOMETRIC_CORNERS.includes(page.lookFrom)) return { refused: `Step ${step.number}: lookFrom must be one of ${ISOMETRIC_CORNERS.join(", ")}.` };
    if (Math.max(stage.hidden.length, stage.greyed.length, stage.hatched.length) > MAX_VIEW_HIDDEN_ELEMENTS) {
      return { refused: `Step ${step.number}: this crop exceeds the view limit of ${MAX_VIEW_HIDDEN_ELEMENTS} elements per visibility list. Split the assembly.` };
    }
    const { number, sheetId, blockId, viewId, viewportId, lookFrom } = page;
    const label = `STEP ${step.number} OF ${pages.length}`;
    const textSizeMm = compact ? 2.8 : 3.5;
    const graphics = { maxWidthMm, textSizeMm };
    const at = { x: min.x + 1, y: min.y + 10 };
    const title = `${label} / ${sequence.assembly}`;
    const calc = { template: INSTALL_SEQUENCE_SHEET_ID, options: { ...options, pageStep: step.number } };
    // Measure the same wrapped table the native sheet prints. An overfull page
    // must not drop rows or shrink the type until the instructions are illegible.
    const table = parseStructuredBlockTable(renderCalcBlock(model, calc, undefined).text, title);
    if (!table || renderStructuredTablePrimitives(table, at, { graphics }).heightMm > max.y - at.y) {
      return { refused: `Step ${step.number}: the live table does not fit ${titleBlock}. Use larger paper or shorten this step.` };
    }
    commands.push(
      { type: "create_sheet", sheetId, number, name: `${sequence.assembly} / ${label} / ${step.title}`, titleBlock },
      {
        type: "add_field_block", itemId: blockId, sheetId, at, textSize: textSizeMm,
        block: { template: "Install sequence", title, graphics, calc },
      },
      ...stagedIsoViewCommands({
        ...frame, viewId, viewportId, sheetId, lookFrom,
        name: `${number} step ${step.number}: ${step.title}`.slice(0, 120),
        hiddenElementIds: stage.hidden, halftoneElementIds: stage.greyed, hatchedElementIds: stage.hatched,
      }),
    );
  }
  return { commands, sequence, scale: frame.scale };
}
