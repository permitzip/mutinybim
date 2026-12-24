import type { RunPoint } from "../routing/types";
import { walkDistanceMm } from "./place";
import type { WalkHappening } from "./word-point";
import { DEFAULT_WALK_WITHIN_MM, type WalkWhen } from "./words";

/** Once near, two people have parted when they are this much farther off, so a step back and forth isn't a second meeting. */
const PARTED_MM = 300;

type NearWord = Extract<WalkWhen, { readonly kind: "near" }>;

interface Asked {
  readonly withinMm: number;
  readonly sees: boolean;
  met: boolean;
}
interface Pair {
  readonly role: string;
  readonly other: string;
  readonly person: boolean;
  readonly widestMm: number;
  readonly asked: readonly Asked[];
}

/**
 * Who a game waits to see come near whom. Only the pairs its rules name are
 * looked at, each once a step however many rules ask: far apart, that is one
 * distance. Whether someone is seen is asked only once they are near enough.
 */
export class WalkNearWatch {
  private readonly pairs: readonly Pair[];

  /** `people`: the roles people can play, whom a word that names nobody means. */
  constructor(words: readonly NearWord[], people: readonly string[]) {
    const found = new Map<string, { role: string; other: string; asked: Map<string, Asked> }>();
    for (const { role, other, withinMm = DEFAULT_WALK_WITHIN_MM, sees = false } of words) {
      for (const who of role === undefined ? people : [role]) {
        if (who === other) continue;
        const key = `${who} ${other}`;
        const pair = found.get(key) ?? { role: who, other, asked: new Map<string, Asked>() };
        found.set(key, pair);
        pair.asked.set(`${withinMm} ${sees}`, { withinMm, sees, met: false });
      }
    }
    this.pairs = [...found.values()].map(({ role, other, asked }) => ({ role, other, person: people.includes(role), asked: [...asked.values()], widestMm: Math.max(...[...asked.values()].map((a) => a.withinMm)) + PARTED_MM }));
  }

  any(): boolean {
    return this.pairs.length > 0;
  }

  /** `sees`: whether the first notices the second now. */
  check(at: (role: string) => RunPoint | null, sees: (who: string, whom: string) => boolean, tell: (event: WalkHappening) => void): void {
    for (const { role, other, person, widestMm, asked } of this.pairs) {
      const [a, b] = [at(role), at(other)];
      const mm = a && b ? walkDistanceMm(a, b) : Infinity;
      let seen: boolean | null = null;
      for (const ask of asked) {
        const near = mm <= widestMm && mm <= ask.withinMm + (ask.met ? PARTED_MM : 0);
        const is = near && (!ask.sees || (seen ??= sees(other, role)));
        if (is && !ask.met) tell({ kind: "near", role, other, person, withinMm: ask.withinMm, sees: ask.sees });
        ask.met = is;
      }
    }
  }
}
