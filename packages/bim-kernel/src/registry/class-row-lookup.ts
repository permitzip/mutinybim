import type { PackSet } from "../packs/set";
import type { ExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import type { BimElement } from "../types";
import { recognizes } from "./recognition";
import type { ObjectClass, Registry } from "./types";

/** Finds the row that answers for a record by its class, for the points whose rows are keyed by a class id. */

interface ClassRow { readonly classId: string }
interface Table<R extends ClassRow> {
  readonly rows: ReadonlyMap<string, R>;
  /** The registry `byKind` was built under. */
  registry: Registry | null;
  /** Per element kind, the classes that recognise it and have a row (themselves or an ancestor), deepest first. */
  readonly byKind: Map<string, readonly { readonly cls: ObjectClass; readonly row: R }[]>;
}

function rowFor<R extends ClassRow>(registry: Registry, rows: ReadonlyMap<string, R>, classId: string): R | null {
  const seen = new Set<string>();
  for (let id: string | undefined = classId; id !== undefined && !seen.has(id); id = registry.getClass(id)?.parent) {
    seen.add(id);
    const row = rows.get(id);
    if (row) return row;
  }
  return null;
}

function depthOf(registry: Registry, cls: ObjectClass): number {
  let d = 0;
  for (let p = cls.parent; p !== undefined && d < 32; p = registry.getClass(p)?.parent) d++;
  return d;
}

function candidates<R extends ClassRow>(registry: Registry, table: Table<R>, kind: string): readonly { readonly cls: ObjectClass; readonly row: R }[] {
  if (table.registry !== registry) {
    table.registry = registry;
    table.byKind.clear();
  }
  const hit = table.byKind.get(kind);
  if (hit) return hit;
  const out: { cls: ObjectClass; row: R }[] = [];
  for (const cls of registry.listClasses()) {
    const kinds: readonly string[] = cls.recognize?.elementKinds ?? [];
    if (!kinds.includes(kind)) continue;
    const row = rowFor(registry, table.rows, cls.id);
    if (row) out.push({ cls, row });
  }
  out.sort((a, b) => depthOf(registry, b.cls) - depthOf(registry, a.cls));
  table.byKind.set(kind, out);
  return out;
}

/** The row for `el` under `registry` (the set in force's classes): its explicit class's, else the deepest recognised class's; null when none has one. */
export function classRowOf<R extends ClassRow>(point: ExtensionPoint<R>, el: BimElement, elements: Readonly<Record<string, BimElement>>, registry: Registry): R | null {
  const table = activePackSet().memo(`${point.id}#table`, (set: PackSet): Table<R> => ({ rows: new Map(set.items(point).map((r) => [r.classId, r] as const)), registry: null, byKind: new Map() }));
  if (table.rows.size === 0) return null;
  const explicit = "classId" in el && typeof el.classId === "string" ? rowFor(registry, table.rows, el.classId) : null;
  if (explicit) return explicit;
  for (const c of candidates(registry, table, el.kind)) if (recognizes(c.cls, el, elements)) return c.row;
  return null;
}
