import { round, roundVec } from "../geometry";
import { convexHullCcw, lineLikeOf } from "../reference-geometry/index-geometry";
import { wallFaceFrame, wallFaceSideToward, wallStationOf } from "../spatial";
import type { Vec2 } from "../types";
import type { LinkedSurfaceElement, LinkedSurfaceSource } from "./surfaces-at";

/**
 * Pure architectural geometry primitives extracted from linked model sources
 * (`LinkedSurfaceSource[]`): walls, openings (doors, windows, voids), spaces,
 * and wall-face snapping using the kernel's native `wall_face` convention
 * (local +Y pointing outward from the finish face into the adjacent room).
 */

export interface LinkedWallSegment {
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  readonly name: string;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly thicknessMm: number;
  readonly baseMm: number;
  readonly topMm: number;
  readonly lengthMm: number;
  readonly unitDir: Vec2;
  readonly normalLeft: Vec2;
}

export type LinkedOpeningKind = "door" | "window" | "opening";

export interface LinkedOpening {
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  readonly name: string;
  readonly openingKind: LinkedOpeningKind;
  readonly center: Vec2;
  readonly widthMm: number;
  readonly baseMm: number;
  readonly topMm: number;
  readonly box: readonly [number, number, number, number, number, number];
}

export interface LinkedSpace {
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  readonly name: string;
  readonly box: readonly [number, number, number, number, number, number];
  readonly polygon: readonly Vec2[];
  readonly baseMm: number;
  readonly topMm: number;
  readonly areaM2: number;
}

export interface LinkedWallSnap {
  readonly wall: LinkedWallSegment;
  readonly pointOnFace: Vec2;
  readonly normal: Vec2;
  readonly rotationDeg: number;
  readonly distanceMm: number;
  readonly stationMm: number;
  readonly side: 1 | -1;
}

export interface LinkedExtractOptions {
  readonly elevationMm?: number;
  readonly toleranceMm?: number;
  readonly modelId?: string;
}

export interface LinkedOpeningExtractOptions extends LinkedExtractOptions {
  readonly kind?: LinkedOpeningKind;
}

export interface LinkedWallSnapOptions {
  readonly maxDistanceMm?: number;
  readonly preferRoomSidePoint?: Vec2;
}

const DEFAULT_LEVEL_TOLERANCE_MM = 150;
const DEFAULT_OPENING_SILL_MAX_MM = 2100;
const DEFAULT_SNAP_MAX_DISTANCE_MM = 600;

function hasFiniteBox(box: LinkedSurfaceElement["box"]): boolean {
  return box.length === 6 && box.every((n) => Number.isFinite(n));
}

function hullPointsOf(el: LinkedSurfaceElement): Vec2[] {
  const pts: Vec2[] = [];
  if (el.hull && el.hull.length >= 6) {
    for (let i = 0; i + 1 < el.hull.length; i += 2) {
      const x = el.hull[i] as number;
      const y = el.hull[i + 1] as number;
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push({ x, y });
    }
  }
  return pts;
}

function boxFootprint(box: readonly [number, number, number, number, number, number]): Vec2[] {
  const [x0, y0, , x1, y1] = box;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function signedPolygonArea(poly: readonly Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function minAreaRect(outline: readonly Vec2[]): {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly lengthMm: number;
  readonly thicknessMm: number;
} | null {
  if (outline.length < 3) return null;
  let best: {
    area: number;
    ux: number;
    uy: number;
    minU: number;
    maxU: number;
    minV: number;
    maxV: number;
  } | null = null;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i] as Vec2;
    const b = outline[(i + 1) % outline.length] as Vec2;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of outline) {
      const u = p.x * ux + p.y * uy;
      const v = -p.x * uy + p.y * ux;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) {
      best = { area, ux, uy, minU, maxU, minV, maxV };
    }
  }
  if (!best) return null;
  let { ux, uy, minU, maxU, minV, maxV } = best;
  if (maxV - minV > maxU - minU) {
    [ux, uy] = [-uy, ux];
    [minU, maxU, minV, maxV] = [minV, maxV, -maxU, -minU];
  }
  const lengthMm = maxU - minU;
  const thicknessMm = maxV - minV;
  if (lengthMm <= 1e-3) return null;
  const midV = (minV + maxV) / 2;
  const at = (u: number, v: number): Vec2 => ({
    x: u * ux - v * uy,
    y: u * uy + v * ux,
  });
  return {
    start: at(minU, midV),
    end: at(maxU, midV),
    lengthMm,
    thicknessMm: Math.max(0, thicknessMm),
  };
}

function matchesElevation(
  baseMm: number,
  topMm: number,
  elevationMm: number | undefined,
  toleranceMm: number | undefined,
  openingMode: boolean,
): boolean {
  if (elevationMm === undefined) return true;
  if (toleranceMm !== undefined) {
    return elevationMm >= baseMm - toleranceMm && elevationMm <= topMm + toleranceMm;
  }
  if (openingMode) {
    // An opening belongs to a storey at `elevationMm` when its sill sits within normal
    // sill height above the floor (or the elevation falls inside the opening itself) and
    // its head rises strictly above the floor plane.
    if (elevationMm >= baseMm - DEFAULT_LEVEL_TOLERANCE_MM && elevationMm <= topMm + DEFAULT_LEVEL_TOLERANCE_MM) {
      return topMm > elevationMm + 1 || topMm - baseMm <= DEFAULT_LEVEL_TOLERANCE_MM;
    }
    return baseMm >= elevationMm - DEFAULT_LEVEL_TOLERANCE_MM && baseMm <= elevationMm + DEFAULT_OPENING_SILL_MAX_MM && topMm > elevationMm + 1;
  }
  // Default storey match: starts at or below the queried elevation (+ tolerance) and rises
  // into that storey (excludes lower-storey walls whose top ends exactly at the upper floor).
  if (baseMm > elevationMm + DEFAULT_LEVEL_TOLERANCE_MM) return false;
  if (topMm - baseMm <= DEFAULT_LEVEL_TOLERANCE_MM) {
    return Math.abs(baseMm - elevationMm) <= DEFAULT_LEVEL_TOLERANCE_MM;
  }
  return topMm > elevationMm + 1;
}

function isLinkedWall(el: LinkedSurfaceElement): boolean {
  const kind = el.kind.toLowerCase();
  if (kind === "wall" || kind === "curtain_wall") return true;
  const cls = el.ifcClass.toUpperCase();
  return cls === "IFCWALL" || cls === "IFCWALLSTANDARDCASE" || cls === "IFCWALLELEMENTEDCASE" || cls === "IFCCURTAINWALL";
}

function classifyLinkedOpening(el: LinkedSurfaceElement): LinkedOpeningKind | null {
  const kind = el.kind.toLowerCase();
  const cls = el.ifcClass.toUpperCase();
  if (kind === "door" || cls === "IFCDOOR" || cls === "IFCDOORSTANDARDCASE") return "door";
  if (kind === "window" || cls === "IFCWINDOW" || cls === "IFCWINDOWSTANDARDCASE") return "window";
  if (kind === "opening" || cls === "IFCOPENINGELEMENT" || cls === "IFCOPENINGSTANDARDCASE") return "opening";
  return null;
}

function isLinkedSpace(el: LinkedSurfaceElement): boolean {
  return el.kind.toLowerCase() === "space" || el.ifcClass.toUpperCase() === "IFCSPACE";
}

/**
 * Extract wall centerlines, thicknesses, and local frames from linked model sources.
 * Uses minimum-area bounding rectangles over each element's plan hull (falling back to
 * its axis-aligned box) so rotated and angled walls preserve exact orientation.
 */
export function extractLinkedWalls(
  sources: readonly LinkedSurfaceSource[],
  opts: LinkedExtractOptions = {},
): readonly LinkedWallSegment[] {
  const out: LinkedWallSegment[] = [];
  for (const source of sources) {
    if (opts.modelId !== undefined && source.modelId !== opts.modelId) continue;
    for (const el of source.elements) {
      if (!isLinkedWall(el) || !hasFiniteBox(el.box)) continue;
      const [x0, y0, z0, x1, y1, z1] = el.box;
      if (!matchesElevation(z0, z1, opts.elevationMm, opts.toleranceMm, false)) continue;
      const rawPts = hullPointsOf(el);
      const hull = rawPts.length >= 3 ? convexHullCcw(rawPts) : [];
      const outline = hull.length >= 3 ? hull : boxFootprint(el.box);
      const lineLike = lineLikeOf(outline);
      let start: Vec2;
      let end: Vec2;
      let thicknessMm: number;
      if (lineLike) {
        start = lineLike.axis.start;
        end = lineLike.axis.end;
        thicknessMm = lineLike.widthMm;
      } else {
        const rect = minAreaRect(outline);
        if (rect) {
          start = rect.start;
          end = rect.end;
          thicknessMm = rect.thicknessMm;
        } else {
          const dx = x1 - x0;
          const dy = y1 - y0;
          if (dx >= dy) {
            const cy = (y0 + y1) / 2;
            start = { x: x0, y: cy };
            end = { x: x1, y: cy };
            thicknessMm = dy;
          } else {
            const cx = (x0 + x1) / 2;
            start = { x: cx, y: y0 };
            end = { x: cx, y: y1 };
            thicknessMm = dx;
          }
        }
      }
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lengthMm = Math.hypot(dx, dy);
      if (lengthMm <= 1e-3) continue;
      const ux = dx / lengthMm;
      const uy = dy / lengthMm;
      out.push({
        linkedModelId: source.modelId,
        linkedModelLabel: source.label,
        globalId: el.globalId,
        name: el.name || el.ifcClass,
        start: roundVec(start),
        end: roundVec(end),
        thicknessMm: round(Math.max(1, thicknessMm)),
        baseMm: round(z0),
        topMm: round(z1),
        lengthMm: round(lengthMm),
        unitDir: { x: round(ux, 6), y: round(uy, 6) },
        normalLeft: { x: round(-uy, 6), y: round(ux, 6) },
      });
    }
  }
  return out;
}

/** Extract doors, windows, and wall openings from linked model sources. */
export function extractLinkedOpenings(
  sources: readonly LinkedSurfaceSource[],
  opts: LinkedOpeningExtractOptions = {},
): readonly LinkedOpening[] {
  const out: LinkedOpening[] = [];
  for (const source of sources) {
    if (opts.modelId !== undefined && source.modelId !== opts.modelId) continue;
    for (const el of source.elements) {
      const openingKind = classifyLinkedOpening(el);
      if (!openingKind || !hasFiniteBox(el.box)) continue;
      if (opts.kind !== undefined && openingKind !== opts.kind) continue;
      const [x0, y0, z0, x1, y1, z1] = el.box;
      if (!matchesElevation(z0, z1, opts.elevationMm, opts.toleranceMm, true)) continue;
      const rawPts = hullPointsOf(el);
      const hull = rawPts.length >= 3 ? convexHullCcw(rawPts) : [];
      const rect = hull.length >= 3 ? minAreaRect(hull) : null;
      const widthMm = rect ? rect.lengthMm : Math.max(x1 - x0, y1 - y0);
      const center = rect
        ? { x: (rect.start.x + rect.end.x) / 2, y: (rect.start.y + rect.end.y) / 2 }
        : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
      out.push({
        linkedModelId: source.modelId,
        linkedModelLabel: source.label,
        globalId: el.globalId,
        name: el.name || el.ifcClass,
        openingKind,
        center: roundVec(center),
        widthMm: round(Math.max(0, widthMm)),
        baseMm: round(z0),
        topMm: round(z1),
        box: el.box,
      });
    }
  }
  return out;
}

/** Extract room/space footprints and areas from linked model sources. */
export function extractLinkedSpaces(
  sources: readonly LinkedSurfaceSource[],
  opts: LinkedExtractOptions = {},
): readonly LinkedSpace[] {
  const out: LinkedSpace[] = [];
  for (const source of sources) {
    if (opts.modelId !== undefined && source.modelId !== opts.modelId) continue;
    for (const el of source.elements) {
      if (!isLinkedSpace(el) || !hasFiniteBox(el.box)) continue;
      const [, , z0, , , z1] = el.box;
      if (!matchesElevation(z0, z1, opts.elevationMm, opts.toleranceMm, false)) continue;
      const rawPts = hullPointsOf(el);
      const poly = rawPts.length >= 3 ? [...rawPts] : boxFootprint(el.box);
      const areaMm2 = signedPolygonArea(poly);
      if (areaMm2 < 0) poly.reverse();
      const roundedPoly = poly.map((p) => roundVec(p));
      out.push({
        linkedModelId: source.modelId,
        linkedModelLabel: source.label,
        globalId: el.globalId,
        name: el.name || el.ifcClass,
        box: el.box,
        polygon: roundedPoly,
        baseMm: round(z0),
        topMm: round(z1),
        areaM2: round(Math.abs(areaMm2) / 1_000_000, 4),
      });
    }
  }
  return out;
}

/**
 * Snap a plan point to the nearest finish face of `walls`, returning the exact
 * flush face point, outward room-facing normal, and counter-clockwise rotation
 * in degrees matching native `wall_face` hosting (local +Y faces outward along
 * `normal` into the room).
 */
export function snapToLinkedWallFace(
  point: Vec2,
  walls: readonly LinkedWallSegment[],
  opts: LinkedWallSnapOptions = {},
): LinkedWallSnap | null {
  const maxDistanceMm = opts.maxDistanceMm ?? DEFAULT_SNAP_MAX_DISTANCE_MM;
  let best: LinkedWallSnap | null = null;
  for (const wall of walls) {
    const wallLike = { start: wall.start, end: wall.end, thickness: wall.thicknessMm };
    let stationMm: number;
    let side: 1 | -1;
    let frame: ReturnType<typeof wallFaceFrame>;
    let distanceMm: number;
    if (opts.preferRoomSidePoint) {
      const base = wallStationOf(wallLike, point);
      stationMm = base.stationMm;
      side = wallFaceSideToward(wallLike, opts.preferRoomSidePoint);
      frame = wallFaceFrame(wallLike, stationMm, side);
      distanceMm = Math.hypot(point.x - frame.position.x, point.y - frame.position.y);
    } else {
      const hit = wallStationOf(wallLike, point);
      stationMm = hit.stationMm;
      side = hit.side;
      frame = hit.frame;
      distanceMm = hit.distanceMm;
    }
    if (distanceMm > maxDistanceMm) continue;
    if (!best || distanceMm < best.distanceMm) {
      best = {
        wall,
        pointOnFace: frame.position,
        normal: { x: round(frame.normal.x, 6), y: round(frame.normal.y, 6) },
        rotationDeg: frame.rotationDeg,
        distanceMm: round(distanceMm),
        stationMm: round(stationMm),
        side,
      };
    }
  }
  return best;
}
