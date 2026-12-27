import { PART_SURFACE_GROUP, SURFACE_GROUP_LOOK, type PartCategory } from "@permitzip/bim-kernel";

/** How the solids of a part with no finish of their own look in 3D. No three.js: a flat drawing of a part needs these colors too. */
export function bareLook(category: PartCategory): { readonly color: string; readonly roughness: number; readonly metalness: number } {
  const { color, roughness, metalness } = SURFACE_GROUP_LOOK[PART_SURFACE_GROUP[category]];
  return { color: `#${color.toString(16).padStart(6, "0")}`, roughness, metalness };
}
