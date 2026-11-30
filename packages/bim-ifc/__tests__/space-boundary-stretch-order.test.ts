/**
 * @jest-environment node
 *
 * The order of the edges one element bounds a room on (#234, review of #238).
 * Each later edge's place goes into its boundary's GlobalId, so the order must
 * depend only on where the edges are: the same whichever corner the outline
 * starts from and whatever order the edges are given in.
 *
 * Fails without the change: stretches were compared in pairs with a 1 mm
 * "same place" allowance, which is not an ordering. Three stretches on a wall
 * a hair off square (middles at x = 0, 0.6 and 1.2 mm) compared in a circle,
 * so their places changed with the corner the outline started from.
 */
import type { BimElement, ModelState, Space } from "@permitzip/bim-kernel";
import { exportIfc, readStep } from "../src";
import { placeAmongStretches } from "../src/export";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { modelWith, wall } from "../../bim-kernel/__tests__/a13b-fixtures";
import { ref, text } from "./a13a-ifc-support";

type Point = { readonly x: number; readonly y: number };
type Edge = { readonly start: Point; readonly end: Point };
const pt = (x: number, y: number): Point => ({ x, y });
/** A 1 m stretch running north with its middle at `mid`. */
const northAt = (mid: Point): Edge => ({ start: pt(mid.x, mid.y - 500), end: pt(mid.x, mid.y + 500) });

function orders<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

/** Each stretch's place, by its name, when the stretches are given in this order. */
function placesOf(named: readonly (readonly [string, Edge])[], line?: Edge): Record<string, number | undefined> {
  const place = placeAmongStretches(named.map(() => "W"), named.map(([, e]) => e), () => line ?? null);
  return Object.fromEntries(named.map(([name], i) => [name, place[i]]));
}

describe("the place of each stretch of one element", () => {
  // The reviewer's case: a wall leaning 1.2 mm over 3 m.
  const LEANING: readonly (readonly [string, Edge])[] = [
    ["north", northAt(pt(0, 4000))],
    ["middle", northAt(pt(0.6, 2500))],
    ["south", northAt(pt(1.2, 1000))],
  ];
  const SOUTH_TO_NORTH = { south: 0, middle: 1, north: 2 };

  it("is the same in every order the stretches are given in, along the element's own line", () => {
    const line: Edge = { start: pt(-0.4, 5000), end: pt(1.6, 0) };
    for (const order of orders(LEANING)) expect(placesOf(order, line)).toEqual(SOUTH_TO_NORTH);
  });

  it("is the same in every order when the element's line can't be read: along the way the stretches spread", () => {
    for (const order of orders(LEANING)) expect(placesOf(order)).toEqual(SOUTH_TO_NORTH);
  });

  it("runs west to east along a line nearer east-west, whichever way the line was drawn", () => {
    const stretches: readonly (readonly [string, Edge])[] = [
      ["east", { start: pt(5900, 4925.4), end: pt(4100, 4925.2) }],
      ["west", { start: pt(1900, 4925), end: pt(100, 4924.8) }],
      ["mid", { start: pt(3900, 4925.2), end: pt(2100, 4925) }],
    ];
    const drawnWest: Edge = { start: pt(6000, 5000.5), end: pt(0, 5000) };
    const drawnEast: Edge = { start: drawnWest.end, end: drawnWest.start };
    for (const order of orders(stretches)) {
      expect(placesOf(order, drawnWest)).toEqual({ west: 0, mid: 1, east: 2 });
      expect(placesOf(order, drawnEast)).toEqual({ west: 0, mid: 1, east: 2 });
    }
  });

  it("tells apart two stretches at the same place along the line, exactly", () => {
    // The two sides of a line that stands into the room: same middle along it, a hair apart across it, or not apart at all.
    const line: Edge = { start: pt(0, 0), end: pt(0, 3000) };
    const sides: readonly (readonly [string, Edge])[] = [
      ["east side", { start: pt(0.001, 2000), end: pt(0.001, 1000) }],
      ["west side", { start: pt(0, 1000), end: pt(0, 2000) }],
    ];
    for (const order of orders(sides)) expect(placesOf(order, line)).toEqual({ "west side": 0, "east side": 1 });
    const same: readonly (readonly [string, Edge])[] = [
      ["going south", { start: pt(0, 2000), end: pt(0, 1000) }],
      ["going north", { start: pt(0, 1000), end: pt(0, 2000) }],
    ];
    for (const order of orders(same)) expect(placesOf(order, line)).toEqual({ "going south": 0, "going north": 1 });
  });

  it("numbers each element's stretches on their own, and keeps outline order where an edge can't be read", () => {
    const a = northAt(pt(0, 4000));
    const b = northAt(pt(0, 1000));
    expect(placeAmongStretches(["W", "X", "W", "Y", "X"], [a, a, b, a, b])).toEqual([1, 1, 0, 0, 0]);
    expect(placeAmongStretches(["W", "X", "W"], [])).toEqual([0, 0, 1]);
    expect(placeAmongStretches(["W", "W"], [a, { start: pt(Number.NaN, 0), end: pt(0, 0) }])).toEqual([0, 1]);
  });
});

describe("boundary ids of a room that meets a wall a hair off square three times", () => {
  const PROJECT = { id: "5e0c1d7a-93b4-4c6f-8a21-0f6d2b7e4c35", name: "Room boundaries" };
  const w = (id: string, x1: number, y1: number, x2: number, y2: number): BimElement => wall(id, pt(x1, y1), pt(x2, y2), { thickness: 150 });
  /** Where the west wall's line is at height y: it leans 2 mm east from top to bottom. */
  const westAt = (y: number): number => (2 * (5000 - y)) / 5000;
  /** A closet 1.5 m deep recessed into the west side between y1 and y2. */
  const closet = (id: string, y1: number, y2: number): BimElement[] => [w(`${id}-s`, westAt(y1), y1, 1500, y1), w(`${id}-e`, 1500, y1, 1500, y2), w(`${id}-n`, 1500, y2, westAt(y2), y2)];

  function room(): ModelState {
    const m = new Log(modelWith([w("W-s", 2, 0, 6000, 0), w("W-e", 6000, 0, 6000, 5000), w("W-n", 6000, 5000, 0, 5000), w("W-w", 0, 5000, 2, 0), ...closet("C", 1200, 1900), ...closet("D", 3100, 3800)], "leaning-wall"));
    m.ok({ type: "place_space_in_walls", spaceId: "room", levelId: "L1", seed: pt(4000, 2500), number: "1", name: "Room" });
    return m.head;
  }

  /** The same room with its outline starting `by` corners later. */
  function startingAt(model: ModelState, by: number): ModelState {
    const space = model.elements["room"] as Space;
    if (space.bounds.kind !== "bounded") throw new Error("the room is not bounded");
    const turn = <T>(items: readonly T[]): T[] => [...items.slice(by), ...items.slice(0, by)];
    const turned: Space = { ...space, bounds: { ...space.bounds, outline: turn(space.bounds.outline), boundary: turn(space.bounds.boundary) } };
    return { ...model, elements: { ...model.elements, room: turned } };
  }

  /** Each edge (its element and where it starts) with the GlobalId and the side of the boundary written for it. */
  function boundaryIds(model: ModelState): Record<string, string> {
    const space = model.elements["room"] as Space;
    if (space.bounds.kind !== "bounded") throw new Error("the room is not bounded");
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-11-30T00:00:00" });
    expect(out.report.warnings).toEqual([]);
    const rows = [...readStep(out.text).entities.values()];
    const spaceRow = rows.find((e) => e.type === "IFCSPACE" && text(e, 0) === out.report.globalIds["room"]);
    const bounds = rows.filter((e) => e.type === "IFCRELSPACEBOUNDARY" && ref(e, 4) === spaceRow?.id);
    expect(bounds).toHaveLength(space.bounds.boundary.length);
    return Object.fromEntries(space.bounds.boundary.map((b, i) => [`${b.elementId} from ${b.start.x},${b.start.y}`, `${text(bounds[i], 0)} ${text(bounds[i], 8)}`]));
  }

  it("are the same whichever corner the outline starts from", () => {
    const model = room();
    const space = model.elements["room"] as Space;
    if (space.bounds.kind !== "bounded") throw new Error("the room is not bounded");
    const edges = space.bounds.boundary;
    const onWest = edges.filter((b) => b.elementId === "W-w");
    expect(edges).toHaveLength(12);
    expect(onWest).toHaveLength(3);
    // The case under test: neighbouring stretches under 1 mm apart east-west, the outer two more than 1 mm.
    const xs = onWest.map((b) => (b.start.x + b.end.x) / 2).sort((p, q) => p - q);
    expect((xs[1] ?? 0) - (xs[0] ?? 0)).toBeLessThan(1);
    expect((xs[2] ?? 0) - (xs[1] ?? 0)).toBeLessThan(1);
    expect((xs[2] ?? 0) - (xs[0] ?? 0)).toBeGreaterThan(1);

    const first = boundaryIds(model);
    expect(new Set(Object.values(first).map((v) => v.split(" ")[0])).size).toBe(12);
    for (let by = 1; by < edges.length; by++) expect(boundaryIds(startingAt(model, by))).toEqual(first);
  });
});
