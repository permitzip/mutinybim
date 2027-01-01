// SPDX-License-Identifier: Apache-2.0
import { barFaces, facesVolume, filletFaces, pieceFaces, type PieceShape, type SolidFace } from "../src/fabrication/solid-faces";

/** Volumes worked out by hand. The faces are flat, so a round hole is a 24-sided one. */
const round = (d: number, n = 24): number => (n * (d / 2) ** 2 * Math.sin((2 * Math.PI) / n)) / 2;
const box = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
/** A square-cornered wide flange: 100 wide, 200 deep, web 10, flanges 20. */
const WIDE = [[-50, -100], [50, -100], [50, -80], [5, -80], [5, 80], [50, 80], [50, 100], [-50, 100], [-50, 80], [-5, 80], [-5, -80], [-50, -80]].map(([x = 0, y = 0]) => ({ x, y })), WIDE_AREA = 2 * 100 * 20 + 160 * 10;
const make = (p: Partial<PieceShape>): PieceShape => ({ outline: box(100, 10), hollow: null, length: 300, copes: [], holes: [], ...p });
/** Turned a little and moved off, so a face with the wrong side out cannot hide. */
const volume = (p: PieceShape): number => { const made = pieceFaces(p); expect(made.undrawn).toEqual([]); return facesVolume(made.faces.map((f): SolidFace => { const at = ([x, u, v]: readonly [number, number, number]) => [1000 + x, u + 700, v - 300] as const; return { outer: f.outer.map(at), holes: f.holes.map((h) => h.map(at)) }; })); };
/** Every edge is shared by two faces that run it opposite ways: nothing open, nothing inside out. */
function closed(p: PieceShape): boolean {
  const n = new Map<string, number>(), key = (q: readonly number[]) => q.map((v) => v.toFixed(4)).join();
  for (const f of pieceFaces(p).faces) for (const r of [f.outer, ...f.holes]) r.forEach((a, i) => { const b = r[(i + 1) % r.length] ?? a, [k, l] = [key(a), key(b)]; n.set(`${k}>${l}`, (n.get(`${k}>${l}`) ?? 0) + 1); });
  return [...n].every(([k, v]) => { const [a, b] = k.split(">"); return n.get(`${b}>${a}`) === v; });
}

it("makes a plate with its holes through it", () => {
  const p = make({ holes: [{ id: "a", at: [50, 20, 0], way: "v", diameter: 22 }, { id: "b", at: [250, -20, 0], way: "v", diameter: 22 }] });
  expect(volume(p)).toBeCloseTo(300 * 100 * 10 - 2 * round(22) * 10, 3);
  expect(closed(p)).toBe(true);
});

it("drills a wide flange through its web or through one flange, not both", () => {
  const web = { id: "w", at: [100, 0, 0] as const, way: "u" as const, diameter: 20 }, top = { id: "t", at: [100, 30, 90] as const, way: "v" as const, diameter: 20 }, low = { id: "l", at: [60, -30, -90] as const, way: "v" as const, diameter: 20 };
  const p = make({ outline: WIDE, holes: [web, top, low] });
  expect(volume(p)).toBeCloseTo(300 * WIDE_AREA - round(20) * (10 + 20 + 20), 3);
  expect(closed(p)).toBe(true);
});

it("copes a corner, with and without a rounded corner, at either end", () => {
  // 60 long and 40 deep takes the whole flange, 100 x 20, and 20 of the web, 10 thick.
  const gone = 60 * (100 * 20 + 20 * 10), p = make({ outline: WIDE, copes: [{ end: "start", length: 60, depth: 40, radius: 0 }, { end: "end", length: 60, depth: 40, radius: 0 }], holes: [{ id: "w", at: [30, 0, 0], way: "u", diameter: 20 }] });
  expect(volume(p)).toBeCloseTo(300 * WIDE_AREA - 2 * gone - round(20) * 10, 3);
  // A radius of 12 leaves the corner outside a quarter circle, drawn as six straight cuts, in the web.
  const r = 12, left = (r * r - 6 * ((r * r * Math.sin(Math.PI / 12)) / 2)) * 10, q = make({ outline: WIDE, copes: [{ end: "start", length: 60, depth: 40, radius: r }] });
  expect(volume(q)).toBeCloseTo(300 * WIDE_AREA - gone + left, 3);
  expect(volume(make({ outline: WIDE, copes: [{ end: "end", length: 60, depth: 40, radius: r }] }))).toBeCloseTo(300 * WIDE_AREA - gone + left, 3);
});

it("makes a tube, a channel's sloped sides and an angle", () => {
  expect(volume(make({ outline: box(100, 60), hollow: box(80, 40) }))).toBeCloseTo(300 * (6000 - 3200), 3);
  expect(volume(make({ outline: box(100, 60), hollow: box(80, 40), holes: [{ id: "one wall", at: [150, 45, 0], way: "u", diameter: 20 }] }))).toBeCloseTo(300 * 2800 - round(20) * 10, 3);
  const angle = [[-40, -30], [40, -30], [40, -20], [-30, -20], [-30, 30], [-40, 30]].map(([x = 0, y = 0]) => ({ x, y }));
  expect(volume(make({ outline: angle, holes: [{ id: "a", at: [30, -35, 5], way: "u", diameter: 14 }] }))).toBeCloseTo(300 * (800 + 500) - round(14) * 10, 3);
});

it("says which hole it cannot drill, and drills nothing in its place", () => {
  const made = pieceFaces(make({ holes: [{ id: "off the edge", at: [150, 45, 0], way: "v", diameter: 22 }] }));
  expect(made.undrawn).toEqual(["off the edge"]);
  expect(facesVolume(made.faces.map((f) => ({ outer: f.outer, holes: f.holes })))).toBeCloseTo(300_000, 3);
});

it("makes bars and fillet welds the right way out", () => {
  for (const way of [[0, 0, -1], [1, 0, 0], [0.6, 0.8, 0]] as const) expect(facesVolume(barFaces([500, -900, 30], way, 60, 20))).toBeCloseTo(round(20, 16) * 60, 3);
  expect(facesVolume(filletFaces([10, 20, 30], [0, 0, 1], [1, 0, 0], 100, 8))).toBeCloseTo(3200, 6);
});
