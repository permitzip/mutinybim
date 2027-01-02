/** @jest-environment node */
import { AvatarFooting, AvatarGait, avatarOf, exampleFoldingLeaves, finishSteps, PartStance, partPoser, partTypeIssues, type AvatarStep, type PartAvatar, type PartTypeDefinition } from "../src";

const STILL: AvatarStep = { seconds: 1 / 60, movedMm: 0, crouched: false, airborne: false, reach: 0, lookDeg: 0 };
const angle = (name: string, min: number, max: number) => ({ name, label: name, kind: "angle" as const, default: 0, min, max });
const box = (id: string, sketch: string, z: number, height: number) => ({ kind: "extrude" as const, id, name: id, operation: "join" as const, profile: sketch, start: z, end: z + height });
const square = (id: string, y: number) => ({ id, name: id, plane: "base" as const, points: [{ id: "a", u: -40, v: y - 40 }, { id: "b", u: 120, v: y - 40 }, { id: "c", u: 120, v: y + 40 }, { id: "d", u: -40, v: y + 40 }], entities: [{ kind: "rectangle" as const, id: "r", corners: ["a", "b", "c", "d"] as [string, string, string, string] }], constraints: [] });

/** A box that goes along on legs of three links, one at each of these distances to its left, millimetres. The first half of them swing against the rest. */
function walker(...sides: readonly number[]): { readonly definition: PartTypeDefinition; readonly avatar: PartAvatar } {
  const legs = sides.map((y, i) => ({ y, id: `leg${i}`, first: i < sides.length / 2 }));
  const turn = (id: string, parent: string, y: number, z: number, formula: string) => ({ kind: "revolute" as const, id: `${id}_turn`, name: id, parent, child: id, axis: { at: { x: 0, y, z }, along: "y" as const }, value: { formula } });
  const swing = (hip: number, knee: number) => Array.from({ length: 8 }, (_, i) => {
    const at = (from: number) => Math.sin(((i + from) * Math.PI) / 4);
    return { values: { hip_a: hip * at(0), knee_a: knee * Math.max(0, at(2)), hip_b: -hip * at(0), knee_b: knee * Math.max(0, -at(2)) } };
  });
  const avatar: PartAvatar = {
    turn: "aside",
    motions: [
      { when: "still", poses: [{ values: { hip_a: 0, knee_a: 0, hip_b: 0, knee_b: 0 } }] },
      { when: "walk", strideMm: 1500, seconds: 1, poses: swing(22, 40) },
      { when: "run", strideMm: 2600, seconds: 0.75, poses: swing(38, 90) },
    ],
  };
  const definition: PartTypeDefinition = {
    ...exampleFoldingLeaves(), typeName: "Walker", typeParams: [], typeValues: {}, positions: [], connectors: [], behaviors: [{ kind: "avatar", ...avatar }],
    instanceParams: [angle("hip_a", -60, 80), angle("knee_a", 0, 120), angle("hip_b", -60, 80), angle("knee_b", 0, 120), angle("aside", -70, 70)],
    model: {
      schema: 3, id: "walker", planDisplay: "both", referencePlanes: [], symbols: [], types: [],
      sketches: legs.map(({ id, y }) => square(id, y)),
      profiles: legs.map(({ id }) => ({ id, name: id, sketch: id, outer: { edges: ["r"] } })),
      features: [box("seat_box", "leg0", 1000, 60), ...legs.flatMap(({ id }) => [box(`${id}_upper_box`, id, 520, 470), box(`${id}_lower_box`, id, 60, 450), box(`${id}_foot_box`, id, 0, 50)])],
      bodies: [{ id: "seat", name: "Seat", features: ["seat_box"] }, ...legs.flatMap(({ id }) => ["upper", "lower", "foot"].map((piece) => ({ id: `${id}_${piece}`, name: piece, features: [`${id}_${piece}_box`] })))],
      joints: legs.flatMap(({ id, y, first }) => [
        turn(`${id}_upper`, "seat", y, 1000, first ? "-hip_a" : "-hip_b"), turn(`${id}_lower`, `${id}_upper`, y, 510, first ? "knee_a" : "knee_b"), turn(`${id}_foot`, `${id}_lower`, y, 50, "0"),
      ]),
      closures: [],
    },
  };
  return { definition, avatar };
}

function standing(sides: readonly number[], change: (avatar: PartAvatar) => PartAvatar = (a) => a) {
  const { definition, avatar } = walker(...sides), worn = change(avatar), pose = partPoser(definition);
  if (!pose) throw new Error("it can't be posed");
  const footing = finishSteps(AvatarFooting.steps(sides.map((y, i) => ({ body: `leg${i}_foot`, positions: [-40, 120].flatMap((x) => [y - 40, y + 40].flatMap((side) => [x, side, 0, x, side, 50])) }))));
  return { definition, avatar: worn, pose, footing, legs: PartStance.of(definition, worn, pose, footing) };
}

/** Someone on two legs, and where the ankles of each are over the ground, millimetres, after each step they take along it. */
function onFoot() {
  const { definition, avatar, pose, footing, legs } = standing([100, -100]);
  if (!legs) throw new Error("it has no legs");
  const gait = new AvatarGait(definition, avatar), stance = new PartStance(legs);
  let along = 0;
  return {
    stance,
    go(speed: number, more: { readonly stands?: boolean } = {}) {
      const movedMm = speed / 60;
      along += movedMm;
      const posed = pose(gait.step({ ...STILL, movedMm }));
      if (!posed) throw new Error("a joint is past its limit");
      const lift = footing.lift(posed, gait.settling);
      const place = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, lift, 1] as const;
      const stood = stance.step(posed, [...place], { seconds: 1 / 60, ahead: movedMm, left: 0, turned: 0, facing: 0, stands: more.stands ?? true });
      const now = stood?.posed ?? posed, up = lift - (stood?.dropMm ?? 0);
      return [0, 1].map((i) => {
        const m = now.find(({ id }) => id === `leg${i}_foot`)?.transform;
        // The ankle is drawn 50 mm up.
        return m ? { x: m[8] * 50 + m[12] + along, y: m[9] * 50 + m[13] + (i ? -100 : 100) * (m[5] - 0), z: m[10] * 50 + m[14] + up } : { x: NaN, y: NaN, z: NaN };
      });
    },
  };
}
/** They let go of the key: as the app slows a walker down. */
const slowing = (speed: number, frames: number) => Array.from({ length: frames }, (_, i) => { const now = speed * Math.exp((-18 * (i + 1)) / 60); return now < 4 ? 0 : now; });

describe("someone who stops", () => {
  it("is drawn from a part that can be stored", () => {
    expect(partTypeIssues(walker(100, -100).definition)).toEqual([]);
  });

  it.each([1600, 3200].flatMap((speed) => [90, 97, 104, 111, 118, 125].map((frames) => [speed, frames] as const)))("keeps a foot where it is and brings the other up to it, from %i mm/s after %i frames", (speed, frames) => {
    const { stance, go } = onFoot();
    for (let i = 0; i < frames; i++) go(speed);
    let was = go(speed), held = 0;
    const slips: number[] = [];
    for (const now of slowing(speed, 120)) {
      const feet = go(now);
      // From one frame to the next, the foot that moves least over the ground.
      if (stance.active) {
        slips.push(Math.min(...feet.map(({ x }, i) => Math.abs(x - (was[i]?.x ?? NaN)))));
        held++;
      }
      was = feet;
    }
    expect(held).toBeGreaterThan(15);
    expect(held).toBeLessThan(75);
    expect(slips.reduce((sum, one) => sum + one, 0)).toBeLessThan(25);
    // Side by side on the ground, as they stand.
    expect(stance.active).toBe(false);
    expect(Math.abs((was[0]?.x ?? NaN) - (was[1]?.x ?? NaN))).toBeLessThan(1);
    for (const { z } of was) expect(z).toBeCloseTo(50, 0);
  });

  it("goes over from walking to stopping and on to standing without a jump", () => {
    const { go } = onFoot();
    for (let i = 0; i < 100; i++) go(1600);
    let was = go(1600);
    for (const now of slowing(1600, 120)) {
      const feet = go(now);
      // A foot in a walk goes at most three times as fast as its owner.
      for (const [i, { x, z }] of feet.entries()) expect(Math.hypot(x - (was[i]?.x ?? NaN), z - (was[i]?.z ?? NaN))).toBeLessThan(85);
      was = feet;
    }
  });

  it("has their legs back in a moment when they go on", () => {
    const { stance, go } = onFoot();
    for (let i = 0; i < 100; i++) go(1600);
    for (const now of slowing(1600, 8)) go(now);
    expect(stance.active).toBe(true);
    for (let i = 0; i < 14; i++) go(1600);
    expect(stance.active).toBe(false);
  });

  it.each([[5800, 800], [5800, 400], [3200, 900], [1600, 400]])("lets go of who only slows down from %i to %i mm/s, and never sinks them", (from, to) => {
    const { stance, go } = onFoot();
    for (let i = 0; i < 100; i++) go(from);
    for (const now of slowing(from - to, 120)) go(to + now);
    expect(stance.active).toBe(false);
  });

  it("isn't held while they walk evenly, slow down a little, or are off their feet", () => {
    const { stance, go } = onFoot();
    const held = (speeds: readonly number[], stands = true) => speeds.some((speed) => { go(speed, { stands }); return stance.active; });
    expect(held(Array.from({ length: 120 }, () => 1600))).toBe(false);
    // As unevenly as someone seen over a network comes along.
    expect(held(Array.from({ length: 120 }, (_, i) => 1600 + 450 * Math.sin((2 * Math.PI * i) / 6)))).toBe(false);
    expect(held(Array.from({ length: 60 }, () => 1100))).toBe(false);
    expect(held(slowing(1600, 60), false)).toBe(false);
  });

  it("does so on two legs only, and only where it goes along at paces of its own", () => {
    expect(standing([100, -100]).legs?.legs).toHaveLength(2);
    expect(standing([100, 60, -60, -100]).legs).toBeNull();
    expect(standing([0]).legs).toBeNull();
    expect(standing([100, -100], (avatar) => ({ ...avatar, motions: (avatar.motions ?? []).filter(({ when }) => when !== "run") })).legs).toBeNull();
  });
});

describe("someone who goes another way than they look", () => {
  const facing = (step: Partial<AvatarStep>) => {
    const { definition } = walker(100, -100), avatar = avatarOf(definition);
    if (!avatar) throw new Error("not an avatar");
    const gait = new AvatarGait(definition, avatar);
    for (let i = 0; i < 120; i++) gait.step({ ...STILL, movedMm: 1600 / 60, ...step });
    return Math.round(-gait.behindDeg) + 0;
  };

  it("turns their body the way they go, as far as they can still look ahead", () => {
    expect([0, 45, 90, -45, -90].map((headedDeg) => facing({ headedDeg }))).toEqual([0, 45, 70, -45, -70]);
  });

  it("goes backward with their back first", () => {
    expect([180, 150, -150].map((headedDeg) => facing({ headedDeg }))).toEqual([0, -30, 30]);
  });

  it.each([{ seated: true }, { climbedMm: 0 }, { faces: true }])("comes round to what they sit at, climb or hold, also where they stay: %j", (held) => {
    const { definition, avatar } = walker(100, -100), gait = new AvatarGait(definition, avatar);
    gait.step({ ...STILL, turnedDeg: 40 });
    for (let i = 0; i < 60; i++) gait.step(STILL);
    // On their own feet they only turn their head that far.
    expect(gait.behindDeg).toBe(40);
    for (let i = 0; i < 90; i++) gait.step({ ...STILL, ...held });
    expect(gait.behindDeg).toBe(0);
    expect(gait.moving).toBe(false);
  });

  it("faces what their hands are on", () => {
    expect([facing({ headedDeg: 90, faces: true }), facing({ headedDeg: 90, reach: 1 })]).toEqual([0, 0]);
  });
});
