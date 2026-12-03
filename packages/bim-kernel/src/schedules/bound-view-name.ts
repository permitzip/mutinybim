/**
 * A panel or switchboard schedule view is named for its equipment when it is
 * made ("Panel NDP-1 schedule", "MDP schedule"). Renaming the equipment used
 * to leave that stored name behind, so the Views list kept saying the old
 * one while the schedule title, which is filled in live, already said the new
 * one. These helpers rename a view that still wears that generated name.
 *
 * A name someone typed ("Kitchen panels", "Panel L1", "E-601") does not match
 * the pattern and is left as they wrote it.
 */
import type { BimElement, ElementId, ViewElement } from "../types";
import { elementsOfKind } from "../store";
import { fieldText } from "../fields/resolver";
import { isBoundFormKind } from "./forms/evaluate";
import type { FormScheduleDefinition } from "./forms/types";

/** `rename_view` refuses a longer name, so a follow that cannot fit is skipped. */
const VIEW_NAME_MAX = 120;

const PANEL_NAME = /^panel (.+?) schedule(?: (\d+))?$/i;
const SWITCHBOARD_NAME = /^(.+?) schedule(?: (\d+))?$/i;

export interface BoundScheduleViewRename {
  readonly viewId: ElementId;
  readonly name: string;
}

/** The name a new bound schedule view gets. Null for a kind that is not named from its equipment, or a blank name. */
export function generatedBoundScheduleName(kind: string, equipmentName: string): string | null {
  const name = equipmentName.trim();
  if (!name) return null;
  if (kind === "panel") return `Panel ${name} schedule`;
  if (kind === "switchboard") return `${name} schedule`;
  return null;
}

/**
 * Schedule views bound to equipment whose stored name still follows the
 * generated pattern, but names equipment that is no longer called that.
 * `onlyElementId` limits the scan to views of that one part (a parameter
 * edit). Views are taken in id order and given the same "name", "name 2"
 * sequence a new schedule uses, so two panels that end up with one name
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
    const token = followedEquipment(bound.kind, view.name);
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

/** The equipment token inside a generated name, or null when the name is not one we made. */
function followedEquipment(kind: string, viewName: string): string | null {
  const pattern = kind === "panel" ? PANEL_NAME : kind === "switchboard" ? SWITCHBOARD_NAME : null;
  if (!pattern) return null;
  const token = pattern.exec(viewName.trim())?.[1]?.trim() ?? "";
  return token.length > 0 ? token : null;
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
