import type { Mat4Tuple, Vec3Tuple } from "@permitzip/bim-geometry";
import type { PartTypeDefinition } from "../parts";
import type { PartAvatar } from "./avatar";
import type { AvatarFooting } from "./avatar-footing";
import { AvatarGait } from "./avatar-gait";
import type { partPoser } from "./engine";
import { applyMat4, mulMat4 } from "./mat4";
import type { ResolvedBody } from "./resolve";
import { isPartModel3 } from "./schema-3";

/** A leg of two bones and a foot. Each point is in the frame of the piece that carries it, millimetres. */
export interface LegShape {
  readonly thigh: { readonly hip: Vec3Tuple; readonly knee: Vec3Tuple };
  readonly shin: { readonly knee: Vec3Tuple; readonly ankle: Vec3Tuple };
  readonly foot: { readonly ankle: Vec3Tuple };
}
export const LEG_PIECES = ["thigh", "shin", "foot"] as const;
export type LegPiece = (typeof LEG_PIECES)[number];
/** Where the pieces of a leg are, in the frame of the ground under its owner: x the way they look, y to their left, z up, millimetres. */
export type LegPlaces = Readonly<Record<LegPiece, Mat4Tuple>>;

/** What its owner did since the last step, in that frame. */
export interface StanceStep {
  readonly seconds: number;
  /** Ground covered, ahead and to the left, millimetres. */
  readonly ahead: number;
  readonly left: number;
  /** Radians, each to the left: how far they turned, and how far their body stands turned from where they look. */
  readonly turned: number;
  readonly facing: number;
  /** Upright on their feet. Anyone else's legs go where their movement puts them. */
  readonly stands: boolean;
}

/** The legs as they are to be drawn, and how far whatever they hang from comes down for them to reach. */
export interface Stance {
  readonly dropMm: number;
  /** What moves each piece of each leg from where it was given to where it goes. It includes the drop. */
  readonly moves: readonly Readonly<Record<LegPiece, Mat4Tuple>>[];
}

/** Whoever went at least this fast, millimetres per second, and comes down to this share of it, and to less than this, is stopping. */
const WENT = 700;
const STOPPING = { share: 0.55, under: 1000 } as const;
/** Below this share of it they may be about to. */
const SLOWS = 0.9;
/** How fast it is forgotten how fast they went, per second. */
const FORGET_RATE = 3;
/** Going this much faster again than the slowest they came to, they go on. */
const GO_ON = 250;
/** So does whoever covers this much ground, millimetres: a stop takes far less, and they only slowed down. */
const STOPS_WITHIN = 250;
/** A foot this far from where it stands, millimetres, takes a step there. A radian it is turned away counts as so many. */
const OFF = 30;
const TURN_COUNTS = 170;
/** How high a foot is lifted in such a step, and how long the step is: so many seconds, and so many more for each millimetre. */
const LIFT = 45;
const STEP = { least: 0.2, perMm: 0.00032, most: 0.34 } as const;
/** A foot in a step is level this share of the way through it, so its toe clears the floor. */
const LEVEL_BY = 0.55;
/** How fast a foot that came down comes to lie flat, per second. */
const FLAT_RATE = 16;
/** How long the legs take to go back to what moves them: once they stand, and when they set off again. */
const RELEASE_SECONDS = { stood: 0.3, goes: 0.14 } as const;
/** How fast someone comes up again from what their legs needed, per second. */
const RISE_RATE = 7;
/** A leg is never quite straight. */
const STRAIGHT = 0.995;
/** Knees go a little this way, millimetres, or a straight leg wouldn't know which way to bend. */
const KNEE_AHEAD = 25;

type Quat = readonly [x: number, y: number, z: number, w: number];
interface Foot { readonly at: Vec3Tuple; readonly turn: Quat }
interface Planted extends Foot { readonly step: { readonly from: Foot; readonly seconds: number; readonly gone: number } | null }

/**
 * Stops someone on their feet. A walk blended into standing would slide both
 * feet together over the floor. This keeps the one they stand on where it is,
 * brings the other up beside it, and then that one if it came down somewhere
 * else, lowering them a little where their legs wouldn't reach. It only works
 * while they stop, and gives the legs back to what moves them as soon as they
 * stand or go on.
 */
export class AvatarStance {
  private feet: Planted[] | null = null;
  /** Where each was a step ago, for someone who slows down: by the time they stop it has slid already. */
  private before: readonly Foot[] | null = null;
  /** 0 to 1: how much of it is drawn. */
  private weight = 0;
  private letGo: number | null = null;
  private went = 0;
  private slowest = Infinity;
  /** Ground covered since they began to stop, millimetres. */
  private gone = 0;
  private drop = 0;

  /** `standing`: each foot as it stands when they stand still, in the frame of the ground. */
  constructor(private readonly legs: readonly LegShape[], private readonly standing: readonly Mat4Tuple[]) {}

  /** Whether it holds a foot now, so its owner is not at rest. */
  get active(): boolean {
    return this.feet !== null;
  }

  /** `legs`: where the movement of the moment has them, or null where it can't say, asked only while they slow down and stop. Null: they stay so. */
  step(legs: () => readonly LegPlaces[] | null, { seconds, ahead, left, turned, facing, stands }: StanceStep): Stance | null {
    const speed = seconds > 0 ? Math.hypot(ahead, left) / seconds : 0;
    this.went = Math.max(speed, this.went * Math.exp(-FORGET_RATE * seconds));
    const back = (foot: Foot): Foot => carried(foot, ahead, left, turned);
    const before = this.before?.map(back);
    this.before = null;
    if (this.feet) {
      this.feet = this.feet.map((foot) => ({ ...back(foot), step: foot.step && { ...foot.step, from: back(foot.step.from) } }));
    } else {
      if (!stands || this.went < WENT || speed > this.went * SLOWS || seconds <= 0) return null;
      if (speed > STOPPING.under || speed > this.went * STOPPING.share) {
        this.before = legs()?.map(({ foot }, i) => footOf(foot, this.legs[i])) ?? null;
        return null;
      }
    }
    const places = legs();
    if (!places) {
      this.rest();
      return null;
    }
    if (!this.feet) this.begin(before ?? places.map(({ foot }, i) => footOf(foot, this.legs[i])));
    const goals = this.standing.map((place, i): Foot => turnedBy(footOf(place, this.legs[i]), facing));
    this.slowest = Math.min(this.slowest, speed);
    this.gone += Math.hypot(ahead, left);
    const goes = !stands || speed > this.slowest + GO_ON || this.gone > STOPS_WITHIN;
    const feet = this.feet = this.walkUp(goals, seconds, speed);
    const stood = feet.every((foot, i) => !foot.step && off(foot, goals[i]) < OFF);
    if (goes) this.letGo = RELEASE_SECONDS.goes;
    else if (stood) this.letGo ??= RELEASE_SECONDS.stood;
    if (this.letGo !== null) this.weight -= seconds / this.letGo;
    if (this.weight <= 0) {
      this.feet = null;
      this.went = speed;
      return null;
    }
    return this.drawn(places, facing, seconds);
  }

  /** They came to rest some other way: nothing is left to stop. */
  rest(): void {
    this.feet = this.before = null;
    this.went = 0;
  }

  private begin(feet: readonly Foot[]): void {
    // They stand on the lower one. The other is on its way, or lifts its heel to be.
    const on = feet.reduce((low, foot, i) => (foot.at[2] < (feet[low]?.at[2] ?? 0) ? i : low), 0);
    this.feet = feet.map((foot, i) => ({ ...foot, step: i === on ? null : { from: foot, seconds: 0, gone: 0 } }));
    this.weight = 1;
    this.letGo = null;
    this.slowest = Infinity;
    this.gone = 0;
    this.drop = 0;
  }

  /** Move each foot on: one in a step nearer to where it stands, one that is down flat on the floor. */
  private walkUp(goals: readonly Foot[], seconds: number, speed: number): Planted[] {
    const feet = (this.feet ?? []).map((foot, i): Planted => {
      const goal = goals[i];
      if (!goal) return foot;
      if (!foot.step) {
        const ease = 1 - Math.exp(-FLAT_RATE * seconds);
        return { at: [foot.at[0], foot.at[1], foot.at[2] + (goal.at[2] - foot.at[2]) * ease], turn: between(foot.turn, flat(goal.turn, foot.turn), ease), step: null };
      }
      const { from } = foot.step;
      const long = foot.step.seconds || Math.min(STEP.most, STEP.least + STEP.perMm * off(from, goal));
      const gone = foot.step.gone + seconds / long;
      if (gone >= 1) return { ...goal, step: null };
      const share = smooth(gone);
      const [x, y, z] = mix(from.at, goal.at, share);
      // One that is in the air already goes no higher.
      const lift = Math.max(0, LIFT - Math.max(0, from.at[2] - goal.at[2]) / 2);
      return { at: [x, y, z + lift * Math.sin(Math.PI * gone)], turn: between(from.turn, goal.turn, smooth(Math.min(1, gone / LEVEL_BY))), step: { from, seconds: long, gone } };
    });
    // One at a time: the other waits until it is down, and until they have come to rest over it.
    if (speed < WENT / 2 && feet.every(({ step }) => !step)) {
      const far = feet.map((foot, i) => off(foot, goals[i]));
      const next = far.indexOf(Math.max(...far)), foot = feet[next];
      if (foot && (far[next] ?? 0) >= OFF) feet[next] = { ...foot, step: { from: foot, seconds: 0, gone: 0 } };
    }
    return feet;
  }

  private drawn(places: readonly LegPlaces[], facing: number, seconds: number): Stance {
    const legs = places.flatMap((place, i) => {
      const shape = this.legs[i], foot = this.feet?.[i];
      if (!shape || !foot) return [];
      const own = footOf(place.foot, shape);
      const eased = smooth(Math.min(1, this.weight));
      const hip = applyMat4(place.thigh, shape.thigh.hip), knee = applyMat4(place.shin, shape.shin.knee);
      const [thighMm, shinMm] = [far(shape.thigh.hip, shape.thigh.knee), far(shape.shin.knee, shape.shin.ankle)];
      const at = mix(own.at, foot.at, eased), long = (thighMm + shinMm) * STRAIGHT;
      // One further off than the leg is long comes along.
      const aside = Math.hypot(at[0] - hip[0], at[1] - hip[1]), most = long * 0.85, pull = aside > most ? most / aside : 1;
      const ankle: Vec3Tuple = [hip[0] + (at[0] - hip[0]) * pull, hip[1] + (at[1] - hip[1]) * pull, at[2]];
      const needs = hip[2] - ankle[2] - Math.sqrt(long ** 2 - (aside * pull) ** 2);
      return [{ own, hip, knee, ankle, turn: between(own.turn, foot.turn, eased), thighMm, shinMm, needs }];
    });
    this.drop = Math.max(0, this.drop * Math.exp(-RISE_RATE * seconds), ...legs.map((leg) => leg.needs));
    const ahead: Vec3Tuple = [Math.cos(facing) * KNEE_AHEAD, Math.sin(facing) * KNEE_AHEAD, 0];
    return {
      dropMm: this.drop,
      moves: legs.map(({ own, hip, knee, ankle, turn, thighMm, shinMm }) => {
        const top: Vec3Tuple = [hip[0], hip[1], hip[2] - this.drop];
        const way = less(ankle, top), long = Math.max(Math.abs(thighMm - shinMm) + 1, Math.min(thighMm + shinMm, Math.hypot(...way))), on = unit(way);
        const along = (thighMm ** 2 - shinMm ** 2 + long ** 2) / (2 * long), out = Math.sqrt(Math.max(0, thighMm ** 2 - along ** 2));
        const was = plus(less(knee, hip), ahead), side = unit(less(was, times(on, dot(was, on))));
        const bent = plus(top, plus(times(on, along), times(side, out)));
        const thigh = arc(less(knee, hip), less(bent, top));
        const shin = product(arc(rotated(thigh, less(own.at, knee)), less(ankle, bent)), thigh);
        return { thigh: moving(thigh, hip, top), shin: moving(shin, knee, bent), foot: moving(product(turn, conjugate(own.turn)), own.at, ankle) };
      }),
    };
  }
}

/** Which bodies of a part go with each piece of its two legs, and where those turn. */
interface PartLeg {
  readonly shape: LegShape;
  /** The body each piece turns with, and all that go with it. */
  readonly with: Readonly<Record<LegPiece, string>>;
  readonly bodies: Readonly<Record<LegPiece, readonly string[]>>;
}

/** A joint at the same place as the one it hangs from turns the same piece. */
const SAME_MM = 1;

/**
 * The two legs of a part that stands on `grounds`, its bodies that reach the
 * ground as drawn: a hip, a knee and an ankle on the way down to each. Null
 * for anything else, such as what has four legs, a wheel or a tail it stands on.
 */
function legsOf({ model }: PartTypeDefinition, grounds: readonly string[]): readonly PartLeg[] | null {
  if (!model || !isPartModel3(model)) return null;
  const joints = new Map(model.joints.map((joint) => [joint.child, joint]));
  const way = (body: string) => {
    const up: string[] = [];
    for (let at: string | undefined = body; at !== undefined && !up.includes(at) && joints.has(at); at = joints.get(at)?.parent) up.unshift(at);
    return up;
  };
  const ways = grounds.map(way);
  const trunk = new Set((ways[0] ?? []).filter((body) => ways.every((other) => other.includes(body))));
  const roots = [...new Set(ways.map((bodies) => bodies.find((body) => !trunk.has(body)) ?? ""))];
  if (roots.length !== 2 || roots.includes("")) return null;
  const legs = roots.map((root): PartLeg | null => {
    const deepest = ways.filter((bodies) => bodies.includes(root)).reduce((most, bodies) => (bodies.length > most.length ? bodies : most), []);
    const turns: { readonly at: Vec3Tuple; readonly bodies: string[] }[] = [];
    for (const body of deepest.slice(deepest.indexOf(root))) {
      const joint = joints.get(body);
      if (joint?.kind !== "revolute") return null;
      const { x, y, z } = joint.axis.at;
      if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number") return null;
      const last = turns.at(-1);
      if (last && far(last.at, [x, y, z]) < SAME_MM) last.bodies.push(body);
      else turns.push({ at: [x, y, z], bodies: [body] });
    }
    const [hip, knee, ankle] = turns;
    if (!hip || !knee || !ankle || !(hip.at[2] > knee.at[2] && knee.at[2] > ankle.at[2])) return null;
    const bodies: Record<LegPiece, string[]> = { thigh: [], shin: [], foot: [] };
    // Whatever hangs from a piece goes with it.
    for (const { id } of model.bodies) {
      const over = way(id);
      const piece = over.includes(ankle.bodies[0] ?? "") ? "foot" : over.includes(knee.bodies[0] ?? "") ? "shin" : over.includes(root) ? "thigh" : null;
      if (piece) bodies[piece].push(id);
    }
    const last = (turn: typeof hip) => turn.bodies.at(-1) ?? "";
    return { bodies, with: { thigh: last(hip), shin: last(knee), foot: last(ankle) }, shape: { thigh: { hip: hip.at, knee: knee.at }, shin: { knee: knee.at, ankle: ankle.at }, foot: { ankle: ankle.at } } };
  });
  return legs.every((leg) => leg !== null) ? legs : null;
}

/** 0 to 1, slow at both ends. */
const smooth = (v: number) => v * v * (3 - 2 * v);
const plus = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const less = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: Vec3Tuple, by: number): Vec3Tuple => [a[0] * by, a[1] * by, a[2] * by];
const mix = (a: Vec3Tuple, b: Vec3Tuple, share: number): Vec3Tuple => plus(a, times(less(b, a), share));
const dot = (a: Vec3Tuple, b: Vec3Tuple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const far = (a: Vec3Tuple, b: Vec3Tuple) => Math.hypot(...less(a, b));
const unit = (a: Vec3Tuple): Vec3Tuple => times(a, 1 / (Math.hypot(...a) || 1));

const normal = ([x, y, z, w]: Quat): Quat => { const by = 1 / (Math.hypot(x, y, z, w) || 1); return [x * by, y * by, z * by, w * by]; };
const conjugate = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
const product = ([ax, ay, az, aw]: Quat, [bx, by, bz, bw]: Quat): Quat => [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
const rotated = ([x, y, z, w]: Quat, v: Vec3Tuple): Vec3Tuple => { const t = times(cross([x, y, z], v), 2); return plus(plus(v, times(t, w)), cross([x, y, z], t)); };
const upright = (rad: number): Quat => [0, 0, Math.sin(rad / 2), Math.cos(rad / 2)];
/** How far round the upright it turns what it turns, radians. */
const roundOf = ([x, y, z, w]: Quat) => Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
/** Part of the way from one turn to another, the short way. */
function between(a: Quat, b: Quat, share: number): Quat {
  const way = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -share : share;
  const at = (i: 0 | 1 | 2 | 3) => a[i] * (1 - share) + b[i] * way;
  return normal([at(0), at(1), at(2), at(3)]);
}
/** The shortest turn that takes one direction to another. */
function arc(from: Vec3Tuple, to: Vec3Tuple): Quat {
  const [a, b] = [unit(from), unit(to)];
  return normal([...cross(a, b), Math.max(1e-6, 1 + dot(a, b))]);
}
function turnOf(m: Mat4Tuple): Quat {
  const [xx, xy, xz, , yx, yy, yz, , zx, zy, zz] = m;
  const all = xx + yy + zz;
  if (all > 0) return normal([yz - zy, zx - xz, xy - yx, 1 + all]);
  if (xx > yy && xx > zz) return normal([1 + xx - yy - zz, xy + yx, zx + xz, yz - zy]);
  return yy > zz ? normal([xy + yx, 1 + yy - xx - zz, yz + zy, zx - xz]) : normal([zx + xz, yz + zy, 1 + zz - xx - yy, xy - yx]);
}
/** Turns what it moves about `from`, then takes that point to `to`. */
function moving(turn: Quat, from: Vec3Tuple, to: Vec3Tuple): Mat4Tuple {
  const [x, y, z] = [rotated(turn, [1, 0, 0]), rotated(turn, [0, 1, 0]), rotated(turn, [0, 0, 1])];
  return [...x, 0, ...y, 0, ...z, 0, ...less(to, rotated(turn, from)), 1];
}

const footOf = (place: Mat4Tuple, leg: LegShape | undefined): Foot => ({ at: applyMat4(place, leg?.foot.ankle ?? [0, 0, 0]), turn: turnOf(place) });
function turnedBy({ at, turn }: Foot, rad: number): Foot {
  return { at: rotated(upright(rad), at), turn: product(upright(rad), turn) };
}
/** A point of the ground as whoever moved over it has it now. */
function carried({ at, turn }: Foot, ahead: number, left: number, turned: number): Foot {
  return turnedBy({ at: [at[0] - ahead, at[1] - left, at[2]], turn }, -turned);
}
/** As level as `goal`, and turned the way `own` is. */
const flat = (goal: Quat, own: Quat): Quat => product(upright(roundOf(own) - roundOf(goal)), goal);
/** How far a foot is from where it stands, millimetres, its turn counted in. */
function off(foot: Foot, goal: Foot | undefined): number {
  if (!goal) return 0;
  const round = roundOf(foot.turn) - roundOf(goal.turn);
  return Math.hypot(foot.at[0] - goal.at[0], foot.at[1] - goal.at[1]) + TURN_COUNTS * Math.abs(Math.atan2(Math.sin(round), Math.cos(round)));
}

/** What every wearer of one avatar has in common: its legs, and where its feet are when it stands still. */
export interface PartStanding { readonly legs: readonly PartLeg[]; readonly feet: readonly Mat4Tuple[] }
type Bodies = readonly ResolvedBody[];
/** A body that reaches this near the ground as drawn, millimetres, is one it stands on. */
const ON_GROUND_MM = 40;

/** `AvatarStance` for a part, whose legs are bodies that turn about each other. */
export class PartStance {
  private readonly stance: AvatarStance;

  constructor(private readonly standing: PartStanding) {
    this.stance = new AvatarStance(standing.legs.map(({ shape }) => shape), standing.feet);
  }

  /** Null for one that doesn't go along on two legs by paces of its own. */
  static of(definition: PartTypeDefinition, avatar: PartAvatar, pose: NonNullable<ReturnType<typeof partPoser>>, footing: AvatarFooting): PartStanding | null {
    const gait = new AvatarGait(definition, avatar), { settling } = gait;
    const legs = settling ? legsOf(definition, footing.within(ON_GROUND_MM)) : null;
    const still = legs && pose(gait.step({ seconds: 0, movedMm: 0, crouched: false, airborne: false, reach: 0, lookDeg: 0 }));
    if (!still) return null;
    const up = moving([0, 0, 0, 1], [0, 0, 0], [0, 0, footing.lift(still, settling)]);
    const feet = legs.flatMap((leg) => {
      const foot = still.find(({ id }) => id === leg.with.foot);
      return foot ? [mulMat4(up, foot.transform)] : [];
    });
    return feet.length === legs.length ? { legs, feet } : null;
  }

  get active(): boolean {
    return this.stance.active;
  }

  rest(): void {
    this.stance.rest();
  }

  /** `place`: where the part stands in the frame of the ground. Null: leave its bodies where they are. Otherwise where they go, once the part is put down by `dropMm`. */
  step(posed: Bodies, place: Mat4Tuple, step: StanceStep): { readonly posed: Bodies; readonly dropMm: number } | null {
    const stance = this.stance.step(() => {
      const places = this.standing.legs.flatMap((leg) => {
        const [thigh, shin, foot] = LEG_PIECES.map((piece) => posed.find(({ id }) => id === leg.with[piece])?.transform);
        return thigh && shin && foot ? [{ thigh: mulMat4(place, thigh), shin: mulMat4(place, shin), foot: mulMat4(place, foot) }] : [];
      });
      return places.length === this.standing.legs.length ? places : null;
    }, step);
    if (!stance) return null;
    const turn = conjugate(turnOf(place)), from: Vec3Tuple = [place[12], place[13], place[14] - stance.dropMm];
    const back = moving(turn, from, [0, 0, 0]);
    const moves = new Map(this.standing.legs.flatMap(({ bodies }, i) => LEG_PIECES.flatMap((piece) => {
      const move = stance.moves[i]?.[piece];
      const within = move && mulMat4(back, mulMat4(move, place));
      return within ? bodies[piece].map((id) => [id, within] as const) : [];
    })));
    return {
      dropMm: stance.dropMm,
      posed: posed.map((body) => {
        const move = moves.get(body.id);
        return move ? { ...body, transform: mulMat4(move, body.transform) } : body;
      }),
    };
  }
}
