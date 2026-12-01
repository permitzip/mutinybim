/**
 * @jest-environment node
 *
 * Rooms stay separate where walls of different thickness meet in line
 * (issue #196). On an L-shaped plan a partition carries on the line of an
 * outside wall at the L's inside corner. With the same thickness the two
 * rooms either side were found; with a thinner partition they ran together
 * ("101 South already fills this room"), with a thicker one the first room
 * was refused ("No closed room here: the walls leave a gap"). The same step
 * with no corner at all (a thin wall filling a gap in a thick one) left the
 * room open too.
 *
 * A wall bounded rooms by its two side faces only. Where walls meet in line
 * at different thicknesses, the wider one's end shows either side of the
 * narrower one, and nothing joined the side faces across that step. A joined
 * end now bounds rooms where the walls it meets leave it bare.
 *
 */
import type { Vec2 } from "../src";
import { bindModelPacks, PackSet, unbindModelPacks } from "../src/packs";
import { boundarySegmentsOfLevel } from "../src/spaces/boundaries/boundary-index";
import { detectRoomsFromWalls } from "../src/spaces/detect";
import { spaceAreaM2 } from "../src/spaces/space-geometry";
import { Log, twoLevels } from "./a13a-fixtures";
import { L1 } from "./a13b-fixtures";

const ID = "a13b-thickness-step";

beforeAll(() => bindModelPacks(ID, PackSet.create([])));
afterAll(() => unbindModelPacks(ID));

const FT = 304.8;
const IN = 25.4;
const ft = (x: number, y: number): Vec2 => ({ x: x * FT, y: y * FT });

interface Plan {
  /** Outside walls' thickness (mm). */
  readonly outside: number;
  /** The partition's thickness (mm). */
  readonly partition: number;
  /** The partition's line moved this far north of the corner's line (mm). */
  readonly shift?: number;
  readonly mirror?: boolean;
  readonly turnDeg?: number;
  /** Ids of the three walls at the inside corner: the outside wall in line, the outside wall across, the partition. */
  readonly ids?: readonly [string, string, string];
}

const moved = (plan: Plan) => {
  const a = ((plan.turnDeg ?? 0) * Math.PI) / 180;
  return (p: Vec2): Vec2 => {
    const x = plan.mirror ? -p.x : p.x;
    return { x: x * Math.cos(a) - p.y * Math.sin(a), y: x * Math.sin(a) + p.y * Math.cos(a) };
  };
};

function drawWall(m: Log, id: string, start: Vec2, end: Vec2, thicknessMm: number): void {
  m.ok({ type: "create_element", elementId: id, kind: "wall", levelId: "L1", placement: { kind: "line", start, end }, size: { thicknessMm, heightMm: 3048 } });
}

/** The issue's plan: an L of outside walls (inside corner at 20 ft, 15 ft) and a partition from the west wall to that corner. */
function lPlan(plan: Plan): Log {
  const m = twoLevels(ID);
  const to = moved(plan);
  const [inLine, across, partition] = plan.ids ?? ["w-3", "w-4", "w-7"];
  const ring = [ft(0, 0), ft(40, 0), ft(40, 15), ft(20, 15), ft(20, 30), ft(0, 30)];
  const ringIds = ["w-1", "w-2", inLine, across, "w-5", "w-6"];
  ring.forEach((p, i) => drawWall(m, ringIds[i] as string, to(p), to(ring[(i + 1) % ring.length] as Vec2), plan.outside));
  const y = 15 * FT + (plan.shift ?? 0);
  drawWall(m, partition, to({ x: 0, y }), to({ x: 20 * FT, y }), plan.partition);
  return m;
}

interface Room {
  readonly areaM2: number;
  readonly corners: number;
  readonly outline: readonly Vec2[];
  readonly walls: readonly string[];
}

function place(m: Log, id: string, number: string, name: string, seed: Vec2): Room {
  m.ok({ type: "place_space_in_walls", spaceId: id, levelId: "L1", seed, number, name });
  const s = m.head.elements[id];
  if (s?.kind !== "space" || s.bounds.kind !== "bounded") throw new Error(`${id} is not a bounded space`);
  const areaM2 = spaceAreaM2(m.head.elements, s);
  if (areaM2 === null) throw new Error(`${id} has no area`);
  return { areaM2, corners: s.bounds.outline.length, outline: s.bounds.outline, walls: s.bounds.boundary.map((b) => b.elementId) };
}

function twoRooms(plan: Plan, m: Log = lPlan(plan)): { south: Room; north: Room } {
  const to = moved(plan);
  const south = place(m, "s-101", "101", "South", to(ft(10, 7)));
  const north = place(m, "s-102", "102", "North", to(ft(10, 22)));
  return { south, north };
}

/** The two rooms' areas (m²) as drawn, with the default ids: the L's inside, less the partition, the step falling where the joins put it. */
function expected(plan: Plan): { south: number; north: number } {
  const h = plan.outside / 2;
  const line = 15 * FT + (plan.shift ?? 0);
  const partSouth = line - plan.partition / 2;
  const partNorth = line + plan.partition / 2;
  const wallSouth = 15 * FT - h;
  const lower = (40 * FT - 2 * h) * (15 * FT - 2 * h);
  // A thinner partition leaves a strip north of the outside wall's inside face, west of the corner; a thicker one takes one out as far as the far face of the wall across.
  const south = partSouth >= wallSouth ? lower + (20 * FT - 2 * h) * (partSouth - wallSouth) : lower - 20 * FT * (wallSouth - partSouth);
  const north = (20 * FT - 2 * h) * (30 * FT - h - partNorth);
  return { south: south / 1e6, north: north / 1e6 };
}

const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });

describe("a13b rooms across a thickness step (#196)", () => {
  it.each([
    ["5 in (thinner)", 5 * IN],
    ["6 in (thinner)", 6 * IN],
    ["8 in (the same)", 8 * IN],
    ["10 in (thicker)", 10 * IN],
  ])("the issue's L plan with a %s partition makes two rooms", (_label, partition) => {
    const plan: Plan = { outside: 8 * IN, partition };
    const { south, north } = twoRooms(plan);
    const want = expected(plan);
    expect(south.areaM2).toBeCloseTo(want.south, 6);
    expect(north.areaM2).toBeCloseTo(want.north, 6);
    expect(south.walls).toContain("w-7");
    expect(north.walls).toContain("w-7");
    expect(south.walls).not.toContain("w-5");
    expect(north.walls).not.toContain("w-1");
  });

  it("the thinner partition's rooms follow the wall faces, stepping at the wider wall's end", () => {
    const { south, north } = twoRooms({ outside: 8 * IN, partition: 5 * IN });
    expect(south.outline.map(round)).toEqual([
      { x: 101.6, y: 101.6 },
      { x: 12090.4, y: 101.6 },
      { x: 12090.4, y: 4470.4 },
      { x: 5994.4, y: 4470.4 },
      { x: 5994.4, y: 4508.5 },
      { x: 101.6, y: 4508.5 },
    ]);
    expect(south.walls).toEqual(["w-1", "w-2", "w-3", "w-3", "w-7", "w-6"]);
    expect(north.outline.map(round)).toEqual([
      { x: 101.6, y: 4635.5 },
      { x: 5994.4, y: 4635.5 },
      { x: 5994.4, y: 4673.6 },
      { x: 5994.4, y: 9042.4 },
      { x: 101.6, y: 9042.4 },
    ]);
    expect(north.walls).toEqual(["w-7", "w-3", "w-4", "w-5", "w-6"]);
  });

  it.each([
    ["thinner, flush with the outside wall's inside face", 5 * IN, -1.5 * IN],
    ["thinner, flush with the outside wall's outside face", 5 * IN, 1.5 * IN],
    ["thinner, off centre", 5 * IN, 0.5 * IN],
    ["thicker, flush with the outside wall's inside face", 10 * IN, 1 * IN],
    ["thicker, flush with the outside wall's outside face", 10 * IN, -1 * IN],
  ])("a partition %s still makes two rooms", (_label, partition, shift) => {
    const plan: Plan = { outside: 8 * IN, partition, shift };
    const { south, north } = twoRooms(plan);
    const want = expected(plan);
    expect(south.areaM2).toBeCloseTo(want.south, 6);
    expect(north.areaM2).toBeCloseTo(want.north, 6);
    expect(south.walls).toContain("w-7");
    expect(north.walls).toContain("w-7");
  });

  const TURNS: ReadonlyArray<readonly [string, Pick<Plan, "mirror" | "turnDeg">]> = [
    ["mirrored", { mirror: true }],
    ["turned 90°", { turnDeg: 90 }],
    ["turned 180°", { turnDeg: 180 }],
    ["turned 30°", { turnDeg: 30 }],
    ["mirrored and turned 30°", { mirror: true, turnDeg: 30 }],
    ["turned 247°", { turnDeg: 247 }],
  ];
  it.each(TURNS.flatMap(([label, turn]) => [5, 10].map((inches) => [`${inches} in partition, ${label}`, inches * IN, turn] as const)))("%s: the same two rooms", (_label, partition, turn) => {
    const plan: Plan = { outside: 8 * IN, partition, ...turn };
    const { south, north } = twoRooms(plan);
    const want = expected(plan);
    // Corners are stored to the thousandth of a millimetre, so a turned room's area is good to four places.
    expect(south.areaM2).toBeCloseTo(want.south, 4);
    expect(north.areaM2).toBeCloseTo(want.north, 4);
    expect(south.corners).toBe(6);
    expect(north.corners).toBe(partition < 8 * IN ? 5 : 4);
  });

  // Which wall runs through a three-wall corner turns on thickness, then on id. Whatever the ids, the rooms close.
  const ORDERS: ReadonlyArray<readonly [string, string, string]> = [
    ["a", "b", "c"],
    ["a", "c", "b"],
    ["b", "a", "c"],
    ["b", "c", "a"],
    ["c", "a", "b"],
    ["c", "b", "a"],
  ];
  it.each(ORDERS.flatMap((ids) => [5, 10].map((inches) => [`${inches} in partition, ids ${ids.join(" ")}`, inches * IN, ids] as const)))("%s: two rooms whichever wall runs through", (_label, partition, ids) => {
    const plan: Plan = { outside: 8 * IN, partition, ids };
    const { south, north } = twoRooms(plan);
    const want = expected(plan);
    // The step sits at one face or the other of the wall across, by which wall runs through: under 0.01 m² either way.
    expect(Math.abs(south.areaM2 - want.south)).toBeLessThan(0.01);
    expect(Math.abs(north.areaM2 - want.north)).toBeLessThan(0.01);
    expect(south.walls).toContain(ids[2]);
    expect(north.walls).toContain(ids[2]);
  });

  it("the walls propose exactly those two rooms, never a wall's body", () => {
    for (const partition of [5 * IN, 10 * IN]) {
      const plan: Plan = { outside: 8 * IN, partition };
      const m = lPlan(plan);
      const found = detectRoomsFromWalls(m.head.elements, L1);
      const want = expected(plan);
      expect(found.map((p) => p.areaM2).sort((a, b) => a - b)).toEqual([expect.closeTo(want.north, 6), expect.closeTo(want.south, 6)]);
    }
  });

  it("existing rooms follow the wall faces when a partition gets thinner", () => {
    const equal: Plan = { outside: 8 * IN, partition: 8 * IN };
    const thinner: Plan = { ...equal, partition: 5 * IN };
    const m = lPlan(equal);
    twoRooms(equal, m);

    m.ok({ type: "set_element_thickness", elementIds: ["w-7"], thicknessMm: thinner.partition });

    const want = expected(thinner);
    for (const [id, area] of [["s-101", want.south], ["s-102", want.north]] as const) {
      const room = m.head.elements[id];
      if (room?.kind !== "space" || room.bounds.kind !== "bounded") throw new Error(`${id} is not a bounded space`);
      expect(room.bounds.boundary.map((b) => b.elementId)).toContain("w-7");
      expect(spaceAreaM2(m.head.elements, room)).toBeCloseTo(area, 6);
    }
  });

  it("a door in the partition changes neither room", () => {
    const plan: Plan = { outside: 8 * IN, partition: 5 * IN };
    const m = lPlan(plan);
    m.ok({ type: "create_hosted", elementId: "d-1", kind: "opening", openingType: "door", hostId: "w-7", s: 3000, side: 1, size: { widthMm: 900 } });
    const { south, north } = twoRooms(plan, m);
    const want = expected(plan);
    expect(south.areaM2).toBeCloseTo(want.south, 6);
    expect(north.areaM2).toBeCloseTo(want.north, 6);
  });

  it.each([
    ["thinner west of the tee", 5 * IN, 8 * IN],
    ["thinner east of the tee", 8 * IN, 5 * IN],
  ])("a wall teeing into a line that changes thickness at the tee (%s) makes three rooms", (_label, west, east) => {
    const m = twoLevels(ID);
    m.ok({ type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", points: [ft(0, 0), ft(40, 0), ft(40, 30), ft(0, 30)], closed: true, size: { thicknessMm: 8 * IN, heightMm: 3048 } });
    drawWall(m, "bar-w", ft(0, 15), ft(20, 15), west);
    drawWall(m, "bar-e", ft(20, 15), ft(40, 15), east);
    drawWall(m, "stem", ft(20, 15), ft(20, 30), 8 * IN);
    const south = place(m, "s-1", "101", "South", ft(20, 7));
    const northWest = place(m, "s-2", "102", "North west", ft(10, 22));
    const northEast = place(m, "s-3", "103", "North east", ft(30, 22));
    expect(south.walls).toEqual(expect.arrayContaining(["bar-w", "bar-e"]));
    expect(northWest.walls).toEqual(expect.arrayContaining(["bar-w", "stem"]));
    expect(northEast.walls).toEqual(expect.arrayContaining(["bar-e", "stem"]));
    expect(northWest.walls).not.toContain("w-2");
    expect(northEast.walls).not.toContain("w-4");
    const inside = (40 * FT - 8 * IN) * (30 * FT - 8 * IN);
    const walls = (20 * FT - 4 * IN) * (west + east) + 8 * IN * (15 * FT - 4 * IN);
    // The three rooms fill the box but for the walls; where the stem meets the bar depends on which wall runs through (under 0.03 m²).
    expect(Math.abs(south.areaM2 + northWest.areaM2 + northEast.areaM2 - (inside - walls) / 1e6)).toBeLessThan(0.03);
    expect(detectRoomsFromWalls(m.head.elements, L1)).toHaveLength(0);
  });

  it.each([
    ["an 8 in wall filling a gap in a 14 in wall", 14 * IN, 8 * IN],
    ["a 14 in wall filling a gap in an 8 in wall", 8 * IN, 14 * IN],
  ])("a straight run with no corner: %s closes the room", (_label, run, infill) => {
    const m = twoLevels(ID);
    m.ok({ type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", points: [ft(6, 0), ft(20, 0), ft(20, 10), ft(0, 10), ft(0, 0), ft(4, 0)], size: { thicknessMm: run, heightMm: 3048 } });
    drawWall(m, "infill", ft(4, 0), ft(6, 0), infill);
    const room = place(m, "s-1", "101", "Room", ft(10, 5));
    const box = (20 * FT - run) * (10 * FT - run);
    // The infill's inside face sits back from (thinner) or out past (thicker) the run's, over its 2 ft.
    expect(room.areaM2).toBeCloseTo((box + (2 * FT * (run - infill)) / 2) / 1e6, 6);
    expect(room.walls).toContain("infill");
    expect(room.corners).toBe(8);
  });

  it("a gap is still a gap: with the infill wall gone the room is refused", () => {
    const m = twoLevels(ID);
    m.ok({ type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", points: [ft(6, 0), ft(20, 0), ft(20, 10), ft(0, 10), ft(0, 0), ft(4, 0)], size: { thicknessMm: 14 * IN, heightMm: 3048 } });
    expect(m.refused({ type: "place_space_in_walls", spaceId: "s-1", levelId: "L1", seed: ft(10, 5) })).toMatch(/^No closed room here: the walls leave a gap near the end of wall w-[15]\./);
  });

  it("a thicker stub off the end of a wall still bounds nothing, and walls of one thickness keep their two faces each", () => {
    const m = twoLevels(ID);
    m.ok({ type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", points: [ft(0, 0), ft(20, 0), ft(20, 10), ft(0, 10)], closed: true, size: { thicknessMm: 8 * IN, heightMm: 3048 } });
    expect(boundarySegmentsOfLevel(m.head.elements, L1)).toHaveLength(8);
    // A peninsula: a 5 in wall from the west wall, carried on by a 10 in stub that ends in the room.
    drawWall(m, "pen", ft(0, 5), ft(8, 5), 5 * IN);
    drawWall(m, "stub", ft(8, 5), ft(10, 5), 10 * IN);
    const room = place(m, "s-1", "101", "Room", ft(15, 5));
    expect(room.corners).toBe(4);
    expect(room.areaM2).toBeCloseTo(((20 * FT - 8 * IN) * (10 * FT - 8 * IN)) / 1e6, 6);
    expect([...room.walls].sort()).toEqual(["w-1", "w-2", "w-3", "w-4"]);
  });

  it.each([false, true])("a shared miter does not close a short peninsula at a shallow bend (reversed stub: %s)", (reversed) => {
    const m = twoLevels(ID);
    m.ok({
      type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", closed: true,
      points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }],
      size: { thicknessMm: 200, heightMm: 3048 },
    });
    const join = { x: 2000, y: 2000 };
    const bend = 5 * Math.PI / 180;
    const tip = { x: join.x + 1000 * Math.cos(bend), y: join.y + 1000 * Math.sin(bend) };
    drawWall(m, "pen", { x: 0, y: 2000 }, join, 200);
    drawWall(m, "stub", reversed ? tip : join, reversed ? join : tip, 400);

    const room = place(m, "s-1", "101", "Room", { x: 3500, y: 3000 });
    expect(room.areaM2).toBeCloseTo(22.04, 6);
    expect(room.corners).toBe(4);
    expect([...room.walls].sort()).toEqual(["w-1", "w-2", "w-3", "w-4"]);
  });
});
