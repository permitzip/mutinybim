import { graphicSegments, levelOf, partPlanOutline, planGraphicsContext, planGraphicsOf, type BimElement, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import type { ScriptApprovalPlan } from "@permitzip/bim-mcp";

const MAX_RECORDS = 24;
const MAX_LEVELS = 4;
const MAX_SEGMENTS = 384;
export const PLAN_VIEW_WIDTH = 640;
export const PLAN_VIEW_HEIGHT = 360;
const CANVAS = { width: PLAN_VIEW_WIDTH, height: PLAN_VIEW_HEIGHT, inset: 20 };
type Segment = readonly [Vec2, Vec2];
type Shape = { readonly level: string; readonly segments: readonly Segment[] };
type Strokes = { before: Segment[]; after: Segment[]; unchanged: Segment[] };
type Panels = ReadonlyMap<string, Strokes>;

function circle(center: Vec2, radius: number): Segment[] {
  const points = Array.from({ length: 16 }, (_, i) => {
    const angle = 2 * Math.PI * i / 16;
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
  return points.map((a, i) => [a, points[(i + 1) % points.length]!] as const);
}

function shape(model: ModelState, el: BimElement | undefined): Shape | undefined {
  if (!el || (el.kind !== "part" && el.kind !== "wall" && el.kind !== "beam" && el.kind !== "column")) return undefined;
  // Use only known physical plan representations. The review never pictures model
  // notes, arbitrary drawing text or user-authored render contents.
  const level = levelOf(model.elements, el)?.id;
  if (!level || (el.kind === "part" && el.planned)) return undefined;
  let segments: Segment[];
  if (el.kind === "part") {
    segments = partPlanOutline(model, el, { scale: 48 }).outline.flatMap<Segment>((piece) => piece.kind === "seg" ? [[piece.a, piece.b]] : circle(piece.c, piece.r));
  } else {
    // Long storefronts may generate one group of mullion lines per metre.
    // Do not lay out a kilometre of them to prepare this small review.
    if ((el.kind === "wall" || el.kind === "beam") && Math.hypot(el.start.x - el.end.x, el.start.y - el.end.y) > 400_000) return undefined;
    const graphics = planGraphicsOf(el, planGraphicsContext(model, { scale: 48, levelId: level, detail: "medium", drawing: "view" }));
    segments = graphics?.flatMap(graphicSegments) ?? [];
  }
  if (!segments.length || segments.length > MAX_SEGMENTS || segments.some(([a, b]) => [a.x, a.y, b.x, b.y].some((n) => !Number.isFinite(n) || Math.abs(n) > 1e12))) return undefined;
  return { level, segments };
}

function serializePanels(panels: Panels, before: ModelState, after: ModelState): ScriptApprovalPlan["panels"] {
  return [...panels].map(([id, layers], i) => {
    // All three layers share one transform so position and scale don't jump
    // when the person switches from the old to the new checked result.
    const points = [...layers.before, ...layers.after, ...layers.unchanged].flat();
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const loX = Math.min(...xs), hiX = Math.max(...xs), loY = Math.min(...ys), hiY = Math.max(...ys);
    const scale = Math.min((CANVAS.width - 2 * CANVAS.inset) / Math.max(hiX - loX, 1), (CANVAS.height - 2 * CANVAS.inset) / Math.max(hiY - loY, 1));
    const centerXmm = (loX + hiX) / 2, centerYmm = (loY + hiY) / 2;
    const coord = (p: Vec2) => `${(CANVAS.width / 2 + (p.x - centerXmm) * scale).toFixed(2)} ${(CANVAS.height / 2 - (p.y - centerYmm) * scale).toFixed(2)}`;
    const path = (lines: readonly Segment[]) => lines.map(([a, b]) => `M${coord(a)}L${coord(b)}`).join("");
    const level = after.elements[id] ?? before.elements[id];
    return {
      level: (level?.kind === "level" ? level.name : `Plan level ${i + 1}`).slice(0, 100),
      before: path(layers.before), after: path(layers.after), unchanged: path(layers.unchanged),
      worldBasis: { centerXmm, centerYmm, mmPerUnit: 1 / scale },
    };
  });
}

/** Linework only, from the checked base and result. No model, image or file is saved. */
export function buildScriptApprovalPlan(before: ModelState, after: ModelState, changedIds: readonly string[]): ScriptApprovalPlan | undefined {
  const panels = new Map<string, Strokes>();
  let omitted = Math.max(0, changedIds.length - MAX_RECORDS);
  let remaining = MAX_SEGMENTS;
  function layer(s: Shape, k: keyof Strokes): void {
    const p = panels.get(s.level) ?? { before: [], after: [], unchanged: [] };
    p[k].push(...s.segments);
    panels.set(s.level, p);
  }
  for (const id of changedIds.slice(0, MAX_RECORDS)) {
    const old = before.elements[id], next = after.elements[id];
    const a = shape(before, old), b = shape(after, next);
    // Never draw an unsupported side as though it were a deletion/addition.
    if ((!a && old) || (!b && next) || (!a && !b)) { omitted++; continue; }
    const same = a && b && a.level === b.level && JSON.stringify(a.segments) === JSON.stringify(b.segments);
    const size = (a?.segments.length ?? 0) + (same ? 0 : (b?.segments.length ?? 0));
    const newLevels = new Set([a?.level, b?.level].filter((level) => level !== undefined && !panels.has(level)));
    if (size > remaining || panels.size + newLevels.size > MAX_LEVELS) { omitted++; continue; }
    remaining -= size;
    if (same) layer(a, "unchanged");
    else {
      if (a) layer(a, "before");
      if (b) layer(b, "after");
    }
  }
  return panels.size ? { omitted, panels: serializePanels(panels, before, after) } : undefined;
}

export interface ApprovalPlanEvidence {
  readonly format: "script-plan/v1";
  readonly baseRevision: number;
  readonly plan: ScriptApprovalPlan;
}

/** A bounded, server-authored review payload in the existing approval row. */
export function approvalPlanEvidence(value: unknown): ApprovalPlanEvidence | undefined {
  if (!value || typeof value !== "object" || !("format" in value) || value.format !== "script-plan/v1") return undefined;
  const v = value as ApprovalPlanEvidence;
  if (!Number.isSafeInteger(v.baseRevision) || !v.plan || !Number.isSafeInteger(v.plan.omitted) || v.plan.omitted < 0 || !Array.isArray(v.plan.panels) || !v.plan.panels.length || v.plan.panels.length > MAX_LEVELS) return undefined;
  const validPath = (s: unknown) => typeof s === "string" && s.length <= MAX_SEGMENTS * 40 && /^(?:M\d{1,3}\.\d{2} \d{1,3}\.\d{2}L\d{1,3}\.\d{2} \d{1,3}\.\d{2})*$/.test(s);
  if (!v.plan.panels.every((p) => p && typeof p.level === "string" && p.level.length <= 100 && validPath(p.before) && validPath(p.after) && validPath(p.unchanged)
    && (p.worldBasis === undefined || (Math.abs(p.worldBasis?.centerXmm) <= 1e12 && Math.abs(p.worldBasis?.centerYmm) <= 1e12 && p.worldBasis.mmPerUnit > 0 && p.worldBasis.mmPerUnit <= 1e10)))) return undefined;
  return v;
}
