import {
  areaConvexPieces,
  convexIntersectionArea,
  distanceToOutline,
  elementLevel,
  elementsOfKind,
  isFloorAreaSlab,
  isLiveElement,
  outlineAreaMm2,
  pointInOutline,
  previewRoomFromWalls,
  roomBody,
  slabTopRange,
  structureAboveAt,
  wallSpan,
  type ElementId,
  type ModelState,
  type Room,
  type Slab,
  type Space,
  type Vec2,
  type Wall,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-pack/runtime";

type Elements = ModelState["elements"];

/** A floor's top can sit this far from the datum of its level, or of the rooms on it (a slab recess, a dock, a topping), mm. */
const FLOOR_STEP_MM = 1000;
/** A wall no taller than this on a deck is a parapet or a curb, not a storey, mm. */
const PARAPET_MAX_MM = 1500;
/** Plan overlap below this is two edges that meet, mm². */
const MIN_OVERLAP_MM2 = 100_000;
/** How far apart a wall is sampled to see whether it runs over a slab, mm. */
const WALL_STEP_MM = 300;
/** A pad lies within this of the floor it serves, mm. */
const PAD_REACH_MM = 1000;
/** A pad is at most this share of the floor it serves. A bigger slab could be a wing with no walls yet. */
const PAD_SHARE = 0.25;
/** A wall's centreline this close to a slab's edge is on the edge, mm. */
const EDGE_MM = 25;

/** Paving, walks, lawns and beds: slabs the site is made of, never a building's floor. */
export function isSiteSlab(elements: Elements, slab: Slab): boolean {
  return !isFloorAreaSlab(elements, slab) || slab.partition?.discipline === "civil" || slab.id.startsWith("site-slab-")
    || (typeof slab.typeId === "string" && slab.typeId.startsWith("type-slab-civil"));
}

/** A slab that could be a building's floor: not a roof, and not the site's own paving, walks, lawns or beds. */
function isBuildingSlab(elements: Elements, slab: Slab): boolean {
  if (isSiteSlab(elements, slab)) return false;
  return !("role" in slab && slab.role === "roof");
}

/** True when a stored corner has coordinates. A damaged file can hold null in place of a whole corner. */
export function hasCoordinates(corner: unknown): corner is Vec2 {
  return typeof corner === "object" && corner !== null && "x" in corner && "y" in corner
    && Number.isFinite(corner.x) && Number.isFinite(corner.y);
}

/** True for a list of three corners or more, all with coordinates. */
export function isWholeOutline(stored: unknown): stored is readonly Vec2[] {
  if (!Array.isArray(stored) || stored.length < 3) return false;
  // Not every(), which skips an empty slot.
  for (const corner of stored) if (!hasCoordinates(corner)) return false;
  return true;
}

interface Shape {
  readonly outline: readonly Vec2[];
  readonly areaMm2: number;
  readonly pieces: readonly (readonly Vec2[])[];
}
interface Floor extends Shape {
  readonly slab: Slab;
  readonly topMm: number;
  /** Its top above its own level, mm. */
  readonly raisedMm: number;
  /** The lowest and highest its top can be: apart only when its height can't be read, or how far it slopes. */
  readonly lowMm: number;
  readonly highMm: number;
  /** The whole record reads. If not, the shape is only what its sound corners give. */
  readonly sound: boolean;
}
interface RoomFloor extends Shape {
  readonly floorMm: number;
  readonly sound: boolean;
}
interface StoreyWall {
  readonly id: ElementId;
  readonly levelId?: ElementId;
  readonly a: Vec2;
  readonly b: Vec2;
  readonly baseMm: number;
  readonly sound: boolean;
}

/** The slab with only its sound corners: the slab itself when every corner is there. */
export function withSoundCorners(slab: Slab): Slab {
  if (!Array.isArray(slab.outline)) return { ...slab, outline: [] };
  // Array.every skips holes in a sparse ring. A missing index is also a missing corner.
  for (const corner of slab.outline) {
    if (!hasCoordinates(corner)) return { ...slab, outline: slab.outline.filter(hasCoordinates) };
  }
  return slab;
}

/** The shape of an outline's sound corners. Fewer than three give a shape with no area, which nothing overlaps. */
function shapeOf(stored: readonly Vec2[]): Shape {
  const outline = Array.isArray(stored) ? stored.filter(hasCoordinates) : [];
  return { outline, areaMm2: outlineAreaMm2(outline), pieces: outline.length >= 3 ? areaConvexPieces(outline) : [] };
}

function overlaps(a: Shape, b: Shape): boolean {
  let shared = 0;
  for (const p of a.pieces) for (const q of b.pieces) {
    shared += Math.abs(convexIntersectionArea(p, q));
    if (shared > MIN_OVERLAP_MM2) return true;
  }
  return false;
}

/** True when a wall's centreline runs over the slab, not only along its edge. */
function runsOver(wall: StoreyWall, outline: readonly Vec2[]): boolean {
  const steps = Math.max(2, Math.ceil(Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) / WALL_STEP_MM));
  let inside = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const p = { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t };
    if (pointInOutline(p, outline) && distanceToOutline(p, outline) > EDGE_MM && ++inside > 1) return true;
  }
  return false;
}

/** True when two outlines come within a pad's reach of each other. */
function beside(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  return a.some((p) => pointInOutline(p, b) || distanceToOutline(p, b) <= PAD_REACH_MM) || b.some((p) => distanceToOutline(p, a) <= PAD_REACH_MM);
}

/** Use the kernel's joined wall faces. Isolated walls in four directions do not enclose a floor. */
function walledIn(elements: Elements, p: Vec2, walls: readonly StoreyWall[]): boolean {
  if (walls.length < 3) return false;
  const ids = new Set(walls.map((w) => w.id));
  const levels = new Set(walls.map((w) => w.levelId));
  for (const level of levels) {
    if (level && previewRoomFromWalls(elements, level, p, (id) => ids.has(id)).ok) return true;
  }
  return false;
}

/** The middle of a shape's largest convex piece, so always inside it. */
function middleOf(shape: Shape): Vec2 {
  let best: readonly Vec2[] = shape.outline;
  let area = -1;
  for (const piece of shape.pieces) {
    const a = Math.abs(convexIntersectionArea(piece, piece));
    if (a > area) [best, area] = [piece, a];
  }
  return { x: best.reduce((s, q) => s + q.x, 0) / best.length, y: best.reduce((s, q) => s + q.y, 0) / best.length };
}

export interface BuildingSlabs {
  /** Slabs people use as floors: what gross floor area and the building's footprint count. */
  readonly floors: readonly Slab[];
  /** Pads outside the building (a door landing, a stoop, an equipment pad): hard surface, but no floor area. */
  readonly pads: readonly Slab[];
  /** Building slabs a damaged record leaves in doubt: damaged themselves, or perhaps a floor where a pad or a roof deck was found, or the reverse. */
  readonly inDoubt: ReadonlySet<Slab>;
  /** The floors among those that may be a roof deck or a pad, so what they cross proves nothing. */
  readonly mayNotBeFloors: ReadonlySet<Slab>;
  /** Building slabs, rooms, spaces and storey walls that can't be read whole. */
  readonly damaged: readonly (Slab | Room | Space | Wall)[];
}

/** What `read` gives, or `otherwise` when a damaged record stops it. */
function readOr<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

/** A stored field that a damaged file may hold anything in. */
function field(of: unknown, key: string): unknown {
  return typeof of === "object" && of !== null && key in of ? (of as Readonly<Record<string, unknown>>)[key] : undefined;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The height of an element's level, mm: zero when it names none, NaN when what it stores can't be read or names no level. */
export function levelMm(elements: Elements, el: Slab | Room | Space | Wall): number {
  const named = [field(field(el, "placement"), "levelId"), field(el, "levelId"), field(el.partition, "level")].filter((level) => level !== undefined);
  if (!named.every((level) => typeof level === "string") || (el.partition !== undefined && (typeof el.partition !== "object" || el.partition === null || Array.isArray(el.partition)))) return NaN;
  const level = elementLevel(elements, el);
  // The commands store the level twice on a slab, and its name says which slabs are on the ground. Two that disagree say neither.
  const name = field(el.partition, "level");
  if (el.kind === "slab" && level && field(el.placement, "levelId") !== undefined && name !== undefined && name !== level.id && String(name).toLowerCase() !== level.name.toLowerCase()) return NaN;
  if (level) return isNumber(level.elevationMm) ? level.elevationMm : NaN;
  // A model may have no levels at all. Then a name says nothing.
  return named.some(Boolean) && elementsOfKind(elements, "level").length > 0 ? NaN : 0;
}

/** An area placement's height above its level: zero when none is stored, NaN when it can't be read. */
function offsetMm(el: Slab | Room): number {
  const { placement } = el;
  if (placement === undefined) return 0;
  if (field(placement, "kind") === undefined) return NaN;
  const offset = field(placement, "offsetMm");
  return offset === undefined ? 0 : isNumber(offset) ? offset : NaN;
}

/** The height of a slab's top above its level, mm, by its sound corners: NaN when what it is worked from can't be read. */
function raisedOf(slab: Slab, outline: readonly Vec2[]): number {
  const slope = field(slab.placement, "slope"), vertical = field(slab.placement, "vertical");
  if (slab.thickness !== undefined && !isNumber(slab.thickness)) return NaN;
  if (vertical !== undefined && !["top", "bottom", "center"].includes(String(vertical))) return NaN;
  if (slope !== undefined && !(isNumber(field(slope, "rise")) && isNumber(field(slope, "directionDeg")))) return NaN;
  if (!Number.isFinite(offsetMm(slab))) return NaN;
  const top = slabTopRange({ ...slab, outline });
  return (top.lowMm + top.highMm) / 2;
}

/** The outline a space is drawn with, or null for one that is only listed, or follows its rooms. */
function drawnBounds(space: Space): unknown {
  const kind = field(space.bounds, "kind");
  return kind === "none" || kind === "rooms" ? null : field(space.bounds, "outline");
}

/** True when a stored slab, room, space or wall has everything its floor area and height are read from. */
export function isWholeRecord(elements: Elements, el: Slab | Room | Space | Wall): boolean {
  return readOr(() => {
    if (el.kind === "space" && field(el.bounds, "kind") === "rooms") return Array.isArray(field(el.bounds, "roomIds"));
    // A space may be listed before it is drawn, on no level yet.
    if (el.kind === "space" && field(el.bounds, "kind") === "none") return true;
    if (!Number.isFinite(levelMm(elements, el))) return false;
    if (el.kind === "slab") return isWholeOutline(el.outline) && Number.isFinite(raisedOf(el, el.outline));
    if (el.kind === "room") return (el.outline === undefined || (Array.isArray(el.outline) && el.outline.length === 0) || isWholeOutline(el.outline)) && (el.areaSqM === undefined || isNumber(el.areaSqM)) && Number.isFinite(offsetMm(el));
    if (el.kind === "space") {
      const outline = drawnBounds(el);
      return Array.isArray(outline) && (outline.length === 0 || isWholeOutline(outline));
    }
    const span = wallSpan(el);
    return hasCoordinates(el.start) && hasCoordinates(el.end) && isNumber(el.height) && isNumber(span.base) && isNumber(span.top);
  }, false);
}

/** The lowest and highest a damaged slab's top can be. How far a slope rises isn't known without the outline. */
function topReach(elements: Elements, slab: Slab): { readonly lowMm: number; readonly highMm: number } {
  const topMm = readOr(() => levelMm(elements, slab) + raisedOf(slab, []), NaN);
  return !Number.isFinite(topMm) || field(slab.placement, "slope") !== undefined ? { lowMm: -Infinity, highMm: Infinity } : { lowMm: topMm, highMm: topMm };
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
 * Damaged records are sorted by what can be read of them, and a damaged slab is
 * never left out as a roof deck. Every slab that the missing part could move
 * from one group to another is in `inDoubt`, so the caller counts none of it.
 */
export function buildingSlabs(model: Pick<ModelState, "elements">): BuildingSlabs {
  const { elements } = model;
  // Once per element record: a site plan and every vehicle path ask for the same sort, and each slab in it traces the walls around it.
  const sorted = activePackSet().memo("civil.buildingSlabs", () => new WeakMap<Elements, BuildingSlabs>());
  const held = sorted.get(elements);
  if (held) return held;
  const damaged: (Slab | Room | Space | Wall)[] = [];
  const slabs: Floor[] = [];
  for (const slab of elementsOfKind(elements, "slab")) {
    if (!isLiveElement(slab) || !isBuildingSlab(elements, slab)) continue;
    const sound = isWholeRecord(elements, slab);
    if (!sound) damaged.push(slab);
    const shape = shapeOf(slab.outline);
    const raisedMm = readOr(() => raisedOf(slab, shape.outline), NaN);
    const topMm = readOr(() => levelMm(elements, slab), NaN) + raisedMm;
    slabs.push({ ...shape, slab, raisedMm, sound, topMm, ...(sound ? { lowMm: topMm, highMm: topMm } : topReach(elements, slab)) });
  }

  /** Where people may use a floor, as damaged records show it. NaN is any height. */
  const doubtfulMm: number[] = [];
  const soundMm: number[] = [];
  /** Reads a record, and keeps the height it stands at. A damaged one gives what can be read of it. */
  const reading = (el: Room | Space | Wall, read: (sound: boolean) => number | null): void => {
    const sound = isWholeRecord(elements, el);
    if (!sound) damaged.push(el);
    const height = sound ? read(true) : readOr(() => read(false), NaN);
    if (height !== null) (sound ? soundMm : doubtfulMm).push(height);
  };
  const rooms: RoomFloor[] = [];
  const walls: StoreyWall[] = [];
  // One slab is a floor whatever stands on it, but a damaged record is still named.
  for (const room of elementsOfKind(elements, "room")) reading(room, (sound) => {
    const floorMm = levelMm(elements, room) + (sound ? roomBody(room).floorOffsetMm : offsetMm(room));
    if (room.outline?.length >= 3) rooms.push({ ...shapeOf(room.outline), floorMm, sound });
    // One with no outline shows nothing in use, unless the outline was lost.
    return sound && !room.outline?.length ? null : floorMm;
  });
  for (const space of elementsOfKind(elements, "space")) reading(space, (sound) => {
    const floorMm = levelMm(elements, space);
    // A space that follows rooms is already here as its rooms.
    const outline = drawnBounds(space);
    if (sound && !(Array.isArray(outline) && outline.length > 0)) return null;
    if (Array.isArray(outline)) rooms.push({ ...shapeOf(outline), floorMm, sound });
    return floorMm;
  });
  for (const wall of elementsOfKind(elements, "wall")) reading(wall, (sound) => {
    const span = wallSpan(wall);
    if (span.top - span.base <= PARAPET_MAX_MM && sound) return null;
    const level = elementLevel(elements, wall);
    const baseMm = levelMm(elements, wall) + span.base;
    if (hasCoordinates(wall.start) && hasCoordinates(wall.end)) walls.push({ id: wall.id, ...(level ? { levelId: level.id } : {}), a: wall.start, b: wall.end, baseMm, sound });
    return baseMm;
  });

  const near = (a: number, b: number): boolean => Math.abs(a - b) <= FLOOR_STEP_MM;
  const inUse = (from: readonly RoomFloor[], by: readonly StoreyWall[], among: readonly Floor[]): Set<Floor> => {
    const used = new Set<Floor>();
    for (const s of among) {
      const standing = by.filter((w) => near(w.baseMm, s.topMm));
      // With fewer than three sound corners there is no middle to look from.
      if (s.outline.length < 3) continue;
      if (from.some((r) => near(r.floorMm, s.topMm) && overlaps(s, r)) || standing.some((w) => runsOver(w, s.outline)) || readOr(() => walledIn(elements, middleOf(s), standing), false)) used.add(s);
    }
    return used;
  };
  const used = slabs.length > 1 ? inUse(rooms, walls, slabs) : new Set<Floor>();
  // What the sound records show by themselves.
  const proven = damaged.length === 0 || slabs.length < 2 ? used : inUse(rooms.filter((r) => r.sound), walls.filter((w) => w.sound), slabs.filter((s) => s.sound));

  /** True with nothing over the slab. */
  const open = (s: Floor): boolean => structureAboveAt(model, middleOf(s), s.topMm, isLiveElement) === null;
  const smallBeside = (s: Floor, o: Floor): boolean => s.areaMm2 <= o.areaMm2 * PAD_SHARE && beside(s.outline, o.outline);
  const reached = (heightMm: number, o: Floor): boolean => !(heightMm < o.lowMm - FLOOR_STEP_MM || heightMm > o.highMm + FLOOR_STEP_MM);
  const lost = slabs.filter((s) => !s.sound);
  /** True when people may use the slab: they do, or a record of a height where it lies can't show whether they do. */
  const mayBeUsed = (o: Floor): boolean => proven.has(o) || doubtfulMm.some((h) => reached(h, o)) || (!o.sound && soundMm.some((h) => reached(h, o)));
  /** What may lie under a slab. A damaged slab lies anywhere below its height. */
  const mayBeUnder = (s: Floor): Floor[] => slabs.filter((o) => o !== s && o.lowMm < s.highMm - FLOOR_STEP_MM && (!s.sound || !o.sound || overlaps(s, o)));
  // The kernel looks at the placement's outline first, so one that is whole there still shows what it covers.
  const mayBeCovered = (s: Floor): boolean => lost.some((o) => o !== s && o.highMm > s.lowMm && !(o.lowMm === o.highMm && isWholeOutline(field(o.slab.placement, "outline"))));
  const mayBeRoof = (s: Floor): boolean => {
    if (damaged.length === 0 || proven.has(s)) return false;
    const under = mayBeUnder(s);
    return under.length > 0 && (!(s.raisedMm <= FLOOR_STEP_MM) || (under.some(mayBeUsed) && (!s.sound || mayBeCovered(s) || readOr(() => open(s), true))));
  };
  /** A damaged slab can be smaller than its corners show, and reach further. */
  const mayBePad = (s: Floor): boolean => damaged.length > 0 && !proven.has(s)
    && slabs.some((o) => o !== s && mayBeUsed(o) && o.lowMm <= s.highMm + FLOOR_STEP_MM && o.highMm >= s.lowMm - FLOOR_STEP_MM && (!s.sound || !o.sound || smallBeside(s, o)));
  /** True when what is damaged could change where the slab belongs. */
  const isInDoubt = (s: Floor, place: "floor" | "pad" | "roof"): boolean => {
    if (!s.sound) return true;
    if (damaged.length === 0 || proven.has(s)) return false;
    if (place !== "floor" && doubtfulMm.some((h) => reached(h, s))) return true;
    if (place === "roof") return !mayBeUnder(s).some((o) => o.sound && (s.raisedMm > FLOOR_STEP_MM || (proven.has(o) && !mayBeCovered(s))));
    if (mayBeRoof(s)) return true;
    if (place === "pad") return ![...proven].some((o) => near(o.topMm, s.topMm) && smallBeside(s, o));
    return mayBePad(s);
  };

  const floors: Slab[] = [];
  const pads: Slab[] = [];
  const inDoubt = new Set<Slab>();
  const mayNotBeFloors = new Set<Slab>();
  const placeOf = (s: Floor): "floor" | "pad" | "roof" => {
    if (slabs.length < 2 || used.has(s) || s.outline.length < 3) return "floor";
    const under = slabs.filter((o) => o.topMm < s.topMm - FLOOR_STEP_MM && overlaps(s, o));
    if (s.sound && under.length > 0 && (s.raisedMm > FLOOR_STEP_MM || (under.some((o) => used.has(o)) && (damaged.length === 0 ? open(s) : readOr(() => open(s), false))))) return "roof";
    return [...used].some((o) => near(o.topMm, s.topMm) && smallBeside(s, o)) ? "pad" : "floor";
  };
  for (const s of slabs) {
    const place = placeOf(s);
    // A slab stored with fewer than three corners is only named: it has no shape to count or to run into.
    if (!Array.isArray(s.slab.outline) || s.slab.outline.length < 3) {
      inDoubt.add(s.slab);
      continue;
    }
    if (place === "floor") floors.push(s.slab);
    else if (place === "pad") pads.push(s.slab);
    if (isInDoubt(s, place)) inDoubt.add(s.slab);
    if (place === "floor" && (mayBeRoof(s) || mayBePad(s))) mayNotBeFloors.add(s.slab);
  }
  const result: BuildingSlabs = { floors, pads, inDoubt, mayNotBeFloors, damaged };
  sorted.set(elements, result);
  return result;
}
