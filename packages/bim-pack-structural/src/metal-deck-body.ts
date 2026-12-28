// SPDX-License-Identifier: Apache-2.0
import { elementTypeValue, type ClassSolidsRow } from "@permitzip/bim-pack/runtime";
import { slabTop, type Vec2 } from "@permitzip/bim-kernel";
import { METAL_DECK_CLASS } from "./catalog";

/**
 * A metal deck's fluted section, so a section or a 3D view shows the sheet and not a plate. Ribs run along the span.
 * Only the 1 1/2 in wide-rib "B" shape is drawn; any other profile, a deck with a hole or a concave outline stays flat.
 * The dimensions are nominal values for that shape, not taken from a maker's drawing: compare them with the deck's
 * data sheet. They draw only; no load or check reads them.
 */
export const B_DECK = {
  pitchMm: 152.4,
  /** The flat that carries the roofing, the slope down, the flat that bears on the beams, the slope up. */
  topFlatMm: 88.9,
  webRunMm: 9.525,
  bottomFlatMm: 44.45,
} as const;

/** Design sheet thickness by gauge, mm (0.0295, 0.0358, 0.0474, 0.0598 in). */
const SHEET_MM: Readonly<Record<string, number>> = { "22": 0.749, "20": 0.909, "18": 1.204, "16": 1.519 };
/** Past this many folds a deck is drawn flat, so one enormous deck can't stall a view. */
const MOST_STRIPS = 6000;

interface Point { readonly s: number; readonly p: number }

/** The part of a convex ring on one side of a line of constant `p`. */
function clip(ring: readonly Point[], at: number, above: boolean): Point[] {
  const out: Point[] = [];
  const inside = (q: Point): boolean => (above ? q.p >= at : q.p <= at);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) out.push({ s: a.s + ((b.s - a.s) * (at - a.p)) / (b.p - a.p), p: at });
  });
  return out;
}

const convex = (ring: readonly Vec2[]): boolean => {
  let turn = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], c = ring[(i + 2) % ring.length];
    if (!a || !b || !c) return false;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) continue;
    if (turn && Math.sign(cross) !== turn) return false;
    turn = Math.sign(cross);
  }
  return turn !== 0;
};

/** The fluted sheet under a level or sloped deck top, or null where it is drawn flat. `ribs` is how far across the deck each fold lies, mm. */
export function fluteMesh(outline: readonly Vec2[], spanDirectionDeg: number, topZ: (q: Vec2) => number, depthMm: number, sheetMm: number): { positionsMm: number[]; indices: number[] } | null {
  if (outline.length < 3 || !(depthMm > sheetMm) || !convex(outline)) return null;
  const r = (spanDirectionDeg * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
  const ring = outline.map((v) => ({ s: v.x * c + v.y * sn, p: -v.x * sn + v.y * c }));
  const p0 = Math.min(...ring.map((q) => q.p)), p1 = Math.max(...ring.map((q) => q.p));
  const { pitchMm, topFlatMm, webRunMm, bottomFlatMm } = B_DECK;
  if (((p1 - p0) / pitchMm) * 4 > MOST_STRIPS) return null;
  const low = depthMm - sheetMm;
  // Offset across one rib, and how far its upper face sits under the deck's top there.
  const rib = [[0, 0], [topFlatMm, 0], [topFlatMm + webRunMm, low], [topFlatMm + webRunMm + bottomFlatMm, low], [pitchMm, 0]] as const;
  const positionsMm: number[] = [], indices: number[] = [];
  for (let start = p0; start < p1 - 1e-6; start += pitchMm) {
    for (let k = 1; k < rib.length; k++) {
      const [a, da] = rib[k - 1] ?? [0, 0], [b, db] = rib[k] ?? [0, 0];
      const lo = start + a, hi = Math.min(start + b, p1);
      if (hi - lo <= 1e-6) continue;
      const piece = clip(clip(ring, lo, true), hi, false);
      const n = piece.length;
      if (n < 3) continue;
      const base = positionsMm.length / 3;
      for (const under of [sheetMm, 0]) {
        for (const q of piece) {
          const xy = { x: q.s * c - q.p * sn, y: q.s * sn + q.p * c };
          const drop = da + ((db - da) * (q.p - (start + a))) / (b - a);
          positionsMm.push(xy.x, xy.y, topZ(xy) - drop - under);
        }
      }
      // The ring runs counterclockwise: the bottom faces down, the top up, the sides out.
      for (let i = 1; i + 1 < n; i++) indices.push(base, base + i + 1, base + i, base + n, base + n + i, base + n + i + 1);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        indices.push(base + i, base + j, base + n + j, base + i, base + n + j, base + n + i);
      }
    }
  }
  return indices.length ? { positionsMm, indices } : null;
}

/** Counterclockwise in (s, p), which the face winding above assumes. */
const counterClockwise = (ring: readonly Vec2[]): readonly Vec2[] => {
  let twice = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length] ?? a;
    twice += a.x * b.y - b.x * a.y;
  });
  return twice < 0 ? [...ring].reverse() : ring;
};

export const METAL_DECK_BODY: ClassSolidsRow = {
  classId: METAL_DECK_CLASS,
  label: "Metal deck profile",
  solids(el, ctx) {
    if (el.kind !== "slab" || el.placement?.kind !== "area" || el.placement.holes?.length) return null;
    const { spanDirectionDeg } = el.placement;
    const profile = elementTypeValue(ctx.elements, el, "struct.deck_profile");
    if (spanDirectionDeg === undefined || typeof profile !== "string" || !/^1\.5\s*B/i.test(profile.trim())) return null;
    const gauge = String(elementTypeValue(ctx.elements, el, "struct.deck_gauge") ?? "").trim();
    const top = slabTop(el);
    const { tilt } = top;
    const z = (q: Vec2): number => ctx.floorMm + top.topMm + (tilt ? tilt.rise.x * (q.x - tilt.at.x) + tilt.rise.y * (q.y - tilt.at.y) : 0);
    const mesh = fluteMesh(counterClockwise(el.outline), spanDirectionDeg, z, el.thickness, SHEET_MM[gauge] ?? SHEET_MM["22"] ?? 0.749);
    return mesh && [{ shape: { form: "mesh", ...mesh, category: "structure", role: "architecture" } }];
  },
};
