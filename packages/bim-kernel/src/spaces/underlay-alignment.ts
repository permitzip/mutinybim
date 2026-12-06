import { levelOf } from "../fields/providers/spatial";
import { fineLengthText, lengthText, unitSystemOf } from "../display-units";
import type { RunPoint } from "../routing/types";
import { recordsOfKinds } from "../store";
import type { BimElement, ElementId, ModelState, Vec2 } from "../types";
import { isCalibrated } from "./space-geometry";
import type { DrawingUnderlay } from "./types";
import { model3dToUnderlayPlane, resolveUnderlayFrame, underlayWorldGeometry, type ResolvedUnderlayFrame } from "./underlay-plane";

/**
 * Model-vs-underlay alignment verification: projects native building elements
 * onto a linked CAD/PDF underlay's 3D plane and measures distance and angular
 * deviation against the underlay's vector linework via a uniform spatial grid
 * (O(elements + segments), no quadratic scans).
 */

export type UnderlayAlignmentStatus = "aligned" | "shifted" | "unmatched";

export interface UnderlayAlignmentOptions {
  /** Maximum perpendicular offset (mm) considered aligned (default 50 mm). */
  readonly toleranceMm?: number;
  /** Maximum angular deviation (deg, mod 90) for linear elements (default 3 deg). */
  readonly angleToleranceDeg?: number;
  /** Maximum search radius (mm) to classify a nearby offset as `"shifted"` instead of `"unmatched"` (default 600 mm). */
  readonly searchRadiusMm?: number;
  /** Maximum perpendicular distance (mm) from the underlay's 3D plane for elements to be checked (default 4000 mm horizontal, 1500 mm vertical). */
  readonly planeToleranceMm?: number;
  /** Restrict check to specific element kinds. Default: physical building elements. */
  readonly kinds?: readonly BimElement["kind"][];
  /** Restrict check to specific element IDs. */
  readonly elementIds?: readonly ElementId[];
  /** Restrict CAD comparison to specific layer names (case-insensitive). */
  readonly layers?: readonly string[];
}

export interface UnderlayAlignmentItem {
  readonly elementId: ElementId;
  readonly kind: BimElement["kind"];
  readonly label: string;
  readonly status: UnderlayAlignmentStatus;
  /** Nearest distance (mm) from the element's reference geometry to the closest CAD segment on the plane; null when unmatched. */
  readonly offsetMm: number | null;
  /** Suggested world-space shift (mm) to move the element onto the nearest CAD line. */
  readonly deltaMm: RunPoint | null;
  /** Angular difference (deg, 0..45) between a linear element and its nearest CAD segment; null for point elements. */
  readonly angleDiffDeg: number | null;
  /** Layer name of the matched CAD segment, if any. */
  readonly nearestLayer: string | null;
  readonly hint: string;
}

export interface UnderlayAlignmentReport {
  readonly underlayId: ElementId;
  readonly underlayName: string;
  readonly hostKind: ResolvedUnderlayFrame["hostKind"];
  readonly hostLabel: string;
  readonly orientation: ResolvedUnderlayFrame["orientation"];
  readonly toleranceMm: number;
  readonly searchRadiusMm: number;
  readonly cadSegmentCount: number;
  readonly checkedCount: number;
  readonly alignedCount: number;
  readonly shiftedCount: number;
  readonly unmatchedCount: number;
  readonly alignmentPct: number;
  readonly items: readonly UnderlayAlignmentItem[];
  readonly summary: string;
}

interface PlaneSeg {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly dir: Vec2;
  readonly len: number;
  readonly layer: string;
}

const DEFAULT_CHECK_KINDS: readonly BimElement["kind"][] = [
  "wall",
  "column",
  "beam",
  "slab",
  "ceiling",
  "part",
  "run_segment",
];

const GRID_CELL_MM = 1000;

function cellKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

function buildSegGrid(segs: readonly PlaneSeg[]): Map<string, number[]> {
  const grid = new Map<string, number[]>();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const minCx = Math.floor(Math.min(s.a.x, s.b.x) / GRID_CELL_MM);
    const maxCx = Math.floor(Math.max(s.a.x, s.b.x) / GRID_CELL_MM);
    const minCy = Math.floor(Math.min(s.a.y, s.b.y) / GRID_CELL_MM);
    const maxCy = Math.floor(Math.max(s.a.y, s.b.y) / GRID_CELL_MM);
    // Cap overly huge span traversal for single giant line across site
    if ((maxCx - minCx + 1) * (maxCy - minCy + 1) > 400) {
      const k = "wide";
      const list = grid.get(k);
      if (list) list.push(i);
      else grid.set(k, [i]);
      continue;
    }
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const k = cellKey(cx, cy);
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
    }
  }
  return grid;
}

function nearestPointOnSeg(p: Vec2, s: PlaneSeg): { readonly pt: Vec2; readonly dist: number } {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const len2 = dx * dx + dy * dy;
  if (!(len2 > 1e-12)) return { pt: s.a, dist: Math.hypot(p.x - s.a.x, p.y - s.a.y) };
  const t = Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / len2));
  const qx = s.a.x + dx * t;
  const qy = s.a.y + dy * t;
  return { pt: { x: qx, y: qy }, dist: Math.hypot(p.x - qx, p.y - qy) };
}

function angleDiffMod90(a: Vec2, b: Vec2): number {
  const dot = Math.abs(a.x * b.x + a.y * b.y);
  const cross = Math.abs(a.x * b.y - a.y * b.x);
  // Distance from parallel (dot=1) or perpendicular (cross=1): angle to parallel line is acos(min(1, dot))
  const deg = (Math.acos(Math.min(1, dot)) * 180) / Math.PI;
  void cross;
  return Math.round(deg * 100) / 100;
}

interface ElementProbe {
  readonly label: string;
  readonly points: readonly RunPoint[];
  readonly axis3d?: RunPoint;
  readonly halfWidthMm?: number;
}

function floorMmOf(model: ModelState, el: BimElement): number {
  return levelOf(model.elements, el)?.elevationMm ?? 0;
}

function probeElement(model: ModelState, el: BimElement): ElementProbe | null {
  const baseZ = floorMmOf(model, el);
  switch (el.kind) {
    case "wall": {
      const midZ = baseZ + el.height / 2;
      const a: RunPoint = { x: el.start.x, y: el.start.y, z: midZ };
      const b: RunPoint = { x: el.end.x, y: el.end.y, z: midZ };
      const mid: RunPoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: midZ };
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      return {
        label: el.id,
        points: [a, mid, b],
        ...(len > 1e-6 ? { axis3d: { x: dx / len, y: dy / len, z: 0 } } : {}),
        halfWidthMm: el.thickness / 2,
      };
    }
    case "column": {
      const midZ = baseZ + (el.height ?? 3000) / 2;
      return {
        label: el.id,
        points: [{ x: el.position.x, y: el.position.y, z: midZ }],
        axis3d: { x: 0, y: 0, z: 1 },
        halfWidthMm: Math.max(el.size.x, el.size.y) / 2,
      };
    }
    case "beam": {
      const z = baseZ;
      const a: RunPoint = { x: el.start.x, y: el.start.y, z };
      const b: RunPoint = { x: el.end.x, y: el.end.y, z };
      const mid: RunPoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z };
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      return {
        label: el.id,
        points: [a, mid, b],
        ...(len > 1e-6 ? { axis3d: { x: dx / len, y: dy / len, z: 0 } } : {}),
        halfWidthMm: 100,
      };
    }
    case "slab": {
      if (el.outline.length === 0) return null;
      const pts = el.outline.map((q) => ({ x: q.x, y: q.y, z: baseZ }));
      return { label: el.id, points: pts };
    }
    case "ceiling": {
      if (el.outline.length === 0) return null;
      const z = baseZ + el.heightMm;
      const pts = el.outline.map((q) => ({ x: q.x, y: q.y, z }));
      return { label: el.id, points: pts };
    }
    case "part": {
      if (el.planned) return null;
      const z = baseZ + (el.offsetMm ?? 0);
      return {
        label: el.mark?.trim() ? `${el.mark} (${el.id})` : el.id,
        points: [{ x: el.position.x, y: el.position.y, z }],
      };
    }
    case "run_segment": {
      const a: RunPoint = { x: el.start.x, y: el.start.y, z: baseZ + el.start.z };
      const b: RunPoint = { x: el.end.x, y: el.end.y, z: baseZ + el.end.z };
      const mid: RunPoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dy, dz);
      const halfW =
        el.size.shape === "round"
          ? el.size.diameter / 2
          : el.size.shape === "pipe"
            ? el.size.nominalMm / 2
            : "tradeSizeMm" in el.size
              ? el.size.tradeSizeMm / 2
              : el.size.width / 2;
      return {
        label: el.id,
        points: [a, mid, b],
        ...(len > 1e-6 ? { axis3d: { x: dx / len, y: dy / len, z: dz / len } } : {}),
        halfWidthMm: halfW,
      };
    }
    default:
      return null;
  }
}

function queryNearest(
  pt: Vec2,
  axis2d: Vec2 | null,
  halfWidthMm: number,
  toleranceMm: number,
  angleToleranceDeg: number,
  segs: readonly PlaneSeg[],
  grid: ReadonlyMap<string, number[]>,
  radiusMm: number,
): { readonly faceDist: number; readonly rawDist: number; readonly nearestPt: Vec2; readonly layer: string; readonly angleDiffDeg: number | null } | null {
  const minCx = Math.floor((pt.x - radiusMm) / GRID_CELL_MM);
  const maxCx = Math.floor((pt.x + radiusMm) / GRID_CELL_MM);
  const minCy = Math.floor((pt.y - radiusMm) / GRID_CELL_MM);
  const maxCy = Math.floor((pt.y + radiusMm) / GRID_CELL_MM);
  const visited = new Set<number>();
  let bestFaceDist = Infinity;
  let bestRawDist = Infinity;
  let bestPt: Vec2 | null = null;
  let bestLayer: string | null = null;
  let bestAngle: number | null = null;
  let bestAligned = false;

  const inspect = (idx: number) => {
    if (visited.has(idx)) return;
    visited.add(idx);
    const s = segs[idx]!;
    const hit = nearestPointOnSeg(pt, s);
    if (hit.dist > radiusMm) return;
    const ang = axis2d ? angleDiffMod90(axis2d, s.dir) : null;
    const parallelAng = ang === null ? 0 : Math.min(ang, Math.abs(90 - ang));
    const faceDist = halfWidthMm > 0 ? Math.min(hit.dist, Math.abs(hit.dist - halfWidthMm)) : hit.dist;
    const isAligned = faceDist <= toleranceMm && (ang === null || parallelAng <= angleToleranceDeg);
    const bestParallelAng = bestAngle === null ? Infinity : Math.min(bestAngle, Math.abs(90 - bestAngle));
    // An aligned parallel segment always beats a diagonal corner miter seam; otherwise rank by distance then angle.
    const better =
      (isAligned && !bestAligned) ||
      (isAligned === bestAligned &&
        (faceDist < bestFaceDist - 1e-2 ||
          (Math.abs(faceDist - bestFaceDist) <= 1e-2 && parallelAng < bestParallelAng - 1e-2)));
    if (better) {
      bestFaceDist = faceDist;
      bestRawDist = hit.dist;
      bestPt = hit.pt;
      bestLayer = s.layer;
      bestAngle = ang;
      bestAligned = isAligned;
    }
  };

  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cy = minCy; cy <= maxCy; cy++) {
      const bucket = grid.get(cellKey(cx, cy));
      if (bucket) for (const idx of bucket) inspect(idx);
    }
  }
  const wide = grid.get("wide");
  if (wide) for (const idx of wide) inspect(idx);

  if (!bestPt || bestLayer === null || !Number.isFinite(bestFaceDist)) return null;
  return { faceDist: bestFaceDist, rawDist: bestRawDist, nearestPt: bestPt, layer: bestLayer, angleDiffDeg: bestAngle };
}

/**
 * Verify how accurately native model elements align with a calibrated vector
 * CAD/PDF underlay in its 3D plane (floor plan, reference plane, or section/elevation).
 */
export function checkUnderlayAlignment(model: ModelState, underlayId: ElementId, opts: UnderlayAlignmentOptions = {}): UnderlayAlignmentReport {
  const raw = model.elements[underlayId];
  if (!raw || raw.kind !== "drawing_underlay") {
    throw new Error(`Underlay "${underlayId}" was not found in the model.`);
  }
  const underlay: DrawingUnderlay = raw;
  if (!isCalibrated(underlay)) {
    throw new Error(`${underlay.source.name} is not calibrated yet. Calibrate it before checking alignment.`);
  }
  if (!underlay.vectors) {
    throw new Error(`${underlay.source.name} has no vector geometry. Link a DWG, DXF, or vector PDF to check alignment.`);
  }
  const frame = resolveUnderlayFrame(model.elements, underlay);
  if (!frame) {
    throw new Error(`${underlay.source.name}'s host plane could not be resolved.`);
  }
  const world = underlayWorldGeometry(model.elements, underlay);
  if (!world) {
    throw new Error(`${underlay.source.name} is hidden or has no visible vector geometry.`);
  }

  const toleranceMm = Math.max(1, opts.toleranceMm ?? 50);
  const angleToleranceDeg = Math.max(0.5, opts.angleToleranceDeg ?? 3);
  const searchRadiusMm = Math.max(toleranceMm, opts.searchRadiusMm ?? 600);
  const planeTolMm = Math.max(50, opts.planeToleranceMm ?? (frame.orientation === "horizontal" ? 4000 : 1500));
  const layerFilter = opts.layers && opts.layers.length > 0 ? new Set(opts.layers.map((l) => l.toLowerCase())) : null;

  // Project all visible CAD segments into the underlay's local (u, v) millimetres.
  const planeSegs: PlaneSeg[] = [];
  for (const s of world.segments) {
    if (layerFilter && !layerFilter.has(s.layer.toLowerCase())) continue;
    const pa = model3dToUnderlayPlane(frame, s.a);
    const pb = model3dToUnderlayPlane(frame, s.b);
    const dx = pb.u - pa.u;
    const dy = pb.v - pa.v;
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-3)) continue;
    planeSegs.push({
      a: { x: pa.u, y: pa.v },
      b: { x: pb.u, y: pb.v },
      dir: { x: dx / len, y: dy / len },
      len,
      layer: s.layer,
    });
  }
  const grid = buildSegGrid(planeSegs);

  const candidates: BimElement[] = [];
  if (opts.elementIds && opts.elementIds.length > 0) {
    for (const id of opts.elementIds) {
      const el = model.elements[id];
      if (el && !("deleted" in el && el.deleted)) candidates.push(el);
    }
  } else {
    const kinds = opts.kinds && opts.kinds.length > 0 ? opts.kinds : DEFAULT_CHECK_KINDS;
    for (const el of recordsOfKinds(model.elements, kinds)) {
      if (!("deleted" in el && el.deleted)) candidates.push(el);
    }
  }

  const items: UnderlayAlignmentItem[] = [];
  let alignedCount = 0;
  let shiftedCount = 0;
  let unmatchedCount = 0;

  for (const el of candidates) {
    const probe = probeElement(model, el);
    if (!probe || probe.points.length === 0) continue;

    // Filter to elements near this underlay's 3D plane.
    const projected = probe.points.map((p) => model3dToUnderlayPlane(frame, p));
    const minPlaneDist = Math.min(...projected.map((p) => Math.abs(p.d)));
    if (minPlaneDist > planeTolMm) continue;

    // Project element axis onto the underlay plane if it has one.
    let axis2d: Vec2 | null = null;
    if (probe.axis3d) {
      const au = probe.axis3d.x * frame.uAxis.x + probe.axis3d.y * frame.uAxis.y + probe.axis3d.z * frame.uAxis.z;
      const av = probe.axis3d.x * frame.vAxis.x + probe.axis3d.y * frame.vAxis.y + probe.axis3d.z * frame.vAxis.z;
      const alen = Math.hypot(au, av);
      if (alen > 0.2) axis2d = { x: au / alen, y: av / alen };
    }

    // Account for element half-width (e.g. CAD draws wall faces +/- thickness/2 from centerline).
    const halfW = probe.halfWidthMm ?? 0;
    const effectiveRadius = searchRadiusMm + halfW;

    let bestHit: { readonly dist: number; readonly rawDist: number; readonly shiftU: number; readonly shiftV: number; readonly layer: string; readonly angleDiffDeg: number | null; readonly aligned: boolean } | null = null;
    // Count the probe points (start, mid, end) that sit on parallel linework within tolerance.
    // An element is aligned only when every probe point is; a point or partial-length match is not.
    let alignedPoints = 0;
    for (const pp of projected) {
      const q = queryNearest({ x: pp.u, y: pp.v }, axis2d, halfW, toleranceMm, angleToleranceDeg, planeSegs, grid, effectiveRadius);
      if (!q) continue;
      const faceDist = q.faceDist;
      const qPar = q.angleDiffDeg === null ? 0 : Math.min(q.angleDiffDeg, Math.abs(90 - q.angleDiffDeg));
      const qAligned = faceDist <= toleranceMm && (q.angleDiffDeg === null || qPar <= angleToleranceDeg);
      if (qAligned) alignedPoints += 1;
      const bestPar = !bestHit || bestHit.angleDiffDeg === null ? Infinity : Math.min(bestHit.angleDiffDeg, Math.abs(90 - bestHit.angleDiffDeg));
      const better =
        !bestHit ||
        (qAligned && !bestHit.aligned) ||
        (qAligned === bestHit.aligned &&
          (faceDist < bestHit.dist - 1e-2 ||
            (Math.abs(faceDist - bestHit.dist) <= 1e-2 && qPar < bestPar - 1e-2)));
      if (better) {
        // Move the wall's face nearest the CAD line onto it: travel to the face when that face is the closer one, else to the centreline.
        const usesFace = halfW > 0 && Math.abs(q.rawDist - halfW) <= q.rawDist;
        const travel = usesFace ? q.rawDist - halfW : q.rawDist;
        const du = q.nearestPt.x - pp.u;
        const dv = q.nearestPt.y - pp.v;
        const scale = q.rawDist > 1e-6 ? travel / q.rawDist : 0;
        bestHit = {
          dist: faceDist,
          rawDist: q.rawDist,
          shiftU: du * scale,
          shiftV: dv * scale,
          layer: q.layer,
          angleDiffDeg: q.angleDiffDeg,
          aligned: qAligned,
        };
      }
    }

    const wholeAligned = projected.length > 0 && alignedPoints === projected.length;
    const partialMatch = alignedPoints > 0 && !wholeAligned;

    if (partialMatch) {
      unmatchedCount += 1;
      const uSys = unitSystemOf(model);
      items.push({
        elementId: el.id,
        kind: el.kind,
        label: probe.label,
        status: "unmatched",
        offsetMm: null,
        deltaMm: null,
        angleDiffDeg: null,
        nearestLayer: null,
        hint: `Only ${alignedPoints} of ${projected.length} check points lie on CAD linework within ${lengthText(toleranceMm, uSys)} on ${underlay.source.name}; a partial match is not whole-element alignment.`,
      });
      continue;
    }

    if (!bestHit || bestHit.dist > searchRadiusMm) {
      unmatchedCount += 1;
      const uSys = unitSystemOf(model);
      items.push({
        elementId: el.id,
        kind: el.kind,
        label: probe.label,
        status: "unmatched",
        offsetMm: null,
        deltaMm: null,
        angleDiffDeg: null,
        nearestLayer: null,
        hint: `No CAD linework found within ${lengthText(searchRadiusMm, uSys)} on ${underlay.source.name}.`,
      });
      continue;
    }

    const uSys = unitSystemOf(model);
    const offsetMm = Math.round(bestHit.dist * 10) / 10;
    const isAligned = wholeAligned;
    const deltaMm: RunPoint = {
      x: Math.round((frame.uAxis.x * bestHit.shiftU + frame.vAxis.x * bestHit.shiftV) * 10) / 10,
      y: Math.round((frame.uAxis.y * bestHit.shiftU + frame.vAxis.y * bestHit.shiftV) * 10) / 10,
      z: Math.round((frame.uAxis.z * bestHit.shiftU + frame.vAxis.z * bestHit.shiftV) * 10) / 10,
    };

    if (isAligned) {
      alignedCount += 1;
      items.push({
        elementId: el.id,
        kind: el.kind,
        label: probe.label,
        status: "aligned",
        offsetMm,
        deltaMm: { x: 0, y: 0, z: 0 },
        angleDiffDeg: bestHit.angleDiffDeg,
        nearestLayer: bestHit.layer,
        hint: `Aligned with layer "${bestHit.layer}" (${fineLengthText(offsetMm, uSys)} offset).`,
      });
    } else {
      shiftedCount += 1;
      const fmtDelta = (v: number) => `${v < 0 ? "-" : ""}${fineLengthText(Math.abs(v), uSys)}`;
      items.push({
        elementId: el.id,
        kind: el.kind,
        label: probe.label,
        status: "shifted",
        offsetMm,
        deltaMm,
        angleDiffDeg: bestHit.angleDiffDeg,
        nearestLayer: bestHit.layer,
        hint: `Offset ${fineLengthText(offsetMm, uSys)} from layer "${bestHit.layer}" (shift by dx=${fmtDelta(deltaMm.x)}, dy=${fmtDelta(deltaMm.y)}, dz=${fmtDelta(deltaMm.z)}).`,
      });
    }
  }

  const uSys = unitSystemOf(model);
  const checkedCount = items.length;
  const alignmentPct = checkedCount > 0 ? Math.round((alignedCount / checkedCount) * 1000) / 10 : 100;
  const summary =
    checkedCount === 0
      ? `No model elements found near ${underlay.source.name} (${frame.hostLabel}).`
      : `${alignedCount}/${checkedCount} elements (${alignmentPct}%) align within ${fineLengthText(toleranceMm, uSys)} of ${underlay.source.name} (${shiftedCount} shifted, ${unmatchedCount} unmatched).`;

  return {
    underlayId: underlay.id,
    underlayName: underlay.source.name,
    hostKind: frame.hostKind,
    hostLabel: frame.hostLabel,
    orientation: frame.orientation,
    toleranceMm,
    searchRadiusMm,
    cadSegmentCount: planeSegs.length,
    checkedCount,
    alignedCount,
    shiftedCount,
    unmatchedCount,
    alignmentPct,
    items,
    summary,
  };
}
