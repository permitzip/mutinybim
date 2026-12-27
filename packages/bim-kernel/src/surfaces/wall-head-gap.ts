// SPDX-License-Identifier: Apache-2.0
import { clipSegmentToPolygon } from "../drawing/polygon-clip";
import { inspectPlanRings } from "../placement/plan-rings";
import { organizationOf, phasesCoexist } from "../organization/model";
import { wallBodyProfile, wallProfileAt } from "../placement/wall-span";
import type { BimElement, ModelState, Vec2, Wall } from "../types";
import { elementLevel, surfaceFaceRow } from "./faces";
import { slabMaterialProblem } from "./floor-junction-clearance";
import { structureAboveAt, type StructureAbove } from "./surfaces-at";

/**
 * How far an unbound wall's top stands under the structure over it: the
 * question a wall tied to a level (or of a fixed height) never asks, because
 * only a top bound to a surface follows it. Read along the wall at stations,
 * each against the same face a top bound to `structure` would run to
 * (`structureAboveAt`, so slab openings are left out), and only where that
 * face's material is known.
 */

/** One reading along a wall whose top is not bound to a surface. Elevations are model mm. */
export interface WallHeadStation {
  /** Distance from the wall's start. */
  readonly stationMm: number;
  /** Width of one sampling interval along this wall, including over openings. */
  readonly sampleWidthMm: number;
  /** Where it was read in plan: on the wall axis, or just inside a face when only that side is under the structure. */
  readonly point: Vec2;
  /** Axis and inside-face points used to check the same cross section for intervening members. */
  readonly probes: readonly Vec2[];
  readonly wallTopMm: number;
  /** The lowest slab, roof or deck underside over the point that doesn't hold up the wall's base. */
  readonly structure: StructureAbove;
  /** True when the structure's underside is level over its whole footprint (a flat slab or roof, not a sloped one). */
  readonly structureFlat: boolean;
  /** Structure underside minus wall top: positive when the wall stops short of it. */
  readonly gapMm: number;
}

/** Stations are about this far apart, ... */
const STATION_SPACING_MM = 1200;
/** ... and at most this many regular intervals, even on a long wall. */
const MAX_STATIONS = 24;
/** How far inside a face a side probe sits. */
const FACE_NUDGE_MM = 1;
/** Underside heights this close count as the same (rounding in a stored outline). */
const FLAT_MM = 1;

type Elements = Readonly<Record<string, BimElement>>;

// The underside's spread over a footprint doesn't move with its level, so the record alone decides it.
const flatness = new WeakMap<BimElement, boolean>();

/** Whether a faced element's underside is level over its whole footprint (read at its outline's and its planar facets' corners). */
export function structureUndersideFlat(elements: Elements, el: BimElement): boolean {
  const cached = flatness.get(el);
  if (cached !== undefined) return cached;
  const row = surfaceFaceRow(el.kind);
  const outline = row?.footprint(el, elements);
  let flat = false;
  if (row && outline && outline.length >= 3) {
    let low = Infinity;
    let high = -Infinity;
    let read = true;
    for (const p of [...outline, ...(row.planarFacets?.(el, elements) ?? []).flat()]) {
      const face = row.faceAt(el, elements, p);
      if (!face || !Number.isFinite(face.underside)) {
        read = false;
        break;
      }
      low = Math.min(low, face.underside);
      high = Math.max(high, face.underside);
    }
    flat = read && high - low <= FLAT_MM;
  }
  flatness.set(el, flat);
  return flat;
}

/**
 * The structure over an unbound wall's top, read at stations along it (about
 * every 1.2 m, up to 24 plus probes beside openings, each in the middle so an end on a
 * slab's edge is not read). Empty for a wall whose top is bound to a surface
 * (`wall-top-slab-clearance` and the roof junction checks measure those), a
 * wall with no level or no length, and stations with nothing over them, under
 * a slab opening, or under a slab whose material a registered cutter may change.
 * Supply a distance to recheck one specific point between ordinary stations,
 * with exactly the same wall profile, phases and material tests.
 */
export function wallHeadStations(model: Pick<ModelState, "elements" | "connections">, wall: Wall, atMm?: number): readonly WallHeadStation[] {
  const placement = wall.placement?.kind === "line" ? wall.placement : null;
  if (placement?.topSurface !== undefined) return [];
  const elements = model.elements;
  const levelMm = elementLevel(elements, wall)?.elevationMm;
  const dx = wall.end.x - wall.start.x;
  const dy = wall.end.y - wall.start.y;
  const length = Math.hypot(dx, dy);
  if (levelMm === undefined || !Number.isFinite(levelMm) || !Number.isFinite(length) || length < 1 || !Number.isFinite(wall.height)) return [];
  if (atMm !== undefined && (!Number.isFinite(atMm) || atMm < 0 || atMm > length)) return [];
  const profile = wallBodyProfile(wall) ?? [{ atMm: 0, baseMm: 0, topMm: wall.height }, { atMm: length, baseMm: 0, topMm: wall.height }];
  if (profile.some((p) => !Number.isFinite(p.atMm) || !Number.isFinite(p.baseMm) || !Number.isFinite(p.topMm))) return [];
  const ux = dx / length;
  const uy = dy / length;
  const side = Number.isFinite(wall.thickness) ? Math.max(0, wall.thickness / 2 - FACE_NUDGE_MM) : 0;
  const count = Math.min(MAX_STATIONS, Math.max(1, Math.ceil(length / STATION_SPACING_MM)));
  const org = organizationOf(model);
  const coexists = (face: BimElement) => phasesCoexist(org, wall, face);
  const out: WallHeadStation[] = [];
  const read = (stationMm: number, sampleWidthMm: number, checkOpenings: boolean) => {
    const centre = { x: wall.start.x + ux * stationMm, y: wall.start.y + uy * stationMm };
    const { baseMm, topMm } = wallProfileAt(profile, stationMm);
    const probeMm = levelMm + baseMm;
    // The axis first; a slab edge along the wall can leave only one face under it.
    const probes = side > 0 ? [centre, { x: centre.x - uy * side, y: centre.y + ux * side }, { x: centre.x + uy * side, y: centre.y - ux * side }] : [centre];
    // The axis may look through an opening at a higher storey. Prefer the
    // closest underside across the width, keeping the axis on equal heights.
    let structure: StructureAbove | null = null;
    let point = centre;
    const skipped: { element: BimElement; undersideMm: number; probe: Vec2 }[] = [];
    for (const p of probes) {
      const candidate = structureAboveAt(model, p, probeMm, coexists, checkOpenings
        ? (element, undersideMm) => skipped.push({ element, undersideMm, probe: p }) : undefined);
      if (candidate && (!structure || candidate.elevationMm < structure.elevationMm)) {
        structure = candidate;
        point = p;
      }
    }
    // Only the closest masked plane can require another reading. A continuous
    // slab below a stack of floors screens all of their holes. Never recurse
    // beyond the two shoulders of the opening containing this station.
    const masked = skipped.reduce<typeof skipped[number] | undefined>((best, s) =>
      !best || s.undersideMm < best.undersideMm ? s : best, undefined);
    if (masked && (!structure || masked.undersideMm < structure.elevationMm)) {
      const { probe } = masked;
      const half = sampleWidthMm / 2;
      const at = (d: number) => ({ x: probe.x + ux * d, y: probe.y + uy * d });
      const along = (p: Vec2) => (p.x - probe.x) * ux + (p.y - probe.y) * uy;
      for (const hole of inspectPlanRings(masked.element)?.holes ?? []) {
        const span = clipSegmentToPolygon(at(-half), at(half), hole).find(([a, b]) => along(a) <= 0 && along(b) >= 0);
        if (!span) continue;
        const left = along(span[0]), right = along(span[1]);
        if (left + half > 1e-6) read(stationMm + (left - half) / 2, left + half, false);
        if (half - right > 1e-6) read(stationMm + (right + half) / 2, half - right, false);
        break;
      }
    }
    if (!structure || (structure.element.kind === "slab" && slabMaterialProblem(elements, structure.element) !== null)) return;
    const wallTopMm = levelMm + topMm;
    out.push({ stationMm, sampleWidthMm, point, probes, wallTopMm, structure, structureFlat: structureUndersideFlat(elements, structure.element), gapMm: structure.elevationMm - wallTopMm });
  };
  if (atMm !== undefined) read(atMm, 0, false);
  else for (let i = 0; i < count; i++) read(((i + 0.5) * length) / count, length / count, true);
  return out;
}
