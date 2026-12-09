/** Test helpers: build made-up door models through real commands inside the openings pack set. */
import { PackSet, withPackSet } from "@permitzip/bim-pack";
import { catalogElementId, commandSchema, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type BimElement, type CatalogEntryType, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { OPENINGS_PACK } from "../../src";

export function openingsSet(): PackSet {
  return PackSet.create([OPENINGS_PACK]);
}

export function emptyModel(modelId: string): ModelState {
  return { modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

/** Parse and run raw commands inside the set; throws on the first refusal. */
export function apply(set: PackSet, model: ModelState, raws: readonly unknown[]): ModelState {
  return withPackSet(set, () =>
    withUpgradePolicy(
      () => true,
      () =>
        raws.reduce<ModelState>((m, raw) => {
          const cmd = commandSchema.parse(raw);
          const res = executeCommand(m, cmd);
          if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code}: ${res.error.message}`);
          return { ...res.model, revision: (m.revision + 1) as Revision };
        }, model),
    ),
  );
}

/** Run one raw command and return the refusal message, or null when it ran. */
export function refusal(set: PackSet, model: ModelState, raw: unknown): string | null {
  return withPackSet(set, () =>
    withUpgradePolicy(
      () => true,
      () => {
        const parsed = commandSchema.safeParse(raw);
        if (!parsed.success) return parsed.error.message;
        const res = executeCommand(model, parsed.data);
        return res.ok ? null : `${res.error.code}: ${res.error.message}`;
      },
    ),
  );
}

export const level = { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as const;

export function wall(id: string, index: number, extra: { values?: Record<string, unknown>; typeId?: string } = {}): Record<string, unknown> {
  const y = index * 4000;
  return { type: "create_element", elementId: id, kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y }, end: { x: 3000, y } }, ...extra };
}

export function door(id: string, hostId: string, values: Record<string, unknown> = {}, widthMm = 900): Record<string, unknown> {
  return { type: "create_hosted", elementId: id, kind: "opening", openingType: "door", mark: id, hostId, s: 1500, side: 1, size: { widthMm, heightMm: 2100 }, values };
}

export interface SetFields {
  readonly name?: string;
  readonly closingDevice?: string;
  readonly latching?: string;
  readonly holdOpen?: string;
  readonly pairHardware?: string;
  readonly handed?: string;
  /** OP-6: left out of the entry when undefined, as a set saved before OP-6 would be. */
  readonly electrifiedLock?: string;
  readonly egressSide?: string;
  /** Batch 7: left out of the entry when undefined. */
  readonly mechanicalLock?: string;
  /** Batch 9: left out of the entry when undefined. */
  readonly closingLeaves?: string;
  /** Batch 12: the passive restraints on the egress side besides the latch; left out when undefined. */
  readonly egressRestraints?: unknown;
}

export function saveSet(id: string, f: SetFields = {}, replaces?: string): Record<string, unknown> {
  return {
    type: "save_catalog_entry",
    entry: { type: "openings.hardware_set", id, name: f.name ?? `Set ${id}`, closingDevice: f.closingDevice ?? "closer", latching: f.latching ?? "positive_latch", holdOpen: f.holdOpen ?? "none", pairHardware: f.pairHardware ?? "none", handed: f.handed ?? "non_handed",
      ...(f.electrifiedLock === undefined ? {} : { electrifiedLock: f.electrifiedLock }),
      ...(f.egressSide === undefined ? {} : { egressSide: f.egressSide }),
      ...(f.mechanicalLock === undefined ? {} : { mechanicalLock: f.mechanicalLock }),
      ...(f.closingLeaves === undefined ? {} : { closingLeaves: f.closingLeaves }),
      ...(f.egressRestraints === undefined ? {} : { egressRestraints: f.egressRestraints }),
    },
    ...(replaces ? { replaces } : {}),
  };
}

export function setValues(ids: readonly string[], values: Record<string, unknown>): Record<string, unknown> {
  return { type: "set_element_values", elementIds: ids, values };
}

/** A copy of the model with one element replaced by hand (for stored states no command writes). */
export function withElement(model: ModelState, el: BimElement): ModelState {
  return { ...model, elements: { ...model.elements, [el.id]: el } };
}

/** Batch 13: the element id a saved record of `type` named `id` gets (the kernel needs the pack loaded to say). */
export function recordIdOf(type: CatalogEntryType, id: string): string {
  return withPackSet(openingsSet(), () => catalogElementId(type, id));
}
