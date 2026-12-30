import { z } from "zod";
import {
  COORDINATION_ASSUMPTION_MAX,
  COORDINATION_DECISION_MAX,
  COORDINATION_EXCERPT_MAX,
  COORDINATION_MAX_SCOPE_ITEMS,
  COORDINATION_SOURCE_REF_MAX,
  COORDINATION_SOURCE_TITLE_MAX,
  COORDINATION_SUMMARY_MAX,
  COORDINATION_TITLE_MAX,
  mergeResolutionInputSchema,
  mergeIncludeIdsSchema,
  mergeIntoResolutionsInputSchema,
  mergeResolutionsInputSchema,
} from "@permitzip/bim-kernel";
import type {
  BimElement,
  BranchApprovals,
  BranchBase,
  BranchRef,
  Changeset,
  CoordinationClaim,
  CoordinationDecision,
  CoordinationPolicy,
  CoordinationView,
  HistoryCommitSummary,
  MergeConflict,
  MergeResolutionOutcome,
  MergeReversalKeptRevision,
  MergeReversalTarget,
  RecordNotDeleted,
  SavedVersion,
} from "@permitzip/bim-kernel";
import { coverageCheckSchema, type CoverageResult } from "./coverage";
import { STATE_AT_MAX_IDS, UNDO_HISTORY_MAX_CHANGESETS } from "./limits";

/**
 * Branch and history messages (round 8b). A client sends them only when the
 * server's welcome advertised the feature; every request carries a
 * `requestId` and gets exactly one answer with the same id.
 */

/** The server lists, creates and closes branches and serves `<base>~<branch>` model ids. */
export const BRANCHES_SESSIONS_FEATURE = "branches:sessions";
/** Main can restore a closed proposal and its original fork pin. */
export const BRANCHES_REOPEN_FEATURE = "branches:reopen";
/** The server answers `state_at` and `changed_between` (elements at a revision; ids changed between two). */
export const HISTORY_REVISION_READS_FEATURE = "history:revision_reads";
/**
 * The server answers `undo_history`: this model's (on a branch, this branch's)
 * committed changesets from a revision onward, so a script host can preview a
 * collaborative undo and an agent's client can predict it (#1335).
 */
export const HISTORY_UNDO_READS_FEATURE = "history:undo_reads";
/**
 * The server answers `branch_base` (Main's records and connections at a
 * branch's start, for given ids) and supplies the same base to
 * `discard_branch_changes`, which it decides (#1335). Served with branches.
 */
export const BRANCHES_DISCARD_CHANGES_FEATURE = "branches:discard_changes";

/**
 * Round 9: the server sends `branch_state` to every connection on a branch
 * whose state changed (closed or merged, here or on another machine). Sent
 * only to a peer that advertises it; an older page learns on its next edit.
 */
export const BRANCHES_STATE_BROADCAST_FEATURE = "branches:state_broadcast";

/**
 * #1339: the server forks a branch from a named branch (`branch_create.from`),
 * merges one branch into another (`branch_merge_into`, never into Main) and
 * rebases onto a chosen line (`branch_rebase.onto`). Served: a hub advertises
 * it only when its host serves branch-to-branch merges; a client sends these
 * fields and messages only then. An older client never sends them, and an
 * older server's branches (no parent) read as children of Main.
 */
export const BRANCHES_MERGE_INTO_FEATURE = "branches:merge_into";
/** Older hosts may drop unknown options. Only send an include list to an advertising peer. */
export const MERGE_SELECTION_FEATURE = "branches:merge_selection";
/** #1488: the server previews and starts a reviewed reversal branch for a specific merge revision on Main (`branch_reverse_merge`). */
export const BRANCHES_MERGE_REVERSAL_FEATURE = "branches:merge_reversal";

/**
 * #2793: the server keeps a shared cross-branch coordination board (claims,
 * dependencies, deterministic cross-branch change events, and sourced decisions)
 * per base model. Advertised only when the branch registry stores coordination state.
 */
export const BRANCHES_COORDINATION_FEATURE = "branches:coordination";

/** The branch this session is on changed state; the page updates in place (no reconnect). */
export interface BranchStateMessage {
  readonly type: "branch_state";
  readonly branch: BranchRef;
}

/** #2793: lightweight invalidation cue sent to signed-in coordination peers (contains only the sequence number, never branch or record data). */
export interface CoordinationChangedMessage {
  readonly type: "coordination_changed";
  readonly latestSeq: number;
}

/** Most ids one `state_at` may ask for (a schedule page, a merge part); defined in `./limits` so a page can read it alone. */
export { STATE_AT_MAX_IDS, UNDO_HISTORY_MAX_CHANGESETS };

const requestId = z.string().min(1).max(100);
const revision = z.number().int().min(0);
/** A revision, or that model's head now (a copy's session learns its parent's head this way). */
const revisionOrHead = z.union([revision, z.literal("head")]);
/** A branch id, or "main". */
const branchRef = z.string().min(1).max(64);
const scopeTokens = z.array(z.string().trim().min(1).max(160)).max(COORDINATION_MAX_SCOPE_ITEMS).readonly().optional();
const coordinationScopeInputSchema = z
  .object({
    disciplines: scopeTokens,
    areas: scopeTokens,
    elementIds: scopeTokens,
    systems: scopeTokens,
    tags: scopeTokens,
    excludes: scopeTokens,
  })
  .strict();

const coordinationDependencyInputSchema = z
  .object({
    id: z.string().trim().min(1).max(100).optional(),
    claimId: z.string().trim().min(1).max(100).optional(),
    origin: z.enum(["declared", "auto"]).optional(),
    kind: z.enum(["element", "assumption", "question", "decision"]),
    targetLine: z.string().trim().min(1).max(100).optional(),
    /** Optional readable source line id or name to snapshot the refreshed baseline from. */
    reviewFromLine: z.string().trim().min(1).max(100).optional(),
    /** Optional expected revision of `reviewFromLine` displayed to the reviewer; refuses stale reviews. */
    expectedSourceRevision: z.number().int().min(0).optional(),
    /** Optional latest matching event sequence displayed to the reviewer; refuses if a newer alert arrived. */
    expectedEventSeq: z.number().int().min(0).optional(),
    /** Optional watched values displayed to the reviewer; refuses if any watched value changed while allowing unrelated commits on the source branch. */
    expectedBaseline: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    /** Optional expected element presence map (`elId -> present`) displayed to the reviewer; refuses if presence changed (including absent elements on closed-source recovery). */
    expectedPresence: z.record(z.string(), z.boolean()).optional(),
    /** The wording the reviewer was shown; refuses if the dependency was reworded, retargeted or removed since. */
    expectedAssumption: z.string().trim().min(1).max(COORDINATION_ASSUMPTION_MAX).optional(),
    /** With `reviewFromLine`: mark that branch's values reviewed and keep the ones already accepted. */
    keepBaseline: z.boolean().optional(),
    elementIds: scopeTokens,
    fields: scopeTokens,
    questionId: z.string().trim().min(1).max(120).optional(),
    decisionId: z.string().trim().min(1).max(120).optional(),
    assumption: z.string().trim().min(1).max(COORDINATION_ASSUMPTION_MAX),
    baseline: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    baselineRevision: z.number().int().min(0).optional(),
  })
  .strict();

const decisionSourceInputSchema = z
  .object({
    kind: z.enum(["document", "correspondence", "meeting", "submittal", "specification", "code", "other"]),
    title: z.string().trim().min(1).max(COORDINATION_SOURCE_TITLE_MAX),
    ref: z.string().trim().min(1).max(COORDINATION_SOURCE_REF_MAX).optional(),
    excerpt: z.string().trim().min(1).max(COORDINATION_EXCERPT_MAX).optional(),
    date: z.string().trim().min(1).max(40).optional(),
    restricted: z.boolean().optional(),
  })
  .strict();

export const branchRebaseResolutionSchema = mergeResolutionInputSchema;

export type BranchRebaseResolutionWire = z.infer<typeof branchRebaseResolutionSchema>;

const onBehalfOfAgentSchema = z
  .object({
    agentId: z.string().trim().min(1).max(160),
    name: z.string().trim().min(1).max(120),
  })
  .strict();

export const branchClientMessageSchemas = [
  z.object({ type: z.literal("branch_list"), requestId, includeNested: z.boolean().optional() }),
  /** From the head, or from a saved or issued version. On a copy's session: a copy of that copy. */
  /** `from` (#1339, `branches:merge_into`): the branch to fork, by id, or "main"; absent: this session's copy. */
  z.object({ type: z.literal("branch_create"), requestId, name: z.string().trim().min(1).max(80), fromRevision: revision.optional(), from: branchRef.optional() }),
  z.object({ type: z.literal("branch_close"), requestId, branchId: z.string().min(1).max(64) }),
  z.strictObject({ type: z.literal("branch_reopen"), requestId, branchId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }),
  /** Pull/rebase the parent's (Main's) latest changes into the current open branch, optionally resolving listed conflicts. */
  z.object({
    type: z.literal("branch_rebase"),
    requestId,
    resolutions: mergeResolutionsInputSchema.optional(),
    /** #1339: "parent" (the default) or "main". A branch whose parent is Main rebases onto Main either way. */
    onto: z.enum(["parent", "main"]).optional(),
  }),
  /**
   * #1339: merge branch `source` into branch `target` (ids). Never into Main: Main only changes through the
   * reviewed merge. `preview`: plan only, nothing saved. To apply, send the heads the preview was read at;
   * a moved branch is refused so a person never approves a merge they didn't see.
   */
  // Dropping an unsupported filter here could turn a limited request into a full merge.
  z.strictObject({
    type: z.literal("branch_merge_into"),
    requestId,
    source: branchRef,
    target: branchRef,
    preview: z.boolean().optional(),
    summary: z.string().trim().min(1).max(400).optional(),
    resolutions: mergeIntoResolutionsInputSchema.optional(),
    includeIds: mergeIncludeIdsSchema.optional(),
    closeSource: z.boolean().optional(),
    expect: z.object({ sourceHead: revision, targetHead: revision, sourceStart: z.string().min(1).max(200).optional(), targetStart: z.string().min(1).max(200).optional() }).strict().optional(),
  }),
  /**
   * #1488: preview or start a reviewed reversal branch for a specific historical merge revision on Main.
   * Never mutates Main directly: creates a new open branch forked from Main's current head so the reversal
   * passes the same branch comparison, affected drawings, checks, access and review rules as any other merge.
   */
  z.strictObject({
    type: z.literal("branch_reverse_merge"),
    requestId,
    revision: z.number().int().min(1),
    preview: z.boolean().optional(),
    name: z.string().trim().min(1).max(80).optional(),
    summary: z.string().trim().min(1).max(400).optional(),
    expectMainHead: z.number().int().min(1).optional(),
  }),
  z.object({ type: z.literal("version_list"), requestId }),
  z.object({ type: z.literal("version_save"), requestId, name: z.string().trim().min(1).max(80), revision: revision.optional() }),
  z.object({ type: z.literal("version_delete"), requestId, versionId: z.string().min(1).max(100) }),
  /**
   * On a copy's session, `model: "main"` reads the copy it came from (its parent, at any depth) at that
   * revision ("head": the parent now). The wire value stays "main" for older peers; it means "the parent".
   * The answer names the revision read.
   */
  z.object({
    type: z.literal("state_at"),
    requestId,
    revision: revisionOrHead,
    ids: z.array(z.string().min(1).max(200)).max(STATE_AT_MAX_IDS),
    model: z.union([z.literal("main"), z.object({ branchId: z.string().min(1).max(64) })]).optional(),
  }),
  z.object({
    type: z.literal("changed_between"),
    requestId,
    from: z.union([
      revision,
      z.object({ model: z.literal("main"), revision: revisionOrHead }),
      z.object({ branchId: z.string().min(1).max(64), revision: revisionOrHead }),
    ]),
    to: z.union([
      revision,
      z.literal("head"),
      z.object({ model: z.literal("main"), revision: revisionOrHead }),
      z.object({ branchId: z.string().min(1).max(64), revision: revisionOrHead }),
    ]),
  }),
  z.object({
    type: z.literal("history_log"),
    requestId,
    limit: z.number().int().min(1).max(200).optional(),
    includeBranches: z.boolean().optional(),
    /** A page narrows the caller's readable branches. Omit for legacy all-branch clients. */
    lanes: z.array(z.object({ branchId: z.string().min(1).max(64), before: revision.optional() })).max(16).optional(),
    mainBefore: revision.optional(),
  }),
  /** The committed changesets from `revision` to the head of this session's model or branch (`history:undo_reads`). */
  z.object({
    type: z.literal("undo_history"),
    requestId,
    revision: z.number().int().min(1),
    /** Recent history: start at the oldest change this copy keeps at or after `revision` (never before a branch started) instead of refusing. */
    recent: z.boolean().optional(),
  }),
  /** Main's records and connections at this branch's start, for these ids (`branches:discard_changes`). */
  z.object({ type: z.literal("branch_base"), requestId, ids: z.array(z.string().min(1).max(200)).min(1).max(500) }),
  /** #2793: read the access-filtered cross-branch coordination view (`branches:coordination`). */
  z.object({
    type: z.literal("coordination_read"),
    requestId,
    sinceSeq: z.number().int().min(0).optional(),
    includeDone: z.boolean().optional(),
    /** A branch, by name or id, to show first when several changed the same dependency. */
    focusLine: z.string().trim().min(1).max(64).optional(),
  }),
  /** #2793: claim, update, pause, finish, or release work on the current line. */
  z.object({
    type: z.literal("coordination_claim_set"),
    requestId,
    claim: z
      .object({
        id: z.string().trim().min(1).max(100).optional(),
        title: z.string().trim().min(1).max(COORDINATION_TITLE_MAX),
        summary: z.string().trim().max(COORDINATION_SUMMARY_MAX).optional(),
        status: z.enum(["active", "paused", "done"]).optional(),
        role: z.enum(["lead", "supporting", "alternative"]).optional(),
        scope: coordinationScopeInputSchema.optional(),
      })
      .strict()
      .nullable(),
    claimId: z.string().trim().min(1).max(100).optional(),
    onBehalfOfAgent: onBehalfOfAgentSchema.optional(),
  }),
  /** #2793: record, refresh, or remove dependencies for this line. */
  z.object({
    type: z.literal("coordination_dependency_set"),
    requestId,
    items: z.array(coordinationDependencyInputSchema).max(40),
    removeIds: z.array(z.string().trim().min(1).max(100)).max(40).optional(),
    replace: z.boolean().optional(),
    originScope: z.enum(["declared", "auto"]).optional(),
    onBehalfOfAgent: onBehalfOfAgentSchema.optional(),
  }),
  /** #2793: publish an explicit cross-discipline handoff/update note on this line. */
  z.object({
    type: z.literal("coordination_handoff"),
    requestId,
    summary: z.string().trim().min(1).max(COORDINATION_SUMMARY_MAX),
    note: z.string().trim().max(COORDINATION_SUMMARY_MAX).optional(),
    elementIds: scopeTokens,
    affectedDisciplines: scopeTokens,
    affectedAreas: scopeTokens,
    onBehalfOfAgent: onBehalfOfAgentSchema.optional(),
  }),
  /** #2793: propose a sourced decision resolving a question or recording an external answer. */
  z.object({
    type: z.literal("coordination_decision_propose"),
    requestId,
    id: z.string().trim().min(1).max(100).optional(),
    questionId: z.string().trim().min(1).max(120).optional(),
    questionLine: z.string().trim().min(1).max(100).optional(),
    title: z.string().trim().min(1).max(COORDINATION_TITLE_MAX),
    decision: z.string().trim().min(1).max(COORDINATION_DECISION_MAX),
    source: decisionSourceInputSchema,
    affectsDisciplines: scopeTokens,
    affectsAreas: scopeTokens,
    elementIds: scopeTokens,
    onBehalfOfAgent: onBehalfOfAgentSchema.optional(),
  }),
  /** #2793: confirm or reject a proposed sourced decision (requires controlling person / human confirmation). */
  z.object({
    type: z.literal("coordination_decision_confirm"),
    requestId,
    decisionId: z.string().trim().min(1).max(100),
    outcome: z.enum(["confirmed", "rejected"]),
    /** Proposal sequence number reviewed by the confirming human; server rejects stale approvals. */
    expectedSeq: z.number().int().min(1).optional(),
    note: z.string().trim().max(COORDINATION_SUMMARY_MAX).optional(),
    shareSource: z.boolean().optional(),
  }),
  /** #2793: advance this actor's seen cursor or acknowledge a single event on the current line. */
  z.object({
    type: z.literal("coordination_ack"),
    requestId,
    seenSeq: z.number().int().min(0).optional(),
    eventSeq: z.number().int().min(1).optional(),
    onBehalfOfAgent: onBehalfOfAgentSchema.optional(),
  }),
  /** Round 9: who covers a change, read by the server from its own history (`history:coverage_read`). */
  coverageCheckSchema,
] as const;

export type BranchClientMessage = z.infer<(typeof branchClientMessageSchemas)[number]>;

export const BRANCH_CLIENT_TYPES: ReadonlySet<string> = new Set(branchClientMessageSchemas.map((s) => s.shape.type.value));

/** Where a branch-to-branch merge started from: the fork point, or the source's head at the last merge into this target. */
export interface BranchMergeIntoBaseWire {
  readonly kind: "fork" | "last_merge";
  /** The revision of the source's line the base was read at. */
  readonly revision: number;
}

/** #1339: the answer to `branch_merge_into`. */
export interface BranchMergeIntoResult {
  readonly type: "branch_merge_into_result";
  readonly requestId: string;
  /** `preview`: a plan, nothing saved. `merged`: one revision landed on the target. `conflict`: nothing saved. `up_to_date`: nothing to carry. */
  readonly status: "preview" | "merged" | "conflict" | "up_to_date";
  readonly source: BranchRef;
  readonly target: BranchRef;
  readonly base: BranchMergeIntoBaseWire;
  readonly sourceHead: number;
  readonly targetHead: number;
  /** Opaque revision start tokens. The target token includes any lines used to trace inherited changes. An apply sends them back in `expect`. Absent from older servers, which refuse them. */
  readonly sourceStart?: string;
  readonly targetStart?: string;
  readonly creates: readonly string[];
  readonly edits: readonly string[];
  readonly deletes: readonly string[];
  readonly autoMergedIds: readonly string[];
  /** A selection can change connections without writing either endpoint. */
  readonly connectionCounts?: { readonly added: number; readonly removed: number };
  /** Each conflict; `locked_on_target` names an element a lock on the target holds (`lock`: its kind, reason and who locked it). */
  readonly conflicts: readonly MergeConflict[];
  /** What became of each supplied resolution (`applied`, `not_applied`, `unmatched`), in the order given. Absent when none were supplied, and from older servers. */
  readonly resolutions?: readonly MergeResolutionOutcome[];
  /** `merged`: the target's new revision. */
  readonly revision?: number;
  /** `merged` with `closeSource`: the source as saved (closed). */
  readonly sourceClosed?: boolean;
  /**
   * Records the source made and deleted that the target still has, where the history can't show the target got them
   * from the source. The merge leaves them, whatever the status: a person decides. Absent when there are none, and from older servers.
   */
  readonly notDeleted?: readonly RecordNotDeleted[];
  /** Work reached the target through more branches than one merge follows, so a deletion may be listed, or a change may conflict, that a full check would settle. */
  readonly checkCutShort?: boolean;
  readonly message: string;
}

/** #1488: the answer to `branch_reverse_merge`. */
export interface BranchReverseMergeResult {
  readonly type: "branch_reverse_merge_result";
  readonly requestId: string;
  /** `preview`: read-only plan, nothing created. `created`: opened a new reversal branch forked from Main; Main stays unchanged until reviewed & merged. `conflict`: later edits conflict, nothing created. `already_reversed`: nothing left to reverse. */
  readonly status: "preview" | "created" | "conflict" | "already_reversed";
  readonly target: MergeReversalTarget;
  /** Readable name of the original merged branch, when visible to this caller. */
  readonly sourceBranchName?: string;
  readonly mainHead: number;
  /** Created reversal branch when `status === "created"`. */
  readonly branch?: BranchRef;
  /** Head revision on the created reversal branch when `status === "created"`. */
  readonly branchHead?: number;
  /** Elements restored that the reversed merge had deleted. */
  readonly creates: readonly string[];
  /** Elements reverted to their pre-merge values. */
  readonly edits: readonly string[];
  /** Elements removed that the reversed merge had added. */
  readonly deletes: readonly string[];
  readonly autoMergedIds: readonly string[];
  readonly connectionCounts?: { readonly added: number; readonly removed: number };
  readonly changedSettingsKeys?: readonly string[];
  readonly conflicts: readonly MergeConflict[];
  /** Later revisions on Main after the reversed merge that remain intact. */
  readonly keptLaterRevisions: readonly MergeReversalKeptRevision[];
  readonly message: string;
}

export type BranchServerMessage =
  | {
      readonly type: "branches";
      readonly requestId: string;
      readonly branches: readonly BranchRef[];
      /**
       * How agents' ordinary edits land on this session's branch, or on Main's sessions on its branches (the rule is Main's,
       * `set_branch_approvals`). Only for people to read: every save reads the rule again. Absent when it couldn't be read, and from older servers.
       */
      readonly approvals?: BranchApprovals;
      /**
       * How routine agent coordination runs across branches (#2793), read from Main (`set_coordination_policy`).
       */
      readonly coordinationPolicy?: CoordinationPolicy;
    }
  | { readonly type: "branch_saved"; readonly requestId: string; readonly branch: BranchRef }
  | {
      readonly type: "branch_rebase_result";
      readonly requestId: string;
      readonly status: "rebased" | "up_to_date" | "conflict";
      readonly branch: BranchRef;
      readonly previousBaseRevision: number;
      readonly baseRevision: number;
      readonly branchHead: number;
      readonly mainHead: number;
      readonly autoMergedIds: readonly string[];
      readonly conflicts: readonly MergeConflict[];
      /** Rebased only: records kept as the branch stores them, each with the problem it already had (a newer server sends them). */
      readonly warnings?: readonly { readonly elementIds: readonly string[]; readonly words: string }[];
      /** Rebased only: records the branch had deleted that are back, since the history doesn't show the other line got them from it (a newer server sends them). */
      readonly notDeleted?: readonly RecordNotDeleted[];
      readonly checkCutShort?: boolean;
      readonly message: string;
    }
  | BranchMergeIntoResult
  | BranchReverseMergeResult
  | { readonly type: "versions"; readonly requestId: string; readonly head: number; readonly versions: readonly SavedVersion[] }
  | { readonly type: "version_saved"; readonly requestId: string; readonly version: SavedVersion }
  | { readonly type: "version_deleted"; readonly requestId: string; readonly versionId: string }
  | { readonly type: "state_at_result"; readonly requestId: string; readonly revision: number; readonly elements: Readonly<Record<string, BimElement | null>> }
  | { readonly type: "changed_between_result"; readonly requestId: string; readonly ids: readonly string[]; readonly truncated: false }
  /** Oldest first, starting at the revision asked for, through the head the caller can see. */
  | { readonly type: "undo_history_result"; readonly requestId: string; readonly changesets: readonly Changeset[] }
  | { readonly type: "branch_base_result"; readonly requestId: string; readonly base: BranchBase }
  | {
      readonly type: "history_log_result";
      readonly requestId: string;
      readonly mainHead: number;
      readonly hasOlder?: boolean;
      readonly mainCommits: readonly HistoryCommitSummary[];
      readonly branchCommits: Readonly<Record<string, readonly HistoryCommitSummary[]>>;
    }
  | CoverageResult
  /** #2793: access-filtered coordination board snapshot and optional write outcome. */
  | {
      readonly type: "coordination_state";
      readonly requestId: string;
      readonly view: CoordinationView;
      readonly policy: CoordinationPolicy;
      readonly claim?: CoordinationClaim;
      readonly overlaps?: readonly { readonly claim: CoordinationClaim; readonly lineName: string; readonly reasons: readonly string[]; readonly strength: "exact" | "partial" }[];
      readonly decision?: CoordinationDecision;
      readonly message?: string;
      /** Ids of the other branches `message` names, and the same message without them, for a host with its own access rules. */
      readonly namedLines?: readonly string[];
      readonly plainMessage?: string;
    }
  /** Not done, in words a person can act on. `namedLines`: ids of the other branches the words name. */
  | { readonly type: "request_refused"; readonly requestId: string; readonly reason: string; readonly namedLines?: readonly string[] };

export const BRANCH_SERVER_TYPES: readonly BranchServerMessage["type"][] = [
  "branches",
  "branch_saved",
  "branch_rebase_result",
  "branch_merge_into_result",
  "branch_reverse_merge_result",
  "versions",
  "version_saved",
  "version_deleted",
  "state_at_result",
  "changed_between_result",
  "undo_history_result",
  "branch_base_result",
  "history_log_result",
  "coordination_state",
  "coverage_result",
  "request_refused",
];

const coordinationActorEnvelopeSchema = z.looseObject({
  personId: z.string().min(1),
  kind: z.string().min(1),
  name: z.string(),
});

const coordinationEventEnvelopeSchema = z.looseObject({
  seq: z.number().int().min(1),
  deltas: z.array(z.looseObject({ field: z.string() })),
  summary: z.string(),
});

/** Boundary envelope schema for incoming `coordination_state` replies from a model server. */
export const coordinationStateMessageSchema = z.looseObject({
  type: z.literal("coordination_state"),
  requestId: z.string().min(1),
  policy: z.looseObject({
    routine: z.string().min(1),
  }),
  view: z.looseObject({
    note: z.string(),
    currentLine: z.looseObject({ id: z.string().min(1), name: z.string() }),
    latestSeq: z.number().int().min(0),
    lastSeenSeq: z.number().int().min(0),
    claims: z.array(
      z.looseObject({
        id: z.string().min(1),
        line: z.string().min(1),
        actor: coordinationActorEnvelopeSchema,
        scope: z.looseObject({}),
      }),
    ),
    dependencies: z.array(
      z.looseObject({
        id: z.string().min(1),
        line: z.string().min(1),
        status: z.string(),
        assumption: z.string(),
        actor: coordinationActorEnvelopeSchema,
        matchingEvents: z.array(coordinationEventEnvelopeSchema),
      }),
    ),
    relevantChanges: z.array(z.looseObject({ event: coordinationEventEnvelopeSchema })),
    decisions: z.array(
      z.looseObject({
        id: z.string().min(1),
        line: z.string().min(1),
        status: z.string(),
        source: z.looseObject({ kind: z.string().min(1), title: z.string() }),
        proposedBy: coordinationActorEnvelopeSchema,
      }),
    ),
    pendingConfirmations: z.array(
      z.looseObject({
        id: z.string().min(1),
        line: z.string().min(1),
        source: z.looseObject({ kind: z.string().min(1), title: z.string() }),
        proposedBy: coordinationActorEnvelopeSchema,
      }),
    ),
  }),
  message: z.string().optional(),
});

/** Boundary envelope schema for incoming `coordination_changed` invalidation notices. */
export const coordinationChangedMessageSchema = z.looseObject({
  type: z.literal("coordination_changed"),
  latestSeq: z.number().int().min(0),
});

export function isBranchClientMessage(msg: { readonly type: string }): msg is BranchClientMessage {
  return BRANCH_CLIENT_TYPES.has(msg.type);
}

/** Said when asked for a branch on a server (or a release) that does not serve it. */
export const BRANCHES_UNAVAILABLE = "Branches aren't available on this model server yet.";
export const BRANCH_EDIT_REQUIRED = "You can view this model but not start or close branches. Ask a project admin for model editing access.";
