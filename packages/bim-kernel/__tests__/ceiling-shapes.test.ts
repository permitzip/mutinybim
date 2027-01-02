/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
// A ceiling takes the outlines and holes a floor takes, and refuses the ones a floor refuses.
import { twoLevels } from "./a13a-fixtures";

const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const room = box(0, 0, 6000, 4000);
/** 6 m x 4 m, with a notch 2 m wide cut in from the top. */
const u = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 4000, y: 4000 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 4000 }, { x: 0, y: 4000 }];
const slit = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2000 }, { x: 8000, y: 2000 }, { x: 6000, y: 2000 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
const board = (outline: object[], holes?: object[][]) => ({ type: "create_ceiling", ceilings: [{ ceilingId: "c", levelId: "L1", heightMm: 2700, outline, ...(holes ? { holes } : {}) }] });

it.each([
  ["a hole across the notch of a U", u, [box(1000, 2500, 5000, 3000)], /inside/],
  ["a cut flush with the edge", room, [box(0, 1000, 900, 2000)], /strictly inside/],
  ["two holes touching at a corner", room, [box(500, 500, 1000, 1000), box(1000, 1000, 2000, 2000)], /holes 1 and 2 overlap/],
  ["a hole inside a hole", room, [box(1000, 1000, 3000, 3000), box(1500, 1500, 2500, 2500)], /holes 1 and 2 overlap/],
  ["two holes that overlap", room, [box(1000, 1000, 3000, 3000), box(2500, 2500, 3500, 3500)], /holes 1 and 2 overlap/],
  ["an outline that doubles back", slit, undefined, /crosses/],
] as const)("refuses %s, when drawn and when edited", (_name, outline, holes, why) => {
  const m = twoLevels("ceiling-shapes");
  expect(m.refused(board([...outline], holes?.map(h => [...h])))).toMatch(why);
  m.ok(board(room));
  expect(m.refused({ type: "edit_ceiling", ceilingId: "c", outline, ...(holes ? { holes } : {}) })).toMatch(why);
});

it("still takes plain shapes: holes apart from each other, a U, and a hole in one arm of it", () => {
  const m = twoLevels("ceiling-shapes-ok");
  m.ok(board(room, [box(1000, 1000, 2000, 2000), box(3000, 1000, 4000, 2000)]));
  m.ok({ type: "edit_ceiling", ceilingId: "c", outline: u, holes: [box(500, 2500, 1500, 3500)] });
});

it("a ceiling already stored with overlapping holes can still change height", () => {
  const m = twoLevels("ceiling-shapes-old");
  m.ok(board(room, [box(1000, 1000, 2000, 2000)]));
  const c = m.head.elements.c!;
  m.head = { ...m.head, elements: { ...m.head.elements, c: { ...c, holes: [box(1000, 1000, 3000, 3000), box(2500, 2500, 3500, 3500)] } as typeof c } };
  m.ok({ type: "edit_ceiling", ceilingId: "c", heightMm: 2600 });
  expect(m.head.elements.c).toMatchObject({ heightMm: 2600, holes: [{}, {}] });
});

it("rechecks retained openings if an edit moves the ceiling edge up to them", () => {
  const m = twoLevels("ceiling-shapes-move");
  m.ok(board(room, [box(1000, 1000, 2000, 2000)]));
  const before = m.head.elements.c;
  expect(m.refused({ type: "edit_ceiling", ceilingId: "c", outline: box(1000, 0, 6000, 4000) })).toMatch(/strictly inside/);
  expect(m.head.elements.c).toEqual(before);
  m.ok({ type: "edit_ceiling", ceilingId: "c", outline: box(999, 0, 6000, 4000) });
});
