// SPDX-License-Identifier: Apache-2.0
import { hostVoidsOf, planHostHoles, pointSegmentDistanceMm, signedPolygonArea, slabTop, slabTopRange, tiltedZ, type PhaseStanding } from "@permitzip/bim-kernel";
import type { ModelState, Slab, Vec2 } from "@permitzip/bim-kernel/types";
import { psfText } from "./deck-check";
import { coversAll, floorsOverDecks, seatOf, SLIVER, type FloorOver, type LaidFloor } from "./floors-over-deck";
import type { Frame, FrameDeck, UnspannedFloor } from "./frame";
import { liveLoadRate } from "./live-loads";
import { deckStrips } from "./tributary-zone";
import { STEEL_DECK_SDI_CATALOG, STEEL_DECK_SDI_PROFILES, type SteelDeckProfile } from "./steel-deck-sdi";
import { extendChain, extendPhaseOnlyChain, momentsOf, type SupportChain } from "./support-chain";

/**
 * Floor weight the load path leaves out, or may count twice, said in words. Nothing here changes a load or works a
 * weight out from a thickness, and nothing here decides which value should hold the concrete on a metal deck.
 *
 * What it can't know: whether a deck carries concrete at all, since a bare deck states none. So it speaks only for the
 * profiles the composite deck check takes (`STEEL_DECK_SDI_PROFILES`), says "any concrete", and stays quiet for a profile
 * of any other name. A heavy superimposed dead load could hold the concrete, so it stays quiet for that too.
 */

/** The least cover over the ribs and the lightest concrete the composite deck check takes. */
const LEAST_COVER_IN = 2;
const LIGHTEST_CONCRETE_PCF = 90;

/** The lightest concrete a composite deck can hold, psf: a bar for the message below, never a load. */
export function leastConcretePsf(profile: SteelDeckProfile): number {
  const ribs = Object.values(STEEL_DECK_SDI_CATALOG[profile]).map((d) => d.flute_fill_ratio * d.rib_depth_in);
  return (LIGHTEST_CONCRETE_PCF * (LEAST_COVER_IN + Math.min(...ribs))) / 12;
}

function compositeProfile(deck: FrameDeck): SteelDeckProfile | undefined {
  const name = deck.profile?.replace(/\s+/g, "").toUpperCase();
  return STEEL_DECK_SDI_PROFILES.find((p) => p === name);
}

const statedDeadPsf = (deck: FrameDeck): number => (deck.selfWeightPsf ?? 0) + (deck.superimposedDeadPsf ?? 0);

/** An outline to the millimetre, in order from one corner and one way round, without points that lie on a straight side, so the same floor drawn twice reads the same. */
function outlineKey(outline: readonly Vec2[]): string {
  const points = outline.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  if (signedPolygonArea(points) < 0) points.reverse();
  // The lowest point of the leftmost ones is always a true corner.
  const start = points.reduce((best, p, i) => { const b = points[best]; return b && (p.x < b.x || (p.x === b.x && p.y < b.y)) ? i : best; }, 0);
  const ring = [...points.slice(start), ...points.slice(0, start)];
  const kept: Vec2[] = [];
  ring.forEach((p, i) => {
    const before = kept.at(-1);
    const after = ring[(i + 1) % ring.length];
    if (!before || !after || pointSegmentDistanceMm(p, before, after) >= 1) kept.push(p);
  });
  return kept.map((p) => `${p.x},${p.y}`).join(" ");
}

/** Floors on one level with the same outline. One pass and a map, so a floor meets only those on its own spot. */
function floorsBySpot(decks: readonly FrameDeck[]): Map<string, FrameDeck[]> {
  const spots = new Map<string, FrameDeck[]>();
  for (const deck of decks) {
    const key = `${deck.levelId}|${outlineKey(deck.outline)}`;
    const here = spots.get(key);
    if (here) here.push(deck);
    else spots.set(key, [deck]);
  }
  return spots;
}

/** Whether two floors ever stand together: not in phases that never meet, and not in separate structures. */
function standTogether(model: ModelState, a: Topping, b: Topping): boolean {
  const chain = extendChain(model, a.id);
  return chain !== null && extendChain(model, b.id, chain) !== null;
}

/** A floor whose stated weight could be the concrete on a deck. One with no span direction has its own message, which puts its weight in. */
type Topping = FrameDeck | UnspannedFloor;
const toppingPsf = (floor: Topping): number => ("spanDirectionDeg" in floor ? statedDeadPsf(floor) : floor.selfWeightPsf);

/** A floor with its heights and openings, as far as its slab can be read. */
interface Laid<F extends Topping> extends LaidFloor {
  readonly of: F;
  readonly slab: Slab;
  /** What is hosted in it and cuts it, in any phase. */
  readonly cutters: readonly string[];
}

/** The floor with only these cutters' openings in it, and those drawn in its own outline. */
function openedBy<F extends Topping>(model: ModelState, floor: Laid<F>, cutting: ReadonlySet<string>): Laid<F> {
  if (floor.cutters.every((id) => cutting.has(id))) return floor;
  const standing: PhaseStanding = { key: "", of: () => "existing", meets: () => true, cuts: (_host, hosted) => cutting.has(hosted.id) };
  return { ...floor, holes: planHostHoles(model.elements, floor.slab, standing) };
}

function laid<F extends Topping>(model: ModelState, floors: readonly F[]): Laid<F>[] {
  return floors.flatMap((of) => {
    const slab = model.elements[of.id];
    const level = model.elements[of.levelId];
    if (slab?.kind !== "slab" || level?.kind !== "level") return [];
    const { lowMm, highMm } = slabTopRange(slab);
    const { topMm, tilt } = slabTop(slab);
    const z = level.elevationMm;
    if (![z + lowMm, z + highMm, slab.thickness].every(Number.isFinite)) return [];
    return [{ of, slab, cutters: hostVoidsOf(model.elements, slab.id).map((v) => v.elementId), outline: of.outline, holes: planHostHoles(model.elements, slab), thicknessMm: slab.thickness, topAt: (p: Vec2) => z + tiltedZ(topMm, tilt, p), topRange: { lowMm: z + lowMm, highMm: z + highMm } }];
  });
}

/** Where floors leave a deck bare. */
interface Bare {
  /** Whether how much they cover couldn't be measured. */
  readonly unknown: boolean;
  /** The phases it is bare in, where there are others it is covered in. */
  readonly phases: readonly string[];
}

/** Whether these floors, standing together, cover a deck. One deck is in one structure, so floors of two separate ones can't cover it between them. */
function coveredBy(deck: Laid<FrameDeck>, here: readonly { readonly o: FloorOver<Laid<Topping>>; readonly chain: SupportChain }[]): boolean | null {
  const group = here.find(({ chain }) => chain.group)?.chain.group;
  if (here.every(({ chain }) => !chain.group || chain.group === group)) return coversAll(deck, here.map(({ o }) => o));
  const groups = new Set(here.flatMap(({ chain }) => chain.group || []));
  const each = [...groups].map((group) => coversAll(deck, here.filter(({ chain }) => !chain.group || chain.group === group).map(({ o }) => o)));
  return each.includes(true) || (each.includes(null) ? null : false);
}

/** What floors leave bare of a deck in the phases it stands in: the load path reads a member's whole life, so cover has to hold for all of it. Null where they cover it in every one. */
function leftBare(model: ModelState, deck: Laid<FrameDeck>, over: readonly FloorOver<Laid<Topping>>[]): Bare | null {
  const root = extendChain(model, deck.of.id);
  if (!root) return { unknown: false, phases: [] };
  const chained = over.flatMap((o) => { const chain = extendChain(model, o.floor.of.id, root); return chain ? [{ o, chain }] : []; });
  // An opening cut or filled later leaves the floor whole in the other phases. One that never stands with the deck is left out.
  const cutters = [...new Set([deck, ...chained.map(({ o }) => o.floor)].flatMap((floor) => floor.cutters))]
    .flatMap((id) => { const chain = extendPhaseOnlyChain(model, id, root); return chain ? [{ id, chain }] : []; });
  // Most phases change nothing here, so each set of floors and openings is measured once.
  const measured = new Map<string, boolean | null>();
  const moments = momentsOf(model, root, [...chained, ...cutters].map(({ chain }) => chain)).map(({ phase, stands }) => {
    const here = chained.filter(({ chain }) => stands(chain));
    const cutting = new Set(cutters.filter(({ chain }) => stands(chain)).map(({ id }) => id));
    const measure = () => coveredBy(openedBy(model, deck, cutting), here.map(({ o, chain }) => ({ o: { ...o, floor: openedBy(model, o.floor, cutting) }, chain })));
    if (phase === null) return { phase, covered: measure() };
    const key = JSON.stringify([here.map(({ o }) => o.floor.of.id), [...cutting]]);
    const known = measured.get(key);
    const covered = known === undefined ? measure() : known;
    measured.set(key, covered);
    return { phase, covered };
  });
  const bare = moments.filter(({ covered }) => !covered);
  if (moments.length > 0 && bare.length === 0) return null;
  return { unknown: bare.some(({ covered }) => covered === null), phases: bare.length < moments.length ? bare.flatMap(({ phase }) => phase ?? []) : [] };
}

/** The composite decks whose stated dead load is too little to include concrete, each with the least that could. */
function bareCompositeDecks(frame: Frame): Map<FrameDeck, { readonly profile: SteelDeckProfile; readonly least: number }> {
  const out = new Map<FrameDeck, { readonly profile: SteelDeckProfile; readonly least: number }>();
  for (const deck of frame.decks) {
    const profile = compositeProfile(deck);
    // A blank self-weight has its own message. A roof deck is bare by its class, unless it is stated to hold a slab.
    if (!profile || deck.selfWeightPsf === null || (deck.classId === "struct.roof_deck" && !deck.slabOnDeck)) continue;
    const least = leastConcretePsf(profile);
    if (statedDeadPsf(deck) < least) out.set(deck, { profile, least });
  }
  return out;
}

function concreteLeftOut(model: ModelState, laidDeck: Laid<FrameDeck>, profile: SteelDeckProfile, over: readonly FloorOver<Laid<Topping>>[]): string | null {
  const deck = laidDeck.of;
  // The concrete may be a floor of its own, lying over one deck or many, or poured in parts.
  const bare = leftBare(model, laidDeck, over);
  if (!bare) return null;
  const counted = `${psfText(deck.selfWeightPsf ?? 0)} self-weight${deck.superimposedDeadPsf === null ? "" : ` and ${psfText(deck.superimposedDeadPsf)} superimposed dead load`}`;
  const short = `${deck.label} is on ${profile} composite deck and counts ${counted}, too little to include concrete.`;
  if (over.reduce((sum, { share }) => sum + share, 0) > SLIVER) {
    // A floor that only laps the edge isn't named, unless the cover is all narrow strips.
    const wide = over.filter(({ share }) => share > SLIVER);
    const all = (wide.length > 0 ? wide : over).map(({ floor }) => floor.of.label);
    const named = all.slice(0, 3).join(", ");
    const names = all.length > 3 ? `${named} and ${all.length - 3} more` : named;
    const many = all.length > 1;
    const state = many ? "state" : "states";
    const [phase, ...more] = bare.phases;
    const when = phase === undefined ? "" : ` in ${phase}${more.length > 0 ? ` and ${more.length} more phase${more.length > 1 ? "s" : ""}` : ""}`;
    const where = bare.unknown
      ? `${names} ${many ? "lie" : "lies"} on it and ${state} enough weight to be its concrete, but how much of it ${many ? "they cover" : "it covers"}${when} couldn't be worked out.`
      : when
        ? `${names} ${state} enough weight to be its concrete, but ${many ? "don't" : "doesn't"} cover all of it${when}.`
        : `Part of it is covered by ${names}, which ${state} enough weight to be its concrete.`;
    return `${short} ${where} Any other concrete on it${when && " then"} isn't in the beam, column or footing loads. Check what ${names} ${many ? "include" : "includes"} before adding weight here, or concrete may count twice.`;
  }
  const missing = `${short} Any concrete on it isn't in the beam, column or footing loads.`;
  return deck.slabOnDeck
    ? `${missing} State the deck and concrete together as its self-weight.`
    : `${missing} To count it, replace this deck with one arch.slab: On metal deck set to yes, the same span direction and use, and the deck, concrete and other dead load together as its self-weight.`;
}

/** Every floor whose stated weight or use leaves a load out of the path, or may put one in twice. */
export function floorWeightGaps(model: ModelState, frame: Frame): string[] {
  const out: string[] = [];
  // With no beam on its level, a span direction would change nothing.
  const unspanned = frame.unspannedFloors.filter((floor) => frame.beamsByLevel.has(floor.levelId));
  const bare = bareCompositeDecks(frame);
  if (bare.size > 0) {
    const lightest = Math.min(...STEEL_DECK_SDI_PROFILES.map(leastConcretePsf));
    const toppings: Topping[] = [...frame.decks, ...unspanned].filter((floor) => toppingPsf(floor) >= lightest);
    const decks = new Map(laid(model, [...bare.keys()]).map((deck) => [deck.of, deck] as const));
    const over = floorsOverDecks([...decks.values()], laid(model, toppings));
    const uncarried = new Set<string>();
    for (const [deck, { profile, least }] of bare) {
      const at = decks.get(deck);
      if (!at) continue;
      const here = (over.get(at) ?? []).filter(({ floor: { of } }) => of.id !== deck.id && toppingPsf(of) >= least && standTogether(model, deck, of));
      // A pour entered on a different level can physically cover a deck without
      // reaching its beams. Read the same cached tributary areas as the load walk.
      for (const { floor: { of }, flush } of here) {
        if (!flush || !("spanDirectionDeg" in of) || uncarried.has(of.id) || deckStrips(frame, of).size) continue;
        uncarried.add(of.id);
        out.push(`${of.label} lies on ${deck.label} but no beam receives its weight. Check its level and span direction.`);
      }
      const gap = concreteLeftOut(model, at, profile, here);
      if (gap) out.push(gap);
    }
  }
  for (const here of floorsBySpot(frame.decks).values()) {
    if (here.length < 2) continue;
    const used = laid(model, here.filter((d) => d.useId !== null && liveLoadRate(d.useId) !== null));
    used.forEach((current, i) => {
      const deck = current.of;
      let first: FrameDeck | undefined, separate: FrameDeck | undefined;
      for (let j = 0; j < i; j++) {
        const other = used[j];
        if (!other || !standTogether(model, other.of, deck)) continue;
        if (seatOf(current, other) === "flush" || seatOf(other, current) === "flush") {
          first = other.of;
          break;
        }
        separate ??= other.of;
      }
      if (!first && separate) out.push(`${separate.label} and ${deck.label} share a plan outline at different heights on one level. Check which beams receive both live loads. Use separate levels for separate storeys.`);
      if (first) out.push(`${first.label} and ${deck.label} cover the same area on one level and both state a use, so live load there may be counted twice. If they are one floor, enter it as one element.`);
    });
  }
  for (const floor of unspanned) {
    out.push(`${floor.label} states a self-weight of ${psfText(floor.selfWeightPsf)} but has no span direction, so no beam, column or footing gets it. Set its span direction if beams carry it, or state that it is on grade.`);
  }
  return out;
}
