// SPDX-License-Identifier: Apache-2.0
import { elementValueSource, type BimElement } from "@permitzip/bim-kernel";
import { wallCornerReach } from "./wall-corner";
import { framingSetsOfWall, wallFramingOf } from "./wall-framing-from-model";
import { framingSetsByWall } from "../wall-material";

type Elements = Readonly<Record<string, BimElement>>;

/** What floor and roof framing may touch in the walls near it. */
export interface WallContact {
  /** Whether this wall's own framing is worked out in full: its studs and plates are then checked, not the wall's solid. */
  readonly framed: (wallId: string) => boolean;
  /** Listed walls, the walls that make square corners with them, and the framing of both: what a seat cut sits down over. */
  readonly bearings: ReadonlySet<string>;
}

export function wallContactOf(elements: Elements, supports: readonly string[]): WallContact {
  const byWall = framingSetsByWall(elements);
  const walls = new Set<string>();
  for (const id of supports) {
    const wall = elements[id];
    if (wall?.kind !== "wall") continue;
    walls.add(id);
    for (const met of wallCornerReach(elements, wall).met) walls.add(met);
  }
  return {
    framed: (wallId) => {
      const [set, second] = byWall.get(wallId) ?? [];
      return set !== undefined && !second && wallFramingOf(elements, set)?.complete === true;
    },
    bearings: new Set([...walls, ...[...walls].flatMap((id) => (byWall.get(id) ?? []).map((s) => s.id))]),
  };
}

/** What to do about a girder, a post or a rafter that runs into a framed wall's studs or plates. */
export const FRAMED_WALL_HINT = "open the wall's studs and plates for it (post or stud pack under it, tie across the plates), or stop it short";

/** Where architecture keeps a fire rating: hours as a number, or a time as text. */
const RATING_KEYS = ["arch.fire_resistance", "arch.fire_rating"] as const;
/** What people write for "not rated", the whole of it: "0.5 HR" and "NR per schedule" are not that. */
const NOT_RATED = /^(?:-|nr|n\/a|na|none|no|(?:un|non[- ]?|not )rated|0+(?:\.0+)?(?:\s*(?:min(?:utes?)?|h(?:rs?|ours?)?))?)$/i;
/**
 * The fire rating a wall or a floor states, in words, or null when it states none. Its own value first,
 * then its type's. Text that reads as no time ("see A-601") is still a stated rating: it is never taken for none.
 */
export function statedRating(elements: Elements, host: BimElement): string | null {
  for (const key of RATING_KEYS) {
    const { value } = elementValueSource(elements, host, key);
    if (typeof value === "number") { if (Number.isFinite(value) && value > 0) return `${value} hour`; continue; }
    const text = typeof value === "string" ? value.trim() : "";
    if (text && !NOT_RATED.test(text)) return text;
  }
  return null;
}
export const isRatedWall = (elements: Elements, wall: BimElement): boolean => wall.kind === "wall" && statedRating(elements, wall) !== null;
/** The one framing set that stands in this wall, worked out in full and still as it was saved. Its studs and plates then speak for the wall's solid. */
export function standingFramingOf(elements: Elements, wallId: string): BimElement | null {
  const [set, second] = framingSetsOfWall(elements, wallId);
  const read = set && !second ? wallFramingOf(elements, set) : null;
  return set && read?.complete === true && !read.stale ? set : null;
}
