import type { Slab } from "@permitzip/bim-kernel";
import { areaNoise, PAD_SHARE, type SlabLink } from "./building-floors";

// The least area a building can have while damaged records hide which of its slabs are floors, pads or roof decks.

/** What a slab adds to the floors and to the pads, sq ft. */
export type Sizes = readonly [floors: number, pads: number];
/**
 * A sum of those, whether any slab adds something else than now, and the least area of a damaged room that this takes, sq ft.
 * `as` has two bits for each slab: counted as a floor, or as a pad. `isTied` tells that other slabs give the same sum.
 */
type Sum = readonly [floors: number, pads: number, isChanged: boolean, roomSqFt: number, as: bigint, isTied: boolean];
const NO_SLABS: Sum = [0, 0, false, 0, 0n, false];
/** Sums closer than this are the same, but for the order they are added in, sq ft. */
const SAME_SQFT = 1e-7;
type Sums = ReadonlyMap<string, Sum>;
const NOTHING: Sizes = [0, 0];
const SQMM_PER_SQFT = 304.8 ** 2;

/** A slab no larger than this isn't counted as a floor. A pad of any size is counted. */
export const MIN_FLOOR_SQFT = 1;
/** True when these floors give the building's area. Without one, its rooms do. */
export const isAnyFloor = (floorsSqFt: number): boolean => floorsSqFt > MIN_FLOOR_SQFT / 2;

/** How many steps the search takes. More would take too long. */
const MAX_STEPS = 50_000;
const MAX_HOST_TRIES = 4_096;

interface HostedPad {
  readonly areaSqFt: number;
  /** How far off that can be from rounding. */
  readonly noiseSqFt: number;
  readonly hosts: readonly Slab[];
}
/**
 * The most floor area that goes when pads like these aren't floors. Each needs one of its damaged slabs, which is then a floor
 * at least four times its size. So they only take area away if they are more than that together, and each slab counts once.
 */
function mostPadsOver(pads: readonly HostedPad[], leastOf: (host: Slab) => number): number {
  const all = [...new Set(pads.flatMap((p) => p.hosts))].map((host) => ({ leastSqFt: leastOf(host), pads: pads.filter((p) => p.hosts.includes(host)) }));
  // A slab that serves no pad another one doesn't, and surely isn't larger, takes nothing more away.
  const hosts = all.filter((a, i) => !all.some((b, j) => i !== j && b.leastSqFt >= a.leastSqFt && a.pads.every((p) => b.pads.includes(p)) && (j < i || b.leastSqFt > a.leastSqFt || b.pads.length > a.pads.length)));
  /** What goes when a slab of just the size that `largest` needs takes every pad it can, but for those that went before. */
  const over = ({ leastSqFt, pads: own }: (typeof hosts)[number], largest: HostedPad, gone: ReadonlySet<HostedPad>): { readonly taken: readonly HostedPad[]; readonly sqFt: number } => {
    const taken = own.filter((p) => p.areaSqFt <= largest.areaSqFt && !gone.has(p));
    return { taken, sqFt: taken.reduce((sum, p) => sum + p.areaSqFt, 0) - Math.max(0, (largest.areaSqFt - largest.noiseSqFt) / PAD_SHARE - leastSqFt) };
  };
  let tries = 0;
  const search = (at: number, gone: ReadonlySet<HostedPad>): number => {
    const host = hosts[at];
    if (!host || ++tries > MAX_HOST_TRIES) return 0;
    const sizes = host.pads.filter((p, i, own) => own.findIndex((q) => q.areaSqFt === p.areaSqFt) === i);
    return Math.max(search(at + 1, gone), ...sizes.map((largest) => {
      const { taken, sqFt } = over(host, largest, gone);
      return sqFt > 0 ? sqFt + search(at + 1, new Set([...gone, ...taken])) : 0;
    }));
  };
  const most = search(0, new Set());
  // Too many to try: each slab on its own can't take more than this, nor all of them more than every pad.
  return tries <= MAX_HOST_TRIES ? most : Math.min(pads.reduce((sum, p) => sum + p.areaSqFt, 0), hosts.reduce((sum, host) => sum + Math.max(0, ...host.pads.map((largest) => over(host, largest, new Set()).sqFt)), 0));
}

export interface Sorting {
  readonly links: readonly SlabLink[];
  /** True for a slab that is in use whatever was lost. */
  readonly isUsed: (slab: Slab) => boolean;
  /** What a slab adds now, and what it would add as a floor and as a pad. */
  readonly sizesOf: (slab: Slab) => { readonly now: Sizes; readonly asFloor: Sizes; readonly asPad: Sizes };
  /** The least area that a damaged room adds if it is what shows this slab in use. */
  readonly roomOf: (slab: Slab) => number;
  /** What all slabs add now, and the total that gives. */
  readonly now: Sizes;
  readonly before: number;
  /** The least a damaged slab adds once repaired, or undefined when it adds nothing here. */
  readonly leastOf: (host: Slab) => number | undefined;
  /** The total that main gives for these sums, with a damaged room of at least `roomSqFt`. `sorted` tells what each slab adds, when that is known. */
  readonly totalOf: (floors: number, pads: number, roomSqFt: number, sorted: ReadonlyMap<Slab, Sizes> | undefined) => number;
  /** What two ways must have in common for the one with the smaller sum to give the smaller total. */
  readonly keyOf: (floors: number, pads: number) => string;
  /** How far a total can be under its sum from rounding. */
  readonly roundingSqFt: number;
}

/**
 * The least total, over every choice of the slabs that may be in use. That choice sorts the others as main does: what is over a
 * slab in use is a roof deck, and what it serves is a pad. Parts that don't depend on each other are tried apart.
 */
export function leastTotal({ links, isUsed, sizesOf, roomOf, now, before, leastOf, totalOf, keyOf, roundingSqFt }: Sorting): number {
  const isSettled = ({ isUncovered, mayBeUsed, roof, pad }: SlabLink): boolean => !isUncovered && !mayBeUsed && !roof.may && !(roof.isOpen && roof.needs.length > 0) && pad.hosts.length === 0 && [...roof.needs, ...pad.needs].every(isUsed);
  const open = links.filter((link) => !isSettled(link));
  if (open.length === 0) return before;
  const mayUse = new Set(open.filter((link) => link.mayBeUsed).map(({ slab }) => slab));
  let steps = 0, isCoarse = false;

  /** The slabs in use so far: true when one is, false when it isn't, undefined when that isn't chosen yet. */
  type Chosen = ReadonlyMap<Slab, boolean>;
  const stateOf = (slab: Slab, chosen: Chosen): boolean | undefined => isUsed(slab) || (mayUse.has(slab) ? chosen.get(slab) : false);
  const isAnyUsed = (needs: readonly Slab[], chosen: Chosen): boolean => needs.some((s) => stateOf(s, chosen) === true);
  const isRoofFor = ({ roof }: SlabLink, chosen: Chosen): boolean => roof.isSure || (!roof.isOpen && isAnyUsed(roof.needs, chosen));
  /** The slabs whose use still has to be chosen before this one can be sorted: also its own, if others are in use with it. */
  const waitsFor = (link: SlabLink, chosen: Chosen): readonly Slab[] => {
    const isInUse = stateOf(link.slab, chosen), own = isInUse === undefined && link.usedWith.length > 0 ? [link.slab] : [];
    if (isInUse === true || isRoofFor(link, chosen)) return own;
    return [own, link.roof.needs, link.pad.needs].flatMap((needs) => (isAnyUsed(needs, chosen) ? [] : needs.filter((s) => stateOf(s, chosen) === undefined)));
  };
  const canBeHosted = (link: SlabLink, chosen: Chosen): boolean => link.pad.hosts.length > 0 && stateOf(link.slab, chosen) !== true && !isRoofFor(link, chosen) && !isAnyUsed(link.pad.needs, chosen);

  const bitOf = new Map(open.map(({ slab }, i) => [slab, BigInt(2 * i)]));
  const bitsOf = (slab: Slab, [floors, pads]: Sizes): bigint => ((floors > 0 ? 1n : 0n) | (pads > 0 ? 2n : 0n)) << (bitOf.get(slab) ?? 0n);
  /** What each slab adds in this sum. */
  const sortedAs = (as: bigint): ReadonlyMap<Slab, Sizes> => new Map(open.map(({ slab }) => {
    const bits = (as >> (bitOf.get(slab) ?? 0n)) & 3n, { now: current, asFloor, asPad } = sizesOf(slab);
    return [slab, [asFloor, asPad, current].find((size) => bitsOf(slab, size) >> (bitOf.get(slab) ?? 0n) === bits) ?? NOTHING];
  }));
  const add = (to: Map<string, Sum>, sum: Sum): void => {
    // Rooms only count without a floor.
    const key = `${isCoarse ? isAnyFloor(sum[0]) : keyOf(sum[0], sum[1])} ${sum[2]} ${isAnyFloor(sum[0]) ? "" : sum[3]}`, known = to.get(key);
    if (known && Math.abs(sum[0] - known[0]) + Math.abs(sum[1] - known[1]) < SAME_SQFT) {
      if (sum[4] !== known[4] || sum[5]) to.set(key, [known[0], known[1], known[2], known[3], known[4], true]);
    } else if (!known || sum[0] + sum[1] < known[0] + known[1]) to.set(key, sum);
  };
  const both = (a: Sums, b: Sums): Sums => {
    const sums = new Map<string, Sum>();
    for (const [f, p, c, r, as, t] of a.values()) for (const [g, q, d, s, bs, u] of b.values()) {
      if (++steps > MAX_STEPS) return sums;
      add(sums, [f + g, p + q, c || d, Math.max(r, s), as | bs, t || u]);
    }
    return sums;
  };
  /** Every way these slabs can be sorted once the use of each slab they wait for is chosen. */
  const sorted = (group: readonly SlabLink[], chosen: Chosen): Sums => {
    const hosted: HostedPad[] = [];
    let sums: Sums = new Map([["", NO_SLABS]]);
    for (const link of group) {
      const { slab, roof, pad } = link, { now: current, asFloor, asPad } = sizesOf(slab), state = stateOf(slab, chosen), ways: Sizes[] = [];
      const noiseSqFt = areaNoise(slab.outline) / SQMM_PER_SQFT, areaSqFt = Math.max(asFloor[0], asPad[1]);
      if (state !== false) ways.push(asFloor);
      if (state !== true) {
        if (isRoofFor(link, chosen)) ways.push(NOTHING);
        else {
          if (roof.may || isAnyUsed(roof.needs, chosen)) ways.push(NOTHING);
          if (isAnyUsed(pad.needs, chosen)) ways.push(asPad);
          else {
            ways.push(asFloor);
            if (pad.hosts.length > 0 && (pad.isNow || pad.hosts.some((h) => { const least = leastOf(h); return least === undefined || least * PAD_SHARE >= areaSqFt - noiseSqFt; }))) ways.push(asPad);
            // Only a damaged slab that has to be larger than is known can serve it. Where pads count too, that adds more than it takes away.
            else if (pad.hosts.length > 0 && asPad[0] + asPad[1] === 0 && !ways.includes(NOTHING)) {
              hosted.push({ areaSqFt: asFloor[0], noiseSqFt, hosts: pad.hosts });
              continue;
            }
          }
        }
      }
      const own = new Map<string, Sum>();
      for (const [f, p] of ways) add(own, [f, p, f !== current[0] || p !== current[1], state === true ? roomOf(slab) : 0, bitsOf(slab, [f, p]), false]);
      sums = both(sums, own);
    }
    if (hosted.length === 0) return sums;
    const all = hosted.reduce((sum, p) => sum + p.areaSqFt, 0), over = mostPadsOver(hosted, (h) => leastOf(h) ?? 0), own = new Map<string, Sum>();
    add(own, [all, 0, false, 0, 0n, true]);
    if (over > 0) add(own, [all - over, 0, true, 0, 0n, true]);
    return both(sums, own);
  };
  /** Slabs that wait for the same choice, or that the same damaged slab may serve, stay together. */
  const groupsOf = (group: readonly SlabLink[], chosen: Chosen): (readonly SlabLink[])[] => {
    let groups: { links: SlabLink[]; on: Set<Slab> }[] = [];
    for (const link of group) {
      const on = new Set([...(stateOf(link.slab, chosen) === undefined ? [link.slab, ...link.usedWith] : []), ...waitsFor(link, chosen), ...(canBeHosted(link, chosen) ? link.pad.hosts : [])]);
      const joined = { links: [link], on };
      groups = [...groups.filter((g) => {
        if (![...on].some((s) => g.on.has(s))) return true;
        joined.links.push(...g.links);
        for (const s of g.on) joined.on.add(s);
        return false;
      }), joined];
    }
    return groups.map((g) => g.links);
  };
  /** With one more slab chosen, and what follows from that: some can't be in use without another. */
  const choose = (slab: Slab, isInUse: boolean, chosen: Chosen): Chosen => {
    const next = new Map(chosen), todo = [slab];
    for (const one of todo) {
      if (next.has(one)) continue;
      next.set(one, isInUse);
      todo.push(...(isInUse ? open.find((link) => link.slab === one)?.usedWith ?? [] : open.filter((link) => link.usedWith.includes(one)).map((link) => link.slab)));
    }
    return next;
  };
  const solved = new Map<string, Sums>();
  /** In order of place, so a row of slabs is taken from one end however it was drawn. */
  const indexOf = new Map(open.map(({ slab }) => ({ slab, x: Math.min(...slab.outline.map((p) => p.x)), y: Math.min(...slab.outline.map((p) => p.y)) })).toSorted((a, b) => a.x - b.x || a.y - b.y).map(({ slab }, i) => [slab, i]));
  /** What the ways of these slabs depend on: each one's own state, and what it still waits for. */
  const stateKey = (group: readonly SlabLink[], chosen: Chosen): string => group.map((link) => [indexOf.get(link.slab), stateOf(link.slab, chosen), isAnyUsed(link.roof.needs, chosen), isAnyUsed(link.pad.needs, chosen), ...waitsFor(link, chosen).map((s) => indexOf.get(s))].join()).toSorted().join(";");
  const search = (group: readonly SlabLink[], chosen: Chosen): Sums => {
    let sums: Sums = new Map([["", NO_SLABS]]);
    for (const part of groupsOf(group, chosen)) {
      if ((steps += part.length) > MAX_STEPS) return sums;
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

  const rest = open.reduce<Sizes>((sum, { slab }) => { const size = sizesOf(slab).now; return [sum[0] - size[0], sum[1] - size[1]]; }, now);
  const lowestOf = (sums: Sums): number => [...sums.values()].reduce((low, [floors, pads, isChanged, roomSqFt, as, isTied]) => (isChanged ? Math.min(low, totalOf(rest[0] + floors, rest[1] + pads, roomSqFt, isTied || isCoarse ? undefined : sortedAs(as))) : low), before);
  const exact = search(open, new Map());
  if (steps <= MAX_STEPS) return lowestOf(exact);
  // Too many different sums: keep only the smallest ones, and allow for their rounding.
  isCoarse = true;
  steps = 0;
  solved.clear();
  const coarse = search(open, new Map());
  if (steps <= MAX_STEPS) return Math.min(before, Math.max(0, lowestOf(coarse) - 2 * roundingSqFt));
  // Too many to try: no total is further under the least sum than rounding takes it.
  const least = open.reduce((sum, { slab, roof, pad }) => {
    const { asFloor, asPad } = sizesOf(slab);
    return sum + Math.min(asFloor[0] + asFloor[1], roof.isSure || roof.may || roof.needs.length > 0 ? 0 : Infinity, pad.needs.length + pad.hosts.length > 0 ? asPad[0] + asPad[1] : Infinity);
  }, rest[0] + rest[1]);
  return Math.min(before, Math.max(0, least - roundingSqFt));
}
