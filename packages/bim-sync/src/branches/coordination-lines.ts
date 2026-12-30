// SPDX-License-Identifier: Apache-2.0
import {
  acceptedFromLines,
  branchAcceptsEdits,
  handoffWaits,
  MAIN_LINE_ID,
  partialModel,
  watchedTypeIds,
  watchOf,
  type CoordinationDependency,
  type CoordinationState,
  type LineReading,
  type Watch,
  type WatchedModel,
  type WatchedValues,
} from "@permitzip/bim-kernel";
import type { HistoryReader } from "./history";
import type { BranchRegistry } from "./registry";
import type { LineageRow } from "../lineages/rights";
import type { LineageStore } from "../lineages/service";

/**
 * Reads the few elements coordination watches from the branches that could
 * disagree about them (#2793). A branch with no edits of its own, or one
 * reviewed at its current revision, isn't read at all; the rest are read by
 * element id, so a large building or many open branches stay cheap.
 */

/** Branches read at once. */
const READS_AT_ONCE = 8;

export interface BoardLine {
  readonly id: string;
  readonly name: string;
  /** The branch it started from. Null: Main. */
  readonly parent: string | null;
  /** The parent's revision it started from. */
  readonly start: number;
  readonly state: "open" | "merged" | "closed";
}

/** What a coordination host reads other branches with. */
export interface LineReads {
  /** The history of Main ("main") or a branch. Null: it can't be opened. */
  readonly lineHistory: (lineId: string) => Promise<HistoryReader | null>;
  /** The latest saved revision of Main and every open branch, opened or not. */
  readonly lineRevisions: () => Promise<ReadonlyMap<string, number>>;
}

export async function boardLines(registry: BranchRegistry & Partial<Pick<LineageStore, "rows">>, baseModelId: string): Promise<ReadonlyMap<string, BoardLine>> {
  const out = new Map<string, BoardLine>([[MAIN_LINE_ID, { id: MAIN_LINE_ID, name: "Main", parent: null, start: 0, state: "open" }]]);
  const rows: readonly LineageRow[] = registry.rows ? await registry.rows(baseModelId) : [];
  const root = rows.find((row) => row.lineage.parent === null)?.lineage.id;
  const parents = new Map(rows.map((row) => [row.lineage.id, row.lineage.parent] as const));
  for (const ref of await registry.list(baseModelId)) {
    const parent = parents.get(ref.branchId);
    const parentId = parent?.lineageId ?? ref.parentBranchId ?? MAIN_LINE_ID;
    out.set(ref.branchId, {
      id: ref.branchId,
      name: ref.name,
      parent: parentId === root ? MAIN_LINE_ID : parentId,
      start: parent?.revision ?? ref.baseRevision,
      state: branchAcceptsEdits(ref.state) ? "open" : ref.state === "merged" ? "merged" : "closed",
    });
  }
  return out;
}

export const closedLinesOf = (lines: ReadonlyMap<string, BoardLine>): ReadonlySet<string> => new Set([...lines.values()].filter((line) => line.state !== "open").map((line) => line.id));

/** The open branch that has this one's work now: itself, or where it merged. Undefined: it closed without merging. */
export function lineNow(lines: ReadonlyMap<string, BoardLine>, id: string): string | undefined {
  let line = lines.get(id);
  for (let steps = 0; line && steps <= lines.size; steps += 1) {
    if (line.state === "open") return line.id;
    if (line.state !== "merged" || line.parent === null) return undefined;
    line = lines.get(line.parent);
  }
  return undefined;
}

export function mergedIntoOf(lines: ReadonlyMap<string, BoardLine>): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const line of lines.values()) {
    if (line.state !== "merged") continue;
    const now = lineNow(lines, line.id);
    if (now !== undefined) out.set(line.id, now);
  }
  return out;
}

/** The branches above `id`, nearest first, each with its revision when `id`'s line left it. */
export function linesAbove(lines: ReadonlyMap<string, BoardLine>, id: string): readonly { readonly line: string; readonly revision: number }[] {
  const out: { line: string; revision: number }[] = [];
  let line = lines.get(id);
  while (line && line.parent !== null && out.length <= lines.size) {
    out.push({ line: line.parent, revision: line.start });
    line = lines.get(line.parent);
  }
  return out;
}

/**
 * Where a question should be answered: the branch that asked it, not the copies
 * that started from it. A branch the caller can answer on comes before one they
 * can't, their own line's before others, and open before answered.
 */
export function questionHomes(lines: ReadonlyMap<string, BoardLine>, holds: ReadonlyMap<string, { readonly open: boolean; readonly canAnswer: boolean }>, here: string): readonly string[] {
  const held = [...lines.keys()].filter((id) => holds.has(id));
  const usable = held.filter((id) => holds.get(id)?.canAnswer);
  const from = new Set(usable.length > 0 ? usable : held);
  const roots = [...from].filter((id) => !linesAbove(lines, id).some((above) => from.has(above.line)));
  const mine = new Set([here, ...linesAbove(lines, here).map((above) => above.line)]);
  return [(id: string) => mine.has(id), (id: string) => holds.get(id)?.open === true].reduce((left, keep) => (left.some(keep) ? left.filter(keep) : left), roots);
}

/** The given elements at one revision, with the part types they use. */
async function readModel(history: HistoryReader, revision: number, ids: readonly string[]): Promise<WatchedModel> {
  const elements = await history.elementsAt(revision, ids);
  const types = watchedTypeIds(elements, ids).filter((id) => !(id in elements));
  return partialModel(types.length > 0 ? { ...elements, ...(await history.elementsAt(revision, types)) } : elements);
}

/** Whether a review looked at everything watched now, not only what was watched then. */
function covers(reviewed: WatchedValues, watch: Watch): boolean {
  return watch.ids.every((id) => {
    const bag = reviewed[id];
    return bag === null || (bag !== undefined && (watch.fields ?? []).every((field) => field in bag));
  });
}

export class LineReader {
  constructor(
    private readonly reads: LineReads,
    private readonly lines: ReadonlyMap<string, BoardLine>,
    private readonly canRead: (lineId: string) => boolean,
  ) {}

  /**
   * Where a branch's own changes start. A branch above it that closed, or that
   * this reader can't open, can't report its own changes, so they count as
   * this branch's.
   */
  private originOf(id: string): BoardLine | undefined {
    let line = this.lines.get(id);
    while (line && line.parent !== null && line.parent !== MAIN_LINE_ID) {
      const parent = this.lines.get(line.parent);
      if (!parent || (parent.state === "open" && this.canRead(parent.id))) break;
      // A parent that merged has its changes reported by the branch its work went to.
      const went = parent.state === "merged" ? lineNow(this.lines, parent.id) : undefined;
      if (went !== undefined && this.canRead(went)) break;
      line = parent;
    }
    return line;
  }

  /** One branch's elements now, and as it started unless it is Main. Null: it can't be read. */
  async read(id: string, ids: readonly string[]): Promise<LineReading | null> {
    try {
      const history = await this.reads.lineHistory(id);
      const line = this.lines.get(id);
      if (!history || !line) return null;
      const revision = await history.headRevision();
      const live = await readModel(history, revision, ids);
      const origin = this.originOf(id);
      if (!origin || origin.parent === null) return { revision, start: line.start, ids, live };
      const from = origin.id === id ? history : await this.reads.lineHistory(origin.id);
      if (!from) return null;
      return { revision, start: line.start, ids, live, started: await readModel(from, origin.start, ids) };
    } catch (err: unknown) {
      console.error("[bim-sync] reading a branch for coordination failed", { lineId: id, err });
      return null;
    }
  }

  /** What an open, readable branch above `viewer` showed when `viewer`'s line left it. */
  async startsAbove(viewer: string, ids: readonly string[]): Promise<ReadonlyMap<string, WatchedModel>> {
    const out = new Map<string, WatchedModel>();
    for (const { line, revision } of linesAbove(this.lines, viewer)) {
      if (this.lines.get(line)?.state !== "open" || !this.canRead(line)) continue;
      const history = await this.reads.lineHistory(line);
      if (!history) throw new Error(`The history of ${line} can't be opened`);
      out.set(line, await readModel(history, revision, ids));
    }
    return out;
  }

  private async readAll(wanted: ReadonlyMap<string, ReadonlySet<string>>): Promise<ReadonlyMap<string, LineReading | null>> {
    const out = new Map<string, LineReading | null>();
    const queue = [...wanted];
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) out.set(next[0], await this.read(next[0], [...next[1]]));
    };
    await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, queue.length) }, work));
    return out;
  }

  private open(viewer: string): string[] {
    return [...this.lines.values()].filter((line) => line.id !== viewer && line.state === "open" && this.canRead(line.id)).map((line) => line.id);
  }

  /** Reads every branch a dependency on `viewer` could be out of step with, and no other. Branches merged into `viewer` are read when `ownMoved`. */
  async readFor(viewer: string, state: CoordinationState, ownMoved: (dep: CoordinationDependency, watch: Watch) => boolean, revisions: ReadonlyMap<string, number> | null): Promise<ReadonlyMap<string, LineReading | null>> {
    const wanted = new Map<string, Set<string>>();
    const want = (line: string, ids: readonly string[]) => {
      const all = wanted.get(line) ?? new Set<string>();
      for (const id of ids) all.add(id);
      wanted.set(line, all);
    };
    const mergedHere = [...mergedIntoOf(this.lines)].filter(([line, now]) => now === viewer && this.canRead(line)).map(([line]) => line);
    for (const dep of state.dependencies) {
      const watch = dep.line === viewer ? watchOf(dep) : null;
      if (!watch) continue;
      const target = dep.targetLine && dep.targetLine !== "any" && dep.targetLine !== viewer ? dep.targetLine : undefined;
      const now = target ? lineNow(this.lines, target) : undefined;
      const from = new Set([...acceptedFromLines(dep)].map((line) => lineNow(this.lines, line)));
      const waiting = new Set(state.events.filter((ev) => handoffWaits(ev, dep)).map((ev) => lineNow(this.lines, ev.sourceLine)));
      for (const id of target ? (now ? [now] : []) : this.open(viewer)) {
        if (id === viewer || !this.canRead(id)) continue;
        const line = this.lines.get(id);
        const revision = revisions?.get(id);
        if (!waiting.has(id) && line && revision !== undefined) {
          const seen = dep.reviewedLines?.[id];
          if (seen && seen.revision === revision && seen.start === line.start && covers(seen.values, watch)) continue;
          const untouched = id !== MAIN_LINE_ID && revision === line.start && this.originOf(id) === line;
          if (untouched && !target && !from.has(id)) continue;
        }
        want(id, watch.ids);
      }
      if (mergedHere.length > 0 && ownMoved(dep, watch)) for (const id of mergedHere) want(id, watch.ids);
    }
    return this.readAll(wanted);
  }

  /** The first open branch, Main before the rest, that has each of these elements. */
  async find(viewer: string, ids: readonly string[], revisions: ReadonlyMap<string, number> | null): Promise<ReadonlyMap<string, { readonly line: string; readonly reading: LineReading }>> {
    const found = new Map<string, { line: string; reading: LineReading }>();
    const candidates = this.open(viewer).filter((id) => id === MAIN_LINE_ID || revisions?.get(id) !== this.lines.get(id)?.start);
    const readings = await this.readAll(new Map(candidates.map((id) => [id, new Set(ids)])));
    for (const line of candidates) {
      const reading = readings.get(line);
      if (!reading) continue;
      for (const id of ids) if (!found.has(id) && reading.live.elements[id]) found.set(id, { line, reading });
    }
    return found;
  }
}

/** Branches with saved edits whose updates haven't reached the board, so its feed may be behind for them. */
export function unsharedLines(state: CoordinationState, lines: ReadonlyMap<string, BoardLine>, revisions: ReadonlyMap<string, number> | null): ReadonlySet<string> {
  const out = new Set<string>();
  if (!state.publishedRevisions) return out;
  for (const [id, revision] of revisions ?? []) {
    const line = lines.get(id);
    if (line && revision > (state.publishedRevisions[id] ?? (id === MAIN_LINE_ID ? revision : line.start))) out.add(id);
  }
  return out;
}

