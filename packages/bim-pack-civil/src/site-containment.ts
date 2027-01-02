// SPDX-License-Identifier: Apache-2.0
import { clipSegmentToPolygon, type Vec2 } from "@permitzip/bim-kernel";
import { isCounting, tally } from "./effort";

/** Counts what it takes to follow a side through a boundary: all of it is looked at again wherever the side meets it. */
export function tallySide(boundary: readonly Vec2[], from: Vec2, to: Vec2): void {
  if (!isCounting()) return;
  tally(4 * boundary.length);
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1, offOf = (p: Vec2): number => ((to.x - from.x) * (p.y - from.y) - (to.y - from.y) * (p.x - from.x)) / length;
  let cuts = 0, last = boundary.at(-1);
  for (const p of boundary) {
    if (last) {
      const [a, b] = [offOf(last), offOf(p)];
      if (Math.min(a, b) <= 1 && Math.max(a, b) >= -1) cuts++;
    }
    last = p;
  }
  tally(8 * boundary.length * (1 + cuts));
}

/** Use the native polygon clipper, including notches between otherwise-inside vertices. */
export function containsOutline(boundary: readonly Vec2[], footprint: readonly Vec2[]): boolean {
  return footprint.every((point, i) => {
    const next = footprint[(i + 1) % footprint.length];
    if (!next) return false;
    tallySide(boundary, point, next);
    const length = Math.hypot(next.x - point.x, next.y - point.y);
    const pieces = clipSegmentToPolygon(point, next, boundary);
    return pieces.length > 0 && length - pieces.reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0) <= 0.001;
  });
}
