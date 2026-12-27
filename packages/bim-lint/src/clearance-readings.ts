// SPDX-License-Identifier: Apache-2.0
/**
 * How close an element comes to what stands near it, read the way the soft
 * clash check reads it, for a sheet or a schedule to print. A round or oval
 * section is measured on corners that sit on its curve, so a gap is a range:
 * the least the real gap can be, and the gap measured on the corners.
 */
import { elementValues, isLiveElement, linksOf, modelLevels, normalizeLevelName, resolveField, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { aabbOverlap, clearanceGap, facetDepthMm, growAabb, type Aabb } from "./geometry/convex";
import { elementName, elementShape, type BodyRole, type ElementShape } from "./shapes";

type Elements = ModelState["elements"];

export interface ClearanceReading {
  readonly id: string;
  readonly name: string;
  /** The clearance this pair is held to: between services, or to the structure. */
  readonly clearanceMm: number;
  /** Measured on the sampled corners: the most the real gap can be. */
  readonly gapMm: number;
  /** The least the real gap can be. Equal to `gapMm` when both bodies are exact. */
  readonly leastMm: number;
}

export interface ClearanceReadings {
  /** Each body within its clearance, by the least its real gap can be, nearest first. */
  readonly readings: readonly ClearanceReading[];
  /**
   * Elements whose body couldn't be worked out, nearby or anywhere when where
   * they stand isn't known either. An empty `readings` beside any of these is
   * not clear.
   */
  readonly unread: readonly string[];
}

export interface ClearanceReadingOptions {
  /** Between services. Default 1 in., as the soft clash check. */
  readonly softClearanceMm?: number;
  /** To walls, roofs and structure. Default 2 in., as the soft clash check. */
  readonly structureClearanceMm?: number;
}

interface Placed {
  readonly el: BimElement;
  readonly shape: ElementShape;
}

const STRUCTURE: ReadonlySet<BodyRole> = new Set(["architecture", "structure", "roof"]);
interface PlacedIndex {
  readonly placed: readonly Placed[];
  /** Elements whose shape couldn't be worked out, so where they stand isn't known. */
  readonly unplaced: readonly string[];
}

const indexes = new WeakMap<Elements, PlacedIndex>();

/** Every element's broad box, once per version of the elements. */
function placedOf(elements: Elements): PlacedIndex {
  const known = indexes.get(elements);
  if (known) return known;
  const heights = new Map<string, number>();
  for (const l of modelLevels({ elements })) {
    heights.set(l.name, l.elevationMm);
    heights.set(`~${normalizeLevelName(l.name)}`, l.elevationMm);
  }
  const heightOf = (name: string) => heights.get(name) ?? heights.get(`~${normalizeLevelName(name)}`) ?? null;
  const placed: Placed[] = [];
  const unplaced: string[] = [];
  for (const el of elementValues(elements)) {
    if (!isLiveElement(el)) continue;
    try {
      const shape = elementShape(elements, el, heightOf);
      if (shape && shape.layer === undefined) placed.push({ el, shape });
    } catch {
      // not skipped: listed in `unread`, which a reader must not take as clear
      unplaced.push(el.id);
    }
  }
  const index = { placed, unplaced };
  indexes.set(elements, index);
  return index;
}

/** The clash check's short name, or the kind and mark where that is only the element's id. */
function nameOf(elements: Elements, el: BimElement): string {
  const name = elementName(elements, el);
  if (name !== el.id) return name;
  const field = resolveField(elements, el.id, "mark").value;
  const values = "values" in el && el.values && typeof el.values === "object" ? (el.values as Readonly<Record<string, unknown>>) : {};
  const mark = typeof field === "string" && field.trim() ? field : values["mark"];
  return typeof mark === "string" && mark.trim() ? `${el.kind.replace(/_/g, " ")} ${mark.trim()}` : name;
}

/**
 * Each body within its clearance of element `id`, by the least its real gap
 * can be, nearest first. Pieces joined to it end to end are left out, as the
 * clash check leaves them. Readings are empty when the element has no body or
 * nothing is that near; `unread` names what couldn't be measured.
 */
export function clearanceReadings(elements: Elements, id: string, options: ClearanceReadingOptions = {}): ClearanceReadings {
  const soft = options.softClearanceMm ?? 25.4;
  const structure = options.structureClearanceMm ?? 50.8;
  const { placed, unplaced } = placedOf(elements);
  const unread = unplaced.filter((u) => u !== id);
  const own = placed.find((p) => p.el.id === id);
  if (!own) return { readings: [], unread };
  const joined = new Set<string>(linksOf(own.el).map(([, ref]) => ref.elementId as string));
  const pieces = own.shape.pieces();
  if (!pieces.length) return { readings: [], unread };
  const reach: Aabb = growAabb(own.shape.box, Math.max(soft, structure) + facetDepthMm(pieces));
  const out: ClearanceReading[] = [];
  for (const other of placed) {
    if (other === own || joined.has(other.el.id) || linksOf(other.el).some(([, ref]) => ref.elementId === id)) continue;
    if (!aabbOverlap(other.shape.box, reach)) continue;
    const clearanceMm = STRUCTURE.has(other.shape.role) ? structure : soft;
    let theirs;
    try {
      theirs = other.shape.pieces();
    } catch {
      // not skipped: listed in `unread`, which a reader must not take as clear
      unread.push(other.el.id);
      continue;
    }
    if (!theirs.length) continue;
    const g = clearanceGap(pieces, theirs, clearanceMm);
    const gapMm = g.kind === "overlap" ? 0 : g.gapMm, leastMm = g.kind === "overlap" ? 0 : g.leastMm;
    if (leastMm >= clearanceMm) continue;
    out.push({ id: other.el.id, name: nameOf(elements, other.el), clearanceMm, gapMm, leastMm });
  }
  out.sort((a, b) => a.leastMm - b.leastMm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { readings: out, unread: unread.sort() };
}
