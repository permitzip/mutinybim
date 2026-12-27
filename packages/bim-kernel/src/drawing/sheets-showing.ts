// SPDX-License-Identifier: Apache-2.0
import { elementLook } from "../categories/element";
import { compareSheetNumbers } from "./set-order";
import { disciplineCovers } from "../disciplines/registry";
import { elementsOfKind, isFrozenElements } from "../store";
import { gridCurveMiddle, gridCurveOf } from "../datums/grid-curve";
import type { BimElement, Level, ModelState, Sheet, Vec2, ViewElement } from "../types";

/**
 * Which drawing sheets show an element: through a plan, section or 3D
 * viewport, a detail view linked to it, or the sheet itself. A leaf (no
 * field, graph or schedule module), so a field reader can ask without a
 * cycle. Coordination traces (`graph/coordination-trace.ts`) build on it.
 */

export type SheetMatchReason = "linked_detail" | "viewport_plan" | "viewport_3d" | "viewport_section" | "direct_anchor";

export interface SheetElementMatch {
  readonly sheetId: string;
  readonly sheetNumber: string;
  readonly sheetTitle: string;
  readonly viewIds: readonly string[];
  readonly matchedElementIds: readonly string[];
  readonly reasons: readonly SheetMatchReason[];
}


/** Resolve a level name or level id on a view to the model's canonical Level id (when present). */
function resolveViewLevelId(levels: readonly Level[], view: ViewElement): string | null {
  const raw = view.props?.level;
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  for (const lvl of levels) {
    if (String(lvl.id).toLowerCase() === lower || lvl.name.trim().toLowerCase() === lower) {
      return String(lvl.id);
    }
  }
  return null;
}

/** Extract a representative 2D plan point (in mm) for an element, if it has plan geometry. */
function elementPlanPoint(el: BimElement): Vec2 | null {
  if ("position" in el && el.position && typeof el.position.x === "number" && typeof el.position.y === "number") {
    return el.position;
  }
  if (el.kind === "grid") return gridCurveMiddle(gridCurveOf(el));
  if ("start" in el && "end" in el && el.start && el.end) {
    return { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
  }
  if ("placement" in el && el.placement) {
    const p = el.placement as {
      readonly kind?: string;
      readonly position?: Vec2;
      readonly start?: Vec2;
      readonly end?: Vec2;
      readonly outline?: readonly Vec2[];
    };
    if (p.position) return p.position;
    if (p.start && p.end) return { x: (p.start.x + p.end.x) / 2, y: (p.start.y + p.end.y) / 2 };
    if (p.outline && p.outline.length > 0) {
      let sx = 0;
      let sy = 0;
      for (const pt of p.outline) {
        sx += pt.x;
        sy += pt.y;
      }
      return { x: sx / p.outline.length, y: sy / p.outline.length };
    }
  }
  return null;
}

/** Best-effort level id for an element. */
function elementLevelId(levels: readonly Level[], el: BimElement): string | null {
  if ("levelId" in el && typeof el.levelId === "string" && el.levelId) return el.levelId;
  if ("placement" in el && el.placement && typeof (el.placement as { levelId?: string }).levelId === "string") {
    return (el.placement as { levelId?: string }).levelId ?? null;
  }
  const partLevel = el.partition?.level;
  if (partLevel) {
    const lower = partLevel.trim().toLowerCase();
    const hit = levels.find((l) => l.name.trim().toLowerCase() === lower || String(l.id).toLowerCase() === lower);
    if (hit) return String(hit.id);
  }
  return null;
}

/** Best-effort discipline of an element from its partition metadata (trade-agnostic). */
function elementDiscipline(el: BimElement): string | null {
  if (el.partition?.discipline) return el.partition.discipline.toLowerCase();
  return null;
}

/** Best-effort system id for an element. */
function elementSystemId(el: BimElement): string | null {
  if ("systemId" in el && typeof el.systemId === "string" && el.systemId) return el.systemId;
  return null;
}

/** Does a view's discipline match an element's discipline? */
function disciplineMatches(viewDisc: string | undefined, elDisc: string | null): boolean {
  if (!viewDisc || !elDisc) return true;
  const v = viewDisc.toLowerCase();
  const e = elDisc.toLowerCase();
  if (v === e) return true;
  if (v === "general" || v === "coordination" || v === "all") return true;
  return disciplineCovers(v, e);
}

/** Check whether a 2D point falls inside a view's crop rectangle (when non-degenerate). */
function pointInCrop(pt: Vec2 | null, min: Vec2, max: Vec2): boolean {
  if (!pt) return true;
  const dx = Math.abs(max.x - min.x);
  const dy = Math.abs(max.y - min.y);
  if (dx < 1 || dy < 1) return true;
  const loX = Math.min(min.x, max.x) - 1000;
  const hiX = Math.max(min.x, max.x) + 1000;
  const loY = Math.min(min.y, max.y) - 1000;
  const hiY = Math.max(min.y, max.y) + 1000;
  return pt.x >= loX && pt.x <= hiX && pt.y >= loY && pt.y <= hiY;
}

/** Collect every view id placed on a sheet (from `sheet.viewIds` and placed `viewport` elements). */
export function sheetViewIds(model: ModelState, sheet: Sheet): string[] {
  const ids = new Set<string>();
  for (const vid of sheet.viewIds ?? []) ids.add(String(vid));
  for (const vp of elementsOfKind(model.elements, "viewport")) {
    if (!vp.deleted && String(vp.sheetId) === String(sheet.id)) ids.add(String(vp.viewId));
  }
  return [...ids];
}

interface SheetTable {
  readonly levels: readonly Level[];
  /** Live sheets with their live views, in model order. */
  readonly sheets: readonly { readonly sheet: Sheet; readonly views: readonly ViewElement[] }[];
}

const tables = new WeakMap<ModelState["elements"], SheetTable>();

/**
 * The live sheets and the views placed on each, once per frozen model state
 * (a committed state is never edited in place; an edit makes a new record,
 * so the table can't go stale). A state still being built is read fresh.
 */
function sheetTable(elements: ModelState["elements"]): SheetTable {
  const hit = tables.get(elements);
  if (hit) return hit;
  const viewsById = new Map<string, ViewElement>();
  for (const v of elementsOfKind(elements, "view") as readonly ViewElement[]) {
    if (!v.deleted) viewsById.set(String(v.id), v);
  }
  const placed = new Map<string, Set<string>>();
  for (const vp of elementsOfKind(elements, "viewport")) {
    if (vp.deleted) continue;
    const at = placed.get(String(vp.sheetId)) ?? new Set<string>();
    at.add(String(vp.viewId));
    placed.set(String(vp.sheetId), at);
  }
  const sheets = (elementsOfKind(elements, "sheet") as readonly Sheet[]).filter((s) => !s.deleted).map((sheet) => {
    const ids = new Set<string>((sheet.viewIds ?? []).map(String));
    for (const id of placed.get(String(sheet.id)) ?? []) ids.add(id);
    return { sheet, views: [...ids].flatMap((id) => viewsById.get(id) ?? []) };
  });
  const table = { levels: elementsOfKind(elements, "level") as readonly Level[], sheets };
  if (isFrozenElements(elements)) tables.set(elements, table);
  return table;
}

/** Check if a given view displays a specific element, returning the match reason or null. */
export function viewMatchReason(view: ViewElement, el: BimElement, levels: readonly Level[], model: Pick<ModelState, "elements">): SheetMatchReason | null {
  if (view.deleted) return null;
  // A placed view only locates an item it actually shows, including visibility overrides.
  if (!elementLook(model, view, el).visible) return null;
  // 1. Explicit detail/drafting linkage (highest precision)
  const linkedEls = view.props?.linkedElementIds;
  if (Array.isArray(linkedEls) && linkedEls.includes(String(el.id))) return "linked_detail";
  const sysId = elementSystemId(el);
  const linkedSys = view.props?.linkedSystemIds;
  if (sysId && Array.isArray(linkedSys) && linkedSys.includes(sysId)) return "linked_detail";

  // Schedules, diagrams, and pure detail views without explicit links are not geometric element views.
  if (view.viewType === "schedule" || view.viewType === "detail" || view.viewType === "profile" || view.viewType === "chart" || view.props?.diagram) {
    return null;
  }

  // 2. Floor plan & ceiling plan views: match level + crop box + discipline
  if (view.viewType === "floor_plan" || view.viewType === "ceiling_plan") {
    const viewLevelId = resolveViewLevelId(levels, view);
    const elLvl = elementLevelId(levels, el);
    if (viewLevelId && elLvl && viewLevelId !== elLvl) return null;
    if (!disciplineMatches(view.props?.discipline, elementDiscipline(el))) return null;
    if (!pointInCrop(elementPlanPoint(el), view.cropMin, view.cropMax)) return null;
    return "viewport_plan";
  }

  // 3. Section & elevation views: discipline match
  if (view.viewType === "section" || view.viewType === "elevation") {
    if (!disciplineMatches(view.props?.discipline, elementDiscipline(el))) return null;
    return "viewport_section";
  }

  // 4. 3D views: discipline match
  if (view.viewType === "three_d") {
    if (!disciplineMatches(view.props?.discipline, elementDiscipline(el))) return null;
    return "viewport_3d";
  }

  return null;
}

/**
 * Find every drawing sheet in `model` that depicts any of `elementIds` (via
 * plan/3D/section viewports, explicitly linked detail views, or direct sheet
 * anchors), ordered cleanly by sheet number.
 */
export function sheetsShowingElements(model: ModelState, elementIds: readonly string[]): readonly SheetElementMatch[] {
  const uniqueIds = [...new Set(elementIds.filter(Boolean))];
  if (uniqueIds.length === 0) return [];

  const liveEls: BimElement[] = [];
  for (const id of uniqueIds) {
    const el = model.elements[id];
    if (el && !(el as { deleted?: boolean }).deleted) liveEls.push(el);
  }
  if (liveEls.length === 0) return [];

  const { levels, sheets } = sheetTable(model.elements);

  const matches: SheetElementMatch[] = [];
  for (const { sheet, views } of sheets) {
    const matchedViews = new Set<string>();
    const matchedElements = new Set<string>();
    const reasons = new Set<SheetMatchReason>();

    // Direct match if one of the target ids IS the sheet itself
    if (uniqueIds.includes(String(sheet.id))) {
      matchedElements.add(String(sheet.id));
      reasons.add("direct_anchor");
    }

    for (const view of views) {
      const vid = String(view.id);
      for (const el of liveEls) {
        const reason = viewMatchReason(view, el, levels, model);
        if (reason) {
          matchedViews.add(vid);
          matchedElements.add(String(el.id));
          reasons.add(reason);
        }
      }
    }

    if (matchedElements.size > 0) {
      matches.push({
        sheetId: String(sheet.id),
        sheetNumber: sheet.number,
        sheetTitle: sheet.title,
        viewIds: [...matchedViews],
        matchedElementIds: [...matchedElements],
        reasons: [...reasons],
      });
    }
  }

  // Prefer specific plan/detail sheets first, then sort naturally by sheet number
  const priority = (r: readonly SheetMatchReason[]) =>
    r.includes("direct_anchor") ? 0 : r.includes("linked_detail") ? 1 : r.includes("viewport_plan") ? 2 : r.includes("viewport_section") ? 3 : 4;
  return matches.sort((a, b) => priority(a.reasons) - priority(b.reasons) ||
    compareSheetNumbers({ number: a.sheetNumber, id: a.sheetId }, { number: b.sheetNumber, id: b.sheetId }));
}


/** A sheet that shows an element on a plan, a detail linked to it, or as itself. */
export interface ShownOnSheet {
  readonly sheetId: string;
  readonly number: string;
  readonly title: string;
}

const LOCATING: readonly SheetMatchReason[] = ["direct_anchor", "linked_detail", "viewport_plan"];

/**
 * The sheets that locate `el`: a plan viewport that shows it, a detail view
 * linked to it, or the sheet itself. A section or 3D view shows everything
 * of its discipline, so it never locates one element and is left out. Sheets
 * of the element's own discipline (its partition's, else `discipline`) come
 * first, then by the usual precedence and sheet number. Empty when none does,
 * or the element is gone.
 */
export function shownOnSheets(elements: ModelState["elements"], el: BimElement, discipline?: string | null): readonly ShownOnSheet[] {
  const matches = sheetsShowingElements({ elements } as ModelState, [el.id]).filter((m) => m.reasons.some((r) => LOCATING.includes(r)));
  const own = (elementDiscipline(el) ?? discipline ?? "").trim().toLowerCase();
  const disciplineOf = (id: string) => {
    const s = elements[id];
    return s?.kind === "sheet" ? (s.props?.discipline ?? "").trim().toLowerCase() : "";
  };
  const ranked = own ? [...matches.filter((m) => disciplineOf(m.sheetId) === own), ...matches.filter((m) => disciplineOf(m.sheetId) !== own)] : matches;
  return ranked.map((m) => ({ sheetId: m.sheetId, number: m.sheetNumber, title: m.sheetTitle }));
}
