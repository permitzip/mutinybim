import { measure, type Measure } from "@permitzip/bim-units";
import { executeCommand } from "../commands";
import { roundVec } from "../geometry";
import type { LineEndCommand } from "../joins/end-commands";
import { joinLinesInBox, lineJoinsOf, type LineJoins } from "../joins/solve";
import { networkOf } from "../network";
import { withModelStatePacks } from "../packs/scope";
import { hostedIds } from "../qto/hosted";
import { partsHostedOnWalls } from "../spatial";
import type { ElementId, ModelState, Vec2 } from "../types";
import { SAME_POINT_MM } from "./boundaries/face-walk";
import { boundingElementWords, previewRoomFromWalls } from "./boundaries/preview";
import { boundsRooms } from "./boundaries/rows";

/** A short drafting correction, never a guess at a missing wall or doorway. */
const MAX_GAP_MM = 300;
type End = LineEndCommand["end"];
const ENDS: readonly End[] = ["start", "end"];
const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const cleanupOf = (wall: LineJoins, end: End) => wall.cleanups[end === "start" ? 0 : 1];

export interface WallGapEnd {
  readonly wallId: ElementId;
  readonly label: string;
  readonly end: End;
  readonly at: Vec2;
  readonly fixed: Vec2;
}

export type WallGapRepairPreview =
  | {
      readonly ok: true;
      readonly from: WallGapEnd;
      readonly target: WallGapEnd;
      readonly gap: Measure;
      readonly changedIds: readonly ElementId[];
      /** Known indexed openings and other references on the two walls, whether or not their records change. */
      readonly reviewIds: readonly ElementId[];
      readonly outline: readonly Vec2[];
      readonly command: LineEndCommand;
    }
  | { readonly ok: false; readonly message: string };

function extendsStraight(from: WallGapEnd, to: WallGapEnd): boolean {
  const length = distance(from.fixed, from.at);
  const dx = (from.at.x - from.fixed.x) / length;
  const dy = (from.at.y - from.fixed.y) / length;
  const x = to.at.x - from.at.x;
  const y = to.at.y - from.at.y;
  return x * dx + y * dy > SAME_POINT_MM && Math.abs(x * dy - y * dx) <= SAME_POINT_MM;
}

function endOf(model: ModelState, wall: LineJoins, end: End): WallGapEnd {
  return { wallId: wall.elementId, label: boundingElementWords(model.elements, wall.elementId), end, at: wall[end], fixed: wall[end === "start" ? "end" : "start"] };
}

/**
 * Ask only on demand, not on hover. The room finder owns the gap witness.
 * Offer just one geometry-preserving direction between two free wall ends,
 * then let the existing move command and room finder prove the result.
 * The supplied model is never changed.
 */
export function previewWallGapRepair(model: ModelState, levelId: ElementId, seed: Vec2): WallGapRepairPreview {
  return withModelStatePacks(model, () => {
    const existing = previewRoomFromWalls(model.elements, levelId, seed);
    if (existing.ok) return { ok: false, message: "The walls around that point already close a room." };
    const witness = existing.gap;
    if (!witness) return { ok: false, message: existing.message };
    const anchor = model.elements[witness.elementId];
    const line = anchor?.kind === "wall" ? lineJoinsOf(model.elements, anchor.id) : null;
    if (!line || line.levelId !== levelId) return { ok: false, message: "The gap is not at an editable wall end on this level." };
    const ends = ENDS.filter((end) => {
      const corners = end === "start" ? [line.outline[0], line.outline[3]] : [line.outline[1], line.outline[2]];
      return cleanupOf(line, end).style === "free" && corners.some((p) => p && distance(p, witness.at) <= SAME_POINT_MM);
    });
    const anchorEnd = ends.length === 1 ? ends[0] : undefined;
    if (!anchorEnd) return { ok: false, message: "That gap is not at one clearly identified free wall end." };

    const here = endOf(model, line, anchorEnd);
    const { x, y } = here.at;
    const local = { minX: x - MAX_GAP_MM, minY: y - MAX_GAP_MM, maxX: x + MAX_GAP_MM, maxY: y + MAX_GAP_MM };
    const candidates: { from: WallGapEnd; target: WallGapEnd }[] = [];
    for (const id of joinLinesInBox(model.elements, levelId, local)) {
      const other = model.elements[id];
      if (id === line.elementId || other?.kind !== "wall" || !boundsRooms(other, model.elements)) continue;
      const joined = lineJoinsOf(model.elements, id);
      if (!joined || joined.levelId !== levelId) continue;
      for (const end of ENDS) {
        if (cleanupOf(joined, end).style !== "free") continue;
        const there = endOf(model, joined, end);
        const gap = distance(here.at, there.at);
        if (gap <= SAME_POINT_MM || gap > MAX_GAP_MM) continue;
        if (extendsStraight(here, there)) candidates.push({ from: here, target: there });
        if (extendsStraight(there, here)) candidates.push({ from: there, target: here });
      }
    }
    if (candidates.length > 1) return { ok: false, message: "More than one wall extension fits this gap. Choose the wall end to move yourself." };
    const candidate = candidates[0];
    if (!candidate) return { ok: false, message: "No single short, straight extension between free wall ends fits this gap." };
    const { from, target } = candidate;
    const to = roundVec(target.at);
    if (distance(to, target.at) > SAME_POINT_MM || !extendsStraight(from, { ...target, at: to })) {
      return { ok: false, message: "The wall end cannot reach the join without changing direction." };
    }
    const command: LineEndCommand = { type: "move_line_end", elementId: from.wallId, end: from.end, to };
    const moved = executeCommand(model, command);
    if (!moved.ok) return { ok: false, message: moved.error.message };
    const result = previewRoomFromWalls(moved.model.elements, levelId, seed);
    const changedIds = [...moved.changedIds].sort();
    const pureExtension =
      moved.removedIds.length === 0 &&
      moved.removedConnections.length === 0 &&
      moved.addedConnections.length === 0 &&
      changedIds.every((id) => {
        const before = model.elements[id];
        const after = moved.model.elements[id];
        return id === from.wallId || (before?.kind === "opening" && before.hostId === from.wallId) ||
          (before?.kind === "space" && after?.kind === "space" && after.bounds.kind === "bounded" && !after.bounds.open);
      });
    const afterFrom = lineJoinsOf(moved.model.elements, from.wallId);
    const afterTarget = lineJoinsOf(moved.model.elements, target.wallId);
    const meetsOnly = (wall: LineJoins | null, end: End, otherId: ElementId): boolean => {
      const neighbors = wall && cleanupOf(wall, end).with;
      return neighbors !== null && neighbors.length === 1 && neighbors[0] === otherId;
    };
    if (!pureExtension || !meetsOnly(afterFrom, from.end, target.wallId) || !meetsOnly(afterTarget, target.end, from.wallId)) {
      return { ok: false, message: "Closing this gap needs more than an isolated wall-end extension. Review the nearby elements first." };
    }
    if (!result.ok || ![from.wallId, target.wallId].every((id) => result.boundary.some((edge) => edge.elementId === id))) {
      return { ok: false, message: "That extension does not close the room around the picked point with both walls." };
    }
    const network = networkOf(model);
    const walls = [from.wallId, target.wallId];
    const changed = new Set<string>(changedIds);
    const mounted = partsHostedOnWalls(model.elements, model.elements, new Set(walls)).map((part) => part.id);
    const reviewIds = [...new Set([...mounted, ...walls.flatMap((id) => [...hostedIds(model.elements, id), ...network.dependents(id)])])]
      .filter((id) => !changed.has(id)).sort().map((id) => model.elements[id]?.id)
      .filter((id): id is ElementId => id !== undefined);
    return { ok: true, from, target, gap: measure("length", distance(from.at, to), "mm"), changedIds, reviewIds, outline: result.outline, command };
  });
}
