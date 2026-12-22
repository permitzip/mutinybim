import type { Vec2 } from "../types";
import type { GridBubbleGeometry } from "./callouts";
import { paperTextWidth } from "./text-layout";

/**
 * Grid heads: where each grid's bubble is drawn on a plan, in paper millimetres.
 *
 * The grid line itself never moves. When two heads would overlap, the heads are
 * spread sideways along the sheet edge and joined to the line with a slanted
 * leader (a "jog"), as on a Revit structural plan. The layout is a pure function
 * of the visible grids, the view scale (through their paper geometry) and the
 * view's settings, so the same model and view always print the same jogs, and a
 * view with no collisions prints exactly what it printed before.
 */

/** Gap kept between two bubbles, paper mm. */
export const GRID_HEAD_GAP_MM = 0.8;
/** Straight stub between the slanted leader and the bubble, paper mm. */
export const GRID_HEAD_STUB_MM = 2;
/** The farthest a bubble may sit from its grid line sideways, paper mm. */
export const GRID_HEAD_MAX_LATERAL_MM = 60;
/** Below this sideways offset a head prints straight, paper mm. */
const STRAIGHT_BELOW_MM = 0.05;
/** Weight of a head the person placed: automatic heads move around it. */
const PINNED = 1e6;

/** One grid's hand-placed heads: sideways offset from the grid line in paper mm (positive turns left of the way out), per end. */
export interface GridHeadOverride {
  readonly a?: number;
  readonly b?: number;
}

/** A plan's grid head settings (`ViewProps.gridHeads`). */
export interface GridHeadSettings {
  /** Jog overlapping heads on their own. Absent: on. */
  readonly auto?: boolean;
  /** Heads placed by hand, by grid id. They are never moved by the automatic layout. */
  readonly manual?: Readonly<Record<string, GridHeadOverride>>;
}

export interface GridHeadInput {
  readonly id: string;
  readonly label: string;
  readonly geo: GridBubbleGeometry;
}

export interface GridHeadPlacement {
  readonly gridId: string;
  readonly end: "a" | "b";
  /** Where the grid line ends (paper mm). */
  readonly anchor: Vec2;
  /** Unit vector pointing away from the drawing along the grid. */
  readonly out: Vec2;
  /** Sideways offset of the bubble from the grid line (paper mm); 0 prints straight. */
  readonly lateral: number;
  /** The corner where the slanted leader meets the stub; null when straight. */
  readonly elbow: Vec2 | null;
  readonly center: Vec2;
  readonly radius: number;
  /** True when the person placed this head. */
  readonly manual: boolean;
}

export interface GridHeadLayout {
  readonly heads: ReadonlyMap<string, GridHeadPlacement>;
}

export const gridHeadKey = (gridId: string, end: "a" | "b"): string => `${gridId}:${end}`;

interface Item {
  readonly key: string;
  readonly gridId: string;
  readonly end: "a" | "b";
  readonly anchor: Vec2;
  readonly out: Vec2;
  readonly half: number;
  readonly manual: number | null;
  readonly radius: number;
}

const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;

function center(item: Item, lateral: number): Vec2 {
  const perp = { x: -item.out.y, y: item.out.x };
  const rise = Math.abs(lateral) < STRAIGHT_BELOW_MM ? 0 : Math.abs(lateral) + GRID_HEAD_STUB_MM;
  const reach = rise + item.radius;
  return { x: item.anchor.x + item.out.x * reach + perp.x * lateral, y: item.anchor.y + item.out.y * reach + perp.y * lateral };
}

/** The item at an index the caller has already bounded; a missing one is a bug, not a value. */
function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`no item at ${index}`);
  return item;
}

/** Weighted isotonic regression (pool adjacent violators): the nearest non-decreasing sequence. */
function isotonic(values: readonly number[], weights: readonly number[]): number[] {
  const blocks: { sum: number; weight: number; count: number }[] = [];
  values.forEach((v, i) => {
    blocks.push({ sum: v * nth(weights, i), weight: nth(weights, i), count: 1 });
    while (blocks.length > 1) {
      const last = nth(blocks, blocks.length - 1);
      const prev = nth(blocks, blocks.length - 2);
      if (prev.sum / prev.weight <= last.sum / last.weight) break;
      blocks.splice(blocks.length - 2, 2, { sum: prev.sum + last.sum, weight: prev.weight + last.weight, count: prev.count + last.count });
    }
  });
  return blocks.flatMap((b) => Array.from({ length: b.count }, () => b.sum / b.weight));
}

/**
 * Place every grid head. Heads that already clear each other print straight.
 * Heads that touch are spread sideways by the least movement that leaves a
 * bubble's width between neighbours (the middle ones stay nearest home), and
 * heads placed by hand stay where they were put while the others move around them.
 */
export function layoutGridHeads(grids: readonly GridHeadInput[], settings: GridHeadSettings | undefined): GridHeadLayout {
  const auto = settings?.auto !== false;
  const items: Item[] = [];
  const ordered = [...grids].sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
  for (const g of ordered) {
    const len = Math.hypot(g.geo.pB.x - g.geo.pA.x, g.geo.pB.y - g.geo.pA.y) || 1;
    const along = { x: (g.geo.pB.x - g.geo.pA.x) / len, y: (g.geo.pB.y - g.geo.pA.y) / len };
    const text = paperTextWidth(g.label, 2.8, true);
    const half = Math.max(g.geo.radius, text / 2 + 0.4);
    const manual = settings?.manual?.[g.id];
    const ends: Array<["a" | "b", Vec2, Vec2]> = [["a", g.geo.pA, { x: -along.x, y: -along.y }]];
    if (g.geo.hasBubbleB) ends.push(["b", g.geo.pB, along]);
    for (const [end, anchor, out] of ends) {
      const m = manual?.[end];
      items.push({
        key: gridHeadKey(g.id, end),
        gridId: g.id,
        end,
        anchor,
        out,
        half,
        radius: g.geo.radius,
        manual: typeof m === "number" && Number.isFinite(m) ? Math.max(-GRID_HEAD_MAX_LATERAL_MM, Math.min(GRID_HEAD_MAX_LATERAL_MM, m)) : null,
      });
    }
  }

  const lateral = new Map<string, number>();
  for (const it of items) lateral.set(it.key, it.manual ?? 0);

  if (auto || items.some((it) => it.manual !== null)) {
    // Heads leaving the drawing the same way compete for the same stretch of edge.
    const buckets = new Map<string, Item[]>();
    for (const it of items) {
      const k = `${Math.round((Math.atan2(it.out.y, it.out.x) * 180) / Math.PI * 2)}`;
      buckets.set(k, [...(buckets.get(k) ?? []), it]);
    }
    for (const [, bucket] of [...buckets.entries()].sort((p, q) => Number(p[0]) - Number(q[0]))) {
      if (!auto) break;
      const out = nth(bucket, 0).out;
      const perp = { x: -out.y, y: out.x };
      const outAt = (it: Item) => dot(center(it, it.manual ?? 0), out);
      // Heads leaving at different distances (a jogged head sits further out) only compete when those distances are less than a bubble apart.
      const byOut = [...bucket].sort((p, q) => outAt(p) - outAt(q) || (p.key < q.key ? -1 : 1));
      const rows: Item[][] = [];
      for (const it of byOut) {
        const row = rows[rows.length - 1];
        const last = row?.[row.length - 1];
        if (row && last && outAt(it) - outAt(last) < last.half + it.half + GRID_HEAD_GAP_MM) row.push(it);
        else rows.push([it]);
      }
      for (const row of rows) {
        if (row.length < 2) continue;
        const at = (it: Item) => dot(center(it, it.manual ?? 0), perp);
        const sorted = [...row].sort((p, q) => at(p) - at(q) || (p.key < q.key ? -1 : 1));
        const t = sorted.map(at);
        const offsets = [0];
        sorted.slice(1).forEach((it, i) => offsets.push(nth(offsets, i) + nth(sorted, i).half + it.half + GRID_HEAD_GAP_MM));
        const z = isotonic(
          t.map((v, i) => v - nth(offsets, i)),
          sorted.map((it) => (it.manual !== null ? PINNED : 1)),
        );
        sorted.forEach((it, i) => {
          if (it.manual !== null) return;
          const shift = nth(z, i) + nth(offsets, i) - nth(t, i);
          lateral.set(it.key, Math.max(-GRID_HEAD_MAX_LATERAL_MM, Math.min(GRID_HEAD_MAX_LATERAL_MM, Math.abs(shift) < STRAIGHT_BELOW_MM ? 0 : shift)));
        });
      }
    }
  }

  const heads = new Map<string, GridHeadPlacement>();
  for (const it of items) {
    const lat = lateral.get(it.key) ?? 0;
    const straight = Math.abs(lat) < STRAIGHT_BELOW_MM;
    const perp = { x: -it.out.y, y: it.out.x };
    const rise = Math.abs(lat);
    heads.set(it.key, {
      gridId: it.gridId,
      end: it.end,
      anchor: it.anchor,
      out: it.out,
      lateral: straight ? 0 : lat,
      elbow: straight ? null : { x: it.anchor.x + it.out.x * rise + perp.x * lat, y: it.anchor.y + it.out.y * rise + perp.y * lat },
      center: straight ? { x: it.anchor.x + it.out.x * it.radius, y: it.anchor.y + it.out.y * it.radius } : center(it, lat),
      radius: it.radius,
      manual: it.manual !== null,
    });
  }
  return { heads };
}

/** Whether any head in the layout is jogged. */
export function gridHeadsJogged(layout: GridHeadLayout): boolean {
  for (const h of layout.heads.values()) if (h.elbow) return true;
  return false;
}

/**
 * The settings after one head is placed by hand (`offsetMm`, paper mm from its grid line, clamped to the limit) or handed
 * back to the automatic layout (`null`). Other heads' hand placements and the automatic switch are kept. Null when nothing
 * is left to say, which the view command stores as "no settings".
 */
export function withGridHeadOffset(current: GridHeadSettings | undefined, gridId: string, end: "a" | "b", offsetMm: number | null): GridHeadSettings | null {
  const manual: Record<string, { a?: number; b?: number }> = {};
  for (const [id, o] of Object.entries(current?.manual ?? {})) manual[id] = { ...o };
  const entry: { a?: number; b?: number } = { ...manual[gridId] };
  if (offsetMm === null) delete entry[end];
  else entry[end] = Math.max(-GRID_HEAD_MAX_LATERAL_MM, Math.min(GRID_HEAD_MAX_LATERAL_MM, Math.round(offsetMm * 10) / 10));
  if (entry.a === undefined && entry.b === undefined) delete manual[gridId];
  else manual[gridId] = entry;
  const next: GridHeadSettings = { ...(current?.auto === false ? { auto: false } : {}), ...(Object.keys(manual).length > 0 ? { manual } : {}) };
  return Object.keys(next).length > 0 ? next : null;
}
