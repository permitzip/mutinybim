// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
// Showcase sheet G-460: its machines reach what the game asks of them, helpers can finish every job, and the door opens only then.
import {
  applyMat4, asElementId, bindWalkGame, driveOf, elementsOfKind, partBodyPoses, PartPlay, partTypeIssues, simulateWalkGame, usablesOf, WalkGamePlay, walkGameSchema, type ModelState, type PartTypeDefinition, type WalkGame,
} from "@permitzip/bim-kernel";
import { openDrive } from "@permitzip/bim-moves";
import { BUILD_DAY_GROUP, buildDay, SHOWCASE_BUILD_DAY } from "../src/seed/showcase-build-day";
import { CRANE_FRAME } from "../src/seed/showcase-crawler-crane";
import { withShowcaseFixture } from "../testing/showcase";

const showcase = withShowcaseFixture();
const { origin, size, crane, digger, beam, weight, door, jobs } = SHOWCASE_BUILD_DAY;
const part = (model: ModelState, id: string) => {
  const el = model.elements[asElementId(id)], type = el?.kind === "part" ? model.elements[el.typeId] : undefined;
  if (el?.kind !== "part" || type?.kind !== "part_type") throw new Error(`no part ${id}`);
  return { el, definition: type.definition };
};
/** Where a point of a body goes, from the part's own zero. */
const posed = (definition: PartTypeDefinition, values: Readonly<Record<string, number>>, body: string, point: readonly [number, number, number]) => {
  const found = partBodyPoses(definition, values)?.find(({ id }) => id === body);
  if (!found) throw new Error(`no ${body} at ${JSON.stringify(values)}`);
  return applyMat4(found.transform, [...point]);
};
/** Every corner of what the game counts as near enough. */
const corners = (near: Readonly<Record<string, readonly [number, number]>>) => Object.entries(near).reduce<Record<string, number>[]>((all, [name, ends]) => all.flatMap((one) => ends.map((end) => ({ ...one, [name]: end }))), [{}]);

it("stands on ground of its own, whole parts and all", () => {
  const model = showcase();
  const mine = new Set(elementsOfKind(model.elements, "part").filter(({ id }) => id.startsWith("showcase-build-day-")).map(({ id }) => id));
  expect(mine.size).toBeGreaterThan(40);
  const spots = Object.values(model.elements).flatMap((el) => (el.kind === "part" ? [{ id: el.id, at: el.position }] : el.kind === "wall" ? [{ id: el.id, at: el.start }, { id: el.id, at: el.end }] : el.kind === "slab" ? el.outline.map((at) => ({ id: el.id, at })) : []));
  const inside = ({ at }: (typeof spots)[number], by: number) => at.x > origin.x - by && at.x < origin.x + size.x + by && at.y > origin.y - by && at.y < origin.y + size.y + by;
  expect(spots.filter((spot) => inside(spot, 8000) && !spot.id.startsWith("showcase-build-day-")).map(({ id }) => id)).toEqual([]);
  expect(spots.filter((spot) => spot.id.startsWith("showcase-build-day-") && !inside(spot, 1)).map(({ id }) => id)).toEqual([]);
  expect(model.elements[asElementId(BUILD_DAY_GROUP)]).toMatchObject({ entry: { defaultVisibility: "hide" } });
});

it("paints each crew's number on the two broad sides of its board", () => {
  const model = showcase();
  for (const n of [1, 2, 3, 4]) {
    const { definition } = part(model, `showcase-build-day-sign-${n}`);
    const board = definition.geometry.find((shape) => shape.kind === "box" && shape.material === "part.board");
    if (board?.kind !== "box") throw new Error("no board");
    // Front and back are a part's ends along x. Its sides, along y, are left and right.
    expect(Number(board.size[0])).toBeGreaterThan(Number(board.size[1]));
    const { textures } = definition.materials?.find(({ id }) => id === "part.board") ?? {};
    expect(textures?.faces).toEqual(["left", "right"]);
    expect(textures?.paint?.color?.marks).toContainEqual(expect.objectContaining({ kind: "text", text: String(n) }));
  }
});

it("parks two machines from other sheets with nothing wrong, and no hand can set off what the game sends them", () => {
  const model = showcase();
  for (const { partId } of [crane, digger]) {
    const { definition } = part(model, partId);
    expect(partTypeIssues(definition)).toEqual([]);
    expect(driveOf(definition)).toMatchObject({ topSpeedMmPerSec: 0, turnDegPerSec: 0 });
    expect(usablesOf(model.elements, partId).filter(({ trigger }) => trigger !== "build_day.game")).toEqual([expect.objectContaining({ id: "drive" })]);
  }
  // Its arm still says what its stress is worked from.
  expect(part(model, digger.partId).definition.behaviors).toHaveLength(2);
});

it("counts the beam only where it hangs over the bay and above the columns", () => {
  const { definition } = part(showcase(), crane.partId);
  const bay = { x: (CRANE_FRAME.x[0] + CRANE_FRAME.x[1]) / 2, y: CRANE_FRAME.y[0] };
  // The hook block as drawn: 18,300 along the boom, and the load's underside 5,930 below the head.
  const under = (values: Readonly<Record<string, number>>) => posed(definition, values, "load", [0, 19_450, 1130 - 5930]);
  for (const values of corners(beam.near)) {
    const [x, y, z] = under(values);
    expect(Math.hypot(x - bay.x, y - bay.y)).toBeLessThan(700);
    expect(z).toBeGreaterThan(CRANE_FRAME.topMm);
  }
  const [x, y, z] = under(beam.seated);
  expect([x, y, z]).toEqual([expect.closeTo(bay.x, 0), expect.closeTo(bay.y, 0), expect.closeTo(CRANE_FRAME.seatMm, 0)]);
  // As placed it isn't there yet.
  expect(beam.start.boom_angle).toBeGreaterThan(beam.near.boom_angle[1]);
});

it("guides the beam in through nothing, and Moves says what it would meet a little lower", () => {
  const model = showcase(), near = [...SHOWCASE_BUILD_DAY.columns, SHOWCASE_BUILD_DAY.frontWall];
  const drive = openDrive(model, crane.partId);
  if (!drive) throw new Error("the crane should be driven");
  const pose = { xMm: 0, yMm: 0, headingDeg: 0 };
  expect(drive.work(pose, beam.start, beam.over, 0, near)).toBeNull();
  for (const values of corners(beam.near)) expect(drive.work(pose, values, beam.over, 0, near)).toBeNull();
  expect(drive.work(pose, beam.over, beam.seated, 0, near)).toBeNull();
  expect(drive.work(pose, beam.seated, { ...beam.seated, hook_up: beam.seated.hook_up - 5 }, 0, near)).toMatchObject({ piece: "Beam on the hook", obstacleId: expect.stringMatching(/^showcase-build-day-column-[12]$/) });
});

it("counts the weight only where all of it hangs over the pad", () => {
  const { definition } = part(showcase(), digger.partId);
  for (const boom of [weight.near.boom[0], 32, 37, weight.near.boom[1]]) for (const stick of [weight.near.stick[0], -48, weight.near.stick[1]]) for (const slew of [...weight.near.slew, weight.over.slew]) {
    // The hook pin as drawn. The weight hangs plumb under it, 1,000 square.
    const [x, y, z] = posed(definition, { boom, stick, slew, bucket: weight.over.bucket }, "bucket", [150, 10_050, 2300]);
    expect(Math.abs(digger.x + x - weight.pad.x)).toBeLessThan(weight.pad.size / 2);
    expect(Math.abs(digger.y + y - weight.pad.y)).toBeLessThan(weight.pad.size / 2);
    // Its block is 1,500 below the pin and 510 high.
    expect(z).toBeGreaterThan(1500 + 510);
  }
});

describe("the game", () => {
  const game = (): WalkGame => {
    const view = showcase().elements[asElementId(SHOWCASE_BUILD_DAY.view)];
    const saved = view?.kind === "view" ? view.props?.walkGame : undefined;
    if (!saved) throw new Error("the walk view holds the game");
    return saved;
  };

  it("is saved whole on the view, has room for 32 people, and finds everything it names", () => {
    expect(walkGameSchema.safeParse(buildDay()).error).toBeUndefined();
    expect(game()).toEqual(walkGameSchema.parse(buildDay()));
    expect(game().roles.filter(({ npc }) => !npc).reduce((all, { many = 1 }) => all + many, 0)).toBe(32);
    expect(bindWalkGame(game(), showcase().elements).missing).toEqual([]);
  });

  it("is finished by helpers but for the door, which only a person opens", () => {
    const alone = simulateWalkGame(game(), showcase().elements, { maxSeconds: 600 });
    expect(alone.phase).toBe("playing");
    expect(alone.log.filter(({ type }) => type === "penalty")).toEqual([]);
    const says = alone.log.flatMap((entry) => (entry.type === "say" ? [entry.text] : []));
    expect(says).toEqual(expect.arrayContaining(["The last beam is on its seats", "Held. The colors on the arm are its stress", "The HM-26 frame is together", "All four jobs are done. The shop door is unlocked. Go in"]));
    // Once each, though a helper goes round again.
    expect(says.filter((text) => text === "The last beam is on its seats")).toHaveLength(1);
    expect(alone.log.filter((entry) => entry.type === "state" && entry.partId === crane.partId).map((entry) => entry.type === "state" && entry.state)).toEqual(["Over the seats", "On its seats"]);

    // One person on the door crew, who does their jobs, tries the shop too early and then goes in.
    const use = (at: string, name: string, interaction: string, state: string) => [{ kind: "patrol" as const, places: [at] }, { kind: "use" as const, part: name, interaction, state }];
    const joined = simulateWalkGame(game(), showcase().elements, {
      maxSeconds: 900,
      people: { "door-crew": [
        ...use("lock-inside", "lock", "thumbturn", "Thrown"), ...use("lock-outside", "lock", "outside_lever", "Turned"), ...use("lock-inside", "lock", "inside_lever", "Turned"),
        ...use("shop-front", "door", "leaf", "Open"), { kind: "wait", seconds: 400 }, ...use("by-frame", "frame", "apart", "Together"),
        { kind: "wait", seconds: 5 }, ...use("shop-front", "door", "leaf", "Open"), { kind: "patrol", places: ["shop"] }, { kind: "wait", seconds: 60 },
      ] },
    });
    expect(joined.phase).toBe("complete");
    // It ends 20 seconds after the first person is in, not when the last job is done.
    const at = (type: string, text?: string) => joined.log.find((entry) => entry.type === type && (text === undefined || (entry.type === "say" && entry.text === text)))?.atSeconds ?? NaN;
    expect(at("finished") - at("say", "First one in! 20 seconds for everyone else")).toBeCloseTo(20, 0);
    // Refused the first time, so it opened once.
    expect(joined.log.filter((entry) => entry.type === "state" && entry.partId === door.partId && entry.state === "Open")).toHaveLength(1);
  });

  /** The game beside its real parts, with both machines crewed by a person whose controls a test works. */
  function crewed() {
    const { elements } = showcase(), saved = game();
    const parts: PartPlay = new PartPlay((id) => { const el = elements[asElementId(id)], type = el?.kind === "part" ? elements[el.typeId] : undefined; return el?.kind === "part" && type?.kind === "part_type" ? { definition: type.definition, values: el.values } : null; }, () => [crane.partId, digger.partId], (event) => play.heard(event));
    const play: WalkGamePlay = new WalkGamePlay(saved, bindWalkGame(saved, elements), { parts, people: saved.roles.filter(({ npc }) => !npc).map(({ id }) => id) });
    const go = (seconds: number) => { for (let i = 0; i < seconds * 10; i++) { parts.step(0.1); play.step(0.1); } };
    const counter = (id: string) => play.status().counters.find((c) => c.id === id)?.value;
    go(1);
    return { parts, go, counter };
  }

  it("counts a beam a person held over its seats for three seconds, once the crew has lowered it", () => {
    const { parts, go, counter } = crewed();
    go(120);
    // Nobody worked it, so nothing came of it: a person has this crew, and no helper.
    expect(counter("jobs")).toBe(0);
    const held = { ...beam.over, slew: beam.over.slew + 1.5, boom_angle: beam.over.boom_angle - 1, load_turned: beam.over.load_turned + 4, hook_up: beam.over.hook_up + 900 };
    parts.put(crane.partId, { ...held, slew: beam.near.slew[1] + 0.5 });
    go(10);
    expect(counter("beam-held")).toBe(0);
    parts.put(crane.partId, held);
    go(2);
    expect(counter("beam-held")).toBeGreaterThan(0);
    // Off the mark and back: the seconds start again.
    parts.put(crane.partId, { slew: 0 });
    go(2);
    expect(counter("beam-held")).toBe(0);
    parts.put(crane.partId, held);
    go(5);
    expect(parts.stateOf(crane.partId, "crew")).toBe("Over the seats");
    // Someone works a control while the crew has it: it isn't seated, and it isn't counted.
    parts.put(crane.partId, { slew: 0 });
    go(30);
    expect(counter("jobs")).toBe(0);
    parts.put(crane.partId, held);
    go(30);
    expect(parts.stateOf(crane.partId, "crew")).toBe("On its seats");
    expect(parts.valuesOf(crane.partId)).toMatchObject(beam.seated);
    expect(counter("jobs")).toBe(1);
  });

  it("counts the weight a person held out over the pad for five seconds", () => {
    const { parts, go, counter } = crewed();
    parts.put(digger.partId, { slew: -80, boom: 30, stick: -60 });
    go(10);
    expect(counter("jobs")).toBe(0);
    parts.put(digger.partId, { stick: -50 });
    go(4);
    expect(counter("jobs")).toBe(0);
    go(3);
    expect(counter("jobs")).toBe(1);
  });

  it(`opens the door at ${jobs} jobs`, () => {
    expect(game().rules?.flatMap(({ do: does }) => does).filter((word) => word.kind === "count" && "counter" in word && word.counter === "jobs")).toHaveLength(jobs);
  });
});
