import {
  areaConvexPieces as convexPiecesOf,
  boundingElementRow,
  clipConvexHalfPlane as clipHalfPlane,
  convexIntersectionArea as areaShared,
  detectRoomsFromWalls,
  distanceToOutline as distanceTo,
  elementKeys,
  elementSlots,
  elementLevel,
  elementValues,
  elementsOfKind,
  faceHoldsUp,
  isFloorAreaSlab,
  isLiveElement,
  LINE_JOIN_POINT,
  notingReads,
  outlineAreaMm2 as outlineArea,
  pointInOutline as isPointIn,
  polygonBounds as boundsOf,
  previewRoomFromWalls,
  readingKinds,
  recordSlots,
  resolveElementMaterial,
  roomBody,
  segmentsProperlyCross as doCross,
  selfIntersects as crossesItself,
  signedPolygonArea as signedArea,
  slabTop as topOf,
  slabTopAt as topAt,
  slabTopRange as topRange,
  structureAboveAt,
  surfaceFaceKinds,
  surfaceFaceRow,
  wallSpan,
  type BimElement,
  type ElementId,
  type ModelState,
  type Room,
  type Slab,
  type Space,
  type Vec2,
  type Wall,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-pack/runtime";
import { isCounting, isTooLong, tally, within, type Effort } from "./effort";
import { containsOutline } from "./site-containment";

type Elements = ModelState["elements"];

/** A floor's top can sit this far from the datum of its level, or of the rooms on it (a slab recess, a dock, a topping), mm. */
const FLOOR_STEP_MM = 1000;
/** Heights closer than this are the same: one worked out from a slope and a far coordinate is never exact. A tie is then left open. */
const SAME_HEIGHT_MM = 0.01;
/** A wall no taller than this on a deck is a parapet or a curb, not a storey, mm. */
const PARAPET_MAX_MM = 1500;
/** Plan overlap below this is two edges that meet, mm². */
export const MIN_OVERLAP_MM2 = 100_000;
/** How far apart a wall is sampled to see whether it runs over a slab, mm. */
const WALL_STEP_MM = 300;
/** A wall longer than this is damaged, mm. Where it ran isn't known then. */
const MAX_WALL_MM = 2_000_000;
/** So is a wall thicker than this, mm. */
const MAX_WALL_THICKNESS_MM = 100_000;
/** A pad lies within this of the floor it serves, mm. */
const PAD_REACH_MM = 1000;
/** A pad is at most this share of the floor it serves. A bigger slab could be a wing with no walls yet. */
export const PAD_SHARE = 0.25;
/** A slab whose top is no higher than this over another's is not over it, as `structureAboveAt` reads it, mm. */
const REST_MM = 50;
/** A wall's centreline this close to a slab's edge is on the edge, mm. */
const EDGE_MM = 25;

/** Paving, walks, lawns and beds: slabs the site is made of, never a building's floor. */
export function isSiteSlab(elements: Elements, slab: Slab): boolean {
  return !isFloorAreaSlab(elements, slab) || slab.partition?.discipline === "civil" || slab.id.startsWith("site-slab-")
    || (typeof slab.typeId === "string" && slab.typeId.startsWith("type-slab-civil"));
}

/** A slab that could be a building's floor: not a roof, and not the site's own paving, walks, lawns or beds. */
export function isBuildingSlab(elements: Elements, slab: Slab): boolean {
  if (isSiteSlab(elements, slab)) return false;
  return !("role" in slab && slab.role === "roof");
}

/** True when a stored corner has coordinates. A damaged file can hold null in place of a whole corner. */
export function hasCoordinates(corner: unknown): corner is Vec2 {
  return typeof corner === "object" && corner !== null && "x" in corner && "y" in corner
    && Number.isFinite(corner.x) && Number.isFinite(corner.y);
}

/** True for a list of three corners or more, all with coordinates. */
export function isWholeOutline(stored: readonly Vec2[]): boolean {
  if (!Array.isArray(stored) || stored.length < 3) return false;
  tally(stored.length);
  // Not every(), which skips an empty slot.
  for (const corner of stored) if (!hasCoordinates(corner)) return false;
  return true;
}

// The kernel's geometry, counted.
const pointInOutline: typeof isPointIn = (p, outline) => { tally(outline.length); return isPointIn(p, outline); };
const distanceToOutline: typeof distanceTo = (p, outline) => { tally(4 * outline.length); return distanceTo(p, outline); };
const segmentsProperlyCross: typeof doCross = (a, b, c, d) => { tally(2); return doCross(a, b, c, d); };
const selfIntersects: typeof crossesItself = (outline) => { tally(20 * outline.length + outline.length ** 2 / 8); return crossesItself(outline); };
const clipConvexHalfPlane: typeof clipHalfPlane = (ring, side, crossing) => { tally(4 * ring.length); return clipHalfPlane(ring, side, crossing); };
const convexIntersectionArea: typeof areaShared = (a, b) => { tally(4 * (a.length + 2) * b.length); return areaShared(a, b); };
const polygonBounds: typeof boundsOf = (outline) => { tally(2 * outline.length); return boundsOf(outline); };
const signedPolygonArea: typeof signedArea = (outline) => { tally(outline.length); return signedArea(outline); };
const outlineAreaMm2: typeof outlineArea = (outline) => { tally(outline.length); return outlineArea(outline); };
/** A slope starts from the lowest corner. */
const slabTop: typeof topOf = (slab) => { tally(20 + slab.outline.length); return topOf(slab); };
const slabTopAt: typeof topAt = (slab, p) => { tally(20 + slab.outline.length); return topAt(slab, p); };
const slabTopRange: typeof topRange = (slab) => { tally(20 + 2 * slab.outline.length); return topRange(slab); };
/** It goes through the sides at each height where a corner is. */
function areaConvexPieces(outline: readonly Vec2[]): Vec2[][] {
  if (isCounting()) {
    const heights = Float64Array.from(outline, (p) => p.y).sort(), placeOf = (y: number): number => firstWhere(heights.length, (i) => (heights[i] ?? 0) >= y);
    const places = outline.map((p) => placeOf(p.y));
    tally(10 * places.reduce((sum, place, i) => sum + 10 + Math.abs(place - (places[(i + 1) % places.length] ?? place)), 0));
  }
  return convexPiecesOf(outline);
}

type Pieces = readonly (readonly Vec2[])[];
interface Shape {
  readonly outline: readonly Vec2[];
  readonly areaMm2: number;
  readonly pieces: Pieces;
  /** Round the outline. */
  readonly box: Box;
}
interface Floor extends Shape {
  readonly slab: Slab;
  readonly topMm: number;
  /** Its top above its own level, mm. */
  readonly raisedMm: number;
  /** A corner has no coordinates, so the shape is only what its other corners give. */
  readonly damaged: boolean;
}
interface RoomFloor extends Shape {
  readonly floorMm: number;
  /** The room or space and its stored outline, when a corner is lost: without an inside corner, the rest covers more than the room did. */
  readonly damaged?: { readonly el: Room | Space; readonly stored: readonly Vec2[] };
}
interface StoreyWall {
  readonly id: ElementId;
  readonly levelId?: ElementId;
  readonly a: Vec2;
  readonly b: Vec2;
  readonly baseMm: number;
  /** The kernel can trace rooms round it. */
  readonly isSound: boolean;
}

/** The slab with only its sound corners: the slab itself when every corner is there. */
export function withSoundCorners(slab: Slab): Slab {
  tally(20);
  if (!Array.isArray(slab.outline)) return { ...slab, outline: [] };
  tally(slab.outline.length);
  // Array.every skips holes in a sparse ring. A missing index is also a missing corner.
  for (const corner of slab.outline) {
    if (!hasCoordinates(corner)) return { ...slab, outline: slab.outline.filter(hasCoordinates) };
  }
  return slab;
}

/** The shape of an outline's sound corners. Fewer than three give a shape with no area, which nothing overlaps. */
function shapeOf(stored: readonly Vec2[]): Shape {
  const outline = stored.filter(hasCoordinates);
  return { outline, areaMm2: outlineAreaMm2(outline), pieces: outline.length >= 3 ? areaConvexPieces(outline) : [], box: boxOf(outline) };
}

/** The area two outlines share, mm². */
export function sharedAreaMm2(a: readonly Vec2[], b: readonly Vec2[]): number {
  const [p, q] = [shapeOf(a), shapeOf(b)];
  return p.pieces.reduce((sum, one) => sum + piecesNear(one, q.pieces).reduce((all, { ring }) => all + Math.abs(convexIntersectionArea(one, ring)), 0), 0);
}

function overlaps(a: Shape, b: Shape): boolean {
  // A room that lost most of its corners has no pieces, and there can be thousands of those for each slab.
  if (a.pieces.length === 0 || b.pieces.length === 0 || gapOf(a.box, b.box) > 0) return false;
  let shared = 0;
  for (const p of a.pieces) for (const q of b.pieces) {
    shared += Math.abs(convexIntersectionArea(p, q));
    if (shared > MIN_OVERLAP_MM2) return true;
  }
  return false;
}

/** How the smallest overlap may be split over the two sides of a lost inside corner. */
const OVERLAP_SPLITS = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];

/** Where an outside corner is tried, as shares of the distance between the corners beside it: along that line and out from it. */
const OUTSIDE_CORNERS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].flatMap((on) => [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.7, 1, 2].map((out) => [on, out] as const));

/** The lowest and the highest of a list of any length: `Math.min(...list)` runs out of stack on a long one. */
export const lowestOf = (values: readonly number[]): number => values.reduce((a, b) => Math.min(a, b), Infinity);
export const highestOf = (values: readonly number[]): number => values.reduce((a, b) => Math.max(a, b), -Infinity);

const areaOf = (rings: Pieces): number => rings.reduce((sum, ring) => sum + Math.abs(signedPolygonArea(ring)), 0);

/** What a convex piece shares with another. */
function clipTo(piece: readonly Vec2[], other: readonly Vec2[]): readonly Vec2[] {
  const turn = Math.sign(signedPolygonArea(other));
  return other.reduce<readonly Vec2[]>((ring, a, i) => {
    const b = other[(i + 1) % other.length] ?? a;
    return clipConvexHalfPlane(ring, (p) => turn * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)));
  }, piece);
}

interface BoxedPiece {
  readonly ring: readonly Vec2[];
  readonly min: Vec2;
  readonly max: Vec2;
  /** Its place in the list. */
  readonly at: number;
}
/** The boxes round some pieces, from south to north, with the furthest north any of them reaches so far. Worked out once for each list. */
const boxesOf = oncePerThing((pieces: Pieces): { readonly boxed: readonly BoxedPiece[]; readonly reach: readonly number[]; readonly isOrdered: boolean } => {
  tally(200 * pieces.length);
  const boxed = pieces.flatMap((ring, at) => { const box = polygonBounds(ring); return box ? [{ ring, at, ...box }] : []; }).sort((a, b) => a.min.y - b.min.y);
  let furthest = -Infinity;
  return { boxed, reach: boxed.map((q) => (furthest = Math.max(furthest, q.max.y))), isOrdered: boxed.every((q) => Number.isFinite(q.max.y - q.min.y)) };
});
/** The first place in a list where this holds, when it holds for all after it. */
function firstWhere(length: number, holds: (i: number) => boolean): number {
  let from = 0, to = length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (holds(middle)) to = middle; else from = middle + 1;
  }
  return from;
}
/** The pieces of an area whose boxes meet the box round this one. In a detailed outline most don't. */
function piecesNear(piece: readonly Vec2[], pieces: Pieces): readonly BoxedPiece[] {
  const { boxed, reach, isOrdered } = boxesOf(pieces), p = polygonBounds(piece);
  if (!p) return [];
  const near = isOrdered && Number.isFinite(p.max.y - p.min.y) ? boxed.slice(firstWhere(boxed.length, (i) => (reach[i] ?? 0) >= p.min.y), firstWhere(boxed.length, (i) => (boxed[i]?.min.y ?? 0) > p.max.y)) : boxed;
  tally(60 + 4 * near.length);
  return near.filter((q) => !(p.min.x > q.max.x || p.max.x < q.min.x || p.min.y > q.max.y || p.max.y < q.min.y)).sort((q, r) => q.at - r.at);
}
/** What the pieces of two areas share. */
const sharedPieces = (a: Pieces, b: Pieces): Pieces => a.length > b.length ? sharedPieces(b, a) : a.flatMap((piece) => piecesNear(piece, b).map(({ ring }) => clipTo(piece, ring)).filter((ring) => ring.length > 2));
/** As `overlaps`, but quick for detailed outlines. Only for what a repair could give: the sums can differ in their last digits. */
function couldOverlap(a: Shape, b: Shape): boolean {
  if (a.pieces.length === 0 || b.pieces.length === 0 || gapOf(a.box, b.box) > 0) return false;
  const [few, many] = a.pieces.length > b.pieces.length ? [b.pieces, a.pieces] : [a.pieces, b.pieces];
  let shared = 0;
  return few.some((piece) => piecesNear(piece, many).some(({ ring }) => (shared += convexIntersectionArea(piece, ring)) > MIN_OVERLAP_MM2));
}

/** True when an outline that lost the corner between two others crosses or touches itself without it. It can then cover a recess the whole outline went round. */
const meetsItself = (sound: readonly Vec2[], before: Vec2, after: Vec2): boolean =>
  selfIntersects(sound) || sound.some((p) => p !== before && p !== after && distanceToOutline(p, [before, after]) <= 1);

/** True when every corner that still has both its neighbours is square. The plan is then taken for one with square corners. */
function isSquarePlan(corners: readonly unknown[], at: number): boolean {
  for (let i = 2; i < corners.length - 1; i++) {
    const [a, b, c] = [i - 1, i, i + 1].map((k) => corners[(at + k) % corners.length]);
    if (!hasCoordinates(a) || !hasCoordinates(b) || !hasCoordinates(c)) return false;
    const u = { x: a.x - b.x, y: a.y - b.y }, v = { x: c.x - b.x, y: c.y - b.y };
    if (Math.abs(u.x * v.x + u.y * v.y) > 0.02 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) return false;
  }
  return true;
}

/** The outline with its lost corner where the sides beside it make it, and the corners next to it, square. Undefined when nowhere does, or when it would cross itself there. */
function withSquareCorner(corners: readonly unknown[], at: number): readonly Vec2[] | undefined {
  const [a, before, after, d] = [-2, -1, 1, 2].map((k) => corners.at((at + k) % corners.length));
  const sound = corners.filter(hasCoordinates);
  if (sound.length !== corners.length - 1 || !hasCoordinates(a) || !hasCoordinates(before) || !hasCoordinates(after) || !hasCoordinates(d)) return undefined;
  const u = { x: before.x - a.x, y: before.y - a.y }, v = { x: d.x - after.x, y: d.y - after.y };
  const turn = u.x * v.y - u.y * v.x;
  if (Math.abs(turn) <= 0.02 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) return undefined;
  const t = ((after.x - before.x) * v.x + (after.y - before.y) * v.y) / turn;
  const ring = sound.toSpliced(at, 0, { x: before.x - u.y * t, y: before.y + u.x * t });
  return selfIntersects(ring) ? undefined : ring;
}

/** True when all of what is left is on one side of the line between the lost corner's neighbours, so a corner far out on that side would go round it. */
const isBite = (sound: readonly Vec2[], deep: (p: Vec2) => number): boolean => sound.every((p) => deep(p) > -1);

/** What `read` gives for something that isn't changed, worked out once. */
function oncePerThing<K extends object, T>(read: (list: K) => T): (list: K) => T {
  const known = new WeakMap<K, { readonly value: T }>();
  return (list) => {
    const held = known.get(list) ?? { value: read(list) };
    known.set(list, held);
    return held.value;
  };
}

/** How many entries all lists in a record have together. */
const entriesOf = (value: unknown, depth = 0): number => typeof value !== "object" || value === null || depth > 8 ? 0
  : Object.values(value).reduce<number>((sum, one) => sum + entriesOf(one, depth + 1), Array.isArray(value) ? value.length : 0);

/** What `work` gives for each record, outline or level, worked out once: with a damaged record it is asked again for every repair. */
export function oncePer<K, T>(work: (key: K) => T): (key: K) => T {
  const known = new Map<K, { readonly value: T }>();
  return (key) => {
    const held = known.get(key) ?? { value: work(key) };
    known.set(key, held);
    return held.value;
  };
}

/** The model behind a view that notes what is read. Any other model is its own. */
const behind = (elements: Elements): Elements => readingKinds(elements, []);
/** The same elements under the same keys, in an object of its own. */
function copyOf(elements: Elements): Elements {
  const copy = { ...elements };
  // The kernel indexes a model once. Until then its lists also hold what is stored as nothing.
  recordSlots(copy);
  return copy;
}
const areSame = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((part, i) => part === b[i]);
/** The records in their order. A key that held nothing and was filled later is listed twice, and its record is in the last place. */
function settled(elements: Elements, keys: readonly string[]): Elements {
  const last = [...new Set(keys.toReversed())].reverse();
  // A key that holds nothing can have the name of something every object has.
  return Object.fromEntries(last.flatMap((key): (readonly [string, BimElement])[] => { const el = Object.hasOwn(elements, key) ? elements[key] : undefined; return el ? [[key, el]] : []; }));
}
/** A model at rest, and what was in it. `asked` is how often it was the same since. */
interface AtRest {
  readonly model: Elements;
  readonly keys: readonly string[];
  readonly values: readonly BimElement[];
  readonly asked: number;
  /** The kernel's own table of a preview, which is another one after any write. */
  readonly slots?: ReturnType<typeof elementSlots>;
}
/** Going over a whole preview this often is fine. Something asked for every lot or row is asked more, and then the kernel's table tells. */
const OFTEN = 3;
/**
 * The elements in an object that nobody writes to. For a preview of an edit that is a copy of what it holds now, the same one until it
 * changes: the kernel keeps what it read from a record, so after a write it could still go by what the preview held before. A revision
 * made from a preview can list a key twice too, and then can't be listed. Any other model is given back.
 */
function atRest(elements: Elements): Elements {
  if (behind(elements) !== elements) return elements;
  const known = activePackSet().memo("civil.atRest", () => new WeakMap<Elements, AtRest>()), held = known.get(elements);
  const isFixed = recordSlots(elements) !== null;
  if (held && (isFixed || (held.slots && held.slots === elementSlots(elements)))) return held.model;
  const keys = elementKeys(elements), values = isFixed ? [] : elementValues(elements);
  if (held && areSame(held.keys, keys) && areSame(held.values, values)) {
    const asked = held.asked + 1;
    known.set(elements, { ...held, asked, ...(asked >= OFTEN ? { slots: elementSlots(elements) } : {}) });
    return held.model;
  }
  const model = isFixed && new Set(keys).size === keys.length ? elements : settled(elements, keys);
  known.set(elements, { model, keys: isFixed ? [] : keys, values, asked: 0 });
  return model;
}
/** What `work` gives for `held`, which has the elements `elements` has. If that is a view that notes what is read, it notes what `work` reads. */
function readFrom<T>(held: Elements, elements: Elements, work: (elements: Elements) => T): T {
  if (behind(elements) === elements) return work(held);
  const noted = notingReads(held);
  try {
    return work(noted.elements);
  } finally {
    const { ids, kinds, hosts, all } = noted.reads();
    readingKinds(elements, [...kinds]);
    for (const id of ids) Reflect.has(elements, id);
    // Listing a preview can stop, but it is noted first.
    if (all || hosts) readOr(() => Object.keys(elements), []);
  }
}

type Held = Pick<ModelState, "elements">;
/** What `work` gives for a model whose elements are at rest as `now`. */
const workAt = <T>(model: Held, now: Elements, work: (model: Held) => T): T =>
  now === behind(model.elements) ? work(model) : readFrom(now, model.elements, (elements) => work({ elements }));
/** What `work` gives for a model, from a copy when that can still be written to. */
export const whenSettled = <T>(model: Held, work: (model: Held) => T): T => workAt(model, atRest(behind(model.elements)), work);

/** What `work` gives for a model, worked out once for each revision and set of add-ons: an add-on can say which slabs are floors. */
export function oncePerRevision<T>(id: string, work: (model: Held) => T): (model: Held) => T {
  return (model) => {
    const { elements } = model, from = behind(elements), now = atRest(from), key = elements === from ? now : elements;
    const known = activePackSet().memo(id, () => new WeakMap<Elements, { readonly value: T; readonly now: Elements }>()), held = known.get(key);
    if (held?.now === now) return held.value;
    const value = workAt(model, now, work);
    known.set(key, { value, now });
    return value;
  };
}

const NO_CORNERS: readonly Vec2[] = [];
/** What `read` gives for a stored outline, worked out once: every slab near a damaged outline asks the same of it. Anything but a list is read as an empty one. */
function oncePerOutline<T>(read: (stored: readonly Vec2[]) => T): (stored: unknown) => T {
  const known = oncePerThing(read);
  return (stored) => known(Array.isArray(stored) ? stored : NO_CORNERS);
}

/**
 * Whether an outline crosses itself with its lost corner at a point. Only the two sides there are new, so the others are compared with
 * each other once. Many points are tried, and the kernel compares all sides at the same x.
 */
const crossesWith = oncePerOutline((stored): ((corner: Vec2) => boolean) => {
  const corners = Array.from<unknown>(stored), at = corners.findIndex((c) => !hasCoordinates(c)), sound = corners.filter(hasCoordinates);
  // From the corner after the lost one round to the corner before it.
  const path = [...sound.slice(at), ...sound.slice(0, at)], last = path.length - 2;
  // There and back again, which has no side between its ends. Then it crosses itself wherever the lost corner was.
  if (selfIntersects(sound) && selfIntersects([...path, ...path.slice(1, -1).reverse()])) return () => true;
  return (corner) => { tally(4 * path.length); return path.some((c, i) => {
    const d = path[i + 1];
    return d !== undefined && ((i !== last && cross(path[last + 1] ?? c, corner, c, d)) || (i !== 0 && cross(corner, path[0] ?? c, c, d)));
  }); };
});
/** As `selfIntersects` has it for two sides. */
const cross = (a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean =>
  Math.min(a.x, b.x) <= Math.max(c.x, d.x) && Math.min(c.x, d.x) <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= Math.max(c.y, d.y) && Math.min(c.y, d.y) <= Math.max(a.y, b.y) && segmentsProperlyCross(a, b, c, d);

interface LostCorner {
  readonly left: Shape;
  readonly length: number;
  /** How far a point is along the side from the corner before to the corner after, and how far inside it. */
  readonly along: (p: Vec2) => number;
  readonly deep: (p: Vec2) => number;
  /** The outline with a corner there, or undefined when it would cross itself. */
  readonly whole: (on: number, up: number) => readonly Vec2[] | undefined;
  /** Outlines that go round what is left, or a part of it: when it meets itself, or when all of it can be a bite out of a larger plan. */
  readonly round: () => readonly (readonly Vec2[])[];
}
/** What one lost corner could have changed: "anything" when more are lost, "nothing" when it can't have been an inside corner. */
const lostCorner = oncePerOutline((stored): LostCorner | "anything" | "nothing" => {
  const corners = Array.from(stored), at = corners.findIndex((c) => !hasCoordinates(c));
  const before = corners.at(at - 1), after = corners[(at + 1) % corners.length];
  if (!before || !after || corners.filter(hasCoordinates).length !== corners.length - 1) return "anything";
  const square = isSquarePlan(corners, at);
  // A plan with four sides and a square corner opposite is a rectangle.
  if (corners.length < 4 || (corners.length === 4 && square)) return "nothing";
  // An outline that crosses itself can have no area in total, and so no side. An inside corner never leaves one like that.
  const left = shapeOf(stored), inward = Math.sign(signedPolygonArea(left.outline)) || 1, length = Math.hypot(after.x - before.x, after.y - before.y);
  const u = { x: (after.x - before.x) / length, y: (after.y - before.y) / length };
  const whole = (on: number, up: number): readonly Vec2[] | undefined => {
    const corner = { x: before.x + u.x * on - u.y * up * inward, y: before.y + u.y * on + u.x * up * inward };
    return crossesWith(stored)(corner) ? undefined : corners.with(at, corner);
  };
  const deep = (p: Vec2): number => inward * ((p.y - before.y) * u.x - (p.x - before.x) * u.y);
  let rings: readonly (readonly Vec2[])[] | undefined;
  return {
    left, length, whole, deep,
    along: (p) => (p.x - before.x) * u.x + (p.y - before.y) * u.y,
    round: () => {
      if (rings) return rings;
      const reach = Math.max(length, highestOf(left.outline.map(deep))), meets = meetsItself(left.outline, before, after);
      const exact = meets ? withSquareCorner(corners, at) : undefined;
      const far = meets ? OUTSIDE_CORNERS.flatMap(([on, out]) => [[on, length * out], [on, -length * out]] as const)
        : !square && isBite(left.outline, deep) ? OUTSIDE_CORNERS.map(([on, out]) => [on, reach * (1 + out * 4)] as const) : [];
      return rings = [...(exact ? [exact] : []), ...far.flatMap(([on, up]) => { const ring = whole(length * on, up); return ring ? [ring] : []; })];
    },
  };
});

/** Tells when a lost corner could have kept a room off a shape, though what is left of the room is over it. */
function missesOf(stored: readonly Vec2[]): (s: Shape) => boolean {
  const lost = lostCorner(stored);
  if (typeof lost === "string") return () => lost === "anything";
  const round: Shape[] = [], rings = lost.round();
  return (s) => rings.some((ring, i) => !couldOverlap(s, (round[i] ??= shapeOf(ring)))) || mayCutOff(s, lost);
}

/** True when an inside corner could have kept a room off `s`. */
function mayCutOff(s: Shape, { left, length, along, deep, whole }: LostCorner): boolean {
  // An inside corner cut a triangle out of what is left, on the side from the corner before to the corner after. Find the smallest that leaves no more of `s` than the smallest overlap.
  const overlap = sharedPieces(s.pieces, left.pieces);
  const shared = overlap.map((ring) => clipConvexHalfPlane(ring, deep)).filter((ring) => ring.length > 2);
  /** The narrowest angle at one end that leaves at most `most` of the shared area outside it. */
  const narrowest = (from: (p: Vec2) => number, most: number): number => {
    let narrow = 0;
    let wide = Math.PI;
    for (let i = 0; i < 40; i++) {
      const angle = (narrow + wide) / 2;
      const outside = areaOf(shared.map((ring) => clipConvexHalfPlane(ring, (p) => deep(p) * Math.cos(angle) - from(p) * Math.sin(angle))));
      if (outside <= most) wide = angle;
      else narrow = angle;
    }
    return wide;
  };
  // What lies behind that side stays. Just under the rest, for rounding.
  const spare = (MIN_OVERLAP_MM2 - areaOf(overlap) + areaOf(shared)) * 0.999;
  if (spare < 0) return false;
  return OVERLAP_SPLITS.some((share) => {
    const a = narrowest(along, spare * share), b = narrowest((p) => length - along(p), spare * (1 - share));
    if (a + b >= Math.PI) return false;
    const reach = (length * Math.sin(b)) / Math.sin(a + b);
    const ring = whole(reach * Math.cos(a), reach * Math.sin(a));
    return ring !== undefined && !couldOverlap(s, shapeOf(ring));
  });
}

/** How a slab's top rises in plan x and y. Undefined when it is read as flat, also when it has a slope but no height to start from. */
const slopeOf = (slab: Slab): Vec2 | undefined => slabTop(withSoundCorners(slab)).tilt?.rise;

/** Whether this slab can be the structure over a point that its outline holds, as `structureAboveAt` reads it: its material holds things up and no opening is there. Unknown when an opening is damaged. */
function holdsAt(elements: Elements, slab: Slab, p: Vec2): boolean | "unknown" {
  tally(200);
  if (resolveElementMaterial({ elements }, slab)?.supportsPlacement === false) return false;
  const stored = slab.placement?.kind === "area" ? slab.placement.holes : undefined;
  if (stored === undefined) return true;
  // Not every() or some() on the list itself, which skip an empty slot.
  const holes = Array.isArray(stored) ? Array.from<readonly Vec2[]>(stored) : [[]];
  if (holes.some((hole) => isWholeOutline(hole) && pointInOutline(p, hole))) return false;
  return holes.every((hole) => isWholeOutline(hole)) ? true : "unknown";
}

/** True when a damaged outline can have held a point, or come this close to it. */
function mayHold(p: Vec2, stored: unknown, withinMm = SAME_HEIGHT_MM): boolean {
  const limits = limitsOf(stored);
  return !limits || limits.lines.every((line) => line(p) >= -withinMm) || pointInOutline(p, limits.left.outline) || distanceToOutline(p, limits.left.outline) <= withinMm;
}

/** A room that lies in a space can be this far over its edge, mm. */
const INSIDE_MM = 1;

/** True when a side runs through a whole outline, not only along its edge. */
function runsThrough([a, b]: readonly [Vec2, Vec2], outline: readonly Vec2[]): boolean {
  tally(10 * outline.length);
  const at = (t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const cuts = outline.flatMap((p, i) => {
    const q = outline[(i + 1) % outline.length] ?? p, turn = (b.x - a.x) * (q.y - p.y) - (b.y - a.y) * (q.x - p.x);
    const t = ((p.x - a.x) * (q.y - p.y) - (p.y - a.y) * (q.x - p.x)) / turn;
    return t > 0 && t < 1 ? [t] : [];
  });
  const stops = [0, ...cuts.toSorted((s, t) => s - t), 1];
  return stops.slice(1).some((to, i) => { const p = at(((stops[i] ?? 0) + to) / 2); return pointInOutline(p, outline) && distanceToOutline(p, outline) > INSIDE_MM; });
}

/** True when one outline can lie wholly in another, whatever corners either lost: the sides that are left show where it can't. */
export function mayLieWithin(inner: unknown, outer: unknown): boolean {
  const cornersOf = (stored: unknown) => (Array.isArray(stored) ? Array.from<unknown>(stored) : []).map((c) => (hasCoordinates(c) ? c : undefined));
  // Where a list with no gap lost its corners isn't known, so none of its sides is either.
  const sidesOf = (corners: readonly (Vec2 | undefined)[]) => corners.length < 3 ? [] : corners.flatMap((a, i): (readonly [Vec2, Vec2])[] => { const b = corners[(i + 1) % corners.length]; return a && b ? [[a, b]] : []; });
  const room = cornersOf(inner), space = cornersOf(outer);
  tally(20 * (room.length + space.length));
  const points = room.filter((p) => p !== undefined), around = space.filter((p) => p !== undefined);
  if (around.length === space.length && space.length > 2) return points.every((p) => pointInOutline(p, around) || distanceToOutline(p, around) <= INSIDE_MM) && sidesOf(room).every((side) => containsOutline(around, side));
  return points.every((p) => mayHold(p, outer, INSIDE_MM)) && (points.length < room.length || points.length < 3 || !sidesOf(space).some((side) => runsThrough(side, points)));
}

/** The highest a damaged slab's top can be at a point, above its level: a slope starts from its low edge, which the lost corner can have put further back. */
function highestTopAt(slab: Slab, p: Vec2): number {
  const sound = withSoundCorners(slab), [first] = sound.outline;
  if (!slopeOf(slab)) return slabTopAt(sound, p);
  if (!first) return Infinity;
  const reach = (limitsOf(slab.outline)?.lines ?? []).reduce<readonly Vec2[]>((ring, line) => clipConvexHalfPlane(ring, line), siteAround(first));
  return slabTopAt({ ...sound, outline: [...sound.outline, ...reach] }, p);
}

/** True when a damaged slab was over the middle of `s` wherever its lost corner was. */
function stillCovers(elements: Elements, slab: Slab, s: Floor): boolean {
  const p = middleOf(s);
  const isIn = (): boolean => {
    const lost = lostCorner(slab.outline);
    if (lost === "anything") return false;
    const isLeft = pointInOutline(p, slab.outline.filter(hasCoordinates)), side = limitsOf(slab.outline)?.side ?? [];
    // On a corner beside the lost one, the lost one decides whether the point is in or out.
    if (side.some((end) => Math.hypot(p.x - end.x, p.y - end.y) <= SAME_HEIGHT_MM)) return false;
    // The side between those two ran through the slab, so a point on it was covered. That is the middle of a slab under an equal one.
    if (lost === "nothing") return isLeft || distanceToOutline(p, side) <= SAME_HEIGHT_MM;
    if (!isLeft) return false;
    // An inside corner just past the point leaves it out, if the outline can reach there at all. Past it is between its directions from the two corners beside the lost one.
    const on = lost.along(p), up = Math.max(0, lost.deep(p)), before = Math.hypot(on, up) || 1, after = Math.hypot(on - lost.length, up) || 1;
    const past = { on: on / before + (on - lost.length) / after, up: up / before + up / after }, size = Math.hypot(past.on, past.up);
    const near = lost.deep(p) <= -1 ? undefined : size > 1e-9 ? lost.whole(on + past.on / size, up + past.up / size) : lost.whole(on, up + 1);
    return !(near ? [near, ...lost.round()] : lost.round()).some((ring) => !pointInOutline(p, ring));
  };
  // A slope rises from its low edge. The lost corner can only have put that edge further back, and the slope over the point higher.
  const isOver = (): boolean => (elementLevel(elements, slab)?.elevationMm ?? NaN) + slabTopAt(withSoundCorners(slab), p) > s.topMm + REST_MM;
  return readOr(() => isOver() && holdsAt(elements, slab, p) === true && isIn(), false);
}

/** Where an outline that lost one corner can have been: in what is left of it, or where every line is zero or more, in mm. */
interface Limits {
  readonly left: Shape;
  readonly lines: readonly ((p: Vec2) => number)[];
  /** The corners beside the lost one. */
  readonly side: readonly [Vec2, Vec2];
}
/** Undefined when nothing is known: more corners are lost, what is left meets itself, or it can be a bite out of a larger plan. */
const limitsOf = oncePerOutline((stored): Limits | undefined => {
  const corners = Array.from<unknown>(stored);
  const at = corners.findIndex((c) => !hasCoordinates(c));
  const sound = corners.filter(hasCoordinates), left = shapeOf(sound), turn = Math.sign(signedPolygonArea(sound));
  const [before, after] = [corners.at(at - 1), corners[(at + 1) % corners.length]];
  if (at < 0 || corners.length < 4 || sound.length !== corners.length - 1 || turn === 0 || !hasCoordinates(before) || !hasCoordinates(after) || meetsItself(sound, before, after)) return undefined;
  const line = (a: Vec2, b: Vec2) => (p: Vec2): number => (turn * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))) / Math.hypot(b.x - a.x, b.y - a.y);
  // The corner and the two beside it make a triangle, which lies on one side of the line between those two.
  const beyond = line(after, before), across = corners[(at + 2) % 4], square = isSquarePlan(corners, at);
  if (!square && isBite(sound, (p) => -beyond(p))) return undefined;
  // With four sides and no inside corner, it also lies between the lines of the two sides that are left.
  return { left, side: [before, after], lines: corners.length === 4 && square && hasCoordinates(across) ? [beyond, line(across, before), line(after, across)] : [beyond] };
});

/** The least area a slab that lost one corner can have had, mm². Zero when that isn't known. */
const leastAreaOf = oncePerOutline((stored): number => {
  const limits = limitsOf(stored);
  if (!limits) return 0;
  // It may have been an inside corner, which takes a triangle away from what is left, no deeper than that is. A plan of four sides with a square corner opposite is taken for a rectangle.
  const [a, b] = limits.side, [beyond] = limits.lines;
  const deepest = Math.max(0, highestOf(limits.left.outline.map((p) => -(beyond?.(p) ?? 0))));
  const inside = limits.lines.length > 1 ? 0 : (Math.hypot(a.x - b.x, a.y - b.y) * deepest) / 2;
  return Math.max(0, areaOf(limits.left.pieces) - inside - areaNoise(limits.left.outline));
});

/** The least area a slab that lost one corner can have had if that corner took it to these points, mm². Zero when that isn't known. */
function leastAreaTo(stored: unknown, points: readonly Vec2[], withinMm = 0): number {
  const limits = limitsOf(stored), [beyond] = limits?.lines ?? [];
  if (!limits || !beyond || points.length === 0) return 0;
  // The corner and the two beside it make a triangle, and nothing in it is further out than that corner.
  const [a, b] = limits.side, deepMm = lowestOf(points.map(beyond)) - withinMm;
  return deepMm > 0 ? areaOf(limits.left.pieces) + (Math.hypot(a.x - b.x, a.y - b.y) * deepMm) / 2 - areaNoise(limits.left.outline) : 0;
}

/** How far off a measured area can be from rounding: products of large coordinates lose their last digits. */
export const areaNoise = (outline: readonly Vec2[]): number =>
  (outline.length + 1) * Number.EPSILON * Math.max(0, highestOf(outline.map((p) => Math.abs(p.x)))) * Math.max(0, highestOf(outline.map((p) => Math.abs(p.y))));

/** Further than any site reaches from one of its corners, mm. */
const FAR_MM = 1e8;

/** The part of an area that a damaged outline could have covered. */
function coverable(pieces: Pieces, stored: unknown): Pieces {
  const limits = limitsOf(stored);
  if (!limits) return pieces;
  const [beyond = () => 0] = limits.lines;
  const ahead = pieces.map((piece) => limits.lines.reduce<readonly Vec2[]>((ring, line) => clipConvexHalfPlane(ring, line), piece));
  // What is left can also run past the line between the lost corner's neighbours. Count that part once.
  const behind = sharedPieces(pieces, limits.left.pieces).map((ring) => clipConvexHalfPlane(ring, (p) => -beyond(p)));
  return [...ahead, ...behind].filter((ring) => ring.length > 2);
}

/** Everything a site can reach from a corner of it. Measured from there, since a site can lie far from the origin. */
const siteAround = ({ x, y }: Vec2): readonly Vec2[] => [{ x: x - FAR_MM, y: y - FAR_MM }, { x: x + FAR_MM, y: y - FAR_MM }, { x: x + FAR_MM, y: y + FAR_MM }, { x: x - FAR_MM, y: y + FAR_MM }];

/** All that two damaged outlines could have shared. Undefined when neither has a corner left to say where that is. */
function shareable(a: readonly Vec2[], b: unknown): Pieces | undefined {
  const corner = [...a, ...(Array.isArray(b) ? Array.from<unknown>(b) : [])].find(hasCoordinates);
  return corner && coverable(coverable([siteAround(corner)], a), b);
}

/** Some pieces that are compared with more than one shape. */
type Region = Omit<Shape, "outline">;
const regionOf = (pieces: Pieces): Region => ({ pieces, areaMm2: areaOf(pieces), box: boxOf(pieces.flat()) });

/** True when, to within rounding, all of an area is in `shape`. */
const isWithin = (area: Region | undefined, shape: Shape): boolean => area !== undefined && (area.areaMm2 <= 1 || gapOf(area.box, shape.box) === 0) && areaOf(sharedPieces(area.pieces, shape.pieces)) >= area.areaMm2 - 1;

/** Where a wall could have run over a damaged slab, by `runsOver`. Along a side the slab still has, it never did. */
function carryable(wall: StoreyWall, stored: unknown): Vec2[] {
  const limits = limitsOf(stored);
  const corners = (Array.isArray(stored) ? Array.from<unknown>(stored) : []).map((c) => (hasCoordinates(c) ? c : undefined));
  // A gap ends a side. Where a list with no gap lost its corners isn't known, so none of its sides is either.
  const sides = (corners.includes(undefined) ? corners : []) as Vec2[];
  const within = (p: Vec2): boolean => !limits || limits.lines.every((line) => line(p) > EDGE_MM) || pointInOutline(p, limits.left.outline) || distanceToOutline(p, limits.side) <= EDGE_MM;
  const points = [...wallPoints(wall)];
  tally(40 + 20 * points.length + 4 * corners.length);
  return points.filter((p) => distanceToOutline(p, sides) > EDGE_MM && within(p));
}

/** The part of an outline that a damaged slab could have come within a pad's reach of. */
function adjoinable(outline: readonly Vec2[], stored: unknown): readonly Vec2[] {
  const limits = limitsOf(stored);
  return !limits || beside(outline, limits.left.outline) ? outline
    : limits.lines.reduce<readonly Vec2[]>((ring, line) => clipConvexHalfPlane(ring, (p) => line(p) + PAD_REACH_MM + SAME_HEIGHT_MM), outline);
}

/** True when a wall can run from one of these to the other. */
const isWallLength = (a: unknown, b: unknown): boolean => hasCoordinates(a) && hasCoordinates(b) && Math.hypot(b.x - a.x, b.y - a.y) <= MAX_WALL_MM;

/** True when the kernel can trace rooms round this wall. One with no end stops it, and one of a damaged size takes it forever. */
const canTrace = (wall: Wall): boolean => readOr(() => {
  const { start, end, thickness, placement } = wall, line: { readonly start?: unknown; readonly end?: unknown } = placement?.kind === "line" ? placement : {};
  return isWallLength(start, end) && !(thickness > MAX_WALL_THICKNESS_MM) && !(hasCoordinates(line.start) && hasCoordinates(line.end) && !isWallLength(line.start, line.end));
}, false);

/** Every room and space that lost a corner, when it isn't known how large each must have been. One that was listed but never drawn lost none. */
const brokenRooms = (elements: Elements): DamagedRoom[] => [
  ...elementsOfKind(elements, "room").filter((room) => !(Array.isArray(room.outline) && room.outline.length === 0) && !isWholeOutline(room.outline)),
  ...elementsOfKind(elements, "space").filter(({ bounds }) => readOr(() => bounds.kind !== "rooms" && bounds.kind !== "none" && !isWholeOutline(bounds.outline), true)),
].map((el) => ({ el, leastMm2: 0 }));

/** The records that can bound a room, with their keys. */
const edgesOf = (elements: Elements): (readonly [string, BimElement])[] => Object.entries(elements).flatMap(([key, el]) => (el && boundingElementRow(el.kind) ? [[key, el] as const] : []));
/** All else that decides where those bound one: the levels, what they name (a type, say), and what joins them as walls do. A model can hold a great many other records. */
function besideEdges(elements: Elements, edges: readonly (readonly [string, BimElement])[]): Elements {
  const joining = new Set(activePackSet().items(LINE_JOIN_POINT).map((row) => row.kind)), isEdge = new Set<BimElement>(edges.map(([, el]) => el));
  const kept = new Map(Object.entries(elements).filter(([, el]) => el && !isEdge.has(el) && (el.kind === "level" || joining.has(el.kind))));
  const todo: unknown[] = [...isEdge, ...kept.values()], seen = new Set<unknown>();
  for (const one of todo) {
    if (typeof one === "string") {
      const named = Object.hasOwn(elements, one) ? elements[one] : undefined;
      if (!named || isEdge.has(named) || kept.has(one)) continue;
      kept.set(one, named);
      todo.push(named);
    } else if (typeof one === "object" && one !== null && !seen.has(one)) {
      seen.add(one);
      for (const part of Object.values(one)) if (typeof part === "string" || typeof part === "object") todo.push(part);
    }
  }
  return Object.fromEntries(kept);
}

/** The same elements without the walls that the kernel can't trace rooms round, in a copy. */
const withoutDamagedWalls = (elements: Elements): Elements => Object.fromEntries(Object.entries(elements).filter(([, el]) => el?.kind !== "wall" || canTrace(el)));

/** How many places on a wall's centreline are checked against a slab. */
const wallSteps = ({ a, b }: StoreyWall): number => Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / WALL_STEP_MM));

/** Where a wall's centreline is checked against a slab, or only those of the places that can lie in this box. */
function* wallPoints(wall: StoreyWall, box?: { readonly min: Vec2; readonly max: Vec2 }): Generator<Vec2, void> {
  const { a, b } = wall, steps = wallSteps(wall);
  // Then every place is its start.
  if (steps === Infinity) return yield* [a, a];
  let from = 0, to = 1;
  if (box) for (const axis of ["x", "y"] as const) {
    const length = b[axis] - a[axis], ends = [(box.min[axis] - a[axis]) / length, (box.max[axis] - a[axis]) / length] as const;
    if (length !== 0) [from, to] = [Math.max(from, Math.min(...ends)), Math.min(to, Math.max(...ends))];
    else if (a[axis] < box.min[axis] || a[axis] > box.max[axis]) return;
  }
  // One more at either end, for rounding. Counted from the first, because a damaged wall can be too long to step along.
  const first = Math.max(0, Math.floor(from * steps) - 1), count = Math.min(steps, Math.ceil(to * steps) + 1) - first;
  for (let n = 0; n < count; n++) {
    const t = (first + n + 0.5) / steps;
    yield { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
}

/** True when a wall's centreline runs over the slab, not only along its edge. */
function runsOver(wall: StoreyWall, outline: readonly Vec2[]): boolean {
  let inside = 0;
  tally(40);
  // What isn't a number can still be added to one, so such a wall is checked all along. So is one under a slab that reaches too far for a box to tell.
  const box = hasCoordinates(wall.a) && hasCoordinates(wall.b) ? polygonBounds(outline) : null;
  for (const p of wallPoints(wall, box && !isFar({ west: box.min.x, east: box.max.x, south: box.min.y, north: box.max.y }) ? box : undefined)) {
    if (pointInOutline(p, outline) && distanceToOutline(p, outline) > EDGE_MM && ++inside > 1) return true;
  }
  return false;
}

/** True when two outlines come within a pad's reach of each other. */
function beside(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  return a.some((p) => pointInOutline(p, b) || distanceToOutline(p, b) <= PAD_REACH_MM) || b.some((p) => distanceToOutline(p, a) <= PAD_REACH_MM);
}

/** Past this the products of two coordinates lose whole square metres, or don't fit in a number, mm. No place on earth is that far from another. */
const MAX_COORDINATE_MM = 1e10;
const isFar = ({ west, east, south, north }: Box): boolean => Math.max(-west, east, -south, north) > MAX_COORDINATE_MM;

/** How far apart two boxes are. One round no points is nowhere. Zero for one that reaches so far that only the full test tells what it finds. */
function gapOf(a: Box, b: Box): number {
  tally(8);
  if (a.west > a.east || b.west > b.east) return Infinity;
  if (isFar(a) || isFar(b)) return 0;
  const along = Math.max(0, a.west - b.east, b.west - a.east), up = Math.max(0, a.south - b.north, b.south - a.north);
  // Asked millions of times, and this is slow.
  return along === 0 ? up : up === 0 ? along : Math.hypot(along, up);
}

/**
 * True when two boxes may be within a pad's reach of each other. Measured from corner to corner that distance rounds differently than along a side,
 * so this has some to spare.
 */
const mayBeBeside = (a: Box, b: Box): boolean => gapOf(a, b) <= PAD_REACH_MM + 2 * SAME_HEIGHT_MM;

/** The box round some points. */
function boxOf(points: readonly Vec2[]): Box {
  tally(4 * points.length);
  const [x, y] = [points.map((p) => p.x), points.map((p) => p.y)];
  return { west: lowestOf(x), east: highestOf(x), south: lowestOf(y), north: highestOf(y) };
}

/** Use the kernel's joined wall faces. Isolated walls in four directions do not enclose a floor. */
function walledIn(elements: Elements, p: Vec2, walls: readonly StoreyWall[], noting?: (level: ElementId, loop: readonly Vec2[] | undefined) => void): boolean {
  if (walls.length < 3) return false;
  const ids = new Set(walls.map((w) => w.id));
  const levels = new Set(walls.map((w) => w.levelId));
  for (const level of levels) {
    if (!level) continue;
    const traced = previewRoomFromWalls(elements, level, p, (id) => ids.has(id));
    noting?.(level, traced.ok ? traced.outline : undefined);
    if (traced.ok) return true;
  }
  return false;
}

const meanOf = (ring: readonly Vec2[]): Vec2 => ({ x: ring.reduce((s, q) => s + q.x, 0) / ring.length, y: ring.reduce((s, q) => s + q.y, 0) / ring.length });

/** The middle of a shape's largest convex piece, so always inside it. */
const middleOf = oncePerThing((shape: Shape): Vec2 => {
  let best: readonly Vec2[] = shape.outline;
  let area = -1;
  for (const piece of shape.pieces) {
    const a = Math.abs(convexIntersectionArea(piece, piece));
    if (a > area) [best, area] = [piece, a];
  }
  return meanOf(best);
});

/** How far from the middle of the gap a lost corner is tried, in sizes of what is left. */
const LOST_STEPS = [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.5, 2, 3, 5, 9];
interface Box {
  readonly west: number;
  readonly east: number;
  readonly south: number;
  readonly north: number;
}
/**
 * Where the middle of a slab that lost one corner can have been: a box for each place the corner could have been.
 * `middleOf` is far from the sides of most slabs, so a space that only touches the slab doesn't hold it. Undefined when nothing is known.
 */
function possibleMiddles(stored: unknown): readonly Box[] | undefined {
  const limits = limitsOf(stored);
  if (!limits) return undefined;
  const corners: readonly unknown[] = Array.isArray(stored) ? Array.from<unknown>(stored) : [];
  const at = corners.findIndex((c) => !hasCoordinates(c)), { outline } = limits.left;
  const sizeOf = (of: (p: Vec2) => number): number => highestOf(outline.map(of)) - lowestOf(outline.map(of));
  const size = Math.max(sizeOf((p) => p.x), sizeOf((p) => p.y)), [a, b] = limits.side;
  const steps = [...LOST_STEPS.map((s) => -s).reverse(), 0, ...LOST_STEPS].map((s) => s * size);
  const rows = steps.map((dy) => steps.map((dx): { readonly middle: Vec2; readonly nearly: readonly Vec2[] } | undefined => {
    const corner = { x: (a.x + b.x) / 2 + dx, y: (a.y + b.y) / 2 + dy };
    if (limits.lines.length > 1 && limits.lines.some((line) => line(corner) < 0)) return undefined;
    if (crossesWith(stored)(corner)) return undefined;
    // A piece that is nearly as large can be the largest a little further on.
    const shape = shapeOf(outline.toSpliced(at, 0, corner)), sizes = shape.pieces.map((piece) => areaOf([piece])), largest = Math.max(0, highestOf(sizes));
    return { middle: middleOf(shape), nearly: shape.pieces.filter((_, i) => (sizes[i] ?? 0) >= largest / 2).map(meanOf) };
  }));
  return rows.slice(1).flatMap((row, i) => row.slice(1).flatMap((_, j) => {
    const known = [rows[i]?.[j], rows[i]?.[j + 1], row[j], row[j + 1]].filter((p) => p !== undefined);
    if (known.length === 0) return [];
    // Between the four places tried, it can lie a little outside them.
    const range = (of: (p: Vec2) => number): readonly [number, number] => {
      const at = known.map((p) => of(p.middle)), low = lowestOf(at), high = highestOf(at), spare = (high - low) / 4 + size / 100, nearly = known.flatMap((p) => p.nearly.map(of));
      return [Math.min(low - spare, lowestOf(nearly)), Math.max(high + spare, highestOf(nearly))];
    };
    const [west, east] = range((p) => p.x), [south, north] = range((p) => p.y);
    return [{ west, east, south, north }];
  }));
}

/** The part of some areas where one of these middles can be. */
const holding = (pieces: Pieces, middles: readonly Box[] | undefined): Pieces => !middles ? pieces : pieces.flatMap((piece) => {
  if (piece.length < 3) return [];
  const box = boxOf(piece);
  tally(2 * middles.length);
  return middles.filter((m) => m.west < box.east && m.east > box.west && m.south < box.north && m.north > box.south)
    .map(({ west, east, south, north }) => clipTo(piece, [{ x: west, y: south }, { x: east, y: south }, { x: east, y: north }, { x: west, y: north }]));
});

export interface FloorInDoubt {
  readonly slab: Slab;
  readonly maybe: "roof" | "pad" | "floor";
  /** The damaged slabs, rooms and spaces that hide it. */
  readonly because: readonly (Slab | Room | Space)[];
}

/** A damaged room or space, and the least area it can have, mm². */
export interface DamagedRoom {
  readonly el: Room | Space;
  readonly leastMm2: number;
}

/** A damaged slab that may reach another one, and the least area it has if it does, mm². Zero when that isn't known. */
export interface Reached {
  readonly slab: Slab;
  readonly leastMm2: number;
}

/** What decides whether a sound slab that isn't in use for sure is a floor, a roof deck or a pad. */
export interface SlabLink {
  readonly slab: Slab;
  /** The damaged records that hide which one it is. */
  readonly because: FloorInDoubt["because"];
  /** It doesn't count now, but a damaged slab surely covers it once repaired, so it is no roof deck. */
  readonly isUncovered: boolean;
  /** A damaged room or space may have been on it. Then it is a floor. */
  readonly mayBeUsed: boolean;
  /** The slabs that are in use too if this one is: what shows its use can't miss them. */
  readonly usedWith: readonly Slab[];
  /** Those rooms and spaces, and the least area each has if it was on this slab. */
  readonly usedBy: readonly DamagedRoom[];
  /** A roof deck for sure, or when one of `needs` is in use. `isOpen` tells that a damaged slab may cover it, which hides that. It `may` be one over one of the damaged slabs `over`. */
  readonly roof: { readonly isSure: boolean; readonly needs: readonly Slab[]; readonly isOpen: boolean; readonly may: boolean; readonly over: readonly Reached[] };
  /** If not a roof deck, a pad when one of `needs` is in use. One of the damaged `hosts` may serve it too, if large enough. */
  readonly pad: { readonly needs: readonly Slab[]; readonly hosts: readonly Reached[]; readonly isNow: boolean };
}

/** For a slab that can't be worked out: it may be in use or a roof deck. */
const ANYTHING: Omit<SlabLink, "slab" | "because"> = { isUncovered: false, mayBeUsed: true, usedWith: [], usedBy: [], roof: { isSure: false, needs: [], isOpen: false, may: true, over: [] }, pad: { needs: [], hosts: [], isNow: false } };

export interface BuildingSlabs {
  /** Slabs people use as floors: what gross floor area and the building's footprint count. */
  readonly floors: readonly Slab[];
  /** Pads outside the building (a door landing, a stoop, an equipment pad): hard surface, but no floor area. */
  readonly pads: readonly Slab[];
  /** Slabs in `floors` that may be a roof deck or a pad, and pads that may be a roof deck or a floor, because of a damaged record near them. */
  readonly inDoubt?: readonly FloorInDoubt[];
  /** With a damaged record in the model: how the sound slabs that aren't in use for sure depend on the others. */
  readonly links?: readonly SlabLink[];
  readonly damagedRooms?: readonly DamagedRoom[];
  /** The slabs in use whatever was lost. */
  readonly surelyUsed?: ReadonlySet<Slab>;
  /** Damaged slabs that are floors wherever their lost corner was, and the least area each can have had, mm². */
  readonly leastMm2?: ReadonlyMap<Slab, number>;
  /** Damaged slabs that are roof decks wherever their lost corner was, so they add no area once repaired. */
  readonly sureRoofs?: ReadonlySet<Slab>;
}

/** What `read` gives, or `otherwise` when a damaged record can't be read at all. */
export function readOr<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch (error) {
    if (isTooLong(error)) throw error;
    return otherwise;
  }
}

/** How far up a slope a slab has to go to meet something: up to `to` at least, from `from` at most, over `span` at least. */
interface Climb {
  readonly to: number;
  readonly from: number;
  readonly span: number;
}
/** The climb to one thing, for a plane that rises by `slope` per mm in plan x and y. */
type Reach = (slope: Vec2) => Climb;

/** How many steps `widestAcross` takes a slope in. */
const SLOPE_STEPS = 1e6;

/**
 * The most that some convex pieces measure across a slope at one height, mm. One pass up the slope: each side adds or takes away where it is across, from
 * its lower end to its upper one. Ends within a step of each other count as level, so two pieces that meet are never both counted there.
 */
function widestAcross(pieces: Pieces, slope: Vec2, lowest: number, highest: number): number {
  tally(200 * pieces.length);
  const size = Math.hypot(slope.x, slope.y), stepsPerMm = SLOPE_STEPS / (highest - lowest);
  /** Where the width changes, as `base + steepness * step`. */
  const changes: { readonly step: number; readonly isEnd: boolean; readonly base: number; readonly steepness: number }[] = [];
  for (const piece of pieces) {
    const [first] = piece, turn = Math.sign(signedPolygonArea(piece));
    if (!first) continue;
    const ends = piece.map((p) => ({ step: Math.round((p.x * slope.x + p.y * slope.y - lowest) * stepsPerMm), across: (turn * ((p.y - first.y) * slope.x - (p.x - first.x) * slope.y)) / size }));
    ends.forEach((a, i) => {
      const b = ends[(i + 1) % ends.length] ?? a;
      if (a.step === b.step) return;
      const steepness = (b.across - a.across) / (b.step - a.step), base = a.across - steepness * a.step, isUp = b.step > a.step;
      const added = isUp ? { base: -base, steepness: -steepness } : { base, steepness };
      changes.push({ step: Math.min(a.step, b.step), isEnd: false, ...added }, { step: Math.max(a.step, b.step), isEnd: true, base: -added.base, steepness: -added.steepness });
    });
  }
  changes.sort((a, b) => a.step - b.step || Number(b.isEnd) - Number(a.isEnd));
  let widest = 0, base = 0, steepness = 0;
  changes.forEach((change, i) => {
    const { step } = change, before = changes[i - 1], after = changes[i + 1];
    // Just below a height, before anything ends there, and just above it, once all that starts there has.
    if (before?.step !== step) widest = Math.max(widest, base + steepness * step);
    base += change.base;
    steepness += change.steepness;
    if (after?.step !== step) widest = Math.max(widest, base + steepness * step);
  });
  return widest;
}

/** To overlap an area by more than `MIN_OVERLAP_MM2`, or false when it is smaller. */
const toOverlap = (pieces: Pieces): Reach | false => areaOf(pieces) > MIN_OVERLAP_MM2 && ((slope) => {
  const rise = (p: Vec2): number => p.x * slope.x + p.y * slope.y;
  const sized = pieces.filter((piece) => piece.length > 2).map((piece) => {
    const heights = piece.map(rise);
    return { piece, areaMm2: areaOf([piece]), low: lowestOf(heights), high: highestOf(heights) };
  });
  const lowest = lowestOf(sized.map(({ low }) => low)), highest = highestOf(sized.map(({ high }) => high));
  const below = (to: number): number => { tally(2 * sized.length); return sized.reduce((sum, { piece, areaMm2, low, high }) => sum + (high <= to ? areaMm2 : low >= to ? 0 : areaOf([clipConvexHalfPlane(piece, (p) => to - rise(p))])), 0); };
  const above = (from: number): number => { tally(2 * sized.length); return sized.reduce((sum, { piece, areaMm2, low, high }) => sum + (low >= from ? areaMm2 : high <= from ? 0 : areaOf([clipConvexHalfPlane(piece, (p) => rise(p) - from)])), 0); };
  /** How far in from one end the area passes the smallest overlap. */
  const depth = (area: (depth: number) => number): number => {
    let short = 0;
    let enough = highest - lowest;
    for (let i = 0; i < 40; i++) {
      const middle = (short + enough) / 2;
      if (area(middle) > MIN_OVERLAP_MM2) enough = middle;
      else short = middle;
    }
    return short;
  };
  return {
    to: lowest + depth((d) => below(lowest + d)), from: highest - depth((d) => above(highest - d)),
    span: highest > lowest ? (MIN_OVERLAP_MM2 * Math.hypot(slope.x, slope.y)) / widestAcross(sized.map(({ piece }) => piece), slope, lowest, highest) : 0,
  };
});

/** To have a wall stand on it at two of these points, by `runsOver`, or false when there is no second one. */
const toCarry = (points: readonly Vec2[]): Reach | false => points.length > 1 && ((slope) => {
  tally(20 * points.length);
  const heights = points.map((p) => p.x * slope.x + p.y * slope.y).sort((a, b) => a - b);
  const edge = EDGE_MM * Math.hypot(slope.x, slope.y);
  const [first = -Infinity, second = -Infinity] = heights;
  return { to: second + edge, from: (heights.at(-2) ?? Infinity) - edge, span: second - first + 2 * edge };
});

/** To have its middle in an area, or false when there is none. */
const toEnter = (pieces: Pieces): Reach | false => areaOf(pieces) > 1 && ((slope) => {
  tally(10 * pieces.length);
  const heights = pieces.flatMap((piece) => piece.map((p) => p.x * slope.x + p.y * slope.y));
  return { to: lowestOf(heights), from: highestOf(heights), span: 0 };
});

/** To come within a pad's reach of these points, or false when there are none. */
const toNeighbour = (points: readonly Vec2[]): Reach | false => points.length > 0 && ((slope) => {
  tally(5 * points.length);
  const heights = points.map((p) => p.x * slope.x + p.y * slope.y);
  const reach = PAD_REACH_MM * Math.hypot(slope.x, slope.y);
  return { to: lowestOf(heights) - reach, from: highestOf(heights) + reach, span: 0 };
});

/** Something that shows a floor is in use, if its top is from `fromMm` to `toMm` and it reaches it. `reach` takes a damaged slab's stored outline, and gives false when that could not. Undefined, or without it, where the use is can't be read. */
interface Use {
  readonly fromMm: number;
  readonly toMm: number;
  readonly reach?: (stored: unknown) => Reach | false | undefined;
  /** Its corners or ends, when they can be read. */
  readonly at?: readonly Vec2[];
  /** The room or space, when its outline is damaged, and what is stored of that outline. */
  readonly damaged?: Room | Space;
  readonly stored?: readonly Vec2[];
}
/** A floor is in use within a step of `atMm`. A height that can't be read rules nothing out. */
const useAt = (atMm: number, known: Pick<Use, "reach" | "at" | "damaged" | "stored"> = {}): Use => ({
  ...(Number.isFinite(atMm) ? { fromMm: atMm - FLOOR_STEP_MM - SAME_HEIGHT_MM, toMm: atMm + FLOOR_STEP_MM + SAME_HEIGHT_MM } : { fromMm: -Infinity, toMm: Infinity }), ...known,
});

/** Walls with less than this clear between them are joined, mm. */
const WALL_GAP_MM = 10;

const halfThickness = (elements: Elements, { id }: StoreyWall): number => {
  const el = elements[id];
  return el?.kind === "wall" ? el.thickness / 2 : 0;
};

/** How far the point of a mitred corner can be past the end of a wall, in half thicknesses. */
const MITRE = 10;
/** A stretch of a wall between two places where others meet it, or a free end. */
interface Stretch {
  readonly a: Vec2;
  readonly b: Vec2;
  /** Halfway along it, on its centreline and on either side, and beside the centreline at each end where another wall meets it. */
  readonly middles: readonly Vec2[];
  /** Another wall meets it at both ends. */
  readonly isJoined: boolean;
  /** Its strip of plan, run on past its ends over anything a corner there can add: the loop round it tells where it stops. */
  readonly body: readonly Vec2[];
}
function stretchesOf(elements: Elements, wall: StoreyWall, others: readonly StoreyWall[]): Stretch[] {
  const { a, b } = wall, half = halfThickness(elements, wall), length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(length > 0)) return [];
  const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const along = (p: Vec2): number => (p.x - a.x) * u.x + (p.y - a.y) * u.y, off = (p: Vec2): number => (p.y - a.y) * u.x - (p.x - a.x) * u.y;
  const reach = half + WALL_GAP_MM;
  const meets = others.flatMap((o) => {
    if (o === wall) return [];
    const near = reach + halfThickness(elements, o), ends = [o.a, o.b].filter((p) => Math.abs(off(p)) <= near).map(along);
    const [from, to] = [off(o.a), off(o.b)];
    return [...ends, ...(from * to < 0 ? [along(o.a) + ((along(o.b) - along(o.a)) * from) / (from - to)] : [])].filter((t) => t >= -near && t <= length + near).map((t) => Math.min(length, Math.max(0, t)));
  });
  const cuts = [...new Set([0, ...meets, length])].sort((p, q) => p - q);
  const at = (t: number, side: number): Vec2 => ({ x: a.x + u.x * t - u.y * side, y: a.y + u.y * t + u.x * side });
  const isMet = (t: number): boolean => meets.some((m) => Math.abs(m - t) <= 2 * reach);
  return cuts.flatMap((to, i) => {
    const from = cuts[i - 1];
    if (from === undefined || to - from <= 1) return [];
    const inside = Math.min(half, to - from) / 2;
    const start = from - half * (from > 0 ? 1 : MITRE), end = to + half * (to < length ? 1 : MITRE);
    return [{ a: at(from, 0), b: at(to, 0), isJoined: isMet(from) && isMet(to), middles: [[(from + to) / 2, 0], ...[(from + to) / 2, ...(isMet(from) ? [from + inside] : []), ...(isMet(to) ? [to - inside] : [])].flatMap((t) => [[t, -half / 2], [t, half / 2]])].map(([t = 0, side = 0]) => at(t, side)), body: [at(start, -half), at(end, -half), at(end, half), at(start, half)] }];
  });
}

type Line = Pick<StoreyWall, "a" | "b">;
/** On which side of a wall's line a point is, and zero on it. */
const sideOf = (p: Vec2, { a, b }: Line): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

/** Walls that meet, directly or through others, as groups. */
function joinedWalls(elements: Elements, walls: readonly StoreyWall[]): StoreyWall[][] {
  const half = (w: StoreyWall): number => halfThickness(elements, w);
  const meet = (v: StoreyWall, w: StoreyWall): boolean => {
    const reach = half(v) + half(w) + WALL_GAP_MM;
    if (Math.min(v.a.x, v.b.x) > Math.max(w.a.x, w.b.x) + reach || Math.min(w.a.x, w.b.x) > Math.max(v.a.x, v.b.x) + reach || Math.min(v.a.y, v.b.y) > Math.max(w.a.y, w.b.y) + reach || Math.min(w.a.y, w.b.y) > Math.max(v.a.y, v.b.y) + reach) return false;
    return (sideOf(v.a, w) * sideOf(v.b, w) <= 0 && sideOf(w.a, v) * sideOf(w.b, v) <= 0) || [v.a, v.b].some((p) => distanceToOutline(p, [w.a, w.b]) <= half(w) + WALL_GAP_MM) || [w.a, w.b].some((p) => distanceToOutline(p, [v.a, v.b]) <= half(v) + WALL_GAP_MM);
  };
  const left = new Set(walls);
  const groups: StoreyWall[][] = [];
  for (const first of walls) {
    if (!left.delete(first)) continue;
    const group = [first];
    for (const v of group) for (const w of left) if (meet(v, w)) { left.delete(w); group.push(w); }
    groups.push(group);
  }
  return groups;
}

/** A place from which `previewRoomFromWalls` finds walls all round. */
interface Enclosure {
  /** Its corners, or the ends of the wall it is in. */
  readonly at: readonly Vec2[];
  /** The part of it that a slab stored with this damaged outline could have covered. */
  readonly within: (stored: unknown) => Pieces;
}
/** Places just inside each side of an outline. */
function besideSides(outline: readonly Vec2[]): Vec2[] {
  return outline.flatMap((a, i) => {
    const b = outline[(i + 1) % outline.length] ?? a, length = Math.hypot(b.x - a.x, b.y - a.y);
    return length > 0 ? [1, -1].map((side) => ({ x: (a.x + b.x) / 2 - (side * 5 * (b.y - a.y)) / length, y: (a.y + b.y) / 2 + (side * 5 * (b.x - a.x)) / length })).filter((p) => pointInOutline(p, outline)) : [];
  });
}
interface Found {
  readonly outline: readonly Vec2[];
  readonly centre: Vec2;
  /** The walls round it. */
  readonly boundary: readonly { readonly elementId: string }[];
}
/** How much tracing one sort does, in walls looked at per trace: a few seconds. Past that, where walls enclose a space isn't known. */
const MAX_TRACING = 120_000;
/** How many steps one sort takes to look for the middles of damaged slabs: about a second, as each slab is tried in many shapes. Past that, a middle isn't known. */
const MIDDLE_STEPS = 1.5e8;
/** And for all else it asks because something is damaged. Past that, every slab that isn't damaged is in doubt. */
const DOUBT_STEPS = 1e8;
/** Counts that down. Throws once it is used up. */
type Spend = (walls: number) => void;

/** A line over so many of the kernel's 5 m squares that it reads it with every trace on the level: over a kilometre long, or a long diagonal. */
const isWide = ({ a, b }: Line): boolean => (Math.abs(b.x - a.x) / 5_000 + 1) * (Math.abs(b.y - a.y) / 5_000 + 1) > 256;

/** A wall's line and half its thickness. */
type Strip = Line & { readonly half: number };
/** True when one wall reaches into the thickness of another that it doesn't share an end with. */
function isTangled(v: Strip, w: Strip): boolean {
  const reach = v.half + w.half;
  if (Math.min(v.a.x, v.b.x) > Math.max(w.a.x, w.b.x) + reach || Math.min(w.a.x, w.b.x) > Math.max(v.a.x, v.b.x) + reach || Math.min(v.a.y, v.b.y) > Math.max(w.a.y, w.b.y) + reach || Math.min(w.a.y, w.b.y) > Math.max(v.a.y, v.b.y) + reach) return false;
  const [ends, others] = [[v.a, v.b], [w.a, w.b]];
  return !ends.some((p) => others.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1)) && (ends.some((p) => distanceToOutline(p, others) < reach) || others.some((p) => distanceToOutline(p, ends) < reach));
}

/** What finding all rooms between these walls takes, counted like that. It rises steeply with the walls that run through each other, or lie in each other's thickness. */
function tracingOf(walls: readonly Strip[]): number {
  const least = walls.length + walls.length ** 2 / 30;
  if (walls.length === 0 || least > MAX_TRACING) return least;
  let crossings = 0, tangled = 0;
  walls.forEach((v, i) => {
    for (let j = 0; j < i; j++) {
      const w = walls[j];
      if (w && sideOf(v.a, w) * sideOf(v.b, w) < 0 && sideOf(w.a, v) * sideOf(w.b, v) < 0) crossings++;
      else if (w && isTangled(v, w)) tangled++;
    }
  });
  // A partition does that at either end.
  return (least + 8 * crossings ** 1.6 + 8 * walls.length * Math.max(0, tangled - 2 * walls.length)) * (1 + (6 * walls.filter(isWide).length) / walls.length);
}

/** What the kernel reads to trace rooms on one level. */
interface LevelLines {
  /** Everything it looks for rooms between: the line of each wall, parapets too, and each edge of a column or a separation line. */
  readonly lines: readonly (Strip & { readonly id: string })[];
  /** The rooms between all of it. */
  readonly rooms: () => readonly Found[];
  /** The rooms between only these walls. */
  readonly roomsOf: (walls: readonly StoreyWall[]) => readonly Found[];
  /** What a trace that finds this loop, or none, takes besides going through the walls that count. It reads all there is near it, in squares of 5 m. */
  readonly costOf: (loop: readonly Vec2[] | undefined) => number;
}
/** How many of the kernel's 5 m squares a box takes, with one more on each side. */
const squaresIn = ({ west, east, south, north }: Box): number => Math.min(10_000, ((east - west) / 5_000 + 3) * ((north - south) / 5_000 + 3));
/** `elements` has no spaces. `bounding` is what of it can bound a room, with its keys, and `open` all else that decides where. */
function linesOn(elements: Elements, bounding: readonly (readonly [string, BimElement])[], open: Elements, levelId: ElementId, spend: Spend): LevelLines {
  spend(bounding.length / 50);
  const lines = bounding.flatMap(([, el]) => {
    // One that can't be read is still there.
    const edges = readOr(() => boundingElementRow(el.kind)?.segments(el, elements, levelId) ?? [], [{ elementId: el.id, start: { x: 0, y: 0 }, end: { x: 0, y: 0 } }]);
    return el.kind === "wall" && edges.length > 0 ? [{ id: el.id, a: el.start, b: el.end, half: el.thickness / 2 }] : edges.map(({ start, end }) => ({ id: el.id, a: start, b: end, half: 0 }));
  });
  const squares = squaresIn(boxOf(lines.flatMap(({ a, b }) => [a, b]).filter(hasCoordinates)));
  const ids = new Set(lines.map(({ id }) => id)), wide = lines.filter(isWide).length, walls = bounding.filter(([, el]) => el.kind === "wall" && ids.has(el.id));
  const openCount = Object.keys(open).length;
  let found: readonly Found[] | undefined;
  return {
    lines,
    roomsOf: (group) => {
      spend(tracingOf(group.map((w) => ({ a: w.a, b: w.b, half: halfThickness(elements, w) }))) + openCount / 150);
      const grouped = new Set<string>(group.map((w) => w.id));
      return detectRoomsFromWalls(Object.assign({ ...open }, Object.fromEntries(walls.filter(([, el]) => grouped.has(el.id)))), levelId);
    },
    rooms: () => {
      if (!found) spend(tracingOf(lines));
      return found ??= detectRoomsFromWalls(elements, levelId);
    },
    costOf: (loop) => (loop ? Math.min(1, (4 * squaresIn(boxOf(loop))) / squares) : 1) * (lines.length / 8 + squares / 50) + 6 * wide,
  };
}

/** The places these walls of one level enclose. They are rooms, halls round a core, and places inside the walls themselves. */
function enclosuresOf(elements: Elements, levelId: ElementId, walls: readonly StoreyWall[], level: LevelLines, spend: Spend): Enclosure[] {
  const bounding = new Set<string>(), ids = new Set<string>(walls.map((w) => w.id));
  const loopFrom = (p: Vec2): readonly Vec2[] | undefined => {
    spend(walls.length);
    const traced = previewRoomFromWalls(elements, levelId, p, (id) => ids.has(id)), loop = traced.ok ? traced.outline : undefined;
    // It compares every two sides of a loop, or looks for the gap in the walls.
    spend(level.costOf(loop) + (loop ?? walls).length ** 2 / 90);
    return loop;
  };
  const noted = (rooms: readonly Found[]): readonly Found[] => {
    for (const { elementId } of rooms.flatMap((r) => r.boundary)) bounding.add(elementId);
    return rooms;
  };
  const roomsOf = (group: readonly StoreyWall[]): readonly Found[] => noted(level.roomsOf(group));
  // First, as this stops at once when there are too many walls. Every two of them are compared next.
  const whole = roomsOf(walls), groups = joinedWalls(elements, walls).map((group) => {
    const [x, y] = [group.flatMap((w) => [w.a.x, w.b.x]), group.flatMap((w) => [w.a.y, w.b.y])];
    return { group, west: lowestOf(x), east: highestOf(x), south: lowestOf(y), north: highestOf(y) };
  });
  // The room finder leaves out a hall round a core. Without the walls that stand free inside it, it finds the hall too.
  const found = [...whole, ...groups.flatMap((g) => {
    const inside = new Set(groups.flatMap((o) => (o.west > g.west && o.east < g.east && o.south > g.south && o.north < g.north ? o.group : [])));
    return inside.size === 0 ? [] : roomsOf(walls.filter((w) => !inside.has(w))).filter(({ outline }) => [...inside].some((w) => pointInOutline(w.a, outline)));
  })];
  // A wall that isn't one of these (a parapet) still changes how they are joined, and then their faces may not meet. So with one on the level, a room
  // counts only as the tracer finds it with every wall there. From the middle of a hall it finds the core, so it also looks from beside each side.
  const isMixed = level.lines.some(({ id }) => !ids.has(id));
  const rooms: Pick<Found, "outline" | "centre">[] = isMixed ? [] : found;
  // Nothing outside all of these walls is between them.
  const extent = { west: lowestOf(groups.map((g) => g.west)), east: highestOf(groups.map((g) => g.east)), south: lowestOf(groups.map((g) => g.south)), north: highestOf(groups.map((g) => g.north)) };
  if (isMixed) for (const { outline, centre } of [...found, ...noted(level.rooms())]) for (const p of [centre, ...besideSides(outline)]) {
    if (p.x < extent.west || p.x > extent.east || p.y < extent.south || p.y > extent.north || rooms.some((room) => pointInOutline(p, room.outline))) continue;
    const loop = loopFrom(p);
    if (loop) rooms.push({ outline: loop, centre: p });
  }
  // It also leaves out the walls' own thickness, and a shaft too small for a room. There, ask from inside the wall, and only where a slab could have been: each answer takes a while.
  const loops: (readonly Vec2[])[] = [];
  const loopAt = (p: Vec2): readonly Vec2[] | undefined => {
    const known = loops.find((outline) => pointInOutline(p, outline));
    if (known) return known;
    const loop = loopFrom(p);
    if (loop) loops.push(loop);
    return loop;
  };
  const inWalls = groups.flatMap(({ group }) => group.flatMap((w) => stretchesOf(elements, w, group).map(({ a, b, isJoined, middles, body }): Enclosure => {
    let asked: Pieces | undefined;
    // Another wall drawn partly over this one splits it lengthwise, so look on both sides of the middle too.
    const closed = (): Pieces => middles.flatMap((p) => {
      const loop = loopAt(p);
      // A loop with no room in it goes round a small shaft, or is a part of the wall.
      return !loop ? [] : [rooms.some((r) => pointInOutline(r.centre, loop)) ? clipTo(loop, body) : loop];
    });
    return { at: [a, b], within: (stored) => {
      if (!(isJoined && !bounding.has(w.id)) && areaOf(coverable([body], stored)) <= 1) return [];
      asked ??= closed();
      return coverable(asked, stored);
    } };
  })));
  return [...rooms.map(({ outline }): Enclosure => ({ at: outline, within: (stored) => coverable([outline], stored) })), ...inWalls];
}

/**
 * The spaces that storey walls enclose, as `walledIn` finds them: each shows a use of a floor at the heights where the same walls stand near it.
 * Finding them takes a while, so only where a damaged slab can have been.
 */
function enclosedUses(all: Elements, walls: readonly StoreyWall[], lost: readonly Pick<Lost, "slab" | "top">[]): Use[] {
  const halves = new Map(walls.map((w) => [w, halfThickness(all, w)]));
  const canReach = (near: readonly StoreyWall[], fromMm: number, toMm: number): boolean => {
    const margin = 1_000 + highestOf(near.map((w) => halves.get(w) ?? 0)), [x, y] = [near.flatMap((w) => [w.a.x, w.b.x]), near.flatMap((w) => [w.a.y, w.b.y])];
    const [west, east, south, north] = [lowestOf(x) - margin, highestOf(x) + margin, lowestOf(y) - margin, highestOf(y) + margin];
    const round = [{ x: west, y: south }, { x: east, y: south }, { x: east, y: north }, { x: west, y: north }];
    return lost.some(({ slab, top }) => {
      const lowestMm = top.lowestMm();
      return lowestMm <= toMm && (top.mayRise || lowestMm >= fromMm) && readOr(() => areaOf(coverable([round], slab.outline)) > 1, true);
    });
  };
  const uses: Use[] = [];
  const known = new Map<unknown, readonly Box[] | undefined>();
  const looking: Effort = { left: MIDDLE_STEPS };
  const middlesOf = (stored: unknown): readonly Box[] | undefined => {
    if (!known.has(stored)) known.set(stored, within(looking, () => possibleMiddles(stored), () => undefined));
    return known.get(stored);
  };
  // A damaged wall stops the tracer, and the kernel keeps what it had worked out by then. So leave those out, in copies only this uses.
  // A space on a room hides it from the kernel's room finder, so they have no spaces either.
  const elements: Elements = Object.fromEntries(Object.entries(withoutDamagedWalls(all)).filter(([, el]) => el && el.kind !== "space"));
  const edging = edgesOf(elements), open = besideEdges(elements, edging);
  let left = MAX_TRACING;
  const spend: Spend = (count) => {
    left -= count;
    if (left < 0) throw new Error("too many walls to trace");
  };
  const byHeight = walls.filter((w) => Number.isFinite(w.baseMm)).sort((v, w) => v.baseMm - w.baseMm);
  const standsNear = (w: StoreyWall, atMm: number): boolean => Math.abs(w.baseMm - atMm) <= FLOOR_STEP_MM;
  /** True when three walls stand near this height, on any level: what it takes to enclose something, as in `walledIn`. */
  const areThreeNear = (atMm: number): boolean => {
    let [from, to, count] = [0, byHeight.length, 0];
    while (from < to) {
      const middle = (from + to) >> 1;
      if ((byHeight[middle]?.baseMm ?? 0) < atMm - FLOOR_STEP_MM - 1) from = middle + 1; else to = middle;
    }
    for (let w = byHeight[from]; w && w.baseMm <= atMm + FLOOR_STEP_MM + 1 && count < 3; w = byHeight[++from]) if (standsNear(w, atMm)) count++;
    return count === 3;
  };
  // Which walls stand near a floor changes only at these heights.
  const changes = [...new Set(byHeight.flatMap((w) => [w.baseMm - FLOOR_STEP_MM, w.baseMm + FLOOR_STEP_MM]))].sort((a, b) => a - b);
  for (const levelId of new Set(byHeight.map((w) => w.levelId))) {
    if (!levelId) continue;
    const onLevel = walls.filter((w) => w.levelId === levelId && w.isSound && Number.isFinite(w.baseMm));
    const traced = new Map<string, Enclosure[]>();
    let level: LevelLines | undefined;
    const bases = onLevel.map((w) => w.baseMm), lowMm = lowestOf(bases) - FLOOR_STEP_MM - 1, highMm = highestOf(bases) + FLOOR_STEP_MM + 1;
    const heights = changes.filter((at) => at >= lowMm && at <= highMm);
    // At such a height itself, the walls a step above and a step below both stand near.
    for (const [fromMm, toMm] of heights.flatMap((at, i) => [[heights[i - 1] ?? at, at], [at, at]] as const)) {
      const atMm = (fromMm + toMm) / 2, bounding = onLevel.filter((w) => standsNear(w, atMm));
      // Going through the walls takes a while too, when they stand at very many heights.
      left -= (onLevel.length + bounding.length * 10 + lost.length * 100) / 2_000;
      if (left >= 0 && (bounding.length === 0 || (bounding.length < 3 && !areThreeNear(atMm)) || !canReach(bounding, fromMm - SAME_HEIGHT_MM, toMm + SAME_HEIGHT_MM))) continue;
      // Only these walls bound a space here, as in `walledIn`. The same walls stand near more than one range of heights.
      const key = bounding.map((w) => w.id).join();
      const places = left < 0 ? [] : traced.get(key) ?? readOr(() => enclosuresOf(elements, levelId, bounding, level ??= linesOn(elements, edging, open, levelId, spend), spend), []);
      left -= places.length / 20;
      if (left < 0) {
        // Then any slab from here up may be enclosed.
        uses.push({ fromMm: fromMm - SAME_HEIGHT_MM, toMm: highMm, at: onLevel.flatMap((w) => [w.a, w.b]) });
        break;
      }
      traced.set(key, places);
      for (const { at, within } of places) uses.push({ fromMm: fromMm - SAME_HEIGHT_MM, toMm: toMm + SAME_HEIGHT_MM, reach: (stored) => { const inside = within(stored); return areaOf(inside) > 1 && toEnter(holding(inside, middlesOf(stored))); }, at });
    }
  }
  return uses;
}

interface DamagedTop {
  /** It may be higher than `lowestMm`: its slope rises further the more it covers, or its height can't be read. */
  readonly mayRise: boolean;
  /** The lowest `topMm` it can have if it keeps its sound corners and reaches each of these. */
  readonly lowestMm: (...reach: Reach[]) => number;
  /** The largest area it can have with its top no higher than this: a slope rises further the more it covers. */
  readonly largestMm2: (topMm: number) => number;
}

interface Lost {
  readonly slab: Slab;
  readonly top: DamagedTop;
  /** Round what is left of it. */
  readonly box: Box;
  /** How it can have reached something that shows a use: false when it can't, undefined when where that is can't be read. */
  readonly to: (use: Use) => Reach | false | undefined;
  /** All that it and a damaged room or space could have shared, as `shareable` gives it. */
  readonly shared: (use: Use) => Region | undefined;
}

function topOfDamaged(elements: Elements, slab: Slab): DamagedTop {
  const unknown: DamagedTop = { mayRise: true, lowestMm: () => -Infinity, largestMm2: () => Infinity };
  return readOr(() => {
    const sound = withSoundCorners(slab);
    // A slope's low edge keeps its height wherever the lost corners were.
    const edgeMm = (elementLevel(elements, slab)?.elevationMm ?? NaN) + slabTopRange(sound).lowMm;
    if (!Number.isFinite(edgeMm)) return unknown;
    const slope = slopeOf(slab);
    if (!slope) return { mayRise: false, lowestMm: () => edgeMm, largestMm2: () => Infinity };
    const own = sound.outline.map((p) => p.x * slope.x + p.y * slope.y), ownFrom = lowestOf(own), ownTo = highestOf(own);
    const climbs = new Map<Reach, Climb>();
    const climbOf = (reach: Reach): Climb => {
      const climb = climbs.get(reach) ?? reach(slope);
      climbs.set(reach, climb);
      return climb;
    };
    return {
      mayRise: true,
      lowestMm: (...reach) => {
        let [from, to, span] = [ownFrom, ownTo, 0];
        for (const c of reach.map(climbOf)) [from, to, span] = [Math.min(from, c.from), Math.max(to, c.to), Math.max(span, c.span)];
        return edgeMm + Math.max(0, to - from, span) / 2 - SAME_HEIGHT_MM;
      },
      largestMm2: (topMm) => {
        const limits = limitsOf(slab.outline);
        const [beyond, ...beside] = limits?.lines ?? [];
        if (!limits || !beyond) return Infinity;
        // The lost corner and the two beside it make a triangle. It is largest with that corner as far out as the sides and the rise let it be.
        const rise = (p: Vec2): number => p.x * slope.x + p.y * slope.y, most = 2 * (topMm - edgeMm + SAME_HEIGHT_MM);
        const room = [...beside, (p: Vec2) => ownFrom + most - rise(p), (p: Vec2) => rise(p) - ownTo + most].reduce<readonly Vec2[]>((ring, line) => clipConvexHalfPlane(ring, line), siteAround(limits.side[0]));
        const [a, b] = limits.side;
        return limits.left.areaMm2 + (Math.hypot(b.x - a.x, b.y - a.y) * Math.max(0, highestOf(room.map(beyond)))) / 2;
      },
    };
  }, unknown);
}

/**
 * Sorts a building's slabs into floors, pads and roof decks (left out of both).
 * A slab with a room, a space or a storey's walls on it, or with walls all
 * round it, is a floor. One with none of these is
 *  - a roof deck, when it covers a lower slab and either stands well above its
 *    own level, or has nothing over it and the slab below is in use;
 *  - a pad, when it is small and beside a slab at its height that is in use.
 * Any other stays a floor: a wing or a whole building drawn only as slabs so
 * far keeps its area.
 * A slab with a damaged corner is sorted by its sound corners, but never left
 * out as a roof deck: its real shape isn't known, so the caller names it.
 * Worked out once per revision: a site plan and every vehicle path ask for the same sort, and each slab in it traces the walls around it.
 */
export const buildingSlabs = oncePerRevision("civil.sortedSlabs", ({ elements }): BuildingSlabs => {
  const slabs: Floor[] = [];
  const shapeless: Slab[] = [];
  for (const slab of elementsOfKind(elements, "slab")) {
    if (!isLiveElement(slab) || !isBuildingSlab(elements, slab)) continue;
    if (!Array.isArray(slab.outline) || slab.outline.length < 3) {
      shapeless.push(slab);
      continue;
    }
    const shape = shapeOf(slab.outline);
    const top = slabTopRange({ ...slab, outline: shape.outline });
    const raisedMm = (top.lowMm + top.highMm) / 2;
    slabs.push({ ...shape, slab, raisedMm, damaged: shape.outline.length < slab.outline.length, topMm: (elementLevel(elements, slab)?.elevationMm ?? 0) + raisedMm });
  }
  const [only] = slabs;
  if (!only || (slabs.length === 1 && shapeless.length === 0)) return { floors: slabs.map((s) => s.slab), pads: [] };
  // The only slab with a shape is a floor whatever else is there, so a damaged room, space or wall can't stop this.
  const lower = (): Slab[] => {
    const deck = toOverlap(only.pieces);
    if (!deck) return [];
    const isUnder = ({ top }: Pick<Lost, "top">, ...reach: Reach[]): boolean => top.lowestMm(...reach) < only.topMm - FLOOR_STEP_MM;
    const lost = shapeless.map((slab) => ({ slab, top: topOfDamaged(elements, slab) }));
    // How far up a slope each one has to go takes a while to find. Without that, its lowest edge tells less.
    return within({ left: DOUBT_STEPS / 4 }, () => lost.filter((o) => isUnder(o, deck)), () => lost.filter((o) => isUnder(o))).map(({ slab }) => slab);
  };
  const unsorted = (): BuildingSlabs => {
    // A damaged slab isn't measured, so how it is sorted doesn't matter.
    const because = only.damaged ? [] : lower();
    return { floors: [only.slab], pads: [], ...(because.length > 0 ? { inDoubt: [{ slab: only.slab, maybe: "roof", because }], links: [{ slab: only.slab, because, ...ANYTHING }], damagedRooms: brokenRooms(elements) } : { inDoubt: [] }) };
  };
  return slabs.length > 1 ? sortSlabs(elements, slabs, shapeless) : { ...within({ left: DOUBT_STEPS }, () => readOr(() => readFrom(copyOf(behind(elements)), elements, (apart) => sortSlabs(apart, slabs, shapeless)), undefined) ?? unsorted(), unsorted), floors: [only.slab], pads: [] };
});

/**
 * A copy of the elements to look for roofs in. The kernel keeps the faces it found for a record, whatever add-ons were active then, and
 * uses those it found last again while the slabs and roofs are the same. Asking about an empty model makes it drop the last ones. So an
 * earlier read of the model never decides what is found here, and this never decides what the next one finds.
 */
function setApart(elements: Elements): Elements {
  // No shape is over a point like this, so none is measured here.
  const nowhere = { x: NaN, y: NaN }, dropLast = (): unknown => structureAboveAt({ elements: {} }, nowhere, 0);
  // A view that notes what is read has to see what is read here too.
  const own = behind(elements) === elements ? copyOf(elements) : notingReads(elements).elements;
  dropLast();
  structureAboveAt({ elements: own }, nowhere, 0);
  dropLast();
  return own;
}

function sortSlabs(elements: Elements, slabs: readonly Floor[], shapeless: readonly Slab[]): BuildingSlabs {
  // A damaged room, space or wall stops this, unless there is only one slab to sort: that one is a floor anyway.
  const alone = slabs.length === 1;
  const uses: Use[] = [];
  const read = (add: () => void, atMm: () => number): void => {
    if (!alone) add();
    else if (!readOr(() => { add(); return true; }, false)) uses.push(useAt(readOr(atMm, NaN)));
  };
  const rooms: RoomFloor[] = [];
  const addRoom = (stored: readonly Vec2[], floorMm: number, el: Room | Space): void => {
    const shape = shapeOf(stored);
    const whole = isWholeOutline(stored);
    rooms.push({ ...shape, floorMm, ...(whole ? {} : { damaged: { el, stored } }) });
    if (!whole) uses.push(useAt(floorMm, { damaged: el, stored, at: shape.outline, reach: (slab) => { const shared = shareable(stored, slab); return shared && toOverlap(shared); } }));
    else if (areaOf(shape.pieces) > MIN_OVERLAP_MM2) uses.push(useAt(floorMm, { reach: (slab) => toOverlap(coverable(shape.pieces, slab)), at: shape.outline }));
  };
  for (const room of elementsOfKind(elements, "room")) {
    const floorMm = (): number => (elementLevel(elements, room)?.elevationMm ?? 0) + roomBody(room).floorOffsetMm;
    read(() => {
      if (room.outline?.length >= 3) addRoom(room.outline, floorMm(), room);
      // A room can be listed before it is drawn. An empty outline shows no use, and no damage.
      else if (!Array.isArray(room.outline) || room.outline.length > 0) uses.push(useAt(readOr(floorMm, NaN), { damaged: room, at: Array.isArray(room.outline) ? room.outline.filter(hasCoordinates) : [] }));
    }, floorMm);
  }
  for (const space of elementsOfKind(elements, "space")) {
    const floorMm = (): number => elementLevel(elements, space)?.elevationMm ?? 0;
    read(() => {
      // A space that follows rooms is already here as its rooms.
      if (space.bounds.kind === "rooms") return;
      if ("outline" in space.bounds) addRoom(space.bounds.outline, floorMm(), space);
      else if (space.bounds.kind !== "none") uses.push(useAt(readOr(floorMm, NaN), { damaged: space }));
    }, floorMm);
  }
  const walls: StoreyWall[] = [];
  for (const wall of elementsOfKind(elements, "wall")) {
    const baseMm = (): number => (elementLevel(elements, wall)?.elevationMm ?? 0) + wallSpan(wall).base;
    read(() => {
      const span = wallSpan(wall);
      if (span.top - span.base <= PARAPET_MAX_MM) return;
      if (alone && !(hasCoordinates(wall.start) && hasCoordinates(wall.end))) throw new TypeError("a wall with no line");
      const level = elementLevel(elements, wall);
      walls.push({ id: wall.id, ...(level ? { levelId: level.id } : {}), a: wall.start, b: wall.end, baseMm: (level?.elevationMm ?? 0) + span.base, isSound: canTrace(wall) });
    }, baseMm);
  }

  let sound: readonly [Elements, readonly StoreyWall[]] | undefined;
  /** The walls that can be traced, and a copy of the elements with no others. */
  const soundWalls = (): readonly [Elements, readonly StoreyWall[]] => {
    if (!sound) {
      const kept = withoutDamagedWalls(elements);
      sound = [kept, walls.filter((w) => w.isSound)];
    }
    return sound;
  };
  let edging: ReturnType<typeof edgesOf> | undefined;
  const soundEdges = (): ReturnType<typeof edgesOf> => (edging ??= edgesOf(soundWalls()[0]));
  const misses = new Map<readonly Vec2[], (s: Shape) => boolean>();
  const mayMiss = (s: Shape, stored: readonly Vec2[]): boolean => {
    const miss = misses.get(stored) ?? missesOf(stored);
    misses.set(stored, miss);
    return miss(s);
  };
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= FLOOR_STEP_MM;
  // What is on the only slab is never asked on main, so there the quick test will do.
  const isOn = (r: RoomFloor, s: Floor): boolean => near(r.floorMm, s.topMm) && (alone ? couldOverlap : overlaps)(s, r);
  const isWalled = (s: Floor, from: Elements, among: readonly StoreyWall[], noting?: Parameters<typeof walledIn>[3]): boolean => {
    const standing = among.filter((w) => near(w.baseMm, s.topMm));
    return standing.some((w) => runsOver(w, s.outline)) || walledIn(from, middleOf(s), standing, noting);
  };
  const used = new Set<Floor>(), firstOn = new Map<Floor, RoomFloor>();
  for (const s of slabs) {
    // With fewer than three sound corners there is no middle to look from.
    if (s.outline.length < 3) continue;
    // The first room or wall that shows a use is enough.
    const first = rooms.find((r) => isOn(r, s));
    if (first) firstOn.set(s, first);
    if (first || (alone ? isWalled(s, ...soundWalls()) : isWalled(s, elements, walls))) used.add(s);
  }
  let copy: Elements | undefined;
  const own = (): Elements => (copy ??= setApart(elements));
  /**
   * How many corners the kernel goes through at a point: all that is stored for each slab, roof or deck there, so its openings too. It keeps
   * them by 5 m squares, and also goes round each outline that shares the point's square, and round every one that takes more than 256 squares.
   */
  const cornersAt = oncePer((from: Elements): ((p: Vec2) => number) => {
    const kinds = new Set<string>(surfaceFaceKinds()), all = Object.values(from).flatMap((el) => {
      const row = el && kinds.has(el.kind) ? surfaceFaceRow(el.kind) : undefined, outline = el && row && row.role !== "ceiling" ? readOr(() => row.footprint(el, from), null) : null;
      if (!el || !outline) return [];
      const corners = entriesOf(el);
      tally(10 * corners);
      const box = boxOf(outline), squareOf = (mm: number): number => Math.floor(mm / 5_000), squares = { west: squareOf(box.west), east: squareOf(box.east), south: squareOf(box.south), north: squareOf(box.north) };
      return [{ box, squares, isWide: !((squares.east - squares.west + 1) * (squares.north - squares.south + 1) <= 256), around: outline.length, corners }];
    });
    const isIn = (x: number, y: number, box: Box): boolean => x >= box.west && x <= box.east && y >= box.south && y <= box.north;
    return (p) => {
      const x = Math.floor(p.x / 5_000), y = Math.floor(p.y / 5_000);
      return all.reduce((sum, { box, squares, isWide, around, corners }) => sum + (isIn(p.x, p.y, box) ? 50 + corners : isWide || isIn(x, y, squares) ? around : 0), all.length);
    };
  });
  /** The lowest structure over the middle of `s`. However few are accepted, the kernel works out all of them there. */
  const structureOver = (s: Floor, accept: (el: BimElement) => boolean): BimElement | undefined => {
    if (isCounting()) tally(2_000 + 3 * cornersAt(own())(middleOf(s)));
    return structureAboveAt({ elements: own() }, middleOf(s), s.topMm, accept)?.element;
  };
  const isCoveredNow = oncePer((s: Floor): boolean => structureOver(s, isLiveElement) !== undefined);
  /** The slabs under each slab. */
  const known = new Map<Floor, readonly Floor[]>();
  const lowerThan = (s: Floor): readonly Floor[] => known.get(s) ?? slabs.filter((o) => { tally(1); return o.topMm < s.topMm - FLOOR_STEP_MM && couldOverlap(s, o); });
  /** A roof deck, if nothing shows that `s` itself is in use. */
  const isRoof = (s: Floor, isUsed = (o: Floor): boolean => used.has(o)): boolean => {
    const under = known.get(s) ?? slabs.filter((o) => o.topMm < s.topMm - FLOOR_STEP_MM && overlaps(s, o));
    known.set(s, under);
    return under.length > 0 && (s.raisedMm > FLOOR_STEP_MM || (under.some(isUsed) && !isCoveredNow(s)));
  };
  /** True when `s` is a pad of `o` if `o` is in use. */
  const canServe = (o: Floor, s: Floor): boolean => near(o.topMm, s.topMm) && s.areaMm2 <= o.areaMm2 * PAD_SHARE && mayBeBeside(s.box, o.box) && beside(s.outline, o.outline);
  /** A pad, if it isn't a roof deck and nothing shows that it is in use. */
  const isPad = (s: Floor, isUsed = (o: Floor): boolean => used.has(o)): boolean => slabs.some((o) => { tally(2); return s.areaMm2 <= o.areaMm2 * PAD_SHARE && isUsed(o) && canServe(o, s); });
  const sortedAs = new Map<Floor, "floor" | "pad">();
  for (const s of slabs) {
    if (used.has(s) || s.outline.length < 3) sortedAs.set(s, "floor");
    else if (s.damaged || !isRoof(s)) sortedAs.set(s, isPad(s) ? "pad" : "floor");
  }
  const allOf = (kind: "floor" | "pad"): Slab[] => slabs.filter((s) => sortedAs.get(s) === kind).map((s) => s.slab);
  const sorted = { floors: allOf("floor"), pads: allOf("pad") };
  /** Every damaged slab that could be over another one: a roof too, which is never a floor itself. */
  const damagedSlabs = (): Slab[] => elementsOfKind(elements, "slab").filter((slab) => isLiveElement(slab) && !isWholeOutline(slab.outline));
  const doubts = (): Omit<BuildingSlabs, "floors" | "pads"> => {
    /** Slabs in use only by rooms and spaces that lost a corner, which may not have reached them. */
    const maybeUsed = new Map<Floor, readonly (Room | Space)[]>();
    /** Slabs in use only by damaged rooms and spaces, which may have reached them or surely did. */
    const onlyBy = new Set<Floor>();
    /** What the kernel goes through on a level to trace a room there: each line in each 5 m square it runs through, whether that wall counts or not. */
    const onLevel = oncePer((levelId: ElementId) => {
      const [from] = soundWalls(), edges = soundEdges(), all = edges.flatMap(([, el]) => boundingElementRow(el.kind)?.segments(el, from, levelId) ?? []);
      tally(20 * edges.length + 200 * all.length);
      const squares = all.map(({ start, end }) => Math.min(256, (Math.abs(end.x - start.x) / 5_000 + 2) * (Math.abs(end.y - start.y) / 5_000 + 2)) || 256);
      // A line through more squares than that is in every look, wherever it is.
      return { lines: all.length, wide: 1_000 * squares.filter((count) => count === 256).length, steps: squares.reduce((sum, count) => sum + 200 + 50 * count, 0), box: boxOf(all.flatMap(({ start, end }) => [start, end]).filter(hasCoordinates)) };
    });
    /** True when a wall that can be read shows a use of `s`. */
    const isSurelyWalled = (s: Floor): boolean => {
      const [from, among] = soundWalls();
      tally(5 * among.length);
      return isWalled(s, from, among, (levelId, loop) => {
        const { lines, wide, steps, box } = onLevel(levelId);
        // It looks further and further out until it finds a way round. That also takes the walls that count, and then each pair of sides.
        const share = loop ? Math.min(1, (4 * squaresIn(boxOf(loop))) / squaresIn(box)) : 1, standing = Math.min(lines, among.filter((w) => w.levelId === levelId && near(w.baseMm, s.topMm)).length);
        tally(wide + share * (steps + 9_000 * standing) + 5 * (loop?.length ?? 0) ** 2);
      });
    };
    for (const [s, first] of firstOn) {
      tally(4 * rooms.length);
      // Only if that room is damaged, look for something sound. A wall that can't be read shows no use then.
      if (!first.damaged || rooms.some((r) => !r.damaged && isOn(r, s)) || readOr(() => isSurelyWalled(s), false)) continue;
      const by = rooms.flatMap((r) => (r.damaged && isOn(r, s) ? [r.damaged] : []));
      onlyBy.add(s);
      if (by.every(({ stored }) => mayMiss(s, stored))) maybeUsed.set(s, by.map(({ el }) => el));
    }

    // A missing corner hides whether a damaged slab reaches under another one. Its height can still rule that out.
    const lost = [...shapeless, ...slabs.filter((s) => s.damaged).map((s) => s.slab)].map((slab): Lost => {
      const reaches = new Map<Use, Reach | false | undefined>(), shares = new Map<Use, Region | undefined>();
      const shared = (use: Use): Region | undefined => {
        if (!shares.has(use)) { const all = use.stored && shareable(use.stored, slab.outline); shares.set(use, all && regionOf(all)); }
        return shares.get(use);
      };
      return { slab, top: topOfDamaged(own(), slab), box: boxOf(withSoundCorners(slab).outline), shared, to: (use) => {
        if (!reaches.has(use)) reaches.set(use, readOr(() => use.reach?.(slab.outline), undefined));
        return reaches.get(use);
      } };
    });
    const overhead = damagedSlabs(), isOverhead = new Set<BimElement>(overhead);
    /** The damaged slabs that cover a slab now, by what is left of them or an older placement, found in one look. Undefined when that can't be read. */
    const damagedOver = oncePer((s: Floor): ReadonlySet<BimElement> | undefined => readOr(() => {
      const there: BimElement[] = [], p = middleOf(s);
      structureOver(s, (el) => { if (isOverhead.has(el)) there.push(el); return false; });
      tally(500 * there.length);
      return new Set(there.filter((el) => {
        const row = surfaceFaceRow(el.kind), face = row?.faceAt(el, own(), p);
        return row && face && !faceHoldsUp(row.role, face, s.topMm, REST_MM);
      }));
    }, undefined));
    const covers = (slab: Slab, s: Floor): boolean => damagedOver(s)?.has(slab) ?? true;
    const isCoveredSoundly = oncePer((s: Floor): boolean => readOr(() => structureOver(s, (el) => isLiveElement(el) && !isOverhead.has(el)) !== undefined, false));
    if (lost.length > 0) for (const w of walls) uses.push(useAt(w.baseMm, isWallLength(w.a, w.b) ? { reach: (stored) => toCarry(carryable(w, stored)), at: [w.a, w.b] } : {}));
    // Walls round a floor show a use though none of them runs over it. That only matters to a slab that may not be in use.
    if (lost.length > 0 && slabs.some((s) => !s.damaged && !(used.has(s) && !maybeUsed.has(s)))) for (const use of readOr(() => enclosedUses(elements, walls, lost), [])) uses.push(use);
    /** True when every height `use` can have is near this top. */
    const isNearAll = (use: Use, topMm: number): boolean => topMm >= use.fromMm + SAME_HEIGHT_MM && topMm <= use.toMm - SAME_HEIGHT_MM && use.toMm - use.fromMm <= 2 * (FLOOR_STEP_MM + 2 * SAME_HEIGHT_MM);
    const allDamaged = uses.filter((use) => use.damaged);
    /** Every use by a damaged room or space. Each slab goes through them all, and there can be thousands of both. */
    const damagedUses = (): readonly Use[] => { tally(20 * allDamaged.length); return allDamaged; };
    // Walls can show a great many uses, mostly at the same heights.
    const usesAt = new Map<string, { readonly fromMm: number; readonly toMm: number; readonly uses: Use[] }>();
    for (const use of uses) {
      const key = `${use.fromMm},${use.toMm}`, known = usesAt.get(key);
      if (known) known.uses.push(use); else usesAt.set(key, { fromMm: use.fromMm, toMm: use.toMm, uses: [use] });
    }
    /** From the lowest up, so that a slab that can't be that high needs no look at those above. */
    const heights = [...usesAt.values()].sort((a, b) => (a.fromMm < b.fromMm ? -1 : a.fromMm > b.fromMm ? 1 : 0));
    /** True when a damaged slab can be in use by something `counts` allows without `over` being in use by it too, reach `over`, and have its top from `fromMm` to where `fits` ends. */
    const canStand = ({ top, to, shared }: Lost, over: Floor, reach: Reach, fromMm: number, fits: (topMm: number) => boolean, counts: (use: Use) => boolean = () => true): boolean => {
      const leastMm = top.lowestMm(reach);
      for (const at of heights) {
        tally(10);
        // `fits` holds up to some height.
        if (!fits(at.fromMm) || (!top.mayRise && at.fromMm > leastMm)) return false;
        const standsAt = (lowestMm: number): boolean => {
          const topMm = Math.max(lowestMm, at.fromMm, fromMm);
          return fits(topMm) && topMm <= at.toMm && (top.mayRise || topMm === lowestMm);
        };
        // Reaching the use as well can only take it higher, so look at the height without it first: that is quick.
        if (standsAt(leastMm) && at.uses.some((use) => {
          tally(10);
          if (!counts(use)) return false;
          const used = to(use);
          if (used === false || (use.stored && isNearAll(use, over.topMm) && isWithin(shared(use), over))) return false;
          return !used || standsAt(top.lowestMm(reach, used));
        })) return true;
      }
      return false;
    };
    /** False when a damaged slab's top can't be from `fromMm` to where `fits` ends, whatever it reaches: that only takes it higher. */
    const canBeAt = ({ top }: Lost, fromMm: number, fits: (topMm: number) => boolean): boolean => { const lowestMm = top.lowestMm(); return fits(lowestMm) && (top.mayRise || lowestMm >= fromMm); };
    const onSlab = new Map<Use, Map<Floor, Region | undefined>>();
    /** The part of `o` that a damaged room or space can use. Undefined when that is too small. */
    const usable = (use: Use, o: Floor): Region | undefined => {
      const known = onSlab.get(use) ?? new Map<Floor, Region | undefined>();
      onSlab.set(use, known);
      tally(20);
      if (!known.has(o)) {
        tally(100);
        const within = regionOf(coverable(o.pieces, use.stored));
        known.set(o, within.areaMm2 > MIN_OVERLAP_MM2 ? within : undefined);
      }
      return known.get(o);
    };
    /** True when a damaged room or space can use `o` without using `over`, a slab on or above it. */
    const canUse = (use: Use, o: Floor, over?: Floor): boolean => {
      if (o.topMm < use.fromMm || o.topMm > use.toMm) return false;
      const within = usable(use, o);
      return within !== undefined && !(over && isNearAll(use, over.topMm) && isWithin(within, over));
    };
    /** The damaged rooms and spaces that may show a use of a slab nothing else shows in use, and not of `over`. */
    const mayUse = (o: Floor, over: Floor): (Room | Space)[] => o.damaged || used.has(o) ? [] : damagedUses().flatMap((use) => (use.damaged && canUse(use, o, over) ? [use.damaged] : []));
    /** The damaged rooms and spaces that may have been on `s`. */
    const mayBeOn = (s: Floor): (Room | Space)[] => damagedUses().flatMap((use) => (use.damaged && s.topMm >= use.fromMm && s.topMm <= use.toMm && usable(use, s) ? [use.damaged] : []));
    /** True when `o` is in use, and can be with `over` out of use. */
    const isUsedWithout = (o: Floor, over: Floor): boolean => used.has(o) && (!onlyBy.has(o) || damagedUses().some((use) => canUse(use, o, over)));
    /** True when a damaged slab still reached everything that what is left of it reaches, at the same height. */
    const keepsWhatIsLeft = (o: Floor): boolean => !slopeOf(o.slab) && lostCorner(o.slab.outline) === "nothing";
    /** The damaged records without which `s` may not be a pad: each slab it is a pad of lost a corner, or is in use only by a room or space that did. */
    const mayNotPad = (s: Floor): (Slab | Room | Space)[] => {
      tally(2 * slabs.length);
      const serves = slabs.filter((o) => used.has(o) && canServe(o, s));
      const unsure = serves.map((o) => [...(o.damaged && !keepsWhatIsLeft(o) ? [o.slab] : []), ...(maybeUsed.get(o) ?? [])]);
      return unsure.every((because) => because.length > 0) ? unsure.flat() : [];
    };
    /** The damaged slabs that may be a floor under `s`. */
    const mayBeUnder = (s: Floor): readonly Slab[] => {
      if (areaOf(s.pieces) <= MIN_OVERLAP_MM2) return [];
      const below = (topMm: number): boolean => topMm < s.topMm - FLOOR_STEP_MM;
      tally(10 * lost.length);
      return lost.filter((o) => {
        if (!canBeAt(o, -Infinity, below)) return false;
        const deck = toOverlap(coverable(s.pieces, o.slab.outline));
        return deck && (s.raisedMm > FLOOR_STEP_MM ? below(o.top.lowestMm(deck)) : canStand(o, s, deck, -Infinity, below));
      }).map((o) => o.slab);
    };
    /** True when a damaged slab can be high enough to cover `s`, and may hold its middle, or covers it now by an older placement. */
    const mayBeOver = (slab: Slab, s: Floor): boolean => readOr(() => {
      const p = middleOf(s), highestMm = (elementLevel(own(), slab)?.elevationMm ?? NaN) + highestTopAt(slab, p);
      return (!(highestMm <= s.topMm + REST_MM) && holdsAt(own(), slab, p) !== false && mayHold(p, slab.outline)) || covers(slab, s);
    }, true);
    /** True when `s` is covered however the damaged slabs over it were, also if one of them doesn't cover it now. */
    const isSurelyCovered = (s: Floor): boolean =>
      overhead.some((slab) => stillCovers(own(), slab, s)) || isCoveredSoundly(s);
    /** The damaged records that hide whether `s` is a roof deck. */
    const mayRoof = (s: Floor, lostUnder: readonly Slab[]): (Slab | Room | Space)[] => {
      if (areaOf(s.pieces) <= MIN_OVERLAP_MM2) return [];
      const raised = s.raisedMm > FLOOR_STEP_MM;
      const because = [
        ...lostUnder,
        ...lowerThan(s).flatMap((o) => mayUse(o, s)),
      ];
      if (raised) return because;
      if (isSurelyCovered(s)) return [];
      if (!readOr(() => isCoveredNow(s), false)) return because;
      // A damaged slab above it may not have covered it.
      const over = overhead.filter((slab) => !stillCovers(own(), slab, s));
      if (because.length === 0 && !lowerThan(s).some((o) => isUsedWithout(o, s))) return [];
      return [...because, ...over.filter((slab) => covers(slab, s))];
    };
    const useBoxes = new Map<Use, Box>();
    const useBox = (use: Use): Box => {
      const box = useBoxes.get(use) ?? boxOf(use.at ?? []);
      useBoxes.set(use, box);
      return box;
    };
    /** The damaged records that hide whether `s` is a pad. Only beside what is left of a damaged slab or what shows its use: a slab on its own is a building. */
    const mayPad = (s: Floor): { readonly of: readonly Slab[]; readonly shownBy: readonly (Room | Space)[] } => {
      const lowest = s.topMm - FLOOR_STEP_MM - SAME_HEIGHT_MM, highest = s.topMm + FLOOR_STEP_MM + SAME_HEIGHT_MM, noise = areaNoise(s.outline);
      tally(10 * lost.length + 2 * slabs.length);
      return {
        of: lost.filter((o) => {
          if (!canBeAt(o, lowest, (topMm) => topMm <= highest)) return false;
          const edge = toNeighbour(adjoinable(s.outline, o.slab.outline)), isBy = mayBeBeside(s.box, o.box);
          // The slab is no higher than what shows its use allows, and so no larger than its slope lets it be there.
          return edge && canStand(o, s, edge, lowest, (topMm) => topMm <= highest, (use) => (isBy || mayBeBeside(s.box, useBox(use)))
            && s.areaMm2 - noise <= (o.top.largestMm2(Math.min(highest, use.toMm)) + noise) * PAD_SHARE);
        }).map((o) => o.slab),
        shownBy: slabs.filter((o) => canServe(o, s)).flatMap((o) => mayUse(o, s)),
      };
    };
    /** The least area `s` can have had, if it is a floor however large it was: nothing is low enough to make it a roof deck, or large enough to make it a pad. */
    const leastFloor = (s: Floor): number => {
      const areaMm2 = s.damaged && !slopeOf(s.slab) ? leastAreaOf(s.slab.outline) : 0;
      if (areaMm2 === 0) return 0;
      tally(4 * slabs.length);
      const others = slabs.filter((o) => o !== s);
      return shapeless.length > 0 || others.some((o) => o.topMm < s.topMm - FLOOR_STEP_MM + SAME_HEIGHT_MM || (o.damaged && slopeOf(o.slab))
        || (Math.abs(o.topMm - s.topMm) <= FLOOR_STEP_MM + SAME_HEIGHT_MM && (o.damaged || areaMm2 <= o.areaMm2 * PAD_SHARE + areaNoise(o.outline)))) ? 0 : areaMm2;
    };
    /** True when a damaged slab is a roof deck wherever its lost corner was: raised over a whole slab it can't have missed, with nothing that can use it. */
    const isSureRoof = ({ slab, top, to }: Lost): boolean => readOr(() => {
      const s = slabs.find((o) => { tally(1); return o.slab === slab; }), lowestMm = top.lowestMm();
      return !!s && s.raisedMm > FLOOR_STEP_MM
        && slabs.some((o) => { tally(1); return !o.damaged && o.topMm < lowestMm - FLOOR_STEP_MM - SAME_HEIGHT_MM && couldOverlap(o, s) && !mayMiss(o, slab.outline); })
        && uses.every((use) => { tally(5); return use.toMm < lowestMm || (!top.mayRise && use.fromMm > lowestMm) || to(use) === false; });
    }, false);
    const perSlab = <T>(of: (s: Floor) => T): ((s: Floor) => T) => {
      const known = new Map<Floor, T>();
      return (s) => {
        const value = known.get(s) ?? of(s);
        known.set(s, value);
        return value;
      };
    };
    const lostUnder = perSlab(mayBeUnder), padMaybe = perSlab(mayPad);
    const isSurelyUsed = (s: Floor): boolean => used.has(s) && !maybeUsed.has(s);
    /** The least area of a damaged room or space that was on `s`. If what is left of it isn't on `s`, the lost corner only added to that. */
    const leastOn = ({ stored }: Use, s: Floor): number => {
      const limits = limitsOf(stored);
      return Math.max(MIN_OVERLAP_MM2, limits && !couldOverlap(s, limits.left) ? areaOf(limits.left.pieces) - areaNoise(limits.left.outline) : 0, leastAreaOf(stored));
    };
    /** The least area of a damaged slab that was under `s`, and of one that `s` was a pad of. */
    const leastUnder = (slab: Slab, s: Floor): number => readOr(() => {
      const left = limitsOf(slab.outline)?.left;
      return !left || couldOverlap(s, left) ? 0 : leastAreaTo(slab.outline, coverable(s.pieces, slab.outline).filter((piece) => areaOf([piece]) > 1).flat());
    }, 0);
    const leastBeside = (slab: Slab, s: Floor): number => readOr(() => {
      const left = limitsOf(slab.outline)?.left;
      return !left || beside(s.outline, left.outline) ? 0 : leastAreaTo(slab.outline, adjoinable(s.outline, slab.outline), PAD_REACH_MM);
    }, 0);
    const linkOf = (s: Floor): SlabLink => {
      const isDamagedFloor = (o: Floor): boolean => o.damaged && used.has(o) && !(isSurelyUsed(o) && readOr(() => keepsWhatIsLeft(o), false));
      const canBeUsed = (o: Floor): boolean => (o.damaged ? used.has(o) && !isDamagedFloor(o) : isUsedWithout(o, s) || mayUse(o, s).length > 0);
      const under = lowerThan(s), isUnder = new Set(under.map((o) => o.slab)), raised = s.raisedMm > FLOOR_STEP_MM;
      const isCovered = !raised && isSurelyCovered(s);
      // What is left of a slab may reach this one already. Then it is no larger for it.
      const over = isCovered ? [] : [...under.filter((o) => o.damaged).map((o) => ({ slab: o.slab, leastMm2: 0 })), ...lostUnder(s).filter((slab) => !isUnder.has(slab)).map((slab) => ({ slab, leastMm2: leastUnder(slab, s) }))];
      const roof = raised ? { isSure: under.some((o) => !o.damaged), needs: [], isOpen: false, may: under.length + lostUnder(s).length > 0, over }
        : isCovered ? { isSure: false, needs: [], isOpen: false, may: false, over }
          : { isSure: false, needs: under.filter(canBeUsed).map((o) => o.slab), may: under.some(isDamagedFloor) || lostUnder(s).length > 0, over,
            isOpen: overhead.some((slab) => mayBeOver(slab, s)) };
      const mayBeUsed = maybeUsed.has(s) || (!used.has(s) && mayBeOn(s).length > 0), by = mayBeUsed ? damagedUses().filter((use) => canUse(use, s)) : [];
      tally(slabs.length + 300 * by.length);
      const serves = slabs.filter((o) => canServe(o, s)), needs = serves.filter(canBeUsed);
      // As a roof deck it adds the least already, so what else may serve it doesn't matter then, unless a damaged slab has to be larger for that.
      const isSettled = roof.isSure || (roof.may && !over.every((o) => o.leastMm2 > 0)) || needs.some(isSurelyUsed) || (!roof.isOpen && under.some((o) => !raised && !isCovered && canBeUsed(o) && isSurelyUsed(o)));
      const hosts = isSettled ? [] : [...new Set([...padMaybe(s).of, ...serves.filter(isDamagedFloor).map((o) => o.slab)])].map((slab) => ({ slab, leastMm2: leastBeside(slab, s) }));
      const isUncovered = isCovered && !used.has(s) && readOr(() => isRoof(s), false);
      return {
        slab: s.slab, isUncovered, because: [...new Set([...(roof.isOpen || isUncovered ? overhead.filter((slab) => mayBeOver(slab, s)) : []), ...(mayBeUsed ? [...by.flatMap((use) => use.damaged ?? []), ...(maybeUsed.get(s) ?? [])] : []), ...(roof.may ? [...lostUnder(s), ...under.filter(isDamagedFloor).map((o) => o.slab)] : []), ...hosts.map((o) => o.slab)])], mayBeUsed, usedWith: by.length > 0 ? slabs.filter((o) => o !== s && !o.damaged && !isSurelyUsed(o) && !by.some((use) => { tally(10); return canUse(use, s, o); })).map((o) => o.slab) : [],
        usedBy: by.flatMap((use) => (use.damaged ? [{ el: use.damaged, leastMm2: leastOn(use, s) }] : [])), roof,
        pad: { needs: needs.map((o) => o.slab), hosts, isNow: !used.has(s) && isPad(s) },
      };
    };
    const hidden = lost.length > 0 || overhead.length > 0 || uses.some((use) => use.damaged);

    const inDoubt: FloorInDoubt[] = [];
    for (const [s, kind] of sortedAs) {
      const shownBy = maybeUsed.get(s) ?? [], pad = kind === "pad";
      if (!hidden || s.outline.length < 3 || s.damaged || (used.has(s) && shownBy.length === 0)) continue;
      tally(slabs.length);
      const isUsed = (o: Floor): boolean => isUsedWithout(o, s);
      // A damaged roof over it can't be seen now, but it may cover it for sure once repaired.
      const isBare = shownBy.length > 0 && (s.raisedMm > FLOOR_STEP_MM || !isSurelyCovered(s)) && readOr(() => isRoof(s, isUsed), false);
      const roof = [...(isBare ? shownBy : []), ...mayRoof(s, lostUnder(s))];
      if (roof.length > 0) inDoubt.push({ slab: s.slab, maybe: "roof", because: [...new Set([...shownBy, ...roof])] });
      else if (!pad) {
        const may = padMaybe(s);
        const isNow = shownBy.length > 0 && slabs.some((o) => isUsed(o) && canServe(o, s));
        if (isNow || may.of.length + may.shownBy.length > 0) inDoubt.push({ slab: s.slab, maybe: "pad", because: [...new Set([...shownBy, ...may.of, ...may.shownBy])] });
      } else {
        const floor = [...mayBeOn(s), ...mayNotPad(s)];
        if (floor.length > 0) inDoubt.push({ slab: s.slab, maybe: "floor", because: [...new Set(floor)] });
      }
    }
    const leastMm2 = new Map(inDoubt.length > 0 ? slabs.flatMap((s) => { const areaMm2 = leastFloor(s); return areaMm2 > 0 ? [[s.slab, areaMm2] as const] : []; }) : []);
    let all: FloorInDoubt["because"] | undefined;
    const everything = (): FloorInDoubt["because"] => (all ??= [...new Set([...overhead, ...lost.map((o) => o.slab), ...uses.flatMap((use) => use.damaged ?? [])])]);
    const links = !hidden ? [] : slabs.filter((s) => !s.damaged && !isSurelyUsed(s)).map((s) => readOr(() => linkOf(s), { slab: s.slab, because: everything(), ...ANYTHING }));
    const damagedRooms = uses.flatMap(({ damaged: el, stored }) => (el ? [{ el, leastMm2: leastAreaOf(stored) }] : []));
    return { inDoubt, links, damagedRooms, surelyUsed: new Set(slabs.filter(isSurelyUsed).map((s) => s.slab)), leastMm2, sureRoofs: new Set(links.length > 0 ? lost.filter(isSureRoof).map((o) => o.slab) : []) };
  };
  // What is only looked at because something is damaged must never stop the sort. When it can't be worked out, every slab that isn't damaged is in doubt.
  const unknown = (): ReturnType<typeof doubts> => {
    const because = [...new Set([...shapeless, ...slabs.filter((s) => s.damaged).map((s) => s.slab), ...damagedSlabs(), ...uses.flatMap((use) => use.damaged ?? [])])], sound = because.length > 0 ? slabs.filter((s) => !s.damaged) : [];
    return {
      inDoubt: sound.flatMap((s) => { const kind = sortedAs.get(s); return kind ? [{ slab: s.slab, maybe: kind === "pad" ? "floor" as const : "roof" as const, because }] : []; }),
      links: sound.map((s) => ({ slab: s.slab, because, ...ANYTHING })),
      damagedRooms: brokenRooms(elements),
    };
  };
  return { ...sorted, ...within({ left: DOUBT_STEPS }, () => (alone ? doubts() : readOr(doubts, undefined) ?? unknown()), unknown) };
}
