/**
 * A schedule view bound to one subject is named for that subject when it is
 * made, by the add-on that owns the kind. Renaming the subject used to leave
 * that stored name behind, so the Views list kept the old one while the
 * schedule title, which is filled in live, already said the new one. These
 * helpers rename a view that still wears the generated name.
 *
 * A name someone typed does not match the add-on's pattern and is left as
 * they wrote it.
 */
import type { BimElement, ElementId, ViewElement } from "../types";
import { elementsOfKind } from "../store";
import { fieldText } from "../fields/resolver";
import { formScheduleRow, isBoundFormKind } from "./forms/evaluate";
import type { FormScheduleDefinition } from "./forms/types";

/** `rename_view` refuses a longer name, so a follow that cannot fit is skipped. */
const VIEW_NAME_MAX = 120;

export interface BoundScheduleViewRename {
  readonly viewId: ElementId;
  readonly name: string;
}

/** The name a new bound schedule view gets. Null when the kind does not name its view from the subject, or the subject name is blank. */
export function generatedBoundScheduleName(kind: string, equipmentName: string): string | null {
  return formScheduleRow(kind)?.viewName?.generated(equipmentName) ?? null;
}

/**
 * Schedule views bound to a subject whose stored name still follows the
 * generated pattern, but names a subject that is no longer called that.
 * `onlyElementId` limits the scan to views of that one part (a parameter
 * edit). Views are taken in id order and given the same "name", "name 2"
 * sequence a new schedule uses, so two subjects that end up with one name
 * do not collide.
 */
export function boundScheduleViewRenames(elements: Readonly<Record<string, BimElement>>, onlyElementId?: string): readonly BoundScheduleViewRename[] {
  const views = elementsOfKind(elements, "view")
    .filter((view) => !view.deleted)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const taken = new Set(views.map((view) => view.name.trim().toLowerCase()));
  const out: BoundScheduleViewRename[] = [];
  for (const view of views) {
    if (view.viewType !== "schedule") continue;
    const bound = bindingOf(view);
    if (!bound || (onlyElementId !== undefined && bound.elementId !== onlyElementId)) continue;
    if (!isBoundFormKind(bound.kind)) continue;
    const token = formScheduleRow(bound.kind)?.viewName?.equipmentIn(view.name) ?? null;
    if (!token) continue;
    const equipment = fieldText(elements, bound.elementId, "name").trim();
    if (!equipment || token.toLowerCase() === equipment.toLowerCase()) continue;
    const base = generatedBoundScheduleName(bound.kind, equipment);
    if (!base) continue;
    const previous = view.name.trim().toLowerCase();
    taken.delete(previous);
    const name = uniqueAgainst(base, taken);
    if (!name) {
      taken.add(previous);
      continue;
    }
    taken.add(name.toLowerCase());
    if (name.toLowerCase() !== previous) out.push({ viewId: view.id, name });
  }
  return out;
}

function bindingOf(view: ViewElement): { readonly kind: string; readonly elementId: string } | null {
  const stored = view.props?.formSchedule ?? formOf(view);
  const elementId = stored?.elementId;
  const kind = stored?.kind;
  if (!elementId || !kind) return null;
  return { kind, elementId };
}

function formOf(view: ViewElement): FormScheduleDefinition | undefined {
  const presentation = view.props?.scheduleV2?.presentation;
  return presentation?.kind === "form" ? presentation.form : undefined;
}

function uniqueAgainst(base: string, taken: Set<string>): string | null {
  const fits = (candidate: string): string | null => {
    const trimmed = candidate.trim();
    return trimmed.length > 0 && trimmed.length <= VIEW_NAME_MAX ? trimmed : null;
  };
  const first = fits(base);
  if (!first) return null;
  if (!taken.has(first.toLowerCase())) return first;
  for (let n = 2; n < 100; n++) {
    const next = fits(`${base} ${n}`);
    if (next && !taken.has(next.toLowerCase())) return next;
  }
  const stamped = fits(`${base} ${Date.now()}`);
  return stamped && !taken.has(stamped.toLowerCase()) ? stamped : null;
}
