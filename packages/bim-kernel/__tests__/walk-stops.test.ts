/** @jest-environment node */
// What a design keeps people from doing: found by trying it, listed at the end, and one way or another to get the job done.
import { bindWalkGame, simulateWalkGame, WalkGamePlay, walkGameSchema, WalkRound, type BimElement, type WalkGame, type WalkStop } from "../src";

const at = (x: number) => ({ x, y: 0, z: 0 });
const cover: WalkStop = { id: "cover", part: "box", interaction: "door", say: "The door needs 30 in. to open. There is 14 in. to the fence.", elementIds: ["fence-1"], needsMm: 762, hasMm: 356, objectives: ["open"] };
const game = (more: Partial<WalkGame> = {}): WalkGame => ({
  version: 1, title: "Job",
  bindings: { parts: { box: "box", inside: "inside" }, places: { van: { x: 0, y: 0 }, up: { x: 5000, y: 0 }, desk: { x: -5000, y: 0 } } },
  roles: [{ id: "me", name: "Me", start: "van" }],
  objectives: [
    { id: "open", label: "Open it", role: "me", kind: "use", part: "box", interaction: "door", state: "Open" },
    { id: "look", label: "Look in", role: "me", kind: "stay", at: "up", seconds: 5, after: ["open"] },
    { id: "ask", label: "Look at the control", role: "me", kind: "reach", at: "desk" },
  ],
  ways: [{ id: "roof", label: "On the roof", objectives: ["open", "look"] }, { id: "in", label: "Inside", objectives: ["ask"] }],
  stops: [cover, { id: "wires", part: "inside", interaction: "lid", say: "Not checked: an add-on moves it.", checked: false }],
  ...more,
});
const elements = Object.fromEntries([["L1", { kind: "level", id: "L1", elevationMm: 0 }], ...["box", "inside"].map((id) => [id, { kind: "part", id, levelId: "L1", position: { x: 0, y: 0 }, rotationDeg: 0 }])]) as unknown as Record<string, BimElement>;
const start = (given: WalkGame) => {
  const play = new WalkGamePlay(walkGameSchema.parse(given), bindWalkGame(given, elements), { people: ["me"] });
  play.step(0.1, new Map([["me", at(1000)]]));
  return play;
};
const states = (play: WalkGamePlay) => play.status().objectives.map((o) => o.state);

it("says what is in the way when someone tries, and nothing before", () => {
  const play = start(game());
  expect(play.status().stops).toMatchObject([{ id: "cover", foundAtSeconds: null }, { id: "wires", checked: false }]);
  expect(play.refusal("me", "box", "door")).toBe(cover.say);
  expect(states(play)).toEqual(["open", "waiting", "open"]);
  expect(play.tried("box", "door")).toBe(true);
  // What waits for it can't be done either. The other way is still there.
  expect(states(play)).toEqual(["stopped", "stopped", "open"]);
  expect(play.status()).toMatchObject({ phase: "playing", ways: [{ state: "stopped" }, { state: "open" }], stops: [{ id: "cover", elementIds: ["fence-1"], needsMm: 762, hasMm: 356, foundAtSeconds: 0.1 }, {}] });
  expect(play.marks("me").map((m) => m.objectiveId)).toEqual(["ask"]);
  play.step(1, new Map([["me", at(-5000)]]));
  expect(play.status()).toMatchObject({ phase: "complete", ways: [{ state: "stopped" }, { state: "done" }] });
});

it("never stops anyone for what couldn't be measured", () => {
  const play = start(game());
  expect(play.refusal("me", "inside", "lid")).toBeNull();
  expect(play.tried("inside", "lid")).toBe(false);
  expect(play.tried("box", "other")).toBe(false);
});

it("is over when no way is left and nothing else is to be tried", () => {
  const { ways: _one, ...only } = game();
  const play = start(only);
  play.tried("box", "door");
  expect(play.status().phase).toBe("playing");
  play.step(1, new Map([["me", at(-5000)]]));
  expect(play.status().phase).toBe("lost");
  // One way of two is enough, whatever is left of the other.
  const inside = start(game());
  inside.step(1, new Map([["me", at(-5000)]]));
  expect(inside.status()).toMatchObject({ phase: "complete", ways: [{ state: "open" }, { state: "done" }] });
});

it("is found by a game played without a viewer", () => {
  const { ways: _one, ...only } = game({ objectives: game().objectives?.slice(0, 2) ?? [] });
  expect(simulateWalkGame(only, elements)).toMatchObject({ phase: "lost", stops: [{ id: "cover" }, { foundAtSeconds: null }] });
  expect(simulateWalkGame(only, elements).stops?.[0]?.foundAtSeconds).not.toBeNull();
});

it("is found by the computer's people too, when a thing is too heavy to bring", () => {
  const { ways: _ways, ...job } = game({
    carries: {}, items: [{ part: "box", name: "Box", hands: 2, kg: 45, at: "desk" }],
    objectives: [{ id: "bring", label: "Bring it", role: "me", kind: "bring", part: "box", at: "up" }],
    stops: [{ id: "heavy", part: "box", say: "Box weighs 100 lb. You can carry 50 lb.", objectives: ["bring"] }],
  });
  expect(simulateWalkGame(job, elements)).toMatchObject({ phase: "lost", objectives: [{ state: "stopped" }], stops: [{ id: "heavy", foundAtSeconds: expect.any(Number) }] });
});

it("is found for everyone in the round", () => {
  const given = walkGameSchema.parse(game({ roles: [{ id: "me", name: "Me", start: "van", many: 2 }] }));
  const line: (() => void)[] = [];
  let now = 0;
  const rounds: WalkRound[] = [0, 1].map((i) => new WalkRound(given, {
    fresh: () => new WalkGamePlay(given, bindWalkGame(given, elements)), reset: () => undefined,
    send: (said, runs) => line.push(() => rounds.forEach((to, n) => { if (n !== i) to.hear(`page${i}`, said, runs, now); })),
  }, `page-${i}`, () => `r${i}`));
  const run = (seconds: number) => {
    for (const end = now + seconds * 1000; now < end;) {
      now += 50;
      for (const say of line.splice(0)) say();
      rounds.forEach((r) => r.step(0.05, new Map([["", at(1000)]]), now));
    }
  };
  const [here, there] = rounds;
  here?.begin("me", 0);
  run(1);
  there?.begin("me", now);
  run(1);
  expect(there?.tried("inside", "lid", now)).toBe(false);
  expect(there?.tried("box", "door", now)).toBe(true);
  run(1);
  for (const round of rounds) {
    const play = round.now();
    expect(play && states(play)).toEqual(["stopped", "stopped", "open"]);
    expect(play?.status().stops?.[0]?.foundAtSeconds).toBeGreaterThan(1);
  }
});

it("names only what the game has", () => {
  const broken = walkGameSchema.safeParse(game({ ways: [{ id: "x", label: "X", objectives: ["none"] }], stops: [{ ...cover, part: "gone" }] }));
  expect(broken.error?.issues.map(({ path, message }) => `${path.join(".")}: ${message}`)).toEqual([`ways.0.objectives.0: the game has no objective "none"`, `stops.0.part: "gone" isn't in bindings.parts`]);
});
