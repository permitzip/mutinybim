// SPDX-License-Identifier: Apache-2.0
/**
 * Greek letters and the micro sign keep their case: on a drawing they are
 * symbols. Capitalizing them changes what they say (`µm` would read `MM`), and
 * the PDF's standard fonts have no capital for the micro sign.
 */
const LETTERS = /[^\u00b5\u0370-\u03ff\u1f00-\u1fff]+/g;

/**
 * Text as a drawing prints it: in capitals. The model keeps the words as they
 * were typed. The writers (SVG, PDF, CAD) change them as they draw, and every
 * width measurement (`textWidth`, `estimateTextWidthMm`) measures the
 * capitals, so wrapping, fitting and label spacing match what prints.
 */
export function drawingCaps(text: string): string {
  return text.replace(LETTERS, (letters) => letters.toUpperCase());
}
