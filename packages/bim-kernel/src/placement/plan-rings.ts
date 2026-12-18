import type { BimElement, Vec2 } from "../types";

/** An element's plan outline and the holes cut through it, mm. */
export interface PlanRings {
  readonly outline: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
}

const isPoint = (v: unknown): v is Vec2 =>
  typeof v === "object" && v !== null && Number.isFinite((v as Vec2).x) && Number.isFinite((v as Vec2).y);

const ringOf = (v: unknown): readonly Vec2[] | null => (Array.isArray(v) && v.length >= 3 && v.every(isPoint) ? (v as readonly Vec2[]) : null);

const ringsOf = (v: unknown): readonly (readonly Vec2[])[] | null =>
  Array.isArray(v) ? v.map(ringOf).filter((r): r is readonly Vec2[] => r !== null) : null;

/**
 * An element's plan outline and its holes, wherever its record keeps them. A
 * slab, a floor opening cut into it and any kind drawn as an area keep holes
 * in `placement.holes`, beside the flat `outline`; a ceiling keeps them in
 * its own `holes`. A flat field wins over the placement, as it does for every
 * older reader. Null when the element has no plan outline (a wall, a part).
 * Quantities and scripts net holes out of an area from here, so a gross
 * outline is never read as the net area.
 */
export function planRings(el: BimElement): PlanRings | null {
  const r = el as unknown as { readonly outline?: unknown; readonly holes?: unknown; readonly placement?: unknown };
  const p = typeof r.placement === "object" && r.placement !== null && (r.placement as { kind?: unknown }).kind === "area" ? (r.placement as { outline?: unknown; holes?: unknown }) : null;
  const outline = ringOf(r.outline) ?? (p ? ringOf(p.outline) : null);
  if (!outline) return null;
  return { outline, holes: ringsOf(r.holes) ?? (p ? ringsOf(p.holes) : null) ?? [] };
}
