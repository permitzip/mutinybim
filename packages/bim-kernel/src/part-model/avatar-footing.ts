import type { Steps } from "../steps";
import type { ResolvedBody } from "./resolve";

/** Points of a part that go with one of its bodies, as drawn (every joint at 0), in the part's frame: x, y, z of each, millimetres. */
export interface BodyPoints {
  readonly body: string;
  readonly positions: ArrayLike<number>;
}

/** Where one thing touches the ground: an oval around the points down there. */
export interface GroundTouch {
  readonly x: number;
  readonly y: number;
  /** Half of it along its longer way and across it. */
  readonly long: number;
  readonly wide: number;
  /** Which way the longer one goes, radians from +x to +y. */
  readonly turn: number;
  /** 1 on the ground, 0 at `CLOSE` over it. */
  readonly firm: number;
}

/** Ways a body's own down can come to point, x, y, z of each: all the way round from front to back, as a wheel rolls, and a little to each side. */
const DOWNWARD = Float64Array.from([-0.35, 0, 0.35].flatMap((side) => Array.from({ length: 36 }, (_, i) => {
  const pitch = (i * 10 * Math.PI) / 180;
  return [Math.sin(pitch) * Math.cos(side), Math.sin(side), -Math.cos(pitch) * Math.cos(side)];
}).flat()));
/** What starts higher than this share of the part never comes to stand on the ground. */
const LOW = 0.4;
/** A figure is moved no further than this, millimetres, so a hop stays a hop. */
const MOST = 80;
export interface Settling {
  /** The furthest it is moved up or down, millimetres. Absent: 80, so a hop drawn into a walk stays one. */
  readonly mostMm: number;
  /** The share of the way down that it is moved. 0 leaves both feet of a run off the ground. */
  readonly falls: number;
}
/** Which way is up in the part's own frame, one long: another way than +z where all of it leans. */
export type Upright = readonly [x: number, y: number, z: number];
const STRAIGHT: Upright = [0, 0, 1];
/** Higher over the ground than this, millimetres, nothing touches it. */
const CLOSE = 15;
/** What touches it shades the ground under all of it that is lower than this, millimetres: the round of a boot, not only its sole. */
const LOW_OVER = 40;
/** This many points are looked at in one step. */
const AT_ONCE = 2000;

/** Where the lowest of these points touch the ground, or null: x and y along it, and how far over it. Points on the rim of what they stand for. */
export function groundTouch(points: Iterable<readonly [x: number, y: number, above: number]>): GroundTouch | null {
  let [sum, x1, y1, xx, xy, yy, firm] = [0, 0, 0, 0, 0, 0, 0];
  for (const [x, y, above] of points) {
    const near = Math.min(1, 1 - above / LOW_OVER);
    if (near <= 0) continue;
    firm = Math.max(firm, Math.min(1, 1 - above / CLOSE));
    sum += near;
    x1 += near * x;
    y1 += near * y;
    xx += near * x * x;
    xy += near * x * y;
    yy += near * y * y;
  }
  if (firm === 0) return null;
  const [x, y] = [x1 / sum, y1 / sum];
  const [a, b, c] = [xx / sum - x * x, xy / sum - x * y, yy / sum - y * y];
  const [mean, apart] = [(a + c) / 2, Math.hypot((a - c) / 2, b)];
  return { x, y, long: Math.sqrt(Math.max(0, mean + apart)), wide: Math.sqrt(Math.max(0, mean - apart)), turn: Math.atan2(2 * b, a - c) / 2, firm };
}

/**
 * Keeps whatever a part stands on at the height it was drawn at, however its
 * joints turn: the lower foot of a walk, a paw, a wheel. It knows no foot, only
 * which points of each body can come to be the lowest. A pose costs a few
 * products for each of them.
 */
export class AvatarFooting {
  private constructor(private readonly soles: ReadonlyMap<string, Float64Array>, private readonly base: number) {}

  /** Look for what it can stand on: one pass over the points, once for a type, in small steps. */
  static *steps(parts: readonly BodyPoints[]): Steps<AvatarFooting> {
    const lows = new Map<string, number>();
    let [base, top] = [Infinity, -Infinity];
    for (const { body, positions } of parts) {
      let low = lows.get(body) ?? Infinity;
      for (let i = 2; i < positions.length; i += 3) {
        const z = positions[i] ?? 0;
        if (z < low) low = z;
        if (z > top) top = z;
      }
      lows.set(body, low);
      base = Math.min(base, low);
    }
    const found = new Map<string, { readonly most: Float64Array; readonly at: Float64Array }>();
    const ways = DOWNWARD.length / 3;
    let looked = 0;
    for (const { body, positions } of parts) {
      if ((lows.get(body) ?? Infinity) > base + (top - base) * LOW) continue;
      const one = found.get(body) ?? { most: new Float64Array(ways).fill(-Infinity), at: new Float64Array(ways * 3) };
      found.set(body, one);
      for (let i = 0; i + 2 < positions.length; i += 3) {
        const x = positions[i] ?? 0, y = positions[i + 1] ?? 0, z = positions[i + 2] ?? 0;
        for (let k = 0; k < ways; k++) {
          const far = x * (DOWNWARD[k * 3] ?? 0) + y * (DOWNWARD[k * 3 + 1] ?? 0) + z * (DOWNWARD[k * 3 + 2] ?? 0);
          if (far <= (one.most[k] ?? 0)) continue;
          one.most[k] = far;
          one.at[k * 3] = x;
          one.at[k * 3 + 1] = y;
          one.at[k * 3 + 2] = z;
        }
        if (++looked % AT_ONCE === 0) yield;
      }
    }
    const soles = new Map<string, Float64Array>();
    for (const [body, { at }] of found) {
      const points = new Map<string, readonly number[]>();
      for (let k = 0; k < at.length; k += 3) {
        const point = Array.from(at.subarray(k, k + 3));
        points.set(point.join(), point);
      }
      soles.set(body, Float64Array.from([...points.values()].flat()));
    }
    return new AvatarFooting(soles, base);
  }

  /** The bodies that reach this near the ground as drawn, millimetres. */
  within(mm: number): string[] {
    return [...this.soles].filter(([, points]) => points.some((v, i) => i % 3 === 2 && v < this.base + mm)).map(([body]) => body);
  }

  /** How far to move the whole part up, millimetres, less than zero for down, so its lowest point is where it was drawn. */
  lift(posed: readonly Pick<ResolvedBody, "id" | "transform">[], { mostMm, falls }: Settling = { mostMm: MOST, falls: 1 }, [ux, uy, uz]: Upright = STRAIGHT): number {
    let lowest = Infinity;
    for (const { id, transform: m } of posed) {
      const points = this.soles.get(id);
      if (!points) continue;
      const up = (k: number) => ux * (m[k] ?? 0) + uy * (m[k + 1] ?? 0) + uz * (m[k + 2] ?? 0);
      const [a, b, c, d] = [up(0), up(4), up(8), up(12)];
      for (let i = 0; i + 2 < points.length; i += 3) {
        lowest = Math.min(lowest, a * (points[i] ?? 0) + b * (points[i + 1] ?? 0) + c * (points[i + 2] ?? 0) + d);
      }
    }
    if (lowest === Infinity) return 0;
    const by = Math.min(mostMm, Math.max(-mostMm, this.base - lowest));
    return by < 0 ? by * falls : by;
  }

  /** Where each body touches the ground once the part is moved up by `lift`, in its own frame, millimetres. One that is off the ground has none. */
  touches(posed: readonly Pick<ResolvedBody, "id" | "transform">[], lift: number, upright: Upright = STRAIGHT): GroundTouch[] {
    const out: GroundTouch[] = [];
    for (const { id, transform } of posed) {
      const points = this.soles.get(id);
      const touch = points && groundTouch(placed(points, transform, lift - this.base, upright));
      if (touch) out.push(touch);
    }
    return out;
  }
}

function* placed(points: Float64Array, m: ResolvedBody["transform"], up: number, [ux, uy, uz]: Upright): Generator<readonly [x: number, y: number, z: number]> {
  for (let i = 0; i + 2 < points.length; i += 3) {
    const x = points[i] ?? 0, y = points[i + 1] ?? 0, z = points[i + 2] ?? 0;
    const row = (k: number) => (m[k] ?? 0) * x + (m[k + 4] ?? 0) * y + (m[k + 8] ?? 0) * z + (m[k + 12] ?? 0);
    const [px, py, pz] = [row(0), row(1), row(2)];
    yield [px, py, ux * px + uy * py + uz * pz + up];
  }
}
