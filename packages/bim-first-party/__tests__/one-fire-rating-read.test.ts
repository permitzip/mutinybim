// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { PackSet, withPackSet } from "@permitzip/bim-pack";
import { withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { compartmentReport, ratedCrossings, ratedOpenings } from "@permitzip/bim-pack-architecture";
import { isRatedWall } from "@permitzip/bim-pack-structural";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { OPENINGS_PACK, ratingState } from "../../bim-pack-openings/src";
import { installFirstPartyAddOns } from "../src";

/** One wall and one door, and every check that reads a fire rating asked about the same words on them. */
beforeAll(() => installFirstPartyAddOns());

type Raw = { readonly type: string } & Readonly<Record<string, unknown>>;
type Values = Readonly<Record<string, unknown>>;
const side = (elementId: string, a: readonly [number, number], b: readonly [number, number], values: Values = {}): Raw => ({
  type: "create_element", kind: "wall", elementId, levelId: "L1", size: { thicknessMm: 200, heightMm: 4000 }, placement: { kind: "line", start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] } }, values,
});

function model(wall: Values, door: Values): ModelState {
  return withUpgradePolicy(() => true, () => {
    const m = twoLevels("one-fire-rating-read");
    const commands: Raw[] = [
      side("s", [0, 0], [12000, 0]), side("e", [12000, 0], [12000, 5000]), side("n", [12000, 5000], [0, 5000]), side("w", [0, 5000], [0, 0]), side("mid", [6000, 0], [6000, 5000], wall),
      { type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", mark: "D1", hostId: "mid", side: 1, s: 3500, size: { widthMm: 915, heightMm: 2135 }, values: door },
      { type: "place_space_in_walls", spaceId: "r1", levelId: "L1", number: "1", name: "", seed: { x: 3000, y: 2500 } },
      { type: "place_space_in_walls", spaceId: "r2", levelId: "L1", number: "2", name: "", seed: { x: 9000, y: 2500 } },
      { type: "create_zone", zoneId: "A", name: "A", purpose: "fire_area", spaceIds: ["r1"] },
      { type: "route_run", idPrefix: "p", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 50.8, material: "copper" }, elevationMm: 1500, system: { id: "cw", kind: "domestic_cold_water", name: "Cold water" }, points: [{ x: 5000, y: 1000 }, { x: 7000, y: 1000 }] },
    ];
    for (const c of commands) m.ok(c);
    return m.head;
  });
}

function ok<T extends object>(out: T | { readonly refused: string }): T {
  if ("refused" in out) throw new Error(out.refused);
  return out;
}

/** What each check says of the wall: its hours, "none", or "not read". */
function wallReadings(values: Values) {
  const m = model(values, {}), { elements } = m, wall = elements.mid!;
  const openings = ok(ratedOpenings(elements, { levelId: "L1", source: "Test", rows: [{ wall: "1 hr", door: "45 min" }, { wall: "2 hr", door: "90 min" }] }));
  const crossings = ok(ratedCrossings(m)), host = crossings.hosts.find((h) => h.id === "mid");
  const bound = ok(compartmentReport(m, { ids: ["A"], wallHours: 1 })).compartments[0]!.sides.find((s) => s.elementId === "mid")!;
  const door = withPackSet(PackSet.create([OPENINGS_PACK]), () => ratingState(elements, wall));
  return {
    fireBlocking: isRatedWall(elements, wall) ? "rated" : "none",
    ratedOpenings: openings.walls[0]?.hours ?? (openings.problems.some((p) => p.problem === "wall_rating_not_read") ? "not read" : "none"),
    crossings: crossings.notRead.some((n) => n.id === "mid") ? "not read" : host?.hours ?? "none",
    compartment: bound.hours ?? (bound.issues.includes("rating_not_read") ? "not read" : "none"),
    openingsAddOn: door.s === "rated" ? door.hours : door.s === "unrated" ? "none" : "not read",
  };
}

/** What each check says of the door in a 1-hour wall that asks for 45 minutes: its hours, "none", or "not read". */
function doorReadings(text: string) {
  const m = model({ "arch.fire_resistance": 1 }, { "arch.fire_rating": text }), { elements } = m;
  const openings = ok(ratedOpenings(elements, { levelId: "L1", source: "Test", rows: [{ wall: "1 hr", door: "45 min" }] }));
  const bound = ok(compartmentReport(m, { ids: ["A"], openingHours: 0.75 })).compartments[0]!.sides.find((s) => s.elementId === "mid")!.openings[0]!;
  const state = withPackSet(PackSet.create([OPENINGS_PACK]), () => ratingState(elements, elements.door!));
  return {
    ratedOpenings: openings.openings[0]?.hours ?? (openings.problems.some((p) => p.problem === "rating_not_read") ? "not read" : "none"),
    compartment: bound.hours ?? (bound.issues.includes("rating_not_read") ? "not read" : "none"),
    openingsAddOn: state.s === "rated" ? state.hours : state.s === "unrated" ? "none" : "not read",
  };
}

describe("the same words on one door mean the same thing in every check", () => {
  it.each<[string, number | "none" | "not read"]>([
    ["45 min", 0.75], ["3/4 hr", 0.75], ["20 min", 1 / 3],
    ["NR", "none"], ["Not rated", "none"], ["nonrated", "none"], ["non rated", "none"], ["no", "none"], ["0 min", "none"],
    ["5 hr", "not read"], ["90", "not read"], ["B-label", "not read"], ["45 min rated", 0.75], ["fire rating: 45 min", 0.75],
    // These can describe the wall or shaft the door is in, so they say nothing sure of the door.
    ["2 hr wall", "not read"], ["wall: 1 hr", "not read"], ["1 hour wall", "not read"], ["2-hour shaft", "not read"], ["1 hr partition", "not read"],
    ["2-hour shaft enclosure", "not read"], ["1 hr rated wall", "not read"], ["rated wall 1 hr", "not read"],
  ])("%s", (text, read) => {
    expect(doorReadings(text)).toEqual({ ratedOpenings: read, compartment: read, openingsAddOn: read });
  });
});

it("words about the wall in a door's hours field or on its type are not read either", () => {
  const read = (door: Values): unknown => {
    const m = model({ "arch.fire_resistance": 2 }, door);
    return ok(ratedOpenings(m.elements, { levelId: "L1", source: "Test", rows: [{ wall: "2 hr", door: "90 min" }] })).problems.map((p) => p.problem);
  };
  expect(read({ "arch.fire_resistance": "2 hr wall" })).toEqual(["rating_not_read"]);
  expect(read({ "arch.fire_resistance": "90 min" })).toEqual([]);
  const m = model({}, {}), type = (forKinds: readonly string[]) => ({ id: "t", kind: "element_type", name: "T", forKinds, values: { "arch.fire_rating": "2 hr wall" } }) as unknown as BimElement;
  const asked = (el: BimElement) => withPackSet(PackSet.create([OPENINGS_PACK]), () => ratingState({ ...m.elements, t: el }, el).s);
  expect([asked(type(["wall"])), asked(type(["opening"])), asked(type(["wall", "opening"]))]).toEqual(["rated", "unreadable", "unreadable"]);
});

describe("the same words on one wall mean the same thing in every check", () => {
  it.each<[Values, number]>([
    [{ "arch.fire_resistance": 1 }, 1],
    [{ "arch.fire_resistance": "1 HR" }, 1],
    [{ "arch.fire_rating": "1 hr" }, 1],
    [{ "arch.fire_rating": "1 hour shaft" }, 1],
    [{ "arch.fire_rating": "2-hour shaft enclosure" }, 2],
    [{ "arch.fire_rating": "120 min" }, 2],
    [{ "arch.fire_rating": "wall: 2 1/2 hr" }, 2.5],
    [{ "arch.fire_rating": "wall 2-1/2 hr" }, 2.5],
  ])("%j is rated", (values, hours) => {
    expect(wallReadings(values)).toEqual({ fireBlocking: "rated", ratedOpenings: hours, crossings: hours, compartment: hours, openingsAddOn: hours });
  });

  it.each<Values>([{}, { "arch.fire_resistance": 0 }, { "arch.fire_rating": "Not rated" }, { "arch.fire_rating": "nonrated" }, { "arch.fire_rating": "no" }, { "arch.fire_rating": "N/R" }, { "arch.fire_rating": "0 mins" }])("%j is not rated", (values) => {
    expect(wallReadings(values)).toEqual({ fireBlocking: "none", ratedOpenings: "none", crossings: "none", compartment: "none", openingsAddOn: "none" });
  });

  // 120 is minutes typed where hours belong. Fire blocking still asks for a listed firestop: it can't say the wall isn't rated.
  it.each<Values>([{ "arch.fire_resistance": 120 }, { "arch.fire_rating": "120" }, { "arch.fire_rating": "5 hr" }, { "arch.fire_rating": "UL U419" }, { "arch.fire_rating": "1 hr or 2 hr" }, { "arch.fire_rating": "Floor 2 1/2 hr" }])("%j is a question, not a pass", (values) => {
    expect(wallReadings(values)).toEqual({ fireBlocking: "rated", ratedOpenings: "not read", crossings: "not read", compartment: "not read", openingsAddOn: "not read" });
  });
});
