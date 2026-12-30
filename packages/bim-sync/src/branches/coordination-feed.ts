// SPDX-License-Identifier: Apache-2.0
import {
  appendCoordinationEvents,
  applyChangeset,
  COORDINATION_MAX_EVENTS,
  diffElementsForCoordination,
  ForkHistoryError,
  forkState,
  markCoordinationShared,
  parseAgentSubject,
  type Changeset,
  type CoordinationActor,
  type CoordinationChangeEvent,
  type CoordinationState,
  type ModelState,
} from "@permitzip/bim-kernel";
import { agentOnBehalfOf } from "../agent-principal";
import { boardLines, lineNow } from "./coordination-lines";
import type { BranchRegistry } from "./registry";

/**
 * Shares each branch's saved edits with the coordination board's feed (#2793).
 *
 * The board keeps the last revision shared from every branch, and the saved
 * history is the queue: whatever comes after that revision is shared next. So
 * a failed write, a crash or a restart only makes an update late. Dependency
 * status never waits for it; that compares values (`coordination-review.ts`).
 */

const FIRST_RETRY_MS = 150;
const LAST_RETRY_MS = 30_000;

export interface CoordinationFeedOptions {
  readonly registry: BranchRegistry;
  readonly baseModelId: string;
  /** "main" or a branch id. */
  readonly line: string;
  readonly lineName: () => string;
  /** The revision the branch started from now (0 on Main). */
  readonly startRevision: () => number;
  readonly head: () => Promise<ModelState>;
  readonly changesSince: (revision: number) => Promise<readonly Changeset[]>;
  /** The latest saved revision of every open line, for a board that starts now. */
  readonly lineRevisions: () => Promise<ReadonlyMap<string, number>>;
  /** The model as it was opened. */
  readonly opened: ModelState;
  readonly onShared?: (latestSeq: number) => void;
  readonly logPrefix: string;
}

export interface CoordinationFeed {
  /** Everything up to `revision` is saved. */
  onDurable(revision: number): void;
  /** The branch was rebased: `head` replaces its history under new revision numbers. */
  onRebased(head: ModelState): void;
  /** Saved edits are still waiting to be shared. */
  hasPending(): boolean;
  /** Resolves when the current attempt is over. */
  settled(): Promise<void>;
  /** No more attempts: the model is no longer served here. */
  stop(): void;
}

function actorOf(changeset: Changeset): CoordinationActor {
  const { actor } = changeset;
  const agent = actor.kind === "agent" ? parseAgentSubject(actor.id) : null;
  return {
    personId: agent?.personSubject ?? agentOnBehalfOf(actor.id) ?? actor.id,
    ...(actor.kind === "human" ? { personName: actor.name } : {}),
    kind: actor.kind,
    ...(actor.kind === "agent" ? { agentId: agent?.runId || actor.id || actor.name.trim() } : {}),
    name: actor.name,
  };
}

/** What other branches watch or are working on, listed ahead of the rest when an edit changes a lot at once. */
function watchedElsewhere(board: CoordinationState, line: string, changedIds: readonly string[], after: ModelState): { readonly watchedElementIds?: ReadonlySet<string>; readonly watchedFields?: ReadonlySet<string> } {
  const ids = new Set<string>();
  const fields = new Set<string>();
  for (const dep of board.dependencies) {
    if (dep.line === line) continue;
    for (const id of [...(dep.elementIds ?? []), ...(dep.derivedElementIds ?? []), ...(dep.questionId ? [dep.questionId] : [])]) ids.add(id);
    for (const field of dep.fields ?? []) {
      const name = field.toLowerCase();
      fields.add(name);
      if (name.includes(".")) fields.add(name.slice(name.indexOf(".") + 1));
    }
  }
  const claims = board.claims.filter((claim) => claim.line !== line && claim.status !== "done");
  for (const claim of claims) for (const id of claim.scope.elementIds ?? []) ids.add(id);
  if (claims.length > 0) for (const id of changedIds) if (after.elements[id]?.kind === "part_type") ids.add(id);
  return { ...(ids.size > 0 ? { watchedElementIds: ids } : {}), ...(fields.size > 0 ? { watchedFields: fields } : {}) };
}

type NewEvent = Omit<CoordinationChangeEvent, "seq">;

function updatesFrom(board: CoordinationState, opts: Pick<CoordinationFeedOptions, "line" | "lineName">, before: ModelState, after: ModelState, changeset: Changeset): readonly NewEvent[] {
  const changedIds = changeset.elements.map((element) => String(element.id));
  const removedIds = (changeset.removedIds ?? []).map(String);
  if (changedIds.length === 0 && removedIds.length === 0) return [];
  return diffElementsForCoordination({
    before,
    after,
    changedIds,
    removedIds,
    sourceLine: opts.line,
    sourceBranchName: opts.lineName(),
    sourceRevision: changeset.revision,
    actor: actorOf(changeset),
    at: changeset.committedAt,
    newEventId: () => `ev-${globalThis.crypto.randomUUID().slice(0, 12)}`,
    ...watchedElsewhere(board, opts.line, changedIds, after),
  });
}

export function createCoordinationFeed(opts: CoordinationFeedOptions): CoordinationFeed {
  const { registry, baseModelId, line } = opts;
  /** The model at the last revision known to be shared. */
  let shared = opts.opened;
  let durable = Number(opts.opened.revision);
  let rebasedTo: ModelState | null = null;
  // Edits saved before this model was opened may not have been shared.
  let unchecked = true;
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();

  const waiting = () => unchecked || rebasedTo !== null || durable > Number(shared.revision);

  async function shareWaiting(): Promise<void> {
    const change = registry.changeCoordination?.bind(registry);
    const read = registry.coordination?.bind(registry);
    if (!change || !read || !waiting()) return;
    if (rebasedTo) {
      const head = rebasedTo;
      const board = await read(baseModelId);
      if (board.publishedRevisions) await change(baseModelId, (state) => markCoordinationShared(state, { [line]: Number(head.revision) }));
      shared = head;
      if (rebasedTo === head) rebasedTo = null;
      unchecked = false;
      return;
    }
    const through = durable;
    const board = await read(baseModelId);
    const others = board.publishedRevisions ? null : await opts.lineRevisions();
    const from = board.publishedRevisions?.[line] ?? (board.publishedRevisions && line !== "main" ? opts.startRevision() : Number(shared.revision));
    if (from >= through) {
      unchecked = false;
      if (Number(shared.revision) < through) shared = await opts.head();
      return;
    }
    const changes = [...(await opts.changesSince(from))].sort((a, b) => a.revision - b.revision);
    let before = shared;
    if (Number(before.revision) !== from) {
      const head = await opts.head();
      if (head.revision > (changes.at(-1)?.revision ?? from)) throw new Error("Some edits are still being saved");
      try {
        before = forkState(head, from, changes);
      } catch (err: unknown) {
        if (!(err instanceof ForkHistoryError)) throw err;
        // Older releases didn't keep what an edit replaced, so these can't be listed. Status still compares values.
        console.warn(`${opts.logPrefix} edits before this release can't be listed in the coordination feed`, { baseModelId, line, from, through });
        await change(baseModelId, (state) => markCoordinationShared(state, { [line]: through }));
        shared = head;
        unchecked = false;
        return;
      }
    }
    const updates: { readonly revision: number; readonly events: readonly NewEvent[] }[] = [];
    for (const changeset of changes) {
      if (changeset.revision <= from || changeset.revision > through) continue;
      const after = applyChangeset(before, changeset);
      updates.push({ revision: changeset.revision, events: updatesFrom(board, opts, before, after, changeset) });
      before = after;
    }
    // A full feed makes room. It needs to know which branches closed, so notes nobody can read any more go first.
    const full = board.events.length + updates.reduce((count, update) => count + update.events.length, 0) > COORDINATION_MAX_EVENTS;
    const lines = full ? await boardLines(registry, baseModelId) : null;
    const now = lines ? (id: string) => lineNow(lines, id) : undefined;
    let added = 0;
    const next = await change(baseModelId, (current) => {
      added = 0;
      let state = current.publishedRevisions ? current : markCoordinationShared(current, { ...Object.fromEntries(others ?? []), [line]: from });
      for (const update of updates) {
        const result = appendCoordinationEvents(state, update.events, { sourceLine: line, sourceRevision: update.revision }, now);
        state = result.state;
        added += result.added.length;
      }
      return state;
    });
    shared = before;
    unchecked = false;
    if (added > 0) opts.onShared?.(Math.max(0, next.nextSeq - 1));
  }

  const run = (): void => {
    if (stopped) return;
    chain = chain.then(async () => {
      if (stopped) return;
      try {
        await shareWaiting();
        failures = 0;
      } catch (err: unknown) {
        failures += 1;
        console.error(`${opts.logPrefix} sharing edits with the coordination board failed; trying again`, { baseModelId, line, failures, err });
        if (timer !== null) return;
        timer = setTimeout(() => {
          timer = null;
          run();
        }, Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(10, failures - 1)));
        timer.unref?.();
      }
    });
  };

  run();
  return {
    onDurable(revision) {
      durable = Math.max(durable, revision);
      run();
    },
    onRebased(head) {
      rebasedTo = head;
      durable = Number(head.revision);
      run();
    },
    hasPending: waiting,
    settled: () => chain,
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
