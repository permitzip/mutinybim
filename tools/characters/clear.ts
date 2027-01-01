/**
 * Keeps a figure's arms out of what it wears. Movements are recorded from
 * people with no tool belt and no vest, so on a figure that has them the hands
 * swing through. Each position of each movement is tried on the figure's own
 * surface, and an arm that cuts in goes out to the side by as little as
 * clears it. It is worked out once, here, so a walk costs nothing more.
 */
import type { SkinFile, SkinFileMove } from "@permitzip/bim-kernel";
import { figureOf } from "../../packages/bim-script/src/skin-rig";

/** A turn by rows. */
export type Turn = readonly [number, number, number, number, number, number, number, number, number];
export type Point = readonly [x: number, y: number, z: number];
export interface Placed { readonly turn: Turn; readonly at: Point }
interface Cloud { readonly bone: number; readonly points: Float32Array }

/** What an arm may not go into, and what of an arm is looked at: a sleeve rests on the chest, so upper arms aren't. */
export interface Limbs {
  readonly trunk: RegExp;
  /** For each side the bone that takes the arm out, and those that must stay clear. x is forward and y to the left, so the left arm goes out by a turn about +x. */
  readonly arms: readonly { readonly out: 1 | -1; readonly upper: string; readonly lower: RegExp }[];
}

/** Millimetres. The figure is cut into rows and columns this wide to see how far out it goes in each. */
const CELL = 18;
const HALF = 40, LOW = 200, HIGH = 1900, ROWS = Math.ceil((HIGH - LOW) / CELL);
/** An arm is kept this far off, mm, tried this many degrees at a time, and never lifted further than `MOST`. */
const GAP = 8, TRY = 2, MOST = 34;
/** Lifted by more than this, degrees, turning it out as well is tried: that clears a fist held before the chest. */
const EASY = 14;
const TURNS = [6, 12, 18, 24, -6, -12] as const;
/** Strides are drawn out by up to this much (bim-kernel avatar-paces.ts), and the arms swing further with them. */
const DRAWN = 1.22;
/** One point in each cube this wide, mm, is enough. */
const THIN = 9;

const NONE: Turn = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function turnOf(x: number, y: number, z: number): Turn {
  const deg = Math.hypot(x, y, z);
  if (deg < 1e-9) return NONE;
  const [a, b, c] = [x / deg, y / deg, z / deg], rad = (deg * Math.PI) / 180, s = Math.sin(rad), k = 1 - Math.cos(rad);
  return [1 - k * (b * b + c * c), k * a * b - s * c, k * a * c + s * b, k * a * b + s * c, 1 - k * (a * a + c * c), k * b * c - s * a, k * a * c - s * b, k * b * c + s * a, 1 - k * (a * a + b * b)];
}
const row = (m: Turn, i: 0 | 3 | 6, x: number, y: number, z: number) => m[i] * x + m[i + 1 as 1] * y + m[i + 2 as 2] * z;
const turned = (m: Turn, [x, y, z]: Point): Point => [row(m, 0, x, y, z), row(m, 3, x, y, z), row(m, 6, x, y, z)];
function times(a: Turn, b: Turn): Turn {
  const [p, q, r] = [turned(a, [b[0], b[3], b[6]]), turned(a, [b[1], b[4], b[7]]), turned(a, [b[2], b[5], b[8]])];
  return [p[0], q[0], r[0], p[1], q[1], r[1], p[2], q[2], r[2]];
}
/** A turn as its axis times its degrees, the way round that is nearest `before`. */
function axisOf(m: Turn, before: Point): Point {
  const cos = Math.min(1, Math.max(-1, (m[0] + m[4] + m[8] - 1) / 2)), rad = Math.acos(cos), sin = Math.sin(rad);
  if (rad < 1e-6) return [0, 0, 0];
  const deg = (rad * 180) / Math.PI;
  // Half a turn has no sine to divide by. No arm goes that far beside its shoulder.
  if (sin < 1e-6) throw new Error("an arm turned right round");
  const axis: Point = [(m[7] - m[5]) / (2 * sin), (m[2] - m[6]) / (2 * sin), (m[3] - m[1]) / (2 * sin)];
  const said = [deg, deg - 360].map((d): Point => [axis[0] * d, axis[1] * d, axis[2] * d]);
  const far = (p: Point) => Math.hypot(p[0] - before[0], p[1] - before[1], p[2] - before[2]);
  const [a, b] = said;
  return a && b && far(b) < far(a) ? b : a ?? [0, 0, 0];
}

/** Where each bone is, for these turns beside the bone each hangs from. */
export function bonesAt({ bones }: SkinFile["info"], turns: ReadonlyMap<number, Turn>, center: number, shift: Point): Placed[] {
  const out: Placed[] = [];
  for (const [i, { parent, at }] of bones.entries()) {
    const up = out[parent], from = bones[parent]?.at;
    const beside = up && from ? turned(up.turn, [at[0] - from[0], at[1] - from[1], at[2] - from[2]]) : at;
    const by: Point = i === center ? shift : [0, 0, 0], own = turns.get(i) ?? NONE;
    out.push({ turn: up ? times(up.turn, own) : own, at: [(up?.at[0] ?? 0) + beside[0] + by[0], (up?.at[1] ?? 0) + beside[1] + by[1], (up?.at[2] ?? 0) + beside[2] + by[2]] });
  }
  return out;
}

class Body {
  private readonly trunk: readonly Cloud[];
  private readonly lower: readonly (readonly Cloud[])[];
  /** How far left, right, forward and back the trunk and all on it goes in each row, by column. */
  private readonly left = new Float32Array(2 * HALF * ROWS);
  private readonly right = new Float32Array(2 * HALF * ROWS);
  private readonly front = new Float32Array(2 * HALF * ROWS);
  private readonly back = new Float32Array(2 * HALF * ROWS);

  constructor(private readonly file: SkinFile, private readonly limbs: Limbs) {
    const { positions, indices, boneIndex, boneWeight, info: { bones } } = file;
    const follows = (i: number) => { let best = 0; for (let k = 1; k < 4; k++) if ((boneWeight[i * 4 + k] ?? 0) > (boneWeight[i * 4 + best] ?? 0)) best = k; return boneIndex[i * 4 + best] ?? 0; };
    const found = new Map<number, Map<string, Point>>();
    const corner = (i: number): Point => [positions[i * 3] ?? 0, positions[i * 3 + 1] ?? 0, positions[i * 3 + 2] ?? 0];
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const [a, b, c] = [indices[t] ?? 0, indices[t + 1] ?? 0, indices[t + 2] ?? 0], bone = follows(a);
      const name = bones[bone]?.name ?? "";
      if (!limbs.trunk.test(name) && !limbs.arms.some((arm) => arm.lower.test(name))) continue;
      const into = found.get(bone) ?? new Map<string, Point>();
      found.set(bone, into);
      const [p, q, r] = [corner(a), corner(b), corner(c)];
      const long = Math.max(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), Math.hypot(q[0] - r[0], q[1] - r[1], q[2] - r[2]), Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2]));
      const n = Math.max(1, Math.ceil(long / (CELL * 0.8)));
      for (let i = 0; i <= n; i++) for (let k = 0; k <= n - i; k++) {
        const [u, v] = [i / n, k / n], at = ([0, 1, 2] as const).map((x) => p[x] + (q[x] - p[x]) * u + (r[x] - p[x]) * v) as [number, number, number];
        into.set(at.map((x) => Math.round(x / THIN)).join(), at);
      }
    }
    const those = (test: RegExp): Cloud[] => [...found].flatMap(([bone, at]) => (test.test(bones[bone]?.name ?? "") ? [{ bone, points: Float32Array.from([...at.values()].flat()) }] : []));
    this.trunk = those(limbs.trunk);
    this.lower = limbs.arms.map((arm) => those(arm.lower));
  }

  pose(turns: ReadonlyMap<number, Turn>, center: number, shift: Point): Placed[] {
    return bonesAt(this.file.info, turns, center, shift);
  }

  private each(clouds: readonly Cloud[], pose: readonly Placed[], on: (x: number, y: number, row: number) => void): void {
    for (const { bone, points } of clouds) {
      const placed = pose[bone], rest = this.file.info.bones[bone]?.at;
      if (!placed || !rest) continue;
      for (let i = 0; i + 2 < points.length; i += 3) {
        const [x, y, z] = [(points[i] ?? 0) - rest[0], (points[i + 1] ?? 0) - rest[1], (points[i + 2] ?? 0) - rest[2]];
        const { turn, at } = placed, X = row(turn, 0, x, y, z) + at[0], Y = row(turn, 3, x, y, z) + at[1], up = Math.floor((row(turn, 6, x, y, z) + at[2] - LOW) / CELL);
        if (up >= 0 && up < ROWS && Math.abs(X) < HALF * CELL && Math.abs(Y) < HALF * CELL) on(X, Y, up * 2 * HALF);
      }
    }
  }

  /** Take in where the trunk and all on it is now. */
  stand(pose: readonly Placed[]): void {
    const { left, right, front, back } = this;
    for (const f of [left, right, front, back]) f.fill(-1e4);
    this.each(this.trunk, pose, (x, y, r) => {
      const along = r + Math.floor(x / CELL) + HALF, across = r + Math.floor(y / CELL) + HALF;
      left[along] = Math.max(left[along] ?? 0, y);
      right[along] = Math.max(right[along] ?? 0, -y);
      front[across] = Math.max(front[across] ?? 0, x);
      back[across] = Math.max(back[across] ?? 0, -x);
    });
  }

  /** How deep this arm is in it, the shortest way out, mm. Less than zero: how far off it is, where they are side by side. */
  into(arm: number, pose: readonly Placed[]): number {
    const out = this.limbs.arms[arm]?.out ?? 1, side = out > 0 ? this.left : this.right;
    let most = -1e4;
    this.each(this.lower[arm] ?? [], pose, (x, y, r) => {
      const along = r + Math.floor(x / CELL) + HALF, across = r + Math.floor(y / CELL) + HALF;
      most = Math.max(most, Math.min((side[along] ?? 0) - out * y, (this.front[across] ?? 0) - x, (this.back[across] ?? 0) + x));
    });
    return most;
  }
}

/** The turns and the place of the middle at one position, as the app draws it: by the joints it makes of the bones, each swinging `by` as far about its middle. */
export type Drawn = (move: number, position: number, by: number) => { readonly turns: Map<number, Turn>; readonly shift: Point };
export function drawnBy(info: SkinFile["info"]): Drawn {
  const moves = info.moves ?? [], { joints, bodies, poses } = figureOf(info, moves);
  const boneOf = new Map(Object.entries(bodies).map(([name, id]) => [id, info.bones.findIndex((b) => b.name === name)]));
  // A bone's joints are one on another, the last of them its body.
  const chains = [...boneOf].map(([id, bone]) => {
    const chain: (typeof joints)[number][] = [];
    for (let joint = joints.find((v) => v.id === id); joint; joint = boneOf.has(joint.from) ? undefined : joints.find((v) => v.id === joint?.from)) chain.unshift(joint);
    return { bone, chain };
  });
  const middles = poses.map((list) => new Map(joints.map(({ param }) => [param, list.reduce((sum, p) => sum + (p[param] ?? 0), 0) / list.length])));
  return (move, position, by) => {
    const values = poses[move]?.[position] ?? {}, middle = middles[move];
    const shift: [number, number, number] = [0, 0, 0], turns = new Map<number, Turn>();
    for (const { bone, chain } of chains) {
      let turn = NONE;
      for (const { kind, along, param } of chain) {
        const v = values[param] ?? 0, axis = { x: 0, y: 1, z: 2 }[along], m = middle?.get(param) ?? 0;
        if (kind === "prismatic") { shift[axis] = v; continue; }
        const deg = m + (v - m) * by;
        turn = times(turn, turnOf(axis === 0 ? deg : 0, axis === 1 ? deg : 0, axis === 2 ? deg : 0));
      }
      turns.set(bone, turn);
    }
    return { turns, shift };
  };
}

/** How deep the deeper arm goes into what the figure wears in each movement, its strides as they are and drawn out, mm. */
export function armDepths(file: SkinFile, limbs: Limbs): Record<string, number> {
  const body = new Body(file, limbs), drawn = drawnBy(file.info);
  return Object.fromEntries((file.info.moves ?? []).map((move, m) => [move.name, Math.max(0, ...Array.from({ length: move.shift.length / 3 }, (_, i) => swings(move).map((by) => {
    const { turns, shift } = drawn(m, i, by), pose = body.pose(turns, move.center, shift);
    body.stand(pose);
    return Math.max(...limbs.arms.map((_, arm) => body.into(arm, pose)));
  })).flat())]));
}
/** One that covers ground is drawn out as its wearer hurries. */
const swings = (move: SkinFileMove) => (move.travelMm > 0 ? [1, DRAWN] : [1]);

/** The figure's movements with its arms clear of it in all but `not`, where its hands belong on its thighs. */
export function armsClear(file: SkinFile, limbs: Limbs, not: ReadonlySet<string>): SkinFileMove[] {
  const { bones, moves = [] } = file.info;
  const body = new Body(file, limbs), drawn = drawnBy(file.info);
  const uppers = limbs.arms.map(({ upper }) => {
    const place = bones.findIndex((b) => b.name === upper);
    if (place < 0) throw new Error(`The figure has no bone ${upper}.`);
    return place;
  });
  return moves.map((move, m) => {
    if (not.has(move.name)) return move;
    const count = move.shift.length / 3;
    const out = limbs.arms.map(({ out: way }, arm) => {
      const upper = uppers[arm] ?? 0;
      const taken = (lift: number, turn: number, own: Turn) => times(turnOf(lift * way, 0, 0), times(turnOf(0, 0, turn * way), own));
      const need = Array.from({ length: count }, (_, i) => swings(move).map((by): readonly [lift: number, turn: number] => {
        const { turns, shift } = drawn(m, i, by), own = turns.get(upper) ?? NONE;
        body.stand(body.pose(turns, move.center, shift));
        /** Degrees up that clear it, with it turned out by `turn` as well, and how deep it is still. */
        const lifted = (turn: number): readonly [lift: number, deep: number] => {
          const deepAt = (lift: number) => body.into(arm, body.pose(new Map(turns).set(upper, taken(lift, turn, own)), move.center, shift)) + GAP;
          let before = deepAt(0), least: readonly [number, number] = [0, before];
          for (let lift = TRY; before > 0 && lift <= MOST; lift += TRY) {
            const deep = deepAt(lift);
            if (deep <= 0) return [lift - (TRY * deep) / Math.min(-1e-6, deep - before), 0];
            if (deep < least[1]) least = [lift, deep];
            before = deep;
          }
          return [least[0], Math.max(0, least[1])];
        };
        let best: readonly [lift: number, deep: number, turn: number] = [...lifted(0), 0];
        const cost = ([lift, deep, turn]: typeof best) => lift + deep * 4 + Math.abs(turn);
        if (best[0] > EASY || best[1] > 0) for (const turn of TURNS) {
          const other = [...lifted(turn), turn] as const;
          if (cost(other) < cost(best)) best = other;
        }
        return [best[0], best[2]];
      }).reduce((a, b) => [Math.max(a[0], b[0]), Math.abs(b[1]) > Math.abs(a[1]) ? b[1] : a[1]] as const));
      const [lifts, turns] = [eased(need.map((n) => n[0])), eased(need.map((n) => n[1]))];
      return { upper, at: (i: number, own: Turn) => taken(lifts[i] ?? 0, turns[i] ?? 0, own) };
    });
    const missing = uppers.filter((bone) => !move.turns.some((t) => t.bone === bone)).map((bone) => ({ bone, by: new Array<number>(count * 3).fill(0) }));
    return {
      ...move,
      turns: [...move.turns, ...missing].map(({ bone, by }) => {
        const arm = out.find((o) => o.upper === bone);
        if (!arm) return { bone, by };
        let before: Point = [by[0] ?? 0, by[1] ?? 0, by[2] ?? 0];
        return { bone, by: Array.from({ length: count }, (_, i) => (before = axisOf(arm.at(i, turnOf(by[i * 3] ?? 0, by[i * 3 + 1] ?? 0, by[i * 3 + 2] ?? 0)), before))).flat().map((v) => Math.round(v * 100) / 100) };
      }),
    };
  });
}

/** Clear between two positions too, and out and back without a jerk. */
function eased(of: readonly number[]): number[] {
  const n = of.length, near = (list: readonly number[], i: number) => list[(i + n) % n] ?? 0;
  const wide = of.map((_, i) => [near(of, i - 1), near(of, i), near(of, i + 1)].reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)));
  return wide.map((_, i) => (near(wide, i - 1) + 2 * near(wide, i) + near(wide, i + 1)) / 4);
}
