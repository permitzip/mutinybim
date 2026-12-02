import type { Primitive } from "./sheet";
import type { Vec2 } from "../types";

/**
 * Pure paper-space graphic scale bar helper: emits a crisp alternating
 * black/white two-row checkerboard bar with numeric tick labels scaled
 * accurately to a viewport's model-to-paper ratio.
 */

const FT_MM = 304.8;
const M_MM = 1000;
const BAR_HEIGHT_MM = 2.6;
const TICK_EXT_MM = 1.2;
const DIVISIONS = 4;

const STEP_CANDIDATES = [
  0.25, 0.5, 1, 2, 2.5, 5, 10, 15, 20, 25, 30, 50, 100, 150, 200, 250, 300, 500, 1000, 2000, 2500, 5000,
] as const;

export interface GraphicScaleBarOptions {
  /** Top-left paper-mm anchor of the scale bar body. */
  readonly at: Vec2;
  /** Model units per paper unit (e.g. 600 for 1" = 50', 240 for 1" = 20', 48 for 1/4" = 1'-0"). */
  readonly scale: number;
  /** Unit system for tick labels (default `"imperial"`). */
  readonly unitSystem?: "imperial" | "metric";
  /** Target total bar width in paper mm (default `60`). */
  readonly barWidthMm?: number;
}

function chooseDivisionStep(targetSpanUnits: number): number {
  const targetStep = targetSpanUnits / DIVISIONS;
  let best: number = STEP_CANDIDATES[0];
  let bestScore = Infinity;
  for (const step of STEP_CANDIDATES) {
    const ratio = step / Math.max(1e-9, targetStep);
    // Slight preference for bars that do not greatly exceed the target width.
    const penalty = ratio > 1.2 ? ratio * 1.4 : Math.abs(Math.log(ratio));
    if (penalty < bestScore) {
      bestScore = penalty;
      best = step;
    }
  }
  return best;
}

function formatTickValue(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2)));
}

/**
 * Emit paper-space `Primitive[]` for a graphic scale bar at `opts.at` matching
 * `opts.scale`. Every division's paper length equals `stepModelMm / scale`.
 */
export function drawGraphicScaleBar(opts: GraphicScaleBarOptions): Primitive[] {
  if (!(opts.scale > 0) || !Number.isFinite(opts.scale)) return [];
  const unitSystem = opts.unitSystem ?? "imperial";
  const unitMm = unitSystem === "metric" ? M_MM : FT_MM;
  const unitSuffix = unitSystem === "metric" ? "M" : "FT";
  const targetWidthMm = Math.max(20, opts.barWidthMm ?? 60);

  const targetSpanUnits = (targetWidthMm * opts.scale) / unitMm;
  const stepUnits = chooseDivisionStep(targetSpanUnits);
  const stepPaperMm = (stepUnits * unitMm) / opts.scale;
  const totalPaperMm = stepPaperMm * DIVISIONS;

  const x0 = opts.at.x;
  const y0 = opts.at.y;
  const halfH = BAR_HEIGHT_MM / 2;
  const prims: Primitive[] = [];

  // Alternating black/white two-row checkerboard divisions
  for (let i = 0; i < DIVISIONS; i++) {
    const segX0 = x0 + i * stepPaperMm;
    const segX1 = segX0 + stepPaperMm;
    const topBlack = i % 2 === 0;
    prims.push({
      kind: "fill",
      points: [
        { x: segX0, y: y0 },
        { x: segX1, y: y0 },
        { x: segX1, y: y0 + halfH },
        { x: segX0, y: y0 + halfH },
      ],
      grey: topBlack ? 0 : 1,
    });
    prims.push({
      kind: "fill",
      points: [
        { x: segX0, y: y0 + halfH },
        { x: segX1, y: y0 + halfH },
        { x: segX1, y: y0 + BAR_HEIGHT_MM },
        { x: segX0, y: y0 + BAR_HEIGHT_MM },
      ],
      grey: topBlack ? 1 : 0,
    });
  }

  // Outer border, horizontal centerline, and vertical division lines
  prims.push({ kind: "rect", at: { x: x0, y: y0 }, size: { x: totalPaperMm, y: BAR_HEIGHT_MM }, pen: "thin" });
  prims.push({
    kind: "line",
    a: { x: x0, y: y0 + halfH },
    b: { x: x0 + totalPaperMm, y: y0 + halfH },
    pen: "thin",
  });

  // Ticks and numeric labels above the bar
  for (let i = 0; i <= DIVISIONS; i++) {
    const tx = x0 + i * stepPaperMm;
    if (i > 0 && i < DIVISIONS) {
      prims.push({ kind: "line", a: { x: tx, y: y0 }, b: { x: tx, y: y0 + BAR_HEIGHT_MM }, pen: "thin" });
    }
    prims.push({ kind: "line", a: { x: tx, y: y0 - TICK_EXT_MM }, b: { x: tx, y: y0 }, pen: "thin" });
    const val = i * stepUnits;
    const label = i === DIVISIONS ? `${formatTickValue(val)} ${unitSuffix}` : formatTickValue(val);
    prims.push({
      kind: "text",
      at: { x: tx, y: y0 - TICK_EXT_MM - 0.8 },
      text: label,
      size: 2.0,
      anchor: "middle",
    });
  }

  return prims;
}
