import {
  DISCARD_ON_MAIN,
  ForkHistoryError,
  HISTORY_MAIN_LINEAGE_ID,
  MERGE_INTO_MAIN_REFUSED,
  MergeSelectionError,
  mergeIntoConflictWords,
  mergeResolutionWords,
  carryingCutShortWords,
  notDeletedWords,
  acknowledgeCoordinationSeq,
  appendCoordinationEvents,
  appearedElementsOnLineWithSeq,
  applyChangeset,
  asElementId,
  branchAcceptsEdits,
  branchApprovalsOf,
  branchClosedMessage,
  branchModelId,
  buildCoordinationView,
  canonicalCoordinationJson,
  captureElementBaseline,
  claimInputProblem,
  confirmCoordinationDecision,
  coordinationPolicyOf,
  createCanonicalFieldResolver,
  decisionInputProblem,
  diffElementsForCoordination,
  eventMatchesDependency,
  expandDerivedWatchedElementIds,
  extractAuthoritativeTouchedFromChangeset,
  fieldMetaForElement,
  forkSteps,
  latestFieldRevisionOnLine,
  lookupBagValue,
  MAIN_LINE_ID,
  markCoordinationHistoryGap,
  mergeIntoPlanHasWrites,
  mergeReviewedBaselineDetailed,
  modifiedFieldsOnLine,
  modifiedFieldsOnLineWithSeq,
  parseAgentSubject,
  parseBranchModelId,
  proposeCoordinationDecision,
  releaseClaimsOnClosedLine,
  releaseCoordinationDecisionReservation,
  removeCoordinationClaim,
  removeCoordinationDependencies,
  removedElementsOnLine,
  removedElementsOnLineWithSeq,
  reserveCoordinationDecisionConfirmation,
  sha256HexOf,
  summarizeChangeset,
  upsertCoordinationClaim,
  upsertCoordinationDependencies,
  type Actor,
  type BranchApprovals,
  type BranchBase,
  type BranchRef,
  type Changeset,
  type CoordinationActor,
  type CoordinationClaim,
  type CoordinationPolicy,
  type HistoryCommitSummary,
  type MergeResolution,
  type ModelState,
} from "@permitzip/bim-kernel";
const randomUUID = (): string => globalThis.crypto.randomUUID();
import { commonAncestor, LineageError, lineageChain, lineageLookup, lineageModelId, mergeTarget } from "@permitzip/bim-kernel/lineages";
import { agentOnBehalfOf } from "../agent-principal";
import { Budget } from "../budget";
import { answerCoverage, COVERAGE_WORDS, CoverageRefusal } from "./coverage";
import { BRANCH_EDIT_REQUIRED, type BranchClientMessage, type BranchServerMessage } from "./protocol";
import { answerUndoHistory } from "./undo-history";
import { idsChangedBetween, idsChangedMainVsBranch, type HistoryReader } from "./history";
import { BranchRefusal, type BranchRegistry } from "./registry";
import { computeBranchMergeInto, type BranchMergeIntoHost } from "./merge-into";
import { carryingBranches, lineStartIn, startIn } from "./received";
import { createChildLineage } from "../lineages/registry";
import type { PrincipalLineage } from "../authorization";
import { lineageAsBranchRef } from "../lineages/protocol";
import { LINEAGE_RIGHTS_WORDS, rightsOn, type LineageRow } from "../lineages/rights";
import type { LineageStore } from "../lineages/service";

/** Who is asking (the hub's principal for the connection). */
export interface BranchCaller {
  readonly actorId: string;
  readonly canWrite: boolean;
  /** Verified actor for this connection (signed by the hub; never trusted from client payload). */
  readonly actor?: Actor | null;
  /** The person's display name from the host's account record. */
  readonly displayName?: string;
  /** True when the caller is a model manager (owner). */
  readonly canManage?: boolean;
  /** True when the caller may see restricted internal decision sources. */
  readonly canViewRestrictedSources?: boolean;
  /** Round 11 (W11): the caller's rights per copy; with it, lists show only copies they can read and closing a copy needs edit on it. */
  readonly lineage?: PrincipalLineage;
  /** Current access for a second write after landing, or null if the caller has gone away. */
  readonly current?: () => BranchCaller | null;
}

export interface BranchServiceOptions {
  /** The model this hub serves: Main's id, or a branch's `<base>~<branch>` id. */
  readonly modelId: string;
  readonly registry: BranchRegistry;
  /** This model's history (on a branch: `branchHistory`). */
  readonly history: HistoryReader;
  /** On a branch: its immediate parent's history, selected as "main" on the wire. */
  readonly main?: HistoryReader;
  /** Optional sibling/child copy history lookup for visual branch-to-branch compare (Main vs branch or branch A vs branch B). */
  readonly historyOfBranch?: (branchId: string) => Promise<{ readonly history: HistoryReader; readonly branch: BranchRef } | null>;
  /** On a branch: its record as loaded. */
  readonly branch?: BranchRef | null;
  /** The model as it stands (round 9 `coverage_check` reads classes, systems and sheets from it). Absent: coverage isn't served. */
  readonly head?: () => Promise<ModelState>;
  /** On a branch: Main as it stands, for the branch approval rule. Absent: the branch list doesn't say it. */
  readonly mainHead?: () => Promise<ModelState>;
  /** On a branch: pull/rebase Main's latest changes into this open branch, optionally resolving conflicts. */
  readonly rebase?: (
    who: BranchCaller,
    resolutions?: readonly MergeResolution[],
  ) => Promise<Omit<Extract<BranchServerMessage, { type: "branch_rebase_result" }>, "type" | "requestId">>;
  /** #1339: branch-to-branch merges (`branch_merge_into`) and forks from a named branch. Absent: not served (an older host). */
  readonly mergeInto?: BranchMergeIntoHost;
  /**
   * `rebase` moves a branch whose parent already merged onto the line the parent merged into
   * (re-parent on merge), so `onto: "main"` is served for a branch whose parent line merged into Main.
   * Absent: a branch started from another branch rebases onto that branch only.
   */
  readonly rebaseReparents?: boolean;
  /** #2793: reads the current head of a readable line (Main or branch id) for baseline checks and question lookups. */
  readonly readLineHead?: (lineId: string) => Promise<ModelState | null>;
  /** #2793: records a real `answer_question` on the question's line when a sourced decision is confirmed. */
  readonly answerQuestionOnLine?: (input: {
    readonly lineId: string;
    readonly questionId: string;
    readonly answer: string;
    readonly expectedQuestionText?: string;
    readonly actor: Actor;
  }) => Promise<{ readonly ok: boolean; readonly alreadyAnswered?: boolean; readonly existingAnswer?: string; readonly reason?: string }>;
  /** #2793: invoked after the shared coordination board mutates so connected hubs can broadcast a lightweight invalidation cue. */
  readonly onCoordinationChanged?: (latestSeq: number) => void;
  /** #2793: reports whether any line on this host has unpublished coordination change events queued for retry. */
  readonly hasPendingCoordination?: () => boolean;
}

/** Round 8b words, no longer said by this service (a branch session makes a copy of itself, round 11); kept for callers that still read it. */
export const START_BRANCH_FROM_MAIN = "Branches start from Main. Switch back to Main, then start a new branch.";
export const NOT_ON_A_BRANCH = "This session is on Main, so there is no Main to compare with. Open a branch first.";
export const HISTORY_EDIT_PENDING = "This revision includes an edit of yours that is still being saved. Try again when it is saved.";
const REQUEST_FAILED = "The model server couldn't do that just now; see its log. Try again.";
const NO_SUCH_COPY = "That copy no longer exists. Pick another from the list.";
/** #1339 words. */
export const MERGE_INTO_UNAVAILABLE = "Merging one branch into another isn't available on this model server yet. Ask your administrator to update the server.";
export const MERGE_INTO_REBASED = "A branch was rebased while this merge was being worked out. Preview the merge again.";
export const MERGE_INTO_STALE = "A branch changed after this merge was previewed. Preview the merge again, then approve what it shows.";
export const MERGE_INTO_SAME = "A branch can't be merged into itself. Pick a different target branch.";
export const MERGE_FROM_MAIN = "Main isn't merged into a branch. Pull Main's changes with branches.rebase(ctx) on the branch instead.";
export const REBASE_ONTO_MAIN_NESTED = "This branch was started from another branch, so it rebases onto that branch. Merge it into its parent (branches.mergeInto), or start a branch from Main for work that goes straight to Main.";
export const FORK_MAIN_FROM_BRANCH = "Open Main to start a branch from Main; this session is on a branch started from another branch.";

/**
 * Whether a `state_at` read names the copy this service serves (no model; "main" while on Main; this copy's own id). Only
 * that history holds the caller's edits still being saved, so only that read is held back until they are.
 */
export function stateAtReadsThisCopy(model: "main" | { readonly branchId: string } | undefined, current: BranchRef | null): boolean {
  if (model === undefined) return true;
  if (model === "main") return current === null;
  return current !== null && model.branchId === current.branchId;
}

function isLineageStore(registry: BranchRegistry): registry is BranchRegistry & LineageStore {
  return typeof Reflect.get(registry, "rows") === "function" && typeof Reflect.get(registry, "createCopy") === "function";
}

const COORDINATION_UNAVAILABLE = "Cross-branch coordination isn't available on this model server yet.";

function firstLineId(rows: readonly LineageRow[]): string {
  return rows.find((row) => row.lineage.parent === null)?.lineage.id ?? MAIN_LINE_ID;
}

function coordinationActorOf(who: BranchCaller): CoordinationActor | null {
  const actor = who.actor;
  if (!actor) return null;
  const parsed = actor.kind === "agent" ? parseAgentSubject(actor.id) : null;
  const personId = parsed?.personSubject ?? agentOnBehalfOf(actor.id) ?? actor.id;
  const personName =
    who.displayName ??
    (actor.kind === "human"
      ? actor.name
      : personId && !/^[0-9a-f]{8}-[0-9a-f-]{12,}$/i.test(personId) && !personId.startsWith("agent:")
        ? personId
        : undefined);
  // Key agents by stable host-issued session/run id rather than display name so distinct agents never collide.
  const agentId = actor.kind === "agent" ? (parsed?.runId || actor.id || actor.name.trim()) : undefined;
  return {
    personId,
    ...(personName ? { personName } : {}),
    kind: actor.kind,
    ...(agentId ? { agentId } : {}),
    name: actor.kind === "human" ? (who.displayName ?? actor.name) : actor.name,
  };
}

/**
 * Records deterministic cross-branch change events from one committed changeset.
 * Shared by InMemoryBranchHost and the hosted Postgres authority so both servers
 * capture identical old/new deltas without scanning the full model, prioritizing
 * currently watched dependency elements and fields ahead of display caps.
 */
export async function recordCommittedCoordinationChanges(input: {
  readonly registry: BranchRegistry;
  readonly baseModelId: string;
  readonly sourceLine: string;
  readonly sourceBranchName?: string;
  readonly before: ModelState;
  readonly after: ModelState;
  readonly changeset: Changeset;
  readonly markHistoryGap?: boolean;
  readonly historyGapRevision?: number;
}): Promise<{ readonly addedCount: number; readonly latestSeq: number }> {
  if (!input.registry.changeCoordination || !input.registry.coordination) return { addedCount: 0, latestSeq: 0 };
  const changedIds = input.changeset.elements.map((e) => String(e.id));
  const removedIds = (input.changeset.removedIds ?? []).map(String);
  if (changedIds.length === 0 && removedIds.length === 0 && !input.markHistoryGap) return { addedCount: 0, latestSeq: 0 };
  const rawActor = input.changeset.actor;
  const parsed = rawActor.kind === "agent" ? parseAgentSubject(rawActor.id) : null;
  const personId = parsed?.personSubject ?? agentOnBehalfOf(rawActor.id) ?? rawActor.id;
  const actor: CoordinationActor = {
    personId,
    ...(rawActor.kind === "human" ? { personName: rawActor.name } : {}),
    kind: rawActor.kind,
    ...(rawActor.kind === "agent" ? { agentId: parsed?.runId || rawActor.id || rawActor.name.trim() } : {}),
    name: rawActor.name,
  };
  let watchedElementIds: Set<string> | undefined;
  let watchedFields: Set<string> | undefined;
  let hasTrackedBoard = false;
  try {
    const current = await input.registry.coordination(input.baseModelId);
    hasTrackedBoard =
      current.dependencies.length > 0 ||
      current.claims.length > 0 ||
      current.publishedRevisions !== undefined;
    const otherActiveClaims = current.claims.filter((c) => c.line !== input.sourceLine && c.status !== "done");
    if (current.dependencies.length > 0 || otherActiveClaims.length > 0) {
      watchedElementIds = new Set<string>();
      watchedFields = new Set<string>();
      for (const dep of current.dependencies) {
        if (dep.line === input.sourceLine) continue;
        for (const id of dep.elementIds ?? []) watchedElementIds.add(id);
        for (const id of dep.derivedElementIds ?? []) watchedElementIds.add(id);
        if (dep.questionId) watchedElementIds.add(dep.questionId);
        for (const f of dep.fields ?? []) {
          const fl = f.toLowerCase();
          watchedFields.add(fl);
          const dot = fl.indexOf(".");
          if (dot > 0) watchedFields.add(fl.slice(dot + 1));
        }
      }
      // Claude R13 B1 + Codex R13 B2: Prioritize active claims' element IDs and shared `part_type` specs
      // ahead of the 24-element display feed cap so large batch edits never drop active-claim alerts.
      for (const claim of otherActiveClaims) {
        for (const id of claim.scope.elementIds ?? []) watchedElementIds.add(id);
      }
      if (otherActiveClaims.length > 0) {
        for (const id of changedIds) {
          if (input.after.elements[id]?.kind === "part_type") watchedElementIds.add(id);
        }
      }
    }
  } catch {
    // Non-fatal: continue diffing without prioritization hints.
  }
  const authoritativeTouched = extractAuthoritativeTouchedFromChangeset({
    before: input.before,
    after: input.after,
    changedIds,
    removedIds,
    sourceRevision: input.changeset.revision,
  });
  const events = diffElementsForCoordination({
    before: input.before,
    after: input.after,
    changedIds,
    removedIds,
    sourceLine: input.sourceLine,
    ...(input.sourceBranchName ? { sourceBranchName: input.sourceBranchName } : {}),
    sourceRevision: input.changeset.revision,
    actor,
    at: input.changeset.committedAt,
    newEventId: () => `ev-${randomUUID().slice(0, 12)}`,
    ...(watchedElementIds && watchedElementIds.size > 0 ? { watchedElementIds } : {}),
    ...(watchedFields && watchedFields.size > 0 ? { watchedFields } : {}),
  });
  if (events.length === 0 && authoritativeTouched.length === 0 && !input.markHistoryGap && !hasTrackedBoard) {
    return { addedCount: 0, latestSeq: 0 };
  }
  let addedCount = 0;
  const next = await input.registry.changeCoordination(input.baseModelId, (state) => {
    const baseState = input.markHistoryGap
      ? markCoordinationHistoryGap(state, input.sourceLine, input.historyGapRevision ?? input.changeset.revision)
      : state;
    const res = appendCoordinationEvents(baseState, events, {
      sourceLine: input.sourceLine,
      sourceRevision: input.changeset.revision,
      authoritativeTouched,
    });
    addedCount = res.added.length;
    return res.state;
  });
  return { addedCount, latestSeq: Math.max(0, next.nextSeq - 1) };
}

/**
 * Captures immutable revision-specific before/after snapshots synchronously at
 * commit time (no async `readHead()` race during commit bursts) and publishes
 * coordination events strictly after durability (`onDurable`), retaining failed
 * deliveries for retry rather than dropping them. If retries are exhausted, a
 * durable `trimmedBeforeSeq` gap marker is persisted on the board as soon as
 * storage recovers so history gaps survive model unload/restart.
 */
export function createDurableCoordinationPublisher(opts: {
  readonly registry: BranchRegistry;
  readonly baseModelId: string;
  readonly sourceLine: string;
  readonly branchName: () => string;
  readonly readHead: () => Promise<ModelState>;
  readonly initialHead: ModelState;
  readonly enabled?: () => boolean;
  readonly onPublished?: (latestSeq: number) => void;
  readonly logPrefix: string;
}) {
  let prevHead: ModelState = opts.initialHead;
  const pending = new Map<number, { readonly before: ModelState; readonly after: ModelState; readonly changeset: Changeset; attempts: number }>();
  let durableThrough = Number(opts.initialHead.revision);
  let chain: Promise<void> = Promise.resolve();
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let unrecoverableFailure = false;
  let needsGapMarker = false;
  let failedGapRevision = 0;

  const clearRetryTimer = (): void => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleRetry = (attempt: number): void => {
    if (retryTimer !== null || (pending.size === 0 && !needsGapMarker)) return;
    const delayMs = Math.min(4000, 150 * 2 ** Math.max(0, attempt - 1));
    retryTimer = setTimeout(() => {
      retryTimer = null;
      flush();
    }, delayMs);
    if (typeof retryTimer === "object" && "unref" in retryTimer && typeof retryTimer.unref === "function") {
      retryTimer.unref();
    }
  };

  const persistGapMarkerIfNeeded = async (): Promise<void> => {
    if (!needsGapMarker || !opts.registry.changeCoordination) return;
    await opts.registry.changeCoordination(opts.baseModelId, (state) =>
      markCoordinationHistoryGap(state, opts.sourceLine, failedGapRevision),
    );
    needsGapMarker = false;
    unrecoverableFailure = false;
    failedGapRevision = 0;
  };

  const flush = (): void => {
    chain = chain.then(async () => {
      if (opts.enabled && !opts.enabled()) {
        pending.clear();
        clearRetryTimer();
        return;
      }
      const readyRevs = [...pending.keys()].filter((r) => r <= durableThrough).sort((a, b) => a - b);
      let maxFailedAttempt = 0;
      for (const rev of readyRevs) {
        const entry = pending.get(rev);
        if (!entry) continue;
        try {
          const res = await recordCommittedCoordinationChanges({
            registry: opts.registry,
            baseModelId: opts.baseModelId,
            sourceLine: opts.sourceLine,
            sourceBranchName: opts.branchName(),
            before: entry.before,
            after: entry.after,
            changeset: entry.changeset,
            markHistoryGap: needsGapMarker,
            ...(needsGapMarker ? { historyGapRevision: failedGapRevision } : {}),
          });
          pending.delete(rev);
          if (needsGapMarker) {
            needsGapMarker = false;
            unrecoverableFailure = false;
            failedGapRevision = 0;
          }
          if (pending.size === 0) {
            clearRetryTimer();
          }
          if (res.addedCount > 0) opts.onPublished?.(res.latestSeq);
        } catch (err: unknown) {
          entry.attempts += 1;
          if (entry.attempts >= 6) {
            pending.delete(rev);
            unrecoverableFailure = true;
            needsGapMarker = true;
            failedGapRevision = Math.max(failedGapRevision, rev);
          } else {
            maxFailedAttempt = Math.max(maxFailedAttempt, entry.attempts);
          }
          console.error(`${opts.logPrefix} recording coordination change event failed`, {
            baseModelId: opts.baseModelId,
            sourceLine: opts.sourceLine,
            revision: rev,
            attempts: entry.attempts,
            err,
          });
        }
      }
      if (needsGapMarker && pending.size === 0) {
        try {
          await persistGapMarkerIfNeeded();
        } catch {
          maxFailedAttempt = Math.max(maxFailedAttempt, 3);
        }
      }
      if (maxFailedAttempt > 0 && (pending.size > 0 || needsGapMarker)) scheduleRetry(maxFailedAttempt);
    });
  };

  return {
    hasPending(): boolean {
      return pending.size > 0 || unrecoverableFailure || needsGapMarker;
    },
    pendingMaxRevision(): number {
      let maxRev = failedGapRevision;
      for (const rev of pending.keys()) {
        if (rev > maxRev) maxRev = rev;
      }
      return maxRev;
    },
    resetHead(next: ModelState): void {
      prevHead = next;
      durableThrough = Math.max(durableThrough, Number(next.revision));
      pending.clear();
      clearRetryTimer();
      unrecoverableFailure = false;
      needsGapMarker = false;
      failedGapRevision = 0;
    },
    onCommit(changeset: Changeset): void {
      const rev = Number(changeset.revision);
      const before = prevHead;
      if (Number(before.revision) + 1 === rev) {
        // Compute immutable after-state synchronously so rapid commit bursts never race with later heads.
        try {
          const after = applyChangeset(before, changeset);
          prevHead = after;
          pending.set(rev, { before, after, changeset, attempts: 0 });
          flush();
          return;
        } catch {
          // Fall through to async head recovery if a revision gap occurred.
        }
      }
      chain = chain.then(async () => {
        try {
          const after = await opts.readHead();
          const snapBefore = prevHead;
          prevHead = after;
          pending.set(rev, { before: snapBefore, after, changeset, attempts: 0 });
        } catch (err: unknown) {
          unrecoverableFailure = true;
          needsGapMarker = true;
          console.error(`${opts.logPrefix} reading head after commit failed`, {
            baseModelId: opts.baseModelId,
            sourceLine: opts.sourceLine,
            revision: changeset.revision,
            err,
          });
        }
      });
      flush();
    },
    onDurable(revision: number): void {
      durableThrough = Math.max(durableThrough, revision);
      flush();
    },
    settled(): Promise<void> {
      return chain;
    },
  };
}

/**
 * Answers branch and history requests for one hub. Creating or closing a
 * branch needs model editing access; listing and reading need only the read
 * access every connection already passed.
 */
export class BranchService {
  private branch: BranchRef | null;
  private readonly coordinationBudgets = new Map<string, Budget>();
  readonly baseModelId: string;

  constructor(private readonly opts: BranchServiceOptions) {
    this.branch = opts.branch ?? null;
    this.baseModelId = parseBranchModelId(opts.modelId)?.baseModelId ?? opts.modelId;
  }

  /** This service merges branches into branches and forks named branches (#1339): its host gave it `mergeInto` and copies record a parent. */
  servesMergeInto(): boolean {
    return this.opts.mergeInto !== undefined && isLineageStore(this.opts.registry);
  }

  /** This service answers `coverage_check` (its host gave it the model's head). */
  servesCoverage(): boolean {
    return this.opts.head !== undefined;
  }

  /** This service keeps a shared cross-branch coordination board (#2793). */
  servesCoordination(): boolean {
    return this.opts.registry.coordination !== undefined && this.opts.registry.changeCoordination !== undefined;
  }

  /** The branch this hub serves (null on Main). */
  current(): BranchRef | null {
    return this.branch;
  }

  private readonly stateListeners = new Set<(ref: BranchRef) => void>();

  /** The branch's record changed elsewhere (closed, merged, rebased). Listeners hear state or base-revision changes. */
  setCurrent(ref: BranchRef): void {
    const prior = this.branch;
    if (!prior || ref.modelId !== prior.modelId) return;
    this.branch = ref;
    if (prior.state === ref.state && prior.baseRevision === ref.baseRevision) return;
    for (const listener of this.stateListeners) {
      try {
        listener(ref);
      } catch (err) {
        console.error("[bim-sync] a branch state listener failed", { modelId: ref.modelId, state: ref.state, err });
      }
    }
  }

  /**
   * Main's records and connections at this branch's start, for `ids` (#1335):
   * the "base version of an element on this branch" the history reads use
   * (revisions at or below the base are Main's). Null on Main.
   */
  async branchBase(ids: readonly string[]): Promise<BranchBase | null> {
    const branch = this.branch;
    if (!branch) return null;
    const history = this.opts.history;
    if (!history.connectionsAt) throw new BranchRefusal("This model server can't read Main's connections at a branch's start yet.");
    const unique = [...new Set(ids)];
    const [elements, connections] = await Promise.all([history.elementsAt(branch.baseRevision, unique), history.connectionsAt(branch.baseRevision, unique)]);
    const { parentBranchId } = await this.withParent(branch);
    return { revision: branch.baseRevision, ...(parentBranchId ? { parentBranchId } : {}), elements, connections };
  }

  /** Called once per change of this branch's state (the hub tells its connections). */
  onStateChange(listener: (ref: BranchRef) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  async handle(msg: BranchClientMessage, who: BranchCaller, visibleRevision?: (head: number) => number): Promise<BranchServerMessage> {
    const { requestId } = msg;
    try {
      return await this.answer(msg, who, visibleRevision);
    } catch (err) {
      if (err instanceof MergeSelectionError || err instanceof BranchRefusal || err instanceof ForkHistoryError || err instanceof CoverageRefusal || err instanceof LineageError) return { type: "request_refused", requestId, reason: err.message };
      console.error("[bim-sync] branch request failed", { type: msg.type, modelId: this.opts.modelId, err });
      return { type: "request_refused", requestId, reason: REQUEST_FAILED };
    }
  }

  private async answer(msg: BranchClientMessage, who: BranchCaller, visibleRevision?: (head: number) => number): Promise<BranchServerMessage> {
    const { requestId } = msg;
    const registry = this.opts.registry;
    switch (msg.type) {
      case "branch_list": {
        const [approvals, coordinationPolicy] = await Promise.all([this.approvalRule(who), this.coordinationPolicyRule(false)]);
        return {
          type: "branches",
          requestId,
          ...(approvals ? { approvals } : {}),
          ...(coordinationPolicy ? { coordinationPolicy } : {}),
          branches: await this.withParents(who.lineage && isLineageStore(registry) ? await this.readableBranches(registry, who.lineage, msg.includeNested === true && this.servesMergeInto()) : await registry.list(this.baseModelId)),
        };
      }
      case "branch_create": {
        if (!who.canWrite) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
        const named = await this.namedFork(msg.from, who);
        if (named) {
          const head = await named.history.headRevision();
          const from = msg.fromRevision ?? head;
          if (from < head) forkSteps(head, from, await named.history.changesBetween(from, head));
          else if (from > head) throw new BranchRefusal(`Version ${from} is newer than the branch it would start from (it is at version ${head}).`);
          if (named.branch) {
            const branch = await createChildLineage(registry, { parent: named.branch, name: msg.name, baseRevision: from, createdBy: who.actorId });
            return { type: "branch_saved", requestId, branch: await this.withParent(branch) };
          }
          const forkSettings = named.history.settingsAt ? await named.history.settingsAt(from) : undefined;
          const branch = await registry.create({ baseModelId: this.baseModelId, name: msg.name, baseRevision: from, createdBy: who.actorId, ...(forkSettings ? { settings: forkSettings } : {}) });
          return { type: "branch_saved", requestId, branch };
        }
        const head = await this.opts.history.headRevision();
        const from = msg.fromRevision ?? head;
        if (from < head) forkSteps(head, from, await this.opts.history.changesBetween(from, head));
        else if (from > head) throw new BranchRefusal(`Version ${from} is newer than this model (it is at version ${head}).`);
        const forkSettings = this.opts.history.settingsAt ? await this.opts.history.settingsAt(from) : undefined;
        // Round 11 (L11): any copy can be a parent; a branch session makes a copy of itself.
        const branch = this.branch
          ? await createChildLineage(registry, { parent: this.branch, name: msg.name, baseRevision: from, createdBy: who.actorId })
          : await registry.create({ baseModelId: this.baseModelId, name: msg.name, baseRevision: from, createdBy: who.actorId, ...(forkSettings ? { settings: forkSettings } : {}) });
        return { type: "branch_saved", requestId, branch: await this.withParent(branch) };
      }
      case "branch_close": {
        if (!who.canWrite && !who.lineage) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
        const id = branchModelId(this.baseModelId, msg.branchId);
        if (who.lineage && isLineageStore(registry)) this.requireEditOn(await registry.rows(this.baseModelId), who.lineage, msg.branchId);
        const branch = await registry.close(id, who.actorId);
        this.setCurrent(branch);
        await this.releaseClosedBranchClaims(msg.branchId);
        return { type: "branch_saved", requestId, branch };
      }
      case "branch_rebase": {
        const branch = this.branch;
        if (!branch) throw new BranchRefusal(NOT_ON_A_BRANCH);
        if (!branchAcceptsEdits(branch.state)) throw new BranchRefusal(branchClosedMessage(branch.state));
        if (!who.canWrite && !who.lineage) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
        if (!this.opts.rebase) throw new BranchRefusal("Rebasing from Main isn't available on this model server yet.");
        await this.requireRebaseAccess(branch, who.lineage, msg.onto === "main");
        const resolutions: readonly MergeResolution[] | undefined = msg.resolutions?.map((r) => ({
          elementId: asElementId(r.elementId),
          ...(r.field !== undefined ? { field: r.field } : {}),
          choose: r.choose,
          ...(r.value !== undefined ? { value: r.value } : {}),
        }));
        const result = await this.opts.rebase(who, resolutions);
        if (result.status === "rebased") this.setCurrent(result.branch);
        return { type: "branch_rebase_result", requestId, ...result, branch: await this.withParent(result.branch) };
      }
      case "branch_merge_into":
        return this.mergeInto(msg, who);
      case "version_list":
        return { type: "versions", requestId, head: await this.opts.history.headRevision(), versions: await registry.versions(this.opts.modelId) };
      case "version_save": {
        if (!who.canWrite) throw new BranchRefusal("You can view this model but not save versions. Ask a project admin for model editing access.");
        const head = await this.opts.history.headRevision();
        const revision = msg.revision ?? head;
        if (revision > head) throw new BranchRefusal(`Version ${revision} is newer than this model (it is at version ${head}).`);
        return { type: "version_saved", requestId, version: await registry.saveVersion({ modelId: this.opts.modelId, revision, name: msg.name, savedBy: who.actorId }) };
      }
      case "version_delete": {
        if (!who.canWrite) throw new BranchRefusal("You can view this model but not delete versions. Ask a project admin for model editing access.");
        await registry.deleteVersion(this.opts.modelId, msg.versionId);
        return { type: "version_deleted", requestId, versionId: msg.versionId };
      }
      case "state_at": {
        let history = this.opts.history;
        if (msg.model === "main") {
          history = await this.mainHistory(who);
        } else if (msg.model && typeof msg.model === "object") {
          history = (await this.branchHistoryOf(msg.model.branchId, who)).history;
        } else {
          history = this.opts.history;
        }
        // Only a read of this copy can show the caller's own edit that is still being saved; Main and other copies keep their own.
        const visible = stateAtReadsThisCopy(msg.model, this.branch) ? visibleRevision : undefined;
        let at = msg.revision;
        if (at === "head") {
          const head = await history.headRevision();
          at = visible?.(head) ?? head;
        }
        if (visible && visible(at) < at) throw new BranchRefusal(HISTORY_EDIT_PENDING);
        return { type: "state_at_result", requestId, revision: at, elements: await history.elementsAt(at, msg.ids) };
      }
      case "branch_base": {
        const base = await this.branchBase(msg.ids);
        if (!base) throw new BranchRefusal(DISCARD_ON_MAIN);
        return { type: "branch_base_result", requestId, base };
      }
      case "undo_history":
        return answerUndoHistory(requestId, msg.revision, this.opts.history, this.branch, visibleRevision, msg.recent === true);
      case "coordination_read":
        return this.readCoordination(requestId, who, msg.sinceSeq, msg.includeDone, msg.focusLine);
      case "coordination_claim_set":
        return this.setCoordinationClaim(requestId, who, msg.claim, msg.claimId, msg.onBehalfOfAgent);
      case "coordination_dependency_set":
        return this.setCoordinationDependencies(requestId, who, msg.items, msg.replace, msg.originScope, msg.removeIds, msg.onBehalfOfAgent);
      case "coordination_handoff":
        return this.postCoordinationHandoff(requestId, who, msg);
      case "coordination_decision_propose":
        return this.proposeDecision(requestId, who, msg);
      case "coordination_decision_confirm":
        return this.confirmDecision(requestId, who, msg);
      case "coordination_ack":
        return this.ackCoordination(
          requestId,
          who,
          {
            ...(msg.seenSeq !== undefined ? { seenSeq: msg.seenSeq } : {}),
            ...(msg.eventSeq !== undefined ? { eventSeq: msg.eventSeq } : {}),
          },
          msg.onBehalfOfAgent,
        );
      case "changed_between": {
        // Symmetric branch/model endpoint comparison (supports `Main <-> Branch`, `Branch A <-> Branch B`, or `revA <-> revB`).
        if (typeof msg.to === "object" && msg.to !== null) {
          type Hist = typeof this.opts.history;
          const resolveEndpoint = async (
            ep: number | "head" | { readonly model: "main"; readonly revision: number | "head" } | { readonly branchId: string; readonly revision: number | "head" },
          ): Promise<{ readonly kind: "main"; readonly history: Hist; readonly rev: number } | { readonly kind: "branch"; readonly branch: BranchRef; readonly history: Hist; readonly rev: number }> => {
            if (typeof ep === "number" || ep === "head") {
              const rev = ep === "head" ? await this.opts.history.headRevision() : ep;
              return this.branch
                ? { kind: "branch", branch: this.branch, history: this.opts.history, rev }
                : { kind: "main", history: this.opts.history, rev };
            }
            if ("model" in ep) {
              const main = await this.mainHistory(who);
              const rev = ep.revision === "head" ? await main.headRevision() : ep.revision;
              return { kind: "main", history: main, rev };
            }
            const b = await this.branchHistoryOf(ep.branchId, who);
            const rev = ep.revision === "head" ? await b.history.headRevision() : ep.revision;
            return { kind: "branch", branch: b.branch, history: b.history, rev };
          };

          const left = await resolveEndpoint(msg.from);
          const right = await resolveEndpoint(msg.to);
          const ids = new Set<string>();
          if (left.kind === "main" && right.kind === "main") {
            const lo = Math.min(left.rev, right.rev);
            const hi = Math.max(left.rev, right.rev);
            for (const id of await idsChangedBetween(left.history, lo, hi)) ids.add(id);
          } else if (left.kind === "main" && right.kind === "branch") {
            for (const id of await idsChangedMainVsBranch(right.branch, right.history, left.history, left.rev)) ids.add(id);
          } else if (left.kind === "branch" && right.kind === "main") {
            for (const id of await idsChangedMainVsBranch(left.branch, left.history, right.history, right.rev)) ids.add(id);
          } else if (left.kind === "branch" && right.kind === "branch") {
            if (left.branch.branchId === right.branch.branchId) {
              const lo = Math.min(left.rev, right.rev);
              const hi = Math.max(left.rev, right.rev);
              for (const id of await idsChangedBetween(left.history, lo, hi)) ids.add(id);
            } else {
              for (const id of await idsChangedBetween(left.history, left.branch.baseRevision, left.rev)) ids.add(id);
              for (const id of await idsChangedBetween(right.history, right.branch.baseRevision, right.rev)) ids.add(id);
              if (left.branch.baseRevision !== right.branch.baseRevision) {
                const main = await this.mainHistory(who);
                const mainHead = await main.headRevision();
                const minBase = Math.min(left.branch.baseRevision, right.branch.baseRevision);
                const maxBase = Math.min(mainHead, Math.max(left.branch.baseRevision, right.branch.baseRevision));
                for (const id of await idsChangedBetween(main, minBase, maxBase)) ids.add(id);
              }
            }
          }
          return { type: "changed_between_result", requestId, ids: [...ids].sort(), truncated: false };
        }

        const to = msg.to === "head" ? await this.opts.history.headRevision() : msg.to;
        if (typeof msg.from === "number") return { type: "changed_between_result", requestId, ids: await idsChangedBetween(this.opts.history, msg.from, to), truncated: false };
        if ("branchId" in msg.from) {
          const other = await this.branchHistoryOf(msg.from.branchId, who);
          const otherRev = msg.from.revision === "head" ? await other.history.headRevision() : msg.from.revision;
          const ids = new Set<string>();
          if (!this.branch) {
            for (const id of await idsChangedMainVsBranch(other.branch, other.history, this.opts.history, to)) ids.add(id);
          } else if (other.branch.branchId === this.branch.branchId) {
            for (const id of await idsChangedBetween(this.opts.history, otherRev, to)) ids.add(id);
          } else {
            const minBase = Math.min(this.branch.baseRevision, other.branch.baseRevision);
            for (const id of await idsChangedBetween(this.opts.history, this.branch.baseRevision, to)) ids.add(id);
            for (const id of await idsChangedBetween(other.history, other.branch.baseRevision, otherRev)) ids.add(id);
            if (this.branch.baseRevision !== other.branch.baseRevision) {
              const main = await this.mainHistory(who);
              const mainHead = await main.headRevision();
              const maxBase = Math.min(mainHead, Math.max(this.branch.baseRevision, other.branch.baseRevision));
              for (const id of await idsChangedBetween(main, minBase, maxBase)) ids.add(id);
            }
          }
          return { type: "changed_between_result", requestId, ids: [...ids].sort(), truncated: false };
        }
        const branch = this.branch;
        if (!branch) throw new BranchRefusal(NOT_ON_A_BRANCH);
        const main = await this.mainHistory(who);
        const mainRevision = msg.from.revision === "head" ? await main.headRevision() : msg.from.revision;
        const ids = await idsChangedMainVsBranch(branch, this.opts.history, main, mainRevision);
        return { type: "changed_between_result", requestId, ids, truncated: false };
      }
      case "history_log": {
        const limit = Math.min(200, Math.max(1, msg.limit ?? 60));
        const includeBranches = msg.includeBranches ?? true;
        const main = await this.mainHistory(who);
        const mainHead = await main.headRevision();
        // Cursors are exclusive revisions. New edits cannot shift the page boundary.
        const lanes = msg.lanes && new Map(msg.lanes.map(lane => [lane.branchId, lane.before]));
        const mainTo = Math.max(0, Math.min(mainHead, (msg.mainBefore ?? mainHead + 1) - 1));
        const mainFrom = Math.max(0, mainTo - limit);
        const rawMain = mainTo > mainFrom ? await main.changesBetween(mainFrom, mainTo) : [];
        let hasOlder = mainFrom > 0 && rawMain.length === limit;
        // The requested lanes are a filter, never a grant. Resolve visibility
        // once for both history lanes and the source fields on landing rows.
        const permitted = who.lineage && isLineageStore(registry)
          ? await this.readableBranches(registry, who.lineage, lanes !== undefined && this.servesMergeInto())
          : undefined;
        const sources = permitted && new Set(permitted.map(b => b.branchId));
        const mainCommits = rawMain.slice(-limit).map((cs) => summarizeChangeset(cs, HISTORY_MAIN_LINEAGE_ID, sources));
        const branchCommits: Record<string, readonly HistoryCommitSummary[]> = {};
        if (includeBranches) {
          const readBranchOwn = async (branch: BranchRef, history: HistoryReader): Promise<readonly HistoryCommitSummary[]> => {
            const head = await history.headRevision();
            const to = Math.min(head, (lanes?.get(branch.branchId) ?? head + 1) - 1);
            if (to <= branch.baseRevision) return [];
            const from = Math.max(branch.baseRevision, to - limit);
            const rawB = await history.changesBetween(from, to);
            if (from > branch.baseRevision && rawB.length === limit) hasOlder = true;
            return rawB
              .filter((cs) => Number(cs.revision) > branch.baseRevision)
              .slice(-limit)
              .map((cs) => summarizeChangeset(cs, branch.branchId, sources));
          };
          if (this.opts.historyOfBranch) {
            const visible = permitted ?? await registry.list(this.baseModelId);
            for (const b of visible) {
              if (lanes && !lanes.has(b.branchId)) continue;
              try {
                if (this.branch && b.branchId === this.branch.branchId) {
                  branchCommits[b.branchId] = await readBranchOwn(b, this.opts.history);
                } else {
                  const opened = await this.branchHistoryOf(b.branchId, who);
                  branchCommits[b.branchId] = await readBranchOwn(b, opened.history);
                }
              } catch {
                branchCommits[b.branchId] = [];
              }
            }
          } else if (this.branch && (!lanes || lanes.has(this.branch.branchId))) {
            try {
              branchCommits[this.branch.branchId] = await readBranchOwn(this.branch, this.opts.history);
            } catch {
              branchCommits[this.branch.branchId] = [];
            }
          }
        }
        return { type: "history_log_result", requestId, mainHead, mainCommits, branchCommits, hasOlder };
      }
      case "coverage_check": {
        const head = this.opts.head;
        if (!head) throw new CoverageRefusal(COVERAGE_WORDS.unavailable);
        const main = msg.target.kind === "branch" && this.branch && this.opts.main ? await this.mainHistory(who) : null;
        return answerCoverage(msg, { history: this.opts.history, main, branch: this.branch, head });
      }
    }
  }

  /** Each branch with the branch it was forked from (#1339); a branch forked from Main (or on a registry without copy rows) has none. */
  private async withParents(refs: readonly BranchRef[]): Promise<BranchRef[]> {
    const registry = this.opts.registry;
    if (!isLineageStore(registry) || refs.length === 0) return [...refs];
    const rows = await registry.rows(this.baseModelId);
    const byId = new Map(rows.map((r) => [r.lineage.id, r.lineage] as const));
    return refs.map((ref) => {
      const parentId = byId.get(ref.branchId)?.parent?.lineageId;
      const parent = parentId ? byId.get(parentId) : undefined;
      if (!parent || parent.parent === null) {
        if (ref.parentBranchId === undefined) return ref;
        const { parentBranchId: _drop, ...rest } = ref;
        return rest;
      }
      return { ...ref, parentBranchId: parent.id };
    });
  }

  /** A directly shared child can be editable without reading the copy a rebase would bring in. */
  private async requireRebaseAccess(branch: BranchRef, principal: PrincipalLineage | undefined, mainOnly: boolean): Promise<void> {
    const registry = this.opts.registry;
    if (!isLineageStore(registry)) {
      if (mainOnly && branch.parentBranchId !== undefined) throw new BranchRefusal(REBASE_ONTO_MAIN_NESTED);
      return;
    }
    const rows = await registry.rows(this.baseModelId);
    const byId = new Map(rows.map(row => [row.lineage.id, row]));
    const links = lineageChain(id => byId.get(id)?.lineage, branch.branchId);
    const rights = principal?.rightsOf(links.map(({ lineage }) => {
      const row = byId.get(lineage.id);
      if (!row) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noRead);
      return row;
    }));
    if (rights && !rightsOn(rights, branch.branchId).has("edit")) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noEdit);
    const merged = new Set<string>();
    if (this.opts.rebaseReparents) {
      for (const { lineage } of links.slice(1)) {
        if (lineage.parent === null || (await registry.get(lineageModelId(this.baseModelId, lineage)))?.state !== "merged") break;
        merged.add(lineage.id);
      }
    }
    const target = mergeTarget(links, lineage => merged.has(lineage.id));
    if (!target || (rights && !rightsOn(rights, target.lineage.id).has("read"))) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noRead);
    if (mainOnly && target.lineage.parent !== null) throw new BranchRefusal(REBASE_ONTO_MAIN_NESTED);
  }

  private async withParent(ref: BranchRef): Promise<BranchRef> {
    return (await this.withParents([ref]))[0] ?? ref;
  }

  /**
   * A fork from a named line (#1339): `from` a branch id, or "main". Null when `from` names this session's own
   * line (the round 8b/11 path: a branch session copies itself, a Main session starts a branch from Main).
   */
  private async namedFork(from: string | undefined, who: BranchCaller): Promise<{ readonly branch: BranchRef | null; readonly history: HistoryReader } | null> {
    if (from === undefined) return null;
    if (from.toLowerCase() === "main") {
      if (!this.branch) return null;
      if ((await this.withParent(this.branch)).parentBranchId !== undefined || !this.opts.main) throw new BranchRefusal(FORK_MAIN_FROM_BRANCH);
      return { branch: null, history: await this.mainHistory(who) };
    }
    if (this.branch && from === this.branch.branchId) return null;
    if (!this.servesMergeInto()) throw new BranchRefusal(MERGE_INTO_UNAVAILABLE);
    const opened = await this.branchHistoryOf(from, who);
    if (!branchAcceptsEdits(opened.branch.state)) throw new BranchRefusal(`Branch "${opened.branch.name}" is ${opened.branch.state}, so a new branch can't start from it. Pick an open branch.`);
    return opened;
  }

  /** #1339: merge one branch into another; never into Main. A preview saves nothing; an apply lands one revision on the target. */
  private async mergeInto(msg: Extract<BranchClientMessage, { type: "branch_merge_into" }>, who: BranchCaller): Promise<BranchServerMessage> {
    const { requestId } = msg;
    const registry = this.opts.registry;
    const host = this.opts.mergeInto;
    if (msg.includeIds !== undefined && msg.closeSource) throw new BranchRefusal("A selected merge keeps its source open. Omit closeSource.");
    if (msg.target.toLowerCase() === "main") throw new BranchRefusal(MERGE_INTO_MAIN_REFUSED);
    if (msg.source.toLowerCase() === "main") throw new BranchRefusal(MERGE_FROM_MAIN);
    if (!host || !isLineageStore(registry)) throw new BranchRefusal(MERGE_INTO_UNAVAILABLE);
    if (msg.source === msg.target) throw new BranchRefusal(MERGE_INTO_SAME);
    const rows = await registry.rows(this.baseModelId);
    const targetRow = rows.find((r) => r.lineage.id === msg.target);
    const sourceRow = rows.find((r) => r.lineage.id === msg.source);
    if (!targetRow || !sourceRow) throw new BranchRefusal(NO_SUCH_COPY);
    // The model's first line is Main, whatever its id: only the reviewed merge changes it.
    if (targetRow.lineage.parent === null) throw new BranchRefusal(MERGE_INTO_MAIN_REFUSED);
    if (sourceRow.lineage.parent === null) throw new BranchRefusal(MERGE_FROM_MAIN);
    const [sourceRef, targetRef] = await Promise.all([registry.get(lineageModelId(this.baseModelId, sourceRow.lineage)), registry.get(lineageModelId(this.baseModelId, targetRow.lineage))]);
    if (!sourceRef || !targetRef) throw new BranchRefusal(NO_SUCH_COPY);
    const [source, target] = await this.withParents([sourceRef, targetRef]);
    if (!source || !target) throw new BranchRefusal(NO_SUCH_COPY);
    if (!branchAcceptsEdits(target.state)) throw new BranchRefusal(`Branch "${target.name}" is ${target.state}, so nothing can be merged into it. Pick an open branch.`);
    if (!branchAcceptsEdits(source.state)) throw new BranchRefusal(`Branch "${source.name}" is ${source.state}; only an open branch's work can be merged.`);
    // Check every write before either side changes. Carrying work needs read on the source; closing it needs the same edit right as branch_close.
    if (who.lineage) {
      this.requireEditOn(rows, who.lineage, target.branchId);
      if (msg.closeSource) this.requireEditOn(rows, who.lineage, source.branchId);
      await this.branchHistoryOf(source.branchId, who);
    } else if (!who.canWrite) {
      throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
    }
    const lookup = lineageLookup(rows.map((r) => r.lineage));
    const ancestor = commonAncestor(lookup, source.branchId, target.branchId);
    const decided = () => Promise.all([host.decided(source.branchId), host.decided(target.branchId)]);
    await decided();
    const [sourceLine, targetLine, upgradePolicy] = await Promise.all([host.line(source.branchId), host.line(target.branchId), host.upgradePolicy?.(target.branchId)]);
    // Branches that brought work to the target are read for what they had of the source. Their names never reach the answer: the caller may not be able to open them.
    const { named, followed, carrying } = carryingBranches({ baseModelId: this.baseModelId, line: host.line, decided: host.decided }, rows, source.branchId);
    const computed = await computeBranchMergeInto({ source, target, ancestorRevision: ancestor.revision, sourceLine, targetLine, upgradePolicy, ...(named(source.branchId) && named(target.branchId) ? { carrying } : {}), ...(msg.includeIds ? { includeIds: msg.includeIds.map(asElementId) } : {}), ...(msg.resolutions && msg.resolutions.length > 0 ? { resolutions: msg.resolutions } : {}) });
    // The ancestor came from `rows`. A rebase since then would pair it, or a record, with other work.
    const rebased = async (...ids: readonly string[]) => {
      const now = await registry.rows(this.baseModelId);
      return ids.some((id) => lineStartIn(now, id) !== lineStartIn(rows, id));
    };
    await Promise.all([decided(), ...followed.map((id) => host.decided(id))]);
    if (await rebased(source.branchId, target.branchId, ...followed)) throw new BranchRefusal(msg.preview ? MERGE_INTO_REBASED : MERGE_INTO_STALE);
    // A rebase between preview and apply can change which deletions the target inherited
    // without moving either endpoint. Bind its start token to the lines actually read.
    // A caller with access to both endpoints needn't have access to the branches between.
    const targetStart = startIn(rows, target.branchId);
    const starts = {
      sourceStart: startIn(rows, source.branchId),
      targetStart: followed.length === 0 ? targetStart : sha256HexOf(JSON.stringify([targetStart, followed.slice().sort().map((id) => [id, lineStartIn(rows, id)])])),
    };
    const { expect } = msg;
    if (!msg.preview && expect && (expect.sourceHead !== computed.sourceHead || expect.targetHead !== computed.targetHead ||
        (expect.sourceStart ?? starts.sourceStart) !== starts.sourceStart || (expect.targetStart ?? starts.targetStart) !== starts.targetStart)) {
      throw new BranchRefusal(MERGE_INTO_STALE);
    }
    const { plan } = computed;
    if (plan.groupedKeepRefusal) throw new BranchRefusal(plan.groupedKeepRefusal);
    const where = `${msg.includeIds ? "selected elements from " : ""}"${source.name}" into "${target.name}"`;
    const connectionCounts = msg.includeIds && (plan.addConnections.length || plan.removeConnections.length)
      ? { added: plan.addConnections.length, removed: plan.removeConnections.length }
      : null;
    const connections = connectionCounts ? `, connections added ${connectionCounts.added}, connections removed ${connectionCounts.removed}` : "";
    const counts = `${plan.creates.length} new, ${plan.edits.length} changed, ${plan.deletes.length} removed${connections}`;
    const answer = {
      type: "branch_merge_into_result" as const,
      requestId,
      source,
      target,
      base: { kind: computed.base.kind, revision: computed.base.sourceRevision },
      sourceHead: computed.sourceHead,
      targetHead: computed.targetHead,
      ...starts,
      creates: plan.creates,
      edits: plan.edits,
      deletes: plan.deletes,
      autoMergedIds: plan.autoMergedIds,
      ...(connectionCounts ? { connectionCounts } : {}),
      conflicts: plan.conflicts,
      ...(plan.resolutions.length > 0 ? { resolutions: plan.resolutions } : {}),
      ...(plan.notDeleted.length > 0 ? { notDeleted: plan.notDeleted } : {}),
      ...(computed.cutShort ? { checkCutShort: true } : {}),
    };
    // What the supplied resolutions did: applied, not applied, or naming nothing in this merge.
    const settled = plan.resolutions.length > 0 ? ` ${mergeResolutionWords(plan.resolutions)}` : "";
    // Then what this merge can't settle, in every answer.
    const left = notDeletedWords(plan.notDeleted, `"${source.name}"`, `"${target.name}"`);
    const cut = computed.cutShort ? ` ${carryingCutShortWords(`"${target.name}"`)}` : "";
    const resolved = `${settled}${left ? ` ${left}` : ""}${cut}`;
    if (plan.conflicts.length > 0) {
      return { ...answer, status: "conflict", message: `Merging ${where} has ${plan.conflicts.length} conflict${plan.conflicts.length === 1 ? "" : "s"}. Nothing was changed. ${mergeIntoConflictWords(plan.conflicts, target.name, source.name)}${resolved}` };
    }
    if (!mergeIntoPlanHasWrites(plan)) {
      const why = plan.resolutions.some((r) => r.outcome === "applied")
        ? "The selected resolutions leave no changes to merge."
        : msg.includeIds ? "The selected elements have no changes to merge."
        : left || cut ? `"${source.name}" has nothing this merge would change on "${target.name}".`
        : `There are no pending changes from "${source.name}" to "${target.name}". The branches can still differ. Compare the records you need on both branches.`;
      return { ...answer, status: "up_to_date", message: why + resolved };
    }
    if (msg.preview) {
      return { ...answer, status: "preview", message: `Merge ${where} would land one revision on "${target.name}": ${counts}.${msg.closeSource ? ` This would also close "${source.name}" and keep its history.` : ""} Nothing was saved by this preview.${resolved}` };
    }
    const actor = { id: who.actorId, name: who.actorId, kind: who.actorId.startsWith("agent:") ? ("agent" as const) : ("human" as const) };
    const label = `Merge ${msg.includeIds ? "selection from Rev " + computed.sourceHead + " of " : ""}"${source.name}" into "${target.name}"${msg.summary ? `: ${msg.summary}` : ""}`.slice(0, 160);
    const landed = await host.land({ target, source, actor, managerRequired: who.canManage === false, plan, ...(msg.includeIds ? {} : { sourceRevision: computed.sourceHead }), targetHead: computed.targetHead, label, recheck: async () => ((await rebased(target.branchId, ...followed)) ? MERGE_INTO_STALE : null) });
    if (!landed.ok) throw new BranchRefusal(landed.message);
    // The target is already durable. Never report a refused merge if only the optional close failed.
    let sourceClosed = false;
    if (msg.closeSource && host.closeSource) {
      try {
        const closed = await host.closeSource(source, computed.sourceHead, (latest) => {
          if (startIn(latest, source.branchId) !== starts.sourceStart) return false;
          const caller = who.current ? who.current() : who;
          if (!caller || caller.actorId !== who.actorId) return false;
          if (!caller.lineage) return !who.lineage && caller.canWrite;
          this.requireEditOn(latest, caller.lineage, source.branchId);
          return true;
        });
        if (closed) {
          this.setCurrent(closed);
          sourceClosed = true;
          await this.releaseClosedBranchClaims(source.branchId);
        }
      } catch (err) {
        if (!(err instanceof BranchRefusal)) console.error("[bim-sync] source close after merge failed", { modelId: source.modelId, err });
      }
    }
    const closeResult = sourceClosed ? ` "${source.name}" is closed; its history is kept.` : msg.closeSource ? " Check the source branch before closing it. Its closure could not be confirmed." : "";
    return {
      ...answer,
      source: sourceClosed ? { ...source, state: "closed" } : source,
      status: "merged",
      revision: landed.revision,
      ...(sourceClosed ? { sourceClosed } : {}),
      message: `Merged ${where} as Rev ${landed.revision} (${counts}).${closeResult}${resolved}`,
    };
  }

  /**
   * Reads Main's authoritative coordination policy internally without disclosing Main's model content,
   * so branch-only callers are still governed by Main's rule. Fails closed (`ask_each_time`) if
   * Main's policy cannot be determined on a branch.
   */
  private async coordinationPolicyRule(failClosed = false): Promise<CoordinationPolicy | undefined> {
    const { mainHead, head } = this.opts;
    const branch = this.branch;
    const read = branch ? mainHead : head;
    if (!read) return failClosed ? { routine: "ask_each_time" } : undefined;
    try {
      return coordinationPolicyOf((await read()).settings);
    } catch (err) {
      console.error("[bim-sync] reading the coordination policy failed", { modelId: this.opts.modelId, err });
      return failClosed ? { routine: "ask_each_time" } : undefined;
    }
  }

  private async readableLineMap(who: BranchCaller): Promise<Map<string, string>> {
    const { registry } = this.opts;
    const lines = new Map<string, string>();
    if (who.lineage && isLineageStore(registry)) {
      const rows = await registry.rows(this.baseModelId);
      const main = rows.filter((row) => row.lineage.parent === null).slice(0, 1);
      if (main[0] && rightsOn(who.lineage.rightsOf(main), main[0].lineage.id).has("read")) lines.set(MAIN_LINE_ID, "Main");
      for (const b of await this.readableBranches(registry, who.lineage, true)) lines.set(b.branchId, b.name);
    } else {
      lines.set(MAIN_LINE_ID, "Main");
      for (const b of await registry.list(this.baseModelId)) lines.set(b.branchId, b.name);
    }
    return lines;
  }

  /**
   * Returns the Main revision at which the current branch's ancestry forked from Main.
   * Walks the authoritative `LineageStore` parent chain (when available) or `BranchRef.parentBranchId`
   * so nested branches (`Main -> Parent -> Child`) never compare Main's revision against a parent
   * branch's revision number (Claude R13 B3).
   */
  private async mainForkRevisionOfCurrentBranch(): Promise<number> {
    if (!this.branch) return 0;
    const registry = this.opts.registry;
    if (isLineageStore(registry)) {
      const rows = await registry.rows(this.baseModelId);
      const byId = new Map(rows.map((r) => [r.lineage.id, r.lineage] as const));
      let cur = byId.get(this.branch.branchId);
      const seen = new Set<string>();
      while (cur && cur.parent) {
        const parentNode = byId.get(cur.parent.lineageId);
        if (!parentNode) return 0;
        if (parentNode.parent === null) return cur.parent.revision;
        if (seen.has(cur.id)) return 0;
        seen.add(cur.id);
        cur = parentNode;
      }
      return 0;
    }
    if (!this.branch.parentBranchId || this.branch.parentBranchId === MAIN_LINE_ID) {
      return this.branch.baseRevision;
    }
    const all = await registry.list(this.baseModelId);
    const byId = new Map(all.map((b) => [b.branchId, b]));
    let cur: BranchRef | undefined = this.branch;
    const seen = new Set<string>();
    while (cur && cur.parentBranchId && cur.parentBranchId !== MAIN_LINE_ID) {
      if (seen.has(cur.branchId)) return 0;
      seen.add(cur.branchId);
      cur = byId.get(cur.parentBranchId);
    }
    if (!cur || (cur.parentBranchId && cur.parentBranchId !== MAIN_LINE_ID)) return 0;
    return cur.baseRevision;
  }

  private async isDescendantLine(candidateLine: string, ancestorLine: string): Promise<boolean> {
    if (candidateLine === MAIN_LINE_ID || candidateLine === ancestorLine) return false;
    const registry = this.opts.registry;
    if (isLineageStore(registry)) {
      const rows = await registry.rows(this.baseModelId);
      const byId = new Map(rows.map((r) => [r.lineage.id, r.lineage] as const));
      let cur = byId.get(candidateLine);
      const seen = new Set<string>();
      while (cur && cur.parent) {
        if (cur.parent.lineageId === ancestorLine) return true;
        if (seen.has(cur.id)) return false;
        seen.add(cur.id);
        cur = byId.get(cur.parent.lineageId);
      }
      return false;
    }
    const all = await registry.list(this.baseModelId);
    const byId = new Map(all.map((b) => [b.branchId, b]));
    let cur = byId.get(candidateLine);
    const seen = new Set<string>();
    while (cur && cur.parentBranchId && cur.parentBranchId !== MAIN_LINE_ID) {
      if (cur.parentBranchId === ancestorLine) return true;
      if (seen.has(cur.branchId)) return false;
      seen.add(cur.branchId);
      cur = byId.get(cur.parentBranchId);
    }
    return false;
  }

  private async closedLineSet(): Promise<ReadonlySet<string>> {
    const branches = await this.opts.registry.list(this.baseModelId);
    const closed = new Set<string>();
    for (const b of branches) {
      if (!branchAcceptsEdits(b.state)) closed.add(b.branchId);
    }
    return closed;
  }

  private async mergedLineSet(): Promise<ReadonlySet<string>> {
    const { registry } = this.opts;
    const branches = await registry.list(this.baseModelId);
    const merged = new Set<string>();
    // Codex R7 B3: Use authoritative lineage parent records when available so nested child merges
    // (e.g. Main -> Mechanical -> MechChild) never falsely follow onto Main.
    let parentById: Map<string, string | undefined> | undefined;
    let mainLineageId: string | undefined;
    if (isLineageStore(registry)) {
      const rows = await registry.rows(this.baseModelId);
      mainLineageId = rows.find((r) => r.lineage.parent === null)?.lineage.id;
      parentById = new Map(rows.map((r) => [r.lineage.id, r.lineage.parent?.lineageId]));
    }
    for (const b of branches) {
      if (b.state !== "merged") continue;
      if (parentById) {
        const parentId = parentById.get(b.branchId);
        if (parentId !== undefined && parentId === mainLineageId) {
          merged.add(b.branchId);
        }
      } else if (!b.parentBranchId || b.parentBranchId === MAIN_LINE_ID) {
        merged.add(b.branchId);
      }
    }
    return merged;
  }

  private async canEditLine(who: BranchCaller, lineId: string): Promise<boolean> {
    const { registry } = this.opts;
    if (lineId !== MAIN_LINE_ID) {
      const ref = await registry.get(branchModelId(this.baseModelId, lineId));
      if (!ref || !branchAcceptsEdits(ref.state)) return false;
    }
    if (who.lineage && isLineageStore(registry)) {
      const rows = await registry.rows(this.baseModelId);
      const targetId = lineId === MAIN_LINE_ID ? firstLineId(rows) : lineId;
      try {
        this.requireEditOn(rows, who.lineage, targetId);
        return true;
      } catch {
        return false;
      }
    }
    return who.canWrite;
  }

  private async releaseClosedBranchClaims(closedLineId: string): Promise<void> {
    const change = this.opts.registry.changeCoordination;
    if (!change) return;
    try {
      const closedLines = new Set(await this.closedLineSet());
      closedLines.add(closedLineId);
      const next = await change.call(this.opts.registry, this.baseModelId, (state) =>
        releaseClaimsOnClosedLine(state, closedLineId, Date.now(), closedLines),
      );
      this.opts.onCoordinationChanged?.(Math.max(0, next.nextSeq - 1));
    } catch (err) {
      console.error("[bim-sync] releasing claims on closed branch failed", { baseModelId: this.baseModelId, closedLineId, err });
    }
  }

  private resolveActingActor(
    actor: CoordinationActor,
    onBehalfOfAgent?: { readonly agentId: string; readonly name: string },
  ): CoordinationActor {
    if (!onBehalfOfAgent) return actor;
    // Only a human-authenticated connection (e.g. MCP after explicit human approval under `ask_each_time`)
    // may attribute a routine coordination write or cursor update to one of their own agents.
    if (actor.kind !== "human") return actor;
    return {
      personId: actor.personId,
      ...(actor.personName ? { personName: actor.personName } : {}),
      kind: "agent",
      agentId: onBehalfOfAgent.agentId,
      name: onBehalfOfAgent.name,
    };
  }

  private async verifyCoordinationWriteAccess(
    who: BranchCaller,
    opts: { readonly allowClosed?: boolean; readonly routineWrite?: boolean; readonly onBehalfOfAgent?: { readonly agentId: string; readonly name: string } } = {},
  ): Promise<{ readonly callerActor: CoordinationActor; readonly actor: CoordinationActor; readonly liveWho: BranchCaller }> {
    const liveWho = who.current ? who.current() : who;
    if (!liveWho) throw new BranchRefusal("Your session ended before this coordination update could save.");
    const { registry } = this.opts;
    if (!registry.changeCoordination || !registry.coordination) throw new BranchRefusal(COORDINATION_UNAVAILABLE);
    const callerActor = coordinationActorOf(liveWho);
    if (!callerActor) throw new BranchRefusal("The model server can't tell who you are, so it can't sign a coordination update.");
    if (!opts.allowClosed && this.branch && !branchAcceptsEdits(this.branch.state)) throw new BranchRefusal(branchClosedMessage(this.branch.state));
    if (liveWho.lineage && isLineageStore(registry)) {
      const rows = await registry.rows(this.baseModelId);
      this.requireEditOn(rows, liveWho.lineage, this.branch?.branchId ?? firstLineId(rows));
    } else if (!liveWho.canWrite) {
      throw new BranchRefusal("You can view this model but not update coordination on this branch. Ask a project admin for editing access.");
    }
    // Enforce Main's manager-controlled routine coordination policy internally and fail-closed:
    // under `ask_each_time` (or if Main's policy cannot be read), unattended agent routine writes are refused.
    if (opts.routineWrite === true && callerActor.kind === "agent") {
      const policy = await this.coordinationPolicyRule(true);
      if (!policy || policy.routine === "ask_each_time") {
        throw new BranchRefusal(
          "This model requires person approval before each routine coordination update (Main policy: ask_each_time). Ask the controlling person to approve this update first.",
        );
      }
    }
    const actor = this.resolveActingActor(callerActor, opts.onBehalfOfAgent);
    return { callerActor, actor, liveWho };
  }

  private consumeCoordinationBudget(personId: string): void {
    const now = Date.now();
    let budget = this.coordinationBudgets.get(personId);
    if (!budget) this.coordinationBudgets.set(personId, (budget = new Budget(30, 0.5, now)));
    if (!budget.take(now)) throw new BranchRefusal("Too many coordination updates in a short burst. Wait a moment and try again.");
  }

  private async requireCoordinationWrite(
    who: BranchCaller,
    opts: { readonly allowClosed?: boolean; readonly routineWrite?: boolean; readonly onBehalfOfAgent?: { readonly agentId: string; readonly name: string } } = {},
  ): Promise<CoordinationActor> {
    const { callerActor, actor } = await this.verifyCoordinationWriteAccess(who, opts);
    this.consumeCoordinationBudget(callerActor.personId);
    return actor;
  }

  private async coordinationAnswer(
    requestId: string,
    who: BranchCaller,
    state: import("@permitzip/bim-kernel").CoordinationState,
    extra: {
      readonly sinceSeq?: number;
      readonly includeDone?: boolean;
      readonly focusLine?: string;
      readonly claimId?: string;
      readonly overlaps?: readonly { readonly claim: CoordinationClaim; readonly reasons: readonly string[]; readonly strength: "exact" | "partial" }[];
      readonly decisionId?: string;
      readonly message?: string;
      readonly claimWhere?: string;
      readonly fallbackClaimTitle?: string;
    } = {},
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    const liveWho = who.current ? who.current() : who;
    if (!liveWho) throw new BranchRefusal("Your session ended before the coordination board could be read.");
    const [readableLines, closedLines, mergedLines, policy] = await Promise.all([
      this.readableLineMap(liveWho),
      this.closedLineSet(),
      this.mergedLineSet(),
      this.coordinationPolicyRule(true),
    ]);
    const currentLine = this.branch?.branchId ?? MAIN_LINE_ID;
    const lineName = this.branch?.name ?? "Main";

    // Load live heads for readable open lines relevant to baseline-tracked dependencies (bounded to 24 lines in batches),
    // plus the current line's head for model-derived baseline parameter labels and display units.
    const liveHeads = new Map<string, ModelState>();
    const hasPendingCoordination = this.opts.hasPendingCoordination?.() === true;
    let allOpenReadableBranchesChecked = !hasPendingCoordination;
    const trackedIdsForDep = (d: import("@permitzip/bim-kernel").CoordinationDependency): readonly string[] | undefined =>
      d.elementIds && d.elementIds.length > 0 ? d.elementIds : d.kind === "question" && d.questionId ? [d.questionId] : undefined;
    const trackedFieldsForDep = (d: import("@permitzip/bim-kernel").CoordinationDependency): readonly string[] | undefined =>
      d.elementIds && d.elementIds.length > 0 ? d.fields : d.kind === "question" && d.questionId ? ["status", "answer"] : d.fields;
    const myBaselineDeps = state.dependencies.filter(
      (d) => d.line === currentLine && (d.baseline || d.baselinePresence) && (trackedIdsForDep(d)?.length ?? 0) > 0,
    );
    if (myBaselineDeps.length > 0 && this.opts.head) {
      const ownHead = await this.opts.head().catch(() => null);
      if (ownHead) liveHeads.set(currentLine, ownHead);
    }
    if (myBaselineDeps.length > 0 && this.opts.readLineHead) {
      const candidateLines = new Set<string>();
      if (
        extra.focusLine &&
        extra.focusLine !== currentLine &&
        readableLines.has(extra.focusLine) &&
        !closedLines.has(extra.focusLine)
      ) {
        candidateLines.add(extra.focusLine);
      }
      const normFieldTok = (f: string) =>
        f.trim().toLowerCase().replace(/^values\./, "").replace(/^typevalues\./, "").replace(/[\s-]+/g, "_");
      // Map watched element/type id -> Set of normalized watched fields, or `null` meaning whole-element watch (any field).
      const watchedFieldScope = new Map<string, Set<string> | null>();
      const addWatchedScope = (id: string, fields: readonly string[] | undefined, headForMeta?: ModelState) => {
        if (!fields || fields.length === 0) {
          watchedFieldScope.set(id, null);
          return;
        }
        const cur = watchedFieldScope.get(id);
        if (cur === null) return;
        const set = cur ?? new Set<string>();
        for (const f of fields) {
          set.add(normFieldTok(f));
          const dot = f.indexOf(".");
          if (dot > 0) set.add(normFieldTok(f.slice(dot + 1)));
          const metaLbl = headForMeta ? fieldMetaForElement(headForMeta, id, f)?.label : undefined;
          if (metaLbl) set.add(normFieldTok(metaLbl));
        }
        watchedFieldScope.set(id, set);
      };
      const absentWatchedIds = new Set<string>();
      for (const dep of myBaselineDeps) {
        const depIds = trackedIdsForDep(dep) ?? [];
        const depFields = trackedFieldsForDep(dep);
        if (dep.baselineLine && dep.baselineLine !== currentLine && readableLines.has(dep.baselineLine) && !closedLines.has(dep.baselineLine)) {
          candidateLines.add(dep.baselineLine);
        }
        if (dep.baselineFieldLines) {
          for (const fieldMap of Object.values(dep.baselineFieldLines)) {
            for (const srcLine of Object.values(fieldMap)) {
              if (srcLine && srcLine !== currentLine && readableLines.has(srcLine) && !closedLines.has(srcLine)) {
                candidateLines.add(srcLine);
              }
            }
          }
        }
        if (dep.baselinePresence) {
          for (const [elId, present] of Object.entries(dep.baselinePresence)) {
            if (present === false) absentWatchedIds.add(elId);
          }
        }
        if (dep.targetLine && dep.targetLine !== "any") {
          if (mergedLines.has(dep.targetLine)) {
            if (currentLine !== MAIN_LINE_ID && readableLines.has(MAIN_LINE_ID)) candidateLines.add(MAIN_LINE_ID);
          } else if (readableLines.has(dep.targetLine) && dep.targetLine !== currentLine && !closedLines.has(dep.targetLine)) {
            candidateLines.add(dep.targetLine);
          }
        } else {
          const ownHead = liveHeads.get(currentLine);
          for (const id of depIds) {
            addWatchedScope(id, depFields, ownHead);
            const curEl = ownHead?.elements[id];
            if (curEl && curEl.kind === "part") {
              const tid = (curEl as { typeId?: unknown }).typeId;
              if (typeof tid === "string" && tid.length > 0) addWatchedScope(tid, depFields, ownHead);
            }
          }
          for (const id of dep.derivedElementIds ?? []) addWatchedScope(id, depFields, ownHead);
        }
      }
      if (watchedFieldScope.size > 0) {
        for (const ev of state.events) {
          if (ev.sourceLine === currentLine || !readableLines.has(ev.sourceLine) || closedLines.has(ev.sourceLine)) continue;
          if (ev.kind !== "element_changed" && ev.kind !== "element_removed") continue;
          const hitIds: string[] = [];
          if (ev.elementId && watchedFieldScope.has(ev.elementId)) hitIds.push(ev.elementId);
          for (const cid of ev.connectedIds ?? []) {
            if (watchedFieldScope.has(cid)) hitIds.push(cid);
          }
          if (hitIds.length === 0) continue;
          if (ev.kind === "element_removed" || ev.created === true || ev.deltas.length === 0) {
            candidateLines.add(ev.sourceLine);
            continue;
          }
          for (const hid of hitIds) {
            const allowed = watchedFieldScope.get(hid);
            if (allowed === null) {
              candidateLines.add(ev.sourceLine);
              break;
            }
            if (
              allowed &&
              ev.deltas.some(
                (d) =>
                  d.field === "geometry" ||
                  allowed.has(normFieldTok(d.field)) ||
                  (d.label !== undefined && allowed.has(normFieldTok(d.label))),
              )
            ) {
              candidateLines.add(ev.sourceLine);
              break;
            }
          }
        }
        // Field-scoped durable `touchedByLine` preloading so unrelated field edits (e.g. 14 peers renaming a level
        // when only `elevationMm` is watched) never consume preload slots or break unrelated dependencies!
        for (const [ln, byEl] of Object.entries(state.touchedByLine ?? {})) {
          if (ln === currentLine || !readableLines.has(ln) || closedLines.has(ln)) continue;
          for (const [id, allowed] of watchedFieldScope) {
            const fMap = byEl[id];
            if (!fMap) continue;
            if (allowed === null || "__removed__" in fMap || "*" in fMap || (absentWatchedIds.has(id) && "__created__" in fMap)) {
              candidateLines.add(ln);
              break;
            }
            if (Object.keys(fMap).some((k) => k !== "__created__" && allowed.has(normFieldTok(k)))) {
              candidateLines.add(ln);
              break;
            }
          }
        }
        if (currentLine !== MAIN_LINE_ID && readableLines.has(MAIN_LINE_ID)) {
          candidateLines.add(MAIN_LINE_ID);
        }
      }
      for (const gapLine of Object.keys(state.historyGapLines ?? {})) {
        if (gapLine !== currentLine && readableLines.has(gapLine) && !closedLines.has(gapLine)) {
          candidateLines.add(gapLine);
        }
      }
      for (const ovLine of state.touchedOverflowLines ?? []) {
        if (ovLine !== currentLine && readableLines.has(ovLine) && !closedLines.has(ovLine)) {
          candidateLines.add(ovLine);
        }
      }
      const orderedCandidates = [...candidateLines];
      const MAX_PRELOAD_LINES = 24;
      if (orderedCandidates.length > MAX_PRELOAD_LINES) allOpenReadableBranchesChecked = false;
      const toLoad = orderedCandidates.slice(0, MAX_PRELOAD_LINES);
      for (let offset = 0; offset < toLoad.length; offset += 8) {
        await Promise.all(
          toLoad.slice(offset, offset + 8).map(async (lineId) => {
            try {
              const head = await this.opts.readLineHead?.(lineId);
              if (head) liveHeads.set(lineId, head);
              else allOpenReadableBranchesChecked = false;
            } catch {
              allOpenReadableBranchesChecked = false;
            }
          }),
        );
      }
    }

    // Codex B3: Re-check live caller session and branch readability AFTER async head reads so access
    // revoked while heads were loading can never leak into the returned view.
    const postWho = who.current ? who.current() : who;
    if (!postWho) throw new BranchRefusal("Your session ended before the coordination board could be read.");
    const postReadableLines = await this.readableLineMap(postWho);
    const postActor = coordinationActorOf(postWho);
    const isLocalOwner = postWho.actorId === "*" && postWho.canManage === undefined && postActor?.kind === "human";
    const view = buildCoordinationView(state, {
      line: currentLine,
      lineName,
      actor: postActor,
      readableLines: postReadableLines,
      closedLines,
      mergedLines,
      allowLocalOwnerConfirm: isLocalOwner,
      canManageRecords: postWho.canManage === true || isLocalOwner,
      canViewRestrictedSources: postWho.canViewRestrictedSources === true,
      allOpenReadableBranchesChecked,
      hasPendingCoordination,
      ...(liveHeads.size > 0
        ? {
            readLiveBaseline: (lineId, elementIds, fields) => {
              if (!postReadableLines.has(lineId)) return undefined;
              const head = liveHeads.get(lineId);
              return head ? captureElementBaseline(head, elementIds, fields) : undefined;
            },
            readLiveRevision: (lineId) => {
              if (!postReadableLines.has(lineId)) return undefined;
              const head = liveHeads.get(lineId);
              return head ? Number(head.revision) : undefined;
            },
            readLiveFieldMeta: (lineId, elementId, field) => {
              if (!postReadableLines.has(lineId)) return undefined;
              const head = liveHeads.get(lineId);
              return head ? fieldMetaForElement(head, elementId, field) : undefined;
            },
            readElementTypeId: (lineId, elementId) => {
              if (!postReadableLines.has(lineId)) return undefined;
              const head = liveHeads.get(lineId);
              const el = head?.elements[elementId];
              if (!el || (el as { deleted?: boolean }).deleted || el.kind !== "part") return undefined;
              const tid = (el as { typeId?: unknown }).typeId;
              return typeof tid === "string" && tid.length > 0 ? tid : undefined;
            },
          }
        : {}),
      ...(extra.sinceSeq !== undefined ? { sinceSeq: extra.sinceSeq } : {}),
      ...(extra.includeDone !== undefined ? { includeDone: extra.includeDone } : {}),
    });

    // Always project returned write-result objects AND response text strictly through the final access-filtered view (Codex R7 B4).
    const safeClaim = extra.claimId ? view.claims.find((c) => c.id === extra.claimId) : undefined;
    const safeDecision = extra.decisionId ? view.decisions.find((d) => d.id === extra.decisionId) : undefined;
    const visibleOverlaps = extra.overlaps
      ?.flatMap((o) => {
        if (!postReadableLines.has(o.claim.line) || closedLines.has(o.claim.line)) return [];
        const projected = view.claims.find((c) => c.id === o.claim.id);
        if (!projected) return [];
        return [{
          claim: projected,
          lineName: postReadableLines.get(projected.line) ?? (projected.line === MAIN_LINE_ID ? "Main" : projected.line),
          reasons: o.reasons,
          strength: o.strength,
        }];
      });
    const finalMessage = extra.claimWhere
      ? visibleOverlaps && visibleOverlaps.length > 0 && safeClaim?.leadClaimId
        ? `Recorded "${safeClaim.title}" on ${extra.claimWhere} as ${safeClaim.role}; an earlier claimant already leads overlapping work.`
        : `Recorded "${safeClaim?.title ?? extra.fallbackClaimTitle ?? "claim"}" on ${extra.claimWhere} as ${safeClaim?.role ?? "lead"}.`
      : extra.message;
    return {
      type: "coordination_state",
      requestId,
      view,
      policy: policy ?? coordinationPolicyOf(undefined),
      ...(safeClaim ? { claim: safeClaim } : {}),
      ...(visibleOverlaps && visibleOverlaps.length > 0 ? { overlaps: visibleOverlaps } : {}),
      ...(safeDecision ? { decision: safeDecision } : {}),
      ...(finalMessage ? { message: finalMessage } : {}),
    };
  }

  private async readCoordination(
    requestId: string,
    who: BranchCaller,
    sinceSeq?: number,
    includeDone?: boolean,
    focusLine?: string,
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    const { registry } = this.opts;
    if (!registry.coordination) throw new BranchRefusal(COORDINATION_UNAVAILABLE);
    const state = await registry.coordination(this.baseModelId);
    return this.coordinationAnswer(requestId, who, state, {
      ...(sinceSeq !== undefined ? { sinceSeq } : {}),
      ...(includeDone !== undefined ? { includeDone } : {}),
      ...(focusLine ? { focusLine } : {}),
    });
  }

  private requireCoordinationStore() {
    const registry = this.opts.registry;
    const read = registry.coordination;
    const change = registry.changeCoordination;
    if (!read || !change) throw new BranchRefusal("This model server does not keep a shared coordination board.");
    return {
      read: read.bind(registry),
      change: change.bind(registry),
    };
  }

  private async setCoordinationClaim(
    requestId: string,
    who: BranchCaller,
    claimInput: Extract<BranchClientMessage, { type: "coordination_claim_set" }>["claim"],
    claimId?: string,
    onBehalfOfAgent?: { readonly agentId: string; readonly name: string },
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    const actor = await this.requireCoordinationWrite(who, { allowClosed: claimInput === null, routineWrite: true, ...(onBehalfOfAgent ? { onBehalfOfAgent } : {}) });
    const { change } = this.requireCoordinationStore();
    const [readableLines, closedLines] = await Promise.all([this.readableLineMap(who), this.closedLineSet()]);
    const currentLine = this.branch?.branchId ?? MAIN_LINE_ID;
    const now = Date.now();
    const isLocalOwner = who.actorId === "*" && who.canManage === undefined && actor.kind === "human";
    if (claimInput === null) {
      let removed = 0;
      let refusal: string | null = null;
      const next = await change(this.baseModelId, (state) => {
        const res = removeCoordinationClaim(state, currentLine, actor, claimId, closedLines, who.canManage === true || isLocalOwner);
        if (!res.ok) {
          refusal = res.reason;
          return state;
        }
        removed = res.removed;
        return res.state;
      });
      if (refusal) throw new BranchRefusal(refusal);
      if (removed > 0) this.opts.onCoordinationChanged?.(Math.max(0, next.nextSeq - 1));
      return this.coordinationAnswer(requestId, who, next, {
        message: removed > 0 ? `Released ${removed} claim${removed === 1 ? "" : "s"} on ${this.branch ? `branch "${this.branch.name}"` : "Main"}.` : "No active claim of yours was found on this branch.",
      });
    }
    const problem = claimInputProblem(claimInput);
    if (problem) throw new BranchRefusal(problem);
    let savedClaim: CoordinationClaim | undefined;
    let overlaps: readonly { readonly claim: CoordinationClaim; readonly reasons: readonly string[]; readonly strength: "exact" | "partial" }[] = [];
    let refusal: string | null = null;
    const readableSet = new Set(readableLines.keys());
    const next = await change(this.baseModelId, (state) => {
      const res = upsertCoordinationClaim(
        state,
        {
          ...(claimInput.id ? { id: claimInput.id } : {}),
          line: currentLine,
          actor,
          title: claimInput.title,
          ...(claimInput.summary !== undefined ? { summary: claimInput.summary } : {}),
          ...(claimInput.status !== undefined ? { status: claimInput.status } : {}),
          ...(claimInput.role !== undefined ? { role: claimInput.role } : {}),
          ...(claimInput.scope !== undefined ? { scope: claimInput.scope } : {}),
          readableLines: readableSet,
          closedLines,
          canManage: who.canManage === true || isLocalOwner,
        },
        now,
        () => `claim-${randomUUID().slice(0, 10)}`,
      );
      if (!res.ok) {
        refusal = res.reason;
        return state;
      }
      savedClaim = res.claim;
      overlaps = res.overlaps;
      return res.state;
    });
    if (refusal) throw new BranchRefusal(refusal);
    this.opts.onCoordinationChanged?.(Math.max(0, next.nextSeq - 1));
    const where = this.branch ? `branch "${this.branch.name}"` : "Main";
    return this.coordinationAnswer(requestId, who, next, {
      ...(savedClaim ? { claimId: savedClaim.id } : {}),
      overlaps,
      includeDone: claimInput.status === "done",
      claimWhere: where,
      fallbackClaimTitle: claimInput.title,
    });
  }

  private resolveReadableLineRef(ref: string, readable: ReadonlyMap<string, string>): string | null {
    const trimmed = ref.trim();
    if (!trimmed) return null;
    if (trimmed.toLowerCase() === "any") return "any";
    if (trimmed.toLowerCase() === "main" && readable.has(MAIN_LINE_ID)) return MAIN_LINE_ID;
    if (readable.has(trimmed)) return trimmed;
    const lower = trimmed.toLowerCase();
    for (const [id, name] of readable) {
      if (name.trim().toLowerCase() === lower) return id;
    }
    return null;
  }

  private async setCoordinationDependencies(
    requestId: string,
    who: BranchCaller,
    items: Extract<BranchClientMessage, { type: "coordination_dependency_set" }>["items"],
    replace?: boolean,
    originScope?: "declared" | "auto",
    removeIds?: readonly string[],
    onBehalfOfAgent?: { readonly agentId: string; readonly name: string },
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    if (replace === true && items.length === 0) {
      throw new BranchRefusal(
        "replace: true requires at least one replacement dependency; use removeIds / removeDependencyIds to remove specific dependencies.",
      );
    }
    const actor = await this.requireCoordinationWrite(who, { routineWrite: true, ...(onBehalfOfAgent ? { onBehalfOfAgent } : {}) });
    const currentLine = this.branch?.branchId ?? MAIN_LINE_ID;
    const [readableLines, closedLines, mergedLines, currentHead, mainForkRev] = await Promise.all([
      this.readableLineMap(who),
      this.closedLineSet(),
      this.mergedLineSet(),
      this.opts.head ? this.opts.head() : Promise.resolve(null),
      this.mainForkRevisionOfCurrentBranch(),
    ]);
    const { read, change } = this.requireCoordinationStore();
    const currentState = items.length > 0 ? await read(this.baseModelId) : null;
    const isLocalOwner = who.actorId === "*" && who.canManage === undefined && actor.kind === "human";
    const advisories: string[] = [];
    // Atomic TOCTOU guards re-evaluated inside `change(...)` against live `state.events` (Codex R18 B2 & B3).
    const atomicEventGuards: ((events: readonly import("@permitzip/bim-kernel").CoordinationChangeEvent[]) => string | null)[] = [];

    // Validate & resolve targetLine / reviewFromLine against readable lines and capture baselines from the reviewed line.
    const enriched = await Promise.all(
      items.map(async (item) => {
        // Claude R7 B3: Only treat an item with `id` as a refresh when that dependency ALREADY exists on this line.
        const existingDep =
          item.id && currentState
            ? currentState.dependencies.find((d) => d.id === item.id && d.line === currentLine)
            : undefined;
        // Question-only dependencies watch their question element's `status` and `answer` for live drift & gap recovery (Codex R18 B3).
        const trackedElementIds: readonly string[] | undefined =
          item.elementIds && item.elementIds.length > 0
            ? item.elementIds
            : item.kind === "question" && item.questionId
              ? [item.questionId]
              : undefined;
        const trackedFields: readonly string[] | undefined =
          item.elementIds && item.elementIds.length > 0
            ? item.fields
            : item.kind === "question" && item.questionId
              ? ["status", "answer"]
              : item.fields;
        const existingTrackedIds: readonly string[] =
          existingDep?.elementIds && existingDep.elementIds.length > 0
            ? existingDep.elementIds
            : existingDep?.kind === "question" && existingDep.questionId
              ? [existingDep.questionId]
              : [];
        const existingTrackedFields: readonly string[] | undefined =
          existingDep?.elementIds && existingDep.elementIds.length > 0
            ? existingDep.fields
            : existingDep?.kind === "question" && existingDep.questionId
              ? ["status", "answer"]
              : existingDep?.fields;
        let resolvedTargetLine: string | undefined;
        if (item.targetLine !== undefined) {
          const resolved = this.resolveReadableLineRef(item.targetLine, readableLines);
          if (!resolved) {
            throw new BranchRefusal(`Target branch "${item.targetLine}" was not found or is not readable from your access.`);
          }
          resolvedTargetLine = resolved;
        }
        const depBaselineSeq = existingDep?.baselineSeq ?? 0;
        const latestStateSeq = currentState ? Math.max(0, currentState.nextSeq - 1) : 0;
        const legacyOverflowWatermark = Math.max(
          currentState?.historyGapSeq ?? 0,
          currentState?.trimmedBeforeSeq ?? 0,
          latestStateSeq,
        );
        const gapWatermarkOf = (ln: string): number => {
          if (!currentState) return 0;
          const tagged = currentState.historyGapLines?.[ln]?.[0] ?? 0;
          const legacyOv = currentState.touchedOverflowLines?.includes(ln) ? legacyOverflowWatermark : 0;
          return Math.max(tagged, legacyOv);
        };
        const existingElSet = new Set<string>(existingTrackedIds);
        const normScopeField = (f: string) => f.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
        const shortScopeField = (f: string) => (f.includes(".") ? f.slice(f.indexOf(".") + 1) : f);
        let scopeExpanded = false;
        if (existingDep && trackedElementIds && trackedElementIds.length > 0) {
          if (trackedElementIds.some((id) => !existingElSet.has(id))) {
            scopeExpanded = true;
          } else if (existingTrackedFields && existingTrackedFields.length > 0) {
            if (!trackedFields || trackedFields.length === 0) {
              scopeExpanded = true;
            } else {
              const existingTokens = new Set<string>();
              const addScopeTok = (raw: string | undefined) => {
                if (!raw) return;
                existingTokens.add(normScopeField(raw));
                existingTokens.add(normScopeField(shortScopeField(raw)));
              };
              for (const ef of existingTrackedFields) {
                addScopeTok(ef);
                if (currentHead) {
                  for (const elId of existingElSet) {
                    const meta = fieldMetaForElement(currentHead, elId, ef);
                    if (meta?.label) addScopeTok(meta.label);
                  }
                }
              }
              for (const [elId, bag] of Object.entries(existingDep.baseline ?? {})) {
                for (const bk of Object.keys(bag)) {
                  const bMeta = currentHead ? fieldMetaForElement(currentHead, elId, bk)?.label : undefined;
                  if (
                    existingTokens.has(normScopeField(bk)) ||
                    existingTokens.has(normScopeField(shortScopeField(bk))) ||
                    (bMeta !== undefined && existingTokens.has(normScopeField(bMeta)))
                  ) {
                    addScopeTok(bk);
                    addScopeTok(bMeta);
                  }
                }
              }
              for (const nf of trackedFields) {
                const directHit = existingTokens.has(normScopeField(nf)) || existingTokens.has(normScopeField(shortScopeField(nf)));
                let aliasHit = directHit;
                if (!aliasHit && currentHead) {
                  for (const elId of trackedElementIds) {
                    const meta = fieldMetaForElement(currentHead, elId, nf);
                    if (meta?.label && existingTokens.has(normScopeField(meta.label))) {
                      aliasHit = true;
                      break;
                    }
                  }
                }
                if (!aliasHit) {
                  scopeExpanded = true;
                  break;
                }
              }
            }
          }
        }
        const nextVerifiedGapLines: Record<string, number> = {};
        if (!scopeExpanded) {
          for (const [ln, seq] of Object.entries(existingDep?.verifiedGapLines ?? {})) {
            if (!closedLines.has(ln)) nextVerifiedGapLines[ln] = seq;
          }
        }
        let baselineSourceLine: string | undefined;
        let explicitBaselineSource = false;
        if (item.reviewFromLine !== undefined) {
          const resolved = this.resolveReadableLineRef(item.reviewFromLine, readableLines);
          if (!resolved || resolved === "any") {
            throw new BranchRefusal(`Review source branch "${item.reviewFromLine}" was not found or is not readable from your access.`);
          }
          baselineSourceLine = resolved;
          explicitBaselineSource = true;
        } else if (resolvedTargetLine && resolvedTargetLine !== "any" && resolvedTargetLine !== currentLine) {
          baselineSourceLine = resolvedTargetLine;
          explicitBaselineSource = true;
        } else if (existingDep && !scopeExpanded && currentState && trackedElementIds && trackedElementIds.length > 0) {
          // When refreshing an existing dependency without `reviewFromLine`, never auto-pick a line with an
          // unverified history gap (so a later normal edit on a gapped branch cannot skip gap verification).
          const probeDep = {
            kind: item.kind,
            ...(resolvedTargetLine ? { targetLine: resolvedTargetLine } : {}),
            ...(item.elementIds ? { elementIds: item.elementIds } : {}),
            ...(item.questionId ? { questionId: item.questionId } : {}),
            ...(item.decisionId ? { decisionId: item.decisionId } : {}),
            ...(existingDep.derivedElementIds ? { derivedElementIds: existingDep.derivedElementIds } : {}),
            ...(trackedFields ? { fields: trackedFields } : {}),
            ...(existingDep.baseline ? { baseline: existingDep.baseline } : {}),
            ...(existingDep.baselinePresence ? { baselinePresence: existingDep.baselinePresence } : {}),
          };
          for (let i = currentState.events.length - 1; i >= 0; i -= 1) {
            const ev = currentState.events[i];
            if (!ev) continue;
            if (existingDep.baselineSeq !== undefined && ev.seq <= existingDep.baselineSeq) break;
            if (ev.sourceLine === currentLine || !readableLines.has(ev.sourceLine) || closedLines.has(ev.sourceLine)) continue;
            if (gapWatermarkOf(ev.sourceLine) > (nextVerifiedGapLines[ev.sourceLine] ?? 0)) continue;
            if (ev.kind !== "element_changed" && ev.kind !== "element_removed") continue;
            if (eventMatchesDependency(ev, probeDep, mergedLines)) {
              baselineSourceLine = ev.sourceLine;
              break;
            }
          }
        }
        if (item.keepBaseline === true) {
          if (!existingDep) {
            throw new BranchRefusal(
              "keepBaseline: true can only acknowledge an existing dependency by id; omit keepBaseline when recording a new dependency.",
            );
          }
          if (item.reviewFromLine === undefined || !baselineSourceLine || baselineSourceLine === currentLine) {
            throw new BranchRefusal(
              "keepBaseline: true requires reviewFromLine naming another readable branch whose gap or change you are acknowledging.",
            );
          }
          if (scopeExpanded) {
            throw new BranchRefusal(
              "Cannot combine keepBaseline: true with adding newly watched elements or fields; save the expanded scope first and then verify open branches.",
            );
          }
        }
        const effTargetForGap =
          resolvedTargetLine && resolvedTargetLine !== "any"
            ? closedLines.has(resolvedTargetLine)
              ? mergedLines.has(resolvedTargetLine) && currentLine !== MAIN_LINE_ID && readableLines.has(MAIN_LINE_ID)
                ? MAIN_LINE_ID
                : undefined
              : resolvedTargetLine
            : undefined;
        const openOtherLines = [...readableLines.keys()].filter((ln) => ln !== currentLine && !closedLines.has(ln));
        const depGapLinesToVerify = new Set<string>();
        let depHasLegacyGap = false;
        if (currentState && !effTargetForGap && (trackedElementIds?.length || item.kind !== "decision")) {
          if (currentState.historyGapLines && Object.keys(currentState.historyGapLines).length > 0) {
            for (const ln of openOtherLines) {
              const wm = gapWatermarkOf(ln);
              if (wm > (nextVerifiedGapLines[ln] ?? 0)) depGapLinesToVerify.add(ln);
            }
            const maxTagged = Math.max(0, ...Object.values(currentState.historyGapLines).map((p) => p[0]));
            if ((currentState.historyGapSeq ?? 0) > maxTagged && (currentState.historyGapSeq ?? 0) > depBaselineSeq) {
              depHasLegacyGap = true;
            }
          } else if ((currentState.historyGapSeq ?? 0) > depBaselineSeq) {
            depHasLegacyGap = true;
          }
          for (const ln of currentState.touchedOverflowLines ?? []) {
            if (ln === currentLine || !readableLines.has(ln) || closedLines.has(ln)) continue;
            if (gapWatermarkOf(ln) > (nextVerifiedGapLines[ln] ?? 0)) depGapLinesToVerify.add(ln);
          }
          if (depHasLegacyGap) {
            for (const ln of openOtherLines) depGapLinesToVerify.add(ln);
          }
        }
        const callerBaselineSnap =
          currentHead && trackedElementIds && trackedElementIds.length > 0
            ? captureElementBaseline(currentHead, trackedElementIds, trackedFields)
            : undefined;
        const depHadHistoryGapOrTrim =
          existingDep !== undefined &&
          currentState !== null &&
          (depGapLinesToVerify.size > 0 ||
            depHasLegacyGap ||
            (currentState.trimmedBeforeSeq ?? 0) > depBaselineSeq);
        const keepExistingBaseline =
          item.keepBaseline === true && existingDep !== undefined && baselineSourceLine !== undefined;
        const noExplicitReviewTarget =
          existingDep !== undefined &&
          !explicitBaselineSource &&
          baselineSourceLine === undefined &&
          item.baseline === undefined &&
          item.expectedBaseline === undefined &&
          item.expectedPresence === undefined &&
          item.expectedSourceRevision === undefined &&
          item.keepBaseline !== true;
        const isOpenReverify = !scopeExpanded && noExplicitReviewTarget && (item.expectedEventSeq !== undefined || depHadHistoryGapOrTrim);
        const preserveExistingOnNoChange = noExplicitReviewTarget && !isOpenReverify;
        // Verify every unresolved gap/overflow line's live head BEFORE advancing `verifiedGapLines` on open re-verify.
        // If any gapped line differs on a watched field (and was not already reviewed at that value), refuse and
        // clearly offer BOTH adopting the branch (`reviewFromLine`) AND keeping the current baseline (`keepBaseline: true`).
        if (isOpenReverify && existingDep && (depGapLinesToVerify.size > 0 || depHasLegacyGap) && trackedElementIds && trackedElementIds.length > 0) {
          if (!this.opts.readLineHead) {
            throw new BranchRefusal(
              "Cannot verify open branches after a coordination publication gap without live branch heads. Review the changed branch explicitly with reviewFromLine.",
            );
          }
          const normVal = (v: unknown) => canonicalCoordinationJson(v);
          for (const gapLine of depGapLinesToVerify) {
            const gapHead = await this.opts.readLineHead(gapLine).catch(() => null);
            if (!gapHead) {
              const gapLabel = readableLines.get(gapLine) ?? gapLine;
              throw new BranchRefusal(
                `Could not read "${gapLabel}" to verify watched assumptions after a coordination history gap. Try again or review "${gapLabel}" explicitly with reviewFromLine.`,
              );
            }
            const gapSnap = captureElementBaseline(gapHead, trackedElementIds, trackedFields);
            const gapLabel = readableLines.get(gapLine) ?? (gapLine === MAIN_LINE_ID ? "Main" : gapLine);
            const gapFieldLabelOf = (elId: string, f: string): string | undefined =>
              fieldMetaForElement(gapHead, elId, f)?.label ??
              (currentHead ? fieldMetaForElement(currentHead, elId, f)?.label : undefined);
            const canonGapField = createCanonicalFieldResolver({
              ...(trackedFields ? { watchedFields: trackedFields } : {}),
              callerSnap: callerBaselineSnap,
              sourceSnap: gapSnap,
              fieldLabelOf: gapFieldLabelOf,
            });
            for (const elId of trackedElementIds) {
              const wasTrackedEl = existingElSet.has(elId);
              const existingBag = wasTrackedEl ? existingDep.baseline?.[elId] : undefined;
              const callerBag = callerBaselineSnap?.[elId];
              const basePres = wasTrackedEl
                ? (existingDep.baselinePresence?.[elId] ?? Boolean(existingBag))
                : callerBag !== undefined;
              const rawBaseBag = wasTrackedEl
                ? existingBag
                  ? { ...(callerBag ?? {}), ...existingBag }
                  : callerBag
                : callerBag;
              // Filter existing baseline keys through the requested canonical field scope so narrowing
              // a dependency (e.g. `["name", "elevationMm"]` -> `["name"]`) never checks dropped fields.
              let baseBag: Record<string, unknown> | undefined;
              if (rawBaseBag) {
                baseBag = {};
                for (const [f, v] of Object.entries(rawBaseBag)) {
                  const cf = canonGapField(elId, f);
                  if (!cf) continue;
                  if (!(cf in baseBag) || f === cf) baseBag[cf] = v;
                }
              }
              const gapBag = gapSnap[elId];
              const gapPres = gapBag !== undefined;
              if (basePres !== gapPres) {
                const remPres = existingDep.reviewedLinePresence?.[gapLine]?.[elId];
                if (remPres !== gapPres) {
                  throw new BranchRefusal(
                    `"${gapLabel}" has presence "${gapPres ? "present" : "absent"}" for "${elId}" (vs baseline "${basePres ? "present" : "absent"}") after a coordination history gap. Pass reviewFromLine: "${gapLine}" to adopt "${gapLabel}", or pass reviewFromLine: "${gapLine}" with keepBaseline: true to keep your current baseline.`,
                  );
                }
                continue;
              }
              if (!baseBag || !gapBag) continue;
              for (const [field, expectedVal] of Object.entries(baseBag)) {
                const metaLabel =
                  fieldMetaForElement(gapHead, elId, field)?.label ??
                  (currentHead ? fieldMetaForElement(currentHead, elId, field)?.label : undefined);
                const got = lookupBagValue(gapBag, field, metaLabel);
                const actualVal = got.found ? got.value : null;
                if (normVal(expectedVal) !== normVal(actualVal)) {
                  const remBag = existingDep.reviewedLineValues?.[gapLine]?.[elId];
                  const remGot = remBag ? lookupBagValue(remBag, field, metaLabel) : { found: false as const };
                  if (!remGot.found || normVal(remGot.value) !== normVal(actualVal)) {
                    throw new BranchRefusal(
                      `"${gapLabel}" has "${metaLabel ?? field}" = ${String(actualVal ?? "none")} (vs your baseline ${String(expectedVal ?? "none")}) after a coordination history gap. Pass reviewFromLine: "${gapLine}" to adopt "${gapLabel}", or pass reviewFromLine: "${gapLine}" with keepBaseline: true to keep your current baseline.`,
                    );
                  }
                }
              }
              if (!trackedFields || trackedFields.length === 0) {
                for (const [k, actualVal] of Object.entries(gapBag)) {
                  if (actualVal === undefined || actualVal === null) continue;
                  const metaLabel = fieldMetaForElement(gapHead, elId, k)?.label;
                  if (lookupBagValue(baseBag, k, metaLabel).found) continue;
                  const remBag = existingDep.reviewedLineValues?.[gapLine]?.[elId];
                  const remGot = remBag ? lookupBagValue(remBag, k, metaLabel) : { found: false as const };
                  if (!remGot.found || normVal(remGot.value) !== normVal(actualVal)) {
                    throw new BranchRefusal(
                      `"${gapLabel}" added "${metaLabel ?? k}" = ${String(actualVal)} (vs none in your baseline) after a coordination history gap. Pass reviewFromLine: "${gapLine}" to adopt "${gapLabel}", or pass reviewFromLine: "${gapLine}" with keepBaseline: true to keep your current baseline.`,
                    );
                  }
                }
              }
            }
            const wm = gapWatermarkOf(gapLine);
            if (wm > 0) nextVerifiedGapLines[gapLine] = Math.max(nextVerifiedGapLines[gapLine] ?? 0, wm);
          }
        }
        // Determine whether the explicitly adopted source branch currently has an unverified history gap
        // BEFORE advancing its verification watermark, so adoption uses the source's complete live watched state.
        const sourceHasGap =
          explicitBaselineSource &&
          !keepExistingBaseline &&
          baselineSourceLine !== undefined &&
          baselineSourceLine !== currentLine &&
          (depHasLegacyGap || gapWatermarkOf(baselineSourceLine) > (nextVerifiedGapLines[baselineSourceLine] ?? 0));
        // When explicitly reviewing one source line (adopting or with `keepBaseline: true`), mark ONLY that line
        // verified so another branch's unresolved publish gap is NEVER silently cleared.
        if (explicitBaselineSource && baselineSourceLine && baselineSourceLine !== currentLine) {
          const wm = gapWatermarkOf(baselineSourceLine);
          if (wm > 0) nextVerifiedGapLines[baselineSourceLine] = Math.max(nextVerifiedGapLines[baselineSourceLine] ?? 0, wm);
        }
        const closedUnmergedContributors = new Set<string>();
        if (existingDep) {
          const checkClosed = (ln: string | undefined) => {
            if (ln && ln !== currentLine && closedLines.has(ln) && !mergedLines.has(ln)) {
              closedUnmergedContributors.add(ln);
            }
          };
          checkClosed(existingDep.baselineLine);
          for (const fieldMap of Object.values(existingDep.baselineFieldLines ?? {})) {
            for (const ln of Object.values(fieldMap)) checkClosed(ln);
          }
        }
        let sourceHead: ModelState | null = currentHead;
        if (baselineSourceLine && this.opts.readLineHead) {
          const loaded = await this.opts.readLineHead(baselineSourceLine).catch(() => null);
          if (!loaded && explicitBaselineSource) {
            const lineLabel = readableLines.get(baselineSourceLine) ?? baselineSourceLine;
            throw new BranchRefusal(`Could not read ${lineLabel} to capture the reviewed baseline. Try again in a moment.`);
          }
          sourceHead = loaded ?? currentHead;
        }
        const currentBaselineSnap =
          sourceHead && trackedElementIds && trackedElementIds.length > 0
            ? sourceHead === currentHead
              ? callerBaselineSnap
              : captureElementBaseline(sourceHead, trackedElementIds, trackedFields)
            : undefined;
        // Claude R7 AX advisory: warn when a caller names an element id not found on the captured branch.
        if (sourceHead && item.elementIds && item.elementIds.length > 0) {
          const missingIds = item.elementIds.filter((id) => {
            const el = sourceHead.elements[id];
            return !el || (el as { deleted?: boolean }).deleted;
          });
          if (missingIds.length > 0 && advisories.length < 3) {
            advisories.push(`Note: element${missingIds.length === 1 ? "" : "s"} ${missingIds.slice(0, 3).map((id) => `"${id}"`).join(", ")} not found on the captured branch.`);
          }
        }
        const fieldLabelOf = (elId: string, field: string): string | undefined =>
          (sourceHead ? fieldMetaForElement(sourceHead, elId, field)?.label : undefined) ??
          (currentHead ? fieldMetaForElement(currentHead, elId, field)?.label : undefined);
        // Claude B2 / Codex B5 + Codex R8 B4 + Codex R11 B4 + Codex R12 B4: bind review baseline capture to the
        // complete watched snapshot shown using bidirectional canonical field resolution (`createCanonicalFieldResolver`
        // + `lookupBagValue`), so display-label aliases (`Operating weight` <-> `weight`) validate symmetrically!
        // Codex R13 B4: Validate explicit element presence map (`expectedPresence`) so closed-branch recovery
        // or peer reviews involving absent/deleted elements refuse cleanly if presence changed before saving!
        if (item.expectedPresence !== undefined) {
          const lineLabel = baselineSourceLine ? (readableLines.get(baselineSourceLine) ?? baselineSourceLine) : (this.branch?.name ?? "Main");
          const currentSnap = currentBaselineSnap ?? {};
          for (const [elId, expectedPresent] of Object.entries(item.expectedPresence)) {
            const actualPresent = elId in currentSnap;
            if (actualPresent !== expectedPresent) {
              throw new BranchRefusal(
                expectedPresent
                  ? `Watched element "${elId}" was removed on ${lineLabel} while you were reviewing. Refresh to inspect the latest state before saving.`
                  : `Watched element "${elId}" appeared on ${lineLabel} while you were reviewing. Refresh to inspect the latest values before saving.`,
              );
            }
          }
        }
        if (item.expectedBaseline !== undefined) {
          const lineLabel = baselineSourceLine ? (readableLines.get(baselineSourceLine) ?? baselineSourceLine) : (this.branch?.name ?? "Main");
          const currentSnap = currentBaselineSnap ?? {};
          const canonExpected = createCanonicalFieldResolver({
            ...(trackedFields ? { watchedFields: trackedFields } : {}),
            callerSnap: currentSnap,
            sourceSnap: currentSnap,
            fieldLabelOf,
          });
          const normalizeJson = (v: unknown) => canonicalCoordinationJson(v);
          // Closed-unmerged partial recovery scopes `recoveryBaseline` strictly to fields owned by closed-unmerged
          // branches (plus any brand-new fields absent from `existingDep.baseline`); preserved local/open-branch fields
          // are not recaptured and must not fail the reverse added-field guard (Codex R18 B4).
          const isClosedPartialRecovery =
            existingDep !== undefined &&
            closedUnmergedContributors.size > 0 &&
            (baselineSourceLine === undefined || baselineSourceLine === currentLine);
          const defaultExistingLine = existingDep?.baselineLine ?? currentLine;
          for (const [elId, expectedFields] of Object.entries(item.expectedBaseline)) {
            const actualFields = currentSnap[elId];
            if (!actualFields) {
              throw new BranchRefusal(
                `${lineLabel} no longer matches the reviewed values for ${elId}. Refresh to inspect the latest values before marking reviewed.`,
              );
            }
            for (const [field, expectedVal] of Object.entries(expectedFields)) {
              const resolvedKey = canonExpected(elId, field) ?? field;
              const metaLabel = fieldLabelOf(elId, resolvedKey) ?? fieldLabelOf(elId, field);
              const actualGot = lookupBagValue(actualFields, resolvedKey, metaLabel);
              const actualVal = actualGot.found ? actualGot.value : null;
              if (normalizeJson(expectedVal) !== normalizeJson(actualVal)) {
                throw new BranchRefusal(
                  `Watched value "${field}" on ${lineLabel} changed while you were reviewing. Refresh to inspect the latest values before marking reviewed.`,
                );
              }
            }
            // Symmetric reverse check for whole-element watches: reject if a brand-new non-null field
            // appeared on `actualFields` after the frozen review snapshot was captured (Codex R17 B2 & R18 B4).
            if (!trackedFields || trackedFields.length === 0) {
              const oldElBag = existingDep?.baseline?.[elId];
              const oldElOwners = existingDep?.baselineFieldLines?.[elId];
              for (const [actualField, actualVal] of Object.entries(actualFields)) {
                if (actualVal === undefined || actualVal === null) continue;
                const resolvedKey = canonExpected(elId, actualField) ?? actualField;
                const metaLabel = fieldLabelOf(elId, resolvedKey) ?? fieldLabelOf(elId, actualField);
                if (isClosedPartialRecovery && oldElBag) {
                  const oldGot = lookupBagValue(oldElBag, resolvedKey, metaLabel);
                  if (oldGot.found) {
                    const owner = oldElOwners?.[resolvedKey] ?? oldElOwners?.[actualField] ?? defaultExistingLine;
                    if (!closedUnmergedContributors.has(owner)) continue;
                  }
                }
                const expGot = lookupBagValue(expectedFields, resolvedKey, metaLabel);
                const expVal = expGot.found ? expGot.value : null;
                if (normalizeJson(expVal) !== normalizeJson(actualVal)) {
                  throw new BranchRefusal(
                    `Watched value "${actualField}" on ${lineLabel} changed while you were reviewing. Refresh to inspect the latest values before marking reviewed.`,
                  );
                }
              }
            }
          }
          for (const elId of Object.keys(currentSnap)) {
            if (!(elId in item.expectedBaseline)) {
              const wasPreviouslyAbsent = existingDep?.baselinePresence?.[elId] === false || !existingDep?.baseline?.[elId];
              if (wasPreviouslyAbsent) {
                throw new BranchRefusal(
                  `Watched element "${elId}" appeared on ${lineLabel} while you were reviewing. Refresh to inspect the latest values before marking reviewed.`,
                );
              }
            }
          }
        } else if (item.expectedSourceRevision !== undefined && sourceHead && Number(sourceHead.revision) !== item.expectedSourceRevision) {
          const lineLabel = baselineSourceLine ? (readableLines.get(baselineSourceLine) ?? baselineSourceLine) : (this.branch?.name ?? "Main");
          throw new BranchRefusal(
            `${lineLabel} changed from Rev ${item.expectedSourceRevision} to Rev ${sourceHead.revision} while you were reviewing. Refresh to inspect the latest values before marking reviewed.`,
          );
        }
        const derivedElementIds =
          sourceHead && item.elementIds && item.elementIds.length > 0
            ? expandDerivedWatchedElementIds(sourceHead, item.elementIds)
            : currentHead && item.elementIds && item.elementIds.length > 0
              ? expandDerivedWatchedElementIds(currentHead, item.elementIds)
              : undefined;
        // Codex R18 B2 & B3: Apply shared `eventMatchesDependency` guard to element, question, AND decision
        // dependencies, and re-run it atomically inside `change(...)` so concurrent handoffs/answers never get swallowed.
        const hasGuardTarget = Boolean(
          (trackedElementIds && trackedElementIds.length > 0) || item.questionId || item.decisionId,
        );
        if (item.expectedEventSeq !== undefined && hasGuardTarget) {
          const expectedEventSeq = item.expectedEventSeq;
          const watchDep = {
            kind: item.kind,
            ...(resolvedTargetLine ? { targetLine: resolvedTargetLine } : {}),
            ...(item.elementIds ? { elementIds: item.elementIds } : {}),
            ...(derivedElementIds ? { derivedElementIds } : {}),
            ...(trackedFields ? { fields: trackedFields } : {}),
            ...(item.questionId ? { questionId: item.questionId } : {}),
            ...(item.decisionId ? { decisionId: item.decisionId } : {}),
            ...(item.expectedBaseline ? { baseline: item.expectedBaseline } : {}),
          };
          const restrictToLine = resolvedTargetLine && resolvedTargetLine !== "any" ? resolvedTargetLine : undefined;
          const checkNewerEvents = (events: readonly import("@permitzip/bim-kernel").CoordinationChangeEvent[]): string | null => {
            const newerEv = events.find((ev) => {
              if (ev.seq <= expectedEventSeq || ev.sourceLine === currentLine || !readableLines.has(ev.sourceLine)) return false;
              if (restrictToLine && ev.sourceLine !== restrictToLine) return false;
              if (!eventMatchesDependency(ev, watchDep, mergedLines)) return false;
              // Skip a newer `element_changed` event on `baselineSourceLine` ONLY when every watched element AND
              // every matched delta field touched by `ev` was explicitly verified in `item.expectedBaseline`!
              if (item.expectedBaseline && baselineSourceLine && ev.sourceLine === baselineSourceLine && ev.kind === "element_changed") {
                const watchedIds = new Set<string>(trackedElementIds ?? []);
                const touchedWatched: string[] = [];
                if (ev.elementId && watchedIds.has(ev.elementId)) touchedWatched.push(ev.elementId);
                for (const cid of ev.connectedIds ?? []) {
                  if (watchedIds.has(cid) && !touchedWatched.includes(cid)) touchedWatched.push(cid);
                }
                if (touchedWatched.length === 0 && ev.elementId && (derivedElementIds ?? []).includes(ev.elementId)) {
                  for (const id of watchedIds) touchedWatched.push(id);
                }
                const normF = (f: string) => f.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
                const shortF = (f: string) => (f.includes(".") ? f.slice(f.indexOf(".") + 1) : f);
                const expBaseline = item.expectedBaseline;
                const currentSnap = currentBaselineSnap ?? {};
                const allVerified =
                  touchedWatched.length > 0 &&
                  touchedWatched.every((elId) => {
                    const expBag = expBaseline[elId];
                    const actBag = currentSnap[elId];
                    if (!expBag || !actBag) return false;
                    return ev.deltas.every((d) => {
                      const deltaLabel = d.label ?? fieldLabelOf(elId, d.field);
                      if (trackedFields && trackedFields.length > 0) {
                        const wanted = new Set(
                          trackedFields.flatMap((f) => {
                            const fl = fieldLabelOf(elId, f);
                            return [normF(f), normF(shortF(f)), ...(fl ? [normF(fl)] : [])];
                          }),
                        );
                        const matchesWatched =
                          wanted.has(normF(d.field)) ||
                          wanted.has(normF(shortF(d.field))) ||
                          (deltaLabel !== undefined && wanted.has(normF(deltaLabel)));
                        if (!matchesWatched) return true;
                      }
                      const expGot = lookupBagValue(expBag, d.field, deltaLabel);
                      if (!expGot.found) return false;
                      const actGot = lookupBagValue(actBag, d.field, deltaLabel);
                      const expVal = expGot.value === undefined ? null : expGot.value;
                      const actVal = actGot.found && actGot.value !== undefined ? actGot.value : null;
                      return canonicalCoordinationJson(expVal) === canonicalCoordinationJson(actVal);
                    });
                  });
                if (allVerified) return false;
              }
              return true;
            });
            if (!newerEv) return null;
            const where = readableLines.get(newerEv.sourceLine) ?? newerEv.sourceBranchName ?? newerEv.sourceLine;
            return `A newer cross-branch change (#${newerEv.seq} on ${where}) landed while you were reviewing. Refresh to inspect the latest values before marking reviewed.`;
          };
          if (currentState) {
            const earlyRefusal = checkNewerEvents(currentState.events);
            if (earlyRefusal) throw new BranchRefusal(earlyRefusal);
          }
          atomicEventGuards.push(checkNewerEvents);
        }
        // Claude R8 B1/B2/B3 + Codex R8 B1/B3/B4 + Claude R11 B2 + Codex R11/R12: compute exact merged baseline,
        // explicit presence, per-field source provenance, and per-branch reviewed checkpoints.
        const preserveExistingValues = preserveExistingOnNoChange || isOpenReverify || keepExistingBaseline;
        const reviewLineForMerge = preserveExistingValues
          ? (existingDep.baselineLine ?? currentLine)
          : (baselineSourceLine ?? currentLine);
        let baseline: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
        let baselinePresence: Readonly<Record<string, boolean>> | undefined;
        let baselineFieldLines: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined;
        let reviewedAbsentIds: readonly string[] | undefined;

        if (item.baseline !== undefined) {
          baseline = item.baseline;
          if (trackedElementIds && trackedElementIds.length > 0) {
            const pres: Record<string, boolean> = {};
            const fl: Record<string, Record<string, string>> = {};
            for (const elId of trackedElementIds) {
              const bag = item.baseline[elId];
              pres[elId] = bag !== undefined;
              fl[elId] = {};
              if (bag) {
                for (const f of Object.keys(bag)) fl[elId][f] = reviewLineForMerge;
              } else {
                fl[elId].__presence__ = reviewLineForMerge;
              }
            }
            baselinePresence = pres;
            baselineFieldLines = fl;
          }
        } else if (trackedElementIds && trackedElementIds.length > 0) {
          if (preserveExistingValues) {
            // Codex R12 B3: Explicit `preserveExisting: true` preserves EVERY existing baseline value (including
            // locally owned values on `currentLine`), dropping ONLY closed-unmerged owners and seeding brand-new fields.
            const merged = mergeReviewedBaselineDetailed({
              elementIds: trackedElementIds,
              ...(trackedFields ? { watchedFields: trackedFields } : {}),
              existingBaseline: existingDep.baseline,
              existingPresence: existingDep.baselinePresence,
              existingFieldLines: existingDep.baselineFieldLines,
              existingReviewedAbsent: existingDep.reviewedAbsentIds,
              existingBaselineLine: existingDep.baselineLine,
              existingReviewedLineValues: existingDep.reviewedLineValues,
              existingReviewedLinePresence: existingDep.reviewedLinePresence,
              existingReviewedLineSeq: existingDep.reviewedLineSeq,
              existingReviewedFieldSeq: existingDep.reviewedFieldSeq,
              existingReviewedPresenceSeq: existingDep.reviewedPresenceSeq,
              callerSnap: callerBaselineSnap,
              sourceSnap: undefined,
              callerLine: currentLine,
              reviewFromLine: existingDep.baselineLine ?? currentLine,
              modifiedByEl: new Map(),
              removedOnSource: new Set(),
              replaceAll: false,
              preserveExisting: true,
              ...(closedUnmergedContributors.size > 0 ? { closedUnmergedLines: closedUnmergedContributors } : {}),
              fieldLabelOf,
            });
            baseline = merged.baseline;
            baselinePresence = merged.baselinePresence;
            baselineFieldLines = merged.baselineFieldLines;
            reviewedAbsentIds = merged.reviewedAbsentIds.length > 0 ? merged.reviewedAbsentIds : undefined;
          } else {
            const isExplicitTarget = Boolean(resolvedTargetLine && resolvedTargetLine !== "any");
            const resolveTypeIdForSource = (elId: string): string | undefined => {
              const sEl = sourceHead?.elements[elId];
              if (sEl && !(sEl as { deleted?: boolean }).deleted && sEl.kind === "part") {
                const tid = (sEl as { typeId?: unknown }).typeId;
                if (typeof tid === "string" && tid.length > 0) return tid;
              }
              const cEl = currentHead?.elements[elId];
              if (cEl && !(cEl as { deleted?: boolean }).deleted && cEl.kind === "part") {
                const tid = (cEl as { typeId?: unknown }).typeId;
                if (typeof tid === "string" && tid.length > 0) return tid;
              }
              return undefined;
            };
            const modByEl =
              baselineSourceLine && currentState
                ? modifiedFieldsOnLine(
                    currentState.events,
                    baselineSourceLine,
                    currentState.touchedByLine,
                    trackedElementIds,
                    resolveTypeIdForSource,
                  )
                : new Map<string, ReadonlySet<string>>();
            const modSeqByEl =
              baselineSourceLine && currentState
                ? modifiedFieldsOnLineWithSeq(
                    currentState.events,
                    baselineSourceLine,
                    currentState.touchedByLine,
                    trackedElementIds,
                    resolveTypeIdForSource,
                  )
                : new Map<string, ReadonlyMap<string, number>>();
            const remOnSource =
              baselineSourceLine && currentState
                ? removedElementsOnLine(currentState.events, baselineSourceLine, currentState.touchedByLine)
                : new Set<string>();
            const remSeqOnSource =
              baselineSourceLine && currentState
                ? removedElementsOnLineWithSeq(currentState.events, baselineSourceLine, currentState.touchedByLine)
                : new Map<string, number>();
            const appSeqOnSource =
              baselineSourceLine && currentState
                ? appearedElementsOnLineWithSeq(currentState.events, baselineSourceLine, currentState.touchedByLine)
                : new Map<string, number>();
            const callerCreatedIds = new Set<string>();
            if (currentState?.touchedByLine?.[currentLine]) {
              for (const elId of trackedElementIds) {
                if ("__created__" in (currentState.touchedByLine[currentLine]?.[elId] ?? {})) {
                  callerCreatedIds.add(elId);
                }
              }
            }
            let mainSnapForGap: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
            if (sourceHasGap) {
              if (baselineSourceLine === MAIN_LINE_ID) {
                mainSnapForGap = currentBaselineSnap;
              } else if (currentLine === MAIN_LINE_ID) {
                mainSnapForGap = callerBaselineSnap;
              } else if (readableLines.has(MAIN_LINE_ID) && this.opts.readLineHead) {
                const loadedMain = await this.opts.readLineHead(MAIN_LINE_ID).catch(() => null);
                if (loadedMain) mainSnapForGap = captureElementBaseline(loadedMain, trackedElementIds, trackedFields);
              }
            }
            const merged = mergeReviewedBaselineDetailed({
              elementIds: trackedElementIds,
              ...(trackedFields ? { watchedFields: trackedFields } : {}),
              existingBaseline: existingDep?.baseline,
              existingPresence: existingDep?.baselinePresence,
              existingFieldLines: existingDep?.baselineFieldLines,
              existingReviewedAbsent: existingDep?.reviewedAbsentIds,
              existingBaselineLine: existingDep?.baselineLine,
              existingReviewedLineValues: existingDep?.reviewedLineValues,
              existingReviewedLinePresence: existingDep?.reviewedLinePresence,
              existingReviewedLineSeq: existingDep?.reviewedLineSeq,
              existingReviewedFieldSeq: existingDep?.reviewedFieldSeq,
              existingReviewedPresenceSeq: existingDep?.reviewedPresenceSeq,
              callerSnap: callerBaselineSnap,
              sourceSnap: currentBaselineSnap,
              callerLine: currentLine,
              reviewFromLine: reviewLineForMerge,
              modifiedByEl: modByEl,
              modifiedSeqByEl: modSeqByEl,
              removedOnSource: remOnSource,
              removedSeqOnSource: remSeqOnSource,
              appearedSeqOnSource: appSeqOnSource,
              replaceAll: isExplicitTarget,
              ...(sourceHasGap ? { sourceHasGap: true } : {}),
              ...(mainSnapForGap ? { mainSnap: mainSnapForGap } : {}),
              ...(callerCreatedIds.size > 0 ? { callerCreatedIds } : {}),
              expectedBaseline: item.expectedBaseline,
              ...(closedUnmergedContributors.size > 0 ? { closedUnmergedLines: closedUnmergedContributors } : {}),
              fieldLabelOf,
            });
            baseline = merged.baseline;
            baselinePresence = merged.baselinePresence;
            baselineFieldLines = merged.baselineFieldLines;
            reviewedAbsentIds = merged.reviewedAbsentIds.length > 0 ? merged.reviewedAbsentIds : undefined;
          }
        }

        // Snapshot fine-grained per-field and per-presence reviewed checkpoints for readable peer lines
        // (Claude R9 B2 & B3, Codex R9 B1 & B3, Codex R11 B3): each field and each element presence tracks its own
        // reviewed sequence independently using the shared bidirectional canonical field resolver.
        let reviewedLineValues: Record<string, Record<string, Record<string, unknown>>> | undefined;
        let reviewedLinePresence: Record<string, Record<string, boolean>> | undefined;
        let reviewedFieldSeq: Record<string, Record<string, Record<string, number>>> | undefined;
        let reviewedPresenceSeq: Record<string, Record<string, number>> | undefined;
        if (trackedElementIds && trackedElementIds.length > 0) {
          const watchedElSet = new Set<string>(trackedElementIds);
          const normKey = (f: string) => f.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
          const shortKey = (f: string) => (f.includes(".") ? f.slice(f.indexOf(".") + 1) : f);
          const canonFieldForEl = createCanonicalFieldResolver({
            ...(trackedFields ? { watchedFields: trackedFields } : {}),
            callerSnap: callerBaselineSnap,
            sourceSnap: currentBaselineSnap,
            fieldLabelOf,
          });

          reviewedLineValues = {};
          for (const [ln, byEl] of Object.entries(existingDep?.reviewedLineValues ?? {})) {
            if (closedUnmergedContributors.has(ln)) continue;
            for (const [el, bag] of Object.entries(byEl)) {
              if (!watchedElSet.has(el)) continue;
              const pruned: Record<string, unknown> = {};
              for (const [f, v] of Object.entries(bag)) {
                const cf = canonFieldForEl(el, f);
                if (cf && (!(cf in pruned) || f === cf)) pruned[cf] = v;
              }
              if (Object.keys(pruned).length > 0) {
                const lnMap = reviewedLineValues[ln] ?? (reviewedLineValues[ln] = {});
                lnMap[el] = pruned;
              }
            }
          }
          reviewedLinePresence = {};
          for (const [ln, byEl] of Object.entries(existingDep?.reviewedLinePresence ?? {})) {
            if (closedUnmergedContributors.has(ln)) continue;
            for (const [el, pres] of Object.entries(byEl)) {
              if (!watchedElSet.has(el)) continue;
              const lnMap = reviewedLinePresence[ln] ?? (reviewedLinePresence[ln] = {});
              lnMap[el] = pres;
            }
          }
          reviewedFieldSeq = {};
          for (const [ln, byEl] of Object.entries(existingDep?.reviewedFieldSeq ?? {})) {
            if (closedUnmergedContributors.has(ln)) continue;
            for (const [el, bag] of Object.entries(byEl)) {
              if (!watchedElSet.has(el)) continue;
              const pruned: Record<string, number> = {};
              for (const [f, s] of Object.entries(bag)) {
                const cf = canonFieldForEl(el, f);
                if (cf) pruned[cf] = Math.max(pruned[cf] ?? 0, s);
              }
              if (Object.keys(pruned).length > 0) {
                const lnMap = reviewedFieldSeq[ln] ?? (reviewedFieldSeq[ln] = {});
                lnMap[el] = pruned;
              }
            }
          }
          // Migrate any legacy coarse `reviewedLineSeq` entries to per-field/per-presence maps so nothing regresses.
          for (const [ln, legacySeq] of Object.entries(existingDep?.reviewedLineSeq ?? {})) {
            if (closedUnmergedContributors.has(ln)) continue;
            for (const [el, bag] of Object.entries(reviewedLineValues[ln] ?? {})) {
              for (const f of Object.keys(bag)) {
                const lnMap = reviewedFieldSeq[ln] ?? (reviewedFieldSeq[ln] = {});
                const elMap = lnMap[el] ?? (lnMap[el] = {});
                if (elMap[f] === undefined) elMap[f] = legacySeq;
              }
            }
          }
          reviewedPresenceSeq = {};
          for (const [ln, byEl] of Object.entries(existingDep?.reviewedPresenceSeq ?? {})) {
            if (closedUnmergedContributors.has(ln)) continue;
            for (const [el, s] of Object.entries(byEl)) {
              if (!watchedElSet.has(el)) continue;
              const lnMap = reviewedPresenceSeq[ln] ?? (reviewedPresenceSeq[ln] = {});
              lnMap[el] = s;
            }
          }
          for (const [ln, legacySeq] of Object.entries(existingDep?.reviewedLineSeq ?? {})) {
            if (closedUnmergedContributors.has(ln)) continue;
            for (const el of Object.keys(reviewedLinePresence[ln] ?? {})) {
              const lnMap = reviewedPresenceSeq[ln] ?? (reviewedPresenceSeq[ln] = {});
              if (lnMap[el] === undefined) lnMap[el] = legacySeq;
            }
          }

          if (!preserveExistingValues || keepExistingBaseline || scopeExpanded) {
            const reviewSeqNow = currentState ? Math.max(0, currentState.nextSeq - 1) : 0;
            const normJson = (v: unknown) => canonicalCoordinationJson(v);
            const oldBase = existingDep?.baseline ?? callerBaselineSnap ?? {};
            const oldPres: Record<string, boolean> = {};
            for (const elId of trackedElementIds) {
              oldPres[elId] = existingDep?.baselinePresence?.[elId] ?? Boolean(oldBase[elId]);
            }
            const peerLinesToCheck = new Set<string>();
            if (baselineSourceLine && baselineSourceLine !== currentLine && readableLines.has(baselineSourceLine)) {
              peerLinesToCheck.add(baselineSourceLine);
            }
            if (!keepExistingBaseline) {
              if (currentLine !== MAIN_LINE_ID && readableLines.has(MAIN_LINE_ID)) {
                peerLinesToCheck.add(MAIN_LINE_ID);
              }
              if (!preserveExistingValues) {
                for (const fieldMap of Object.values(existingDep?.baselineFieldLines ?? {})) {
                  for (const ln of Object.values(fieldMap)) {
                    if (ln && ln !== currentLine && readableLines.has(ln) && !closedLines.has(ln)) peerLinesToCheck.add(ln);
                  }
                }
                if (currentState) {
                  const watchedIds = new Set<string>([...trackedElementIds, ...(derivedElementIds ?? [])]);
                  for (const ev of currentState.events) {
                    if (ev.sourceLine === currentLine || !readableLines.has(ev.sourceLine) || closedLines.has(ev.sourceLine)) continue;
                    if ((ev.elementId && watchedIds.has(ev.elementId)) || (ev.connectedIds ?? []).some((id) => watchedIds.has(id))) {
                      peerLinesToCheck.add(ev.sourceLine);
                    }
                  }
                  for (const [ln, byEl] of Object.entries(currentState.touchedByLine ?? {})) {
                    if (ln === currentLine || !readableLines.has(ln) || closedLines.has(ln)) continue;
                    for (const id of watchedIds) {
                      if (id in byEl) {
                        peerLinesToCheck.add(ln);
                        break;
                      }
                    }
                  }
                }
              }
              if ((!existingDep || scopeExpanded) && !effTargetForGap) {
                for (const ln of depGapLinesToVerify) peerLinesToCheck.add(ln);
              }
              if (!preserveExistingValues && baselinePresence && Object.values(baselinePresence).some((p) => p === false)) {
                for (const ln of readableLines.keys()) {
                  if (ln !== currentLine && !closedLines.has(ln)) peerLinesToCheck.add(ln);
                }
              }
            }
            const peerHeads = new Map<string, ModelState>();
            if (baselineSourceLine && sourceHead && peerLinesToCheck.has(baselineSourceLine)) {
              peerHeads.set(baselineSourceLine, sourceHead);
            }
            if (this.opts.readLineHead) {
              const toFetch = [...peerLinesToCheck].filter((ln) => !peerHeads.has(ln)).slice(0, 24);
              await Promise.all(
                toFetch.map(async (ln) => {
                  const loaded = await this.opts.readLineHead?.(ln).catch(() => null);
                  if (loaded) peerHeads.set(ln, loaded);
                }),
              );
            }
            const revValsMap = reviewedLineValues;
            const revFSeqMap = reviewedFieldSeq;
            const revPresMap = reviewedLinePresence;
            const revPSeqMap = reviewedPresenceSeq;
            const recordFieldCheckpoint = (peerLine: string, elId: string, field: string, val: unknown) => {
              const lnVals = revValsMap[peerLine] ?? (revValsMap[peerLine] = {});
              const elVals = lnVals[elId] ?? (lnVals[elId] = {});
              elVals[field] = val;
              const lnSeqs = revFSeqMap[peerLine] ?? (revFSeqMap[peerLine] = {});
              const elSeqs = lnSeqs[elId] ?? (lnSeqs[elId] = {});
              elSeqs[field] = reviewSeqNow;
            };
            const clearFieldCheckpoint = (peerLine: string, elId: string, field: string) => {
              const elVals = revValsMap[peerLine]?.[elId];
              if (elVals) delete elVals[field];
              const elSeqs = revFSeqMap[peerLine]?.[elId];
              if (elSeqs) delete elSeqs[field];
            };
            const recordPresenceCheckpoint = (peerLine: string, elId: string, present: boolean) => {
              const lnPres = revPresMap[peerLine] ?? (revPresMap[peerLine] = {});
              lnPres[elId] = present;
              const lnPSeq = revPSeqMap[peerLine] ?? (revPSeqMap[peerLine] = {});
              lnPSeq[elId] = reviewSeqNow;
            };

            for (const [peerLine, peerHead] of peerHeads) {
              const peerSnap =
                peerLine === baselineSourceLine && currentBaselineSnap
                  ? currentBaselineSnap
                  : captureElementBaseline(peerHead, trackedElementIds, trackedFields);
              const isReviewedSource = peerLine === baselineSourceLine;
              const resolveTypeIdForPeer = (elId: string): string | undefined => {
                const pEl = peerHead.elements[elId];
                if (pEl && !(pEl as { deleted?: boolean }).deleted && pEl.kind === "part") {
                  const tid = (pEl as { typeId?: unknown }).typeId;
                  if (typeof tid === "string" && tid.length > 0) return tid;
                }
                const cEl = currentHead?.elements[elId];
                if (cEl && !(cEl as { deleted?: boolean }).deleted && cEl.kind === "part") {
                  const tid = (cEl as { typeId?: unknown }).typeId;
                  if (typeof tid === "string" && tid.length > 0) return tid;
                }
                return undefined;
              };
              const peerModSeq = currentState
                ? modifiedFieldsOnLineWithSeq(
                    currentState.events,
                    peerLine,
                    currentState.touchedByLine,
                    trackedElementIds,
                    resolveTypeIdForPeer,
                  )
                : undefined;
              const peerAppSeq = currentState ? appearedElementsOnLineWithSeq(currentState.events, peerLine, currentState.touchedByLine) : undefined;
              const peerRemSeq = currentState ? removedElementsOnLineWithSeq(currentState.events, peerLine, currentState.touchedByLine) : undefined;

              for (const elId of trackedElementIds) {
                const peerBag = peerSnap[elId];
                const peerPresent = peerBag !== undefined;
                const mergedPresent = baselinePresence?.[elId] ?? Boolean(baseline?.[elId]);
                if (isReviewedSource) {
                  if (keepExistingBaseline || peerPresent === mergedPresent || peerPresent === oldPres[elId]) {
                    recordPresenceCheckpoint(peerLine, elId, peerPresent);
                  }
                } else if (peerPresent === oldPres[elId]) {
                  // Only advance presence checkpoint if this peer did not have a newer post-review presence transition.
                  const prevPresSeq = reviewedPresenceSeq[peerLine]?.[elId];
                  const latestPresEv = Math.max(peerAppSeq?.get(elId) ?? 0, peerRemSeq?.get(elId) ?? 0);
                  if (prevPresSeq === undefined || latestPresEv <= prevPresSeq || reviewedLinePresence[peerLine]?.[elId] === peerPresent) {
                    recordPresenceCheckpoint(peerLine, elId, peerPresent);
                  }
                } else if (
                  !existingDep &&
                  !explicitBaselineSource &&
                  !peerPresent &&
                  mergedPresent &&
                  currentLine !== MAIN_LINE_ID &&
                  "__created__" in (currentState?.touchedByLine?.[currentLine]?.[elId] ?? {}) &&
                  !(elId in (currentState?.touchedByLine?.[peerLine] ?? {})) &&
                  !(peerLine !== MAIN_LINE_ID && (await this.isDescendantLine(peerLine, currentLine)))
                ) {
                  // For a newly created element exclusive to this branch, record expected absence on Main and
                  // non-descendant siblings so an overflowed Main or unrelated peer gap never nags `unverified`.
                  recordPresenceCheckpoint(peerLine, elId, false);
                }

                if (peerBag) {
                  if (isReviewedSource) {
                    const mergedBag = baseline?.[elId];
                    const mergedLinesForEl = baselineFieldLines?.[elId];
                    const checkpointedKeys = new Set<string>();
                    for (const [field, val] of Object.entries(peerBag)) {
                      const cf = canonFieldForEl(elId, field);
                      if (!cf) continue;
                      checkpointedKeys.add(cf);
                      const matchesMerged = mergedBag && cf in mergedBag && normJson(mergedBag[cf]) === normJson(val);
                      const oldGot = oldBase[elId] ? lookupBagValue(oldBase[elId], cf, fieldLabelOf(elId, cf)) : { found: false as const };
                      const matchesOld = oldGot.found && normJson(oldGot.value) === normJson(val);
                      if (keepExistingBaseline || matchesMerged || matchesOld || mergedLinesForEl?.[cf] === peerLine) {
                        recordFieldCheckpoint(peerLine, elId, cf, val);
                      }
                    }
                    // Symmetric cleared-field checkpoints: for keys present in `oldBase[elId]` or `mergedBag`
                    // that were cleared (`null`) on `peerBag`, checkpoint `null` so BOTH Adopt and Keep clear the alert!
                    const clearedCandidates = new Set<string>([
                      ...Object.keys(oldBase[elId] ?? {}),
                      ...Object.keys(mergedBag ?? {}),
                    ]);
                    for (const rawKey of clearedCandidates) {
                      const cf = canonFieldForEl(elId, rawKey);
                      if (!cf || checkpointedKeys.has(cf)) continue;
                      if (lookupBagValue(peerBag, cf, fieldLabelOf(elId, cf)).found) continue;
                      checkpointedKeys.add(cf);
                      const matchesMerged = mergedBag && cf in mergedBag && normJson(mergedBag[cf]) === normJson(null);
                      const oldGot = oldBase[elId] ? lookupBagValue(oldBase[elId], cf, fieldLabelOf(elId, cf)) : { found: false as const };
                      const matchesOld = oldGot.found && normJson(oldGot.value) === normJson(null);
                      if (keepExistingBaseline || matchesMerged || matchesOld || mergedLinesForEl?.[cf] === peerLine) {
                        recordFieldCheckpoint(peerLine, elId, cf, null);
                      }
                    }
                  } else if (oldBase[elId]) {
                    // Claude R10 #2 + Claude R11 #2 + Codex R12 B5 + Claude R13 B3 & #3 + Codex R13 B1:
                    // For a brand-new untargeted dependency created after a local edit, check per-field whether Main
                    // modified `(elId, cf)` (or its `part_type` id!) after `mainForkRev` (walking nested parent
                    // ancestry to the root fork from Main) using durable `touchedByLine`. An old publish gap on
                    // another branch or on Main before `mainForkRev` never poisons newly forked branches.
                    const isNewUntargetedMainPeer =
                      !existingDep &&
                      !explicitBaselineSource &&
                      peerLine === MAIN_LINE_ID &&
                      this.branch !== null &&
                      this.branch !== undefined;
                    const mainGapPair = currentState?.historyGapLines?.[MAIN_LINE_ID];
                    const hasLegacyUntaggedGap =
                      (currentState?.historyGapSeq ?? 0) > 0 &&
                      (!currentState?.historyGapLines ||
                        (currentState.historyGapSeq ?? 0) >
                          Math.max(0, ...Object.values(currentState.historyGapLines).map((p) => p[0])));
                    const mainHadGapAfterFork =
                      hasLegacyUntaggedGap ||
                      (mainGapPair !== undefined && (mainGapPair[1] === 0 || mainGapPair[1] > mainForkRev));
                    const mainTouchedIntact =
                      !mainHadGapAfterFork &&
                      !(currentState?.touchedOverflowLines?.includes(MAIN_LINE_ID) === true);
                    const elExtraTypeIds: string[] = [];
                    for (const h of [peerHead, currentHead]) {
                      const e = h?.elements[elId];
                      if (e && !(e as { deleted?: boolean }).deleted && e.kind === "part") {
                        const tid = (e as { typeId?: unknown }).typeId;
                        if (typeof tid === "string" && tid.length > 0 && !elExtraTypeIds.includes(tid)) elExtraTypeIds.push(tid);
                      }
                    }
                    const isMainFieldUnchangedSinceBranchBase = (cf: string): boolean =>
                      isNewUntargetedMainPeer &&
                      this.branch !== null &&
                      this.branch !== undefined &&
                      (Number(peerHead.revision) <= mainForkRev ||
                        (mainTouchedIntact &&
                          latestFieldRevisionOnLine(
                            currentState?.events ?? [],
                            MAIN_LINE_ID,
                            elId,
                            cf,
                            fieldLabelOf(elId, cf),
                            currentState?.touchedByLine,
                            elExtraTypeIds,
                          ) <= mainForkRev));
                    for (const [field, oldVal] of Object.entries(oldBase[elId])) {
                      const cf = canonFieldForEl(elId, field);
                      if (!cf) continue;
                      const peerGot = lookupBagValue(peerBag, cf, fieldLabelOf(elId, cf));
                      const peerVal = peerGot.found ? peerGot.value : null;
                      if (normJson(peerVal) === normJson(oldVal) || isMainFieldUnchangedSinceBranchBase(cf)) {
                        recordFieldCheckpoint(peerLine, elId, cf, peerVal);
                      } else {
                        const prevFieldSeq = reviewedFieldSeq[peerLine]?.[elId]?.[cf];
                        const latestFieldEv = Math.max(
                          peerModSeq?.get(elId)?.get(normKey(cf)) ?? 0,
                          peerModSeq?.get(elId)?.get(normKey(shortKey(cf))) ?? 0,
                          peerModSeq?.get(elId)?.get("*") ?? 0,
                        );
                        if (prevFieldSeq !== undefined && latestFieldEv > prevFieldSeq) {
                          clearFieldCheckpoint(peerLine, elId, cf);
                        }
                      }
                    }
                    // Claude R17 B3: For whole-element watches, if this branch cleared a field locally after
                    // branching from Main, checkpoint Main's unmodified pre-fork value so it stays `holds`
                    // while any post-fork edit on Main still alerts.
                    if (!trackedFields || trackedFields.length === 0) {
                      for (const [field, peerVal] of Object.entries(peerBag)) {
                        if (peerVal === undefined || peerVal === null) continue;
                        const cf = canonFieldForEl(elId, field);
                        if (!cf) continue;
                        if (lookupBagValue(oldBase[elId], cf, fieldLabelOf(elId, cf)).found) continue;
                        if (isMainFieldUnchangedSinceBranchBase(cf)) {
                          recordFieldCheckpoint(peerLine, elId, cf, peerVal);
                        }
                      }
                    }
                  }
                }
              }
              // For a newly created OR scope-expanded untargeted dependency while `peerLine` has an active gap/overflow
              // watermark, advance `nextVerifiedGapLines[peerLine]` ONLY when every watched element & field on `peerLine`
              // matched the new baseline (or was unchanged on Main since `mainForkRev`). A gapped peer holding
              // a different live value stays unverified instead of falsely reporting `holds`.
              if ((!existingDep || scopeExpanded) && !effTargetForGap && depGapLinesToVerify.has(peerLine)) {
                const wm = gapWatermarkOf(peerLine);
                let peerMatchesNewBaseline = wm > 0;
                const mainPeerHead = peerLine !== MAIN_LINE_ID ? peerHeads.get(MAIN_LINE_ID) : undefined;
                const mainPeerSnap = mainPeerHead ? captureElementBaseline(mainPeerHead, trackedElementIds, trackedFields) : undefined;
                const mainGapPairHere = currentState?.historyGapLines?.[MAIN_LINE_ID];
                const mainTouchedIntactHere =
                  !(mainGapPairHere !== undefined && (mainGapPairHere[1] === 0 || mainGapPairHere[1] > mainForkRev)) &&
                  !(currentState?.touchedOverflowLines?.includes(MAIN_LINE_ID) === true);
                for (const elId of trackedElementIds) {
                  if (!peerMatchesNewBaseline) break;
                  const newBag = baseline?.[elId];
                  const newPres = baselinePresence?.[elId] ?? Boolean(newBag);
                  const peerBag = peerSnap[elId];
                  const peerPres = peerBag !== undefined;
                  if (newPres !== peerPres) {
                    if (revPresMap[peerLine]?.[elId] === peerPres) continue;
                    peerMatchesNewBaseline = false;
                    break;
                  }
                  if (!newBag || !peerBag) continue;
                  const mainBagHere = mainPeerSnap?.[elId];
                  for (const [field, newVal] of Object.entries(newBag)) {
                    const cf = canonFieldForEl(elId, field);
                    if (!cf) continue;
                    const peerGot = lookupBagValue(peerBag, cf, fieldLabelOf(elId, cf));
                    const peerVal = peerGot.found ? peerGot.value : null;
                    if (normJson(peerVal) === normJson(newVal)) continue;
                    const remBag = revValsMap[peerLine]?.[elId];
                    const remGot = remBag ? lookupBagValue(remBag, cf, fieldLabelOf(elId, cf)) : { found: false as const };
                    if (remGot.found && normJson(remGot.value) === normJson(peerVal)) continue;
                    // If `peerLine` (not Main) still holds Main's unmodified pre-fork value while this branch
                    // made a local edit, `peerLine` did not diverge during its gap — checkpoint its inherited value.
                    if (mainBagHere && mainPeerHead && this.branch) {
                      const mainGot = lookupBagValue(mainBagHere, cf, fieldLabelOf(elId, cf));
                      const mainVal = mainGot.found ? mainGot.value : null;
                      const mainUnchanged =
                        Number(mainPeerHead.revision) <= mainForkRev ||
                        (mainTouchedIntactHere &&
                          latestFieldRevisionOnLine(
                            currentState?.events ?? [],
                            MAIN_LINE_ID,
                            elId,
                            cf,
                            fieldLabelOf(elId, cf),
                            currentState?.touchedByLine,
                          ) <= mainForkRev);
                      if (mainUnchanged && normJson(peerVal) === normJson(mainVal)) {
                        recordFieldCheckpoint(peerLine, elId, cf, peerVal);
                        continue;
                      }
                    }
                    peerMatchesNewBaseline = false;
                    break;
                  }
                  if (peerMatchesNewBaseline && (!trackedFields || trackedFields.length === 0)) {
                    for (const [k, peerVal] of Object.entries(peerBag)) {
                      if (peerVal === undefined || peerVal === null) continue;
                      const metaLabel = fieldMetaForElement(peerHead, elId, k)?.label;
                      if (lookupBagValue(newBag, k, metaLabel).found) continue;
                      const remBag = revValsMap[peerLine]?.[elId];
                      const remGot = remBag ? lookupBagValue(remBag, k, metaLabel) : { found: false as const };
                      if (remGot.found && normJson(remGot.value) === normJson(peerVal)) continue;
                      if (mainBagHere && mainPeerHead && this.branch) {
                        const cf = canonFieldForEl(elId, k);
                        if (cf) {
                          const mainGot = lookupBagValue(mainBagHere, cf, fieldLabelOf(elId, cf));
                          const mainVal = mainGot.found ? mainGot.value : null;
                          const mainUnchanged =
                            Number(mainPeerHead.revision) <= mainForkRev ||
                            (mainTouchedIntactHere &&
                              latestFieldRevisionOnLine(
                                currentState?.events ?? [],
                                MAIN_LINE_ID,
                                elId,
                                cf,
                                fieldLabelOf(elId, cf),
                                currentState?.touchedByLine,
                              ) <= mainForkRev);
                          if (mainUnchanged && normJson(peerVal) === normJson(mainVal)) {
                            recordFieldCheckpoint(peerLine, elId, cf, peerVal);
                            continue;
                          }
                        }
                      }
                      peerMatchesNewBaseline = false;
                      break;
                    }
                  }
                }
                if (peerMatchesNewBaseline) {
                  nextVerifiedGapLines[peerLine] = Math.max(nextVerifiedGapLines[peerLine] ?? 0, wm);
                }
              }
            }
          }
          // Clean out empty nested maps before storing.
          for (const [ln, byEl] of Object.entries(reviewedLineValues)) {
            for (const [el, bag] of Object.entries(byEl)) {
              if (Object.keys(bag).length === 0) delete byEl[el];
            }
            if (Object.keys(byEl).length === 0) delete reviewedLineValues[ln];
          }
          for (const [ln, byEl] of Object.entries(reviewedFieldSeq)) {
            for (const [el, bag] of Object.entries(byEl)) {
              if (Object.keys(bag).length === 0) delete byEl[el];
            }
            if (Object.keys(byEl).length === 0) delete reviewedFieldSeq[ln];
          }
          for (const [ln, byEl] of Object.entries(reviewedLinePresence)) {
            if (Object.keys(byEl).length === 0) delete reviewedLinePresence[ln];
          }
          for (const [ln, byEl] of Object.entries(reviewedPresenceSeq)) {
            if (Object.keys(byEl).length === 0) delete reviewedPresenceSeq[ln];
          }
          if (Object.keys(reviewedLineValues).length === 0) reviewedLineValues = undefined;
          if (Object.keys(reviewedLinePresence).length === 0) reviewedLinePresence = undefined;
          if (Object.keys(reviewedFieldSeq).length === 0) reviewedFieldSeq = undefined;
          if (Object.keys(reviewedPresenceSeq).length === 0) reviewedPresenceSeq = undefined;
        }

        const baselineRevision = preserveExistingValues
          ? existingDep.baselineRevision
          : item.baselineRevision ?? (sourceHead ? sourceHead.revision : currentHead ? currentHead.revision : undefined);
        let baselineLine = preserveExistingValues
          ? (existingDep.baselineLine ?? currentLine)
          : (baselineSourceLine ?? currentLine);
        // Never leave `baselineLine` pointing at a closed-unmerged branch once affected fields have been recaptured;
        // point at a surviving open contributor if any remain, else `currentLine` (Claude R11 B2).
        if (closedUnmergedContributors.has(baselineLine) || (baselineSourceLine === currentLine && closedUnmergedContributors.size > 0)) {
          let survivingOpenExternal: string | undefined;
          for (const fieldMap of Object.values(baselineFieldLines ?? {})) {
            for (const ln of Object.values(fieldMap)) {
              if (ln && ln !== currentLine && !closedUnmergedContributors.has(ln)) {
                survivingOpenExternal = ln;
                break;
              }
            }
            if (survivingOpenExternal) break;
          }
          baselineLine = survivingOpenExternal ?? currentLine;
        }
        const usedSourceMetadata =
          Boolean(baseline && Object.keys(baseline).length > 0) ||
          Boolean(baselinePresence && Object.keys(baselinePresence).length > 0) ||
          Boolean(derivedElementIds && derivedElementIds.length > 0) ||
          (baselineSourceLine !== undefined && baselineRevision !== undefined);
        const {
          reviewFromLine: _dropReview,
          expectedSourceRevision: _dropExpRev,
          expectedEventSeq: _dropExpSeq,
          expectedBaseline: _dropExpBase,
          expectedPresence: _dropExpPres,
          keepBaseline: _dropKeepBaseline,
          ...rest
        } = item;
        return {
          ...rest,
          ...(resolvedTargetLine !== undefined ? { targetLine: resolvedTargetLine } : {}),
          ...(derivedElementIds && derivedElementIds.length > 0 ? { derivedElementIds } : {}),
          origin: item.origin ?? ("declared" as const),
          ...(baseline && Object.keys(baseline).length > 0 ? { baseline } : {}),
          ...(baselinePresence && Object.keys(baselinePresence).length > 0 ? { baselinePresence } : {}),
          ...(reviewedAbsentIds && reviewedAbsentIds.length > 0 ? { reviewedAbsentIds } : {}),
          ...(baselineFieldLines && Object.keys(baselineFieldLines).length > 0 ? { baselineFieldLines } : {}),
          ...(reviewedLineValues ? { reviewedLineValues } : {}),
          ...(reviewedLinePresence ? { reviewedLinePresence } : {}),
          ...(reviewedFieldSeq ? { reviewedFieldSeq } : {}),
          ...(reviewedPresenceSeq ? { reviewedPresenceSeq } : {}),
          verifiedGapLines: nextVerifiedGapLines,
          ...(usedSourceMetadata ? { baselineLine } : {}),
          ...(baselineRevision !== undefined ? { baselineRevision } : {}),
          ...(preserveExistingOnNoChange ? { preserveBaselineSeq: true } : {}),
        };
      }),
    );

    const now = Date.now();
    let count = 0;
    let removedCount = 0;
    let refusal: string | null = null;
    // Revalidate write access immediately before persisting after async head reads (without double-consuming rate budget).
    await this.verifyCoordinationWriteAccess(who, { routineWrite: true, ...(onBehalfOfAgent ? { onBehalfOfAgent } : {}) });
    const next = await change(this.baseModelId, (state) => {
      for (const guard of atomicEventGuards) {
        const hit = guard(state.events);
        if (hit) {
          refusal = hit;
          return state;
        }
      }
      let working = state;
      if (removeIds && removeIds.length > 0) {
        const rem = removeCoordinationDependencies(working, currentLine, actor, removeIds, who.canManage === true || isLocalOwner);
        if (!rem.ok) {
          refusal = rem.reason;
          return state;
        }
        removedCount = rem.removed;
        working = rem.state;
      }
      if (enriched.length > 0 || replace) {
        const res = upsertCoordinationDependencies(
          working,
          {
            line: currentLine,
            actor,
            items: enriched,
            ...(replace !== undefined ? { replace } : {}),
            ...(originScope !== undefined ? { originScope } : {}),
            canManage: who.canManage === true || isLocalOwner,
          },
          now,
          () => `dep-${randomUUID().slice(0, 10)}`,
        );
        if (!res.ok) {
          refusal = res.reason;
          return state;
        }
        count = res.saved.length;
        working = res.state;
      }
      return working;
    });
    if (refusal) throw new BranchRefusal(refusal);
    this.opts.onCoordinationChanged?.(Math.max(0, next.nextSeq - 1));
    const where = this.branch ? `branch "${this.branch.name}"` : "Main";
    const parts: string[] = [];
    if (count > 0) parts.push(`Recorded ${count} dependenc${count === 1 ? "y" : "ies"} on ${where}.`);
    if (removedCount > 0) parts.push(`Removed ${removedCount} dependenc${removedCount === 1 ? "y" : "ies"} on ${where}.`);
    for (const adv of advisories) parts.push(adv);
    return this.coordinationAnswer(requestId, who, next, {
      message: parts.join(" ") || `Updated dependencies on ${where}.`,
    });
  }

  private async postCoordinationHandoff(
    requestId: string,
    who: BranchCaller,
    msg: Extract<BranchClientMessage, { type: "coordination_handoff" }>,
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    const actor = await this.requireCoordinationWrite(who, { routineWrite: true, ...(msg.onBehalfOfAgent ? { onBehalfOfAgent: msg.onBehalfOfAgent } : {}) });
    const currentLine = this.branch?.branchId ?? MAIN_LINE_ID;
    const headRev = this.opts.head ? (await this.opts.head()).revision : 0;
    const nowIso = new Date().toISOString();
    const { change } = this.requireCoordinationStore();
    const next = await change(this.baseModelId, (state) =>
      appendCoordinationEvents(state, [
        {
          id: `ev-${randomUUID().slice(0, 12)}`,
          sourceLine: currentLine,
          sourceBranchName: this.branch?.name ?? "Main",
          sourceRevision: headRev,
          actor,
          at: nowIso,
          kind: "handoff_note",
          ...(msg.elementIds?.[0] ? { elementId: msg.elementIds[0] } : {}),
          ...(msg.elementIds && msg.elementIds.length > 0 ? { connectedIds: msg.elementIds } : {}),
          deltas: [],
          ...(msg.affectedDisciplines ? { affectedDisciplines: msg.affectedDisciplines } : {}),
          ...(msg.affectedAreas ? { affectedAreas: msg.affectedAreas } : {}),
          summary: msg.summary.trim(),
          ...(msg.note?.trim() ? { note: msg.note.trim() } : {}),
        },
      ]).state,
    );
    this.opts.onCoordinationChanged?.(Math.max(0, next.nextSeq - 1));
    return this.coordinationAnswer(requestId, who, next, { message: `Shared coordination update: "${msg.summary.trim()}".` });
  }

  private async proposeDecision(
    requestId: string,
    who: BranchCaller,
    msg: Extract<BranchClientMessage, { type: "coordination_decision_propose" }>,
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    const actor = await this.requireCoordinationWrite(who, { routineWrite: true, ...(msg.onBehalfOfAgent ? { onBehalfOfAgent: msg.onBehalfOfAgent } : {}) });
    const problem = decisionInputProblem({ title: msg.title, decision: msg.decision, source: msg.source });
    if (problem) throw new BranchRefusal(problem);
    const currentLine = this.branch?.branchId ?? MAIN_LINE_ID;
    const readable = await this.readableLineMap(who);
    if (msg.questionLine && !readable.has(msg.questionLine)) {
      throw new BranchRefusal("You don't have access to the branch that holds that question.");
    }
    let resolvedQuestionLine = msg.questionLine;
    let questionText: string | undefined;
    if (msg.questionId && this.opts.readLineHead) {
      const candidates = msg.questionLine
        ? [msg.questionLine]
        : [currentLine, ...(currentLine !== MAIN_LINE_ID && readable.has(MAIN_LINE_ID) ? [MAIN_LINE_ID] : []), ...[...readable.keys()].filter((k) => k !== currentLine && k !== MAIN_LINE_ID).slice(0, 6)];
      let foundQuestion = false;
      for (const lineId of candidates) {
        if (!readable.has(lineId)) continue;
        const head = await this.opts.readLineHead(lineId).catch(() => null);
        const el = head?.elements[msg.questionId];
        if (el && el.kind === "question") {
          foundQuestion = true;
          resolvedQuestionLine = lineId;
          const rawText: unknown = Reflect.get(el, "text");
          if (typeof rawText === "string" && rawText.trim()) questionText = rawText.trim();
          break;
        }
      }
      if (!foundQuestion) {
        throw new BranchRefusal(`Question "${msg.questionId}" was not found on any readable branch.`);
      }
    }
    const now = Date.now();
    let proposed: import("@permitzip/bim-kernel").CoordinationDecision | undefined;
    let refusal: string | null = null;
    const { change } = this.requireCoordinationStore();
    const next = await change(this.baseModelId, (state) => {
      const res = proposeCoordinationDecision(
        state,
        {
          ...(msg.id ? { id: msg.id } : {}),
          line: currentLine,
          ...(msg.questionId ? { questionId: msg.questionId } : {}),
          ...(resolvedQuestionLine ? { questionLine: resolvedQuestionLine } : {}),
          ...(questionText ? { questionText } : {}),
          title: msg.title,
          decision: msg.decision,
          source: msg.source,
          ...(msg.affectsDisciplines ? { affectsDisciplines: msg.affectsDisciplines } : {}),
          ...(msg.affectsAreas ? { affectsAreas: msg.affectsAreas } : {}),
          ...(msg.elementIds ? { elementIds: msg.elementIds } : {}),
          actor,
        },
        now,
        () => `dec-${randomUUID().slice(0, 10)}`,
      );
      if (!res.ok) {
        refusal = res.reason;
        return state;
      }
      proposed = res.decision;
      return res.state;
    });
    if (refusal) throw new BranchRefusal(refusal);
    this.opts.onCoordinationChanged?.(Math.max(0, next.nextSeq - 1));
    return this.coordinationAnswer(requestId, who, next, {
      ...(proposed ? { decisionId: proposed.id } : {}),
      message: `Proposed decision "${proposed?.title ?? msg.title}" citing ${msg.source.title}. Waiting for confirmation by the controlling person.`,
    });
  }

  private async confirmDecision(
    requestId: string,
    who: BranchCaller,
    msg: Extract<BranchClientMessage, { type: "coordination_decision_confirm" }>,
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    // Validate identity, authority, proposal sequence, and question access BEFORE consuming rate budget or mutating anything.
    const { callerActor: actor, liveWho } = await this.verifyCoordinationWriteAccess(who);
    // Hard server-side invariant: agents cannot self-confirm or reject sourced decisions.
    if (actor.kind !== "human") {
      throw new BranchRefusal("Confirming or rejecting a sourced decision requires the controlling person's human confirmation; agents cannot confirm on their own.");
    }
    const readable = await this.readableLineMap(liveWho);
    const { read, change } = this.requireCoordinationStore();
    const preState = await read(this.baseModelId);
    const preTarget = preState.decisions.find((d) => d.id === msg.decisionId);
    if (!preTarget || !readable.has(preTarget.line) || (preTarget.questionLine && !readable.has(preTarget.questionLine))) {
      throw new BranchRefusal(`No pending decision "${msg.decisionId}" was found on any branch you can read.`);
    }
    if (preTarget.status !== "proposed") {
      throw new BranchRefusal(`Decision "${preTarget.title}" is already ${preTarget.status}.`);
    }
    if (msg.expectedSeq === undefined) {
      throw new BranchRefusal("Confirming or rejecting a sourced decision requires the reviewed proposal sequence number (`expectedSeq`). Reload the proposal and try again.");
    }
    if (preTarget.seq !== msg.expectedSeq) {
      throw new BranchRefusal(`Decision "${preTarget.title}" changed since you reviewed it (expected #${msg.expectedSeq}, current #${preTarget.seq}). Read the latest proposal and confirm again.`);
    }
    const isControllingPerson = actor.personId === preTarget.proposedBy.personId;
    const isLocalOwner = liveWho.actorId === "*" && liveWho.canManage === undefined && actor.kind === "human";
    if (!isControllingPerson && !isLocalOwner) {
      throw new BranchRefusal("Only the controlling person who owns this agent proposal can confirm or reject it.");
    }
    if (msg.shareSource === true && preTarget.source.restricted === true && !isControllingPerson && liveWho.canViewRestrictedSources !== true) {
      throw new BranchRefusal("You cannot share a restricted source you don't have access to.");
    }
    if (msg.outcome === "confirmed" && preTarget.questionId && this.opts.answerQuestionOnLine) {
      const qLine = preTarget.questionLine ?? preTarget.line;
      if (!(await this.canEditLine(liveWho, qLine))) {
        throw new BranchRefusal(`You don't have edit access on the branch holding question ${preTarget.questionId}, so confirming this decision cannot resolve it.`);
      }
    }

    // Consume rate budget ONCE after all pre-checks succeed, BEFORE reserving or mutating anything.
    this.consumeCoordinationBudget(actor.personId);

    const expectedSeq = msg.expectedSeq;
    // Codex B1 / Claude Important #3: Atomically reserve this exact proposal version with a per-attempt token
    // BEFORE submitting the question answer so ANY competing confirm, reject, or replacement (even by the same person) is refused.
    let lockToken: string | undefined;
    if (msg.outcome === "confirmed" && preTarget.questionId && this.opts.answerQuestionOnLine) {
      const candidateToken = randomUUID();
      let reserveRefusal: string | null = null;
      await change(this.baseModelId, (state) => {
        const res = reserveCoordinationDecisionConfirmation(
          state,
          { decisionId: msg.decisionId, expectedSeq, actor, token: candidateToken },
          Date.now(),
        );
        if (!res.ok) {
          reserveRefusal = res.reason;
          return state;
        }
        return res.state;
      });
      if (reserveRefusal) throw new BranchRefusal(reserveRefusal);
      lockToken = candidateToken;
    }

    // AC5: validate and answer the linked question idempotently while the proposal reservation is held.
    let questionResolution: import("@permitzip/bim-kernel").QuestionResolutionOutcome = "not_applicable";
    let questionResolutionNote: string | undefined;
    let questionNote = "";
    if (msg.outcome === "confirmed" && preTarget.questionId && this.opts.answerQuestionOnLine) {
      const qLine = preTarget.questionLine ?? preTarget.line;
      const sourceLabel =
        preTarget.source.restricted === true && msg.shareSource !== true
          ? "confirmed project decision"
          : `${preTarget.source.title}${preTarget.source.ref ? ` (${preTarget.source.ref})` : ""}`;
      const answerText = `${preTarget.decision} — Source: ${sourceLabel}`;
      let ans: { readonly ok: boolean; readonly alreadyAnswered?: boolean; readonly existingAnswer?: string; readonly reason?: string };
      try {
        ans = await this.opts.answerQuestionOnLine({
          lineId: qLine,
          questionId: preTarget.questionId,
          answer: answerText,
          ...(preTarget.questionText ? { expectedQuestionText: preTarget.questionText } : {}),
          actor: liveWho.actor ?? { id: actor.personId, name: actor.personName ?? actor.name, kind: "human" },
        });
      } catch (err) {
        if (lockToken) {
          const releaseToken = lockToken;
          await change(this.baseModelId, (state) => releaseCoordinationDecisionReservation(state, msg.decisionId, releaseToken)).catch(() => {});
        }
        throw err;
      }
      if (!ans.ok) {
        const sameAnswerAlreadyLanded =
          ans.alreadyAnswered === true &&
          typeof ans.existingAnswer === "string" &&
          ans.existingAnswer.trim() === answerText.trim();
        if (!sameAnswerAlreadyLanded) {
          if (lockToken) {
            const releaseToken = lockToken;
            await change(this.baseModelId, (state) => releaseCoordinationDecisionReservation(state, msg.decisionId, releaseToken)).catch(() => {});
          }
          if (ans.alreadyAnswered) {
            throw new BranchRefusal(
              `Question ${preTarget.questionId} was already answered${ans.existingAnswer ? ` ("${ans.existingAnswer.slice(0, 120)}")` : ""}. Reject this proposal or answer the question directly instead of contradicting the recorded answer.`,
            );
          }
          throw new BranchRefusal(ans.reason ?? `Could not record the answer on question ${preTarget.questionId}; the proposal remains pending so you can retry.`);
        }
      }
      questionResolution = "resolved";
      questionNote = ` Resolved question ${preTarget.questionId}.`;
    }

    // Revalidate current access right before mutating the shared board after async waits (NO second budget token consumed).
    const { liveWho: postWho } = await this.verifyCoordinationWriteAccess(who);
    const liveReadable = await this.readableLineMap(postWho);
    const now = Date.now();
    let confirmed: import("@permitzip/bim-kernel").CoordinationDecision | undefined;
    let refusalReason: string | null = null;
    const next = await change(this.baseModelId, (state) => {
      const target = state.decisions.find((d) => d.id === msg.decisionId);
      if (!target || !liveReadable.has(target.line) || (target.questionLine && !liveReadable.has(target.questionLine))) {
        refusalReason = `No pending decision "${msg.decisionId}" was found on any branch you can read.`;
        return state;
      }
      const stillControlling = actor.personId === target.proposedBy.personId;
      const stillLocalOwner = postWho.actorId === "*" && postWho.canManage === undefined && actor.kind === "human";
      if (!stillControlling && !stillLocalOwner) {
        refusalReason = "Only the controlling person who owns this agent proposal can confirm or reject it.";
        return state;
      }
      if (msg.shareSource === true && target.source.restricted === true && !stillControlling && postWho.canViewRestrictedSources !== true) {
        refusalReason = "You cannot share a restricted source you don't have access to.";
        return state;
      }
      const res = confirmCoordinationDecision(
        state,
        {
          decisionId: msg.decisionId,
          outcome: msg.outcome,
          actor,
          expectedSeq: msg.expectedSeq,
          ...(lockToken ? { lockToken } : {}),
          ...(msg.note !== undefined ? { note: msg.note } : {}),
          ...(msg.shareSource !== undefined ? { shareSource: msg.shareSource } : {}),
          ...(msg.outcome === "confirmed" && target.questionId ? { questionResolution, ...(questionResolutionNote ? { questionResolutionNote } : {}) } : {}),
          sourceBranchName: liveReadable.get(target.line) ?? (target.line === MAIN_LINE_ID ? "Main" : target.line),
        },
        now,
        () => `ev-${randomUUID().slice(0, 12)}`,
      );
      if (!res.ok) {
        refusalReason = res.reason;
        return state;
      }
      confirmed = res.decision;
      return res.state;
    });
    if (refusalReason) throw new BranchRefusal(refusalReason);

    this.opts.onCoordinationChanged?.(Math.max(0, next.nextSeq - 1));
    return this.coordinationAnswer(requestId, who, next, {
      ...(confirmed ? { decisionId: confirmed.id } : {}),
      message:
        msg.outcome === "confirmed"
          ? `Confirmed project decision "${confirmed?.title ?? msg.decisionId}".${questionNote}`
          : `Rejected proposed decision "${confirmed?.title ?? msg.decisionId}".`,
    });
  }

  private async ackCoordination(
    requestId: string,
    who: BranchCaller,
    ack: { readonly seenSeq?: number; readonly eventSeq?: number },
    onBehalfOfAgent?: { readonly agentId: string; readonly name: string },
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    const actor = await this.requireCoordinationWrite(who, {
      allowClosed: true,
      routineWrite: true,
      ...(onBehalfOfAgent ? { onBehalfOfAgent } : {}),
    });
    if (ack.seenSeq === undefined && ack.eventSeq === undefined) {
      throw new BranchRefusal("Provide seenSeq or eventSeq to mark coordination updates seen.");
    }
    const { change } = this.requireCoordinationStore();
    const currentLine = this.branch?.branchId ?? MAIN_LINE_ID;
    const next = await change(this.baseModelId, (state) => acknowledgeCoordinationSeq(state, currentLine, actor, ack, Date.now()));
    return this.coordinationAnswer(requestId, who, next, {
      message:
        ack.eventSeq !== undefined
          ? `Marked coordination update #${ack.eventSeq} seen.`
          : `Marked coordination updates seen through #${ack.seenSeq ?? 0}.`,
    });
  }

  /** The rule as it holds where this caller is. Undefined when it can't be read, or isn't theirs to read: never a guess. */
  private async approvalRule(who: BranchCaller): Promise<BranchApprovals | undefined> {
    const { registry, mainHead, head } = this.opts;
    const branch = this.branch;
    const read = branch ? mainHead : head;
    if (!read) return undefined;
    try {
      if (branch && isLineageStore(registry)) {
        const rows = await registry.rows(this.baseModelId);
        const row = rows.find((r) => r.lineage.id === branch.branchId);
        const root = rows.find((r) => r.lineage.parent === null);
        if (!row || !root) return undefined;
        // Private, shop and submittal copies ask whatever Main's rule says, so their readers hear only that.
        if (row.lineage.role !== "proposal") return "each_step";
        if (who.lineage && !rightsOn(who.lineage.rightsOf([root]), root.lineage.id).has("read")) return undefined;
      }
      return branchApprovalsOf((await read()).settings);
    } catch (err) {
      console.error("[bim-sync] reading the branch approval rule failed", { modelId: this.opts.modelId, err });
      return undefined;
    }
  }

  /** Only parent-aware branch lists and explicitly requested history lanes include nested forks. */
  private async readableBranches(store: LineageStore, lineage: PrincipalLineage, includeNested = false): Promise<BranchRef[]> {
    const rows = await store.rows(this.baseModelId);
    const byId = new Map(rows.map((r) => [r.lineage.id, r]));
    const lookup = lineageLookup(rows.map((r) => r.lineage));
    const out: { ref: BranchRef; at: string }[] = [];
    for (const row of rows) {
      const parent = row.lineage.parent ? byId.get(row.lineage.parent.lineageId) : undefined;
      const ref = lineageAsBranchRef(this.baseModelId, row.lineage, parent?.lineage);
      // Only parent-aware peers can safely display a stored fork of a fork.
      if (!ref && !(includeNested && parent?.lineage.parent)) continue;
      const chain = lineageChain(lookup, row.lineage.id).flatMap((l) => byId.get(l.lineage.id) ?? []);
      const rights = lineage.rightsOf(chain);
      if (!rightsOn(rights, row.lineage.id).has("read")) continue;
      // A direct grant on a child does not by itself disclose its parent.
      if (!ref && chain.some(({ lineage: ancestor }) => !rightsOn(rights, ancestor.id).has("read"))) continue;
      const branch = await this.opts.registry.get(lineageModelId(this.baseModelId, row.lineage)) ?? ref;
      if (branch) out.push({ ref: branch, at: row.lineage.createdAt });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at)).map((o) => o.ref);
  }

  private requireEditOn(rows: readonly LineageRow[], lineage: PrincipalLineage, lineageId: string): void {
    const byId = new Map(rows.map((r) => [r.lineage.id, r]));
    if (!byId.has(lineageId)) throw new BranchRefusal(NO_SUCH_COPY);
    const chain: LineageRow[] = lineageChain(lineageLookup(rows.map((r) => r.lineage)), lineageId).flatMap((l) => byId.get(l.lineage.id) ?? []);
    if (!rightsOn(lineage.rightsOf(chain), lineageId).has("edit")) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noEdit);
  }

  private requireReadOn(rows: readonly LineageRow[], principal: PrincipalLineage, id: string): LineageRow {
    const byId = new Map(rows.map(row => [row.lineage.id, row]));
    const target = byId.get(id);
    if (!target) throw new BranchRefusal(NO_SUCH_COPY);
    const chain = lineageChain(key => byId.get(key)?.lineage, id).flatMap(link => byId.get(link.lineage.id) ?? []);
    if (!rightsOn(principal.rightsOf(chain), id).has("read")) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noRead);
    return target;
  }

  private async branchHistoryOf(branchId: string, who: BranchCaller): Promise<{ readonly history: HistoryReader; readonly branch: BranchRef }> {
    if (who.lineage && isLineageStore(this.opts.registry)) {
      this.requireReadOn(await this.opts.registry.rows(this.baseModelId), who.lineage, branchId);
    }
    return this.openBranchHistory(branchId);
  }

  private async openBranchHistory(branchId: string): Promise<{ readonly history: HistoryReader; readonly branch: BranchRef }> {
    if (!this.opts.historyOfBranch) throw new BranchRefusal("This model server can compare with Main only.");
    const found = await this.opts.historyOfBranch(branchId);
    if (!found) throw new BranchRefusal(NO_SUCH_COPY);
    return found;
  }

  /** On a copy the wire name "main" selects its live parent. A grant on the child need not include it. */
  private async mainHistory(who: BranchCaller): Promise<HistoryReader> {
    const branch = this.branch;
    if (!branch) return this.opts.history;
    const { main, registry } = this.opts;
    if (!main) throw new BranchRefusal(NOT_ON_A_BRANCH);
    if (!who.lineage) return main;
    if (!isLineageStore(registry)) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noRead);
    const rows = await registry.rows(this.baseModelId);
    const parent = rows.find(row => row.lineage.id === branch.branchId)?.lineage.parent;
    if (!parent) throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noRead);
    const target = this.requireReadOn(rows, who.lineage, parent.lineageId);
    // Pin a nested read to the authorized copy even if a concurrent rebase changes the live parent.
    if (target.lineage.parent && this.opts.historyOfBranch) return (await this.openBranchHistory(target.lineage.id)).history;
    return main;
  }
}
