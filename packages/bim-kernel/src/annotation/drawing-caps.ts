// SPDX-License-Identifier: Apache-2.0
/**
 * What a drawing prints in capitals, and what it can't. Two things keep the
 * case they were typed in:
 *
 * - Greek letters and the micro sign, which are symbols on a drawing (and the
 *   PDF's standard fonts have no capital for the micro sign).
 * - Unit symbols and abbreviations, metric and imperial: mm, kPa, ft, in., lb.
 *   The case can be part of the quantity (30 mA is not 30 MA), and one rule for
 *   all of them is one a reader can learn.
 *
 * Units spelled out (feet, inches) are words, so they print in capitals.
 * Nothing here guesses at a unit typed in the wrong case.
 */

import { unitSymbolRanges } from "@permitzip/bim-units";
export { unitSymbolRanges };

/** Each character of `text` (by code point) as a drawing prints it. One can print as two: `ß` is `SS`. */
export function drawnCharacters(text: string): string[] {
  const units = unitSymbolRanges(text);
  const out: string[] = [];
  let at = 0;
  let k = 0;
  for (const ch of text) {
    while ((units[k]?.[1] ?? Infinity) <= at) k++;
    out.push(at >= (units[k]?.[0] ?? Infinity) ? ch : ch.toUpperCase());
    at += ch.length;
  }
  return out;
}

/**
 * Text as a drawing prints it: in capitals, except the symbols above. The model
 * keeps the words as they were typed. The writers (SVG, PDF, CAD) change them
 * as they draw, and every width measurement (`textWidth`,
 * `estimateTextWidthMm`) measures what prints, so wrapping, fitting and label
 * spacing match it. Doing it twice changes nothing.
 */
export function drawingCaps(text: string): string {
  return drawnCharacters(text).join("");
}

/**
 * Drawing layout is synchronous, like the kernel's pack scope. Deep calls to
 * shared metrics see the same choice as their parent sheet. Writers that await
 * receive the choice on the finished scene instead of keeping this scope open.
 * Outside a scope, such as sizing a schedule before it is placed, text is
 * measured in capitals, because that is how a project prints unless it says not to.
 */
let capitals = true;
export function withDrawingCapitals<T>(enabled: boolean, layout: () => T): T {
  const previous = capitals;
  capitals = enabled;
  try {
    const result = layout();
    if (result && typeof result === "object" && "then" in result && typeof result.then === "function") throw new Error("Drawing layout must be synchronous");
    return result;
  } finally {
    capitals = previous;
  }
}

export const measuringCapitals = (): boolean => capitals;
export const drawingText = (text: string): string => capitals ? drawingCaps(text) : text;
export const layoutCharacters = (text: string): readonly string[] => capitals ? drawnCharacters(text) : [...text];
