/**
 * @jest-environment node
 *
 * Simple-polygon rules and the exact union behind footing outlines and the footing join.
 */
import { outlineProblem, outlineText, polygonArea, readFootingOutline, unionPolygons, containsPoint, FOOTING_OUTLINE_KEY } from "../src/footing-outline";

const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

describe("outline validation", () => {
  it("accepts rectangles, an L and a concave U", () => {
    expect(outlineProblem(rect(0, 0, 10, 5))).toBeNull();
    expect(outlineProblem([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 }])).toBeNull();
    expect(outlineProblem([{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }, { x: 6, y: 9 }, { x: 6, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 9 }, { x: 0, y: 9 }])).toBeNull();
  });
  it.each([
    ["two corners", [{ x: 0, y: 0 }, { x: 1, y: 1 }], /at least 3/],
    ["a repeated corner", [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 0 }], /same point/],
    ["zero area (collinear)", [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 9, y: 0 }], /no area|fold back|touch/],
    ["a bow tie", [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 10 }], /cross/],
    ["a non-number", [{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }, { x: 5, y: 5 }], /not a number/],
    ["a vertex on another edge", [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 5, y: 0 }, { x: 0, y: 10 }], /touch|cross/],
    ["an edge folded back", [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }], /fold back|touch/],
  ])("rejects %s", (_n, pts, re) => expect(outlineProblem(pts)).toMatch(re));
  it("reads stored text and says why a stored outline is unusable", () => {
    expect(readFootingOutline({})).toEqual({ kind: "none" });
    expect(readFootingOutline({ [FOOTING_OUTLINE_KEY]: outlineText(rect(0, 0, 4, 2)) })).toMatchObject({ kind: "ok" });
    expect(readFootingOutline({ [FOOTING_OUTLINE_KEY]: "{" })).toMatchObject({ kind: "invalid" });
    expect(readFootingOutline({ [FOOTING_OUTLINE_KEY]: "[[0,0],[1,1],[2,2]]" })).toMatchObject({ kind: "invalid", reason: expect.stringMatching(/no area|fold back|touch/) });
    expect(() => outlineText([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toThrow(/can't be used/);
  });
});

describe("unionPolygons", () => {
  const ok = (r: ReturnType<typeof unionPolygons>) => {
    if (!r.ok) throw new Error(r.message);
    return r.points;
  };
  it("joins two overlapping rectangles into an exact L (area, not a bounding box)", () => {
    const u = ok(unionPolygons(rect(0, 0, 6000, 2000), rect(0, 0, 2000, 6000)));
    expect(u).toHaveLength(6);
    expect(polygonArea(u)).toBeCloseTo(6000 * 2000 + 2000 * 6000 - 2000 * 2000, 3);
    expect(containsPoint(u, { x: 5000, y: 5000 })).toBe(false);
    expect(containsPoint(u, { x: 1000, y: 5000 })).toBe(true);
  });
  it("is order and winding independent", () => {
    const a = rect(0, 0, 6000, 2000);
    const b = rect(1000, 1000, 3000, 5000);
    const x = ok(unionPolygons(a, b));
    const y = ok(unionPolygons([...b].reverse(), a));
    expect(polygonArea(x)).toBeCloseTo(polygonArea(y), 6);
    expect(polygonArea(x)).toBeCloseTo(12_000_000 + 8_000_000 - 2_000_000, 3);
  });
  it("joins three in turn, area counted once", () => {
    let u = ok(unionPolygons(rect(0, 0, 4000, 2000), rect(3000, 0, 7000, 2000)));
    u = ok(unionPolygons(u, rect(3000, 1000, 5000, 5000)));
    expect(polygonArea(u)).toBeCloseTo(14_000_000 + 2000 * 3000, 3);
  });
  it("joins footprints that only share an edge, and one fully inside another", () => {
    expect(polygonArea(ok(unionPolygons(rect(0, 0, 2000, 2000), rect(2000, 0, 5000, 2000))))).toBeCloseTo(10_000_000, 3);
    expect(polygonArea(ok(unionPolygons(rect(0, 0, 5000, 5000), rect(1000, 1000, 2000, 2000))))).toBeCloseTo(25_000_000, 3);
  });
  it("refuses separate, corner-touching and hole-making footprints in words", () => {
    expect(unionPolygons(rect(0, 0, 1000, 1000), rect(5000, 5000, 6000, 6000))).toMatchObject({ ok: false, reason: "disjoint" });
    expect(unionPolygons(rect(0, 0, 1000, 1000), rect(1000, 1000, 2000, 2000))).toMatchObject({ ok: false, reason: "touch_at_point" });
    const u = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 9000 }, { x: 6000, y: 9000 }, { x: 6000, y: 3000 }, { x: 3000, y: 3000 }, { x: 3000, y: 9000 }, { x: 0, y: 9000 }];
    expect(unionPolygons(u, rect(2000, 8000, 7000, 10000))).toMatchObject({ ok: false, reason: "hole" });
    expect(unionPolygons([{ x: 0, y: 0 }, { x: 1, y: 1 }], rect(0, 0, 1, 1))).toMatchObject({ ok: false, reason: "invalid" });
  });
});
