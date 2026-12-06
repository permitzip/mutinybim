// SPDX-License-Identifier: Apache-2.0
import { PDFDocument } from "pdf-lib";

export const pdfPointsToMm = (points: number): number => points * 25.4 / 72;

/** The actual media box, not the visible crop. Orientation comes from the effective PDF.js page viewport. */
export async function receivedMediaBox(bytes: Uint8Array, page: number, userUnit: number, rotation: number) {
  const pdf = await PDFDocument.load(bytes);
  const actual = pdf.getPage(page - 1).getMediaBox();
  const turn = rotation % 180 !== 0;
  return {
    widthMm: pdfPointsToMm((turn ? actual.height : actual.width) * userUnit),
    heightMm: pdfPointsToMm((turn ? actual.width : actual.height) * userUnit),
  };
}
