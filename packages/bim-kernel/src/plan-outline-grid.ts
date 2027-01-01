import { pointInOutline } from "./geometry";
import type { Vec2 } from "./types";

/**
 * 2D uniform-grid spatial index over closed plan outlines (rooms, spaces, zones).
 *
 * `findFirst(point)` returns the earliest entry in input order whose outline
 * contains `point` — bit-for-bit identical to a linear `.find()` over
 * `pointInOutline`, including tie-breaking when outlines overlap, while
 * checking only the local bucket and oversized outlines on indexed floors.
 */

export interface PlanOutlineGridEntry<T> {
  readonly item: T;
  readonly outlines: readonly (readonly Vec2[])[];
}

export interface PlanOutlineGrid<T> {
  readonly items: readonly T[];
  findFirst(point: Vec2): T | undefined;
}

interface IndexedOutline<T> {
  readonly order: number;
  readonly item: T;
  readonly outline: readonly Vec2[];
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

const MIN_GRID_OUTLINES = 8;
const MIN_CELL_MM = 3_000;
const MAX_CELL_MM = 20_000;
const MAX_CELLS_PER_OUTLINE = 64;
const COORD_OFFSET = 0x4000000; // 67,108,864 cells (~200,000 km at 3 m cells)
const COORD_STRIDE = 0x8000000;
const AABB_PAD = 1e-9;

/** @internal Pack integer grid coordinates without rounding neighboring cells together. */
export function cellKey(cx: number, cy: number): number | null {
  const ox = cx + COORD_OFFSET;
  const oy = cy + COORD_OFFSET;
  if (ox < 0 || ox >= COORD_STRIDE || oy < 0 || oy >= COORD_STRIDE) return null;
  // Keep the high coordinate signed. Offsetting both would need 54 bits.
  // The signed range [-2^53, 2^53 - 1] is exactly representable.
  return cx * COORD_STRIDE + oy;
}

function outlineBounds(outline: readonly Vec2[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (outline.length < 3) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of outline) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return minX <= maxX && minY <= maxY ? { minX, minY, maxX, maxY } : null;
}

function containsPoint<T>(entry: IndexedOutline<T>, point: Vec2): boolean {
  return (
    point.x >= entry.minX - AABB_PAD &&
    point.x <= entry.maxX + AABB_PAD &&
    point.y >= entry.minY - AABB_PAD &&
    point.y <= entry.maxY + AABB_PAD &&
    pointInOutline(point, entry.outline)
  );
}

/** Build a reusable 2D grid index over `entries`, preserving input-order tie-breaking. */
export function buildPlanOutlineGrid<T>(entries: readonly PlanOutlineGridEntry<T>[]): PlanOutlineGrid<T> {
  const items = entries.map((e) => e.item);
  const all: IndexedOutline<T>[] = [];
  const spans: number[] = [];

  for (let order = 0; order < entries.length; order++) {
    const entry = entries[order];
    if (!entry) continue;
    for (const outline of entry.outlines) {
      const b = outlineBounds(outline);
      if (!b) continue;
      all.push({ order, item: entry.item, outline, minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
      const span = Math.max(b.maxX - b.minX, b.maxY - b.minY);
      if (span > 0) spans.push(span);
    }
  }

  if (all.length < MIN_GRID_OUTLINES) {
    return {
      items,
      findFirst(point: Vec2): T | undefined {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
        for (const cand of all) {
          if (containsPoint(cand, point)) return cand.item;
        }
        return undefined;
      },
    };
  }

  spans.sort((a, b) => a - b);
  const median = spans.length > 0 ? (spans[Math.floor(spans.length / 2)] ?? MIN_CELL_MM) : MIN_CELL_MM;
  const cellSize = Math.min(MAX_CELL_MM, Math.max(MIN_CELL_MM, median));
  const invCell = 1 / cellSize;

  const cells = new Map<number, IndexedOutline<T>[]>();
  const oversized: IndexedOutline<T>[] = [];

  for (const cand of all) {
    const x0 = Math.floor((cand.minX - AABB_PAD) * invCell);
    const x1 = Math.floor((cand.maxX + AABB_PAD) * invCell);
    const y0 = Math.floor((cand.minY - AABB_PAD) * invCell);
    const y1 = Math.floor((cand.maxY + AABB_PAD) * invCell);
    const count = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (!Number.isFinite(count) || count <= 0 || count > MAX_CELLS_PER_OUTLINE || cellKey(x0, y0) === null || cellKey(x1, y1) === null) {
      oversized.push(cand);
      continue;
    }
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const key = cellKey(cx, cy);
        if (key === null) continue;
        let bucket = cells.get(key);
        if (!bucket) {
          bucket = [];
          cells.set(key, bucket);
        }
        bucket.push(cand);
      }
    }
  }

  return {
    items,
    findFirst(point: Vec2): T | undefined {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
      let bestOrder = Infinity;
      let bestItem: T | undefined;

      const key = cellKey(Math.floor(point.x * invCell), Math.floor(point.y * invCell));
      if (key !== null) {
        const bucket = cells.get(key);
        if (bucket) {
          // Buckets are populated in ascending `order`, so the first hit beats everything after it in this cell.
          for (const cand of bucket) {
            if (containsPoint(cand, point)) {
              bestOrder = cand.order;
              bestItem = cand.item;
              break;
            }
          }
        }
      }

      for (const cand of oversized) {
        if (cand.order >= bestOrder) break;
        if (containsPoint(cand, point)) {
          bestOrder = cand.order;
          bestItem = cand.item;
          break;
        }
      }

      return bestItem;
    },
  };
}
