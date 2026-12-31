/**
 * @jest-environment node
 *
 * A roof drain's outlet joins a storm leader filed on another level (#450). Connect into used to refuse the leader for its
 * level alone, wherever it really was. Neither the drain nor the leader moves or changes level.
 *
 * Fails before #414's change: "... is on another level. Pick a run on RD-1's storm outlet's level".
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinPartType, frameShiftMm, partConnector, validateModel, type Command, type ModelState, type PartInstance, type PartTypeElement, type RunPoint } from "../src";
import { FT, K15Model } from "./k15-fixtures";

installFirstPartyAddOns();

const STORM = { id: "sys-st", kind: "storm" as const, name: "Storm" };
const OTHER = { id: "sys-ow", kind: "sanitary" as const, name: "Sanitary" };
const PIPE = { shape: "pipe" as const, nominalMm: 101.6, material: "cast_iron" as const };
const LEVELS = { "lvl-1": 0, "lvl-2": 14, "lvl-r": 28 } as const;
type LevelId = keyof typeof LEVELS;
/** The outlet stands here, 6 in. below the roof level, whichever level the drain is filed on. */
const DRAIN = { xFt: 10, yFt: 5, zFt: 27.5 };

/** A roof drain filed on `drainOn` and a pitched leader 40 ft long filed on `leaderOn`, `awayFt` to its side and `below` ft lower at its high end. */
function site(drainOn: LevelId, leaderOn: LevelId, { awayFt = 6, below = 2.5, rotationDeg = 0, system = STORM as typeof STORM | typeof OTHER } = {}): K15Model {
  const m = new K15Model();
  m.ok({ type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: LEVELS["lvl-2"] * FT });
  m.ok({ type: "create_level", levelId: "lvl-r", name: "Roof", elevationMm: LEVELS["lvl-r"] * FT });
  const drain = builtinPartType("builtin:plumbing-roof-drain@1");
  if (!drain) throw new Error("no roof drain in the library");
  m.ok({ type: "place_part", partId: "rd", typeId: drain.id, partType: drain.definition, levelId: drainOn, position: { x: DRAIN.xFt * FT, y: DRAIN.yFt * FT }, offsetMm: (DRAIN.zFt - LEVELS[drainOn]) * FT, mark: "RD-1", rotationDeg });
  const x = (DRAIN.xFt + awayFt) * FT;
  m.ok({ type: "route_run", idPrefix: "ld", levelId: leaderOn, domain: "pipe", size: PIPE, system, elevationMm: (DRAIN.zFt - below - LEVELS[leaderOn]) * FT, slopeInPerFt: 0.125, points: [{ x, y: (DRAIN.yFt - 20) * FT }, { x, y: (DRAIN.yFt + 20) * FT }] });
  return m;
}
const join: Command = { type: "connect_into", from: [{ elementId: "rd", port: "out" }], into: "ld-s1", idPrefix: "j" };
const drainOf = (m: ModelState) => m.elements.rd as PartInstance;
const outlet = (m: ModelState) => {
  const w = partConnector(drainOf(m), m.elements[drainOf(m).typeId] as PartTypeElement, "out");
  if (!w) throw new Error("no outlet");
  return w;
};
/** A point's true height above the project's zero, with its plan place. */
const world = (m: ModelState, p: RunPoint, levelId: string) => [p.x, p.y, p.z + frameShiftMm(m.elements, levelId, "lvl-1")];
const near = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i] ?? NaN, 1));

describe.each([["lvl-r", "lvl-2"], ["lvl-2", "lvl-r"], ["lvl-r", "lvl-1"], ["lvl-r", "lvl-r"]] as const)("a drain on %s and a leader on %s", (drainOn, leaderOn) => {
  it.each([["beside", 6], ["right below", 0]])("joins with the leader %s it, and neither moves or changes level", (_where, awayFt) => {
    const m = site(drainOn, leaderOn, { awayFt });
    const [drain, leader] = [drainOf(m.head), m.seg("ld-s1")];
    m.ok(join);
    expect(drainOf(m.head)).toMatchObject({ levelId: drainOn, position: drain.position, offsetMm: drain.offsetMm });
    expect(m.seg("ld-s1")).toMatchObject({ levelId: leaderOn, start: leader.start, end: leader.end });
    // The first pipe starts at the outlet's true position and leaves straight down, the way it faces.
    const link = drainOf(m.head).links?.out;
    const first = m.seg(String(link?.elementId));
    const [here, far] = link?.port === "end" ? [first.end, first.start] : [first.start, first.end];
    near(world(m.head, here, first.levelId), [DRAIN.xFt * FT, DRAIN.yFt * FT, DRAIN.zFt * FT]);
    expect(outlet(m.head).direction).toMatchObject({ x: 0, y: 0, z: -1 });
    expect([far.x - here.x, far.y - here.y].map(Math.round)).toEqual([0, 0]);
    expect(far.z).toBeLessThan(here.z);
    // The other end is on the leader, in one fitting filed with it.
    expect(m.takeoffsOn("ld-s1").map((f) => f.levelId)).toEqual([leaderOn]);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("is one step to undo and redo, and the saved joint reads back", () => {
    const m = site(drainOn, leaderOn);
    const before = Object.keys(m.head.elements).sort();
    const saved = m.ok(join);
    const linked = drainOf(m.head).links;
    const reopened = JSON.parse(JSON.stringify(m.head)) as ModelState;
    expect([drainOf(reopened).links, validateModel(reopened)]).toEqual([linked, []]);
    const undone = m.ok({ type: "undo", revision: saved.revision });
    expect(Object.keys(m.head.elements).sort()).toEqual(before);
    expect(drainOf(m.head).links?.out).toBeUndefined();
    m.ok({ type: "undo", revision: undone.revision });
    expect(drainOf(m.head).links).toEqual(linked);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("refuses a leader above the outlet, another service, and an outlet already joined", () => {
    expect(site(drainOn, leaderOn, { below: -3 }).refused(join)).not.toMatch(/another level/);
    expect(site(drainOn, leaderOn, { system: OTHER }).refused(join)).toMatch(/a different system from RD-1's storm outlet/);
    const m = site(drainOn, leaderOn);
    m.ok(join);
    expect(m.refused({ ...join, idPrefix: "k" } as Command)).toMatch(/already connected/);
  });
});

it.each([37, 90, 180])("joins from a drain turned %s°", (rotationDeg) => {
  const m = site("lvl-r", "lvl-2", { rotationDeg });
  m.ok(join);
  expect(drainOf(m.head).links?.out).toBeDefined();
  expect(validateModel(m.head)).toEqual([]);
});

it("gives the same pipes in true heights whichever level each is filed on", () => {
  const shape = (drainOn: LevelId, leaderOn: LevelId) => {
    const m = site(drainOn, leaderOn);
    m.ok(join);
    return m.segs("j").map((s) => [...world(m.head, s.start, s.levelId), ...world(m.head, s.end, s.levelId)].map((v) => Math.round(v)));
  };
  const same = shape("lvl-r", "lvl-r");
  expect(shape("lvl-r", "lvl-2")).toEqual(same);
  expect(shape("lvl-2", "lvl-r")).toEqual(same);
});
