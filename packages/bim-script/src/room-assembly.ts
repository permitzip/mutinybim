import {
  MATERIAL_ID_KEY, MATERIAL_LAYER_SET_KEY, ceilingCovers, ceilingHeightAtPoint, ceilingRoleId, containsPoint,
  outlineProblem, spaceAreaM2, surfaceFaceRow, type BimElement, type Ceiling, type ModelState, type Slab, type Vec2,
} from "@permitzip/bim-kernel";
import { measure, type Measure } from "@permitzip/bim-units";

export interface RoomAssemblySpec {
  readonly spaceId: string;
  readonly at: { readonly x: Measure; readonly y: Measure };
  readonly floorSlabId?: string;
  readonly ceilingId?: string;
  readonly structureSlabId?: string;
}

export interface RoomAssemblyUnavailable {
  readonly status: "unread" | "missing" | "not_requested" | "detached" | "not_checked" | "not_stored";
  readonly sourceId?: string;
  readonly reason: string;
}

export interface RoomAssemblyValue<T> {
  readonly status: "read";
  readonly sourceId: string;
  readonly value: T;
}

export type RoomAssemblySurface =
  | RoomAssemblyUnavailable
  | {
      readonly status: "measured";
      readonly sourceId: string;
      readonly levelId: string;
      readonly sourceKind: "slab" | "ceiling";
      readonly relation: "section_context" | "authored_space_host";
      readonly elevation: Measure;
      readonly material: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      readonly layerSet: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
    };

export type RoomAssemblyReport =
  | RoomAssemblyUnavailable
  | {
      readonly status: "read_at_point";
      readonly spaceId: string;
      readonly point: { readonly x: Measure; readonly y: Measure };
      readonly planArea: RoomAssemblyValue<Measure>;
      readonly levelDatum: RoomAssemblyValue<Measure>;
      readonly statedCeilingHeight: RoomAssemblyValue<Measure> | RoomAssemblyUnavailable;
      readonly statedSlabToSlabHeight: RoomAssemblyValue<Measure> | RoomAssemblyUnavailable;
      readonly floorSlab: RoomAssemblySurface;
      readonly ceiling: RoomAssemblySurface;
      readonly structureSlab: RoomAssemblySurface;
      /** There is no authored room finish assignment in this read. Body material is not a finish. */
      readonly roomFinish: RoomAssemblyUnavailable;
    };

type Elements = ModelState["elements"];
const mm = (value: number): Measure => measure("length", value, "mm");
const known = <T>(sourceId: string, value: T): RoomAssemblyValue<T> => ({ status: "read", sourceId, value });

function unavailable(status: RoomAssemblyUnavailable["status"], reason: string, sourceId?: string): RoomAssemblyUnavailable {
  return { status, reason, ...(sourceId !== undefined ? { sourceId } : {}) };
}

function unseen(complete: boolean, sourceId: string): RoomAssemblyUnavailable {
  return complete
    ? unavailable("missing", "There is no record with this ID in the native model.", sourceId)
    : unavailable("unread", "There is no record with this ID in the script's read. Include its ID in reads.ids.", sourceId);
}

function statedHeight(spaceId: string, value: number | undefined, label: string): RoomAssemblyValue<Measure> | RoomAssemblyUnavailable {
  if (value === undefined) return unavailable("not_stored", `The space does not state its ${label}.`, spaceId);
  if (!Number.isFinite(value) || value <= 0) return unavailable("not_checked", `The stated ${label} is not a positive length.`, spaceId);
  return known(spaceId, mm(value));
}

function authoredRef(elements: Elements, el: Slab | Ceiling, key: string, complete: boolean): RoomAssemblyValue<string> | RoomAssemblyUnavailable {
  // Read only the explicit value and its real type. The material resolver can
  // supply a ceiling hatch material by form, which isn't an authored finish.
  // Ceilings store these in values too, but are not core element kinds for the
  // generic elementTypeValue/elementValueSource helpers.
  const found = (sourceId: string, value: unknown) =>
    typeof value === "string" && value.length > 0
      ? known(sourceId, value)
      : unavailable("not_checked", `The authored ${key} is not a usable reference.`, sourceId);
  const own = el.values?.[key];
  if (own !== undefined) return found(el.id, own);
  if (el.typeId) {
    const type = elements[el.typeId];
    if (!type) return unseen(complete, el.typeId);
    if (type.kind !== "element_type" && type.kind !== "part_type") return unavailable("not_checked", "The linked record is not a supported element type.", el.typeId);
    const ref = type.kind === "element_type" ? type.values?.[key] : type.definition.typeValues[key];
    if (ref !== undefined) return found(type.id, ref);
  }
  return unavailable("not_stored", `No authored ${key} on the record or its readable type.`, el.id);
}

function measured(elements: Elements, el: Slab | Ceiling, levelId: string, z: number, complete: boolean): RoomAssemblySurface {
  return {
    status: "measured", sourceId: el.id, levelId, sourceKind: el.kind,
    relation: el.kind === "ceiling" ? "authored_space_host" : "section_context",
    elevation: mm(z),
    material: authoredRef(elements, el, MATERIAL_ID_KEY, complete),
    layerSet: authoredRef(elements, el, MATERIAL_LAYER_SET_KEY, complete),
  };
}

function slabAt(
  elements: Elements, id: string | undefined, levelId: string, roomZ: number, point: Vec2, side: "floor" | "structure", complete: boolean,
): RoomAssemblySurface {
  if (!id) return unavailable("not_requested", "No slab ID was supplied. A level datum is not a floor assembly.");
  const el = elements[id];
  if (!el) return unseen(complete, id);
  if (el.kind !== "slab") return unavailable("not_checked", "This source is not a slab.", id);
  const placement = el.placement;
  // The native slab face reader currently places the top at its level.
  // Do not present that simplified face as an offset or sloped slab's face.
  if (placement?.kind !== "area" || placement.slope || placement.offsetMm !== 0 || placement.vertical !== "top") {
    return unavailable("not_checked", "This read supports placed flat slabs whose tops are at their levels.", id);
  }
  const slabLevel = elements[placement.levelId];
  if (!slabLevel) return unseen(complete, placement.levelId);
  if (slabLevel.kind !== "level") return unavailable("not_checked", "The slab's level reference does not name a level.", placement.levelId);
  if (!containsPoint(placement.outline, point) || placement.holes?.some((ring) => containsPoint(ring, point))) {
    return unavailable("not_checked", "This slab does not cover the probe point.", id);
  }
  const face = surfaceFaceRow("slab")?.faceAt(el, elements, point);
  const z = side === "floor" ? face?.top : face?.underside;
  if (z === undefined || !Number.isFinite(z) || !Number.isFinite(el.thickness) || el.thickness <= 0) {
    return unavailable("not_checked", "No usable native section face was read for this slab.", id);
  }
  if ((side === "floor" && slabLevel.id !== levelId) || (side === "structure" && z <= roomZ)) {
    return unavailable("not_checked", side === "floor" ? "This slab is not on the space level." : "This slab's underside is not above the space level.", id);
  }
  return measured(elements, el, slabLevel.id, z, complete);
}

function ceilingAt(
  elements: Elements, id: string | undefined, spaceId: string, levelId: string, roomZ: number, point: Vec2, complete: boolean,
): RoomAssemblySurface {
  if (!id) return unavailable("not_requested", "No ceiling ID was supplied. The stated height is not a ceiling record.");
  const el = elements[id];
  if (!el) return unseen(complete, id);
  if (el.kind !== "ceiling") return unavailable("not_checked", "This source is not a ceiling.", id);
  if (el.spaceId !== spaceId) return unavailable("detached", el.spaceId ? `This ceiling names a different host space (${el.spaceId}).` : "This ceiling does not name a host space.", id);
  if (el.levelId !== levelId) return unavailable("not_checked", "The hosted ceiling is on a different level.", id);
  if (!ceilingCovers(el, point) || ceilingRoleId(el) === "open_to_structure") {
    return unavailable("not_checked", "This ceiling does not provide a ceiling plane at the probe point.", id);
  }
  if (el.slope && (!Number.isFinite(el.slope.directionDeg) || !Number.isFinite(el.slope.pitch))) {
    return unavailable("not_checked", "The authored ceiling slope is not readable.", id);
  }
  const height = ceilingHeightAtPoint(el, point);
  if (!Number.isFinite(height) || height <= 0 || !Number.isFinite(roomZ + height)) {
    return unavailable("not_checked", "No usable ceiling elevation was read at this point.", id);
  }
  return measured(elements, el, levelId, roomZ + height, complete);
}

/** Point evidence about named native records, not inferred room ownership or a full-footprint assembly. */
export function readRoomAssembly(elements: Elements, spec: RoomAssemblySpec, point: Vec2, complete: boolean): RoomAssemblyReport {
  const space: BimElement | undefined = elements[spec.spaceId];
  if (!space) return unseen(complete, spec.spaceId);
  if (space.kind !== "space") return unavailable("not_checked", "Choose one native model space.", spec.spaceId);
  if (space.origin.kind === "detected" && !space.origin.accepted) return unavailable("not_checked", "Accept this proposed space outline before using its assembly evidence.", space.id);
  if (!space.levelId) return unavailable("not_checked", "This space is not on a level.", space.id);
  const level = elements[space.levelId];
  if (!level) return unseen(complete, space.levelId);
  if (level.kind !== "level" || !Number.isFinite(level.elevationMm)) return unavailable("not_checked", "The space level has no usable datum.", space.levelId);
  const b = space.bounds;
  if (b.kind !== "outline" && b.kind !== "bounded") return unavailable("not_checked", "This read needs the space's own closed outline, not an aggregate or undrawn space.", space.id);
  if (b.kind === "bounded" && (b.open || b.levelId !== level.id)) return unavailable("not_checked", "The space no longer has a current closed outline on its level.", space.id);
  if (!containsPoint(b.outline, point)) return unavailable("not_checked", "Choose a probe point inside this space.", space.id);
  const areaM2 = outlineProblem(b.outline) === null ? spaceAreaM2(elements, space) : null;
  if (areaM2 === null || !Number.isFinite(areaM2) || areaM2 <= 0) return unavailable("not_checked", "This space has no usable plan area.", space.id);
  return {
    status: "read_at_point", spaceId: space.id, point: { x: mm(point.x), y: mm(point.y) },
    planArea: known(space.id, measure("area", areaM2, "m2")),
    levelDatum: known(level.id, mm(level.elevationMm)),
    statedCeilingHeight: statedHeight(space.id, space.ceilingHeightMm, "ceiling height"),
    statedSlabToSlabHeight: statedHeight(space.id, space.slabToSlabMm, "slab-to-slab height"),
    floorSlab: slabAt(elements, spec.floorSlabId, level.id, level.elevationMm, point, "floor", complete),
    ceiling: ceilingAt(elements, spec.ceilingId, space.id, level.id, level.elevationMm, point, complete),
    structureSlab: slabAt(elements, spec.structureSlabId, level.id, level.elevationMm, point, "structure", complete),
    roomFinish: unavailable("not_stored", "This reader has no dedicated native room finish field. A slab or ceiling's authored material is not a room finish.", space.id),
  };
}
