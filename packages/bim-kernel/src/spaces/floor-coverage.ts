import { measure, type Measure } from "@permitzip/bim-units";
import type { BimElement, Level, Vec2 } from "../types";
import { boxOf, type Box } from "./space-geometry";

const MAX_ROOMS = 64;
const MAX_REGIONS_PER_KIND = 64;
const area = (mm2: number): Measure => measure("area", mm2, "mm2");
const point = (x: number, y: number) => ({ x: measure("length", x, "mm"), y: measure("length", y, "mm") });

export interface FloorRoomCoverageExclusion {
  readonly roomId: string;
  readonly code: "missing" | "unsupported" | "open" | "other_level" | "outside";
  readonly reason: string;
}

export interface FloorRoomCoverageRegion {
  readonly min: { readonly x: Measure; readonly y: Measure };
  readonly max: { readonly x: Measure; readonly y: Measure };
  readonly area: Measure;
  readonly roomIds: readonly string[];
}

export interface FloorRoomCoverageAreas {
  readonly area: Measure;
  /** Exact number of sweep rectangles, even if only some fit in the report. */
  readonly regionCount: number;
  readonly regions: readonly FloorRoomCoverageRegion[];
}

export type FloorRoomCoverage =
  | { readonly status: "not_checked"; readonly slabId: string; readonly reason: string; readonly excluded: readonly FloorRoomCoverageExclusion[] }
  | {
      readonly status: "checked";
      readonly scope: "supplied_rooms_only";
      readonly slabId: string;
      readonly levelId: string;
      readonly checkedRoomIds: readonly string[];
      readonly excluded: readonly FloorRoomCoverageExclusion[];
      readonly floorArea: Measure;
      readonly coveredArea: Measure;
      readonly unclaimed: FloorRoomCoverageAreas;
      readonly overlap: FloorRoomCoverageAreas;
    };

function rectangle(outline: readonly Vec2[]): Box | undefined {
  if (outline.length !== 4 || !outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return;
  const box = boxOf(outline);
  const size = (box.maxX - box.minX) * (box.maxY - box.minY);
  if (!(size > 0) || !Number.isFinite(size)) return;
  const corners = outline.map(({ x, y }, i) => {
    const next = outline[(i + 1) % outline.length]!;
    if ((x === next.x) === (y === next.y)) return -1;
    if ((x !== box.minX && x !== box.maxX) || (y !== box.minY && y !== box.maxY)) return -1;
    return (x === box.maxX ? 2 : 0) + (y === box.maxY ? 1 : 0);
  });
  if (corners.includes(-1) || new Set(corners).size !== 4) return;
  return box;
}

function intersection(a: Box, b: Box): Box | undefined {
  const minX = Math.max(a.minX, b.minX), minY = Math.max(a.minY, b.minY);
  const maxX = Math.min(a.maxX, b.maxX), maxY = Math.min(a.maxY, b.maxY);
  return minX < maxX && minY < maxY ? { minX, minY, maxX, maxY } : undefined;
}

interface RoomRectangle extends Box { readonly id: string }
interface StripEvent { readonly y: number; readonly start: boolean; readonly id: string }

function regionsOf(floor: Box, rooms: readonly RoomRectangle[]) {
  const xs = [...new Set([floor.minX, floor.maxX, ...rooms.flatMap((r) => [r.minX, r.maxX])])].sort((a, b) => a - b);
  const unclaimed: FloorRoomCoverageRegion[] = [], overlap: FloorRoomCoverageRegion[] = [];
  let unclaimedMm2 = 0, overlapMm2 = 0, coveredMm2 = 0, unclaimedCount = 0, overlapCount = 0;
  for (let i = 1; i < xs.length; i++) {
    const x0 = xs[i - 1]!, x1 = xs[i]!;
    const events: StripEvent[] = rooms.filter((r) => r.minX <= x0 && x1 <= r.maxX)
      .flatMap((r) => [{ y: r.minY, start: true, id: r.id }, { y: r.maxY, start: false, id: r.id }]);
    events.sort((a, b) => a.y - b.y);
    let y0 = floor.minY, at = 0;
    const active = new Set<string>();
    while (y0 < floor.maxY) {
      while (events[at]?.y === y0) {
        const event = events[at++]!;
        if (event.start) active.add(event.id);
        else active.delete(event.id);
      }
      const y1 = events[at]?.y ?? floor.maxY;
      const mm2 = (x1 - x0) * (y1 - y0);
      if (active.size === 0) {
        unclaimedCount++;
        unclaimedMm2 += mm2;
        if (unclaimed.length < MAX_REGIONS_PER_KIND) {
          unclaimed.push({ min: point(x0, y0), max: point(x1, y1), area: area(mm2), roomIds: [] });
        }
      } else {
        coveredMm2 += mm2;
        if (active.size > 1) {
          overlapCount++;
          overlapMm2 += mm2;
          if (overlap.length < MAX_REGIONS_PER_KIND) {
            overlap.push({ min: point(x0, y0), max: point(x1, y1), area: area(mm2), roomIds: [...active].sort() });
          }
        }
      }
      y0 = y1;
    }
  }
  return {
    coveredArea: area(coveredMm2),
    unclaimed: { area: area(unclaimedMm2), regionCount: unclaimedCount, regions: unclaimed },
    overlap: { area: area(overlapMm2), regionCount: overlapCount, regions: overlap },
  };
}

/**
 * Plan evidence for a flat rectangular slab and explicitly named rooms.
 * The supplied lookup can be a model slice. Never search for other rooms.
 * A missing or unreadable room makes the answer unknown, not zero. Areas are
 * union areas within the slab, not per-pair sums, and do not imply a clash.
 */
export function floorRoomCoverage(find: (id: string) => BimElement | undefined, slabId: string, roomIds: readonly string[], levels: readonly Level[]): FloorRoomCoverage {
  const excluded: FloorRoomCoverageExclusion[] = [];
  const notChecked = (reason: string): FloorRoomCoverage => ({ status: "not_checked", slabId, reason, excluded });
  const slab = find(slabId);
  if (!slab) return notChecked("The slab is not in this read. Add its ID to the script's reads.");
  if (slab.kind !== "slab") return notChecked("Choose one slab to check.");
  if (slab.placement && slab.placement.kind !== "area") return notChecked("The slab's placement is not a plan area.");
  const placement = slab.placement?.kind === "area" ? slab.placement : undefined;
  // Legacy room records name their level, while a slab or space stores
  // an ID. Only a unique exact name is evidence of that ID. Don't apply view
  // matching heuristics, which can deliberately conflate different levels.
  const levelIdsByName = new Map<string, string | undefined>();
  const levelIds = new Set<string>();
  for (const level of levels) {
    levelIds.add(level.id);
    levelIdsByName.set(level.name, levelIdsByName.has(level.name) ? undefined : level.id);
  }
  const levelId = placement?.levelId ?? levelIdsByName.get(slab.partition?.level ?? "");
  if (!levelId || !levelIds.has(levelId)) return notChecked("This slab does not have a known level.");
  const floor = rectangle(placement?.outline ?? slab.outline);
  if (!floor || placement?.holes?.length || placement?.slope) return notChecked("Only flat, axis-aligned rectangular slabs without holes can be checked.");
  if (roomIds.length === 0 || roomIds.length > MAX_ROOMS) return notChecked(`Supply 1 to ${MAX_ROOMS} explicitly named rooms or spaces.`);

  const checkedRoomIds: string[] = [];
  const rooms: RoomRectangle[] = [];
  const skip = (roomId: string, code: FloorRoomCoverageExclusion["code"], reason: string) => excluded.push({ roomId, code, reason });
  for (const id of [...new Set(roomIds)].sort()) {
    const room = find(id);
    if (!room) {
      skip(id, "missing", "This room is not in the read. Add its ID to the script's reads.");
      continue;
    }
    if (room.kind !== "room" && room.kind !== "space") {
      skip(id, "unsupported", "This record is not a room or space.");
      continue;
    }
    const bounds = room.kind === "space" ? room.bounds : undefined;
    const roomPlacement = room.kind === "room" && room.placement?.kind === "area" ? room.placement : undefined;
    const roomLevel = room.kind === "room" ? roomPlacement?.levelId ?? levelIdsByName.get(room.partition?.level ?? "") : room.levelId;
    if (!roomLevel || !levelIds.has(roomLevel) || (bounds?.kind === "bounded" && bounds.levelId !== roomLevel)) {
      skip(id, "unsupported", "This room's level is missing or ambiguous. Read the model's levels and check the room's level.");
      continue;
    }
    if (roomLevel !== levelId) {
      skip(id, "other_level", "This room is on another level.");
      continue;
    }
    if (bounds?.kind === "bounded" && bounds.open) {
      skip(id, "open", "The room is no longer closed. Its last outline is not current.");
      continue;
    }
    if (room.kind === "room" && room.placement && (!roomPlacement || roomPlacement.holes?.length || roomPlacement.slope)) {
      skip(id, "unsupported", "The room's placement is not a flat area without holes.");
      continue;
    }
    const outline = room.kind === "room" ? roomPlacement?.outline ?? room.outline : bounds?.kind === "outline" || bounds?.kind === "bounded" ? bounds.outline : undefined;
    const shape = outline && rectangle(outline);
    if (!shape) {
      skip(id, "unsupported", "This read needs the room's own axis-aligned rectangular outline.");
      continue;
    }
    const clipped = intersection(floor, shape);
    if (!clipped) {
      skip(id, "outside", "No positive area of this room lies on the slab.");
      continue;
    }
    checkedRoomIds.push(id);
    rooms.push({ ...clipped, id });
  }
  if (excluded.some(({ code }) => code !== "other_level" && code !== "outside")) {
    return notChecked("Some supplied room outlines could not be checked. Coverage is unknown.");
  }
  return {
    status: "checked", scope: "supplied_rooms_only", slabId, levelId, checkedRoomIds, excluded,
    floorArea: area((floor.maxX - floor.minX) * (floor.maxY - floor.minY)),
    ...regionsOf(floor, rooms),
  };
}
