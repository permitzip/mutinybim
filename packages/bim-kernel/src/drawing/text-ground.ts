import { pointInPolygon } from "./polygon-clip";
import { TEXT_TONE_GREY, fillGrey, type Primitive } from "./sheet";
import type { Vec2 } from "../types";

type Fill = Extract<Primitive, { kind: "fill" }>;
type Text = Extract<Primitive, { kind: "text" }>;

/** WCAG 2.1 AA for body text. */
const MIN_RATIO = 4.5;

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

function fillLuminance(p: Fill): number {
  const hex = p.color && /^#[0-9a-f]{6}$/i.test(p.color) ? Number.parseInt(p.color.slice(1), 16) : null;
  if (hex === null) return linear(fillGrey(p.grey, p.tone));
  return 0.2126 * linear((hex >> 16) / 255) + 0.7152 * linear(((hex >> 8) & 255) / 255) + 0.0722 * linear((hex & 255) / 255);
}

/** Points along a text's middle line, turned with it. */
function pointsAlong(p: Text): Vec2[] {
  const width = p.text.length * p.size * 0.6;
  const start = p.anchor === "start" ? 0 : p.anchor === "end" ? -width : -width / 2;
  const dy = p.vAlign === "middle" ? 0 : -p.size / 2;
  const a = ((p.rotate ?? 0) * Math.PI) / 180;
  return [0.15, 0.5, 0.85].map((t) => {
    const dx = start + width * t;
    return { x: p.at.x + dx * Math.cos(a) - dy * Math.sin(a), y: p.at.y + dx * Math.sin(a) + dy * Math.cos(a) };
  });
}

/**
 * Background labels print grey, which reads on paper but not on a wall's fill
 * or a heat map. Where the fill under one is too dark for its grey, and black
 * would read, the label prints in ink. Everything else is returned untouched.
 */
export function inkGreyTextOnFills(prims: readonly Primitive[]): Primitive[] {
  const fills: { points: readonly Vec2[]; luminance: number; minX: number; minY: number; maxX: number; maxY: number }[] = [];
  const out = prims.slice();
  let darkest = 1;
  for (let i = 0; i < prims.length; i++) {
    const p = prims[i]!;
    if (p.kind === "fill") {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const q of p.points) {
        minX = Math.min(minX, q.x);
        minY = Math.min(minY, q.y);
        maxX = Math.max(maxX, q.x);
        maxY = Math.max(maxY, q.y);
      }
      const luminance = fillLuminance(p);
      darkest = Math.min(darkest, luminance);
      fills.push({ points: p.points, luminance, minX, minY, maxX, maxY });
      continue;
    }
    if (p.kind !== "text" || !p.tone || p.tone === "ink" || p.mask || p.href) continue;
    const needs = MIN_RATIO * (linear(TEXT_TONE_GREY[p.tone]) + 0.05) - 0.05;
    if (darkest >= needs) continue;
    let ground = 1;
    for (const q of pointsAlong(p)) {
      const under = fills.findLast((f) => q.x >= f.minX && q.x <= f.maxX && q.y >= f.minY && q.y <= f.maxY && pointInPolygon(q, f.points));
      if (under) ground = Math.min(ground, under.luminance);
    }
    if (ground >= needs || (ground + 0.05) / 0.05 < MIN_RATIO) continue;
    const { tone: _tone, color: _color, ...rest } = p;
    out[i] = rest;
  }
  return out;
}
