/** A set of ids that remembers its changes, so going back costs only what changed since. */
export class UndoableSet extends Set<string> {
  readonly #log: { readonly id: string; readonly added: boolean }[] = [];

  /** How many changes were made so far: what `undoTo` takes. */
  get changes(): number {
    return this.#log.length;
  }

  override add(id: string): this {
    if (!this.has(id)) this.#log.push({ id, added: true });
    return super.add(id);
  }

  override delete(id: string): boolean {
    const had = super.delete(id);
    if (had) this.#log.push({ id, added: false });
    return had;
  }

  /** Puts back the ids the set held after `changes` changes. An id put back comes last. */
  undoTo(changes: number): void {
    for (const { id, added } of this.#log.splice(changes).reverse()) {
      if (added) super.delete(id);
      else super.add(id);
    }
  }
}
