import type { Slab } from "../types";

/** Top face of a flat slab relative to its storey. Legacy slabs top out at the storey. */
export function flatSlabTopOffsetMm(slab: Slab): number {
  const p = slab.placement;
  if (p?.kind !== "area" || p.slope || !Number.isFinite(p.offsetMm)) return 0;
  return p.offsetMm + (p.vertical === "bottom" ? slab.thickness : p.vertical === "center" ? slab.thickness / 2 : 0);
}
