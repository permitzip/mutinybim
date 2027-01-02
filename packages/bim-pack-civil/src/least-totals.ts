import type { Slab } from "@permitzip/bim-kernel";
import { highestOf, lowestOf, oncePer, PAD_SHARE, type Reached, type SlabLink } from "./building-floors";
import { tally, within, type Effort } from "./effort";

// The least area a building can have while damaged records hide which of its slabs are floors, pads or roof decks.

const SQMM_PER_SQFT = 304.8 * 304.8;
/** What a slab adds to the floors and to the pads, sq ft. */
export type Sizes = readonly [floors: number, pads: number];
/** What damaged rooms have to add past their least area to show slabs in use, sq ft: first one of several, then a place for each room. */
export type RoomSizes = readonly number[];
/** The same for damaged slabs, to reach the slabs they make a roof deck or a pad. */
type LostSizes = RoomSizes;
const NO_ROOMS: RoomSizes = [];
const mostOf = (a: RoomSizes, b: RoomSizes): RoomSizes => b.length === 0 ? a : a.length === 0 ? b : Array.from({ length: Math.max(a.length, b.length) }, (_, i) => Math.max(a[i] ?? 0, b[i] ?? 0));
/**
 * A sum of those, whether any slab adds something else than now, and what the damaged rooms have to add for it.
 * `as` has two bits for each slab: counted as a floor, or as a pad. `isTied` tells that other slabs give the same sum. `lost` is what the damaged slabs have to add.
 */
type Sum = readonly [floors: number, pads: number, isChanged: boolean, rooms: RoomSizes, as: bigint, isTied: boolean, lost: LostSizes];
const NO_SLABS: Sum = [0, 0, false, NO_ROOMS, 0n, false, NO_ROOMS];
/** Sums closer than this are the same, but for the order they are added in, sq ft. */
const SAME_SQFT = 1e-7;
type Sums = ReadonlyMap<string, Sum>;
const NOTHING: Sizes = [0, 0];

/** A slab no larger than this isn't counted as a floor. A pad of any size is counted. */
export const MIN_FLOOR_SQFT = 1;
/** True when these floors give the building's area. Without one, its rooms do. */
export const isAnyFloor = (floorsSqFt: number): boolean => floorsSqFt > MIN_FLOOR_SQFT / 2;

/** How many steps the search takes, unless it is given fewer. More would take too long. */
const MAX_STEPS = 50_000;
const MAX_HOST_TRIES = 4_096;

interface HostedPad {
  readonly areaSqFt: number;
  readonly hosts: readonly Slab[];
}
/**
 * The most floor area that goes when pads like these aren't floors. Each needs one of its damaged slabs, which is then a floor
 * at least four times its size, as both are measured. So they only take area away if they are more than that together, and each slab counts once.
 */
function mostPadsOver(pads: readonly HostedPad[], leastOf: (host: Slab) => number): number {
  const padsOf = new Map<Slab, Set<HostedPad>>();
  for (const p of pads) for (const host of p.hosts) {
    tally(20);
    padsOf.set(host, (padsOf.get(host) ?? new Set()).add(p));
  }
  const all = [...padsOf].map(([host, own]) => ({ leastSqFt: leastOf(host), pads: [...own], has: own }));
  // A slab that serves no pad another one doesn't, and surely isn't larger, takes nothing more away.
  const hosts = all.filter((a, i) => { tally(2 * all.length); return !all.some((b, j) => i !== j && b.leastSqFt >= a.leastSqFt && a.pads.every((p) => { tally(4); return b.has.has(p); }) && (j < i || b.leastSqFt > a.leastSqFt || b.pads.length > a.pads.length)); });
  /** What goes when a slab of just the size that `largest` needs takes every pad it can, but for those that went before. */
  const over = ({ leastSqFt, pads: own }: (typeof hosts)[number], largest: HostedPad, gone: ReadonlySet<HostedPad>): { readonly taken: readonly HostedPad[]; readonly sqFt: number } => {
    tally(4 * own.length);
    // Four pads of exactly a quarter each take away what they add, so then the order of the sum decides.
    const taken = own.filter((p) => p.areaSqFt <= largest.areaSqFt && !gone.has(p));
    return { taken, sqFt: taken.reduce((sum, p) => sum + p.areaSqFt, 0) - Math.max(0, largest.areaSqFt / PAD_SHARE - SAME_SQFT - leastSqFt) };
  };
  let tries = 0;
  const search = (at: number, gone: ReadonlySet<HostedPad>): number => {
    const host = hosts[at];
    if (!host || ++tries > MAX_HOST_TRIES) return 0;
    tally(10 * host.pads.length);
    const tried = new Set<number>(), sizes = host.pads.filter(({ areaSqFt }) => !tried.has(areaSqFt) && tried.add(areaSqFt));
    return Math.max(search(at + 1, gone), highestOf(sizes.map((largest) => {
      const { taken, sqFt } = over(host, largest, gone);
      if (!(sqFt > 0)) return 0;
      tally(20 * (gone.size + taken.length));
      return sqFt + search(at + 1, new Set([...gone, ...taken]));
    })));
  };
  const most = search(0, new Set());
  // Too many to try: each slab on its own can't take more than this, nor all of them more than every pad.
  return tries <= MAX_HOST_TRIES ? most : Math.min(pads.reduce((sum, p) => sum + p.areaSqFt, 0), hosts.reduce((sum, host) => sum + Math.max(0, highestOf(host.pads.map((largest) => over(host, largest, new Set()).sqFt))), 0));
}

export interface Sorting {
  /** What the search may take. Past that the total is a lower one. */
  readonly effort: Effort;
  readonly maxSteps?: number;
  readonly links: readonly SlabLink[];
  /** True for a slab that is in use whatever was lost. */
  readonly isUsed: (slab: Slab) => boolean;
  /** What a slab adds now, and what it would add as a floor and as a pad. */
  readonly sizesOf: (slab: Slab) => { readonly now: Sizes; readonly asFloor: Sizes; readonly asPad: Sizes };
  /** What a damaged room has to add if it is what shows this slab in use. */
  readonly roomOf: (slab: Slab) => RoomSizes;
  /** What all slabs add now, and the total that gives. */
  readonly now: Sizes;
  readonly before: number;
  /** The least a damaged slab adds once repaired, or undefined when it adds nothing here. */
  readonly leastOf: (host: Slab) => number | undefined;
  /** The least that damaged slabs add to every total. */
  readonly lostSqFt: number;
  /** The building and its pads that main gives for these sums, before rounding. `sorted` tells what each slab adds, when that is known. */
  readonly totalOf: (floors: number, pads: number, rooms: RoomSizes, sorted: ReadonlyMap<Slab, Sizes> | undefined) => Sizes;
  /** How main rounds each of those. */
  readonly rounded: (areaSqFt: number) => number;
  /** What two ways must have in common for the one with the smaller sum to give the smaller total. */
  readonly keyOf: (floors: number, pads: number) => string;
  /** How far a total can be under its sum from rounding. */
  readonly roundingSqFt: number;
}

/**
 * The least total, over every choice of the slabs that may be in use. That choice sorts the others as main does: what is over a
 * slab in use is a roof deck, and what it serves is a pad. Parts that don't depend on each other are tried apart.
 */
export function leastTotal({ effort, maxSteps = MAX_STEPS, links, isUsed, sizesOf: sizes, roomOf, now, before, leastOf, lostSqFt, totalOf, rounded, keyOf, roundingSqFt }: Sorting): number {
  const sizesOf = oncePer(sizes);
  const isSettled = ({ isUncovered, mayBeUsed, roof, pad }: SlabLink): boolean => !isUncovered && !mayBeUsed && !roof.may && !(roof.isOpen && roof.needs.length > 0) && pad.hosts.length === 0 && [...roof.needs, ...pad.needs].every(isUsed);
  const open = links.filter((link) => !isSettled(link));
  if (open.length === 0) return before;
  const mayUse = new Set(open.filter((link) => link.mayBeUsed).map(({ slab }) => slab));
  const placeOf = new Map<Slab, number>();
  /** What a damaged slab has to add to its least to be this large, in its own place. */
  const growTo = (slab: Slab, sizeSqFt: number): LostSizes => {
    const moreSqFt = sizeSqFt - (leastOf(slab) ?? Infinity);
    if (!(moreSqFt > 0)) return NO_ROOMS;
    const place = placeOf.get(slab) ?? placeOf.size + 1;
    placeOf.set(slab, place);
    tally(40 * place);
    return Array.from({ length: place + 1 }, (_, at) => (at === place ? moreSqFt : 0));
  };
  const sqFtOf = ({ leastMm2 }: Reached): number => leastMm2 / SQMM_PER_SQFT;
  /** What that is for a slab to be a roof deck over one of these. Only a slab that surely counts has a least. */
  const moreUnder = (over: readonly Reached[]): number => over.length === 0 ? 0 : lowestOf(over.map((o) => { const least = leastOf(o.slab) ?? 0; return least > 0 ? sqFtOf(o) - least : 0; }));
  const growUnder = oncePer(({ roof: { may, over } }: SlabLink): LostSizes => {
    if (!may) return NO_ROOMS;
    tally(20 * over.length);
    const [only, ...others] = over, moreSqFt = moreUnder(over);
    return !only || !(moreSqFt > 0) ? NO_ROOMS : others.length > 0 ? [moreSqFt] : growTo(only.slab, sqFtOf(only));
  });
  // Each of those makes for more sums to try, so they are left out when that takes too long.
  let steps = 0, isCoarse = false, hasGrowth = open.some(({ roof, pad }) => (roof.may && moreUnder(roof.over) > 0) || pad.hosts.some((h) => sqFtOf(h) > (leastOf(h.slab) ?? Infinity)));

  /** The slabs in use so far: true when one is, false when it isn't, undefined when that isn't chosen yet. */
  type Chosen = ReadonlyMap<Slab, boolean>;
  const stateOf = (slab: Slab, chosen: Chosen): boolean | undefined => isUsed(slab) || (mayUse.has(slab) ? chosen.get(slab) : false);
  const isAnyUsed = (needs: readonly Slab[], chosen: Chosen): boolean => needs.some((s) => { tally(4); return stateOf(s, chosen) === true; });
  const isRoofFor = ({ roof }: SlabLink, chosen: Chosen): boolean => roof.isSure || (!roof.isOpen && isAnyUsed(roof.needs, chosen));
  /** The slabs whose use still has to be chosen before this one can be sorted: also its own, if others are in use with it. */
  const waitsFor = (link: SlabLink, chosen: Chosen): readonly Slab[] => {
    tally(20 + 10 * (link.roof.needs.length + link.pad.needs.length));
    const isInUse = stateOf(link.slab, chosen), own = isInUse === undefined && link.usedWith.length > 0 ? [link.slab] : [];
    if (isInUse === true || isRoofFor(link, chosen)) return own;
    return [own, link.roof.needs, link.pad.needs].flatMap((needs) => (isAnyUsed(needs, chosen) ? [] : needs.filter((s) => stateOf(s, chosen) === undefined)));
  };
  const canBeHosted = (link: SlabLink, chosen: Chosen): boolean => link.pad.hosts.length > 0 && stateOf(link.slab, chosen) !== true && !isRoofFor(link, chosen) && !isAnyUsed(link.pad.needs, chosen);

  const bitOf = new Map(open.map(({ slab }, i) => [slab, BigInt(2 * i)]));
  const bitsOf = (slab: Slab, [floors, pads]: Sizes): bigint => ((floors > 0 ? 1n : 0n) | (pads > 0 ? 2n : 0n)) << (bitOf.get(slab) ?? 0n);
  /** What each slab adds in this sum. */
  const sortedAs = (as: bigint): ReadonlyMap<Slab, Sizes> => new Map(open.map(({ slab }) => {
    tally(100);
    const bits = (as >> (bitOf.get(slab) ?? 0n)) & 3n, { now: current, asFloor, asPad } = sizesOf(slab);
    return [slab, [asFloor, asPad, current].find((size) => bitsOf(slab, size) >> (bitOf.get(slab) ?? 0n) === bits) ?? NOTHING];
  }));
  const add = (to: Map<string, Sum>, sum: Sum): void => {
    // Rooms only count without a floor.
    const key = `${isCoarse ? `${isAnyFloor(sum[0])} ${sum[1] > 0}` : keyOf(sum[0], sum[1])} ${sum[2]} ${isAnyFloor(sum[0]) ? "" : sum[3].join()} ${sum[6].join()}`, known = to.get(key);
    if (known && Math.abs(sum[0] - known[0]) + Math.abs(sum[1] - known[1]) < SAME_SQFT) {
      if (sum[4] !== known[4] || sum[5]) to.set(key, [known[0], known[1], known[2], known[3], known[4], true, known[6]]);
    } else if (!known || sum[0] + sum[1] < known[0] + known[1]) to.set(key, sum);
  };
  const both = (a: Sums, b: Sums): Sums => {
    const sums = new Map<string, Sum>();
    for (const [f, p, c, r, as, t, l] of a.values()) for (const [g, q, d, s, bs, u, m] of b.values()) {
      if (++steps > maxSteps) return sums;
      tally(200 + open.length / 8 + 40 * (r.length + s.length + l.length + m.length));
      add(sums, [f + g, p + q, c || d, mostOf(r, s), as | bs, t || u, mostOf(l, m)]);
    }
    return sums;
  };
  /** Every way these slabs can be sorted once the use of each slab they wait for is chosen. */
  const sorted = (group: readonly SlabLink[], chosen: Chosen): Sums => {
    const hosted: HostedPad[] = [];
    let sums: Sums = new Map([["", NO_SLABS]]);
    for (const link of group) {
      const { slab, roof, pad } = link, { now: current, asFloor, asPad } = sizesOf(slab), state = stateOf(slab, chosen), ways: (readonly [Sizes, LostSizes])[] = [];
      const go = (as: Sizes, lost: LostSizes = NO_ROOMS): void => void ways.push([as, lost]);
      const areaSqFt = Math.max(asFloor[0], asPad[1]);
      if (state !== true) {
        if (isRoofFor(link, chosen)) go(NOTHING);
        else {
          if (isAnyUsed(roof.needs, chosen)) go(NOTHING);
          else if (roof.may) go(NOTHING, hasGrowth ? growUnder(link) : NO_ROOMS);
          if (isAnyUsed(pad.needs, chosen)) go(asPad);
          else {
            go(asFloor);
            if (hasGrowth && !pad.isNow) for (const h of pad.hosts) go(asPad, growTo(h.slab, Math.max(areaSqFt / PAD_SHARE - SAME_SQFT, sqFtOf(h))));
            else if (pad.hosts.length > 0 && (pad.isNow || pad.hosts.some((h) => { const least = leastOf(h.slab); return least === undefined || least * PAD_SHARE >= areaSqFt - SAME_SQFT; }))) go(asPad);
            // Only a damaged slab that has to be larger than is known can serve it. Where pads count too, that adds more than it takes away.
            else if (pad.hosts.length > 0 && asPad[0] + asPad[1] === 0 && !ways.some(([way]) => way === NOTHING)) {
              hosted.push({ areaSqFt: asFloor[0], hosts: pad.hosts.map((h) => h.slab) });
              continue;
            }
          }
        }
      }
      const own = new Map<string, Sum>(), exactly = state !== false ? roomOf(slab) : NO_ROOMS, rooms = isCoarse && exactly.length > 0 ? [highestOf(exactly)] : exactly;
      const count = ([f, p]: Sizes, by: RoomSizes, lost: LostSizes): void => add(own, [f, p, f !== current[0] || p !== current[1], by, bitsOf(slab, [f, p]), false, lost]);
      // Only its use needs a room.
      if (state !== false) count(asFloor, rooms, NO_ROOMS);
      for (const [way, lost] of ways) count(way, NO_ROOMS, lost);
      sums = both(sums, own);
    }
    if (hosted.length === 0) return sums;
    const all = hosted.reduce((sum, p) => sum + p.areaSqFt, 0), over = mostPadsOver(hosted, (h) => leastOf(h) ?? 0), own = new Map<string, Sum>();
    add(own, [all, 0, false, NO_ROOMS, 0n, true, NO_ROOMS]);
    if (over > 0) add(own, [all - over, 0, true, NO_ROOMS, 0n, true, NO_ROOMS]);
    return both(sums, own);
  };
  /** Slabs that wait for the same choice, or that the same damaged slab may serve, stay together. */
  const groupsOf = (group: readonly SlabLink[], chosen: Chosen): (readonly SlabLink[])[] => {
    interface Group {
      readonly links: readonly (SlabLink | Group)[];
      readonly at: number;
      /** The larger group it became part of. */
      into?: Group;
    }
    const groups: Group[] = [], groupOf = new Map<Slab, Group>();
    const largest = (from: Group): Group => {
      let found = from;
      while (found.into) found = found.into;
      // The next look from here is then a short one.
      for (let one = from; one.into; ) [one.into, one] = [found, one.into];
      return found;
    };
    for (const [at, link] of group.entries()) {
      tally(200 + 10 * (link.pad.hosts.length + link.usedWith.length));
      const on = new Set([...(stateOf(link.slab, chosen) === undefined ? [link.slab, ...link.usedWith] : []), ...waitsFor(link, chosen), ...(canBeHosted(link, chosen) ? link.pad.hosts.map((h) => h.slab) : [])]);
      const parts = new Set([...on].flatMap((s) => { const known = groupOf.get(s); return known ? [largest(known)] : []; }));
      const joined: Group = { links: [link, ...[...parts].toSorted((g, h) => g.at - h.at)], at };
      for (const part of parts) part.into = joined;
      for (const s of on) groupOf.set(s, joined);
      groups.push(joined);
    }
    return groups.filter((g) => !g.into).map(({ links }) => {
      const all: SlabLink[] = [], todo: (SlabLink | Group)[] = links.toReversed();
      for (let one = todo.pop(); one; one = todo.pop()) {
        if ("links" in one) for (const part of one.links.toReversed()) todo.push(part);
        else all.push(one);
      }
      return all;
    });
  };
  const together = open.reduce((sum, { usedWith }) => sum + usedWith.length, 0);
  /** With one more slab chosen, and what follows from that: some can't be in use without another. */
  const choose = (slab: Slab, isInUse: boolean, chosen: Chosen): Chosen => {
    const next = new Map(chosen), todo = [slab];
    for (const one of todo) {
      if (next.has(one)) continue;
      next.set(one, isInUse);
      tally(10 * open.length + together);
      todo.push(...(isInUse ? open.find((link) => link.slab === one)?.usedWith ?? [] : open.filter((link) => link.usedWith.includes(one)).map((link) => link.slab)));
    }
    return next;
  };
  const solved = new Map<string, Sums>();
  /** In order of place, so a row of slabs is taken from one end however it was drawn. */
  const indexOf = new Map(open.map(({ slab }) => { tally(50 + 4 * slab.outline.length); return { slab, x: lowestOf(slab.outline.map((p) => p.x)), y: lowestOf(slab.outline.map((p) => p.y)) }; }).toSorted((a, b) => a.x - b.x || a.y - b.y).map(({ slab }, i) => [slab, i]));
  /** What the ways of these slabs depend on: each one's own state, and what it still waits for. */
  const stateKey = (group: readonly SlabLink[], chosen: Chosen): string => group.map((link) => { tally(100); return [indexOf.get(link.slab), stateOf(link.slab, chosen), isAnyUsed(link.roof.needs, chosen), isAnyUsed(link.pad.needs, chosen), ...waitsFor(link, chosen).map((s) => indexOf.get(s))].join(); }).toSorted().join(";");
  const search = (group: readonly SlabLink[], chosen: Chosen): Sums => {
    let sums: Sums = new Map([["", NO_SLABS]]);
    for (const part of groupsOf(group, chosen)) {
      if ((steps += part.length) > maxSteps) return sums;
      const waits = new Map<Slab, number>();
      for (const link of part) for (const slab of waitsFor(link, chosen)) waits.set(slab, (waits.get(slab) ?? 0) + 1);
      // Of those that most others wait for, always the first in place, so that the same parts come up again.
      const next = [...waits].reduce<readonly [Slab, number] | undefined>((most, one) => (!most || one[1] > most[1] || (one[1] === most[1] && (indexOf.get(one[0]) ?? 0) < (indexOf.get(most[0]) ?? 0)) ? one : most), undefined);
      if (!next) {
        sums = both(sums, sorted(part, chosen));
        continue;
      }
      const key = stateKey(part, chosen), ways = new Map(solved.get(key));
      if (ways.size === 0) for (const isInUse of [true, false]) for (const sum of search(part, choose(next[0], isInUse, chosen)).values()) add(ways, sum);
      solved.set(key, ways);
      sums = both(sums, ways);
    }
    return sums;
  };

  /**
   * The least these slabs add without trying their ways. Each adds its smallest size. One that only goes when another is in use
   * keeps its area, or that other one adds its own. So each of those can count as much as its own area and all of the others it
   * depends on can pay, as long as no slab pays more than it has.
   */
  const leastApart = (): number => {
    const spare = new Map<Slab, number>(), bound: (readonly Slab[])[] = [];
    let least = 0;
    for (const { slab, roof, pad } of open) {
      const { asFloor, asPad } = sizesOf(slab), full = asFloor[0] + asFloor[1], needs = [...roof.needs, ...pad.needs];
      tally(100 + 40 * needs.length);
      const low = Math.min(full, roof.isSure || roof.may || roof.needs.length > 0 ? 0 : Infinity, pad.needs.length + pad.hosts.length > 0 ? asPad[0] + asPad[1] : Infinity);
      least += low;
      spare.set(slab, full - low);
      if (full > low && !roof.isSure && !roof.may && pad.hosts.length === 0 && !needs.some(isUsed)) bound.push([...new Set([slab, ...needs.filter((s) => mayUse.has(s))])]);
    }
    const shares = new Map<Slab, number>();
    for (const payers of bound) for (const s of payers) shares.set(s, (shares.get(s) ?? 0) + 1);
    const left = new Map(spare);
    // First an equal share for each, then what is left over in turn.
    for (const most of [(s: Slab) => (spare.get(s) ?? 0) / (shares.get(s) ?? 1), (s: Slab) => left.get(s) ?? 0]) for (const payers of bound) {
      const paid = Math.max(0, lowestOf(payers.map(most)));
      for (const s of payers) left.set(s, (left.get(s) ?? 0) - paid);
      least += paid;
    }
    return least;
  };

  const rest = open.reduce<Sizes>((sum, { slab }) => { const size = sizesOf(slab).now; return [sum[0] - size[0], sum[1] - size[1]]; }, now);
  const leastIn = (sums: Sums): number => lowestOf([...sums.values()].flatMap(([floors, pads, isChanged, rooms, as, isTied, [oneOf = 0, ...each]]) => {
    if (!isChanged) return [];
    const [building, others] = totalOf(rest[0] + floors, rest[1] + pads, rooms, isTied || isCoarse ? undefined : sortedAs(as));
    const grownSqFt = Math.max(0, Math.max(oneOf, each.reduce((all, sqFt) => all + sqFt, 0)) - SAME_SQFT);
    return [isCoarse ? building + others - roundingSqFt : rounded(building + grownSqFt) + rounded(others)];
  }));
  // First in full, then without what the damaged slabs have to grow by, then with only the smallest sums, allowing for their rounding.
  for (const [grow, coarse] of [[true, false], [false, false], [false, true]] as const) {
    if (grow && !hasGrowth) continue;
    hasGrowth = grow;
    isCoarse = coarse;
    steps = 0;
    solved.clear();
    // Each time half of what is left, so that the simpler ways are tried too.
    const half = effort.left / 2, limit = { left: half };
    const least = within(limit, () => {
      const sums = search(open, new Map());
      return steps <= maxSteps ? leastIn(sums) : undefined;
    }, () => undefined);
    effort.left -= half - Math.max(0, limit.left);
    if (least !== undefined) return Math.min(before, Math.max(0, least));
  }
  // Too many to try: no total is further under the least sum than rounding takes it.
  return Math.min(before, Math.max(0, rest[0] + rest[1] + leastApart() + lostSqFt - roundingSqFt));
}
