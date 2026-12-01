import { fingerprint } from "@permitzip/bim-calc";
import { elementKeys, recordsOfKinds, type BimElement, type ExecuteOk, type ModelState } from "@permitzip/bim-kernel";

const ELEMENT_BUCKETS = 1024;

interface ElementBucket {
  readonly ids: Set<string>;
  key: string | undefined;
}

/**
 * The content a calc reads, independent of how the script reached this state.
 * The first calc in a scope indexes its records. Later edits invalidate only
 * the buckets they touch, and repeated calcs on the same state reuse the key.
 */
export class CalcModelKey {
  private readonly kinds: ReadonlySet<string> | undefined;
  private readonly buckets = new Map<number, ElementBucket>();
  private connectionKey: string | undefined;
  private key: string | undefined;

  constructor(model: ModelState, kinds: readonly string[] | undefined) {
    this.kinds = kinds && new Set(kinds);
    const ids = this.kinds ? recordsOfKinds(model.elements, [...this.kinds]).map((element) => element.id) : elementKeys(model.elements);
    for (const id of ids) this.write(id, true);
  }

  private includes(element: BimElement | undefined): element is BimElement {
    return element !== undefined && (this.kinds === undefined || this.kinds.has(element.kind));
  }

  private write(id: string, included: boolean): void {
    // The bucket selector distributes IDs. The canonical fingerprint happens
    // separately on each bucket's contents.
    let hash = 0x811c9dc5;
    for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
    const index = hash & (ELEMENT_BUCKETS - 1);
    let bucket = this.buckets.get(index);
    if (included) {
      if (!bucket) {
        bucket = { ids: new Set(), key: undefined };
        this.buckets.set(index, bucket);
      }
      bucket.ids.add(id);
    } else if (bucket) {
      bucket.ids.delete(id);
      if (bucket.ids.size === 0) this.buckets.delete(index);
    }
    if (bucket) bucket.key = undefined;
    this.key = undefined;
  }

  advance(previous: ModelState, edit: ExecuteOk): void {
    const next = edit.model;
    if (previous.settings !== next.settings) this.key = undefined;
    // Preserve connection order. Ordinary edits share the same array.
    if (previous.connections !== next.connections) {
      this.connectionKey = undefined;
      this.key = undefined;
    }
    for (const ids of [edit.changedIds, edit.removedIds]) {
      for (const id of ids) {
        const before = previous.elements[id];
        const after = next.elements[id];
        if (before === after) continue;
        const wasRead = this.includes(before);
        const isRead = this.includes(after);
        if (wasRead || isRead) this.write(id, isRead);
        // A kind-scoped calc sees only the connections between its records.
        if (this.kinds && wasRead !== isRead) this.connectionKey = undefined;
      }
    }
  }

  current(model: ModelState): string {
    if (this.key !== undefined) return this.key;
    this.connectionKey ??= fingerprint(
      this.kinds ? model.connections.filter((edge) => this.includes(model.elements[edge.a.elementId]) && this.includes(model.elements[edge.b.elementId])) : model.connections,
    );
    const elements: Record<number, string> = {};
    for (const [index, bucket] of this.buckets) {
      bucket.key ??= fingerprint(Object.fromEntries([...bucket.ids].map((id) => [id, model.elements[id]])));
      elements[index] = bucket.key;
    }
    return (this.key = fingerprint({ elements, connections: this.connectionKey, settings: model.settings }));
  }
}
