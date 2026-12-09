// SPDX-License-Identifier: Apache-2.0
import { clipPolygonToConvex, decomposePolygonConvex, polygonBounds } from "../drawing/polygon-clip";
import type { Vec2 } from "../types";

export interface RoofUncoveredSpan {
  readonly startMm: number;
  readonly endMm: number;
}

const EPS_MM = 1e-6;

/** Wall stations where no part of its width touches the authored outer roof footprint. */
export function uncoveredRoofSpans(start: Vec2, end: Vec2, widthMm: number, outline: readonly Vec2[]): readonly RoofUncoveredSpan[] {
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length <= EPS_MM) return [];
  const ux = dx / length, uy = dy / length;
  const roof = outline.map(({ x, y }) => {
    const px = x - start.x, py = y - start.y;
    return { x: px * ux + py * uy, y: py * ux - px * uy };
  });
  // Include line contact at the strip edge and retain it when projecting the clipped pieces.
  const half = Math.max(0, widthMm) / 2 + EPS_MM;
  const strip = [{ x: 0, y: -half }, { x: length, y: -half }, { x: length, y: half }, { x: 0, y: half }];
  const covered: RoofUncoveredSpan[] = [];
  for (const piece of decomposePolygonConvex(roof)) {
    const bounds = polygonBounds(clipPolygonToConvex(piece.vertices, strip));
    if (!bounds) continue;
    const startMm = Math.max(0, bounds.min.x), endMm = Math.min(length, bounds.max.x);
    if (endMm - startMm > EPS_MM) covered.push({ startMm, endMm });
  }
  covered.sort((a, b) => a.startMm - b.startMm);
  const gaps: RoofUncoveredSpan[] = [];
  let coveredTo = 0;
  for (const span of covered) {
    if (span.startMm - coveredTo > EPS_MM) gaps.push({ startMm: coveredTo, endMm: span.startMm });
    coveredTo = Math.max(coveredTo, span.endMm);
  }
  if (length - coveredTo > EPS_MM) gaps.push({ startMm: coveredTo, endMm: length });
  return gaps;
}
