import { elementTypeValue } from "./elements/types";
import { openingSillMm, hostLineOf } from "./hosting/rows";
import { wallBaseAtMm } from "./placement/surface-bind";
import { elementLevel } from "./surfaces/faces";
import type { ModelState, Opening, Vec2 } from "./types";

/** Fixed keep-out dimensions used by classes that define space around an opening. Values are millimetres. */
export const OPENING_KEEP_OUT_KEYS = {
  headroom: "opening.keep_out.headroom_mm",
  backroom: "opening.keep_out.backroom_mm",
  sideroomLeft: "opening.keep_out.sideroom_left_mm",
  sideroomRight: "opening.keep_out.sideroom_right_mm",
  operatorService: "opening.keep_out.operator_service_mm",
  operatorSide: "opening.keep_out.operator_side",
} as const;

/** A fixed rectangular zone, in world plan coordinates and world elevations. */
export interface OpeningKeepOutZone {
  readonly id: "headroom" | "backroom" | "sideroom-left" | "sideroom-right" | "operator-service";
  readonly name: string;
  readonly corners: readonly [Vec2, Vec2, Vec2, Vec2];
  readonly bottomMm: number;
  readonly topMm: number;
}

function positiveValue(model: ModelState, opening: Opening, key: string): number | null {
  const value = elementTypeValue(model.elements, opening, key);
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** Resolve a typed opening's fixed keep-out zones to world coordinates. */
export function openingKeepOutZones(model: ModelState, opening: Opening): readonly OpeningKeepOutZone[] {
  if (opening.openingType !== "door") return [];
  const headroom = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.headroom);
  const backroom = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.backroom);
  const left = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.sideroomLeft);
  const right = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.sideroomRight);
  const operatorDepth = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.operatorService);

  const host = model.elements[opening.hostId];
  if (host?.kind !== "wall") return [];
  const line = hostLineOf(host, model.elements);
  if (!line) return [];
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const length = Math.hypot(dx, dy);
  if (length <= 0 || opening.width <= 0 || opening.height <= 0) return [];
  const u = { x: dx / length, y: dy / length };
  const rawSide = opening.values?.["host.side"];
  const side = rawSide === -1 ? -1 : 1;
  const n = { x: -u.y * side, y: u.x * side };
  const wallDepth = Math.max(0, line.widthMm) / 2;
  const center = opening.offset;
  const a = center - opening.width / 2;
  const b = center + opening.width / 2;
  const sill = openingSillMm(opening, model.elements);
  const hostBase = wallBaseAtMm(host, center);
  const level = elementLevel(model.elements, host);
  const bottomMm = (level?.elevationMm ?? 0) + hostBase + sill;
  const topMm = bottomMm + opening.height;
  const point = (along: number, depth: number): Vec2 => ({
    x: line.start.x + u.x * along + n.x * depth,
    y: line.start.y + u.y * along + n.y * depth,
  });
  const zone = (
    id: OpeningKeepOutZone["id"],
    name: string,
    s0: number,
    s1: number,
    d0: number,
    d1: number,
    z0: number,
    z1: number,
  ): OpeningKeepOutZone => ({
    id,
    name,
    corners: [point(s0, d0), point(s1, d0), point(s1, d1), point(s0, d1)],
    bottomMm: z0,
    topMm: z1,
  });

  const operatorSide = elementTypeValue(model.elements, opening, OPENING_KEEP_OUT_KEYS.operatorSide) === "left" ? "left" : "right";
  const zones: OpeningKeepOutZone[] = [];
  if (headroom !== null) zones.push(zone("headroom", "Headroom", a, b, wallDepth, wallDepth + (backroom ?? 600), topMm, topMm + headroom));
  if (backroom !== null) zones.push(zone("backroom", "Backroom", a, b, wallDepth, wallDepth + backroom, bottomMm, topMm));
  if (left !== null) zones.push(zone("sideroom-left", "Left sideroom", a - left, a, wallDepth, wallDepth + 600, bottomMm, topMm));
  if (right !== null) zones.push(zone("sideroom-right", "Right sideroom", b, b + right, wallDepth, wallDepth + 600, bottomMm, topMm));
  if (operatorDepth !== null) {
    const serviceStart = operatorSide === "left" ? a - operatorDepth : b;
    const serviceEnd = operatorSide === "left" ? a : b + operatorDepth;
    zones.push(zone("operator-service", "Operator service", serviceStart, serviceEnd, wallDepth, wallDepth + operatorDepth, bottomMm, topMm));
  }
  return zones;
}
