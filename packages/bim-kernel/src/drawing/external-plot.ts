// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";

/** Physical points are in millimetres. Title-block bounds are normalized from the visible page's top left. */
export interface PlotPaperMm { readonly widthMm: number; readonly heightMm: number }
export interface PlotPointMm { readonly xMm: number; readonly yMm: number }
export interface PlotBox { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

const mm = z.number().positive().max(1e9);
const text = z.string().trim().min(1).max(160);
const paper = z.object({ widthMm: mm.max(10000), heightMm: mm.max(10000) }).strict();
const fraction = z.number().min(0).max(1);
const region = z.object({ left: fraction, top: fraction, right: fraction, bottom: fraction }).strict().refine(
  (b) => b.left < b.right && b.top < b.bottom, "Select a nonempty title-block region.",
);

export const externalPlotExpectationSchema = z.object({
  page: z.number().int().min(1).max(256),
  paper,
  paperToleranceMm: mm.max(10),
  sheetNumber: text,
  titleBlock: z.object({ region, numberText: text, titleText: text, revisionText: text }).strict(),
  /** Explicit drawing-space distance and exact two text anchors on the plotted control marks. */
  scale: z.object({ denominator: mm.max(100000), modelDistanceMm: mm, firstLabel: text, secondLabel: text, toleranceMm: mm.max(5) }).strict(),
}).strict().refine(({ scale }) => scale.modelDistanceMm / scale.denominator >= 5 && scale.firstLabel !== scale.secondLabel,
  "Choose distinct scale controls with an expected plotted span of at least 5 mm.");

export type ExternalPlotExpectation = z.infer<typeof externalPlotExpectationSchema>;

export interface ExternalPlotEvidence {
  readonly page: number;
  readonly visiblePaper: PlotPaperMm;
  readonly mediaPaper: PlotPaperMm;
  /** These are presence checks over the selected region, not title text copied from the rest of the PDF. */
  readonly titleBlock: { readonly number: boolean; readonly title: boolean; readonly revision: boolean };
  /** Null means an anchor was missing or ambiguous. Do not equate it with an observed zero length. */
  readonly scaleAnchors: readonly [PlotPointMm, PlotPointMm] | null;
}

type PlotIssue = "wrong_page" | "paper_size" | "visible_size" | "title_block" | "scale_unobserved" | "wrong_scale";

function validPaper(p: PlotPaperMm): boolean {
  return [p.widthMm, p.heightMm].every((n) => Number.isFinite(n) && n > 0);
}

function samePaper(expected: PlotPaperMm, observed: PlotPaperMm, toler: number): boolean {
  return validPaper(observed) && Math.abs(expected.widthMm - observed.widthMm) <= toler &&
    Math.abs(expected.heightMm - observed.heightMm) <= toler;
}

function measuredDistance(points: ExternalPlotEvidence["scaleAnchors"], sheet: PlotPaperMm): number | null {
  if (!points || !validPaper(sheet) || points.length !== 2 || !points.every(({ xMm, yMm }) => Number.isFinite(xMm) &&
    Number.isFinite(yMm) && xMm >= 0 && xMm <= sheet.widthMm && yMm >= 0 && yMm <= sheet.heightMm)) return null;
  const [a, b] = points;
  return Math.hypot(a.xMm - b.xMm, a.yMm - b.yMm);
}

/** Compare supplied measurements. Only the local parser can attest they were actually observed on particular bytes. */
export function assessExternalPlot(expected: ExternalPlotExpectation, observed: ExternalPlotEvidence) {
  const reviewed = externalPlotExpectationSchema.parse(expected);
  const issues: PlotIssue[] = [];
  if (observed.page !== reviewed.page) issues.push("wrong_page");
  if (!samePaper(reviewed.paper, observed.mediaPaper, reviewed.paperToleranceMm)) issues.push("paper_size");
  if (!samePaper(reviewed.paper, observed.visiblePaper, reviewed.paperToleranceMm)) issues.push("visible_size");
  if (observed.titleBlock.number !== true || observed.titleBlock.title !== true || observed.titleBlock.revision !== true) issues.push("title_block");
  const expectedSpanMm = reviewed.scale.modelDistanceMm / reviewed.scale.denominator;
  const measuredSpanMm = measuredDistance(observed.scaleAnchors, observed.visiblePaper);
  if (measuredSpanMm === null) issues.push("scale_unobserved");
  else if (measuredSpanMm <= 0 || Math.abs(measuredSpanMm - expectedSpanMm) > reviewed.scale.toleranceMm) issues.push("wrong_scale");
  return { status: issues.length ? "needs_review" as const : "matches_selected_controls" as const, issues, expectedSpanMm, measuredSpanMm };
}
