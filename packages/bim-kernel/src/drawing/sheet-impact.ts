// SPDX-License-Identifier: Apache-2.0
/**
 * Sheet impact & sheet-scene diff bedrock.
 *
 * Given two model snapshots (`beforeModel` and `afterModel`) and an optional
 * `ModelDiffSummary`, determines every drawing sheet affected by the changes
 * and computes exact paper-space highlight rectangles (mm) for every changed
 * record, viewport element, schedule row, diagram, legend/keynote block, plan
 * note, detail item, connection, setting, and governance/spec reference.
 *
 * Built on kernel rendering primitives so it stays dynamically aligned as new
 * element kinds, schedules, diagrams, and sheet widgets are added:
 *  1. Direct sheet & sheet-owned items (notes, specs, markups, details, tags, legends, keynotes).
 *  2. Unified `drawScheduleView` diff across ALL schedule types (v1, v2 list/form, panel, index).
 *  3. Computed / diagram viewport diff (`buildViewScene`) for one-line, risers, air schematics, controls.
 *  4. Spatial & view-owned items (notes, details, dimensions, callouts) in every graphical view type.
 *  5. Generic recursive indirect link propagation (`part_type` -> instances, specs/RFIs/determinations -> targets, connections -> endpoints).
 *  6. Universal `diffSheetScenes` primitive-diff safety net for settings, connections, or any unmapped/future kind.
 *
 * Shared across the editor's Visual Branch Diff, Agent Proposal Review Queue,
 * and `@permitzip/bim-script` (`documents.impactedSheets`).
 */
import { detailItemBounds } from "../annotation/detailing";
import { markupBounds } from "../annotation/markups";
import type { TextBlock } from "../annotation/text-note";
import { documentIndex } from "../commands/views";
import { disciplineCovers } from "../disciplines/registry";
import type { DrawingItem } from "../documents";
import { levelOf } from "../fields/providers/level-room";
import { compareModels, type ElementDiffStatus, type ModelDiffSummary } from "../graph/model-diff";
import { viewLevelNames } from "../levels";
import { drawScheduleView } from "../schedules/view";
import { DEFAULT_PARTITION, type BimElement, type ModelState, type Sheet, type Vec2, type ViewElement } from "../types";
import { viewMapping } from "../view-mapping/mapping";
import { elementsAabb } from "../view3d";
import { renderKeynotesBlockPrimitives } from "./keynote-block";
import { renderLegendBlockPrimitives } from "./legend-block";
import type { Primitive } from "./sheet";
import { buildSheetSceneFor, buildViewScene, frameForViewport, modelToPaper, sheetViewports, visiblePlanParts, type ViewFrame } from "./views";

export interface SheetPaperRect {
  readonly min: Vec2;
  readonly max: Vec2;
}

export interface SheetImpactHighlight {
  readonly elementId: string;
  readonly status: ElementDiffStatus;
  readonly label: string;
  readonly min: Vec2;
  readonly max: Vec2;
  readonly viewportId?: string;
}

export interface ImpactedSheet {
  readonly sheetId: string;
  readonly number: string;
  readonly name: string;
  readonly discipline: string;
  readonly changedElementIds: readonly string[];
  readonly reasons: readonly string[];
  readonly highlights: readonly SheetImpactHighlight[];
}

export interface SheetSceneDiffResult {
  readonly changed: boolean;
  readonly changedPrimitiveCount: number;
  readonly box: SheetPaperRect | null;
}

export interface SheetDiffScenes {
  readonly changed: boolean;
  readonly changedPrimitiveCount: number;
  readonly box: SheetPaperRect | null;
  /** Unchanged sheet context in architectural halftone + vivid crimson (Before) + vivid emerald (After). */
  readonly overlayScene: ReturnType<typeof buildSheetSceneFor> | null;
  /** Unchanged sheet context in architectural halftone + vivid crimson (Before/Removed) only. */
  readonly beforeHighlightScene: ReturnType<typeof buildSheetSceneFor> | null;
  /** Unchanged sheet context in architectural halftone + vivid emerald (After/Added) only. */
  readonly afterHighlightScene: ReturnType<typeof buildSheetSceneFor> | null;
  /** Full-ink original Base sheet (for Swipe / Side-by-side). */
  readonly rawBeforeScene: ReturnType<typeof buildSheetSceneFor> | null;
  /** Full-ink original Target sheet (for Swipe / Side-by-side). */
  readonly rawAfterScene: ReturnType<typeof buildSheetSceneFor> | null;
}

const HALFTONE_INK = "#9ca3af";
const HALFTONE_FILL = "#e5e7eb";
const DIFF_BEFORE_COLOR = "#dc2626";
const DIFF_AFTER_COLOR = "#15803d";

function asHalftonePrimitive(p: Primitive): Primitive {
  switch (p.kind) {
    case "line":
      return { ...p, tone: "screened", color: HALFTONE_INK };
    case "rect":
      return { ...p, color: HALFTONE_INK };
    case "circle":
      return { ...p, tone: "screened", color: HALFTONE_INK };
    case "fill":
      // Preserve opaque white text masks / paper backgrounds; soften shaded fills to light halftone
      return p.grey >= 0.95 ? p : { ...p, tone: "screened", color: HALFTONE_FILL };
    case "stroke":
      return { ...p, color: HALFTONE_INK, opacity: Math.min(p.opacity ?? 1, 0.38) };
    case "text":
      return { ...p, tone: "screened", color: HALFTONE_INK };
    default:
      return p;
  }
}

function asDiffAccentPrimitive(p: Primitive, color: string): Primitive {
  switch (p.kind) {
    case "line":
      return { ...p, tone: "ink", color, widthMm: Math.max(p.widthMm ?? 0, 0.42) };
    case "rect":
      return { ...p, color, widthMm: Math.max(p.widthMm ?? 0, 0.42) };
    case "circle":
      return { ...p, tone: "ink", color, widthMm: Math.max(p.widthMm ?? 0, 0.42) };
    case "fill":
      return p.grey >= 0.95 ? p : { ...p, tone: "ink", color };
    case "stroke":
      return { ...p, color, preserveColor: true };
    case "text":
      return { ...p, tone: "ink", color, bold: true };
    default:
      return p;
  }
}

function partitionPrimitives(
  before: readonly Primitive[],
  after: readonly Primitive[],
): {
  readonly unchanged: readonly Primitive[];
  readonly removed: readonly Primitive[];
  readonly added: readonly Primitive[];
  readonly box: SheetPaperRect | null;
} {
  const remainingAfter = new Map<string, number>();
  for (const p of after) {
    const k = primitiveKey(p);
    remainingAfter.set(k, (remainingAfter.get(k) ?? 0) + 1);
  }
  const unchanged: Primitive[] = [];
  const removed: Primitive[] = [];
  const diffBoxes: SheetPaperRect[] = [];

  for (const p of before) {
    const k = primitiveKey(p);
    const n = remainingAfter.get(k) ?? 0;
    if (n > 0) {
      remainingAfter.set(k, n - 1);
      unchanged.push(p);
    } else {
      removed.push(p);
      const b = primitiveBounds(p);
      if (b) diffBoxes.push(b);
    }
  }

  // Remaining unmatched items in `after` are genuinely added/changed primitives
  const remainingBefore = new Map<string, number>();
  for (const p of before) {
    const k = primitiveKey(p);
    remainingBefore.set(k, (remainingBefore.get(k) ?? 0) + 1);
  }
  const added: Primitive[] = [];
  for (const p of after) {
    const k = primitiveKey(p);
    const n = remainingBefore.get(k) ?? 0;
    if (n > 0) {
      remainingBefore.set(k, n - 1);
    } else {
      added.push(p);
      const b = primitiveBounds(p);
      if (b) diffBoxes.push(b);
    }
  }

  const merged = unionBoxes(diffBoxes);
  return {
    unchanged,
    removed,
    added,
    box: merged
      ? { min: { x: merged.min.x - 2, y: merged.min.y - 2 }, max: { x: merged.max.x + 2, y: merged.max.y + 2 } }
      : null,
  };
}

function recolorTextBlock(
  block: TextBlock,
  colorForLine: (lineKey: string, text: string) => string,
): TextBlock {
  return {
    ...block,
    layout: {
      ...block.layout,
      lines: block.layout.lines.map((line, li) => {
        const lineText = line.pieces.map((p) => p.text).join("");
        const key = `${block.itemId}:${li}:${lineText}`;
        const color = colorForLine(key, lineText);
        return {
          ...line,
          pieces: line.pieces.map((p) => ({ ...p, color })),
          underlines: line.underlines.map((u) => ({ ...u, color })),
        };
      }),
    },
  };
}

function diffTextBlocks(
  beforeBlocks: readonly TextBlock[],
  afterBlocks: readonly TextBlock[],
): {
  readonly changedCount: number;
  readonly overlayBlocks: readonly TextBlock[];
  readonly beforeBlocksColored: readonly TextBlock[];
  readonly afterBlocksColored: readonly TextBlock[];
  readonly box: SheetPaperRect | null;
} {
  const beforeMap = new Map(beforeBlocks.map((b) => [b.itemId, b]));

  const beforeLineSet = new Map<string, Set<string>>();
  for (const b of beforeBlocks) {
    beforeLineSet.set(b.itemId, new Set(b.layout.lines.map((l) => l.pieces.map((p) => p.text).join(""))));
  }
  const afterLineSet = new Map<string, Set<string>>();
  for (const b of afterBlocks) {
    afterLineSet.set(b.itemId, new Set(b.layout.lines.map((l) => l.pieces.map((p) => p.text).join(""))));
  }

  let changedCount = 0;
  const boxes: SheetPaperRect[] = [];
  const beforeColored: TextBlock[] = [];
  const afterColored: TextBlock[] = [];
  const overlayBlocks: TextBlock[] = [];

  for (const b of beforeBlocks) {
    const aLines = afterLineSet.get(b.itemId);
    let blockChanged = !aLines;
    const colored = recolorTextBlock(b, (_k, lineText) => {
      if (!aLines || !aLines.has(lineText)) {
        blockChanged = true;
        changedCount++;
        return DIFF_BEFORE_COLOR;
      }
      return HALFTONE_INK;
    });
    beforeColored.push(colored);
    if (!aLines) overlayBlocks.push(colored);
    if (blockChanged) {
      boxes.push({
        min: b.origin,
        max: { x: b.origin.x + Math.max(20, b.layout.width), y: b.origin.y + Math.max(10, b.layout.height) },
      });
    }
  }

  for (const a of afterBlocks) {
    const bLines = beforeLineSet.get(a.itemId);
    let blockChanged = !bLines;
    const colored = recolorTextBlock(a, (_k, lineText) => {
      if (!bLines || !bLines.has(lineText)) {
        blockChanged = true;
        changedCount++;
        return DIFF_AFTER_COLOR;
      }
      return HALFTONE_INK;
    });
    afterColored.push(colored);
    overlayBlocks.push(colored);
    // Also keep any removed lines from `before` visible in overlay if block existed in both
    const bPrev = beforeMap.get(a.itemId);
    if (bPrev && bLines) {
      const aSet = afterLineSet.get(a.itemId)!;
      const removedOnlyLines = bPrev.layout.lines.filter((l) => !aSet.has(l.pieces.map((p) => p.text).join("")));
      if (removedOnlyLines.length > 0) {
        overlayBlocks.push({
          ...bPrev,
          mask: false,
          layout: {
            ...bPrev.layout,
            lines: removedOnlyLines.map((l) => ({
              ...l,
              pieces: l.pieces.map((p) => ({ ...p, color: DIFF_BEFORE_COLOR })),
              underlines: l.underlines.map((u) => ({ ...u, color: DIFF_BEFORE_COLOR })),
            })),
          },
        });
      }
    }
    if (blockChanged) {
      boxes.push({
        min: a.origin,
        max: { x: a.origin.x + Math.max(20, a.layout.width), y: a.origin.y + Math.max(10, a.layout.height) },
      });
    }
  }

  return {
    changedCount,
    overlayBlocks,
    beforeBlocksColored: beforeColored,
    afterBlocksColored: afterColored,
    box: unionBoxes(boxes),
  };
}

/**
 * Reusable kernel primitive: builds halftone-context + vivid crimson/emerald
 * diff `SheetScene` layers for a single sheet between `beforeModel` and
 * `afterModel`, so unchanged architecture/MEP/title-block/schedule/note context
 * stays legible in light halftone while every changed line, symbol, schedule
 * cell, note paragraph, or detail pops unmistakably.
 */
export function buildSheetDiffScenes(beforeModel: ModelState, afterModel: ModelState, sheetId: string): SheetDiffScenes {
  const hasBefore = isLive(beforeModel.elements[sheetId]) && beforeModel.elements[sheetId]?.kind === "sheet";
  const hasAfter = isLive(afterModel.elements[sheetId]) && afterModel.elements[sheetId]?.kind === "sheet";
  const rawBeforeScene = hasBefore
    ? buildSheetSceneFor(beforeModel, sheetId, { projectName: "", includeMarkups: true, includeResolvedMarkups: false })
    : null;
  const rawAfterScene = hasAfter
    ? buildSheetSceneFor(afterModel, sheetId, { projectName: "", includeMarkups: true, includeResolvedMarkups: false })
    : null;

  const baseMeta = rawAfterScene ?? rawBeforeScene;
  if (!baseMeta) {
    return {
      changed: false,
      changedPrimitiveCount: 0,
      box: null,
      overlayScene: null,
      beforeHighlightScene: null,
      afterHighlightScene: null,
      rawBeforeScene: null,
      rawAfterScene: null,
    };
  }

  const { unchanged, removed, added, box: primBox } = partitionPrimitives(
    rawBeforeScene?.primitives ?? [],
    rawAfterScene?.primitives ?? [],
  );
  const tbDiff = diffTextBlocks(rawBeforeScene?.textBlocks ?? [], rawAfterScene?.textBlocks ?? []);

  const halftone = unchanged.map(asHalftonePrimitive);
  const redBefore = removed.map((p) => asDiffAccentPrimitive(p, DIFF_BEFORE_COLOR));
  const greenAfter = added.map((p) => asDiffAccentPrimitive(p, DIFF_AFTER_COLOR));
  const mergedBox = unionBoxes([primBox, tbDiff.box].filter((b): b is SheetPaperRect => b !== null));
  const totalChanged = removed.length + added.length + tbDiff.changedCount;

  return {
    changed: totalChanged > 0,
    changedPrimitiveCount: totalChanged,
    box: mergedBox,
    overlayScene: { ...baseMeta, primitives: [...halftone, ...redBefore, ...greenAfter], textBlocks: tbDiff.overlayBlocks },
    beforeHighlightScene: rawBeforeScene
      ? { ...rawBeforeScene, primitives: [...halftone, ...redBefore], textBlocks: tbDiff.beforeBlocksColored }
      : null,
    afterHighlightScene: rawAfterScene
      ? { ...rawAfterScene, primitives: [...halftone, ...greenAfter], textBlocks: tbDiff.afterBlocksColored }
      : null,
    rawBeforeScene,
    rawAfterScene,
  };
}

function isLive(el: BimElement | null | undefined): el is BimElement {
  return el !== undefined && el !== null && !("deleted" in el && (el as { deleted?: boolean }).deleted === true);
}

function corners3d(box: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) {
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) out.push({ x, y, z });
    }
  }
  return out;
}

function unionBoxes(boxes: readonly SheetPaperRect[]): SheetPaperRect | null {
  if (boxes.length === 0) return null;
  return {
    min: { x: Math.min(...boxes.map((b) => b.min.x)), y: Math.min(...boxes.map((b) => b.min.y)) },
    max: { x: Math.max(...boxes.map((b) => b.max.x)), y: Math.max(...boxes.map((b) => b.max.y)) },
  };
}

function drawnItemBox(item: DrawingItem, toPaper: (p: Vec2) => Vec2): SheetPaperRect | null {
  const base = detailItemBounds(item, toPaper) ?? unionBoxes(item.points.map((p) => toPaper(p)).map((p) => ({ min: p, max: p })));
  if (base && item.note) {
    const noteRec = item.note as unknown as { width?: number; widthMm?: number; paragraphs?: readonly unknown[] };
    const w = typeof noteRec.widthMm === "number" ? noteRec.widthMm : typeof noteRec.width === "number" ? noteRec.width : 80;
    const lines = Math.max(1, noteRec.paragraphs?.length ?? 1);
    const h = Math.max(12, lines * ((item.textSize ?? 3.5) * 1.6));
    return {
      min: base.min,
      max: { x: Math.max(base.max.x, base.min.x + w), y: Math.max(base.max.y, base.min.y + h) },
    };
  }
  return base;
}

function primitiveBounds(p: Primitive): SheetPaperRect | null {
  switch (p.kind) {
    case "line":
      return {
        min: { x: Math.min(p.a.x, p.b.x), y: Math.min(p.a.y, p.b.y) },
        max: { x: Math.max(p.a.x, p.b.x), y: Math.max(p.a.y, p.b.y) },
      };
    case "rect":
      return { min: p.at, max: { x: p.at.x + p.size.x, y: p.at.y + p.size.y } };
    case "circle":
      return { min: { x: p.at.x - p.r, y: p.at.y - p.r }, max: { x: p.at.x + p.r, y: p.at.y + p.r } };
    case "fill":
    case "stroke":
      return unionBoxes(p.points.map((pt) => ({ min: pt, max: pt })));
    case "text": {
      const approxW = Math.max(p.size, p.text.length * p.size * 0.58);
      const x0 = p.anchor === "middle" ? p.at.x - approxW / 2 : p.anchor === "end" ? p.at.x - approxW : p.at.x;
      return { min: { x: x0, y: p.at.y - p.size }, max: { x: x0 + approxW, y: p.at.y + p.size * 0.35 } };
    }
    default:
      return null;
  }
}

function primitiveKey(p: Primitive): string {
  switch (p.kind) {
    case "line":
      return `L:${p.a.x.toFixed(2)},${p.a.y.toFixed(2)},${p.b.x.toFixed(2)},${p.b.y.toFixed(2)},${p.pen}`;
    case "rect":
      return `R:${p.at.x.toFixed(2)},${p.at.y.toFixed(2)},${p.size.x.toFixed(2)},${p.size.y.toFixed(2)}`;
    case "circle":
      return `C:${p.at.x.toFixed(2)},${p.at.y.toFixed(2)},${p.r.toFixed(2)}`;
    case "text":
      return `T:${p.at.x.toFixed(2)},${p.at.y.toFixed(2)},${p.size.toFixed(2)},${p.text}`;
    case "fill":
      return `F:${p.points.length}:${p.grey.toFixed(2)}:${p.points[0]?.x.toFixed(1) ?? 0},${p.points[0]?.y.toFixed(1) ?? 0}`;
    case "stroke":
      return `S:${p.points.length}:${p.widthMm.toFixed(2)}:${p.points[0]?.x.toFixed(1) ?? 0},${p.points[0]?.y.toFixed(1) ?? 0}`;
    default:
      return JSON.stringify(p);
  }
}

function diffPrimitiveLists(
  before: readonly Primitive[],
  after: readonly Primitive[],
): { readonly changed: boolean; readonly box: SheetPaperRect | null; readonly changedCount: number } {
  const beforeCounts = new Map<string, number>();
  for (const p of before) {
    const k = primitiveKey(p);
    beforeCounts.set(k, (beforeCounts.get(k) ?? 0) + 1);
  }
  const afterCounts = new Map<string, number>();
  for (const p of after) {
    const k = primitiveKey(p);
    afterCounts.set(k, (afterCounts.get(k) ?? 0) + 1);
  }

  let changedCount = 0;
  const diffBoxes: SheetPaperRect[] = [];
  for (const p of after) {
    const k = primitiveKey(p);
    if ((afterCounts.get(k) ?? 0) !== (beforeCounts.get(k) ?? 0)) {
      changedCount++;
      const b = primitiveBounds(p);
      if (b) diffBoxes.push(b);
    }
  }
  for (const p of before) {
    const k = primitiveKey(p);
    if ((beforeCounts.get(k) ?? 0) !== (afterCounts.get(k) ?? 0)) {
      changedCount++;
      const b = primitiveBounds(p);
      if (b) diffBoxes.push(b);
    }
  }
  if (changedCount === 0) return { changed: false, box: null, changedCount: 0 };
  const merged = unionBoxes(diffBoxes);
  return {
    changed: true,
    changedCount,
    box: merged
      ? { min: { x: merged.min.x - 2, y: merged.min.y - 2 }, max: { x: merged.max.x + 2, y: merged.max.y + 2 } }
      : null,
  };
}

/**
 * Reusable kernel primitive: compares the rendered `SheetScene` primitives of a
 * single sheet between `beforeModel` and `afterModel`, returning whether any
 * drawn line, fill, text, schedule cell, diagram node, or title-block field
 * changed along with the tight paper-space bounding box (mm) of the change.
 */
export function diffSheetScenes(beforeModel: ModelState, afterModel: ModelState, sheetId: string): SheetSceneDiffResult {
  const res = buildSheetDiffScenes(beforeModel, afterModel, sheetId);
  return { changed: res.changed, changedPrimitiveCount: res.changedPrimitiveCount, box: res.box };
}

function elementDiscipline(el: BimElement): string | null {
  const part = (el as { partition?: { discipline?: string } }).partition ?? DEFAULT_PARTITION;
  if (typeof part.discipline === "string" && part.discipline.trim()) return part.discipline.trim();
  const rec = el as unknown as Record<string, unknown>;
  if (typeof rec.discipline === "string" && rec.discipline.trim()) return rec.discipline.trim();
  return null;
}

function elementLevelName(model: ModelState, el: BimElement): string | null {
  const lvl = levelOf(model.elements, el);
  return lvl?.name ?? null;
}

const REF_SINGLE_KEYS = new Set(["id", "elementId", "sheetId", "viewId", "panelId", "circuitId", "hostId", "targetId", "subjectId"]);
const REF_LIST_KEYS = new Set(["elementIds", "sheetIds", "viewIds", "memberIds", "spaceIds", "drawingBasisIds"]);

/**
 * Generically expands changed record ids to any directly referenced target ids
 * across nested payloads (determinations, RFIs, specs, circuits, panels, links,
 * and `part_type` -> placed instances) without maintaining a hardcoded kind list.
 */
function expandLinkedIds(
  beforeModel: ModelState,
  afterModel: ModelState,
  directChangedIds: readonly string[],
): { readonly expandedIds: readonly string[]; readonly linkSourceById: ReadonlyMap<string, string> } {
  const expanded = new Set<string>(directChangedIds);
  const linkSourceById = new Map<string, string>();
  const changedPartTypeIds = new Set<string>();

  const addRef = (target: unknown, sourceId: string) => {
    if (typeof target !== "string" || !target.trim() || expanded.has(target)) return;
    if (beforeModel.elements[target] || afterModel.elements[target]) {
      expanded.add(target);
      linkSourceById.set(target, sourceId);
    }
  };

  const scanObj = (obj: unknown, sourceId: string, depth: number) => {
    if (!obj || typeof obj !== "object" || depth > 3) return;
    if (Array.isArray(obj)) {
      for (const item of obj) scanObj(item, sourceId, depth + 1);
      return;
    }
    const rec = obj as Record<string, unknown>;
    for (const [k, v] of Object.entries(rec)) {
      if (k === "privateNote" || k === "privateNotes" || k === "authoredRev" || k === "ownerId") continue;
      if (REF_SINGLE_KEYS.has(k)) {
        addRef(v, sourceId);
      } else if (REF_LIST_KEYS.has(k) && Array.isArray(v)) {
        for (const item of v) addRef(item, sourceId);
      } else if (v && typeof v === "object") {
        scanObj(v, sourceId, depth + 1);
      }
    }
  };

  for (const id of directChangedIds) {
    for (const el of [beforeModel.elements[id], afterModel.elements[id]]) {
      if (!isLive(el)) continue;
      const rec = el as unknown as Record<string, unknown>;
      if (el.kind === "part_type" && typeof rec.typeId === "string") {
        changedPartTypeIds.add(rec.typeId);
      }
      scanObj(rec, id, 0);
    }
  }

  if (changedPartTypeIds.size > 0) {
    for (const model of [beforeModel, afterModel]) {
      for (const el of Object.values(model.elements)) {
        if (!isLive(el) || el.kind !== "part") continue;
        const typeId = (el as unknown as { typeId?: string }).typeId;
        if (typeId && changedPartTypeIds.has(typeId) && !expanded.has(el.id)) {
          expanded.add(el.id);
          linkSourceById.set(el.id, typeId);
        }
      }
    }
  }

  return { expandedIds: [...expanded], linkSourceById };
}

function projectElementOntoViewport(
  model: ModelState,
  view: ViewElement,
  frame: ViewFrame,
  elementId: string,
  planParts?: ReadonlyMap<string, unknown> | null,
): SheetPaperRect | null {
  const el = model.elements[elementId];
  if (!isLive(el)) return null;

  // 1. View-owned drafting / detail / plan-note / tag / dimension items (works on ALL view types incl. detail & drafting views)
  const index = documentIndex(model);
  const drawn = (index.itemsByOwner.get(view.id) ?? []).find((i) => i.id === elementId);
  if (drawn && !drawn.deleted && drawn.points.length > 0) {
    const box = drawnItemBox(drawn, (p) => modelToPaper(frame, p));
    if (box) return { min: { x: box.min.x - 2, y: box.min.y - 2 }, max: { x: box.max.x + 2, y: box.max.y + 2 } };
  }

  const viewLvls = viewLevelNames(model, view.props?.level);
  if (viewLvls && viewLvls.size > 0 && (view.viewType === "floor_plan" || view.viewType === "ceiling_plan")) {
    const elLvl = elementLevelName(model, el);
    if (elLvl && !viewLvls.has(elLvl)) return null;
  }

  if (el.kind === "part" && planParts) {
    if (!planParts.has(elementId)) return null;
  } else {
    const viewDisc = typeof view.props?.discipline === "string" ? view.props.discipline : undefined;
    const elDisc = elementDiscipline(el);
    if (viewDisc && elDisc && viewDisc !== "coordination" && viewDisc !== "general" && !disciplineCovers(viewDisc, elDisc)) {
      return null;
    }
  }

  let mapping: ReturnType<typeof viewMapping> | null = null;
  try {
    mapping = viewMapping(model, view);
  } catch {
    mapping = null;
  }
  if (!mapping || mapping.modelReason !== null) return null;
  const aabb = elementsAabb(model, [elementId]);
  if (!aabb) return null;
  const pts = corners3d(aabb).map((c) => {
    const d = mapping!.toDrawing(c);
    return modelToPaper(frame, { x: d.u, y: d.v });
  });
  const box = unionBoxes(pts.map((p) => ({ min: p, max: p })));
  if (!box) return null;

  const left = frame.center.x - frame.size.x / 2;
  const top = frame.center.y - frame.size.y / 2;
  if (box.max.x < left || box.min.x > left + frame.size.x || box.max.y < top || box.min.y > top + frame.size.y) {
    return null;
  }
  const pad = 2.5;
  return {
    min: { x: Math.max(left, box.min.x - pad), y: Math.max(top, box.min.y - pad) },
    max: { x: Math.min(left + frame.size.x, box.max.x + pad), y: Math.min(top + frame.size.y, box.max.y + pad) },
  };
}

/** Checks ANY schedule viewport (v1, v2 list/form, form/panel, sheet index, 4D/5D) via `drawScheduleView`. */
function scheduleViewportDiff(
  beforeModel: ModelState,
  afterModel: ModelState,
  view: ViewElement,
  topLeft: Vec2,
): { readonly changed: boolean; readonly box: SheetPaperRect | null } {
  if (!view.props?.schedule && !view.props?.scheduleV2 && !view.props?.formSchedule) {
    return { changed: false, box: null };
  }
  try {
    const bPrims: Primitive[] = [];
    const aPrims: Primitive[] = [];
    drawScheduleView(bPrims, beforeModel, view.props, topLeft);
    drawScheduleView(aPrims, afterModel, view.props, topLeft);
    return diffPrimitiveLists(bPrims, aPrims);
  } catch {
    return { changed: false, box: null };
  }
}

/** Checks computed diagram viewports (one-line, risers, schematics, lighting controls) via `buildViewScene`. */
function computedViewportDiff(beforeModel: ModelState, afterModel: ModelState, view: ViewElement): boolean {
  const props = view.props as { diagram?: unknown } | undefined;
  if (!props?.diagram) return false;
  try {
    const b = buildViewScene(beforeModel, view.id);
    const a = buildViewScene(afterModel, view.id);
    return diffPrimitiveLists(b.scene.primitives, a.scene.primitives).changed;
  } catch {
    return false;
  }
}

/** Checks dynamic sheet-level Legend and Keynote blocks for rendered content changes. */
function dynamicBlockDiff(
  beforeModel: ModelState,
  afterModel: ModelState,
  item: DrawingItem,
): { readonly changed: boolean; readonly box: SheetPaperRect | null } {
  const block = (item as unknown as { block?: { kind?: string; table?: unknown } }).block;
  if (!block || (block.kind !== "legend" && block.kind !== "keynotes")) return { changed: false, box: null };
  try {
    const render = (model: ModelState): readonly Primitive[] =>
      block.kind === "legend"
        ? renderLegendBlockPrimitives(model, item, block.table as Parameters<typeof renderLegendBlockPrimitives>[2]).primitives
        : renderKeynotesBlockPrimitives(model, item, block.table as Parameters<typeof renderKeynotesBlockPrimitives>[2]).primitives;
    return diffPrimitiveLists(render(beforeModel), render(afterModel));
  } catch {
    return { changed: false, box: null };
  }
}

export interface FindImpactedSheetsOptions {
  /**
   * When true, always runs full rendered `SheetScene` primitive comparison on
   * sheets not already matched by fast geometric/schedule/link rules. Defaults
   * to automatic (runs automatically when settings/connections changed or when
   * any changed record has no geometric/schedule/link hit).
   */
  readonly verifyWithSceneDiff?: boolean;
}

/**
 * Finds all drawing sheets impacted by the difference between `beforeModel` and
 * `afterModel`, along with exact paper-space highlight boxes (mm) for changed
 * elements, schedule rows, diagrams, legends, keynotes, plan notes, details, and annotations.
 */
export function findImpactedSheets(
  beforeModel: ModelState,
  afterModel: ModelState,
  precomputedDiff?: ModelDiffSummary,
  options?: FindImpactedSheetsOptions,
): readonly ImpactedSheet[] {
  const diff = precomputedDiff ?? compareModels(beforeModel, afterModel);
  const settingsChanged = diff.settingsChanged ?? JSON.stringify(beforeModel.settings) !== JSON.stringify(afterModel.settings);
  const connectionsChanged = diff.connectionsChanged ?? false;
  const baseChangedIds = [...new Set([...diff.changedIds, ...(diff.connectionEndpointIds ?? [])])];
  if (baseChangedIds.length === 0 && !settingsChanged && !connectionsChanged) return [];

  const statusById = new Map<string, { status: ElementDiffStatus; label: string }>();
  for (const r of diff.added) statusById.set(r.id, { status: "added", label: r.label });
  for (const r of diff.modified) statusById.set(r.id, { status: "modified", label: r.label });
  for (const r of diff.removed) statusById.set(r.id, { status: "removed", label: r.label });

  const { expandedIds, linkSourceById } = expandLinkedIds(beforeModel, afterModel, baseChangedIds);
  for (const id of expandedIds) {
    if (!statusById.has(id)) {
      const el = afterModel.elements[id] ?? beforeModel.elements[id];
      const rec = el as unknown as { mark?: string; name?: string; number?: string } | undefined;
      const label = rec?.mark || rec?.number || rec?.name || id;
      statusById.set(id, { status: "modified", label });
    }
  }
  const directChangedSet = new Set(baseChangedIds);
  const changedSet = new Set(expandedIds);

  const sheetIds = new Set<string>();
  for (const el of Object.values(afterModel.elements)) {
    if (isLive(el) && el.kind === "sheet") sheetIds.add(el.id);
  }
  for (const el of Object.values(beforeModel.elements)) {
    if (isLive(el) && el.kind === "sheet") sheetIds.add(el.id);
  }

  const beforeIdx = documentIndex(beforeModel);
  const afterIdx = documentIndex(afterModel);
  const impacted: (ImpactedSheet & { readonly sortOrder: number })[] = [];
  const matchedSheetIds = new Set<string>();
  const matchedDirectIds = new Set<string>();

  for (const sheetId of sheetIds) {
    const afterSheet =
      isLive(afterModel.elements[sheetId]) && afterModel.elements[sheetId]?.kind === "sheet"
        ? (afterModel.elements[sheetId] as Sheet)
        : null;
    const beforeSheet =
      isLive(beforeModel.elements[sheetId]) && beforeModel.elements[sheetId]?.kind === "sheet"
        ? (beforeModel.elements[sheetId] as Sheet)
        : null;
    const sheet = afterSheet ?? beforeSheet;
    if (!sheet) continue;

    const hitElements = new Set<string>();
    const reasons: string[] = [];
    const reasonSet = new Set<string>();
    const highlights: SheetImpactHighlight[] = [];
    const addReason = (r: string) => {
      if (!reasonSet.has(r)) {
        reasonSet.add(r);
        reasons.push(r);
      }
    };
    const recordHit = (id: string) => {
      hitElements.add(id);
      matchedDirectIds.add(id);
      const src = linkSourceById.get(id);
      if (src) matchedDirectIds.add(src);
    };

    // 1. Direct sheet record change
    if (directChangedSet.has(sheetId)) {
      recordHit(sheetId);
      const st = statusById.get(sheetId)?.status ?? "modified";
      addReason(st === "added" ? "New sheet added" : st === "removed" ? "Sheet removed" : "Sheet title block or properties changed");
    }

    // 2. Sheet-owned drawing items (notes, specs, markups, details, dimensions, tags, dynamic legend/keynote blocks)
    const checkedBlocks = new Set<string>();
    for (const idx of [beforeIdx, afterIdx]) {
      const ownItems = [...(idx.itemsByOwner.get(sheetId) ?? []), ...(idx.markupsBySheet.get(sheetId) ?? [])];
      for (const item of ownItems) {
        if (changedSet.has(item.id)) {
          const info = statusById.get(item.id);
          if (info) {
            recordHit(item.id);
            addReason(item.note ? `Sheet note ${info.status}` : `Sheet item "${info.label}" ${info.status}`);
            const box = item.markup ? markupBounds(item) : drawnItemBox(item, (p) => p);
            if (box && !highlights.some((h) => h.elementId === item.id && !h.viewportId)) {
              highlights.push({
                elementId: item.id,
                status: info.status,
                label: info.label,
                min: { x: box.min.x - 3, y: box.min.y - 3 },
                max: { x: box.max.x + 3, y: box.max.y + 3 },
              });
            }
          }
        } else if (!checkedBlocks.has(item.id) && beforeSheet && afterSheet) {
          checkedBlocks.add(item.id);
          const bd = dynamicBlockDiff(beforeModel, afterModel, item);
          if (bd.changed) {
            recordHit(item.id);
            const blockKind = (item as unknown as { block?: { kind?: string } }).block?.kind ?? "block";
            addReason(`Dynamic ${blockKind} block updated`);
            if (bd.box) {
              highlights.push({
                elementId: item.id,
                status: "modified",
                label: `${blockKind} updated`,
                min: bd.box.min,
                max: bd.box.max,
              });
            }
          }
        }
      }
    }

    // 3. Viewports: ALL schedules, computed diagrams, and graphical views (plan, RCP, section, elevation, detail, drafting, 3d)
    const vpPairs = [
      ...(afterSheet ? sheetViewports(afterModel, afterSheet).map((p) => ({ ...p, model: afterModel })) : []),
      ...(beforeSheet ? sheetViewports(beforeModel, beforeSheet).map((p) => ({ ...p, model: beforeModel })) : []),
    ];
    const seenVp = new Set<string>();
    for (const { viewport, view, model } of vpPairs) {
      const vpKey = `${viewport.id}:${view.id}`;
      if (seenVp.has(vpKey)) continue;
      seenVp.add(vpKey);

      const frame = frameForViewport(model, viewport, view);
      const vpBox: SheetPaperRect = {
        min: { x: frame.center.x - frame.size.x / 2, y: frame.center.y - frame.size.y / 2 },
        max: { x: frame.center.x + frame.size.x / 2, y: frame.center.y + frame.size.y / 2 },
      };

      if (directChangedSet.has(viewport.id) || directChangedSet.has(view.id)) {
        const hitId = directChangedSet.has(view.id) ? view.id : viewport.id;
        recordHit(hitId);
        addReason(`Viewport "${view.name}" updated`);
        highlights.push({
          elementId: view.id,
          status: statusById.get(view.id)?.status ?? "modified",
          label: view.name,
          min: vpBox.min,
          max: vpBox.max,
          viewportId: viewport.id,
        });
      }

      if (view.viewType === "schedule") {
        if (beforeSheet && afterSheet) {
          const sd = scheduleViewportDiff(beforeModel, afterModel, view, vpBox.min);
          if (sd.changed) {
            recordHit(view.id);
            for (const id of baseChangedIds) matchedDirectIds.add(id);
            addReason(`Schedule "${view.name}" updated`);
            const box = sd.box ?? vpBox;
            highlights.push({
              elementId: baseChangedIds[0] ?? view.id,
              status: "modified",
              label: view.name,
              min: box.min,
              max: box.max,
              viewportId: viewport.id,
            });
          }
        }
        continue;
      }

      if ((view.props as { diagram?: unknown } | undefined)?.diagram) {
        if (beforeSheet && afterSheet && computedViewportDiff(beforeModel, afterModel, view)) {
          recordHit(view.id);
          for (const id of baseChangedIds) matchedDirectIds.add(id);
          addReason(`Diagram "${view.name}" updated`);
          highlights.push({
            elementId: baseChangedIds[0] ?? view.id,
            status: "modified",
            label: view.name,
            min: vpBox.min,
            max: vpBox.max,
            viewportId: viewport.id,
          });
        }
        continue;
      }

      const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
      const beforePlanParts = isPlan && beforeSheet ? visiblePlanParts(beforeModel, view) : null;
      const afterPlanParts = isPlan && afterSheet ? visiblePlanParts(afterModel, view) : null;
      let vpMatchedCount = 0;
      for (const id of expandedIds) {
        const info = statusById.get(id);
        if (!info) continue;
        const projAfter = afterSheet ? projectElementOntoViewport(afterModel, view, frame, id, afterPlanParts) : null;
        const projBefore = beforeSheet ? projectElementOntoViewport(beforeModel, view, frame, id, beforePlanParts) : null;
        const boxes = [projBefore, projAfter].filter((b): b is SheetPaperRect => b !== null);
        const merged = unionBoxes(boxes);
        if (!merged) continue;
        recordHit(id);
        vpMatchedCount++;
        highlights.push({
          elementId: id,
          status: info.status,
          label: info.label,
          min: merged.min,
          max: merged.max,
          viewportId: viewport.id,
        });
      }
      if (vpMatchedCount > 0) {
        addReason(`Shows ${vpMatchedCount} change${vpMatchedCount === 1 ? "" : "s"} in "${view.name}"`);
      }
    }

    if (hitElements.size > 0) {
      matchedSheetIds.add(sheet.id);
      const sheetRec = sheet as unknown as { title?: string; name?: string; discipline?: string; sortOrder?: number };
      impacted.push({
        sheetId: sheet.id,
        number: sheet.number,
        name: sheetRec.title || sheetRec.name || sheet.number,
        discipline: sheetRec.discipline ?? "general",
        changedElementIds: [...hitElements],
        reasons,
        highlights,
        sortOrder: sheetRec.sortOrder ?? 9999,
      });
    }
  }

  // 4. Universal Scene-Diff Fallback: if settings or connections changed, OR if ANY
  // changed record didn't map to any sheet via Tier-1 (even when other records in
  // the same diff did match), compare rendered SheetScene primitives on remaining
  // sheets so NO visual sheet change can ever be missed.
  const hasUnmappedChanges = baseChangedIds.some((id) => !matchedDirectIds.has(id));
  const shouldRunSceneFallback = options?.verifyWithSceneDiff ?? (settingsChanged || connectionsChanged || hasUnmappedChanges);
  if (shouldRunSceneFallback) {
    for (const sheetId of sheetIds) {
      if (matchedSheetIds.has(sheetId)) continue;
      const afterSheet =
        isLive(afterModel.elements[sheetId]) && afterModel.elements[sheetId]?.kind === "sheet"
          ? (afterModel.elements[sheetId] as Sheet)
          : null;
      const beforeSheet =
        isLive(beforeModel.elements[sheetId]) && beforeModel.elements[sheetId]?.kind === "sheet"
          ? (beforeModel.elements[sheetId] as Sheet)
          : null;
      if (!beforeSheet || !afterSheet) continue;
      try {
        const sd = diffSheetScenes(beforeModel, afterModel, sheetId);
        if (!sd.changed) continue;
        const sheetRec = afterSheet as unknown as { title?: string; name?: string; discipline?: string; sortOrder?: number };
        impacted.push({
          sheetId: afterSheet.id,
          number: afterSheet.number,
          name: sheetRec.title || sheetRec.name || afterSheet.number,
          discipline: sheetRec.discipline ?? "general",
          changedElementIds: baseChangedIds.length > 0 ? [...baseChangedIds] : [sheetId],
          reasons: [settingsChanged ? "Project settings or title block changed on sheet" : "Rendered sheet graphics or text changed"],
          highlights: sd.box
            ? [
                {
                  elementId: baseChangedIds[0] ?? sheetId,
                  status: "modified",
                  label: "Sheet content changed",
                  min: sd.box.min,
                  max: sd.box.max,
                },
              ]
            : [],
          sortOrder: sheetRec.sortOrder ?? 9999,
        });
      } catch {
        // Ignore sheets that cannot be rendered in isolation
      }
    }
  }

  impacted.sort((a, b) => a.sortOrder - b.sortOrder || a.number.localeCompare(b.number, undefined, { numeric: true }));
  return impacted.map(({ sortOrder: _s, ...rest }) => rest);
}
