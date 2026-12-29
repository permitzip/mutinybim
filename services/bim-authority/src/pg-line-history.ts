// SPDX-License-Identifier: Apache-2.0
import { branchModelId, ForkHistoryError, MAIN_LINE_ID, type BimElement, type Changeset } from "@permitzip/bim-kernel";
import { storeHistory, type HistoryReader, type HistorySource, type LineReads } from "@permitzip/bim-sync";
import type { Sql } from "./pg-store";

/** A model served by this process: its head may be ahead of what is saved. */
export type LiveModel = (modelId: string) => HistorySource | undefined;

interface ChangeRow {
  readonly revision: string;
  readonly recorded: boolean;
  /** What this edit replaced, for the elements asked for. */
  readonly before: Readonly<Record<string, BimElement | null>> | null;
  readonly after: Readonly<Record<string, BimElement>> | null;
}

interface ModelLink {
  readonly revision: number;
  /** Null on Main. */
  readonly parent: { readonly modelId: string; readonly revision: number } | null;
}

/** Main's past never changes, so what an element was at a past revision is read once. */
const PAST_KEPT = 5_000;

/**
 * Reads a few elements of Main or any branch by id (#2793), without opening
 * the model or loading the building. An element's value at a revision is what
 * the first later change replaced; with no later change it is the last value
 * written before it, or the parent's at the branch's start.
 */
export class PgLineReads implements LineReads {
  private readonly past = new Map<string, BimElement | null>();

  constructor(
    private readonly sql: Sql,
    private readonly baseModelId: string,
    private readonly live: LiveModel,
    /** The model id of the branch (or Main) a branch came from. */
    private readonly parentOf: (modelId: string) => Promise<string>,
  ) {}

  private modelIdOf(lineId: string): string {
    return lineId === MAIN_LINE_ID ? this.baseModelId : branchModelId(this.baseModelId, lineId);
  }

  async lineRevisions(): Promise<ReadonlyMap<string, number>> {
    const rows = await this.sql<{ id: string; revision: string }[]>`
      select id, revision::text from bim.models
      where id = ${this.baseModelId} or (base_model_id = ${this.baseModelId} and branch_state in ('open', 'merge_proposed'))`;
    const out = new Map<string, number>();
    for (const row of rows) {
      const line = row.id === this.baseModelId ? MAIN_LINE_ID : row.id.slice(this.baseModelId.length + 1);
      const head = await this.live(row.id)?.head();
      out.set(line, Math.max(Number(row.revision), head?.revision ?? 0));
    }
    return out;
  }

  async lineHistory(lineId: string): Promise<HistoryReader | null> {
    const modelId = this.modelIdOf(lineId);
    if (!(await this.link(modelId))) return null;
    return {
      headRevision: async () => {
        const live = this.live(modelId);
        if (live) return (await live.head()).revision;
        const link = await this.link(modelId);
        if (!link) throw new ForkHistoryError("This branch is no longer here.");
        return link.revision;
      },
      elementsAt: async (revision, ids) => Object.fromEntries(await this.elementsAt(modelId, revision, ids)),
      changesBetween: async (from, to) => {
        const rows = await this.sql<{ body: Changeset }[]>`select body from bim.changesets where model_id = ${modelId} and revision > ${from} and revision <= ${to} order by revision`;
        return rows.map((row) => row.body);
      },
    };
  }

  private async link(modelId: string): Promise<ModelLink | null> {
    const [row] = await this.sql<{ revision: string; base_revision: string | null }[]>`select revision::text, base_revision::text from bim.models where id = ${modelId}`;
    if (!row) return null;
    return { revision: Number(row.revision), parent: row.base_revision === null ? null : { modelId: await this.parentOf(modelId), revision: Number(row.base_revision) } };
  }

  private async elementsAt(modelId: string, revision: number, ids: readonly string[]): Promise<ReadonlyMap<string, BimElement | null>> {
    if (ids.length === 0) return new Map();
    const served = this.live(modelId);
    const head = await served?.head();
    if (head?.revision === revision) return new Map(ids.map((id) => [id, head.elements[id] ?? null]));
    const link = await this.link(modelId);
    if (!link) throw new ForkHistoryError("This branch is no longer here.");
    if (served && head && revision > link.revision) return new Map(Object.entries(await storeHistory(served).elementsAt(revision, ids)));
    if (revision > link.revision) throw new ForkHistoryError(`Version ${revision} is newer than this model.`);
    if (link.parent && revision < link.parent.revision) return this.elementsAt(link.parent.modelId, revision, ids);

    const key = (id: string) => `${revision}\n${id}`;
    const settled = !link.parent && revision < link.revision;
    const out = new Map<string, BimElement | null>();
    if (settled) {
      for (const id of ids) {
        const known = this.past.get(key(id));
        if (known !== undefined) out.set(id, known);
      }
    }
    const wanted = ids.filter((id) => !out.has(id));
    if (wanted.length === 0) return out;
    const from = link.parent ? link.parent.revision : revision;
    const { changes, current } = await this.sql.begin("isolation level repeatable read read only", async (tx) => ({
      changes: from === link.revision ? [] : await tx<ChangeRow[]>`
        select c.revision::text,
          c.before is not null as recorded,
          (select jsonb_object_agg(id, c.before->id) from unnest(${tx.array([...wanted])}::text[]) id where c.before ? id) as before,
          case when c.before ?| ${tx.array([...wanted])}::text[] then
            (select jsonb_object_agg(e->>'id', e) from jsonb_array_elements(c.elements) e where e->>'id' = any(${tx.array([...wanted])}::text[]))
          end as after
        from (
          select revision, body->'before' as before, body->'elements' as elements
          from bim.changesets where model_id = ${modelId} and revision > ${from} and revision <= ${link.revision} offset 0
        ) c order by c.revision`,
      current: link.parent ? [] : await tx<{ element_id: string; body: BimElement }[]>`
        select element_id, body from bim.elements where model_id = ${modelId} and element_id = any(${tx.array([...wanted])}::text[])`,
    }));
    if (changes.length !== link.revision - from) throw new ForkHistoryError(`The history back to version ${from} is no longer kept.`);
    // A branch's own edits all count; on Main only what came after the revision asked for does.
    if (changes.some((change) => !change.recorded)) throw new ForkHistoryError("An edit saved by an older release didn't record what it replaced.");
    const rows = new Map(current.map((row) => [row.element_id, row.body]));
    const inherited: string[] = [];
    for (const id of wanted) {
      const later = changes.find((change) => Number(change.revision) > revision && change.before && id in change.before);
      const last = changes.filter((change) => Number(change.revision) <= revision && change.before && id in change.before).at(-1);
      if (later) out.set(id, later.before?.[id] ?? null);
      else if (last) out.set(id, last.after?.[id] ?? null);
      else if (link.parent) inherited.push(id);
      else out.set(id, rows.get(id) ?? null);
    }
    if (settled) {
      if (this.past.size > PAST_KEPT) this.past.clear();
      for (const id of wanted) this.past.set(key(id), out.get(id) ?? null);
    }
    if (link.parent && inherited.length > 0) for (const [id, element] of await this.elementsAt(link.parent.modelId, link.parent.revision, inherited)) out.set(id, element);
    return out;
  }
}
