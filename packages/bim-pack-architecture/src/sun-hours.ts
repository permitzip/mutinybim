// SPDX-License-Identifier: Apache-2.0
import {
  asElementId, computeSolarPosition, isLiveElement, pointInPolygon2D, siteOf, slabTopElevationMm, spaceOutlines, spatialOcclusionOf, zoneBoundsOf,
  type ElementId, type ModelState, type SpatialOcclusionIndex, type Vec2,
} from "@permitzip/bim-kernel";

/**
 * Hours of direct sun a place gets on one day: a point, or a slab, room or zone sampled on a grid. The sun comes from
 * the site's own location and true north, never a default. The building's walls, columns, slabs, ceilings and roofs
 * block it. It is geometry for a clear day: not daylight in a room, not heat, and not a test against a rule.
 */

export type SunPlaceSpec =
  | { readonly name?: string; readonly at: Vec2; readonly levelId: string; readonly heightMm?: number }
  | { readonly name?: string; readonly over: string; readonly heightMm?: number };

export interface SunHoursOptions {
  /** The local day, such as 2027-06-21. */
  readonly date: string;
  readonly places: readonly SunPlaceSpec[];
  /** Count only between these clock times, such as 09:00 and 15:00. Standard time, with no daylight saving. */
  readonly from?: string;
  readonly to?: string;
  /** Default 10. */
  readonly stepMinutes?: number;
  /** Spacing of the points over an area, mm. Default 1,000. */
  readonly gridMm?: number;
}

export interface SunPlace {
  readonly name: string;
  /** Null for a point. */
  readonly elementId: ElementId | null;
  /** Mean over the area. For a point, its own. */
  readonly hours: number;
  /** Part of hours that came through glass. */
  readonly throughGlassHours: number;
  readonly minHours: number;
  readonly maxHours: number;
  /** When any of it is in the sun, in clock hours. */
  readonly periods: readonly { readonly from: number; readonly to: number }[];
  readonly points: readonly { readonly x: number; readonly y: number; readonly hours: number }[];
}

export interface SunHours {
  readonly date: string;
  readonly site: { readonly latitudeDeg: number; readonly longitudeDeg: number; readonly timeZoneOffsetHours: number; readonly timeZoneAssumed: boolean; readonly trueNorthDeg: number };
  /** Clock hours the count runs over: the day's sun, cut to from and to. Zero when the sun never rises in it. */
  readonly possibleHours: number;
  /** The sun on each hour it is up. Azimuth is clockwise from true north. */
  readonly sun: readonly { readonly hour: number; readonly altitudeDeg: number; readonly azimuthDeg: number }[];
  readonly places: readonly SunPlace[];
  readonly notCounted: readonly string[];
}

const DEFAULT_STEP_MIN = 10, DEFAULT_GRID_MM = 1000, MAX_POINTS = 2500;
/** A ray starts just off the surface it stands on. */
const LIFT_MM = 10;
/** Sun lower than this shines along the ground past anything a model holds, so rays stop here. */
const FARTHEST_MM = 500_000;
export const SUN_HOURS_NOT_COUNTED: readonly string[] = [
  "Trees, ground, neighbouring buildings and linked models cast no shade here.",
  "Furniture, stairs and placed parts cast no shade here.",
  "A pitched roof is taken as flat, halfway up.",
  "Clouds are left out: this is the most sun a clear day gives.",
];

function dayOf(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (new Date(at).toISOString().slice(0, 10) !== date) return null;
  return Math.round((at - Date.UTC(Number(m[1]), 0, 1)) / 86_400_000) + 1;
}
function clockOf(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!m) return null;
  const hours = Number(m[1]) + Number(m[2]) / 60;
  return Number(m[2]) < 60 && hours <= 24 ? hours : null;
}

/** Grid points inside an outline, clear of its holes: cell centres, so a strip narrower than a cell still gets its own. */
function gridIn(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[], spacing: number): Vec2[] {
  const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const nx = Math.max(1, Math.round(w / spacing)), ny = Math.max(1, Math.round(h / spacing)), out: Vec2[] = [];
  if (nx * ny > MAX_POINTS * 4) return Array.from({ length: MAX_POINTS + 1 }, () => ({ x: x0, y: y0 }));
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const p = { x: x0 + ((i + 0.5) * w) / nx, y: y0 + ((j + 0.5) * h) / ny };
    if (pointInPolygon2D(p.x, p.y, outline) && !holes.some((hole) => pointInPolygon2D(p.x, p.y, hole))) out.push(p);
  }
  return out;
}

type Spot = Vec2 & { readonly z: number };
type Sampled = { readonly name: string; readonly elementId: ElementId | null; readonly spots: readonly Spot[] };

function sample(model: ModelState, place: SunPlaceSpec, spacing: number, index: number): Sampled | { readonly refused: string } {
  const height = place.heightMm ?? 0;
  const levelZ = (id: string): number | null => { const l = model.elements[id]; return l?.kind === "level" ? l.elevationMm : null; };
  if ("at" in place) {
    const z = levelZ(place.levelId);
    if (z === null) return { refused: `${place.levelId} isn't a level in this model.` };
    return { name: place.name ?? `Point ${index + 1}`, elementId: null, spots: [{ ...place.at, z: z + height }] };
  }
  const el = model.elements[place.over];
  if (!el || !isLiveElement(el) || (el.kind !== "slab" && el.kind !== "space" && el.kind !== "zone")) return { refused: `${place.over} isn't a slab, room or zone in this model.` };
  const zone = el.kind === "zone" ? zoneBoundsOf(el) : null;
  if (zone && zone.kind !== "outline") return { refused: `${place.over} is a zone with no outline of its own. Name its rooms instead.` };
  const outlines = el.kind === "slab" ? [el.outline] : el.kind === "space" ? spaceOutlines(model.elements, el) : zone?.kind === "outline" ? [zone.outline] : [];
  const holes = el.kind === "slab" && el.placement?.kind === "area" ? el.placement.holes ?? [] : [];
  const z = levelZ((el.kind === "space" ? el.levelId : zone?.kind === "outline" ? zone.levelId : undefined) ?? "");
  if (el.kind !== "slab" && z === null) return { refused: `${place.over} is on no level, so its height isn't known.` };
  const spots = outlines.flatMap((o) => gridIn(o, holes, spacing)).map((p): Spot => ({ ...p, z: height + (el.kind === "slab" ? slabTopElevationMm(model, el, p) : z ?? 0) }));
  if (spots.length === 0) return { refused: `${place.over} has no area to sample.` };
  const label = el.kind === "space" ? [el.number, el.name].filter(Boolean).join(" ") : "name" in el && typeof el.name === "string" ? el.name : "";
  return { name: place.name ?? (label || el.id), elementId: asElementId(el.id), spots };
}

/** The highest thing that can shade, so a ray needn't go on past it. */
const topOf = (index: SpatialOcclusionIndex): number => [...index.walls.map((w) => w.zMax), ...index.columns.map((c) => c.zMax), ...index.slabs.map((s) => s.zTop)].reduce((a, b) => Math.max(a, b), -Infinity);

export function sunHours(model: ModelState, options: SunHoursOptions): SunHours | { readonly refused: string } {
  const site = siteOf(model), where = site.location;
  if (!where) return { refused: "The site has no location, so the sun can't be placed. Set its latitude, longitude and time zone first." };
  const dayOfYear = dayOf(options.date);
  if (dayOfYear === null) return { refused: `Give the date as a day, such as 2027-06-21. "${options.date}" isn't one.` };
  const from = clockOf(options.from ?? "0:00"), to = clockOf(options.to ?? "24:00");
  if (from === null || to === null || to <= from) return { refused: "Give from and to as clock times such as 09:00 and 15:00, the earlier one first." };
  const step = options.stepMinutes ?? DEFAULT_STEP_MIN, spacing = options.gridMm ?? DEFAULT_GRID_MM;
  if (!(step >= 1 && step <= 60)) return { refused: "Give a step between 1 and 60 minutes." };
  if (!(spacing >= 100)) return { refused: "Give a grid of 100 mm or more." };
  if (options.places.length === 0) return { refused: "Name at least one place." };

  const sampled: Sampled[] = [];
  for (const [i, place] of options.places.entries()) {
    const s = sample(model, place, spacing, i);
    if ("refused" in s) return s;
    sampled.push(s);
  }
  if (sampled.reduce((n, s) => n + s.spots.length, 0) > MAX_POINTS) return { refused: `That is more than ${MAX_POINTS} points. Use a wider grid or fewer places.` };

  const zone = where.timeZoneOffsetHours ?? Math.round(where.longitudeDeg / 15), trueNorthDeg = site.trueNorthDeg;
  const sunAt = (hour: number) => computeSolarPosition({ latitudeDeg: where.latitudeDeg, longitudeDeg: where.longitudeDeg, timeZoneOffsetHours: zone, dayOfYear, localTimeHours: hour, trueNorthDeg });
  // The middle of each step stands for the whole of it.
  const count = Math.max(1, Math.round(((to - from) * 60) / step)), each = Math.round((to - from) * 60) / 60 / count;
  const steps = Array.from({ length: count }, (_, i) => ({ start: from + i * each, sun: sunAt(from + (i + 0.5) * each) })).filter((s) => s.sun.altitudeDeg > 0);

  const shade = spatialOcclusionOf(model), top = topOf(shade);
  const places = sampled.map((s): SunPlace => {
    const lit = s.spots.map(() => 0);
    let glass = 0;
    const periods: { from: number; to: number }[] = [];
    for (const { start, sun } of steps) {
      const [dx, dy, dz] = sun.directionModel;
      let any = false;
      s.spots.forEach((p, i) => {
        const z = p.z + LIFT_MM, far = Math.min(FARTHEST_MM, (top - z + 1000) / dz);
        const through = far <= 0 ? 1 : shade.rayTransmittance(p.x, p.y, z, p.x + dx * far, p.y + dy * far, z + dz * far, { includeCeilings: true });
        if (through <= 0.01) return;
        lit[i] = (lit[i] ?? 0) + each;
        if (through < 0.995) glass += each;
        any = true;
      });
      const last = periods.at(-1);
      if (any) { if (last && Math.abs(last.to - start) < 1e-9) last.to = start + each; else periods.push({ from: start, to: start + each }); }
    }
    return {
      name: s.name, elementId: s.elementId, hours: lit.reduce((a, b) => a + b, 0) / lit.length, throughGlassHours: glass / lit.length, minHours: Math.min(...lit), maxHours: Math.max(...lit), periods,
      points: s.spots.map((p, i) => ({ x: p.x, y: p.y, hours: lit[i] ?? 0 })),
    };
  });
  const hourly = Array.from({ length: 25 }, (_, h) => h).filter((h) => h >= from && h <= to && h < 24).map((hour) => ({ hour, sun: sunAt(hour) })).filter((h) => h.sun.altitudeDeg > 0);
  return {
    date: options.date, site: { latitudeDeg: where.latitudeDeg, longitudeDeg: where.longitudeDeg, timeZoneOffsetHours: zone, timeZoneAssumed: where.timeZoneOffsetHours === undefined, trueNorthDeg },
    possibleHours: steps.length * each, sun: hourly.map(({ hour, sun }) => ({ hour, altitudeDeg: sun.altitudeDeg, azimuthDeg: sun.azimuthTrueDeg })), places, notCounted: SUN_HOURS_NOT_COUNTED,
  };
}
