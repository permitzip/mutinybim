/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import {
  bindWalkGame, simulateWalkGame, WALK_WORD_POINT, WalkGamePlay, walkGameProblems, walkGameSchema, walkGameStartles, WalkChaser,
  type BimElement, type RunPoint, type UseEvent, type WalkGame, type WalkGameEffect, type WalkRole, type WalkRule, type WalkWordRow,
} from "../src";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "../src/packs";

/** Two rooms 10 m wide with a wall between them at x = 5 m, from y = -5 to 5 m, with a door in the middle. A column stands at (2, 2) m. */
const rooms = {
  L1: { kind: "level", id: "L1", name: "Ground", elevationMm: 0 },
  L2: { kind: "level", id: "L2", name: "Upstairs", elevationMm: 4000 },
  wall: { kind: "wall", id: "wall", wallType: "Partition", levelId: "L1", start: { x: 5000, y: -5000 }, end: { x: 5000, y: 5000 }, thickness: 150, height: 3000 },
  door: { kind: "opening", id: "door", hostId: "wall", openingType: "door", offset: 5000, width: 1000, height: 2100, sill: 0 },
} as unknown as Record<string, BimElement>;

const chaser: WalkRole = { id: "it", name: "It", start: "den", npc: true, speedMmPerSec: 1000, chases: { speedMmPerSec: 2000, lookSeconds: 2 } };
const game = (more: Partial<WalkGame> = {}, it: Partial<WalkRole> = {}): WalkGame => {
  const { bindings, ...rest } = more;
  return walkGameSchema.parse({
    version: 1, title: "Round", roles: [{ id: "me", name: "Me", start: "start" }, { ...chaser, ...it }], ...rest,
    bindings: { levels: { floor: "L1" }, ...bindings, places: { start: { level: "floor", x: 0, y: 0 }, den: { level: "floor", x: 4000, y: 0, turnDeg: 180 }, far: { level: "floor", x: 4000, y: 4000 }, ...bindings?.places } },
  });
};
const caught: WalkRule = { id: "caught", when: [{ kind: "near", other: "it", withinMm: 1000, sees: true }], do: [{ kind: "count", counter: "score", by: 1 }, { kind: "move", place: "start" }] };
const on = (x: number, y = 0, more: object = {}) => new Map([["me", { x, y, z: 0, ...more }]]);
const playing = (g: WalkGame, gentle = false) => new WalkGamePlay(g, bindWalkGame(g, rooms), { people: ["me"], gentle });
const swung = (value: number): UseEvent => ({ element: "door", use: "door", value, state: value ? "Open" : "Closed", cause: "used" });
const at = (play: WalkGamePlay): RunPoint => {
  const npc = play.npc("it");
  if (!npc) throw new Error("it is nowhere");
  return npc.at;
};
const run = (play: WalkGamePlay, seconds: number, feet: ReturnType<typeof on>, frame = 0.1): WalkGameEffect[] => {
  const out: WalkGameEffect[] = [];
  for (let t = 0; t < seconds - 1e-9; t += frame) out.push(...play.step(frame, feet));
  return out;
};

describe("who comes near whom", () => {
  const near = (when: object, more: Partial<WalkGame> = {}) => playing(game({ rules: [{ id: "near", when: [{ kind: "near", other: "it", ...when }], do: [{ kind: "say", text: "Near" }] }], ...more }, { chases: undefined }));

  it("tells once, and again only after they part", () => {
    const play = near({ withinMm: 1000 });
    const said = [2000, 3200, 3100, 2900, 2750, 3200, 2000, 3200].map((x) => play.step(0.1, on(x)).length);
    // 2.75 m is 1.25 m off: still not parted, so 3.2 m is no second meeting.
    expect(said).toEqual([0, 1, 0, 0, 0, 0, 0, 1]);
  });

  it("only when they are seen, if the rule asks: not from behind, not through a wall, not on another floor", () => {
    expect(near({ withinMm: 3000, sees: true }).step(0.1, on(1500))).toHaveLength(1);
    // Straight behind it, and farther than anyone is noticed from any side.
    const behind = { bindings: { places: { den: { level: "floor", x: 4000, y: 0, turnDeg: 0 } } } } as Partial<WalkGame>;
    expect(near({ withinMm: 3000, sees: true }, behind).step(0.1, on(1500))).toEqual([]);
    expect(near({ withinMm: 3000 }, behind).step(0.1, on(1500))).toHaveLength(1);
    expect(near({ withinMm: 3000, sees: true }, behind).step(0.1, on(6000, 1500))).toEqual([]);
    expect(near({ withinMm: 5000, sees: true }).step(0.1, new Map([["me", { x: 3500, y: 0, z: 4000 }]]))).toEqual([]);
  });

  it("means the people playing when it names nobody, so two chasers don't catch each other", () => {
    const g = game({ roles: [{ id: "me", name: "Me", start: "start" }, { ...chaser, chases: undefined }, { id: "too", name: "Too", start: "den", npc: true }], rules: [caught, { id: "guide", when: [{ kind: "near", other: "it", role: "too", withinMm: 1000, sees: true }], do: [{ kind: "say", text: "Boo yourself" }] }] });
    const play = playing(g);
    expect(play.step(0.1, on(0))).toEqual([{ type: "say", text: "Boo yourself", seconds: 4 }]);
    expect(play.status().score).toBe(0);
  });

  it("can be asked at any time", () => {
    const g = game({ rules: [{ id: "tick", when: [{ kind: "timer", seconds: 1, every: true }], if: [{ kind: "near", other: "it", role: "me", withinMm: 1500, not: true }], do: [{ kind: "count", counter: "score", by: 1 }] }] }, { chases: undefined });
    const play = playing(g);
    run(play, 2.05, on(0));
    run(play, 2, on(3000));
    expect(play.status().score).toBe(2);
  });
});

describe("a chaser", () => {
  it("goes for whoever it sees, catches them, and the rule sends them back", () => {
    const play = playing(game({ rules: [caught] }));
    const out = run(play, 3, on(0));
    expect(out.filter((e) => e.type === "move")).toMatchObject([{ role: "me", at: { x: 0, y: 0 } }]);
    expect(play.status().score).toBe(1);
  });

  it("runs the same chase on a slow screen as on a fast one", () => {
    const where = [0.02, 0.1, 1.2].map((frame) => { const play = playing(game()); play.step(0, on(0)); run(play, 1.2, on(0), frame); return at(play).x; });
    for (const x of where) expect(x).toBeCloseTo(4000 - 2400, 0);
  });

  it("doesn't see through the wall or a shut door, and does through one that stands open", () => {
    const there = { bindings: { places: { den: { level: "floor", x: 4000, y: 0, turnDeg: 0 } } } } as Partial<WalkGame>;
    const play = playing(game(there));
    run(play, 1, on(8000));
    expect(at(play).x).toBe(4000);
    play.heard(swung(1));
    run(play, 1, on(8000));
    expect(at(play).x).toBeGreaterThan(5500);
    // A door beside the line is no help.
    const aside = playing(game(there));
    aside.heard(swung(1));
    run(aside, 1, on(8000, 4000));
    expect(at(aside).x).toBe(4000);
    // Shut again before it gets there.
    const shut = playing(game(there));
    shut.heard(swung(1));
    shut.heard(swung(0));
    run(shut, 1, on(8000));
    expect(at(shut).x).toBe(4000);
  });

  it("goes to where it last saw them, looks about, then goes back to its round", () => {
    const g = game({}, { does: [{ kind: "patrol", places: ["den", "far"] }], start: "den", chases: { speedMmPerSec: 2000, lookSeconds: 2 } });
    const play = playing(g);
    run(play, 0.5, on(1000));
    // Gone behind the wall: out of sight at once.
    const hidden = on(8000, 4500);
    run(play, 2, hidden);
    expect(at(play).x).toBeCloseTo(1000, -1);
    const faced = play.npc("it")?.heading;
    run(play, 1, hidden);
    expect(at(play).x).toBeCloseTo(1000, -1);
    expect(play.npc("it")?.heading).not.toEqual(faced);
    run(play, 20, hidden);
    expect(at(play).x).toBeCloseTo(4000, 0);
  });

  it("can't find someone in a hiding place while what hides them holds", () => {
    const hides = [{ place: "nook", if: [{ kind: "counter" as const, counter: "shut", atLeast: 1 }] }];
    const g = (start: number) => game({ hides, counters: [{ id: "shut", start }], bindings: { places: { nook: { level: "floor", x: 0, y: 0, radiusMm: 500 } } } });
    const hidden = playing(g(1));
    run(hidden, 1, on(0));
    expect(at(hidden).x).toBe(4000);
    const open = playing(g(0));
    run(open, 1, on(0));
    expect(at(open).x).toBeLessThan(2500);
  });

  it("goes round a place it avoids by the aisles, and leaves whoever is on it alone", () => {
    const stage = { stage: { level: "floor", x: 2000, y: 0, sizeMm: { x: 1000, y: 4000 } } };
    const aisles = [{ level: "floor", points: [{ x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }, { x: 0, y: 0 }] }];
    const avoiding = (more: object) => playing(game({ bindings: { places: stage, ...more } }, { chases: { avoids: ["stage"], lookSeconds: 1 } }));
    const round = avoiding({ aisles });
    let most = 0;
    for (let t = 0; t < 100; t++) { round.step(0.1, on(0)); most = Math.max(most, at(round).y); }
    expect(most).toBeCloseTo(3000, 0);
    expect(Math.hypot(at(round).x, at(round).y)).toBeLessThan(601);
    const on2 = avoiding({ aisles });
    run(on2, 2, on(2000));
    expect(at(on2)).toMatchObject({ x: 4000, y: 0 });
    // With no way round it stays, and doesn't stand there for ever once they are gone.
    const none = avoiding({});
    run(none, 1, on(0));
    expect(at(none)).toMatchObject({ x: 4000, y: 0 });
    expect(none.npc("it")?.walking).toBe(true);
    run(none, 2, on(8000));
    expect(none.npc("it")?.walking).toBe(false);
  });

  it("only goes after who the game says", () => {
    const play = playing(game({}, { chases: { roles: ["me"], if: [{ kind: "counter", counter: "score", atLeast: 5 }] } }));
    run(play, 1, on(0));
    expect(at(play).x).toBe(4000);
  });

  it("catches someone once in a slow frame that ends with them back at the start", () => {
    const g = game({ rules: [caught] });
    const play = playing(g);
    play.step(0.1, on(1500));
    let moves = 0;
    for (let i = 0; i < 20 && moves === 0; i++) moves = play.step(0.5, on(1500)).filter((e) => e.type === "move").length;
    expect([moves, play.status().score]).toEqual([1, 1]);
  });

  it("stays itself when a person plays the role", () => {
    const g = game({}, { npc: undefined });
    const play = new WalkGamePlay(g, bindWalkGame(g, rooms), { people: ["me", "it"] });
    play.step(1, new Map([["me", { x: 0, y: 0, z: 0 }], ["it", { x: 4000, y: 0, z: 0 }]]));
    expect(play.npc("it")).toBeNull();
  });
});

describe("a surprise", () => {
  const jump: WalkRule[] = [
    { id: "jump", when: [{ kind: "timer", seconds: 1 }], if: [{ kind: "gentle", not: true }], do: [{ kind: "move", role: "it", before: "me", aheadMm: 1500 }, { kind: "look", atmosphere: { lightingPreset: "night" } }] },
    { id: "gone", when: [{ kind: "timer", seconds: 2 }], do: [{ kind: "away", role: "it" }, { kind: "look", atmosphere: { emitterDimmer: 0.2 } }] },
  ];
  const g = game({ rules: jump }, { away: true, chases: undefined });

  it("is nowhere, then right in front of them and facing them, then gone", () => {
    const play = playing(g);
    expect(play.npc("it")).toBeNull();
    const feet = on(0, 0, { facing: { x: 0, y: 1 } });
    expect(run(play, 1.05, feet)).toEqual([
      { type: "move", role: "it", at: { x: 0, y: 1500, z: 0 }, turnDeg: -90 },
      { type: "look", atmosphere: { lightingPreset: "night" } },
    ]);
    expect(play.npc("it")).toMatchObject({ at: { x: 0, y: 1500 } });
    expect(run(play, 1, feet)).toEqual([{ type: "away", role: "it" }, { type: "look", atmosphere: { lightingPreset: "night", emitterDimmer: 0.2 } }]);
    expect(play.npc("it")).toBeNull();
  });

  it("comes nearer rather than through a wall, and not at all with no room", () => {
    const close = run(playing(g), 1.05, on(3800, 1000, { facing: { x: 1, y: 0 } }));
    expect(close).toMatchObject([{ type: "move", at: { x: 4925 } }, { type: "look" }]);
    expect(run(playing(g), 1.05, on(4600, 1000, { facing: { x: 1, y: 0 } }))).toMatchObject([{ type: "look" }]);
  });

  it("leaves out what a gentle game doesn't want", () => {
    expect(run(playing(g, true), 1.05, on(0))).toEqual([]);
    expect(simulateWalkGame(g, rooms, { maxSeconds: 3, gentle: true }).log.map((e) => e.type)).toEqual(["look"]);
    expect(walkGameStartles(g)).toBe(true);
    expect(walkGameStartles(game())).toBe(false);
  });
});

it("says in words what can't work", () => {
  const wrong = { ...game(), roles: [{ id: "me", name: "Me", start: "start", away: true, chases: { roles: ["me", "who"] } }], hides: [{ place: "nook" }], rules: [{ id: "r", when: [{ kind: "near", other: "nobody" }], do: [{ kind: "move" }, { kind: "away", role: "me" }] }] } as WalkGame;
  expect(walkGameProblems(wrong).map((p) => p.message)).toEqual(expect.arrayContaining([
    expect.stringContaining("can't chase itself"), expect.stringContaining('"who"'), expect.stringContaining("start away"),
    expect.stringContaining('"nook"'), expect.stringContaining('"nobody"'), "say place or before", expect.stringContaining("can't be taken away"),
  ]));
});

it("lets an add-on's own words ask who sees whom, and use the new ones", () => {
  const rows: WalkWordRow[] = [
    { id: "zz.watched", label: "Being watched", use: "if", holds: (word, now) => now.sees(String(word.by), "me") === true && (now.apart(String(word.by), "me") ?? 0) > 2000 },
    { id: "zz.vanish", label: "Vanish", use: "do", does: (word) => [{ kind: "sound", sound: "whoosh" }, { kind: "away", role: String(word.role) }] },
  ];
  const g = game({ rules: [{ id: "shy", when: [{ kind: "timer", seconds: 1 }], if: [{ kind: "zz.watched", by: "it" }], do: [{ kind: "zz.vanish", role: "it" }] }] }, { chases: undefined });
  const play = () => run(playing(g), 1.5, on(0)).map((e) => e.type);
  const pack = definePack({ id: "zz", name: "Games", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [contribute(WALK_WORD_POINT, rows)]);
  expect(withPackSet(PackSet.create([pack]), play)).toEqual(["sound", "away"]);
  expect(play()).toEqual([]);
});

it("walks a round that starts where they stand on an aisle", () => {
  const g = game({ bindings: { aisles: [{ level: "floor", points: [{ x: 4000, y: 0 }, { x: 4000, y: 4000 }] }] } }, { chases: undefined, does: [{ kind: "patrol", places: ["far"] }] });
  const play = playing(g);
  run(play, 2, on(0));
  expect(at(play).y).toBeCloseTo(2000, 3);
});

it("hands its mind over as plain data, mid-chase", () => {
  const clear = () => true;
  const go = (mind: WalkChaser, from: RunPoint, seen: readonly { id: string; at: RunPoint }[]) => {
    let at = from;
    for (let i = 0; i < 40; i++) {
      const step = mind.next(at, i < 5 ? seen : [], clear, i / 2);
      if (step && "to" in step) at = step.to;
    }
    return at;
  };
  const home = { x: 0, y: 0, z: 0 };
  const first = new WalkChaser(0, 2);
  first.next(home, [{ id: "me", at: { x: 5000, y: 0, z: 0 } }], clear, 0);
  const second = new WalkChaser(0, 2);
  second.resume(JSON.parse(JSON.stringify(first.state())));
  expect(second.chasing()).toBe("me");
  expect(second.state()).toEqual(first.state());
  // Both finish the chase, look about and go home the same way, and neither changes the other.
  expect(go(second, { x: 1000, y: 0, z: 0 }, [])).toEqual(home);
  expect(first.chasing()).toBe("me");
});
