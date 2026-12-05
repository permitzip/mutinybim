import { qty, type Quantity } from "@permitzip/bim-units";
import type { ModelState } from "../types";
import { dist3 } from "./geometry";
import type { RunPoint } from "./types";

/** An authored centreline end, not a cursor position or a mesh vertex. */
export interface RunEndAnchor {
  readonly elementId: string;
  readonly end: "start" | "end";
}

type Elements = ModelState["elements"];
type Unavailable = { readonly kind: "unavailable"; readonly reason: "missing_run" | "not_run" | "missing_level" | "missing_position" | "same_anchor" };

/** Resolve the stored level-relative end in model coordinates, without a zero-elevation fallback. */
export function resolveRunEndAnchor(elements: Elements, anchor: RunEndAnchor): Unavailable | { readonly kind: "point"; readonly worldMm: RunPoint } {
  const el = elements[anchor.elementId];
  if (!el) return { kind: "unavailable", reason: "missing_run" };
  if (el.kind !== "run_segment") return { kind: "unavailable", reason: "not_run" };
  const level = elements[el.levelId];
  if (level?.kind !== "level" || !Number.isFinite(level.elevationMm)) return { kind: "unavailable", reason: "missing_level" };
  const point = anchor.end === "start" ? el.start : anchor.end === "end" ? el.end : undefined;
  if (!point) return { kind: "unavailable", reason: "missing_position" };
  const { x, y } = point;
  const z = point.z + level.elevationMm;
  if (![x, y, z].every(Number.isFinite)) return { kind: "unavailable", reason: "missing_position" };
  return { kind: "point", worldMm: { x, y, z } };
}

export type RunEndMeasurement = Unavailable | {
  readonly kind: "measured";
  readonly distance: Quantity<"length">;
  readonly inPlan: Quantity<"length">;
  readonly elevationDifference: Quantity<"length">;
};

/** Straight point-to-point distance, not routed length, body clearance or a new dimension. */
export function measureRunEnds(elements: Elements, first: RunEndAnchor, second: RunEndAnchor): RunEndMeasurement {
  const a = resolveRunEndAnchor(elements, first);
  if (a.kind === "unavailable") return a;
  const b = resolveRunEndAnchor(elements, second);
  if (b.kind === "unavailable") return b;
  if (first.elementId === second.elementId && first.end === second.end) return { kind: "unavailable", reason: "same_anchor" };
  const distance = dist3(a.worldMm, b.worldMm);
  if (!Number.isFinite(distance)) return { kind: "unavailable", reason: "missing_position" };
  return {
    kind: "measured",
    distance: qty("length", distance, "mm"),
    inPlan: qty("length", Math.hypot(a.worldMm.x - b.worldMm.x, a.worldMm.y - b.worldMm.y), "mm"),
    elevationDifference: qty("length", Math.abs(a.worldMm.z - b.worldMm.z), "mm"),
  };
}
