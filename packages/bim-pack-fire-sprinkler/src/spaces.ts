// SPDX-License-Identifier: Apache-2.0
import {
  elementsOfKind,
  isLiveElement,
  type BimElement,
  type ModelState,
  type Room,
  type Space,
  type Vec2,
} from "@permitzip/bim-kernel";
import {
  CEILING_CONSTRUCTIONS,
  FIRE_SPRINKLER_DEFAULT_BASIS,
  FIRE_SPRINKLER_PARAM,
  HAZARD_CLASSES,
  type CeilingConstruction,
  type HazardClass,
} from "./ids";
import { listSprinklerHeads, type SprinklerHeadData } from "./heads";
import {
  effectiveSpacingLimits,
  m2ToFt2,
  mmToFt,
  mmToIn,
  type EffectiveSpacingLimits,
} from "./nfpa13";

const EPS_MM = 1; // 1 mm geometric tolerance

export type ClassifiedSpaceElement = Room | Space;

export interface SpaceHazardInfo {
  readonly elementId: string;
  readonly kind: "room" | "space";
  readonly number: string;
  readonly name: string;
  readonly levelId: string | null;
  readonly outline: readonly Vec2[];
  readonly areaSqM: number;
  readonly areaFt2: number;
  readonly hazardClass: HazardClass | null;
  readonly ceilingConstruction: CeilingConstruction;
  readonly protectionRequired: boolean;
  readonly hazardBasis: string;
  readonly limits: EffectiveSpacingLimits | null;
}

function asString(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

function asPositiveNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function isHazardClass(v: string | null): v is HazardClass {
  return v !== null && (HAZARD_CLASSES as readonly string[]).includes(v);
}

function isCeilingConstruction(v: string | null): v is CeilingConstruction {
  return v !== null && (CEILING_CONSTRUCTIONS as readonly string[]).includes(v);
}

function polygonAreaSqM(outline: readonly Vec2[]): number {
  if (outline.length < 3) return 0;
  let twiceMm2 = 0;
  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    if (!a || !b) continue;
    twiceMm2 += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twiceMm2) / 2_000_000;
}

export function spaceOutlineOf(el: ClassifiedSpaceElement): readonly Vec2[] {
  if (el.kind === "room") return el.outline;
  if (el.bounds.kind === "outline" || el.bounds.kind === "bounded") return el.bounds.outline;
  return [];
}

export function spaceAreaSqMOf(el: ClassifiedSpaceElement): number {
  if (el.kind === "room") return el.areaSqM > 0 ? el.areaSqM : polygonAreaSqM(el.outline);
  if (el.bounds.kind === "outline" || el.bounds.kind === "bounded") return polygonAreaSqM(el.bounds.outline);
  return 0;
}

export function resolveSpaceHazard(
  el: ClassifiedSpaceElement,
  levelIdByName?: ReadonlyMap<string, string>,
): SpaceHazardInfo {
  const values = el.values ?? {};
  const rawHazard = asString(values[FIRE_SPRINKLER_PARAM.hazardClass]);
  const hazardClass = isHazardClass(rawHazard) ? rawHazard : null;
  const rawCeiling = asString(values[FIRE_SPRINKLER_PARAM.ceilingConstruction]);
  const ceilingConstruction: CeilingConstruction = isCeilingConstruction(rawCeiling) ? rawCeiling : "unobstructed";
  const densityOverride = asPositiveNumber(values[FIRE_SPRINKLER_PARAM.designDensityGpmFt2]);
  const remoteAreaOverride = asPositiveNumber(values[FIRE_SPRINKLER_PARAM.remoteAreaFt2]);
  const rawReq = values[FIRE_SPRINKLER_PARAM.protectionRequired];
  const protectionRequired = hazardClass === "unprotected_exempt" ? false : typeof rawReq === "boolean" ? rawReq : hazardClass !== null;
  const hazardBasis = asString(values[FIRE_SPRINKLER_PARAM.hazardBasis]) ?? FIRE_SPRINKLER_DEFAULT_BASIS;

  const outline = spaceOutlineOf(el);
  const areaSqM = spaceAreaSqMOf(el);
  const areaFt2 = m2ToFt2(areaSqM);
  const partitionLevel = el.partition?.level;
  const resolvedFromPartition = partitionLevel ? (levelIdByName?.get(partitionLevel) ?? partitionLevel) : null;
  const levelId = el.kind === "space" ? (el.levelId ?? resolvedFromPartition) : resolvedFromPartition;

  const limits =
    hazardClass !== null && hazardClass !== "unprotected_exempt"
      ? effectiveSpacingLimits(hazardClass, ceilingConstruction, {
          densityGpmFt2: densityOverride,
          remoteAreaFt2: remoteAreaOverride,
        })
      : null;

  return {
    elementId: el.id,
    kind: el.kind,
    number: el.number,
    name: el.name,
    levelId,
    outline,
    areaSqM,
    areaFt2,
    hazardClass,
    ceilingConstruction,
    protectionRequired,
    hazardBasis,
    limits,
  };
}

/** Distance from point `p` to line segment `a`–`b`, in mm. */
export function pointToSegmentDistMm(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Exact 2D ray-casting point-in-polygon check (inclusive of boundary within `epsMm`). */
export function pointInPolygon(p: Vec2, polygon: readonly Vec2[], epsMm = EPS_MM): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    if (a && b && pointToSegmentDistMm(p, a, b) <= epsMm) return true;
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;
    const intersects =
      pi.y > p.y !== pj.y > p.y &&
      p.x < ((pj.x - pi.x) * (p.y - pi.y)) / (pj.y - pi.y) + pi.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

export interface HeadPairDistance {
  readonly a: SprinklerHeadData;
  readonly b: SprinklerHeadData;
  readonly distanceMm: number;
  readonly distanceFt: number;
}

/**
 * Adjacent orthogonal/grid sprinkler pairs inside a room (relaxed Gabriel graph):
 * Two heads A and B are considered an adjacent spacing pair when no third head C subtends
 * an angle ∠ACB >= 80° (cos(∠ACB) <= cos(80°) ≈ 0.1736).
 * This yields exact branch-line and cross-line spacing edges (S and L) for both exact
 * rectangular grids and slightly armover-offset parallelograms while excluding false-positive diagonals.
 */
const DIAGONAL_COS_THRESHOLD = Math.cos((80 * Math.PI) / 180);

export function gabrielHeadPairs(heads: readonly SprinklerHeadData[]): readonly HeadPairDistance[] {
  const pairs: HeadPairDistance[] = [];
  const n = heads.length;
  for (let i = 0; i < n; i += 1) {
    const a = heads[i];
    if (!a) continue;
    for (let j = i + 1; j < n; j += 1) {
      const b = heads[j];
      if (!b) continue;
      const distMm = Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y);
      let blocked = false;
      for (let k = 0; k < n; k += 1) {
        if (k === i || k === j) continue;
        const c = heads[k];
        if (!c) continue;
        const vax = a.position.x - c.position.x;
        const vay = a.position.y - c.position.y;
        const vbx = b.position.x - c.position.x;
        const vby = b.position.y - c.position.y;
        const la = Math.hypot(vax, vay);
        const lb = Math.hypot(vbx, vby);
        if (la <= 1e-6 || lb <= 1e-6) continue;
        const cosAngle = (vax * vbx + vay * vby) / (la * lb);
        if (cosAngle <= DIAGONAL_COS_THRESHOLD) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        pairs.push({ a, b, distanceMm: distMm, distanceFt: mmToFt(distMm) });
      }
    }
  }
  return pairs;
}

export interface WallGapFinding {
  readonly kind: "too_far" | "too_close";
  readonly headId?: string;
  readonly headMark?: string;
  readonly point: Vec2;
  readonly distanceMm: number;
  readonly distanceFt: number;
  readonly distanceIn: number;
  readonly limitMm: number;
}

/**
 * Evaluate NFPA 13 wall-distance constraints for a room polygon:
 * 1. Minimum distance from any head to any wall edge >= 4 in. (102 mm), NFPA 13 §10.2.5.3.1.
 * 2. Maximum distance from walls <= S_max / 2 perpendicularly (NFPA 13 §10.2.5.2.1),
 *    checked by sampling every wall edge and verifying coverage along the edge (inset by S_max/2
 *    near corners so orthogonal corner coverage within S_max/2 on both walls is respected, plus
 *    corner reach <= 0.75 * S_max per NFPA 13 §10.2.5.2.3).
 */
export function evaluateWallDistances(
  outline: readonly Vec2[],
  heads: readonly SprinklerHeadData[],
  limits: EffectiveSpacingLimits,
): readonly WallGapFinding[] {
  if (outline.length < 3 || heads.length === 0) return [];
  const findings: WallGapFinding[] = [];
  const n = outline.length;

  // 1. Check minimum 4 in. (102 mm) clearance from any head to any room wall.
  for (const h of heads) {
    let minEdgeDist = Infinity;
    for (let i = 0; i < n; i += 1) {
      const a = outline[i];
      const b = outline[(i + 1) % n];
      if (!a || !b) continue;
      const d = pointToSegmentDistMm(h.position, a, b);
      if (d < minEdgeDist) minEdgeDist = d;
    }
    if (minEdgeDist < limits.minWallDistanceMm - EPS_MM) {
      findings.push({
        kind: "too_close",
        headId: h.id,
        headMark: h.mark,
        point: h.position,
        distanceMm: minEdgeDist,
        distanceFt: mmToFt(minEdgeDist),
        distanceIn: mmToIn(minEdgeDist),
        limitMm: limits.minWallDistanceMm,
      });
    }
  }

  // 2. Check maximum distance to walls along every room boundary edge.
  // A sprinkler at perpendicular distance <= wallMax (S/2) and within S/2 along the wall
  // covers that wall point within sqrt(2) * wallMax; at the point directly perpendicular
  // to the wall (or mid-span between heads), perpendicular distance <= wallMax is required.
  // For each wall edge AB, check:
  //   (a) If edge length > 0, find the worst uncovered sample point along AB:
  //       At sample point Q on edge AB, Q is covered by head H if the perpendicular distance
  //       from H to line AB is <= wallMax + EPS AND projection distance along AB from Q to H
  //       is <= wallMax + EPS (i.e. Chebyshev box of half-width S/2 around H in the wall's frame).
  //       For a corner vertex V, NFPA 13 §10.2.5.2.3 allows distance <= 0.75 * S_max.
  const wallMax = limits.maxWallDistanceMm;
  const cornerMax = limits.maxSpacingMm * 0.75;
  let worstTooFar: WallGapFinding | null = null;

  for (let i = 0; i < n; i += 1) {
    const a = outline[i];
    const b = outline[(i + 1) % n];
    if (!a || !b) continue;
    const edgeLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (edgeLen < 50) continue;
    const ux = (b.x - a.x) / edgeLen;
    const uy = (b.y - a.y) / edgeLen;
    const steps = Math.max(4, Math.ceil(edgeLen / 500));

    for (let s = 0; s <= steps; s += 1) {
      const frac = s / steps;
      const q: Vec2 = { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac };
      const isCorner = s === 0 || s === steps;
      let covered = false;
      let bestPerpOrDist = Infinity;

      for (const h of heads) {
        const dx = h.position.x - q.x;
        const dy = h.position.y - q.y;
        const along = Math.abs(dx * ux + dy * uy);
        const perp = Math.abs(-dx * uy + dy * ux);
        const euclid = Math.hypot(dx, dy);

        if (isCorner) {
          if ((along <= wallMax + EPS_MM && perp <= wallMax + EPS_MM) || euclid <= cornerMax + EPS_MM) {
            covered = true;
            break;
          }
          const excessDist = Math.max(perp, along);
          if (excessDist < bestPerpOrDist) bestPerpOrDist = excessDist;
        } else {
          if (along <= wallMax + EPS_MM && perp <= wallMax + EPS_MM) {
            covered = true;
            break;
          }
          const eff = Math.max(perp, along);
          if (eff < bestPerpOrDist) bestPerpOrDist = eff;
        }
      }

      if (!covered && bestPerpOrDist > wallMax + EPS_MM) {
        if (!worstTooFar || bestPerpOrDist > worstTooFar.distanceMm) {
          worstTooFar = {
            kind: "too_far",
            point: q,
            distanceMm: bestPerpOrDist,
            distanceFt: mmToFt(bestPerpOrDist),
            distanceIn: mmToIn(bestPerpOrDist),
            limitMm: wallMax,
          };
        }
      }
    }
  }

  if (worstTooFar) findings.push(worstTooFar);
  return findings;
}

export interface RoomCoverageEvaluation {
  readonly space: SpaceHazardInfo;
  readonly heads: readonly SprinklerHeadData[];
  readonly effectiveLimits: EffectiveSpacingLimits | null;
  readonly actualAreaPerHeadFt2: number | null;
  readonly maxAreaExceeded: boolean;
  readonly overSpacedPairs: readonly HeadPairDistance[];
  readonly coldSolderPairs: readonly HeadPairDistance[];
  readonly wallFindings: readonly WallGapFinding[];
  readonly unprotected: boolean;
  readonly missingHazardClass: boolean;
}

/** Per-model cached index of rooms/spaces and their contained sprinkler heads (`WeakMap` over immutable elements map). */
export interface SprinklerSpatialIndex {
  readonly heads: readonly SprinklerHeadData[];
  readonly spaces: readonly SpaceHazardInfo[];
  readonly headsBySpaceId: ReadonlyMap<string, readonly SprinklerHeadData[]>;
  readonly spaceByHeadId: ReadonlyMap<string, SpaceHazardInfo>;
  readonly evaluationsBySpaceId: ReadonlyMap<string, RoomCoverageEvaluation>;
}

const spatialIndexCache = new WeakMap<Readonly<Record<string, BimElement>>, SprinklerSpatialIndex>();

export function sprinklerSpatialIndexOf(model: Pick<ModelState, "elements">): SprinklerSpatialIndex {
  const hit = spatialIndexCache.get(model.elements);
  if (hit) return hit;

  const levelIdByName = new Map<string, string>();
  for (const lvl of elementsOfKind(model.elements, "level")) {
    if (!isLiveElement(lvl)) continue;
    levelIdByName.set(lvl.name, lvl.id);
    levelIdByName.set(lvl.id, lvl.id);
  }

  const heads = listSprinklerHeads(model);
  const spaces: SpaceHazardInfo[] = [];
  for (const el of Object.values(model.elements)) {
    if (!isLiveElement(el)) continue;
    if (el.kind === "room" || el.kind === "space") {
      spaces.push(resolveSpaceHazard(el, levelIdByName));
    }
  }
  spaces.sort((a, b) => (a.number !== b.number ? a.number.localeCompare(b.number) : a.elementId.localeCompare(b.elementId)));

  const headsBySpaceId = new Map<string, SprinklerHeadData[]>();
  const spaceByHeadId = new Map<string, SpaceHazardInfo>();
  for (const sp of spaces) headsBySpaceId.set(sp.elementId, []);

  // Group spaces by level for fast lookup without scanning unrelated storeys.
  const spacesByLevel = new Map<string, SpaceHazardInfo[]>();
  for (const sp of spaces) {
    if (!sp.levelId || sp.outline.length < 3) continue;
    let list = spacesByLevel.get(sp.levelId);
    if (!list) {
      list = [];
      spacesByLevel.set(sp.levelId, list);
    }
    list.push(sp);
  }

  for (const head of heads) {
    const candidates = spacesByLevel.get(head.levelId) ?? [];
    for (const sp of candidates) {
      if (pointInPolygon(head.position, sp.outline)) {
        headsBySpaceId.get(sp.elementId)?.push(head);
        if (!spaceByHeadId.has(head.id)) spaceByHeadId.set(head.id, sp);
        break;
      }
    }
  }

  const evaluationsBySpaceId = new Map<string, RoomCoverageEvaluation>();
  for (const sp of spaces) {
    const roomHeads = headsBySpaceId.get(sp.elementId) ?? [];
    const evalResult = evaluateRoomCoverage(sp, roomHeads);
    evaluationsBySpaceId.set(sp.elementId, evalResult);
  }

  const built: SprinklerSpatialIndex = {
    heads,
    spaces,
    headsBySpaceId,
    spaceByHeadId,
    evaluationsBySpaceId,
  };
  spatialIndexCache.set(model.elements, built);
  return built;
}

export function evaluateRoomCoverage(
  space: SpaceHazardInfo,
  heads: readonly SprinklerHeadData[],
): RoomCoverageEvaluation {
  const missingHazardClass = space.hazardClass === null && (heads.length > 0 || space.protectionRequired);
  const unprotected =
    space.hazardClass !== null &&
    space.hazardClass !== "unprotected_exempt" &&
    space.protectionRequired &&
    heads.length === 0;

  let effectiveLimits = space.limits;
  if (effectiveLimits && heads.length > 0) {
    // If every head in the room carries an explicit listed area/spacing (e.g. extended coverage or ESFR),
    // use the most restrictive listed limit across the room's heads.
    const allHaveListedArea = heads.every((h) => h.listedMaxAreaFt2 !== null);
    const allHaveListedSpacing = heads.every((h) => h.listedMaxSpacingFt !== null);
    const listedArea = allHaveListedArea
      ? Math.min(...heads.map((h) => h.listedMaxAreaFt2 ?? Infinity))
      : null;
    const listedSpacing = allHaveListedSpacing
      ? Math.min(...heads.map((h) => h.listedMaxSpacingFt ?? Infinity))
      : null;
    if (listedArea !== null || listedSpacing !== null) {
      effectiveLimits = effectiveSpacingLimits(effectiveLimits.hazardClass, effectiveLimits.ceilingConstruction, {
        listedMaxAreaFt2: listedArea,
        listedMaxSpacingFt: listedSpacing,
        densityGpmFt2: effectiveLimits.densityGpmFt2,
        remoteAreaFt2: effectiveLimits.remoteAreaFt2,
      });
    }
  }

  const actualAreaPerHeadFt2 = heads.length > 0 && space.areaFt2 > 0 ? space.areaFt2 / heads.length : null;
  const maxAreaExceeded =
    effectiveLimits !== null &&
    actualAreaPerHeadFt2 !== null &&
    actualAreaPerHeadFt2 > effectiveLimits.maxAreaFt2 + 0.05;

  // Cold soldering: check ALL head pairs in room for Euclidean distance < minSpacingMm.
  const coldSolderPairs: HeadPairDistance[] = [];
  if (effectiveLimits && heads.length >= 2) {
    for (let i = 0; i < heads.length; i += 1) {
      const a = heads[i];
      if (!a) continue;
      for (let j = i + 1; j < heads.length; j += 1) {
        const b = heads[j];
        if (!b) continue;
        const dMm = Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y);
        if (dMm < effectiveLimits.minSpacingMm - EPS_MM) {
          coldSolderPairs.push({ a, b, distanceMm: dMm, distanceFt: mmToFt(dMm) });
        }
      }
    }
  }

  // Max spacing: Gabriel-neighbor pairs exceeding maxSpacingMm.
  const overSpacedPairs: HeadPairDistance[] = [];
  if (effectiveLimits && heads.length >= 2) {
    for (const pair of gabrielHeadPairs(heads)) {
      if (pair.distanceMm > effectiveLimits.maxSpacingMm + EPS_MM) {
        overSpacedPairs.push(pair);
      }
    }
  }

  const wallFindings =
    effectiveLimits && heads.length > 0 && space.outline.length >= 3
      ? evaluateWallDistances(space.outline, heads, effectiveLimits)
      : [];

  return {
    space,
    heads,
    effectiveLimits,
    actualAreaPerHeadFt2,
    maxAreaExceeded,
    overSpacedPairs,
    coldSolderPairs,
    wallFindings,
    unprotected,
    missingHazardClass,
  };
}
