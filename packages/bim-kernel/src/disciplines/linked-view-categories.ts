// SPDX-License-Identifier: Apache-2.0
/**
 * Which work in a linked IFC file a view's own category switches cover, from
 * the lists each discipline gives (`DisciplineDef.linkedViewCategories`).
 * Apart from the registry because the script reference loads that without the
 * view vocabulary.
 */
import { z } from "zod";
import { VIEW_CATEGORIES } from "../documents";
import { LINKED_CLASSES_BY_VIEW_CATEGORY, classesCoveredBy } from "../ifc-display-class";
import { activePackSet } from "../packs/scope";
import type { PackSet } from "../packs/set";
import { ifcClassKey, listDisciplines } from "./registry";

const KNOWN_VIEW_CATEGORIES: ReadonlySet<string> = new Set<string>(VIEW_CATEGORIES);

const classListSchema = z.array(z.string().regex(/^ifc[a-z0-9]+$/i).transform(ifcClassKey));

/**
 * A discipline row's `linkedViewCategories`, class names in upper case, and
 * what is wrong with it. Outside data like `importedClasses`: a category or a
 * list that can't be read is left out here and refused where the add-on is checked.
 */
export function readLinkedViewCategories(stored: unknown): { readonly classes: ReadonlyMap<string, readonly string[]>; readonly problems: readonly string[] } {
  const classes = new Map<string, readonly string[]>();
  if (stored === undefined) return { classes, problems: [] };
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return { classes, problems: ["linkedViewCategories must give a list of IFC classes for each view category"] };
  const problems: string[] = [];
  const lists: readonly (readonly [string, unknown])[] = Object.entries(stored);
  for (const [category, list] of lists) {
    const read = classListSchema.safeParse(list);
    if (!KNOWN_VIEW_CATEGORIES.has(category)) problems.push(`linkedViewCategories names "${category}", which is not a view category`);
    else if (!read.success) problems.push(`linkedViewCategories.${category} needs a list of IFC class names (IfcRailing)`);
    else classes.set(category, read.data);
  }
  return { classes, problems };
}

/** Every IFC class a view's category switches cover in a linked model, with the categories that must all be off before it goes (`DisciplineDef.linkedViewCategories`). */
export function linkedClassViewCategories(set: PackSet = activePackSet()): ReadonlyMap<string, readonly string[]> {
  return set.memo("kernel.discipline#linked_view_categories", () => {
    const out = new Map<string, readonly string[]>();
    const add = (category: string, named: string) => {
      for (const c of [named, ...classesCoveredBy(named)]) {
        const had = out.get(c) ?? [];
        if (!had.includes(category)) out.set(c, [...had, category]);
      }
    };
    for (const [category, classes] of LINKED_CLASSES_BY_VIEW_CATEGORY) for (const c of classes) add(category, c);
    for (const row of listDisciplines(set)) for (const [category, classes] of readLinkedViewCategories(row.linkedViewCategories).classes) for (const c of classes) add(category, c);
    return out;
  });
}
