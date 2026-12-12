import { linkedElementKey } from "@permitzip/bim-kernel";
import { p3, type Aabb } from "./geometry/convex";
import type { LinkedElement, LinkedModelIndex } from "./types";

function same(a: LinkedElement, b: LinkedElement): boolean {
  return a === b || (a.kind === b.kind && a.ifcClass === b.ifcClass && a.name === b.name &&
    a.storey === b.storey && a.box.every((v, i) => v === b.box[i]) &&
    a.hull?.length === b.hull?.length && (!a.hull || a.hull.every((v, i) => v === b.hull?.[i])));
}

function box(e: LinkedElement): Aabb {
  const [x, y, z, X, Y, Z] = e.box;
  return { min: p3(x, y, z), max: p3(X, Y, Z) };
}

/** Changed bodies on both sides, plus dependencies which do not have a clash box. */
export interface LinkedEdit {
  readonly boxes: readonly Aabb[];
  readonly surfaces: readonly Aabb[];
  readonly coverings: readonly Aabb[];
  readonly changedModels: ReadonlySet<string>;
  readonly storeysChanged: boolean;
  readonly ceilingAvailabilityChanged: boolean;
}

function sameStoreys(before: readonly LinkedModelIndex[], after: readonly LinkedModelIndex[]): boolean {
  const prior = new Map(before.filter(m => m.storeys.length).map(m => [m.modelId, m.storeys]));
  for (const m of after) {
    if (!m.storeys.length) continue;
    const old = prior.get(m.modelId);
    if (!old || old.length !== m.storeys.length ||
        m.storeys.some((s, i) => s.name !== old[i]?.name || s.elevationMm !== old[i]?.elevationMm)) return false;
    prior.delete(m.modelId);
  }
  return !prior.size;
}

/** Link indexes are immutable and already in host coordinates. Compare by source, never STEP number or label.
 * Null: the current finding IDs (GlobalId alone) cannot disambiguate this inventory. */
export function linkedEdit(before: readonly LinkedModelIndex[], after: readonly LinkedModelIndex[]): LinkedEdit | null {
  const boxes: Aabb[] = [], surfaces: Aabb[] = [], coverings: Aabb[] = [];
  const changedModels = new Set<string>();
  if (before === after) return { boxes, surfaces, coverings, changedModels, storeysChanged: false, ceilingAvailabilityChanged: false };
  const prior = new Map<string, { key: string; modelId: string; element: LinkedElement }>();
  const ids = new Set<string>();
  const record = (modelId: string, el: LinkedElement) => {
    changedModels.add(modelId);
    const b = box(el);
    boxes.push(b);
    if (el.kind === "roof" || el.kind === "slab" || el.kind === "space") surfaces.push(b);
    if (el.kind === "covering") coverings.push(b);
  };
  // A named host can appear or disappear even on an empty model.
  for (const m of before) changedModels.add(m.modelId);
  for (const m of after) if (!changedModels.delete(m.modelId)) changedModels.add(m.modelId);
  let hadCeiling = false, hasCeiling = false;
  for (const models of [before, after]) {
    ids.clear();
    for (const model of models) {
      const sourceId = model.linkId ?? model.modelId;
      for (const el of model.elements) {
        if (!sourceId || !el.globalId || ids.has(el.globalId)) return null;
        ids.add(el.globalId);
        const key = linkedElementKey({ sourceId, globalId: el.globalId });
        if (models === before) {
          if (el.kind === "covering") hadCeiling = true;
          prior.set(el.globalId, { key, modelId: model.modelId, element: el });
          continue;
        }
        if (el.kind === "covering") hasCeiling = true;
        const old = prior.get(el.globalId);
        // A change of source must not transfer the old finding to another link with the same GlobalId.
        if (old && old.key !== key) return null;
        prior.delete(el.globalId);
        if (old && same(old.element, el)) continue;
        if (old) record(old.modelId, old.element);
        record(model.modelId, el);
      }
    }
  }
  for (const old of prior.values()) record(old.modelId, old.element);
  return { boxes, surfaces, coverings, changedModels, storeysChanged: !sameStoreys(before, after), ceilingAvailabilityChanged: hadCeiling !== hasCeiling };
}
