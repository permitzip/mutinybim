import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import type { BimElement } from "../types";
import type { KindPlanGraphicsFace, KindSectionGraphicsFace, PlanGraphic, PlanGraphicsContext } from "./kind-row-faces";
import { classRowOf } from "./class-row-lookup";
import type { Registry } from "./types";

/**
 * Plan graphics by class (contract 1.11.0, `kernel.class_plan_graphics` v1).
 *
 * A row keyed by a class id draws the records of that class (and its
 * subclasses), whatever their kind: an add-on draws a door's swing for the
 * kernel's own `opening` kind without owning the kind. Plans read it before
 * the kind row's `planGraphics`; a row that answers null leaves the record
 * to the kind row and the plan's own cases.
 */

export interface ClassPlanGraphicsRow {
  /** The class it draws (a door class, a pack's `zz.louver`). One row per class. */
  readonly classId: string;
  readonly label: string;
  readonly planGraphics: KindPlanGraphicsFace;
  /** Linework added over the record's body in a section (a ground line, a measured depth), whether or not its body reaches the cut. Null adds none. */
  readonly sectionGraphics?: KindSectionGraphicsFace;
  /** The ids of the levels whose floor plans draw the record besides its own: what it states runs through several floors. Absent: its own level's only. */
  readonly onLevels?: (el: BimElement, elements: Readonly<Record<string, BimElement>>) => readonly string[];
}

export const CLASS_PLAN_GRAPHICS_POINT = defineExtensionPoint<ClassPlanGraphicsRow>({
  id: "kernel.class_plan_graphics",
  version: 1,
  label: "Plan graphics by class",
  idOf: (row) => row.classId,
});

/** Problems with class plan graphics rows (pack conformance), in words. */
export function classPlanGraphicsRowProblems(rows: readonly ClassPlanGraphicsRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.classId)) out.push(`class plan graphics ${row.classId} is declared twice`);
    seen.add(row.classId);
    if (row.label.trim().length === 0) out.push(`class plan graphics ${row.classId} has no label`);
    if (typeof row.planGraphics !== "function") out.push(`class plan graphics ${row.classId}: planGraphics must be a function`);
  }
  return out;
}

/** The face that adds to `el`'s body in a section, by its class. Null when its class's row has none. */
export const classSectionGraphicsFace = (el: BimElement, elements: Readonly<Record<string, BimElement>>, registry: Registry): KindSectionGraphicsFace | null => classRowOf(CLASS_PLAN_GRAPHICS_POINT, el, elements, registry)?.sectionGraphics ?? null;

/** The face that draws `el` by its class under `registry` (the set in force's classes): its explicit class's row, else the deepest recognised class's; null when none has a row. */
export function classPlanGraphicsFace(el: BimElement, elements: Readonly<Record<string, BimElement>>, registry: Registry): KindPlanGraphicsFace | null {
  return classRowOf(CLASS_PLAN_GRAPHICS_POINT, el, elements, registry)?.planGraphics ?? null;
}

/** Whether any row in force draws records on levels besides their own, so a plan needs to look for them. */
export const classesOnOtherLevels = (): ReadonlySet<string> => activePackSet().memo("kernel.class_plan_graphics#levels", (set) => new Set(set.items(CLASS_PLAN_GRAPHICS_POINT).flatMap((r) => (r.onLevels ? [r.classId] : []))));
/** The levels a record of `classId` is drawn on besides its own. */
export const classOnLevels = (classId: string, el: BimElement, elements: Readonly<Record<string, BimElement>>): readonly string[] => activePackSet().items(CLASS_PLAN_GRAPHICS_POINT).find((r) => r.classId === classId)?.onLevels?.(el, elements) ?? [];

/** Plan graphics for `el` from its class's row, or null. */
export function classPlanGraphicsOf(el: BimElement, ctx: PlanGraphicsContext, registry: Registry): readonly PlanGraphic[] | null {
  const face = classPlanGraphicsFace(el, ctx.elements, registry);
  return face ? face(el, ctx) : null;
}
