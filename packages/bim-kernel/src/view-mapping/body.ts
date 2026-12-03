import { elementSolid, hull2 } from "../drawing/solids";
import type { RunPoint } from "../routing/types";
import type { BimElement, ModelState, Vec2, ViewElement } from "../types";
import { viewMapping, type ViewMapping } from "./mapping";

/**
 * The element's drawn body in a plan, section or elevation, as a convex
 * outline in the drawing frame (millimetres). A modeled part's mesh is
 * included, so the outline is the cabinet you see, not only the leftover
 * curb or intake pieces. Null when the element has no body.
 */
export function elementBodyInView(model: ModelState, view: ViewElement, el: BimElement): readonly Vec2[] | null {
  const mapping = viewMapping(model, view);
  if (mapping.kind !== "plan" && mapping.kind !== "section") return null;
  const body = projectSolidOutline(model, mapping, el);
  if (!body) return null;
  const poly = hull2(body.pts);
  return poly.length >= 3 ? poly : null;
}

/**
 * Where a ray from the outline's centre through `toward` leaves the outline.
 * A tag leader uses this so it lands on the cabinet edge facing the tag.
 */
export function bodyRimToward(outline: readonly Vec2[], toward: Vec2): Vec2 | null {
  if (outline.length < 3) return null;
  let cx = 0;
  let cy = 0;
  for (const p of outline) {
    cx += p.x;
    cy += p.y;
  }
  cx /= outline.length;
  cy /= outline.length;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (dx * dx + dy * dy < 1e-6) return null;
  let best = 0;
  let hit: Vec2 | null = null;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const wx = a.x - cx;
    const wy = a.y - cy;
    const t = (wx * ey - wy * ex) / den;
    const u = (wx * dy - wy * dx) / den;
    if (t > best && u >= -1e-6 && u <= 1 + 1e-6) {
      best = t;
      hit = { x: cx + dx * t, y: cy + dy * t };
    }
  }
  return hit;
}

/** Projected solid vertices (pieces plus a modeled mesh's bounding box) in the drawing frame. */
export function projectSolidOutline(model: ModelState, mapping: ViewMapping, el: BimElement): { pts: Vec2[]; depth: number; far: number } | null {
  const solid = elementSolid(model, el, mapping.floorMm);
  if (!solid) return null;
  const pts: Vec2[] = [];
  let depth = -Infinity;
  let far = Infinity;
  const push = (q: RunPoint) => {
    const d = mapping.toDrawing(q);
    pts.push({ x: d.u, y: d.v });
    if (d.depth > depth) depth = d.depth;
    if (d.depth < far) far = d.depth;
  };
  for (const piece of solid.pieces) {
    for (const q of piece.r0) push(q);
    for (const q of piece.r1) push(q);
  }
  const positions = solid.mesh?.positions;
  if (positions && positions.length >= 3) {
    for (const q of meshAabbCorners(positions)) push(q);
  }
  if (pts.length === 0) return null;
  return { pts, depth, far };
}

/** Eight corners of a mesh's axis-aligned box, so a modeled cabinet is pickable and taggable. */
function meshAabbCorners(positions: ArrayLike<number>): RunPoint[] {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return [];
  const out: RunPoint[] = [];
  for (const x of [minX, maxX]) for (const y of [minY, maxY]) for (const z of [minZ, maxZ]) out.push({ x, y, z });
  return out;
}
