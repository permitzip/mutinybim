import type { PartCategory } from "../parts";
import type { ClassSolidPart } from "../kinds/class-solids-point";
import type { KindSolidShape } from "../registry/kind-row-faces";
import { colourNumber, styleOfSystemId } from "../routing/system-graphics";
import type { RunFitting, RunSegment } from "../routing/types";
import type { BimElement, ModelState } from "../types";
import type { MaterialDef } from "./contract";
import { parseHexColor } from "./luminance";
import { partOwnMaterial } from "./part-materials";
import { instanceMaterial, materialIn, materialOf, resolveElementFaceMaterials, resolveElementSurfaceMaterial } from "./registry";
import { wallExteriorSide } from "./wall-side";

/**
 * The color a surface shows, decided once for the 3D editor, a shaded drawing
 * and an exported 3D file, so all three agree.
 *
 * `elementSurfaces` names the surface of each piece of an element's body: the
 * finish set on the element, else the piece's own (a storefront's bars), the
 * wall or floor side's, the run's usual metal or plastic, else the type's or
 * its outer layer's; with a system's color over a run. `surfaceLook` turns
 * that into a color, how it takes light and how see-through it is.
 */

/** What a body is made as, for a piece with no material of its own. Hosts can draw one batch per group. */
export type SurfaceGroup =
  | "duct"
  | "duct_fitting"
  | "terminal"
  | "equipment"
  | "pipe"
  | "electrical"
  | "sprinkler"
  | "wall"
  | "slab"
  | "structure"
  /** Ground: a kind that answers `surfaceQuery` (graded terrain). The 3D editor shows what is built flush with it. */
  | "ground"
  | "riser"
  | "furnishing"
  /** The outside face of wrapped duct, see-through over the metal. */
  | "insulation"
  /** A mounting plane: see-through, and a surface parts are placed on. */
  | "mounting_plane"
  /** What fills a host's void by its class body (frames, sills, louvre blades). */
  | "filler"
  /** What moves to close an opening: a leaf that swings, slides or folds, a section or curtain that lifts. */
  | "closure"
  /** A class body's `glazing` parts: see-through. */
  | "glazing"
  /** A class body's `translucent` parts: a see-through envelope over what is embedded in it. */
  | "translucent";

export interface SurfaceLook {
  /** 0xRRGGBB. */
  readonly color: number;
  readonly roughness: number;
  readonly metalness: number;
  /** Absent: opaque. */
  readonly opacity?: number;
}

/** How each group looks with no material. */
export const SURFACE_GROUP_LOOK: Readonly<Record<SurfaceGroup, SurfaceLook>> = {
  duct: { color: 0x2f7fd8, roughness: 0.45, metalness: 0.35 },
  duct_fitting: { color: 0x2569b8, roughness: 0.45, metalness: 0.35 },
  terminal: { color: 0xe9eef5, roughness: 0.6, metalness: 0.1 },
  equipment: { color: 0xb8c2cc, roughness: 0.24, metalness: 0.82 },
  pipe: { color: 0x2ea86b, roughness: 0.4, metalness: 0.3 },
  electrical: { color: 0xd9a21b, roughness: 0.5, metalness: 0.2 },
  sprinkler: { color: 0xd8463b, roughness: 0.45, metalness: 0.3 },
  wall: { color: 0xdedbd5, roughness: 0.9, metalness: 0 },
  slab: { color: 0xc9c6c0, roughness: 0.95, metalness: 0 },
  structure: { color: 0x9aa3ab, roughness: 0.8, metalness: 0.1 },
  ground: { color: 0x9aa3ab, roughness: 0.8, metalness: 0.1 },
  riser: { color: 0x7a5bd8, roughness: 0.45, metalness: 0.3 },
  furnishing: { color: 0xb59a7a, roughness: 0.85, metalness: 0 },
  insulation: { color: 0xe8d9a8, roughness: 0.95, metalness: 0, opacity: 0.35 },
  mounting_plane: { color: 0x8fb3d9, roughness: 0.9, metalness: 0, opacity: 0.25 },
  filler: { color: 0x3c3a37, roughness: 0.42, metalness: 0.32 },
  closure: { color: 0xb7b1a6, roughness: 0.5, metalness: 0 },
  translucent: { color: 0xb8c0c8, roughness: 0.78, metalness: 0.05, opacity: 0.28 },
  glazing: { color: 0x7ba9c4, roughness: 0.06, metalness: 0.28, opacity: 0.36 },
};

/** A part's group, by its category. */
export const PART_SURFACE_GROUP: Readonly<Record<PartCategory, SurfaceGroup>> = {
  mechanical_equipment: "equipment",
  air_terminal: "terminal",
  duct_accessory: "duct_fitting",
  pipe_accessory: "pipe",
  plumbing_fixture: "pipe",
  electrical_equipment: "electrical",
  electrical_device: "electrical",
  lighting_fixture: "electrical",
  generic: "furnishing",
};

/** A run's group: ducts and fittings apart, conduit and trays together. */
export function surfaceGroupOfRun(el: RunSegment | RunFitting): SurfaceGroup {
  if (el.domain === "duct") return el.kind === "run_segment" ? "duct" : "duct_fitting";
  return el.domain === "conduit" || el.domain === "profile" ? "electrical" : "pipe";
}

/** The group of an element's body, for a piece that doesn't say its own. Null: the body its kind draws says (`surfaceGroupOfShape`). */
export function elementSurfaceGroup(model: Pick<ModelState, "elements">, el: BimElement): SurfaceGroup | null {
  switch (el.kind) {
    case "wall":
      return "wall";
    case "slab":
    case "ceiling":
      return "slab";
    case "column":
    case "beam":
      return "structure";
    case "run_segment":
    case "run_fitting":
      return surfaceGroupOfRun(el);
    case "load_point":
      return "pipe";
    case "component":
      return "furnishing";
    case "part_type":
      return PART_SURFACE_GROUP[el.definition.category];
    case "part": {
      const type = model.elements[el.typeId];
      return type?.kind === "part_type" ? PART_SURFACE_GROUP[type.definition.category] : null;
    }
    default:
      return null;
  }
}

/** The group of a body an add-on's kind draws, from what it says the body is. */
export function surfaceGroupOfShape(shape: { readonly category?: string | null; readonly role?: string }): SurfaceGroup {
  if (shape.category === "walls") return "wall";
  if (shape.role === "architecture") return "structure";
  return shape.role === "equipment" ? "equipment" : "pipe";
}

/** The material a body's own triangles name (an imported mesh, a site surface). */
export function shapeMaterial(shape: KindSolidShape): string | undefined {
  return shape.form === "mesh" ? shape.materialId : undefined;
}

/** The group of one part of a class body. */
export function surfaceGroupOfClassPart(part: ClassSolidPart): SurfaceGroup {
  if (part.look === "glazing" || part.look === "closure" || part.look === "translucent") return part.look;
  // A part of a wall with its own finish is a frame in it (a storefront's bars), not the wall's face.
  if (part.shape.role === "architecture") return part.shape.category === "walls" && !part.materialId ? "wall" : "filler";
  return part.shape.role === "equipment" ? "equipment" : "pipe";
}

/** One surface, by name: what a renderer batches and an exporter lists. */
export interface Surface {
  readonly group: SurfaceGroup;
  /** A material's id. Absent: the group's look. */
  readonly materialId?: string;
  /** The material itself, when a part type brings its own: no registry or model holds it. */
  readonly finish?: MaterialDef;
  /** 0xRRGGBB: the run's system color, shown over its material. */
  readonly tint?: number;
}

/** A piece of a body, and what it says of itself. */
export interface SurfacePiece {
  readonly group: SurfaceGroup;
  /** The material named on this piece alone (a frame beside its glass). */
  readonly materialId?: string;
  /** Which way this part of a wall or floor faces, where its sides are finished differently. */
  readonly side?: "left" | "right" | "top" | "bottom";
}

/** The usual material of a run nobody gave a finish, where an installed add-on has it. */
export function usualRunMaterial(el: RunSegment | RunFitting): string | undefined {
  const size = el.kind === "run_segment" ? el.size : el.ports[0]?.size;
  const values = "values" in el ? el.values : undefined;
  let id: string | undefined;
  if (el.domain === "profile") {
    id = size?.shape === "rect" && size.openWallMm !== undefined ? "electrical.cable_tray_aluminum" : "electrical.switchgear_ansi61";
  } else if (el.domain === "conduit") {
    const spec = String(values?.["conduitType"] ?? values?.["racewayType"] ?? (size?.shape === "conduit" ? size.conduitType : "")).toLowerCase();
    id = spec.includes("pvc")
      ? "electrical.pvc_conduit"
      : spec.includes("rmc") || spec.includes("imc") || spec.includes("rigid")
        ? "electrical.rmc_conduit"
        : "electrical.emt_conduit";
  } else if (el.domain === "duct") {
    id = size?.shape === "round" ? "mechanical.spiral_duct" : "mechanical.galvanized_duct";
  } else if (el.domain === "pipe") {
    const hint = String(values?.["pipeMaterial"] ?? values?.["material"] ?? "").toLowerCase();
    if (hint.includes("cast") || hint.includes("ci")) id = "plumbing_gas.cast_iron_dwv";
    else if (hint.includes("pvc") || hint.includes("cpvc")) id = "plumbing_gas.pvc_white";
    else if (hint.includes("pex")) id = hint.includes("hot") || hint.includes("red") ? "plumbing_gas.pex_red" : "plumbing_gas.pex_blue";
    else if (hint.includes("steel") || hint.includes("gas") || hint.includes("black")) id = "plumbing_gas.black_steel";
    else id = "plumbing_gas.copper_type_l";
  }
  return id !== undefined && materialOf(id) ? id : undefined;
}

function runInsulationMaterial(el: RunSegment | RunFitting): string | undefined {
  const id = el.domain === "duct" ? "mechanical.duct_insulation_fsk" : "mechanical.pipe_insulation_elastomeric";
  return materialOf(id) ? id : undefined;
}

/** A wall's or floor's finish on one side. */
function sideMaterial(model: Pick<ModelState, "elements">, el: BimElement): ((side: SurfacePiece["side"]) => string | undefined) | null {
  if (el.kind !== "wall" && el.kind !== "slab") return null;
  const faces = resolveElementFaceMaterials(model, el);
  if (el.kind === "slab") {
    const { top, bottom } = faces;
    return (side) => (side === "bottom" ? (bottom ?? top) : (top ?? bottom))?.id;
  }
  const { exterior, interior } = faces;
  if (!exterior || !interior || exterior.id === interior.id) return () => (exterior ?? interior)?.id;
  let outside: "left" | "right" | undefined;
  return (side) => {
    if (side !== "left" && side !== "right") return exterior.id;
    outside ??= wallExteriorSide(model, el);
    return side === outside ? exterior.id : interior.id;
  };
}

/** The surface of each piece of one element's body. Call it inside the model's add-on scope (`withModelPacks`). */
export function elementSurfaces(model: Pick<ModelState, "elements">, el: BimElement): (piece: SurfacePiece) => Surface {
  const run = el.kind === "run_segment" || el.kind === "run_fitting" ? el : null;
  const style = run && run.domain !== "conduit" ? styleOfSystemId(model.elements, run.systemId) : null;
  const tint = style ? { tint: colourNumber(style.colour) } : {};
  const usual = run ? usualRunMaterial(run) : undefined;
  const own = resolveElementSurfaceMaterial(model, el);
  // A finish set on this element covers its parts' own; a wall's or floor's covers one side at a time.
  const covers = own !== null && el.kind !== "wall" && el.kind !== "slab" && instanceMaterial(model, el) !== null;
  const sided = sideMaterial(model, el);
  const type = el.kind === "part" ? model.elements[el.typeId] : el;
  const brings = (ref: string | undefined) => (type?.kind === "part_type" ? partOwnMaterial(type.definition, ref) : null);
  return (piece) => {
    const { group } = piece;
    if (group === "insulation" && run) {
      const wrap = piece.materialId ?? runInsulationMaterial(run);
      return wrap ? { group, materialId: wrap } : { group };
    }
    // Glass stays glass whatever its frame is finished in, and an envelope still shows what is in it.
    if (group === "glazing" || group === "translucent" || group === "insulation") return piece.materialId ? { group, materialId: piece.materialId } : { group };
    if (covers) return { group, materialId: own.id };
    const brought = brings(piece.materialId);
    if (brought) return { group, materialId: brought.id, finish: brought };
    const materialId = piece.materialId ?? sided?.(piece.side) ?? usual ?? own?.id;
    return { group, ...(materialId ? { materialId } : {}), ...tint };
  };
}

/** What a surface looks like. `material`: its definition, when it names one the model has. */
export function surfaceLook(surface: Pick<Surface, "group" | "tint">, material: MaterialDef | null): SurfaceLook {
  const base = SURFACE_GROUP_LOOK[surface.group];
  const opacity = material?.opacity ?? base.opacity;
  return {
    color: surface.tint ?? (material ? parseHexColor(material.color) : null) ?? base.color,
    roughness: material?.roughness ?? base.roughness,
    metalness: material?.metalness ?? base.metalness,
    ...(opacity !== undefined ? { opacity } : {}),
  };
}

/** `surfaceLook`, with the material read from the model. */
export function lookOfSurface(model: Pick<ModelState, "elements">, surface: Surface): SurfaceLook {
  return surfaceLook(surface, surface.finish ?? (surface.materialId ? materialIn(model.elements, surface.materialId) : null));
}
