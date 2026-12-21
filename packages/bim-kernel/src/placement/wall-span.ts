import type { Wall } from "../types";

/** Full vertical envelope relative to the wall's own level, including profiled bodies.
 * Disjoint envelopes rule out any join. A partial overlap leaves the plan solve intact. */
export function wallSpan(wall: Wall): { readonly base: number; readonly top: number } {
  const points = wall.bodyProfile;
  if (points && points.length >= 2) {
    let base = Infinity;
    let top = -Infinity;
    for (const p of points) {
      base = Math.min(base, p.baseMm);
      top = Math.max(top, p.topMm);
    }
    return { base, top };
  }
  const p = wall.placement?.kind === "line" ? wall.placement : null;
  const a = p?.startOffsetMm ?? 0;
  const b = p?.endOffsetMm ?? a;
  return { base: Math.min(a, b), top: Math.max(a, b) + wall.height };
}
