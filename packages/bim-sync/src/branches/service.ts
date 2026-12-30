import {
  DISCARD_ON_MAIN,
  ForkHistoryError,
  HISTORY_MAIN_LINEAGE_ID,
  MERGE_INTO_MAIN_REFUSED,
  MERGE_REVERSAL_ALREADY_REVERSED_REFUSAL,
  MergeSelectionError,
  defaultReversalBranchName,
  mergeIntoConflictWords,
  mergeResolutionWords,
  mergeReversalChangeCounts,
  mergeReversalConflictWords,
  mergeReversalHasWrites,
  carryingCutShortWords,
  notDeletedWords,
  acknowledgeCoordinationSeq,
  appendCoordinationEvents,
  asElementId,
  branchAcceptsEdits,
  branchApprovalsOf,
  branchClosedMessage,
  branchModelId,
  buildCoordinationView,
  canonicalCoordinationJson,
  captureWatch,
  ownValuesMoved,
  claimInputProblem,
  confirmCoordinationDecision,
  coordinationPolicyOf,
  decisionInputProblem,
  forkSteps,
  MAIN_LINE_ID,
  findCoordinationDependency,
  handoffRefusal,
  markCoordinationShared,
  mergeIntoPlanHasWrites,
  parseAgentSubject,
  parseBranchModelId,
  proposeCoordinationDecision,
  releaseClaimsOnClosedLine,
  releaseCoordinationDecisionReservation,
  removeCoordinationClaim,
  removeCoordinationDependencies,
  reserveCoordinationDecisionConfirmation,
  sha256HexOf,
  summarizeChangeset,
  upsertCoordinationClaim,
  upsertCoordinationDependencies,
  type Actor,
  type BranchApprovals,
  type BranchBase,
  type BranchRef,
  type CoordinationActor,
  type CoordinationClaim,
  type CoordinationDecision,
  type CoordinationPolicy,
  type CoordinationState,
  type HistoryCommitSummary,
  type MergeResolution,
  type ModelState,
  type QuestionResolutionOutcome,
} from "@permitzip/bim-kernel";
const randomUUID = (): string => globalThis.crypto.randomUUID();
import { commonAncestor, LineageError, lineageChain, lineageLookup, lineageModelId, mergeTarget, ROOT_LINEAGE_ID } from "@permitzip/bim-kernel/lineages";
import { agentOnBehalfOf } from "../agent-principal";
import { Budget } from "../budget";
import { answerCoverage, COVERAGE_WORDS, CoverageRefusal } from "./coverage";
import { planDependencySave, readableLine, type DependencyInput, type DependencySaveContext } from "./coordination-dependencies";
import { lineNow, linesAbove, questionHomes, boardLines, closedLinesOf, LineReader, mergedIntoOf, unsharedLines, type BoardLine, type LineReads } from "./coordination-lines";
import { BRANCH_EDIT_REQUIRED, type BranchClientMessage, type BranchServerMessage } from "./protocol";
import { answerUndoHistory } from "./undo-history";
import { idsChangedBetween, idsChangedMainVsBranch, type HistoryReader } from "./history";
import { BranchRefusal, refusalNames, type BranchRegistry } from "./registry";
import { computeBranchMergeInto, type BranchMergeIntoHost } from "./merge-into";
import { computeMergeReversal, type BranchReverseMergeHost } from "./reverse-merge";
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

/** A review host serializes branch recovery against decisions and stages related records only after authorization. */
export type ReopenReview = (id: string, restore: (beforeSave?: () => void) => Promise<BranchRef>) => Promise<BranchRef>;

export interface BranchServiceOptions {
  /** Null disables reopening when a merge provider cannot retire old proposals. */
  readonly reopenReview?: ReopenReview | null;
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
  /** On a branch: Main's settings now, for its branch approval and coordination rules. Absent: the branch list doesn't say them. */
  readonly mainHead?: () => Promise<Pick<ModelState, "settings">>;
  /** On a branch: pull/rebase Main's latest changes into this open branch, optionally resolving conflicts. */
  readonly rebase?: (
    who: BranchCaller,
    resolutions?: readonly MergeResolution[],
  ) => Promise<Omit<Extract<BranchServerMessage, { type: "branch_rebase_result" }>, "type" | "requestId">>;
  /** #1339: branch-to-branch merges (`branch_merge_into`) and forks from a named branch. Absent: not served (an older host). */
  readonly mergeInto?: BranchMergeIntoHost;
  /** #1488: reviewed merge reversal (`branch_reverse_merge`) proposing a reversal branch from Main history. Absent: not served. */
  readonly reverseMerge?: BranchReverseMergeHost;
  /**
   * `rebase` moves a branch whose parent already merged onto the line the parent merged into
   * (re-parent on merge), so `onto: "main"` is served for a branch whose parent line merged into Main.
   * Absent: a branch started from another branch rebases onto that branch only.
   */
  readonly rebaseReparents?: boolean;
  /** #2793: reads other branches' watched elements for coordination. Absent: a dependency on another branch stays unverified. */
  readonly lineReads?: LineReads;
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
/** #1488 words. */
export const MERGE_REVERSAL_UNAVAILABLE = "Reversing a merge from history isn't available on this model server yet. Ask your administrator to update the server.";
export const MERGE_REVERSAL_STALE = (expected: number, actual: number) =>
  `Main moved from Rev ${expected} to Rev ${actual} since this reversal was previewed. Preview the reversal again for fresh review.`;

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

/** The one person using a local development server without signing in. */
function isLocalOwnerOf(who: BranchCaller, actor: CoordinationActor | null): boolean {
  return who.actorId === "*" && who.canManage === undefined && actor?.kind === "human";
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

  /** This service previews and starts reviewed reversal branches for Main merges (#1488). */
  servesMergeReversal(): boolean {
    return this.opts.reverseMerge !== undefined;
  }

  /** Only Main can reopen proposals. Hosts that discard fork history must not advertise it. */
  servesReopen(): boolean {
    return !this.branch && this.opts.registry.reopen !== undefined && this.opts.reopenReview !== null;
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
      if (err instanceof MergeSelectionError || err instanceof BranchRefusal || err instanceof ForkHistoryError || err instanceof CoverageRefusal || err instanceof LineageError) return { type: "request_refused", requestId, reason: err.message, ...refusalNames(err) };
      console.error("[bim-sync] branch request failed", { type: msg.type, modelId: this.opts.modelId, err });
      return { type: "request_refused", requestId, reason: REQUEST_FAILED };
    }
  }

  private async answer(msg: BranchClientMessage, who: BranchCaller, visibleRevision?: (head: number) => number): Promise<BranchServerMessage> {
    const { requestId } = msg;
    const registry = this.opts.registry;
    switch (msg.type) {
      case "branch_list": {
        const [approvals, coordinationPolicy] = await Promise.all([this.approvalRule(who), this.hearsMainRules(who).then((hears) => (hears ? this.coordinationPolicyRule(false) : undefined))]);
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
      case "branch_reopen": {
        if (!this.servesReopen() || !registry.reopen) throw new BranchRefusal("Reopen a closed branch from Main on a server that supports reopening.");
        if (!who.canWrite) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
        const reopen = registry.reopen.bind(registry);
        const restore = (beforeSave?: () => void) => reopen(branchModelId(this.baseModelId, msg.branchId), chain => {
          const caller = who.current ? who.current() : who;
          if (!caller?.canWrite || caller.actorId !== who.actorId || (who.lineage && !caller.lineage)) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);
          if (!caller.lineage) return;
          // Closed copies are read-only. Evaluate existing grants with only the target open.
          const rights = caller.lineage.rightsOf(chain.map((row, i) => i ? row : { ...row, lineage: { ...row.lineage, state: "open" } }));
          if (chain.some(row => !rightsOn(rights, row.lineage.id).has("read")) || !rightsOn(rights, msg.branchId).has("edit")) {
            throw new BranchRefusal(LINEAGE_RIGHTS_WORDS.noEdit);
          }
        }, beforeSave);
        const branch = this.opts.reopenReview ? await this.opts.reopenReview(msg.branchId, restore) : await restore();
        return { type: "branch_saved", requestId, branch: await this.withParent(branch) };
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
      case "branch_reverse_merge":
        return this.reverseMerge(msg, who);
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

  private async closedLineSet(): Promise<ReadonlySet<string>> {
    const branches = await this.opts.registry.list(this.baseModelId);
    const closed = new Set<string>();
    for (const b of branches) {
      if (!branchAcceptsEdits(b.state)) closed.add(b.branchId);
    }
    return closed;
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
    state: CoordinationState,
    extra: {
      readonly sinceSeq?: number;
      readonly includeDone?: boolean;
      readonly focusLine?: string;
      readonly claimId?: string;
      readonly overlaps?: readonly { readonly claim: CoordinationClaim; readonly reasons: readonly string[]; readonly strength: "exact" | "partial" }[];
      readonly decisionId?: string;
      readonly message?: string;
      /** Ids of the other branches `message` names, and the message without them. */
      readonly namedLines?: readonly string[];
      readonly plainMessage?: string;
      readonly claimWhere?: string;
      readonly fallbackClaimTitle?: string;
    } = {},
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    const liveWho = who.current ? who.current() : who;
    if (!liveWho) throw new BranchRefusal("Your session ended before the coordination board could be read.");
    const currentLine = this.branch?.branchId ?? MAIN_LINE_ID;
    const [lines, readableBefore, revisions, policy, own] = await Promise.all([
      boardLines(this.opts.registry, this.baseModelId),
      this.readableLineMap(liveWho),
      this.lineRevisions(),
      this.coordinationPolicyRule(true),
      this.opts.head?.(),
    ]);
    const focusLine = extra.focusLine === undefined ? undefined : readableLine(extra.focusLine, readableBefore);
    if (focusLine === null) throw new BranchRefusal(`Focus branch "${extra.focusLine}" was not found or is not readable from your access.`);
    const readings = await this.lineReader(lines, readableBefore).readFor(currentLine, state, (dep, watch) => own !== undefined && ownValuesMoved(dep, watch, captureWatch(own, watch)), revisions);

    // Access can end while other branches are read, so the answer shows only what is readable both before and after.
    const postWho = who.current ? who.current() : who;
    if (!postWho) throw new BranchRefusal("Your session ended before the coordination board could be read.");
    const postReadableLines = new Map([...(await this.readableLineMap(postWho))].filter(([id]) => readableBefore.has(id)));
    const postActor = coordinationActorOf(postWho);
    const isLocalOwner = isLocalOwnerOf(postWho, postActor);
    const closedLines = closedLinesOf(lines);
    const view = buildCoordinationView(state, {
      line: currentLine,
      lineName: this.branch?.name ?? "Main",
      actor: postActor,
      readableLines: postReadableLines,
      closedLines,
      mergedInto: mergedIntoOf(lines),
      startedFrom: new Map(linesAbove(lines, currentLine).map((above) => [above.line, above.revision])),
      allowLocalOwnerConfirm: isLocalOwner,
      canManageRecords: postWho.canManage === true || isLocalOwner,
      canViewRestrictedSources: postWho.canViewRestrictedSources === true,
      ...(own ? { own } : {}),
      readings,
      unsharedLines: unsharedLines(state, lines, revisions),
      ...(focusLine ? { focusLine } : {}),
      ...(extra.sinceSeq !== undefined ? { sinceSeq: extra.sinceSeq } : {}),
      ...(extra.includeDone !== undefined ? { includeDone: extra.includeDone } : {}),
    });

    // Always project returned write-result objects AND response text strictly through the final access-filtered view.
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
      ...(extra.namedLines && extra.namedLines.length > 0 ? { namedLines: extra.namedLines, ...(extra.plainMessage ? { plainMessage: extra.plainMessage } : {}) } : {}),
    };
  }

  private lineReader(lines: ReadonlyMap<string, BoardLine>, readable: ReadonlyMap<string, string>): LineReader {
    return new LineReader(this.opts.lineReads ?? { lineHistory: async () => null, lineRevisions: async () => new Map() }, lines, (id) => readable.has(id));
  }

  /** Null: they couldn't be read, so every branch a dependency could disagree with is read instead. */
  private async lineRevisions(): Promise<ReadonlyMap<string, number> | null> {
    try {
      return (await this.opts.lineReads?.lineRevisions()) ?? null;
    } catch (err: unknown) {
      console.error("[bim-sync] reading the branches' latest revisions failed", { baseModelId: this.baseModelId, err });
      return null;
    }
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
      /** A board that starts now has nothing to catch up on: every branch counts as shared up to where it is. */
      change: async (baseModelId: string, mutate: (state: CoordinationState) => CoordinationState): Promise<CoordinationState> => {
        const started = (await read.call(registry, baseModelId)).publishedRevisions !== undefined;
        const revisions = started ? null : await this.lineRevisions();
        return change.call(registry, baseModelId, (state) => mutate(revisions && !state.publishedRevisions ? markCoordinationShared(state, Object.fromEntries(revisions)) : state));
      },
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
    const isLocalOwner = isLocalOwnerOf(who, actor);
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

  private async setCoordinationDependencies(
    requestId: string,
    who: BranchCaller,
    items: readonly DependencyInput[],
    replace?: boolean,
    originScope?: "declared" | "auto",
    removeIds?: readonly string[],
    onBehalfOfAgent?: { readonly agentId: string; readonly name: string },
  ): Promise<Extract<BranchServerMessage, { type: "coordination_state" }>> {
    if (replace === true && items.length === 0) {
      throw new BranchRefusal("replace: true requires at least one replacement dependency; use removeIds / removeDependencyIds to remove specific dependencies.");
    }
    const access = { routineWrite: true, ...(onBehalfOfAgent ? { onBehalfOfAgent } : {}) };
    const actor = await this.requireCoordinationWrite(who, access);
    const { read, change } = this.requireCoordinationStore();
    const line = this.branch?.branchId ?? MAIN_LINE_ID;
    const lineName = this.branch?.name ?? "Main";
    // A dependency is worked out from what it holds now, so it is worked out again if someone else saves it meanwhile.
    for (let attempt = 1; ; attempt += 1) {
      const canManage = who.canManage === true || isLocalOwnerOf(who, actor);
      const state = await read(this.baseModelId);
      const [lines, readable, revisions, head] = await Promise.all([boardLines(this.opts.registry, this.baseModelId), this.readableLineMap(who), this.lineRevisions(), this.opts.head?.() ?? null]);
      const context: DependencySaveContext = { line, lineName, actor, canManage, state, head, lines, readable, revisions, reader: this.lineReader(lines, readable) };
      const planned = await Promise.all(items.map((item) => planDependencySave(item, context)));
      // Access can end while other branches are read.
      const { liveWho } = await this.verifyCoordinationWriteAccess(who, access);
      const stillReadable = await this.readableLineMap(liveWho);
      if ([...readable.keys()].some((id) => !stillReadable.has(id))) throw new BranchRefusal("Your access changed while this was being saved. Try again.");

      let count = 0;
      let savedIds: readonly string[] = [];
      let removed = 0;
      let refusal: string | null = null;
      let overtaken = false;
      const next = await change(this.baseModelId, (current) => {
        overtaken = planned.some(({ basedOn, input }) => {
          const now = basedOn ? current.dependencies.find((dep) => dep.id === basedOn.id) : findCoordinationDependency(current.dependencies, line, actor, input, canManage);
          return canonicalCoordinationJson(now ?? null) !== canonicalCoordinationJson(basedOn ?? null);
        });
        if (overtaken) return current;
        const kept = removeCoordinationDependencies(current, line, actor, removeIds ?? [], canManage);
        if (!kept.ok) {
          refusal = kept.reason;
          return current;
        }
        removed = kept.removed;
        if (planned.length === 0) return kept.state;
        const saved = upsertCoordinationDependencies(
          kept.state,
          { line, actor, items: planned.map((each) => each.input), ...(replace !== undefined ? { replace } : {}), ...(originScope !== undefined ? { originScope } : {}), canManage },
          Date.now(),
          () => `dep-${randomUUID().slice(0, 10)}`,
        );
        if (!saved.ok) {
          refusal = saved.reason;
          return current;
        }
        count = saved.saved.length;
        savedIds = saved.saved.map((dep) => dep.id);
        return saved.state;
      });
      if (refusal) throw new BranchRefusal(refusal);
      if (overtaken) {
        if (attempt < 4) continue;
        throw new BranchRefusal("This dependency keeps changing while it is being saved. Refresh and try again.");
      }
      this.opts.onCoordinationChanged?.(Math.max(0, next.nextSeq - 1));
      const where = this.branch ? `branch "${this.branch.name}"` : "Main";
      const words = (n: number) => `${n} dependenc${n === 1 ? "y" : "ies"} on ${where}.`;
      const did = [...(count > 0 ? [`Recorded ${words(count)}`] : []), ...(removed > 0 ? [`Removed ${words(removed)}`] : [])];
      const ids = savedIds.length > 0 && items.some((item) => item.id === undefined) ? [`${savedIds.length === 1 ? "Its id is" : "Their ids are"} ${savedIds.join(", ")}.`] : [];
      const parts = [...did, ...planned.flatMap((each) => each.notes), ...ids];
      // The same without the notes that name another branch, for a host that doesn't let this caller open it.
      const plain = [...did, ...planned.flatMap((each) => (each.namedLines.length > 0 ? [] : each.notes)), ...ids].join(" ") || `Updated dependencies on ${where}.`;
      const named = new Set(planned.flatMap((each) => each.namedLines));
      const recorded = new Set(savedIds.filter((_, i) => items[i]?.reviewFromLine === undefined && items[i]?.expectedAssumption === undefined));
      const answer = await this.coordinationAnswer(requestId, who, next, { message: parts.join(" ") || `Updated dependencies on ${where}.` });
      // Saving a dependency accepts only this branch's values, so say what already differs elsewhere and how to review it.
      const waiting = answer.view.dependencies.flatMap((dep) => {
        const [source] = recorded.has(dep.id) && dep.status === "changed" ? (dep.sources ?? []) : [];
        if (!source) return [];
        named.add(source.line);
        return [`"${dep.assumption}" (${dep.id}) already differs on "${source.lineName}". Review it: branches.reviewDependency(ctx, { id: "${dep.id}", from: "${source.lineName}", accept: "theirs" | "ours" }).`];
      });
      named.delete(line);
      const message = [answer.message, ...waiting].join(" ");
      return { ...answer, message, ...(named.size > 0 ? { namedLines: [...named], plainMessage: plain } : {}) };
    }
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
    const lines = await boardLines(this.opts.registry, this.baseModelId);
    const now = (id: string) => lineNow(lines, id);
    let refusal: string | null = null;
    const next = await change(this.baseModelId, (state) => {
      refusal = handoffRefusal(state, currentLine, now);
      if (refusal) return state;
      return appendCoordinationEvents(state, [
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
      ], undefined, now).state;
    });
    if (refusal) throw new BranchRefusal(refusal);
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
    const lines = await boardLines(this.opts.registry, this.baseModelId);
    const named = msg.questionLine === undefined ? undefined : readableLine(msg.questionLine, readable);
    if (named === null) throw new BranchRefusal(`Question branch "${msg.questionLine}" was not found or is not readable from your access.`);
    let resolvedQuestionLine = named === undefined ? undefined : lineNow(lines, named);
    if (named !== undefined && resolvedQuestionLine === undefined) throw new BranchRefusal(`"${readable.get(named) ?? msg.questionLine}" closed without merging, so its questions can't be answered.`, [named]);
    let questionText: string | undefined;
    if (msg.questionId && this.opts.lineReads) {
      const reader = this.lineReader(lines, readable);
      const candidates = resolvedQuestionLine ? [resolvedQuestionLine] : [...lines.values()].filter((line) => line.state === "open" && readable.has(line.id)).map((line) => line.id);
      const holds = new Map<string, { readonly text: string; readonly open: boolean; readonly canAnswer: boolean }>();
      await Promise.all(
        candidates.map(async (id) => {
          const el = (await reader.read(id, [msg.questionId ?? ""]))?.live.elements[msg.questionId ?? ""];
          if (el?.kind === "question") holds.set(id, { text: el.text.trim(), open: el.status !== "answered", canAnswer: await this.canEditLine(who, id) });
        }),
      );
      const homes = questionHomes(lines, holds, currentLine);
      if (homes.length === 0) throw new BranchRefusal(`Question "${msg.questionId}" was not found on ${resolvedQuestionLine ? `"${readable.get(resolvedQuestionLine) ?? resolvedQuestionLine}"` : "any readable branch"}.`, resolvedQuestionLine ? [resolvedQuestionLine] : []);
      if (homes.length > 1) throw new BranchRefusal(`Question "${msg.questionId}" was asked on several branches: ${homes.map((id) => `"${readable.get(id) ?? id}"`).sort().join(", ")}. Say which one with questionLine.`, homes);
      resolvedQuestionLine = homes[0];
      questionText = holds.get(resolvedQuestionLine ?? "")?.text || undefined;
    }
    const now = Date.now();
    let proposed: CoordinationDecision | undefined;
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
    const isLocalOwner = isLocalOwnerOf(liveWho, actor);
    if (!isControllingPerson && !isLocalOwner) {
      throw new BranchRefusal("Only the controlling person who owns this agent proposal can confirm or reject it.");
    }
    if (msg.shareSource === true && preTarget.source.restricted === true && !isControllingPerson && liveWho.canViewRestrictedSources !== true) {
      throw new BranchRefusal("You cannot share a restricted source you don't have access to.");
    }
    // The branch that asked may have merged since: its question went with it.
    const askedOn = preTarget.questionLine ?? preTarget.line;
    const qLine = lineNow(await boardLines(this.opts.registry, this.baseModelId), askedOn);
    if (msg.outcome === "confirmed" && preTarget.questionId && this.opts.answerQuestionOnLine) {
      if (qLine === undefined) {
        throw new BranchRefusal(`"${readable.get(askedOn) ?? askedOn}" closed without merging, so its question can't be answered. Reject this proposal, then propose the decision again without the question.`, [askedOn]);
      }
      if (!(await this.canEditLine(liveWho, qLine))) {
        const where = readable.get(qLine) ?? qLine;
        throw new BranchRefusal(`Confirming this answers question ${preTarget.questionId} on "${where}", and you can't edit "${where}". Ask for edit access, or propose the decision again with questionLine naming a branch you can edit.`, [qLine]);
      }
    }

    // Consume rate budget ONCE after all pre-checks succeed, BEFORE reserving or mutating anything.
    this.consumeCoordinationBudget(actor.personId);

    const expectedSeq = msg.expectedSeq;
    // Atomically reserve this exact proposal version with a per-attempt token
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
    let questionResolution: QuestionResolutionOutcome = "not_applicable";
    let questionResolutionNote: string | undefined;
    let questionNote = "";
    if (msg.outcome === "confirmed" && preTarget.questionId && this.opts.answerQuestionOnLine) {
      const sourceLabel =
        preTarget.source.restricted === true && msg.shareSource !== true
          ? "confirmed project decision"
          : `${preTarget.source.title}${preTarget.source.ref ? ` (${preTarget.source.ref})` : ""}`;
      const answerText = `${preTarget.decision} — Source: ${sourceLabel}`;
      let ans: { readonly ok: boolean; readonly alreadyAnswered?: boolean; readonly existingAnswer?: string; readonly reason?: string };
      try {
        ans = await this.opts.answerQuestionOnLine({
          lineId: qLine ?? askedOn,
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
      questionNote = ` Resolved question ${preTarget.questionId} on "${readable.get(qLine ?? askedOn) ?? askedOn}".`;
    }

    // Revalidate current access right before mutating the shared board after async waits (NO second budget token consumed).
    const { liveWho: postWho } = await this.verifyCoordinationWriteAccess(who);
    const liveReadable = await this.readableLineMap(postWho);
    const now = Date.now();
    let confirmed: CoordinationDecision | undefined;
    let refusalReason: string | null = null;
    const next = await change(this.baseModelId, (state) => {
      const target = state.decisions.find((d) => d.id === msg.decisionId);
      if (!target || !liveReadable.has(target.line) || (target.questionLine && !liveReadable.has(target.questionLine))) {
        refusalReason = `No pending decision "${msg.decisionId}" was found on any branch you can read.`;
        return state;
      }
      const stillControlling = actor.personId === target.proposedBy.personId;
      const stillLocalOwner = isLocalOwnerOf(postWho, actor);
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
      ...(questionNote && (qLine ?? askedOn) !== (this.branch?.branchId ?? MAIN_LINE_ID) ? { namedLines: [qLine ?? askedOn], plainMessage: `Confirmed project decision "${confirmed?.title ?? msg.decisionId}". Resolved question ${preTarget.questionId}.` } : {}),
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

  /** #1488: preview or create a proposed reversal branch for a specific historical merge revision on Main. */
  private async reverseMerge(
    msg: Extract<BranchClientMessage, { type: "branch_reverse_merge" }>,
    who: BranchCaller,
  ): Promise<Extract<BranchServerMessage, { type: "branch_reverse_merge_result" }>> {
    const { requestId } = msg;
    const host = this.opts.reverseMerge;
    if (!host) throw new BranchRefusal(MERGE_REVERSAL_UNAVAILABLE);
    const registry = this.opts.registry;
    const lineageStore = isLineageStore(registry) ? registry : null;

    if (who.lineage && lineageStore) {
      const rows = await lineageStore.rows(this.baseModelId);
      if (msg.preview) this.requireReadOn(rows, who.lineage, ROOT_LINEAGE_ID);
      else this.requireEditOn(rows, who.lineage, ROOT_LINEAGE_ID);
    }
    if (!msg.preview && !who.canWrite) throw new BranchRefusal(BRANCH_EDIT_REQUIRED);

    const visibleBranches = who.lineage && lineageStore
      ? await this.readableBranches(lineageStore, who.lineage, this.servesMergeInto())
      : await registry.list(this.baseModelId);
    const readableSources = who.lineage && lineageStore ? new Set(visibleBranches.map((b) => b.branchId)) : undefined;

    const mainLine = await host.mainLine();
    const computed = await computeMergeReversal({
      revision: msg.revision,
      mainLine,
      ...(readableSources ? { readableSources } : {}),
    });
    const { plan, mainHead, mainSettings } = computed;
    if (msg.expectMainHead !== undefined && mainHead !== msg.expectMainHead) {
      throw new BranchRefusal(MERGE_REVERSAL_STALE(msg.expectMainHead, mainHead));
    }

    const sourceBranchName = plan.target.sourceBranchId
      ? visibleBranches.find((b) => b.branchId === plan.target.sourceBranchId)?.name
      : undefined;
    const connCounts =
      plan.addConnections.length + plan.removeConnections.length > 0
        ? { added: plan.addConnections.length, removed: plan.removeConnections.length }
        : undefined;
    const baseAnswer = {
      type: "branch_reverse_merge_result" as const,
      requestId,
      target: plan.target,
      ...(sourceBranchName ? { sourceBranchName } : {}),
      mainHead,
      creates: plan.creates,
      edits: plan.edits,
      deletes: plan.deletes,
      autoMergedIds: plan.autoMergedIds,
      ...(connCounts ? { connectionCounts: connCounts } : {}),
      ...(plan.changedSettingsKeys.length > 0 ? { changedSettingsKeys: plan.changedSettingsKeys } : {}),
      conflicts: plan.conflicts,
      keptLaterRevisions: plan.keptLaterRevisions,
    };

    const keptCount = plan.keptLaterRevisions.length;
    const keptWords = keptCount > 0
      ? ` ${keptCount} later revision${keptCount === 1 ? "" : "s"} on Main stay untouched.`
      : "";

    if (plan.conflicts.length > 0) {
      return {
        ...baseAnswer,
        status: "conflict",
        message: `${mergeReversalConflictWords(plan.conflicts, plan.target.revision)} Main was not changed.`,
      };
    }

    if (!mergeReversalHasWrites(plan)) {
      return {
        ...baseAnswer,
        status: "already_reversed",
        message: `${MERGE_REVERSAL_ALREADY_REVERSED_REFUSAL}${keptWords}`,
      };
    }

    const counts = mergeReversalChangeCounts(plan);
    const sourceLabel = sourceBranchName ? `"${sourceBranchName}"` : `Rev ${plan.target.revision}`;
    if (msg.preview) {
      return {
        ...baseAnswer,
        status: "preview",
        message: `Reversing merge Rev ${plan.target.revision} (${sourceLabel}) against Main Rev ${mainHead} would propose: ${counts}.${keptWords} Main stays unchanged until the reversal branch is reviewed and approved.`,
      };
    }

    const branchName = msg.name ?? defaultReversalBranchName(plan.target, sourceBranchName);
    const summaryNote = msg.summary ? `: ${msg.summary}` : "";
    const label = `Reverse merge r${plan.target.revision} (${sourceBranchName ?? plan.target.label})${summaryNote}`.slice(0, 160);
    const actor = {
      id: who.actorId,
      name: who.actorId,
      kind: who.actorId.startsWith("agent:") ? ("agent" as const) : ("human" as const),
    };

    const recheck = async (): Promise<string | null> => {
      const caller = who.current ? who.current() : who;
      if (!caller || (caller.actorId !== "*" && caller.actorId !== who.actorId) || !caller.canWrite) return BRANCH_EDIT_REQUIRED;
      if (caller.lineage && lineageStore) {
        try {
          this.requireEditOn(await lineageStore.rows(this.baseModelId), caller.lineage, ROOT_LINEAGE_ID);
        } catch (err) {
          return err instanceof BranchRefusal ? err.message : LINEAGE_RIGHTS_WORDS.noEdit;
        }
      }
      const liveHead = Number((await (await host.mainLine()).head()).revision);
      if (liveHead !== mainHead) return MERGE_REVERSAL_STALE(mainHead, liveHead);
      return null;
    };

    const created = await host.createReversalBranch({
      name: branchName,
      baseRevision: mainHead,
      settings: mainSettings,
      actor,
      managerRequired: who.canManage === false,
      plan,
      label,
      recheck,
    });
    if (!created.ok) throw new BranchRefusal(created.message);

    const branch = await this.withParent(created.branch);
    return {
      ...baseAnswer,
      status: "created",
      branch,
      branchHead: created.branchHead,
      message: `Started proposed reversal branch "${branch.name}" at Rev ${created.branchHead} from Main Rev ${mainHead} (${counts}).${keptWords} Main stays unchanged until this proposal passes review and approval.`,
    };
  }

  /** Whether a branch list tells this caller Main's own rules: on Main, or on a proposal branch to someone who may read Main. Acting on the board checks the rule either way. */
  private async hearsMainRules(who: BranchCaller): Promise<boolean> {
    const { registry } = this.opts;
    const branch = this.branch;
    if (!branch || !isLineageStore(registry)) return true;
    const rows = await registry.rows(this.baseModelId);
    const row = rows.find((r) => r.lineage.id === branch.branchId);
    const root = rows.find((r) => r.lineage.parent === null);
    return row !== undefined && root !== undefined && row.lineage.role === "proposal" && (!who.lineage || rightsOn(who.lineage.rightsOf([root]), root.lineage.id).has("read"));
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
