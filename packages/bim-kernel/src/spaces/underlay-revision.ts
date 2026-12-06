import type { RunPoint } from "../routing/types";
import type { ModelState } from "../types";
import { model3dToUnderlayPlane, underlayWorldGeometry, type ResolvedUnderlayFrame } from "./underlay-plane";

interface LineworkRow {
  readonly layer: string;
  readonly startMm: RunPoint;
  readonly endMm: RunPoint;
  readonly count: number;
}

interface LineworkBasis {
  readonly underlayId: string;
  readonly version: number;
  readonly sourceName: string;
  readonly sourceFormat: "dwg" | "dxf" | "pdf";
  readonly page?: number;
}

export interface UnderlayLineworkComparison {
  readonly modelId: string;
  readonly modelRevision: number;
  readonly before: LineworkBasis;
  readonly after: LineworkBasis;
  readonly gridMm: number;
  readonly unchanged: number;
  readonly addedCount: number;
  readonly removedCount: number;
  readonly added: readonly LineworkRow[];
  readonly removed: readonly LineworkRow[];
  readonly truncated: boolean;
  /** Does not certify original bytes, annotations, entity identity or external files. */
  readonly scope: "stored_segments_only";
}

type PointKey = readonly [number, number, number];

function snap(p: RunPoint, gridMm: number): PointKey {
  const point: PointKey = [Math.round(p.x / gridMm), Math.round(p.y / gridMm), Math.round(p.z / gridMm)];
  if (!point.every(Number.isSafeInteger)) throw new Error("The comparison grid is too fine for this drawing's coordinates. Choose a larger grid.");
  return [point[0] || 0, point[1] || 0, point[2] || 0];
}

function pointOrder(a: PointKey, b: PointKey): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function toMm(p: PointKey, gridMm: number): RunPoint {
  return { x: p[0] * gridMm, y: p[1] * gridMm, z: p[2] * gridMm };
}

function readUnderlay(model: Pick<ModelState, "elements">, id: string) {
  const underlay = model.elements[id];
  if (!underlay || underlay.kind !== "drawing_underlay" || !underlay.vectors || underlay.source.format === "image") {
    throw new Error(`Underlay "${id}" has no stored CAD or PDF vectors. Choose a linked vector drawing.`);
  }
  const levelId = !underlay.placement ? underlay.levelId : underlay.placement.kind === "level" ? underlay.placement.levelId : undefined;
  if (levelId && model.elements[levelId]?.kind !== "level") throw new Error(`Underlay "${id}" needs its host level in the comparison. Read the levels or choose another drawing.`);
  // Compare saved linework, not presentation choices. Nothing here changes the underlay.
  const geometry = underlayWorldGeometry(model.elements, {
    ...underlay,
    hidden: false,
    hiddenLayers: [],
    vectors: { ...underlay.vectors, layers: underlay.vectors.layers.map((layer) => ({ ...layer, visible: true })) },
  });
  if (!geometry) throw new Error(`Underlay "${id}" has no usable placement. Set and check its scale and host plane first.`);
  const basis: LineworkBasis = {
    underlayId: id,
    version: underlay.version,
    sourceName: underlay.source.name,
    sourceFormat: underlay.source.format,
    ...(underlay.source.page !== undefined ? { page: underlay.source.page } : {}),
  };
  return { geometry, basis };
}

function samePlane(a: ResolvedUnderlayFrame, b: ResolvedUnderlayFrame): boolean {
  const dot = a.normal.x * b.normal.x + a.normal.y * b.normal.y + a.normal.z * b.normal.z;
  // Negated normals describe the same plane. Test perpendicular separation
  // independently of the caller's coordinate grouping grid.
  return Math.abs(Math.abs(dot) - 1) < 1e-10 && Math.abs(model3dToUnderlayPlane(a, b.origin).d) < 1e-4;
}

/** Evidence-only segment comparison. Edges have no native source identity, so a move is a removal plus an addition. */
export function compareUnderlayLinework(
  model: Pick<ModelState, "modelId" | "revision" | "elements">,
  beforeId: string,
  afterId: string,
  gridMm: number,
  limit = 30,
): UnderlayLineworkComparison {
  if (beforeId === afterId) throw new Error("Choose two different drawings to compare.");
  if (!Number.isFinite(gridMm) || gridMm <= 0) throw new Error("Choose a positive comparison grid.");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Choose a result limit from 1 to 100.");
  const before = readUnderlay(model, beforeId);
  const after = readUnderlay(model, afterId);
  if (!samePlane(before.geometry.frame, after.geometry.frame)) {
    throw new Error("The drawings sit on different planes. Place them in the same model plane and check alignment before comparing.");
  }
  function group(geometry: typeof before.geometry): Map<string, LineworkRow> {
    const groups = new Map<string, LineworkRow>();
    for (const segment of geometry.segments) {
      const a = snap(segment.a, gridMm);
      const b = snap(segment.b, gridMm);
      const [start, end] = pointOrder(a, b) <= 0 ? [a, b] : [b, a];
      const key = JSON.stringify([segment.layer, start, end]);
      const row = groups.get(key);
      groups.set(key, row
        ? { ...row, count: row.count + 1 }
        : { layer: segment.layer, startMm: toMm(start, gridMm), endMm: toMm(end, gridMm), count: 1 });
    }
    return groups;
  }
  const old = group(before.geometry);
  const next = group(after.geometry);
  const keys = [...new Set([...old.keys(), ...next.keys()])].sort();
  const added: LineworkRow[] = [];
  const removed: LineworkRow[] = [];
  let unchanged = 0, addedCount = 0, removedCount = 0, truncated = false;
  for (const key of keys) {
    const a = old.get(key), b = next.get(key);
    const prior = a?.count ?? 0, current = b?.count ?? 0;
    unchanged += Math.min(prior, current);
    if (b && current > prior) {
      addedCount += current - prior;
      if (added.length < limit) added.push({ ...b, count: current - prior });
      else truncated = true;
    }
    if (a && prior > current) {
      removedCount += prior - current;
      if (removed.length < limit) removed.push({ ...a, count: prior - current });
      else truncated = true;
    }
  }
  return {
    modelId: model.modelId, modelRevision: model.revision,
    before: before.basis, after: after.basis, gridMm,
    unchanged, addedCount, removedCount, added, removed, truncated,
    scope: "stored_segments_only",
  };
}
