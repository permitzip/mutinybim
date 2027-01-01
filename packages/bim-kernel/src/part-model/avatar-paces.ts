import type { PartTypeDefinition } from "../parts";
import type { PartAvatar } from "./avatar";
import { around, motionCycle, ownValue, type CycleParam } from "./avatar-cycle";

/** The motions someone goes along by. Each covers ground at a pace of its own: its stride in its seconds. */
export const PACED_MOTIONS = ["walk", "run", "sprint"] as const;
/** In these both feet leave the ground between strides. */
const FLIES: ReadonlySet<string> = new Set(["run", "sprint"]);

/** Slower than this someone is part standing, millimetres per second. */
const AMBLE = 550;
/** How fast walking takes over from standing, per second. */
const BLEND_RATE = 8;
/** How fast what is drawn follows a change of speed, per second. The second one lags, and by how much says how hard someone starts or stops. */
const SPEED_RATE = 14;
const PUSH_RATE = 4.5;
/** The share of a change in speed that goes into longer strides. The rest goes into quicker ones, as a person does it. */
const LONGER = 0.55;
/** Strides are never shorter or longer than these shares of what was drawn. */
const SHORTEST = 0.45;
const LONGEST = 1.22;
/** Two steps are taken at most this often a second, however fast someone is moved. */
const QUICKEST = 2.15;
/** One pace gives way to the next past half way between them, from this share of it to this one: someone in a hurry still walks. */
const CHANGE = [1, 1.25] as const;
/** It takes time as well, this much of what is left per second: whoever stops dead passes half way in a moment, and their arms would drop in it. */
const CHANGE_RATE = 9;
/** In the air the stride they left the ground in is nearly held. */
const HELD_IN_AIR = 0.15;
/** Places round one motion that are tried to get it in step with another. */
const MATCHES = 64;
/** At each they are compared at one in so many of them. */
const EVERY = 4;
/** Someone goes backwards past this share of it, and until it is less than that one. Their feet then go the other way round. */
const BACK = [0.5, 0.2] as const;
/** The share of a walk's swing that goes over the crouch of someone who creeps, and how long their steps are beside a walk's. Part of the walk shows through the crouch too, so about three quarters of its swing is seen. */
export const CREEP_SWING = 0.6;
/** Radians for each m/s², and for each m/s, and the least and most of it. */
const LEAN = { push: 0.02, speed: 0.006, back: -0.16, ahead: 0.2 } as const;
/** The share of the angle a cyclist would lean at, and the most of it, radians. */
const BANK = { share: 0.6, most: 0.22 } as const;
const LEAN_RATE = 7;
const GRAVITY = 9810;
/** A longer step than this, seconds, is taken in parts, at most so many: whoever comes back into sight has settled by then. */
const PART_SECONDS = 1 / 30;
const MOST_PARTS = 60;

interface Pace {
  /** One for each of `names`. */
  readonly params: readonly CycleParam[];
  readonly means: readonly number[];
  readonly strideMm: number;
  /** Millimetres per second. */
  readonly speed: number;
  /** How far round it is when the slowest is at its start. */
  readonly offset: number;
  readonly flies: boolean;
}
/** Whether someone goes backwards who goes this way, degrees from where they look, and did or didn't before. */
export const backs = (headedDeg: number, before: boolean) => -Math.cos((headedDeg * Math.PI) / 180) > BACK[before ? 1 : 0];

/** What every wearer of one avatar has in common. */
interface Course {
  /** Every parameter it moves. */
  readonly names: readonly string[];
  /** Whether each is a distance: hips keep the way they were drawn, and only turns grow with the stride. */
  readonly slides: readonly boolean[];
  /** The slowest first. */
  readonly paces: readonly Pace[];
}
const known = new WeakMap<PartAvatar, Course | null>();

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const smooth = (from: number, to: number, v: number) => { const t = clamp((v - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };

/**
 * Going along by more than one motion. At a steady speed the two whose paces are
 * nearest it are blended, in step with each other. A change from one to the next
 * takes a moment, so more of them may show in it, and someone who creeps keeps
 * to the slowest. What is left of the
 * difference goes partly into longer strides and partly into quicker ones, so
 * nobody's feet race. A step makes nothing.
 */
export class AvatarPaces {
  /** Radians forward, and to the left, that the whole of it leans. */
  lean = 0;
  bank = 0;
  /** 0 to 1: how much of what is drawn has both feet off the ground at times. */
  flying = 0;
  /** 0 standing, 1 going along. */
  going = 0;
  /** What going along moved each parameter by from the middle of its swing, in the last step. */
  readonly swung: Record<string, number> = {};
  private phase = 0;
  private speed = 0;
  /** The lagging speed, forward and to the left. */
  private ahead = 0;
  private aside = 0;
  private back = false;
  /** 0 upright, 1 bent low. Someone bent low walks at any speed, and a foot of theirs is always on the ground. */
  private low = 0;

  /** How far each pace has given way to the next. */
  private readonly over: number[];
  /** How much of each pace is drawn. */
  private readonly shares: number[];

  private constructor(private readonly course: Course, private readonly leans: number) {
    this.shares = course.paces.map(() => 0);
    this.over = course.paces.map(() => 0);
  }

  /** Every parameter it moves. */
  get names(): readonly string[] {
    return this.course.names;
  }

  /** Null for one that only walks, which then keeps up with any speed (`AvatarGait`), and for one that glides. */
  static of(definition: PartTypeDefinition, avatar: PartAvatar): AvatarPaces | null {
    let course = known.get(avatar);
    if (course === undefined) known.set(avatar, (course = courseOf(definition, avatar)));
    return course && new AvatarPaces(course, avatar.lean ?? 0);
  }

  /** Put what going along does over `values`. True while that differs from standing still. */
  step(values: Record<string, number>, { seconds, movedMm, headedDeg, turnedDeg, airborne, seated, creeps }: { readonly seconds: number; readonly movedMm: number; readonly headedDeg: number; readonly turnedDeg: number; readonly airborne: boolean; readonly seated: boolean; readonly creeps: boolean }): boolean {
    const { swung, shares, course: { names, slides, paces } } = this;
    const parts = clamp(Math.ceil(seconds / PART_SECONDS - 1e-6), 1, MOST_PARTS);
    const now = seconds > 0 && !seated ? movedMm / seconds : 0;
    const round = seconds > 0 ? (turnedDeg * Math.PI) / 180 / seconds : 0;
    const headed = (headedDeg * Math.PI) / 180, forward = Math.cos(headed), left = Math.sin(headed);
    if (now > 0) this.back = backs(headedDeg, this.back);
    let swing = 1;
    for (let i = 0; i < parts; i++) swing = this.advance(Math.max(0, seconds) / parts, now, forward, left, round, airborne, seated, creeps);
    for (const [k, name] of names.entries()) {
      let [drawn, mean] = [0, 0];
      if (this.going > 0) for (const [i, { params, means, offset }] of paces.entries()) {
        const param = params[k], share = shares[i] ?? 0;
        if (share < 1e-3 || !param) continue;
        const at = around(param.at, (this.phase + offset) % 1, param.min, param.max), middle = means[k] ?? 0;
        drawn += (slides[k] ? at : middle + (at - middle) * swing) * share;
        mean += middle * share;
      }
      const from = values[name] ?? 0;
      values[name] = from + (drawn - from) * this.going;
      swung[name] = (drawn - mean) * this.going;
    }
    return this.going > 0 || this.speed > 0 || this.lean !== 0 || this.bank !== 0;
  }

  /** Take up a speed, millimetres per second, the shares of it that go forward and to the left, and a turn, radians a second. How much of its drawn swing a stride has at it. */
  private advance(seconds: number, now: number, forward: number, left: number, round: number, airborne: boolean, seated: boolean, creeps: boolean): number {
    const { shares, over, course: { paces } } = this;
    const ease = (rate: number) => 1 - Math.exp(-rate * seconds);
    const { ahead, aside } = this;
    this.speed = settled(this.speed + (now - this.speed) * ease(SPEED_RATE), now, 1);
    this.ahead = settled(ahead + (now * forward - ahead) * ease(PUSH_RATE), now * forward, 1);
    this.aside = settled(aside + (now * left - aside) * ease(PUSH_RATE), now * left, 1);
    const push = (v: number, was: number) => (seconds > 0 ? (v - was) / seconds / 1000 : 0);
    this.leanInto([push(this.ahead, ahead), push(this.aside, aside)], [this.speed * forward, this.speed * left], round, ease(LEAN_RATE), seated);
    // Standing still nobody sees which pace it is. Part standing they see less of it, so it changes sooner and whoever sets off doesn't skate on short steps.
    const standing = this.going === 0;
    for (let i = 0; i < paces.length - 1; i++) {
      const to = creeps ? 0 : this.changed(i);
      over[i] = standing ? to : settled((over[i] ?? 0) + (to - (over[i] ?? 0)) * ease(CHANGE_RATE / this.going ** 2), to, 1e-3);
    }
    const goal = seated ? 0 : smooth(0, AMBLE, now);
    this.going = settled(this.going + (goal - this.going) * ease(BLEND_RATE), goal, 1e-3);

    this.low = settled(this.low + (Number(creeps) - this.low) * ease(BLEND_RATE), Number(creeps), 1e-3);
    let [all, stride, pace, flies] = [0, 0, 0, 0];
    for (let i = 0; i < paces.length; i++) all += shares[i] = (i > 0 ? over[i - 1] ?? 0 : 1) * (i < paces.length - 1 ? 1 - (over[i] ?? 0) : 1);
    for (const [i, one] of paces.entries()) {
      const share = (shares[i] ?? 0) / (all || 1);
      shares[i] = share;
      stride += one.strideMm * share;
      pace += one.speed * share;
      if (one.flies) flies += share;
    }
    this.flying = flies * this.going * (1 - this.low);
    const swing = clamp((Math.max(this.speed, 1) / pace) ** LONGER, SHORTEST, LONGEST);
    // Part standing or bent low, their steps are shorter by as much.
    const rounds = Math.min(QUICKEST, this.speed / (stride * swing * Math.max(0.35, this.going) * (1 - (1 - CREEP_SWING) * this.low)));
    this.phase = (this.phase + 1 + (this.back ? -1 : 1) * ((rounds * seconds * (airborne ? HELD_IN_AIR : 1)) % 1)) % 1;
    return swing;
  }

  /** How far someone at this speed has gone over from one pace to the next: 0 to 1. */
  private changed(i: number): number {
    const [slow, fast] = [this.course.paces[i]?.speed ?? 1, this.course.paces[i + 1]?.speed ?? 1];
    const between = Math.sqrt(slow * fast);
    return smooth(between * CHANGE[0], between * CHANGE[1], this.speed);
  }

  /** `push`: m/s², `speed`: millimetres per second, each forward and to the left. `round`: radians a second. */
  private leanInto(push: readonly [number, number], speed: readonly [number, number], round: number, ease: number, seated: boolean): void {
    const much = seated ? 0 : this.leans;
    const [lean, bank] = [
      clamp(push[0] * LEAN.push + (speed[0] / 1000) * LEAN.speed, LEAN.back, LEAN.ahead) * much,
      clamp(push[1] * LEAN.push + (speed[1] / 1000) * LEAN.speed + Math.atan((round * speed[0]) / GRAVITY) * BANK.share, -BANK.most, BANK.most) * much,
    ];
    this.lean = settled(this.lean + (lean - this.lean) * ease, lean, 1e-4);
    this.bank = settled(this.bank + (bank - this.bank) * ease, bank, 1e-4);
  }
}

function courseOf(definition: PartTypeDefinition, avatar: PartAvatar): Course | null {
  const found = PACED_MOTIONS.flatMap((when) => {
    const motion = avatar.motions?.find((m) => m.when === when);
    return motion?.strideMm !== undefined && motion.seconds !== undefined ? [{ motion, strideMm: motion.strideMm, speed: motion.strideMm / motion.seconds, cycle: motionCycle(definition, avatar, motion) }] : [];
  }).sort((a, b) => a.speed - b.speed);
  if (found.length < 2 && found[0]?.motion.when !== "run" && found[0]?.motion.when !== "sprint") return null;
  const names = [...new Set(found.flatMap(({ cycle }) => cycle.map((c) => c.name)))];
  const slides = names.map((name) => definition.instanceParams.find((p) => p.name === name)?.kind === "length");
  let first: readonly CycleParam[] | null = null;
  const paces = found.map(({ motion, strideMm, speed, cycle }): Pace => {
    const params = names.map((name) => cycle.find((c) => c.name === name) ?? still(name, ownValue(definition, name)));
    const offset = first ? inStep(first, params, slides) : 0;
    first ??= params;
    return { params, means: params.map(({ at }) => at.reduce((sum, v) => sum + v, 0) / at.length), strideMm, speed, offset, flies: FLIES.has(motion.when) };
  });
  return { names, slides, paces };
}

const settled = (v: number, to: number, near: number) => (Math.abs(v - to) < near ? to : v);
const still = (name: string, value: number): CycleParam => ({ name, at: [value], min: value, max: value });

/** How far round `other` is when `first` is at its start, so both have the same foot down: where their turns are most alike. */
function inStep(first: readonly CycleParam[], other: readonly CycleParam[], slides: readonly boolean[]): number {
  /** How far from its middle a turn is at each of so many places round. */
  const swings = ({ at, min, max }: CycleParam, places: number) => {
    const middle = at.reduce((sum, v) => sum + v, 0) / at.length;
    return Array.from({ length: places }, (_, i) => around(at, i / places, min, max) - middle);
  };
  const pairs = first.flatMap((a, k) => {
    const b = other[k];
    return b && !slides[k] && a.at.length > 1 && b.at.length > 1 ? [[swings(a, MATCHES / EVERY), swings(b, MATCHES)] as const] : [];
  });
  let [best, most] = [0, -Infinity];
  for (let k = 0; k < MATCHES; k++) {
    let alike = 0;
    for (const [a, b] of pairs) for (const [i, v] of a.entries()) alike += v * (b[(i * EVERY + k) % MATCHES] ?? 0);
    if (alike > most) [best, most] = [k / MATCHES, alike];
  }
  return best;
}
