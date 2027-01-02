// SPDX-License-Identifier: Apache-2.0
import { planAreaCoverage, signedPolygonArea, simplePolygonOverlapAreaMm2 } from "@permitzip/bim-kernel";
import type { Vec2 } from "@permitzip/bim-kernel/types";
import { measureIn } from "@permitzip/bim-units";
import { CONTACT_MM } from "./support-chain";

/** A floor as it lies in the building, mm. */
export interface LaidFloor {
  readonly outline: readonly Vec2[];
  /** Openings through it, drawn or hosted. */
  readonly holes: readonly (readonly Vec2[])[];
  readonly thicknessMm: number;
  /** The height of its top at a plan point. Its plane carries on past the outline. */
  readonly topAt: (p: Vec2) => number;
  /** The lowest and highest its top gets. */
  readonly topRange: { readonly lowMm: number; readonly highMm: number };
}
export interface FloorOver<F> {
  readonly floor: F;
  /** The part of the deck inside its outline, 0 to 1, openings or not. */
  readonly share: number;
  /** Whether it lies on the deck all over. False where it only touches it, as a floor with another slope does at one end: how much it covers isn't known. */
  readonly flush: boolean;
}
interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** Up to this share two floors only meet at an edge. Above its opposite, one covers the other. */
export const SLIVER = 0.01;
/** Less than this share is arithmetic, not floor. */
const NOISE = 1e-9;
/** How far a topping's underside may stand off the deck's top and still be on it, mm. A deck is often drawn at a nominal thickness, so contact is rarely exact. It is less than the least cover. */
const SEAT_MM = 50;
/** Decks are kept by the height of their tops in bands this deep, mm. */
const BAND_MM = 1000;

function boxOf(points: Iterable<Vec2>): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
  return { x0, y0, x1, y1 };
}

const ringAreaMm2 = (ring: readonly Vec2[]): number => Math.abs(signedPolygonArea(ring));

/**
 * Whether these floors, alone or together, cover the deck, less the deck's own openings. What they leave bare is measured
 * as one shape, so laps and openings count once. Null where that can't be measured: outlines that cross or pass 512 corners,
 * or a floor that isn't flush and could make the difference.
 */
export function coversAll(deck: LaidFloor, over: readonly FloorOver<LaidFloor>[]): boolean | null {
  // A sliver of gross area may exceed 1% of the deck left around a large opening.
  if (!deck.holes.length && over.some(({ floor, share, flush }) => flush && share >= 1 - SLIVER && floor.holes.length === 0)) return true;
  // Together they can't cover more than the sum of their shares.
  const gross = ringAreaMm2(deck.outline);
  const net = gross - deck.holes.reduce((sum, hole) => sum + ringAreaMm2(hole), 0);
  if (over.reduce((sum, o) => sum + o.share, 0) * gross < (1 - SLIVER) * net - NOISE * gross) return false;
  const flush = over.filter((o) => o.flush);
  const cover = planAreaCoverage(deck, [], flush.map(({ floor }) => floor));
  if (typeof cover === "string") return null;
  if (measureIn(cover.uncoveredArea, "mm2") <= (SLIVER + NOISE) * measureIn(cover.expectedArea, "mm2")) return true;
  return flush.length === over.length ? false : null;
}

/**
 * How a floor lies on a deck. It is seated at a point where its underside is no higher than the deck's top, and its own top
 * no lower. Flush: parallel to the deck and seated at every corner of the deck, or of the floor, so wherever they overlap.
 * Touching: the planes can meet, including between corners. Null: neither.
 */
export function seatOf(floor: LaidFloor, deck: LaidFloor): "flush" | "touching" | null {
  const seated = (rise: number): boolean => rise >= -SEAT_MM && rise - floor.thicknessMm <= SEAT_MM;
  const [over, under] = [floor.topRange, deck.topRange];
  // Two level floors are as far apart everywhere.
  if (over.lowMm === over.highMm && under.lowMm === under.highMm) return seated(over.highMm - under.highMm) ? "flush" : null;
  const riseAt = (p: Vec2): number => floor.topAt(p) - deck.topAt(p);
  const range = (points: readonly Vec2[]) => {
    let low = Infinity, high = -Infinity;
    for (const point of points) {
      const rise = riseAt(point);
      low = Math.min(low, rise);
      high = Math.max(high, rise);
    }
    return { low, high };
  };
  const a = range(deck.outline), b = range(floor.outline);
  // The difference between planes is linear. Its range over their overlap is
  // inside both ranges, even when the intersection passes between corners.
  const low = Math.max(a.low, b.low), high = Math.min(a.high, b.high);
  if (high < -SEAT_MM || low > floor.thicknessMm + SEAT_MM) return null;
  if ([a, b].some((r) => seated(r.low) && seated(r.high) && r.high - r.low <= CONTACT_MM)) return "flush";
  return "touching";
}

interface Square<D> { readonly x: number; readonly y: number; readonly decks: D[] }

/**
 * The decks of one band of height, by the grid squares they touch. The square's side is the root mean square of the decks' sizes,
 * so the decks fill at most nine squares each on average, however far apart they stand and however large one of them is.
 */
function decksBySquare<D extends LaidFloor>(decks: readonly D[]): (floor: Box) => Set<D> {
  const boxes = decks.map((deck) => ({ deck, box: boxOf(deck.outline) }));
  const side = Math.max(1, Math.sqrt(boxes.reduce((sum, { box }) => sum + Math.max(box.x1 - box.x0, box.y1 - box.y0) ** 2, 0) / decks.length));
  const spanOf = (box: Box): Box => ({ x0: Math.floor(box.x0 / side), y0: Math.floor(box.y0 / side), x1: Math.floor(box.x1 / side), y1: Math.floor(box.y1 / side) });
  const squares = new Map<string, Square<D>>();
  for (const { deck, box } of boxes) {
    const span = spanOf(box);
    for (let x = span.x0; x <= span.x1; x++) {
      for (let y = span.y0; y <= span.y1; y++) {
        const square = squares.get(`${x},${y}`);
        if (square) square.decks.push(deck);
        else squares.set(`${x},${y}`, { x, y, decks: [deck] });
      }
    }
  }
  return (floor) => {
    const span = spanOf(floor);
    const near = new Set<D>();
    // A floor far larger than the decks looks at the squares that hold one, not at every square under it.
    if ((span.x1 - span.x0 + 1) * (span.y1 - span.y0 + 1) > squares.size) {
      for (const { x, y, decks: here } of squares.values()) if (x >= span.x0 && x <= span.x1 && y >= span.y0 && y <= span.y1) for (const deck of here) near.add(deck);
      return near;
    }
    for (let x = span.x0; x <= span.x1; x++) for (let y = span.y0; y <= span.y1; y++) for (const deck of squares.get(`${x},${y}`)?.decks ?? []) near.add(deck);
    return near;
  };
}

const bandsOf = (lowMm: number, highMm: number): { readonly first: number; readonly last: number } => ({ first: Math.floor(lowMm / BAND_MM), last: Math.floor(highMm / BAND_MM) });

/**
 * The floors lying on each deck, whatever level they are entered on. Only floors that share a grid square and a band of
 * height with a deck are measured against it, so floors aren't compared pair by pair and the storeys of a tower don't
 * meet. Decks with nothing on them are left out.
 */
export function floorsOverDecks<D extends LaidFloor, F extends LaidFloor>(decks: readonly D[], floors: readonly F[]): Map<D, FloorOver<F>[]> {
  const out = new Map<D, FloorOver<F>[]>();
  const byBand = new Map<number, D[]>();
  for (const deck of decks) {
    const { first, last } = bandsOf(deck.topRange.lowMm, deck.topRange.highMm);
    for (let band = first; band <= last; band++) {
      const here = byBand.get(band);
      if (here) here.push(deck);
      else byBand.set(band, [deck]);
    }
  }
  const nearIn = new Map([...byBand].map(([band, here]) => [band, decksBySquare(here)] as const));
  for (const floor of floors) {
    const box = boxOf(floor.outline);
    const { first, last } = bandsOf(floor.topRange.lowMm - floor.thicknessMm - SEAT_MM, floor.topRange.highMm + SEAT_MM);
    const near = new Set<D>();
    for (let band = first; band <= last; band++) for (const deck of nearIn.get(band)?.(box) ?? []) near.add(deck);
    for (const deck of near) {
      const seat = seatOf(floor, deck);
      if (!seat) continue;
      const shared = simplePolygonOverlapAreaMm2(deck.outline, floor.outline);
      const share = shared > 0 ? shared / ringAreaMm2(deck.outline) : 0;
      if (share <= NOISE) continue;
      const list = out.get(deck);
      const lying = { floor, share, flush: seat === "flush" };
      if (list) list.push(lying);
      else out.set(deck, [lying]);
    }
  }
  return out;
}
