// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { uncoveredRoofSpans } from "../src/junction-geometry";

const start = { x: 0, y: 0 }, end = { x: 1000, y: 0 };
const rectangle = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
];

describe("authored roof footprint coverage", () => {
  it("returns the portions before and after the wall overlaps the named roof", () => {
    expect(uncoveredRoofSpans(start, end, 100, rectangle(50, -100, 800, 100))).toEqual([
      { startMm: 0, endMm: 50 }, { startMm: 800, endMm: 1000 },
    ]);
    expect(uncoveredRoofSpans(start, end, 100, rectangle(0, 60, 1000, 100))).toEqual([
      { startMm: 0, endMm: 1000 },
    ]);
  });

  it("uses the entire wall strip, including exact contact at its edge", () => {
    expect(uncoveredRoofSpans(start, end, 100, rectangle(0, 40, 1000, 100))).toEqual([]);
    expect(uncoveredRoofSpans(start, end, 100, rectangle(0, 50, 1000, 100))).toEqual([]);
  });

  it("keeps the gap between disjoint components of a concave roof's overlap", () => {
    const footprint = [
      { x: 0, y: -80 }, { x: 200, y: -80 }, { x: 200, y: 100 }, { x: 800, y: 100 },
      { x: 800, y: -80 }, { x: 1000, y: -80 }, { x: 1000, y: 200 }, { x: 0, y: 200 },
    ];
    expect(uncoveredRoofSpans(start, end, 100, footprint)).toEqual([{ startMm: 200, endMm: 800 }]);
    expect(uncoveredRoofSpans(start, end, 100, [...footprint].reverse())).toEqual([{ startMm: 200, endMm: 800 }]);
  });

  it("measures the angled crossing from the start of a rotated wall", () => {
    const rotate = ({ x, y }: { x: number; y: number }) => ({ x: 1200 + 0.6 * x - 0.8 * y, y: 500 + 0.8 * x + 0.6 * y });
    const angled = [{ x: 0, y: 0 }, { x: 1000, y: 100 }, { x: 1000, y: 150 }, { x: 0, y: 50 }];
    const gaps = uncoveredRoofSpans(rotate(start), rotate(end), 100, angled.map(rotate));

    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.startMm).toBeCloseTo(500, 4);
    expect(gaps[0]?.endMm).toBeCloseTo(1000, 4);
  });
});
