// SPDX-License-Identifier: Apache-2.0
import { OutlineGrid } from "../outline-grid";
import { linkedElementKey, REFERENCE_GRID_MM } from "../reference-geometry/index-geometry";
import { closestSegmentPair3 } from "../segment-distance3";
import { isLinkedSpace, summarizeLinkedModels } from "../surfaces/linked-models";
import { linkedBodyBounds, type LinkedSurfaceSource } from "../surfaces/surfaces-at";
import type { ModelState, Vec2 } from "../types";
import { segmentOutlineDistance } from "./path-of-travel";
import type { HeightBand } from "./plan-obstacles";

/**
 * Linked models on a way someone walks, or a place they stand. A linked body is only an outline here: an opening in
 * it can't be seen, so one that is near makes an answer unknown and never blocked. A linked model that wasn't read is
 * unknown everywhere, never absent.
 */
export interface LinkedTravelReads {
  /** What the host read of the linked models. */
  readonly linked?: readonly LinkedSurfaceSource[];
  /** Names of linked models that weren't read, or not all of them. */
  readonly linkedUnread?: readonly string[];
  /** The host could not supply every linked body, even if it named no unread links. */
  readonly linkedIncomplete?: boolean;
  /** The host listed every linked model. Without it, a link marked `verifiedEmpty` still counts as unread. */
  readonly linkedInventoryComplete?: boolean;
  /** Ids of elements and linked bodies that a person checked and found out of the way. */
  readonly setAside?: readonly string[];
}

export interface LinkedTravel {
  /** Linked models that weren't read, or not all of them. While any is listed, nothing is clear. */
  readonly unread: readonly string[];
  readonly aside: ReadonlySet<string>;
  /** The ids set aside that are linked bodies. */
  readonly linkedAside: readonly string[];
  /** Linked bodies in the band above the level's floor within `reachMm` of a route, or of one point, as `linked:<link>:<GlobalId>`. */
  near(levelId: string, route: readonly Vec2[], reachMm: number, band: HeightBand): readonly string[];
}

/** A linked body that could stand in a way, in plan and in height. */
interface LinkedBody {
  readonly key: string; readonly outline: readonly Vec2[]; readonly z0: number; readonly z1: number;
  readonly fitted?: { readonly hull: readonly Vec2[]; readonly from: Vec2; readonly to: Vec2; readonly radius: number };
}
interface LinkedRead {
  readonly grid: OutlineGrid<LinkedBody>;
  readonly occurrences: ReadonlyMap<string, number>;
}

// One plan index per immutable host snapshot. Reference snapping would discard
// bodies outside its class rules and coalesce duplicate IFC ids.
const indexedLinks = new WeakMap<LinkedSurfaceSource, LinkedRead>();

function linkedBodies(source: LinkedSurfaceSource): LinkedRead {
  const held = indexedLinks.get(source);
  if (held) return held;
  const grid = new OutlineGrid<LinkedBody>(REFERENCE_GRID_MM, () => false);
  const occurrences = new Map<string, number>();
  for (const e of source.elements) {
    if (isLinkedSpace(e)) continue;
    const key = linkedElementKey({ sourceId: source.linkId ?? source.modelId, globalId: e.globalId });
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    const [x0, y0, z0, x1, y1, z1] = linkedBodyBounds(e), hull = e.hull ?? [], ring: Vec2[] = [];
    for (let i = 0; i + 1 < hull.length; i += 2) ring.push({ x: hull[i] ?? 0, y: hull[i + 1] ?? 0 });
    // Index the fitted extent as well as the mesh. An inscribed hull can stop a cell short.
    const bounds = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    if (ring.length >= 3 && e.straight?.shape === "round") {
      const { from, to, widthMm } = e.straight;
      grid.add({ key, outline: bounds, z0, z1, fitted: {
        hull: ring, from: { x: from[0], y: from[1] }, to: { x: to[0], y: to[1] }, radius: widthMm / 2,
      } });
    } else grid.add({ key, outline: ring.length >= 3 ? ring : bounds, z0, z1 });
  }
  const read = { grid, occurrences };
  indexedLinks.set(source, read);
  return read;
}

/** Whether the host read this link and knows nothing is in it. */
const knownEmpty = (source: LinkedSurfaceSource, reads: LinkedTravelReads): boolean =>
  source.verifiedEmpty === true && reads.linkedInventoryComplete === true && !source.partlyRead && !source.elements.length;

/** The linked models a check that reads `reads` can't answer for: unread, partly read, or named in the model and not supplied. */
export function unreadLinkedModels(model: Pick<ModelState, "elements">, reads: LinkedTravelReads = {}): string[] {
  const unread = new Set(reads.linkedUnread), supplied = new Set<string>();
  for (const source of reads.linked ?? []) {
    supplied.add(source.modelId);
    if (source.linkId) supplied.add(source.linkId);
    if (source.partlyRead || (!source.elements.length && !knownEmpty(source, reads))) unread.add(source.label || source.linkId || source.modelId);
  }
  if (reads.linkedIncomplete && !unread.size) unread.add("some not named");
  for (const ref of summarizeLinkedModels([], model.elements)) if (!supplied.has(ref.id)) unread.add(ref.name);
  return [...unread].sort();
}

/** Every linked model a check that looks at this model's own solids leaves out: those it names, and those the host read that aren't empty. */
export function linkedModelsLeftOut(model: Pick<ModelState, "elements">, reads: LinkedTravelReads = {}): string[] {
  const supplied = (reads.linked ?? []).filter((source) => !knownEmpty(source, reads)).map((source) => source.label || source.linkId || source.modelId);
  return [...new Set([...unreadLinkedModels(model, reads), ...supplied])].sort();
}

/** Reads the linked models once for any number of routes. Refuses an id to set aside that names nothing, or more than one thing. */
export function linkedTravel(model: Pick<ModelState, "elements">, reads: LinkedTravelReads): LinkedTravel | { readonly refused: string } {
  const links = (reads.linked ?? []).map(linkedBodies), linkedAside: string[] = [], gone: string[] = [];
  const aside = new Set(reads.setAside);
  for (const id of aside) {
    const matches = links.reduce((n, link) => n + (link.occurrences.get(id) ?? 0), 0);
    if (matches > 1 || (matches && model.elements[id])) return { refused: `${id} names more than one thing. Give a unique id to set aside.` };
    if (matches) linkedAside.push(id);
    else if (model.elements[id] === undefined) gone.push(id);
  }
  if (gone.length > 0) return { refused: `${gone.join(", ")} to set aside ${gone.length === 1 ? "isn't" : "aren't"} in the model.` };
  return {
    unread: unreadLinkedModels(model, reads), aside, linkedAside,
    near(levelId, route, reachMm, band) {
      const level = model.elements[levelId], base = level?.kind === "level" ? level.elevationMm : 0;
      const near = new Set<string>();
      for (const { grid } of links) {
        for (const body of grid.candidates(route, reachMm)) {
          if (body.z1 <= base + band.bottomMm || body.z0 >= base + band.topMm || aside.has(body.key)) continue;
          if (route.some((p, i) => { const a = route[i - 1] ?? (route.length === 1 ? p : undefined); return a !== undefined && nearLinkedBody(a, p, body, reachMm); })) near.add(body.key);
        }
      }
      return [...near].sort();
    },
  };
}

/** Why linked models leave an answer open, in words: "2 linked bodies stand on it, …; linked models weren't fully read (X)". Empty when they don't. */
export function linkedDoubts(near: readonly string[], unread: readonly string[]): string[] {
  return [
    ...(near.length > 0 ? [`${near.length} linked ${near.length === 1 ? "body stands" : "bodies stand"} on it, and an opening in one can't be seen from here`] : []),
    ...(unread.length > 0 ? [`linked models weren't fully read (${unread.slice(0, 3).join(", ")}${unread.length > 3 ? ` and ${unread.length - 3} more` : ""})`] : []),
  ];
}

/** Whether a stretch passes within `nearMm` of a convex outline. */
export function crossesNear(a: Vec2, b: Vec2, ring: readonly Vec2[], nearMm: number): boolean {
  const beyond = (axis: "x" | "y"): boolean => ring.every((p) => p[axis] > Math.max(a[axis], b[axis]) + nearMm) || ring.every((p) => p[axis] < Math.min(a[axis], b[axis]) - nearMm);
  return !beyond("x") && !beyond("y") && segmentOutlineDistance(a, b, ring) < nearMm;
}

/** Keep observed geometry. For round services also check the fitted radius in
 * plan, bounded by the measured ends. A near miss at a sloped end may need review. */
function nearLinkedBody(a: Vec2, b: Vec2, body: LinkedBody, nearMm: number): boolean {
  const fit = body.fitted;
  if (!fit) return crossesNear(a, b, body.outline, nearMm);
  if (crossesNear(a, b, fit.hull, nearMm)) return true;
  if (!crossesNear(a, b, body.outline, nearMm)) return false;
  const { distanceSquared } = closestSegmentPair3({ ...a, z: 0 }, { ...b, z: 0 }, { ...fit.from, z: 0 }, { ...fit.to, z: 0 });
  return distanceSquared < (nearMm + fit.radius) ** 2;
}
