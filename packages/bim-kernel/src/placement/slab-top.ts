import { clipPolygonToConvex } from "../drawing/polygon-clip";
import { tiltedZ, type Tilt } from "../geometry";
import { pointInOutline } from "../propose/perimeter";
import { signedPolygonArea } from "./area-pieces";
import type { Slab, Vec2 } from "../types";

/**
 * A slab's top face. A flat slab's top is one height above its level. A
 * sloped slab (`AreaPlacement.slope`, a parking ramp) is one plane: its
 * described face (`vertical`) is `offsetMm` above the level along its low
 * edge, the outline corner furthest down the slope (as a roof's underside
 * is), and rises `rise` per unit run toward `directionDeg`. Its thickness is
 * plumb, as a beam's depth is, so the underside is the same plane lowered by
 * the thickness. Every reader (3D, sections, plan, clash shapes, exports,
 * surface faces, quantities) takes the top from here, so they agree.
 */
export interface SlabTop {
  /** Height of the top above the level at `at`, mm. */
  readonly topMm: number;
  /** Where `topMm` is measured: the low edge's corner on a sloped slab, else the first outline corner. */
  readonly at: Vec2;
  /** Rise per unit run in plan x and y (the plane's gradient); absent on a flat slab. */
  readonly tilt?: Tilt;
}

/** True when a slab's stored placement slopes (a non-zero finite rise). */
export function slabIsSloped(slab: Slab): boolean {
  return slabSlopeGradient(slab) !== null;
}

/** The plane's gradient (rise per unit run in plan x and y), or null for a flat slab or an unreadable slope. */
export function slabSlopeGradient(slab: Slab): Vec2 | null {
  const p = slab.placement;
  if (p?.kind !== "area" || !p.slope) return null;
  const { directionDeg, rise } = p.slope;
  if (!Number.isFinite(directionDeg) || !Number.isFinite(rise) || rise === 0) return null;
  const rad = (directionDeg * Math.PI) / 180;
  return { x: Math.cos(rad) * rise, y: Math.sin(rad) * rise };
}

/** Top face of a flat slab relative to its storey. Legacy slabs top out at the storey. A sloped slab answers 0: read it with `slabTop`. */
export function flatSlabTopOffsetMm(slab: Slab): number {
  const p = slab.placement;
  if (p?.kind !== "area" || (p.slope && p.slope.rise !== 0) || !Number.isFinite(p.offsetMm)) return 0;
  return describedToTop(p.offsetMm, p.vertical, slab.thickness);
}

/** The top face as a plane, relative to the slab's level: flat slabs keep `flatSlabTopOffsetMm`. */
export function slabTop(slab: Slab): SlabTop {
  const first = slab.outline[0] ?? { x: 0, y: 0 };
  const gradient = slabSlopeGradient(slab);
  const p = slab.placement;
  if (!gradient || p?.kind !== "area" || !Number.isFinite(p.offsetMm)) return { topMm: flatSlabTopOffsetMm(slab), at: first };
  let low = first;
  let lowZ = Infinity;
  for (const q of slab.outline) {
    const z = q.x * gradient.x + q.y * gradient.y;
    if (z < lowZ) {
      lowZ = z;
      low = q;
    }
  }
  return { topMm: describedToTop(p.offsetMm, p.vertical, slab.thickness), at: low, tilt: { at: low, rise: gradient } };
}

/** Material queries exclude openings. Named constraints can still follow the plane across them. */
export function inSlabOpening(slab: Slab, point: Vec2): boolean {
  const p = slab.placement;
  return p?.kind === "area" && !!p.holes?.some((hole) => pointInOutline(point, hole));
}

/**
 * How a plan footprint sits over a slab opening its insertion point is in:
 * `spans` when the opening lies within the footprint and its edge bears on
 * the slab round it (a fan or unit curb set over a shaft, a roof hatch),
 * `partly` when some of the footprint bears and the opening runs out past
 * it, `clear` when none of the slab is under the footprint.
 */
export type FootprintOverOpening = "spans" | "partly" | "clear";

/** Less than this share of the footprint on solid slab is not bearing (a curb edge drawn on the opening's edge). */
const MIN_BEARING_SHARE = 0.01;

/**
 * How `footprint` (a convex plan outline, as `partFootprint` gives) sits
 * over the openings of `slab`, read when `point` is in one of them; null
 * when it is not. The bearing is the footprint's area over the slab's
 * outline less its area over the holes (holes lie inside the outline and
 * apart, as a slab's do). A footprint with no area is the point alone:
 * `clear`.
 */
export function footprintOverOpening(slab: Slab, point: Vec2, footprint: readonly Vec2[]): FootprintOverOpening | null {
  const p = slab.placement;
  if (p?.kind !== "area" || !p.holes?.length) return null;
  const under = p.holes.filter((hole) => pointInOutline(point, hole));
  if (under.length === 0) return null;
  const signed = footprint.length >= 3 ? signedPolygonArea(footprint) : 0;
  const area = Math.abs(signed);
  if (area < 1) return "clear";
  const clip = signed > 0 ? footprint : [...footprint].reverse();
  const over = (ring: readonly Vec2[]): number => {
    const piece = clipPolygonToConvex(ring, clip);
    return piece.length >= 3 ? Math.abs(signedPolygonArea(piece)) : 0;
  };
  const bearing = over(p.outline.length >= 3 ? p.outline : slab.outline) - p.holes.reduce((sum, hole) => sum + over(hole), 0);
  if (bearing <= area * MIN_BEARING_SHARE) return "clear";
  // The opening is within the footprint when the footprint covers all of it.
  const within = under.every((hole) => over(hole) >= Math.abs(signedPolygonArea(hole)) * (1 - 1e-6) - 1);
  return within ? "spans" : "partly";
}

/** The slab's top at a plan point, mm above its level. The plane carries on past the outline. */
export function slabTopAt(slab: Slab, point: Vec2): number {
  const t = slabTop(slab);
  return tiltedZ(t.topMm, t.tilt, point);
}

/** The highest and lowest top over the slab's outline, mm above its level. */
export function slabTopRange(slab: Slab): { readonly lowMm: number; readonly highMm: number } {
  const t = slabTop(slab);
  if (!t.tilt || slab.outline.length === 0) return { lowMm: t.topMm, highMm: t.topMm };
  let lowMm = Infinity;
  let highMm = -Infinity;
  for (const q of slab.outline) {
    const z = tiltedZ(t.topMm, t.tilt, q);
    if (z < lowMm) lowMm = z;
    if (z > highMm) highMm = z;
  }
  return { lowMm, highMm };
}

function describedToTop(offsetMm: number, vertical: string, thickness: number): number {
  return offsetMm + (vertical === "bottom" ? thickness : vertical === "center" ? thickness / 2 : 0);
}
