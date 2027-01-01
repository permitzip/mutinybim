import type { Slab } from "@permitzip/bim-kernel";
import { areaNoise, PAD_SHARE, type FloorInDoubt } from "./building-floors";

// The least area a building can have while damaged records hide which of its slabs are floors, pads or roof decks.

/** What a slab adds to the floors and to the pads, sq ft. */
export type Sizes = readonly [floors: number, pads: number];
const NOTHING: Sizes = [0, 0];
const SQMM_PER_SQFT = 304.8 ** 2;

/** A slab no larger than this isn't counted as a floor. A pad of any size is counted. */
export const MIN_FLOOR_SQFT = 1;
/** True when these floors give the building's area. Without one, its rooms do. */
export const isAnyFloor = (floorsSqFt: number): boolean => floorsSqFt > MIN_FLOOR_SQFT / 2;

/** How many steps the search takes. More would take too long. */
const MAX_STEPS = 50_000;
/** With more slabs than this that others depend on, they are taken to serve all of them. */
const MAX_CHOICES = 8;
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

/** Slabs in doubt that depend on the same slabs, and the ones that they depend on and that can be out of use. */
interface Group {
  readonly slabs: ReadonlySet<Slab>;
  readonly choices: readonly Slab[];
}
function groupsOf(doubts: readonly FloorInDoubt[], isSure: (slab: Slab) => boolean): Group[] {
  let groups: { slabs: Set<Slab>; choices: Set<Slab>; hosts: Set<Slab> }[] = [];
  for (const d of doubts) {
    const needs = [...(d.needs ?? []), ...(d.orPad?.needs ?? [])].filter((s) => !isSure(s)), hosts = [...(d.hosts ?? []), ...(d.orPad?.hosts ?? [])];
    const joined = { slabs: new Set([d.slab, ...needs]), choices: new Set(needs), hosts: new Set(hosts) };
    groups = [...groups.filter((g) => {
      if (![...joined.slabs].some((s) => g.slabs.has(s)) && ![...joined.hosts].some((s) => g.hosts.has(s))) return true;
      for (const key of ["slabs", "choices", "hosts"] as const) for (const s of g[key]) joined[key].add(s);
      return false;
    }), joined];
  }
  return groups.map(({ slabs, choices }) => ({ slabs, choices: [...choices] }));
}

export interface Sorting {
  readonly doubts: readonly FloorInDoubt[];
  /** True for a slab that is a floor whatever was lost. */
  readonly isSure: (slab: Slab) => boolean;
  /** What a slab adds now, and what it would add in use and as a pad. */
  readonly sizesOf: (slab: Slab) => { readonly now: Sizes; readonly asFloor: Sizes; readonly asPad: Sizes };
  /** What all slabs add now. */
  readonly now: Sizes;
  /** The least a damaged slab adds once repaired, or undefined when it adds nothing here. */
  readonly leastOf: (host: Slab) => number | undefined;
  /** The total that main gives for these sums. */
  readonly totalOf: (floors: number, pads: number) => number;
  /** What two ways must have in common for the one with the smaller sum to give the smaller total. */
  readonly keyOf: (floors: number, pads: number) => string;
  /** How far a total can be under its sum from rounding. */
  readonly roundingSqFt: number;
}

/**
 * The least total when each slab in doubt is a floor, a pad or a roof deck, in every way these can go together. A roof deck needs
 * a floor in use under it, and a pad needs one it serves. So a landing is no pad when it is the floor that makes the canopy over it a roof.
 */
export function leastTotal({ doubts, isSure, sizesOf, now, leastOf, totalOf, keyOf, roundingSqFt }: Sorting): number {
  const before = totalOf(...now);
  if (doubts.length === 0) return before;
  const doubtOf = new Map(doubts.map((d) => [d.slab, d]));
  const groups = groupsOf(doubts, isSure);
  let base: Sizes = now, steps = 0;
  for (const { slabs } of groups) for (const slab of slabs) { const size = sizesOf(slab).now; base = [base[0] - size[0], base[1] - size[1]]; }

  /** How each slab of a group can be sorted while `kept` are in use and the other choices aren't. Undefined when one of them has no way left. */
  const waysIn = ({ slabs, choices }: Group, kept: ReadonlySet<Slab> | undefined): (readonly Sizes[])[] | undefined => {
    const has = (needs: readonly Slab[]): boolean => needs.some((s) => isSure(s) || !kept || kept.has(s));
    const hosted: HostedPad[] = [], all: (readonly Sizes[])[] = [];
    for (const slab of slabs) {
      const { now: current, asFloor, asPad } = sizesOf(slab), d = doubtOf.get(slab);
      if (kept?.has(slab)) { all.push([asFloor]); continue; }
      const isOut = kept !== undefined && choices.includes(slab), ways: Sizes[] = isOut ? [] : [asFloor];
      const noiseSqFt = areaNoise(slab.outline) / SQMM_PER_SQFT, areaSqFt = Math.max(asFloor[0], asPad[1]);
      const pad = (needs: readonly Slab[], hosts: readonly Slab[]): boolean => has(needs) || hosts.some((h) => { const least = leastOf(h); return least === undefined || least * PAD_SHARE >= areaSqFt - noiseSqFt; });
      if (!d || d.maybe === "floor") ways.push(current);
      else {
        if (d.maybe === "roof" && (!d.needs || has(d.needs))) ways.push(NOTHING);
        const as = d.maybe === "pad" ? { needs: d.needs ?? [], hosts: d.hosts ?? [] } : d.orPad;
        if (as && pad(as.needs, as.hosts)) ways.push(asPad);
        else if (as && as.hosts.length > 0 && !ways.includes(NOTHING)) {
          // Only a damaged slab that has to be larger than is known can serve it. Where pads count too, that adds more than it takes away.
          if (asPad[0] + asPad[1] === 0) {
            hosted.push({ areaSqFt: asFloor[0], noiseSqFt, hosts: as.hosts });
            continue;
          }
          if (isOut) ways.push(asPad);
        }
      }
      if (ways.length === 0) return undefined;
      all.push(ways);
    }
    if (hosted.length > 0) all.push([[hosted.reduce((sum, p) => sum + p.areaSqFt, 0) - mostPadsOver(hosted, (h) => leastOf(h) ?? 0), 0]]);
    return all;
  };

  let found = new Map<string, Sizes>([["", base]]), lowest = base[0] + base[1];
  for (const group of groups) {
    const next = new Map<string, Sizes>(), { choices } = group, count = choices.length > MAX_CHOICES ? 1 : 2 ** choices.length;
    let least = Infinity;
    for (let way = 0; way < count; way++) {
      const slots = waysIn(group, choices.length > MAX_CHOICES ? undefined : new Set(choices.filter((_, i) => way & (2 ** i))));
      if (!slots) continue;
      least = Math.min(least, slots.reduce((sum, ways) => sum + Math.min(...ways.map(([f, p]) => f + p)), 0));
      let sums = steps > MAX_STEPS ? new Map<string, Sizes>() : found;
      for (const ways of slots) {
        const longer = new Map<string, Sizes>();
        for (const [floors, pads] of sums.values()) for (const [f, p] of ways) {
          steps++;
          const sum: Sizes = [floors + f, pads + p], key = keyOf(...sum), known = longer.get(key);
          if (!known || sum[0] + sum[1] < known[0] + known[1]) longer.set(key, sum);
        }
        sums = steps > MAX_STEPS ? new Map<string, Sizes>() : longer;
      }
      for (const [key, sum] of sums) { const known = next.get(key); if (!known || sum[0] + sum[1] < known[0] + known[1]) next.set(key, sum); }
    }
    lowest += least;
    found = next;
  }
  // Too many to try: no total is further under the least sum than rounding takes it.
  if (steps > MAX_STEPS) return Math.min(before, Math.max(0, lowest - roundingSqFt));
  return [...found.values()].reduce((low, sum) => Math.min(low, totalOf(...sum)), before);
}
