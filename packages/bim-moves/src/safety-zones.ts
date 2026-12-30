// SPDX-License-Identifier: Apache-2.0
import {
  containsPoint,
  readSafetyZones,
  resolveSafetyZonePolicy,
  resolveSafetyZoneQueryWindow,
  safetyZoneKindLabel,
  safetyZoneTriggerMatches,
  safetyZoneWindowsOverlap,
  type ModelState,
  type SafetyZoneActivity,
  type SafetyZoneKind,
  type SafetyZoneRecord,
  type SafetyZoneRule,
  type SafetyZoneSubject,
  type SafetyZoneTrigger,
  type SiteZoneStage,
  type Vec2,
} from "@permitzip/bim-kernel";
import { aabbOfPoints, aabbOverlap, loftConvex, p3, type Convex, type P3 } from "@permitzip/bim-lint";
import { legsOf } from "./drive-path";
import { byCodePoint, moveScene, slideLine, type StraightMove } from "./moves";
import { turnLine, type TurnMove } from "./move-turn";
import type { VehicleMove, VehiclePiece } from "./move-vehicle";
import { slideContactInterval } from "./slide-contact";
import { sweepTurn } from "./turn-contact";

/** Standing or stationary presence at a point on a level (e.g. a worker or parked plant). */
export interface StandingSafetyMotion {
  readonly kind: "standing";
  readonly levelId: string;
  readonly at: { readonly x: number; readonly y: number; readonly zMm?: number };
  /** Horizontal body radius in mm (default 300 mm for people, 0 for machines). */
  readonly radiusMm?: number;
  /** Vertical extent above `zMm` / floor in mm (default 1800 mm). */
  readonly heightMm?: number;
}

/** Polyline path on a level (e.g. a walking worker or moving mobile plant). */
export interface PathSafetyMotion {
  readonly kind: "path";
  readonly levelId: string;
  readonly points: readonly { readonly x: number; readonly y: number }[];
  /** Horizontal body radius in mm (default 300 mm for people, 0 for machines). */
  readonly radiusMm?: number;
  /** Bottom elevation offset above level floor in mm (default 0). */
  readonly bottomMm?: number;
  /** Vertical height above bottom in mm (default 1800 mm). */
  readonly heightMm?: number;
  /** True when the subject is reversing along the path. */
  readonly reversing?: boolean;
}

export type SafetyZoneMotion =
  | StandingSafetyMotion
  | PathSafetyMotion
  | VehicleMove
  | StraightMove
  | TurnMove;

/** When a motion or presence occurs, matched against each zone's active time window. */
export type SafetyZoneWhen =
  | { readonly at: string }
  | { readonly from?: string; readonly to?: string }
  | { readonly stageId: string };

export interface SafetyZoneCheckRequest {
  readonly subject: SafetyZoneSubject;
  readonly motion: SafetyZoneMotion;
  /** Omitted: overlaps every time window. Provided: only zones live during `when` are active. */
  readonly when?: SafetyZoneWhen;
  /**
   * Additional active hazard triggers occurring during the check (for example
   * `["slewing"]` when checking a standing worker beside a slewing excavator).
   */
  readonly activeTriggers?: readonly SafetyZoneTrigger[];
}

/** Exact geometric witness for a breach or warning, citing the breached safety zone. */
export interface SafetyZoneWitness {
  readonly zoneId: string;
  readonly piece?: string;
  readonly enterMm?: number;
  readonly exitMm?: number;
  readonly enterDeg?: number;
  readonly exitDeg?: number;
  readonly atMm: { readonly x: number; readonly y: number; readonly z: number };
}

/** One breach (`policy: "exclude"`, `severity: "error"`) or warning (`policy: "warn"`, `severity: "warning"`). */
export interface SafetyZoneBreach {
  readonly zoneId: string;
  readonly zoneName: string;
  readonly zoneKind: SafetyZoneKind;
  readonly severity: "error" | "warning";
  readonly policy: "exclude" | "warn";
  readonly matchedRule: SafetyZoneRule;
  readonly trigger: SafetyZoneTrigger;
  readonly window: { readonly from?: string; readonly to?: string; readonly stage?: SiteZoneStage };
  readonly subject: SafetyZoneSubject;
  readonly witness: SafetyZoneWitness;
  readonly summary: string;
}

/** A live zone entered by a subject whose matched rule explicitly permits entry (e.g. a signaller). */
export interface SafetyZonePermitted {
  readonly zoneId: string;
  readonly zoneName: string;
  readonly zoneKind: SafetyZoneKind;
  readonly matchedRule: SafetyZoneRule;
  readonly window: { readonly from?: string; readonly to?: string; readonly stage?: SiteZoneStage };
}

export interface SafetyZoneCheckAnswer {
  readonly state: "clear" | "warn" | "breached" | "not-proven";
  readonly breaches: readonly SafetyZoneBreach[];
  readonly warnings: readonly SafetyZoneBreach[];
  readonly permitted: readonly SafetyZonePermitted[];
  /** Ids of live safety zones evaluated against the motion. */
  readonly checkedZones: readonly string[];
  /** Unreadable zones or input issues that could not be evaluated. */
  readonly skipped: readonly string[];
  readonly basis: { readonly modelId: string; readonly revision: number };
}

const EPS = 1e-6;
const DEFAULT_PERSON_RADIUS_MM = 300;
const DEFAULT_HEIGHT_MM = 1800;

function cross2(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointInTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const c1 = cross2(a, b, p);
  const c2 = cross2(b, c, p);
  const c3 = cross2(c, a, p);
  return c1 >= -EPS && c2 >= -EPS && c3 >= -EPS;
}

/** Ear-clipping triangulation of a simple counter-clockwise 2D polygon ring. */
function triangulateRing(ring: readonly Vec2[]): readonly (readonly [Vec2, Vec2, Vec2])[] {
  // Remove collinear consecutive vertices first.
  const pts: Vec2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const prev = ring[(i - 1 + ring.length) % ring.length];
    const curr = ring[i];
    const next = ring[(i + 1) % ring.length];
    if (!prev || !curr || !next) continue;
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) < EPS) continue;
    if (Math.abs(cross2(prev, curr, next)) > EPS) pts.push(curr);
  }
  if (pts.length < 3) return [];
  const tris: [Vec2, Vec2, Vec2][] = [];
  const work = [...pts];
  let guard = work.length * work.length + 16;
  while (work.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < work.length; i++) {
      const prev = work[(i - 1 + work.length) % work.length];
      const curr = work[i];
      const next = work[(i + 1) % work.length];
      if (!prev || !curr || !next) continue;
      if (cross2(prev, curr, next) <= EPS) continue;
      let containsOther = false;
      for (let j = 0; j < work.length; j++) {
        if (j === i || j === (i - 1 + work.length) % work.length || j === (i + 1) % work.length) continue;
        const other = work[j];
        if (other && pointInTriangle(other, prev, curr, next)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        tris.push([prev, curr, next]);
        work.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  const [w0, w1, w2] = work;
  if (work.length === 3 && w0 && w1 && w2 && Math.abs(cross2(w0, w1, w2)) > EPS) {
    tris.push([w0, w1, w2]);
  }
  return tris;
}

/** Extrude a safety zone's polygons into exact convex 3D prisms for continuous swept-contact tests. */
function zonePrisms(zone: SafetyZoneRecord, openTopFallbackMm: number): Convex[] {
  const z0 = zone.bottomMm;
  const z1 = zone.topMm !== null ? zone.topMm : Math.max(z0 + 1000, openTopFallbackMm);
  if (!(z1 > z0)) return [];
  const out: Convex[] = [];
  for (const ring of zone.polygons) {
    for (const [a, b, c] of triangulateRing(ring)) {
      out.push(loftConvex(
        [p3(a.x, a.y, z0), p3(b.x, b.y, z0), p3(c.x, c.y, z0)],
        [p3(a.x, a.y, z1), p3(b.x, b.y, z1), p3(c.x, c.y, z1)],
      ));
    }
  }
  return out;
}

function distPointToSeg(p: Vec2, a: Vec2, b: Vec2): { readonly dist: number; readonly closest: Vec2 } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 0) return { dist: Math.hypot(p.x - a.x, p.y - a.y), closest: a };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const cx = a.x + t * dx;
  const cy = a.y + t * dy;
  return { dist: Math.hypot(p.x - cx, p.y - cy), closest: { x: cx, y: cy } };
}

function pointVsRing(at: Vec2, radiusMm: number, ring: readonly Vec2[]): Vec2 | null {
  if (containsPoint(ring, at)) return at;
  let bestDist = Infinity;
  let bestPt: Vec2 | null = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const hit = distPointToSeg(at, a, b);
    if (hit.dist < bestDist) {
      bestDist = hit.dist;
      bestPt = hit.closest;
    }
  }
  return bestDist <= radiusMm + EPS && bestPt ? bestPt : null;
}

/** Exact interval `[t0, t1]` inside `[0, 1]` where moving point `A + t*(B-A)` lies within `r` of point `P`. */
function segPointInterval(a: Vec2, d: Vec2, p: Vec2, r: number): [number, number] | null {
  const fx = a.x - p.x;
  const fy = a.y - p.y;
  const qa = d.x * d.x + d.y * d.y;
  const qb = 2 * (fx * d.x + fy * d.y);
  const qc = fx * fx + fy * fy - r * r;
  if (qa <= EPS * EPS) return qc <= EPS ? [0, 1] : null;
  const disc = qb * qb - 4 * qa * qc;
  if (disc < -EPS) return null;
  const root = Math.sqrt(Math.max(0, disc));
  const t0 = Math.max(0, (-qb - root) / (2 * qa));
  const t1 = Math.min(1, (-qb + root) / (2 * qa));
  return t0 <= t1 + EPS ? [t0, Math.max(t0, t1)] : null;
}

/** Exact interval `[t0, t1]` inside `[0, 1]` where moving point `A + t*(B-A)` lies within `r` of segment `U -> V`. */
function segEdgeInterval(a: Vec2, d: Vec2, u: Vec2, v: Vec2, r: number): [number, number] | null {
  const ex = v.x - u.x;
  const ey = v.y - u.y;
  const elen = Math.hypot(ex, ey);
  if (elen <= EPS) return segPointInterval(a, d, u, r);
  const ux = ex / elen;
  const uy = ey / elen;
  // Normal to edge: (-uy, ux)
  const nx = -uy;
  const ny = ux;
  const ox = a.x - u.x;
  const oy = a.y - u.y;
  // Signed lateral distance: lat(t) = lat0 + t * latD
  const lat0 = ox * nx + oy * ny;
  const latD = d.x * nx + d.y * ny;
  // Longitudinal coordinate along edge: s(t) = s0 + t * sD in [0, elen]
  const s0 = ox * ux + oy * uy;
  const sD = d.x * ux + d.y * uy;

  const clipLinear = (c0: number, cD: number, lo: number, hi: number): [number, number] | null => {
    if (Math.abs(cD) <= EPS) return c0 >= lo - EPS && c0 <= hi + EPS ? [0, 1] : null;
    const a1 = (lo - c0) / cD;
    const a2 = (hi - c0) / cD;
    const t0 = Math.max(0, Math.min(a1, a2));
    const t1 = Math.min(1, Math.max(a1, a2));
    return t0 <= t1 + EPS ? [t0, Math.max(t0, t1)] : null;
  };

  let bestLo = Infinity;
  let bestHi = -Infinity;
  const merge = (iv: [number, number] | null) => {
    if (!iv) return;
    if (iv[0] < bestLo) bestLo = iv[0];
    if (iv[1] > bestHi) bestHi = iv[1];
  };

  // Strip where |lat(t)| <= r AND 0 <= s(t) <= elen
  const latIv = clipLinear(lat0, latD, -r, r);
  const sIv = clipLinear(s0, sD, 0, elen);
  if (latIv && sIv) {
    const t0 = Math.max(latIv[0], sIv[0]);
    const t1 = Math.min(latIv[1], sIv[1]);
    if (t0 <= t1 + EPS) merge([t0, Math.max(t0, t1)]);
  }
  // Endpoint discs at u and v
  merge(segPointInterval(a, d, u, r));
  merge(segPointInterval(a, d, v, r));

  return bestLo <= bestHi ? [bestLo, bestHi] : null;
}

function pathVsZone(
  points: readonly Vec2[],
  radiusMm: number,
  zBottomMm: number,
  zTopMm: number,
  zone: SafetyZoneRecord,
): SafetyZoneWitness | null {
  const zoneTop = zone.topMm ?? Infinity;
  if (zTopMm < zone.bottomMm - EPS || zBottomMm > zoneTop + EPS) return null;
  const zMid = Math.max(zBottomMm, zone.bottomMm);

  let bestEnter = Infinity;
  let bestExit = -Infinity;
  let bestAt: Vec2 | null = null;
  let cumMm = 0;

  for (let s = 0; s < points.length - 1; s++) {
    const a = points[s];
    const b = points[s + 1];
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen <= EPS) continue;

    for (const ring of zone.polygons) {
      let segEnter = Infinity;
      let segExit = -Infinity;
      const startInside = containsPoint(ring, a);
      const endInside = containsPoint(ring, b);
      if (startInside) {
        segEnter = 0;
        segExit = Math.max(segExit, 0);
      }
      if (endInside) {
        segExit = 1;
        segEnter = Math.min(segEnter, 1);
      }
      for (let i = 0; i < ring.length; i++) {
        const u = ring[i];
        const v = ring[(i + 1) % ring.length];
        if (!u || !v) continue;
        const iv = segEdgeInterval(a, { x: dx, y: dy }, u, v, radiusMm);
        if (iv) {
          segEnter = Math.min(segEnter, iv[0]);
          segExit = Math.max(segExit, iv[1]);
        }
      }
      if (segEnter <= segExit) {
        const enterMm = cumMm + segEnter * segLen;
        const exitMm = cumMm + segExit * segLen;
        if (enterMm < bestEnter) {
          bestEnter = enterMm;
          bestAt = { x: a.x + segEnter * dx, y: a.y + segEnter * dy };
        }
        bestExit = Math.max(bestExit, exitMm);
      }
    }
    cumMm += segLen;
  }

  if (bestAt === null) return null;
  return {
    zoneId: zone.id,
    enterMm: Math.round(bestEnter * 1000) / 1000,
    exitMm: Math.round(bestExit * 1000) / 1000,
    atMm: { x: Math.round(bestAt.x * 1000) / 1000, y: Math.round(bestAt.y * 1000) / 1000, z: Math.round(zMid * 1000) / 1000 },
  };
}

function solidCentroid(c: Convex): P3 {
  let x = 0, y = 0, z = 0;
  for (const p of c.points) { x += p.x; y += p.y; z += p.z; }
  const n = Math.max(1, c.points.length);
  return p3(x / n, y / n, z / n);
}

function translateSolid(c: Convex, dir: P3, s: number): Convex {
  return { ...c, points: c.points.map((p) => p3(p.x + s * dir.x, p.y + s * dir.y, p.z + s * dir.z)) };
}

function rotatePointZ(p: P3, pivot: P3, deg: number): P3 {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = p.x - pivot.x;
  const dy = p.y - pivot.y;
  return p3(pivot.x + c * dx - s * dy, pivot.y + s * dx + c * dy, p.z);
}

function vehiclePiecePrism(piece: VehiclePiece, pose: { x: number; y: number; headingDeg: number }, floorMm: number): Convex {
  const rad = (pose.headingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const world = (lx: number, ly: number, lz: number): P3 =>
    p3(pose.x + cos * lx - sin * ly, pose.y + sin * lx + cos * ly, floorMm + lz);
  const [x0, x1] = piece.x;
  const [y0, y1] = piece.y;
  const [z0, z1] = piece.z;
  return loftConvex(
    [world(x0, y0, z0), world(x1, y0, z0), world(x1, y1, z0), world(x0, y1, z0)],
    [world(x0, y0, z1), world(x1, y0, z1), world(x1, y1, z1), world(x0, y1, z1)],
  );
}

function midInterval(iv: readonly [number, number]): number {
  return (iv[0] + iv[1]) / 2;
}

function formatWindowWords(w: { readonly from?: string; readonly to?: string; readonly stage?: SiteZoneStage }): string {
  if (w.stage) return `stage "${w.stage.name}" (${w.from ?? "..."} to ${w.to ?? "..."})`;
  if (w.from !== undefined || w.to !== undefined) return `${w.from ?? "..."} to ${w.to ?? "..."}`;
  return "always";
}

function formatSubjectWords(s: SafetyZoneSubject): string {
  return s.role ? `${s.category} (${s.role})` : s.category;
}

function breachSummary(
  zone: SafetyZoneRecord,
  policy: "exclude" | "warn",
  subject: SafetyZoneSubject,
  witness: SafetyZoneWitness,
): string {
  const verb = policy === "exclude" ? "breaches" : "triggers warning in";
  const where = witness.enterDeg !== undefined
    ? `at ${witness.enterDeg.toFixed(1)} deg`
    : witness.enterMm !== undefined
      ? `at ${Math.round(witness.enterMm)} mm travel`
      : `at (${Math.round(witness.atMm.x)}, ${Math.round(witness.atMm.y)}) mm`;
  const piece = witness.piece ? ` (piece ${witness.piece})` : "";
  return `${formatSubjectWords(subject)} ${verb} ${safetyZoneKindLabel(zone.kind).toLowerCase()} "${zone.name}" (${zone.id}) ${where}${piece}; live ${formatWindowWords(zone.window)}.`;
}

/**
 * Check a move (straight slide, turn/slew, steered vehicle, polyline path) or
 * stationary presence against every live operational site-safety zone in the
 * model. Reports breaches (`exclude`) and warnings (`warn`) citing the zone as
 * the witness, while respecting explicit `permit` rules (such as a signaller)
 * and inactive time windows or triggers.
 */
export function checkSafetyZoneMove(model: ModelState, request: SafetyZoneCheckRequest): SafetyZoneCheckAnswer {
  const basis = { modelId: model.modelId, revision: Number(model.revision) };
  const empty = (state: SafetyZoneCheckAnswer["state"], skipped: readonly string[]): SafetyZoneCheckAnswer => ({
    state, breaches: [], warnings: [], permitted: [], checkedZones: [], skipped, basis,
  });

  const queryWin = resolveSafetyZoneQueryWindow(model.elements, request.when);
  if ("problem" in queryWin) return empty("not-proven", [queryWin.problem]);

  const { zones, skipped: zoneSkipped } = readSafetyZones(model);
  const skipped = [...zoneSkipped];
  const extraTriggers: readonly SafetyZoneActivity[] = (request.activeTriggers ?? []).filter((t): t is Exclude<SafetyZoneTrigger, "always"> => t !== "always");

  const liveZones = zones.filter((z) => safetyZoneWindowsOverlap(z.window, queryWin.span));
  const breaches: SafetyZoneBreach[] = [];
  const warnings: SafetyZoneBreach[] = [];
  const permitted: SafetyZonePermitted[] = [];
  const checkedZones: string[] = [];

  const recordOutcome = (zone: SafetyZoneRecord, witness: SafetyZoneWitness, resolved: NonNullable<ReturnType<typeof resolveSafetyZonePolicy>>) => {
    const win = {
      ...(zone.window.from !== undefined ? { from: zone.window.from } : {}),
      ...(zone.window.to !== undefined ? { to: zone.window.to } : {}),
      ...(zone.window.stage ? { stage: zone.window.stage } : {}),
    };
    if (resolved.policy === "permit") {
      permitted.push({ zoneId: zone.id, zoneName: zone.name, zoneKind: zone.kind, matchedRule: resolved.matchedRule, window: win });
      return;
    }
    const row: SafetyZoneBreach = {
      zoneId: zone.id,
      zoneName: zone.name,
      zoneKind: zone.kind,
      severity: resolved.policy === "exclude" ? "error" : "warning",
      policy: resolved.policy,
      matchedRule: resolved.matchedRule,
      trigger: zone.trigger,
      window: win,
      subject: request.subject,
      witness,
      summary: breachSummary(zone, resolved.policy, request.subject, witness),
    };
    if (resolved.policy === "exclude") breaches.push(row);
    else warnings.push(row);
  };

  const { motion } = request;

  if (motion.kind === "standing") {
    const level = model.elements[motion.levelId];
    if (level?.kind !== "level") return empty("not-proven", [...skipped, `Level "${motion.levelId}" was not found.`]);
    const radiusMm = motion.radiusMm ?? (request.subject.category === "people" ? DEFAULT_PERSON_RADIUS_MM : 0);
    const heightMm = motion.heightMm ?? DEFAULT_HEIGHT_MM;
    const z0 = level.elevationMm + (motion.at.zMm ?? 0);
    const z1 = z0 + heightMm;
    const activities: readonly SafetyZoneActivity[] = ["stationary", ...extraTriggers];

    for (const zone of liveZones) {
      if (!safetyZoneTriggerMatches(zone.trigger, activities)) continue;
      const resolved = resolveSafetyZonePolicy(zone.rules, request.subject);
      if (!resolved) continue;
      checkedZones.push(zone.id);
      const zoneTop = zone.topMm ?? Infinity;
      if (z1 < zone.bottomMm - EPS || z0 > zoneTop + EPS) continue;
      for (const ring of zone.polygons) {
        const hit = pointVsRing(motion.at, radiusMm, ring);
        if (hit) {
          recordOutcome(zone, {
            zoneId: zone.id,
            atMm: { x: Math.round(hit.x * 1000) / 1000, y: Math.round(hit.y * 1000) / 1000, z: Math.round(Math.max(z0, zone.bottomMm) * 1000) / 1000 },
          }, resolved);
          break;
        }
      }
    }
  } else if (motion.kind === "path") {
    const level = model.elements[motion.levelId];
    if (level?.kind !== "level") return empty("not-proven", [...skipped, `Level "${motion.levelId}" was not found.`]);
    if (motion.points.length < 2) return empty("not-proven", [...skipped, "A path motion requires at least 2 waypoints."]);
    const radiusMm = motion.radiusMm ?? (request.subject.category === "people" ? DEFAULT_PERSON_RADIUS_MM : 0);
    const z0 = level.elevationMm + (motion.bottomMm ?? 0);
    const z1 = z0 + (motion.heightMm ?? DEFAULT_HEIGHT_MM);
    const activities: readonly SafetyZoneActivity[] = [
      "moving",
      ...(motion.reversing ? ["reversing" as const] : []),
      ...extraTriggers,
    ];

    for (const zone of liveZones) {
      if (!safetyZoneTriggerMatches(zone.trigger, activities)) continue;
      const resolved = resolveSafetyZonePolicy(zone.rules, request.subject);
      if (!resolved) continue;
      checkedZones.push(zone.id);
      const witness = pathVsZone(motion.points, radiusMm, z0, z1, zone);
      if (witness) recordOutcome(zone, witness, resolved);
    }
  } else if (motion.kind === "slide") {
    const part = model.elements[motion.partId];
    const scene = moveScene(model, motion, [], part, motion.restsOn);
    const dir = part?.kind === "part" ? slideLine(part, motion.localAxis, undefined) : null;
    const length = Math.abs(motion.toMm - motion.fromMm);
    if (!dir || !Number.isFinite(length) || scene.moving.grade === "unknown" || scene.moving.pieces.length === 0) {
      return empty("not-proven", [...skipped, `Moving part "${motion.partId}" could not be resolved for slide check.`]);
    }
    const delta = motion.toMm >= motion.fromMm ? dir : p3(-dir.x, -dir.y, -dir.z);
    const startSolids = scene.moving.pieces.map((c) => translateSolid(c, dir, motion.fromMm));
    const sweptBox = aabbOfPoints(startSolids.flatMap((s) => [...s.points, ...translateSolid(s, delta, length).points]));
    const activities: readonly SafetyZoneActivity[] = [
      "moving",
      ...(motion.toMm < motion.fromMm ? ["reversing" as const] : []),
      ...extraTriggers,
    ];

    for (const zone of liveZones) {
      if (!safetyZoneTriggerMatches(zone.trigger, activities)) continue;
      const resolved = resolveSafetyZonePolicy(zone.rules, request.subject);
      if (!resolved) continue;
      checkedZones.push(zone.id);
      const prisms = zonePrisms(zone, sweptBox.max.z + 1000);
      let best: { enterMm: number; exitMm: number; atMm: P3 } | null = null;
      for (const zp of prisms) {
        if (!aabbOverlap(aabbOfPoints(zp.points), sweptBox)) continue;
        for (const solid of startSolids) {
          const span = slideContactInterval(solid, zp, delta, length);
          if (!span) continue;
          if (!best || span[0] < best.enterMm) {
            const c = solidCentroid(translateSolid(solid, delta, span[0]));
            best = { enterMm: span[0], exitMm: span[1], atMm: c };
          } else {
            best.exitMm = Math.max(best.exitMm, span[1]);
          }
        }
      }
      if (best) {
        recordOutcome(zone, {
          zoneId: zone.id,
          enterMm: Math.round(best.enterMm * 1000) / 1000,
          exitMm: Math.round(best.exitMm * 1000) / 1000,
          atMm: { x: Math.round(best.atMm.x * 1000) / 1000, y: Math.round(best.atMm.y * 1000) / 1000, z: Math.round(best.atMm.z * 1000) / 1000 },
        }, resolved);
      }
    }
  } else if (motion.kind === "turn") {
    const part = model.elements[motion.partId];
    const scene = moveScene(model, motion, [], part, motion.restsOn);
    const line = part?.kind === "part" ? turnLine(model, part, motion, undefined) : null;
    if (!line || !Number.isFinite(motion.fromDeg) || !Number.isFinite(motion.toDeg) || scene.moving.grade === "unknown" || scene.moving.pieces.length === 0) {
      return empty("not-proven", [...skipped, `Moving part "${motion.partId}" could not be resolved for turn/slew check.`]);
    }
    const maxZ = Math.max(...scene.moving.pieces.flatMap((c) => c.points.map((p) => p.z)));
    const activities: readonly SafetyZoneActivity[] = ["slewing", "moving", ...extraTriggers];
    const progress = (deg: number) => Math.abs(deg - motion.fromDeg);

    for (const zone of liveZones) {
      if (!safetyZoneTriggerMatches(zone.trigger, activities)) continue;
      const resolved = resolveSafetyZonePolicy(zone.rules, request.subject);
      if (!resolved) continue;
      checkedZones.push(zone.id);
      const prisms = zonePrisms(zone, maxZ + 1000);
      let best: { enterDeg: number; exitDeg: number; atMm: P3 } | null = null;
      for (const zp of prisms) {
        for (const solid of scene.moving.pieces) {
          const hit = sweepTurn(solid, zp, line.pivot, line.axis, motion.fromDeg, motion.toDeg, 0);
          if (hit.state !== "blocked") continue;
          const enterDeg = progress(hit.loDeg) <= progress(hit.hiDeg) ? hit.loDeg : hit.hiDeg;
          const exitDeg = progress(hit.loDeg) <= progress(hit.hiDeg) ? hit.hiDeg : hit.loDeg;
          if (!best || progress(enterDeg) < progress(best.enterDeg)) {
            const c = rotatePointZ(solidCentroid(solid), line.pivot, hit.atDeg);
            best = { enterDeg, exitDeg, atMm: c };
          }
        }
      }
      if (best) {
        recordOutcome(zone, {
          zoneId: zone.id,
          enterDeg: Math.round(best.enterDeg * 1000) / 1000,
          exitDeg: Math.round(best.exitDeg * 1000) / 1000,
          atMm: { x: Math.round(best.atMm.x * 1000) / 1000, y: Math.round(best.atMm.y * 1000) / 1000, z: Math.round(best.atMm.z * 1000) / 1000 },
        }, resolved);
      }
    }
  } else if (motion.kind === "vehicle") {
    const level = model.elements[motion.levelId];
    if (level?.kind !== "level") return empty("not-proven", [...skipped, `Level "${motion.levelId}" was not found.`]);
    if (!motion.vehicle.pieces.length || !motion.segments.length) {
      return empty("not-proven", [...skipped, "Vehicle move needs at least one piece and one segment."]);
    }
    const floorMm = level.elevationMm;
    const maxZ = floorMm + Math.max(...motion.vehicle.pieces.map((p) => p.z[1]));
    const legs = legsOf(motion.start, motion.segments);

    for (const zone of liveZones) {
      const resolved = resolveSafetyZonePolicy(zone.rules, request.subject);
      if (!resolved) continue;
      // Check if at least one leg activates the zone's trigger.
      const anyActive = legs.some((leg) => {
        const rev = leg.segment.kind === "straight" ? leg.segment.lengthMm < 0 : leg.segment.deg < 0;
        const acts: readonly SafetyZoneActivity[] = ["moving", ...(rev ? ["reversing" as const] : []), ...extraTriggers];
        return safetyZoneTriggerMatches(zone.trigger, acts);
      });
      if (!anyActive) continue;
      checkedZones.push(zone.id);
      const prisms = zonePrisms(zone, maxZ + 1000);
      let best: { piece: string; enterMm: number; exitMm: number; atMm: P3 } | null = null;

      for (const leg of legs) {
        const rev = leg.segment.kind === "straight" ? leg.segment.lengthMm < 0 : leg.segment.deg < 0;
        const acts: readonly SafetyZoneActivity[] = ["moving", ...(rev ? ["reversing" as const] : []), ...extraTriggers];
        if (!safetyZoneTriggerMatches(zone.trigger, acts)) continue;

        const pose = {
          x: midInterval(leg.start.x),
          y: midInterval(leg.start.y),
          headingDeg: (midInterval(leg.start.heading) * 180) / Math.PI,
        };
        const rad = (pose.headingDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        for (const piece of motion.vehicle.pieces) {
          const solid = vehiclePiecePrism(piece, pose, floorMm);
          for (const zp of prisms) {
            if (leg.segment.kind === "straight") {
              const absLen = Math.abs(leg.segment.lengthMm);
              const sign = leg.segment.lengthMm >= 0 ? 1 : -1;
              const delta = p3(cos * sign, sin * sign, 0);
              const span = slideContactInterval(solid, zp, delta, absLen);
              if (!span) continue;
              const enterMm = leg.fromMm + span[0];
              const exitMm = leg.fromMm + span[1];
              if (!best || enterMm < best.enterMm) {
                const c = solidCentroid(translateSolid(solid, delta, span[0]));
                best = { piece: piece.id, enterMm, exitMm, atMm: c };
              }
            } else {
              const r = leg.segment.radiusMm;
              const sideSign = leg.segment.side === "left" ? 1 : -1;
              const pivot = p3(pose.x - sin * r * sideSign, pose.y + cos * r * sideSign, floorMm);
              const signedDeg = leg.segment.side === "left" ? leg.segment.deg : -leg.segment.deg;
              const hit = sweepTurn(solid, zp, pivot, p3(0, 0, 1), 0, signedDeg, 0);
              if (hit.state !== "blocked") continue;
              const loDeg = Math.min(Math.abs(hit.loDeg), Math.abs(hit.hiDeg));
              const hiDeg = Math.max(Math.abs(hit.loDeg), Math.abs(hit.hiDeg));
              const enterMm = leg.fromMm + (loDeg * Math.PI * r) / 180;
              const exitMm = leg.fromMm + (hiDeg * Math.PI * r) / 180;
              if (!best || enterMm < best.enterMm) {
                const c = rotatePointZ(solidCentroid(solid), pivot, hit.atDeg);
                best = { piece: piece.id, enterMm, exitMm, atMm: c };
              }
            }
          }
        }
      }

      if (best) {
        recordOutcome(zone, {
          zoneId: zone.id,
          piece: best.piece,
          enterMm: Math.round(best.enterMm * 1000) / 1000,
          exitMm: Math.round(best.exitMm * 1000) / 1000,
          atMm: { x: Math.round(best.atMm.x * 1000) / 1000, y: Math.round(best.atMm.y * 1000) / 1000, z: Math.round(best.atMm.z * 1000) / 1000 },
        }, resolved);
      }
    }
  } else {
    return empty("not-proven", [...skipped, `Unsupported motion kind for safety-zone check.`]);
  }

  breaches.sort((a, b) => (a.witness.enterMm ?? a.witness.enterDeg ?? 0) - (b.witness.enterMm ?? b.witness.enterDeg ?? 0) || byCodePoint(a.zoneId, b.zoneId));
  warnings.sort((a, b) => (a.witness.enterMm ?? a.witness.enterDeg ?? 0) - (b.witness.enterMm ?? b.witness.enterDeg ?? 0) || byCodePoint(a.zoneId, b.zoneId));
  permitted.sort((a, b) => byCodePoint(a.zoneId, b.zoneId));

  const state: SafetyZoneCheckAnswer["state"] =
    breaches.length > 0 ? "breached" : warnings.length > 0 ? "warn" : "clear";
  return { state, breaches, warnings, permitted, checkedZones, skipped, basis };
}
