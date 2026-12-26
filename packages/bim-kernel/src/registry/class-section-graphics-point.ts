import { defineExtensionPoint } from "../packs/contract";
import type { BimElement } from "../types";
import { classRowOf } from "./class-row-lookup";
import type { KindSectionGraphicsFace, SectionGraphic, SectionGraphicsContext } from "./kind-row-faces";
import type { Registry } from "./types";

/**
 * What shows inside a class's cut body (contract 1.34.0,
 * `kernel.class_section_graphics` v1).
 *
 * A body cut by a section is one shape with one fill, so what is cast inside
 * it is lost. A row keyed by a class id draws that over the cut: the bars in a
 * grouted wall. The body itself still comes from the class's solids, and hides
 * and is hidden as before. Return only what lies in the cut or in the body
 * just behind it: these graphics print over everything the section cuts.
 */
export interface ClassSectionGraphicsRow {
  /** The class it draws in. One row per class. */
  readonly classId: string;
  readonly label: string;
  /** In section coordinates, as for a kind. Null or empty: nothing is drawn over the body. */
  readonly sectionGraphics: KindSectionGraphicsFace;
}

export const CLASS_SECTION_GRAPHICS_POINT = defineExtensionPoint<ClassSectionGraphicsRow>({
  id: "kernel.class_section_graphics",
  version: 1,
  label: "What shows inside a class's cut body",
  idOf: (row) => row.classId,
});

/** Problems with class section graphics rows (pack conformance), in words. */
export function classSectionGraphicsRowProblems(rows: readonly ClassSectionGraphicsRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.classId)) out.push(`class section graphics ${row.classId} is declared twice`);
    seen.add(row.classId);
    if (row.label.trim().length === 0) out.push(`class section graphics ${row.classId} has no label`);
    if (typeof row.sectionGraphics !== "function") out.push(`class section graphics ${row.classId}: sectionGraphics must be a function`);
  }
  return out;
}

/** What `el`'s class draws over its cut body, or null. */
export function classSectionGraphicsOf(el: BimElement, ctx: SectionGraphicsContext, registry: Registry): readonly SectionGraphic[] | null {
  return classRowOf(CLASS_SECTION_GRAPHICS_POINT, el, ctx.elements, registry)?.sectionGraphics(el, ctx) ?? null;
}
