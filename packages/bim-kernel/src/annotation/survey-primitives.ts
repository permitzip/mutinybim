import { clipSegmentToPolygon } from "../drawing/polygon-clip";
import type { Pen, Primitive, Tone } from "../drawing/sheet";
import type { Vec2 } from "../types";

/**
 * Trade-neutral survey, grading, and plan-annotation primitive helpers:
 * spot elevation markers, computed slope arrows, bearing/distance and arc
 * curve geometry summaries, inline-code dashed lines, and polygon hatch fills.
 */

const FT_MM = 304.8;
const M_MM = 1000;

export interface SpotElevationOptions {
  readonly at: Vec2;
  readonly elevationMm: number;
  readonly prefix?: string;
  readonly secondaryElevationMm?: number;
  readonly secondaryPrefix?: string;
  readonly unit?: "ft" | "m";
  readonly scale: number;
  /** Optional model-to-paper coordinate transform (identity when omitted). */
  readonly toPaper?: (p: Vec2) => Vec2;
  readonly pen?: Pen;
  readonly tone?: Tone;
}

export interface SlopeArrowOptions {
  readonly from: Vec2;
  readonly to: Vec2;
  readonly startElevMm: number;
  readonly endElevMm: number;
  readonly format?: "percent" | "ratio";
  readonly scale: number;
  /** Optional model-to-paper coordinate transform (identity when omitted). */
  readonly toPaper?: (p: Vec2) => Vec2;
  readonly pen?: Pen;
  readonly tone?: Tone;
}

export interface SegmentBearingDistance {
  /** Quadrant bearing in DMS, e.g. `N 45°00'00" E`. */
  readonly bearing: string;
  /** Clockwise azimuth from North (+Y) in degrees `[0, 360)`. */
  readonly azimuthDeg: number;
  /** Quadrant angle in degrees `[0, 90]`. */
  readonly quadrantAngleDeg: number;
  readonly distanceMm: number;
  readonly distanceFt: number;
  readonly distanceM: number;
}

export interface ArcCurveSummary {
  readonly radiusMm: number;
  readonly radiusFt: number;
  readonly arcLengthMm: number;
  readonly arcLengthFt: number;
  readonly deltaDeg: number;
  /** Included central angle in DMS, e.g. `90°00'00"`. */
  readonly deltaDms: string;
  readonly chordLengthMm: number;
  readonly chordLengthFt: number;
  readonly chordBearing: string;
  readonly chordAzimuthDeg: number;
  readonly tangentLengthMm: number;
  readonly direction: "left" | "right" | "straight";
  readonly center: Vec2 | null;
}

export interface InlineTextLineOptions {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly code: string;
  readonly pen?: Pen;
  readonly tone?: Tone;
  /** Target paper-mm center-to-center spacing between inline codes (default `25`). */
  readonly spacingPaperMm?: number;
  readonly scale: number;
  /** Optional model-to-paper coordinate transform (identity when omitted). */
  readonly toPaper?: (p: Vec2) => Vec2;
}

export interface HatchPolygonOptions {
  readonly outline: readonly Vec2[];
  /** Hatch line angle in degrees counter-clockwise from +X (default `45`). */
  readonly angleDeg?: number;
  /** Perpendicular spacing between parallel hatch lines in model mm. */
  readonly spacingModelMm: number;
  readonly pen?: Pen;
  readonly tone?: Tone;
  /** When true, emit a second orthogonal pass at `angleDeg + 90`. */
  readonly crossHatch?: boolean;
  /** Optional model-to-paper coordinate transform (identity when omitted). */
  readonly toPaper?: (p: Vec2) => Vec2;
}

function formatElev(mm: number, unit: "ft" | "m"): string {
  return (unit === "m" ? mm / M_MM : mm / FT_MM).toFixed(2);
}

function formatDms(angleDeg: number, padDeg: boolean): string {
  const totalSec = Math.round(Math.abs(angleDeg) * 3600);
  const deg = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  const degStr = padDeg ? String(deg).padStart(2, "0") : String(deg);
  return `${degStr}°${String(min).padStart(2, "0")}'${String(sec).padStart(2, "0")}"`;
}

function uprightAngleDeg(deg: number): number {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a > 90) a -= 180;
  if (a <= -90) a += 180;
  return a;
}

/**
 * Emit crosshair marker and crisp spot-elevation label (single elevation like
 * `FFE 243.30` or paired high/low like `TC 243.10 / BC 242.60`).
 */
export function spotElevationPrimitives(opts: SpotElevationOptions): Primitive[] {
  const unit = opts.unit ?? "ft";
  const pen = opts.pen ?? "thin";
  const tone = opts.tone;
  const toneProp = tone && tone !== "ink" ? { tone } : {};
  const map = opts.toPaper ?? ((p: Vec2) => p);
  const s = Math.max(1e-6, opts.scale);
  const r = 1.5 * s;

  const primary = `${opts.prefix ? `${opts.prefix.trim()} ` : ""}${formatElev(opts.elevationMm, unit)}`;
  const label =
    opts.secondaryElevationMm !== undefined
      ? `${primary} / ${opts.secondaryPrefix ? `${opts.secondaryPrefix.trim()} ` : ""}${formatElev(opts.secondaryElevationMm, unit)}`
      : primary;

  const prims: Primitive[] = [
    // Crosshair marker centered at `opts.at`
    { kind: "line", a: map({ x: opts.at.x - r, y: opts.at.y }), b: map({ x: opts.at.x + r, y: opts.at.y }), pen, ...toneProp },
    { kind: "line", a: map({ x: opts.at.x, y: opts.at.y - r }), b: map({ x: opts.at.x, y: opts.at.y + r }), pen, ...toneProp },
    { kind: "circle", at: map(opts.at), r: opts.toPaper ? 0.7 : 0.7 * s, pen, ...toneProp },
    // Label beside crosshair
    {
      kind: "text",
      at: map({ x: opts.at.x + 2.2 * s, y: opts.at.y + 0.6 * s }),
      text: label,
      size: 2.2,
      anchor: "start",
      mask: true,
      ...toneProp,
    },
  ];
  return prims;
}

/**
 * Compute true grade slope from two endpoints and their elevations, emitting
 * a directional slope arrow pointing down-grade plus a `%` or `H:V` label.
 */
export function slopeArrowPrimitives(opts: SlopeArrowOptions): Primitive[] {
  const dx = opts.to.x - opts.from.x;
  const dy = opts.to.y - opts.from.y;
  const distMm = Math.hypot(dx, dy);
  if (distMm < 1e-6) return [];

  const dz = opts.endElevMm - opts.startElevMm;
  const absSlope = Math.abs(dz) / distMm;
  const format = opts.format ?? "percent";
  let label: string;
  if (format === "ratio") {
    if (absSlope < 1e-6) {
      label = "FLAT";
    } else {
      const ratio = 1 / absSlope;
      label = Math.abs(ratio - Math.round(ratio)) < 0.05 ? `${Math.round(ratio)}:1` : `${ratio.toFixed(1)}:1`;
    }
  } else {
    label = `${(absSlope * 100).toFixed(2)}%`;
  }

  // Arrow points down-grade (from higher elevation toward lower elevation; `from -> to` when level)
  const tail = opts.startElevMm >= opts.endElevMm ? opts.from : opts.to;
  const tip = opts.startElevMm >= opts.endElevMm ? opts.to : opts.from;
  const ux = (tip.x - tail.x) / distMm;
  const uy = (tip.y - tail.y) / distMm;
  const nx = -uy;
  const ny = ux;

  const pen = opts.pen ?? "medium";
  const tone = opts.tone;
  const toneProp = tone && tone !== "ink" ? { tone } : {};
  const map = opts.toPaper ?? ((p: Vec2) => p);
  const s = Math.max(1e-6, opts.scale);

  const headLen = Math.min(distMm * 0.35, 2.4 * s);
  const headHalfW = headLen * 0.42;
  const wingBase = { x: tip.x - ux * headLen, y: tip.y - uy * headLen };
  const wingL = { x: wingBase.x + nx * headHalfW, y: wingBase.y + ny * headHalfW };
  const wingR = { x: wingBase.x - nx * headHalfW, y: wingBase.y - ny * headHalfW };

  const mid = { x: (tail.x + tip.x) / 2, y: (tail.y + tip.y) / 2 };
  const textAt = { x: mid.x + nx * (1.8 * s), y: mid.y + ny * (1.8 * s) };
  const pTail = map(tail);
  const pTip = map(tip);
  const paperAngleDeg = uprightAngleDeg((Math.atan2(pTip.y - pTail.y, pTip.x - pTail.x) * 180) / Math.PI);

  return [
    { kind: "line", a: pTail, b: pTip, pen, ...toneProp },
    { kind: "line", a: pTip, b: map(wingL), pen, ...toneProp },
    { kind: "line", a: pTip, b: map(wingR), pen, ...toneProp },
    {
      kind: "text",
      at: map(textAt),
      text: label,
      size: 2.1,
      anchor: "middle",
      mask: true,
      ...(Math.abs(paperAngleDeg) > 0.2 ? { rotate: paperAngleDeg } : {}),
      ...toneProp,
    },
  ];
}

/** Compute survey quadrant bearing (DMS), azimuth from North (+Y), and horizontal distance. */
export function segmentBearingDistance(from: Vec2, to: Vec2): SegmentBearingDistance {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distanceMm = Math.hypot(dx, dy);
  const azimuthDeg = distanceMm < 1e-12 ? 0 : (((Math.atan2(dx, dy) * 180) / Math.PI) + 360) % 360;

  let ns: "N" | "S";
  let ew: "E" | "W";
  let quadrantAngleDeg: number;
  if (azimuthDeg <= 90) {
    ns = "N";
    ew = "E";
    quadrantAngleDeg = azimuthDeg;
  } else if (azimuthDeg <= 180) {
    ns = "S";
    ew = "E";
    quadrantAngleDeg = 180 - azimuthDeg;
  } else if (azimuthDeg <= 270) {
    ns = "S";
    ew = "W";
    quadrantAngleDeg = azimuthDeg - 180;
  } else {
    ns = "N";
    ew = "W";
    quadrantAngleDeg = 360 - azimuthDeg;
  }

  return {
    bearing: `${ns} ${formatDms(quadrantAngleDeg, true)} ${ew}`,
    azimuthDeg,
    quadrantAngleDeg,
    distanceMm,
    distanceFt: distanceMm / FT_MM,
    distanceM: distanceMm / M_MM,
  };
}

/**
 * Compute full circular arc curve table summary from endpoints and polyline
 * bulge (`bulge = tan(delta / 4)`, positive = CCW / left, negative = CW / right).
 */
export function arcCurveSummary(start: Vec2, end: Vec2, bulge: number): ArcCurveSummary {
  const chord = segmentBearingDistance(start, end);
  const chordLengthMm = chord.distanceMm;
  const absBulge = Math.abs(bulge);
  if (absBulge < 1e-12 || chordLengthMm < 1e-9) {
    return {
      radiusMm: Infinity,
      radiusFt: Infinity,
      arcLengthMm: chordLengthMm,
      arcLengthFt: chordLengthMm / FT_MM,
      deltaDeg: 0,
      deltaDms: `0°00'00"`,
      chordLengthMm,
      chordLengthFt: chordLengthMm / FT_MM,
      chordBearing: chord.bearing,
      chordAzimuthDeg: chord.azimuthDeg,
      tangentLengthMm: chordLengthMm / 2,
      direction: "straight",
      center: null,
    };
  }

  const deltaRad = 4 * Math.atan(absBulge);
  const deltaDeg = (deltaRad * 180) / Math.PI;
  const radiusMm = chordLengthMm / (2 * Math.sin(deltaRad / 2));
  const arcLengthMm = radiusMm * deltaRad;
  const tangentLengthMm = deltaRad < Math.PI - 1e-6 ? radiusMm * Math.tan(deltaRad / 2) : Infinity;

  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  const ux = (end.x - start.x) / chordLengthMm;
  const uy = (end.y - start.y) / chordLengthMm;
  const nx = -uy;
  const ny = ux;
  const signedDistToCenter = ((chordLengthMm / 2) * (1 - bulge * bulge)) / (2 * bulge);
  const center: Vec2 = { x: midX + nx * signedDistToCenter, y: midY + ny * signedDistToCenter };

  return {
    radiusMm,
    radiusFt: radiusMm / FT_MM,
    arcLengthMm,
    arcLengthFt: arcLengthMm / FT_MM,
    deltaDeg,
    deltaDms: formatDms(deltaDeg, false),
    chordLengthMm,
    chordLengthFt: chordLengthMm / FT_MM,
    chordBearing: chord.bearing,
    chordAzimuthDeg: chord.azimuthDeg,
    tangentLengthMm,
    direction: bulge > 0 ? "left" : "right",
    center,
  };
}

/**
 * Draw a line broken cleanly around centered inline text codes (e.g. `W`, `SF`, `LOD`)
 * repeated along `a -> b` at `spacingPaperMm`.
 */
export function inlineTextLinePrimitives(opts: InlineTextLineOptions): Primitive[] {
  const dx = opts.b.x - opts.a.x;
  const dy = opts.b.y - opts.a.y;
  const lenMm = Math.hypot(dx, dy);
  if (lenMm < 1e-6) return [];

  const pen = opts.pen ?? "medium";
  const tone = opts.tone;
  const toneProp = tone && tone !== "ink" ? { tone } : {};
  const map = opts.toPaper ?? ((p: Vec2) => p);
  const s = Math.max(1e-6, opts.scale);
  const code = opts.code.trim();

  if (code.length === 0) {
    return [{ kind: "line", a: map(opts.a), b: map(opts.b), pen, ...toneProp }];
  }

  const textSize = 2.0;
  const gapPaperMm = Math.max(3.6, code.length * textSize * 0.72 + 2.0);
  const gapModelMm = gapPaperMm * s;
  const spacingPaperMm = Math.max(gapPaperMm + 4, opts.spacingPaperMm ?? 25);
  const spacingModelMm = spacingPaperMm * s;

  if (lenMm < gapModelMm * 1.35) {
    return [{ kind: "line", a: map(opts.a), b: map(opts.b), pen, ...toneProp }];
  }

  const count = Math.max(1, Math.floor(lenMm / spacingModelMm));
  const step = lenMm / count;
  const centers: number[] = [];
  for (let i = 0; i < count; i++) {
    centers.push((i + 0.5) * step);
  }

  const ux = dx / lenMm;
  const uy = dy / lenMm;
  const ptAt = (d: number): Vec2 => ({ x: opts.a.x + ux * d, y: opts.a.y + uy * d });
  const pA = map(opts.a);
  const pB = map(opts.b);
  const paperAngleDeg = uprightAngleDeg((Math.atan2(pB.y - pA.y, pB.x - pA.x) * 180) / Math.PI);

  const prims: Primitive[] = [];
  let cursor = 0;
  for (const c of centers) {
    const segEnd = Math.max(cursor, c - gapModelMm / 2);
    if (segEnd - cursor > 1e-4) {
      prims.push({ kind: "line", a: map(ptAt(cursor)), b: map(ptAt(segEnd)), pen, ...toneProp });
    }
    prims.push({
      kind: "text",
      at: map(ptAt(c)),
      text: code,
      size: textSize,
      anchor: "middle",
      vAlign: "middle",
      mask: true,
      ...(Math.abs(paperAngleDeg) > 0.2 ? { rotate: paperAngleDeg } : {}),
      ...toneProp,
    });
    cursor = Math.min(lenMm, c + gapModelMm / 2);
  }
  if (lenMm - cursor > 1e-4) {
    prims.push({ kind: "line", a: map(ptAt(cursor)), b: map(ptAt(lenMm)), pen, ...toneProp });
  }
  return prims;
}

/**
 * Emit parallel hatch lines (and optional orthogonal cross-hatch) cleanly clipped
 * to an arbitrary simple (convex or non-convex) closed polygon `outline`.
 */
export function hatchPolygonPrimitives(opts: HatchPolygonOptions): Primitive[] {
  if (opts.outline.length < 3 || !(opts.spacingModelMm > 0) || !Number.isFinite(opts.spacingModelMm)) return [];
  const pen = opts.pen ?? "thin";
  const tone = opts.tone;
  const toneProp = tone && tone !== "ink" ? { tone } : {};
  const map = opts.toPaper ?? ((p: Vec2) => p);
  const baseAngle = opts.angleDeg ?? 45;
  const angles = opts.crossHatch ? [baseAngle, baseAngle + 90] : [baseAngle];
  const prims: Primitive[] = [];
  const MAX_LINES_PER_PASS = 2000;

  for (const angleDeg of angles) {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    // Direction along hatch line: u = (cos, sin); perpendicular: v = (-sin, cos)
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const q of opts.outline) {
      const u = q.x * cos + q.y * sin;
      const v = -q.x * sin + q.y * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const spanV = maxV - minV;
    if (spanV < 1e-6 || maxU - minU < 1e-6) continue;
    const step = Math.max(opts.spacingModelMm, spanV / MAX_LINES_PER_PASS);
    const padU = Math.max(10, (maxU - minU) * 0.05);
    const startV = Math.ceil((minV + 1e-6) / step) * step;

    for (let v = startV; v < maxV - 1e-6; v += step) {
      const a: Vec2 = { x: (minU - padU) * cos - v * sin, y: (minU - padU) * sin + v * cos };
      const b: Vec2 = { x: (maxU + padU) * cos - v * sin, y: (maxU + padU) * sin + v * cos };
      const clipped = clipSegmentToPolygon(a, b, opts.outline);
      for (const [s0, s1] of clipped) {
        if (Math.hypot(s1.x - s0.x, s1.y - s0.y) < 1e-4) continue;
        prims.push({ kind: "line", a: map(s0), b: map(s1), pen, ...toneProp });
      }
    }
  }
  return prims;
}
