// SPDX-License-Identifier: Apache-2.0
import { convert, isUnitCode, type UnitCode } from "@permitzip/bim-units";
import { hasElementTypeFields, isCoreElement } from "../elements/feature";
import { layerSetOf } from "../elements/material-layers";
import { elementTypeValue } from "../elements/types";
import { IFC_IMPORT_KIND } from "../import/import-record";
import { kindRowOf } from "../kinds/rows";
import { MATERIAL_ID_KEY, materialIn } from "../materials";
import { kindNatureOf } from "../registry/element-kind-point";
import { isKernelElementKind } from "../registry/element-kinds";
import { elementValues, isLiveElement } from "../store";
import type { BimElement } from "../types";
import { coveredAreaM2, elementLayers, isLayeredBody, newWorkReader } from "./layer-takeoff";
import { measureElement } from "./measure";

type Elements = Readonly<Record<string, BimElement>>;

/** Kinds that hold air or only mark a place, and the types elements are made from. */
const NON_PHYSICAL_KINDS = new Set<string>(["room", "space", "zone", "space_separator", "level", "grid", "load_point", "mounting_plane", "element_type", "part_type"]);

/** The ground has a body, but is not something the job is made of. */
const GROUND_KINDS = new Set<string>(["civil.grading_surface"]);

/** Whether an element can be made of a material: not a room, a space, a type or an import record, and not deleted. */
export function isPhysicalElement(el: BimElement): boolean {
  return isLiveElement(el) && String(el.kind) !== IFC_IMPORT_KIND && !NON_PHYSICAL_KINDS.has(el.kind);
}

/**
 * Whether a physical element has a body though no rule measures it: a kind
 * that declares a solid or a shape, like a stair, or one of the kernel's own
 * physical kinds, like a riser. An add-on kind that declares neither is not
 * known to have one, and neither is a record its kind says only marks a line.
 */
export function isUnmeasuredBody(el: BimElement): boolean {
  if (GROUND_KINDS.has(el.kind) || NON_PHYSICAL_KINDS.has(el.kind)) return false;
  const row = kindRowOf(el.kind);
  if (!row || kindNatureOf(row) !== "physical" || row.hasBody?.(el) === false) return false;
  return row.solid !== undefined || row.shape !== undefined || isKernelElementKind(el.kind);
}

/** An element's one material, on itself or its type, as an id. Null when it has none. Read it only where the element has no layers. */
export function plainMaterialIdOf(elements: Elements, el: BimElement): string | null {
  const directValues = (el as { readonly values?: Readonly<Record<string, unknown>> }).values;
  let ref: unknown = directValues?.[MATERIAL_ID_KEY];
  if (ref === undefined && hasElementTypeFields(el)) {
    ref = elementTypeValue(elements, el, MATERIAL_ID_KEY);
    if (ref === undefined && el.typeId !== undefined) {
      const type = elements[el.typeId];
      if (isCoreElement(type)) ref = type.values?.[MATERIAL_ID_KEY];
    }
  }
  return typeof ref === "string" && ref.trim() !== "" ? ref.trim() : null;
}

/** How much of a material there is. Null: not measured, never zero. */
export interface MaterialQuantities {
  readonly areaM2: number | null;
  readonly volumeM3: number | null;
  /** The element's own measured mass, or volume × the material's density. */
  readonly massKg: number | null;
  /** Null for a layer: it has an area and a volume, no length. */
  readonly lengthM: number | null;
}

const positive = (v: number | undefined | null): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/** The one rule for what an element of one plain material measures, from the `values` already measured for it. */
export function plainMaterialQuantities(elements: Elements, materialId: string, values: Readonly<Record<string, number>>): MaterialQuantities {
  const volumeM3 = positive(values["qto.volume"]);
  const density = positive(materialIn(elements, materialId)?.densityKgPerM3);
  return {
    areaM2: positive(coveredAreaM2(values)),
    volumeM3,
    massKg: positive(values["qto.mass"]) ?? (volumeM3 !== null && density !== null ? volumeM3 * density : null),
    lengthM: positive(values["qto.length"]),
  };
}

export interface MaterialBodyLine extends MaterialQuantities {
  readonly materialId: string;
  /** The material's name, or null when the model has no such material. */
  readonly material: string | null;
  /** The kind of the elements measured. */
  readonly kind: string;
  /** True for a layer of a ceiling or other body that takes its thickness from its layers. */
  readonly layered: boolean;
  /** True for stud space, which has an area but no volume of its material. */
  readonly framed: boolean;
  readonly elementIds: readonly string[];
}

export interface MaterialBodies {
  readonly lines: readonly MaterialBodyLine[];
  /** Elements with no material and no readable layer set, by kind: anything measured, and anything with a body. A carbon total leaves them out, so it can't be complete while any is listed. */
  readonly noMaterial: readonly { readonly kind: string; readonly elementIds: readonly string[] }[];
  /** With `newWorkOnly`: elements left out because they were there before the job. Walls, slabs and roofs are in `newWorkLayerTakeoff`'s count, not here. */
  readonly existingElementCount: number;
}

/** How much of a line there is in a factor's or rate's unit, or why it can't be told, in words. */
export function materialBodyQuantity(line: MaterialBodyLine, per: string): { readonly quantity: number } | { readonly problem: string } {
  const unit: UnitCode | null = isUnitCode(per) ? per : null;
  const as = (value: number, from: UnitCode): number | null => {
    if (unit === null) return null;
    try {
      const out = convert(value, from, unit);
      return Number.isFinite(out) ? out : null;
    } catch {
      return null;
    }
  };
  const read = (value: number | null, from: UnitCode, missing: string) => {
    const quantity = value === null ? null : as(value, from);
    return quantity === null ? { problem: missing } : { quantity };
  };
  const noVolume = line.framed ? "stud space has no solid volume" : "no volume measured";
  if (as(1, "m2") !== null) return read(line.areaM2, "m2", "no area measured");
  if (as(1, "m3") !== null) return read(line.volumeM3, "m3", noVolume);
  if (as(1, "kg") !== null) return read(line.massKg, "kg", line.volumeM3 === null ? noVolume : `material "${line.materialId}" has no densityKgPerM3`);
  if (line.layered) return { problem: `factor unit "${per}" is not an area, volume or mass unit` };
  if (as(1, "m") !== null) return read(line.lengthM, "m", "no length measured");
  if (as(1, "ea") !== null) return read(line.elementIds.length, "ea", "no count");
  return { problem: `factor unit "${per}" is not an area, volume, mass, length or count unit` };
}

/**
 * The material `layerTakeoff` leaves out: elements given one plain material,
 * and the layers of ceilings and other bodies with no thickness of their own.
 * No element is in both reads for its material, so the two can be added. A
 * line's quantity is null when one of its elements doesn't give it, and such
 * elements have their own line. On demand: one pass over the elements.
 */
export function materialBodies(elements: Elements, options: { readonly elementIds?: readonly string[]; readonly newWorkOnly?: boolean } = {}): MaterialBodies {
  const standing = options.newWorkOnly ? newWorkReader(elements) : null;
  const lines = new Map<string, Omit<MaterialBodyLine, "elementIds"> & { readonly elementIds: Set<string> }>();
  const noMaterial = new Map<string, Set<string>>();
  let existingElementCount = 0;

  const add = (el: BimElement, materialId: string, layered: boolean, framed: boolean, q: MaterialQuantities): void => {
    const key = JSON.stringify([materialId, el.kind, layered, framed, q.areaM2 !== null, q.volumeM3 !== null, q.massKg !== null, q.lengthM !== null]);
    const prior = lines.get(key);
    const sum = (a: number | null | undefined, b: number | null): number | null => (b === null ? null : (a ?? 0) + b);
    lines.set(key, {
      materialId,
      material: materialIn(elements, materialId)?.name ?? null,
      kind: el.kind,
      layered,
      framed,
      areaM2: sum(prior?.areaM2, q.areaM2),
      volumeM3: sum(prior?.volumeM3, q.volumeM3),
      massKg: sum(prior?.massKg, q.massKg),
      lengthM: sum(prior?.lengthM, q.lengthM),
      elementIds: (prior?.elementIds ?? new Set<string>()).add(el.id),
    });
  };

  const take = (el: BimElement): void => {
    if (!isPhysicalElement(el)) return;
    const layers = layerSetOf(elements, el)?.layers.filter((l) => l.function !== "air_gap") ?? [];
    const materialId = layers.length > 0 ? null : plainMaterialIdOf(elements, el);
    if (layers.length > 0 && isLayeredBody(elements, el)) return;
    // Something no rule measures, like a stair, is a gap with no quantity.
    const values = measureElement(elements, el)?.values ?? (materialId !== null || isUnmeasuredBody(el) ? {} : null);
    if (!values) return;
    const work = standing?.(el) ?? "new";
    if (layers.length === 0 && materialId === null) {
      // A body of air gaps only holds no material to name.
      if (work === "new" && !layerSetOf(elements, el)?.layers.length) noMaterial.set(el.kind, (noMaterial.get(el.kind) ?? new Set<string>()).add(el.id));
      return;
    }
    if (work !== "new") {
      if (work === "existing" && !isLayeredBody(elements, el)) existingElementCount += 1;
      return;
    }
    if (materialId !== null) {
      add(el, materialId, false, false, plainMaterialQuantities(elements, materialId, values));
      return;
    }
    const measured = elementLayers(elements, el, values);
    if (typeof measured === "string") {
      for (const l of layers) add(el, l.materialId, true, false, { areaM2: null, volumeM3: null, massKg: null, lengthM: null });
      return;
    }
    for (const { layer, space, areaM2, solidVolumeM3 } of measured) {
      if (space === "cavity") continue;
      const volumeM3 = positive(solidVolumeM3);
      const density = positive(materialIn(elements, layer.materialId)?.densityKgPerM3);
      add(el, layer.materialId, true, space === "framed", { areaM2: positive(areaM2), volumeM3, massKg: volumeM3 !== null && density !== null ? volumeM3 * density : null, lengthM: null });
    }
  };
  if (options.elementIds) {
    for (const id of new Set(options.elementIds)) {
      const el = elements[id];
      if (el) take(el);
    }
  } else {
    for (const el of elementValues(elements)) take(el);
  }
  return {
    lines: [...lines.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, l]) => ({ ...l, elementIds: [...l.elementIds].sort() })),
    noMaterial: [...noMaterial].sort(([a], [b]) => (a < b ? -1 : 1)).map(([kind, ids]) => ({ kind, elementIds: [...ids].sort() })),
    existingElementCount,
  };
}
