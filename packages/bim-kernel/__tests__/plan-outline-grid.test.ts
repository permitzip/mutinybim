// SPDX-License-Identifier: Apache-2.0
import { buildPlanOutlineGrid, pointInOutline, type PlanOutlineGridEntry, type Vec2 } from "../src";
import { cellKey } from "../src/plan-outline-grid";

const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

function linearFind<T>(entries: readonly PlanOutlineGridEntry<T>[], p: Vec2): T | undefined {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return undefined;
  return entries.find((e) => e.outlines.some((o) => o.length >= 3 && pointInOutline(p, o)))?.item;
}

describe("PlanOutlineGrid", () => {
  it("keeps adjacent grid cells distinct near the origin and at both packing limits", () => {
    const limit = 2 ** 26;
    const coords = [-limit, -limit + 1, -1, 0, 1, limit - 2, limit - 1];
    const keys = coords.flatMap((x) => coords.map((y) => cellKey(x, y)));
    expect(keys).not.toContain(null);
    expect(new Set(keys).size).toBe(coords.length ** 2);
    expect(cellKey(limit, 0)).toBeNull();
    expect(cellKey(0, -limit - 1)).toBeNull();
  });

  it("matches linear pointInOutline on small floors (< 8 outlines) and large floors (200+ outlines)", () => {
    for (const count of [4, 240]) {
      const entries: PlanOutlineGridEntry<string>[] = [];
      for (let i = 0; i < count; i++) {
        const col = i % 20;
        const row = Math.floor(i / 20);
        const x0 = col * 5000;
        const y0 = row * 4000;
        entries.push({ item: `R-${i}`, outlines: [rect(x0, y0, x0 + 4800, y0 + 3800)] });
      }
      const grid = buildPlanOutlineGrid(entries);
      expect(grid.items).toHaveLength(count);
      for (let i = 0; i < count; i += Math.max(1, Math.floor(count / 25))) {
        const col = i % 20;
        const row = Math.floor(i / 20);
        const inside: Vec2 = { x: col * 5000 + 2400, y: row * 4000 + 1900 };
        const gap: Vec2 = { x: col * 5000 + 4900, y: row * 4000 + 1900 };
        expect(grid.findFirst(inside)).toBe(linearFind(entries, inside));
        expect(grid.findFirst(inside)).toBe(`R-${i}`);
        expect(grid.findFirst(gap)).toBeUndefined();
      }
    }
  });

  it("preserves exact input-order tie-breaking across overlapping small, concave, and oversized outlines", () => {
    // Concave L-shape covering [0..10000]x[0..10000] minus [5000..10000]x[5000..10000].
    const lShape: Vec2[] = [
      { x: 0, y: 0 },
      { x: 10000, y: 0 },
      { x: 10000, y: 5000 },
      { x: 5000, y: 5000 },
      { x: 5000, y: 10000 },
      { x: 0, y: 10000 },
    ];
    const entries: PlanOutlineGridEntry<string>[] = [
      // Order 0: oversized 100 km outline routed to the oversized list
      { item: "huge-first", outlines: [rect(-50_000_000, -50_000_000, 50_000_000, 50_000_000)] },
      // Orders 1..10: regular grid rooms to trigger the grid path (>= 8 outlines)
      ...Array.from({ length: 10 }, (_, i) => ({
        item: `grid-${i}`,
        outlines: [rect(i * 4000, 0, i * 4000 + 3800, 3800)],
      })),
    ];
    const gridHugeFirst = buildPlanOutlineGrid(entries);
    expect(gridHugeFirst.findFirst({ x: 1000, y: 1000 })).toBe("huge-first");

    // Now place the oversized outline AFTER the regular rooms and concave L-shape.
    const entriesSmallFirst: PlanOutlineGridEntry<string>[] = [
      { item: "l-shape", outlines: [lShape] },
      { item: "notch-fill", outlines: [rect(5000, 5000, 10000, 10000)] },
      ...Array.from({ length: 10 }, (_, i) => ({
        item: `pad-${i}`,
        outlines: [rect(20000 + i * 4000, 0, 20000 + i * 4000 + 3500, 3500)],
      })),
      { item: "huge-last", outlines: [rect(-50_000_000, -50_000_000, 50_000_000, 50_000_000)] },
    ];
    const gridSmallFirst = buildPlanOutlineGrid(entriesSmallFirst);
    const probes: Vec2[] = [
      { x: 2000, y: 2000 },   // inside L-shape (order 0 beats huge-last)
      { x: 7500, y: 7500 },   // inside L-shape AABB notch -> misses L-shape, hits notch-fill (order 1)
      { x: -10000, y: -10000 }, // outside all small rooms, hits huge-last
      { x: 90_000_000, y: 0 }, // outside everything
    ];
    for (const p of probes) {
      expect(gridSmallFirst.findFirst(p)).toBe(linearFind(entriesSmallFirst, p));
    }
    expect(gridSmallFirst.findFirst({ x: 2000, y: 2000 })).toBe("l-shape");
    expect(gridSmallFirst.findFirst({ x: 7500, y: 7500 })).toBe("notch-fill");
    expect(gridSmallFirst.findFirst({ x: -10000, y: -10000 })).toBe("huge-last");
  });

  it("ignores degenerate outlines and non-finite coordinates without throwing", () => {
    const entries: PlanOutlineGridEntry<string>[] = [
      { item: "empty", outlines: [[]] },
      { item: "line", outlines: [[{ x: 0, y: 0 }, { x: 1000, y: 0 }]] },
      { item: "nan", outlines: [[{ x: Number.NaN, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }]] },
      ...Array.from({ length: 10 }, (_, i) => ({
        item: `valid-${i}`,
        outlines: [rect(i * 4000, 0, i * 4000 + 3500, 3500)],
      })),
    ];
    const grid = buildPlanOutlineGrid(entries);
    expect(grid.findFirst({ x: Number.NaN, y: 100 })).toBeUndefined();
    expect(grid.findFirst({ x: Number.POSITIVE_INFINITY, y: 100 })).toBeUndefined();
    expect(grid.findFirst({ x: 1000, y: 1000 })).toBe("valid-0");
  });
});
