import { canonicalJson } from "../canonical";
import { knownHostingMode, type PartCategory, type PartHostingMode, type PartTypeDefinition } from "../parts";
import { isWallFaceMountable } from "../spatial";
import { builtinPartType } from "./builtin";

/** What a part mounts on, and which source said so. */
export interface PartHosting {
  readonly mode: PartHostingMode;
  /** "type": the saved type says so. "library": the saved copy is blank, and the library says so today. "category": what its category usually does. */
  readonly from: "type" | "library" | "category";
}

/** What a category mounts on when neither the type nor the library says. Only where nearly every such part does. */
const CATEGORY_HOSTING: Partial<Record<PartCategory, PartHostingMode>> = { air_terminal: "ceiling" };

/** What the library says today about a built-in type. Blank for a type a person or firm made, or one that reuses a library id for another category. */
function libraryHosting(typeId: string, definition: PartTypeDefinition): PartHostingMode | undefined {
  const library = builtinPartType(typeId)?.definition;
  return library?.category === definition.category ? library.hosting : undefined;
}

/**
 * What a part of this type mounts on: the saved type's own value first, then the library's value for that built-in, then
 * its category's usual one. Undefined means nothing says, so a reader should say it doesn't know rather than guess.
 *
 * A model keeps the copy of a type it was first placed with, so a copy saved before the library said "ceiling" is blank.
 * Reading the library here means that model needs no rewrite. A value a newer version wrote reads as blank here and stays
 * saved as it is.
 *
 * Something that draws, shapes or moves a saved model reads the saved copy instead (`wallRecessOf`, the kernel's own moves,
 * an add-on's drawn annotation), so that a library update never changes an old model by itself.
 */
export function partHosting(typeId: string, definition: PartTypeDefinition): PartHosting | undefined {
  const stated = knownHostingMode(definition.hosting);
  if (stated) return { mode: stated, from: "type" };
  const library = libraryHosting(typeId, definition);
  if (library) return { mode: library, from: "library" };
  const usual = CATEGORY_HOSTING[definition.category];
  return usual && { mode: usual, from: "category" };
}

/** Whether someone placing or dragging a part of this type should have it snap to a wall. A category's usual mounting doesn't settle it; the part's shape does. */
export function snapsToWall(typeId: string, definition: PartTypeDefinition): boolean {
  const hosting = partHosting(typeId, definition);
  return hosting && hosting.from !== "category" ? hosting.mode === "wall_face" : isWallFaceMountable(definition);
}

/** Whether a sent definition is the model's saved copy plus the hosting the library has since stated for it, and nothing else. */
export function onlyAddsLibraryHosting(typeId: string, saved: PartTypeDefinition, sent: PartTypeDefinition): boolean {
  if (saved.hosting !== undefined || sent.hosting === undefined || sent.hosting !== libraryHosting(typeId, saved)) return false;
  return canonicalJson(sent) === canonicalJson({ ...saved, hosting: sent.hosting });
}
