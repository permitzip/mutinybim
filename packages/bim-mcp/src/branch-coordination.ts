// SPDX-License-Identifier: Apache-2.0
import {
  branchModelId,
  connectedElementIdsFor,
  coordinationElementLabel,
  MAIN_LINE_ID,
  partitionOf,
  reconcileClaimLeadership,
  type ClaimViewItem,
  type CoordinationView,
  type DependencyViewItem,
  type ModelState,
  type PropertyDelta,
} from "@permitzip/bim-kernel";
import type { ScriptBranchAction, SliceBranchCoordination } from "@permitzip/bim-script";
import { AgentSessionError, type AgentSession, type BranchServerMessage } from "@permitzip/bim-sync";
import { NO_AREA } from "./area";
import { baseModelOf, inTime } from "./branch-reader";
import type { AgentBranchResult } from "./branches";
import type { ModelAccess } from "./host";

/**
 * MCP adapter for the shared cross-branch coordination board (#2793).
 *
 * Enforces defense-in-depth access control: even after the model server filters
 * lines by the connection principal, every other branch quoted in claims,
 * change events, or decisions is confirmed openable through the MCP host's own
 * `withModel` as the caller before any text is released.
 */

const COORDINATION_UNAVAILABLE = "Cross-branch coordination isn't available on this model server yet.";
const REFUSAL_NAMES_HIDDEN_BRANCH = "The model server refused this, and its reason names a branch you can't open here, so it isn't repeated. Nothing was saved by this step. Read the board again with branches.coordination(ctx) to see what you can act on.";

export interface CoordinationReadLimits {
  readonly opens: number;
  readonly waitMs: number;
  /** Branches this read is about, opened before any other. */
  readonly first?: (view: CoordinationView) => readonly (string | undefined)[];
}

export const SCRIPT_COORDINATION_LIMITS: CoordinationReadLimits = { opens: 20, waitMs: 10_000 };
export const SUMMARY_COORDINATION_LIMITS: CoordinationReadLimits = { opens: 6, waitMs: 2_500 };
/** Before a branch starts, who has claimed what matters more than anything else on the board. */
export const CLAIMS_COORDINATION_LIMITS: CoordinationReadLimits = { opens: 20, waitMs: 6_000, first: (view) => view.claims.filter((claim) => claim.status !== "done").map((claim) => claim.line) };

const hereId = (session: AgentSession): string => session.branch()?.branchId ?? MAIN_LINE_ID;
const servesCoordination = (session: AgentSession): boolean =>
  typeof session.coordinationAvailable === "function" && session.coordinationAvailable();

function stateOf(answer: BranchServerMessage | undefined) {
  if (!answer) throw new Error("The model server didn't answer the coordination read in time. Try again.");
  if (answer.type === "coordination_state") return answer;
  throw new Error(answer.type === "request_refused" ? answer.reason : COORDINATION_UNAVAILABLE);
}

/**
 * All other line ids quoted anywhere in a coordination view, prioritized by
 * relevance (changed dependencies and unseen events first, then pending
 * decisions, then active claims) so bounded branch-read limits never drop
 * critical alerts in favor of unrelated claims.
 */
export function coordinationLines(
  coord: Pick<CoordinationView, "claims" | "dependencies" | "relevantChanges" | "decisions" | "pendingConfirmations" | "elsewhere"> | null | undefined,
  here: string,
  focusLine?: string,
): string[] {
  if (!coord) return [];
  const ordered: string[] = [];
  const seen = new Set<string>([here]);
  const add = (id: string | undefined) => {
    if (!id || id === "any" || seen.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };
  add(focusLine);
  for (const dep of coord.dependencies) {
    for (const ev of dep.matchingEvents) add(ev.sourceLine);
    for (const drift of dep.baselineDrifts ?? []) add(drift.sourceLine);
    // Include server-visible target and baseline provenance so quiet dependencies on readable branches
    // are confirmed openable instead of falsely redacted.
    if (!dep.sourceRedacted) {
      add(dep.targetLine);
      add(dep.baselineLine);
      add(dep.liveSourceLine);
      for (const srcLine of dep.baselineSourceLines ?? []) add(srcLine);
      for (const source of dep.sources ?? []) {
        add(source.line);
        // A note is checked against the branch it was written on, wherever that branch's work is now.
        for (const note of source.notes ?? []) add(note.line);
      }
    }
  }
  for (const r of coord.relevantChanges) if (r.unseen) add(r.event.sourceLine);
  for (const d of coord.pendingConfirmations) {
    add(d.line);
    add(d.questionLine);
  }
  for (const r of coord.relevantChanges) add(r.event.sourceLine);
  for (const work of coord.elsewhere ?? []) {
    add(work.line);
    for (const from of work.updatesFrom) add(from.line);
  }
  // Prioritize incumbent lead claims and overlapping claims ahead of unrelated claims.
  const claimById = new Map(coord.claims.map((c) => [c.id, c] as const));
  for (const c of coord.claims) {
    if (c.onCurrentLine && c.leadClaimId) add(claimById.get(c.leadClaimId)?.line);
  }
  for (const c of coord.claims) if (c.overlapsCurrentLine) add(c.line);
  for (const d of coord.decisions) {
    add(d.line);
    add(d.questionLine);
  }
  for (const c of coord.claims) add(c.line);
  return ordered;
}

interface HostLineProbe {
  readonly open: ReadonlySet<string>;
  readonly denied: ReadonlySet<string>;
  readonly unchecked: ReadonlySet<string>;
}

function isExplicitAccessDenial(err: unknown): boolean {
  if (err instanceof AgentSessionError) return err.code === "denied";
  if (
    err instanceof TypeError ||
    err instanceof ReferenceError ||
    err instanceof SyntaxError ||
    err instanceof RangeError
  ) {
    return false;
  }
  if (err && typeof err === "object") {
    const rec = err as { readonly code?: unknown; readonly status?: unknown; readonly statusCode?: unknown };
    if (rec.code === "denied" || rec.code === "EACCES" || rec.code === "EPERM" || rec.code === "FORBIDDEN") return true;
    if (rec.status === 401 || rec.status === 403 || rec.statusCode === 401 || rec.statusCode === 403) return true;
  }
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return /\b(access denied|permission denied|forbidden|unauthorized|not authorized|refused access|no read access|don't have access|do not have access|not allowed to (read|open|access)|http\s*403|status\s*403)\b/i.test(
    msg,
  );
}

/**
 * Probes host readability for `orderedLineIds` in priority order, keeping explicit host
 * access denials separate from transient host/network errors and lines skipped due to the
 * open cap or timeout.
 */
async function probeHostLines(
  host: Pick<ModelAccess, "withModel">,
  extra: unknown,
  target: { readonly project_id: string },
  modelId: string,
  orderedLineIds: readonly string[],
  opensLimit: number,
  waitMs: number,
): Promise<HostLineProbe> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of orderedLineIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const toCheck = unique.slice(0, Math.max(0, opensLimit));
  const unchecked = new Set<string>(unique.slice(toCheck.length));
  const open = new Set<string>();
  const denied = new Set<string>();
  if (toCheck.length === 0) return { open, denied, unchecked };

  const baseModelId = baseModelOf(modelId);
  const endsAt = Date.now() + Math.max(0, waitMs);
  const waiting = toCheck.values();
  const lane = async (): Promise<void> => {
    for (const id of waiting) {
      if (Date.now() >= endsAt) return;
      const lineModelId = id === MAIN_LINE_ID ? baseModelId : branchModelId(baseModelId, id);
      const outcome = await inTime<"open" | "denied" | "unavailable">(
        (async () => {
          try {
            return await host.withModel(
              extra,
              { project_id: target.project_id, model_id: lineModelId, level: NO_AREA, ...(id === MAIN_LINE_ID ? { branch: "main" } : {}) },
              async (session) => (session.model().modelId === lineModelId ? "open" : "denied"),
            );
          } catch (err) {
            return isExplicitAccessDenial(err) ? "denied" : "unavailable";
          }
        })(),
        endsAt,
      );
      if (outcome === "open") open.add(id);
      else if (outcome === "denied") denied.add(id);
      else unchecked.add(id);
    }
  };
  await inTime(Promise.all(Array.from({ length: Math.min(4, toCheck.length) }, lane)), endsAt);
  for (const id of toCheck) {
    if (!open.has(id) && !denied.has(id)) unchecked.add(id);
  }
  return { open, denied, unchecked };
}

/**
 * Filters claim view items to host-readable lines and recomputes leadership excluding ONLY
 * host-denied lines (never promoting a supporting claim to `lead` when its incumbent lead
 * branch was merely unchecked due to an open cap or timeout).
 */
function projectClaimsForHost(
  claims: readonly ClaimViewItem[],
  here: string,
  probe: HostLineProbe,
): { readonly claims: ClaimViewItem[]; readonly unverifiedLeadClaimIds: ReadonlySet<string> } {
  const keepLine = (lineId: string) => lineId === here || probe.open.has(lineId);
  // Exclude ONLY explicitly host-denied lines from leadership reconciliation so a denied private
  // branch cannot leak via `role` or `leadClaimId`, while an unchecked line never causes a false `lead`.
  const notDenied = claims.filter((c) => c.line === here || !probe.denied.has(c.line));
  const reconciled = reconcileClaimLeadership(notDenied);
  const byId = new Map(reconciled.map((c) => [c.id, c] as const));
  const kept = claims.filter((c) => keepLine(c.line));
  const keptActiveIds = new Set(kept.filter((c) => c.status !== "done").map((c) => c.id));
  const unverifiedLeadClaimIds = new Set<string>();
  const projected = kept.map((orig) => {
    const rec = byId.get(orig.id);
    if (!rec) return orig;
    const leadVisible = rec.leadClaimId !== undefined && keptActiveIds.has(rec.leadClaimId);
    if (rec.leadClaimId !== undefined && !leadVisible) {
      unverifiedLeadClaimIds.add(orig.id);
    }
    const { leadClaimId: _dropLead, ...rest } = orig;
    return {
      ...rest,
      role: rec.role,
      ...(leadVisible && rec.leadClaimId ? { leadClaimId: rec.leadClaimId } : {}),
    };
  });
  return { claims: projected, unverifiedLeadClaimIds };
}

/**
 * Reads the coordination board for `session` and verifies that the MCP caller
 * can open every other line quoted in the result (including nested dependency
 * matching events). Returns null when the model server does not serve
 * `branches:coordination`.
 */
export async function readBranchCoordination(
  host: Pick<ModelAccess, "withModel">,
  extra: unknown,
  target: { readonly project_id: string },
  session: AgentSession,
  limits: CoordinationReadLimits,
  focusLine?: string,
): Promise<SliceBranchCoordination | null> {
  if (!servesCoordination(session)) return null;
  const endsAt = Date.now() + limits.waitMs;
  const reply = stateOf(
    await inTime(
      session.request({ type: "coordination_read", ...(focusLine ? { focusLine } : {}) }),
      endsAt,
    ),
  );
  const here = hereId(session);
  const first = new Set((limits.first?.(reply.view) ?? []).filter((id) => id !== undefined && id !== here));
  const others = [...new Set([...first, ...coordinationLines(reply.view, here, reply.view.focusLine ?? focusLine)])].filter((id): id is string => id !== undefined);
  const probe: HostLineProbe =
    others.length > 0
      ? await probeHostLines(host, extra, target, session.model().modelId, others, limits.opens, Math.max(0, endsAt - Date.now()))
      : { open: new Set<string>(), denied: new Set<string>(), unchecked: new Set<string>() };
  const keepLine = (lineId: string) => lineId === here || probe.open.has(lineId);
  // A branch the host refuses isn't mentioned, not even in a count.
  const notRead = probe.unchecked.size;
  const { claims } = projectClaimsForHost(reply.view.claims, here, probe);
  const decisions = reply.view.decisions.filter((d) => keepLine(d.line) && (!d.questionLine || keepLine(d.questionLine)));
  const visibleDecisionIds = new Set(decisions.map((d) => d.id));
  const pendingConfirmations = reply.view.pendingConfirmations.filter((d) => visibleDecisionIds.has(d.id));
  const dependencies = reply.view.dependencies.map((dep): DependencyViewItem => {
    const from = [dep.targetLine, dep.baselineLine, ...(dep.baselineSourceLines ?? [])].filter((id): id is string => id !== undefined && id !== "any");
    if (dep.sourceRedacted || from.some((id) => !keepLine(id))) {
      // What it was based on came from a branch this caller can't open: keep only what the caller wrote themselves.
      const { id, line, actor, origin, kind, claimId, elementIds, fields, questionId, decisionId, assumption, recordedAt, updatedAt, canManage } = dep;
      return {
        id, line, actor, origin, kind, assumption, recordedAt, updatedAt,
        ...(claimId ? { claimId } : {}),
        ...(elementIds ? { elementIds } : {}),
        ...(fields ? { fields } : {}),
        ...(questionId ? { questionId } : {}),
        ...(decisionId ? { decisionId } : {}),
        ...(canManage !== undefined ? { canManage } : {}),
        status: "unverified",
        matchingEvents: [],
        sourceRedacted: true,
      };
    }
    const { sources: _sources, baselineDrifts: _drifts, liveSourceLine: _line, liveSourceRevision: _revision, liveBaseline: _values, livePresence: _presence, outcome, ...rest } = dep;
    const sources = (dep.sources ?? []).flatMap((source) => {
      if (!keepLine(source.line)) return [];
      if (!source.notes) return [source];
      // A note keeps the branch it was written on after that branch merges, and is shown only to someone who can open it.
      const { notes: all, ...rest } = source;
      const notes = all.filter((note) => keepLine(note.line));
      if (notes.length === 0 && source.drifts.length === 0 && !source.unread) return [];
      return [{ ...rest, ...(notes.length > 0 ? { notes } : {}) }];
    });
    const first = sources.find((source) => source.unread !== true);
    const matchingEvents = dep.matchingEvents.filter((ev) => keepLine(ev.sourceLine) && (ev.kind !== "decision_confirmed" || (ev.decisionId !== undefined && visibleDecisionIds.has(ev.decisionId))));
    const decided = dep.kind === "decision" && dep.decisionId !== undefined && visibleDecisionIds.has(dep.decisionId);
    // A branch that couldn't be confirmed may hold the change, so what is left never reads as "holds".
    const status = dep.status === "changed" && !first && !decided ? "unverified" : dep.status;
    return {
      ...rest,
      status,
      matchingEvents,
      ...(outcome && decided ? { outcome } : {}),
      ...(sources.length > 0 ? { sources } : {}),
      ...(first ? { liveSourceLine: first.line } : {}),
      ...(first?.revision !== undefined ? { liveSourceRevision: first.revision } : {}),
      ...(first?.liveBaseline ? { liveBaseline: first.liveBaseline } : {}),
      ...(first?.livePresence ? { livePresence: first.livePresence } : {}),
      ...(first && first.drifts.length > 0 ? { baselineDrifts: first.drifts } : {}),
    };
  });
  const relevantChanges = reply.view.relevantChanges.filter(
    (r) =>
      keepLine(r.event.sourceLine) &&
      (r.event.kind !== "decision_confirmed" || (r.event.decisionId !== undefined && visibleDecisionIds.has(r.event.decisionId))),
  );
  // A pointer to the caller's other branches names only branches, and updates from branches, this host lets them open.
  const elsewhere = (reply.view.elsewhere ?? []).flatMap((work) => {
    const updatesFrom = work.updatesFrom.filter((from) => keepLine(from.line));
    return keepLine(work.line) && updatesFrom.length > 0 ? [{ ...work, updatesFrom }] : [];
  });
  const { updatesPending: _pending, elsewhere: _elsewhere, ...view } = reply.view;
  const openNames = new Set([
    ...reply.view.claims.filter((claim) => keepLine(claim.line)).map((claim) => claim.lineName),
    ...dependencies.flatMap((dep) => (dep.sources ?? []).map((source) => source.lineName)),
    ...relevantChanges.map((item) => item.sourceLineName),
    "Main",
  ]);
  const updatesPending = (reply.view.updatesPending ?? []).filter((name) => openNames.has(name));
  return {
    ...view,
    ...(updatesPending.length > 0 ? { updatesPending } : {}),
    claims,
    dependencies,
    relevantChanges,
    decisions,
    pendingConfirmations,
    ...(elsewhere.length > 0 ? { elsewhere } : {}),
    policy: reply.policy,
    ...(notRead > 0 ? { notRead } : {}),
  };
}

const changeForMcp = (drift: PropertyDelta) => ({
  ...(drift.elementId ? { element_id: drift.elementId } : {}),
  ...(drift.elementLabel ? { element: drift.elementLabel } : {}),
  field: drift.label ?? drift.field,
  was: drift.previous,
  now: drift.next,
  ...(drift.unit ? { unit: drift.unit } : {}),
  ...(drift.previousUnit ? { was_unit: drift.previousUnit } : {}),
});

export const HOW_TO_REVIEW = 'After checking your work, run branches.reviewDependency(ctx, { id, from: "<branch>", accept: "theirs" | "ours", assumption? }) in a script with reads: { coordination: true }.';

/** A changed dependency as an agent reads it: which branch changed what, from what to what. */
export function changedDependencyForMcp(dep: DependencyViewItem): Record<string, unknown> {
  const sources = dep.sources ?? [];
  const { outcome } = dep;
  return {
    id: dep.id,
    assumption: dep.assumption,
    ...(dep.elementIds ? { element_ids: dep.elementIds } : {}),
    ...(sources.length > 0
      ? {
          changed_by: sources.slice(0, 6).map((source) => ({
            branch: source.lineName,
            ...(source.revision !== undefined ? { revision: source.revision } : {}),
            ...(source.drifts.length > 0 ? { changes: source.drifts.slice(0, 12).map(changeForMcp) } : {}),
            ...(source.drifts.length > 12 ? { changes_total: source.drifts.length } : {}),
            ...(source.notes ? { unread_notes: source.notes.map((note) => ({ from: note.actor.personName ?? note.actor.name, summary: note.summary, ...(note.note ? { note: note.note } : {}) })) } : {}),
            ...(source.unread ? { could_not_read: true } : {}),
          })),
        }
      : {}),
    ...(sources.length > 6 ? { changed_by_total: sources.length } : {}),
    ...(outcome
      ? { decided: { outcome: outcome.status, title: outcome.title, [outcome.status === "confirmed" ? "decision" : "proposal"]: outcome.decision, branch: outcome.lineName, ...(outcome.by ? { by: outcome.by } : {}), ...(outcome.note ? { note: outcome.note } : {}) } }
      : {}),
  };
}

/** Why a dependency can't be called good, and what to do about it. */
function unverifiedReason(dep: DependencyViewItem): string {
  if (dep.sourceRedacted) return "Its values came from a branch you can't open. Ask for access, or remove it.";
  if (dep.closedBaselineLines && dep.closedBaselineLines.length > 0) return `The branch its value came from closed without merging. Run branches.reviewDependency(ctx, { id: "${dep.id}", accept: "ours" }) to use this branch's value.`;
  const unread = (dep.sources ?? []).filter((source) => source.unread).map((source) => `"${source.lineName}"`);
  if (unread.length > 0) return `${unread.join(", ")} couldn't be read just now. Read again with reads: { coordination: { focusLine: "<branch>" } }.`;
  if (dep.kind === "question" || dep.kind === "decision") return `The ${dep.kind} it waits on isn't on this branch or any branch you can open.`;
  if (dep.elementIds && dep.elementIds.length > 0) return "Not every branch it depends on could be checked, or something it watches isn't on this branch or any branch you can open. Check element_ids, then read again.";
  return "It couldn't be checked. Read again.";
}

/** Said when a branch starts, and again on an edit to a branch nobody has claimed. */
export const HOW_TO_CLAIM = "Before drawing, say what this branch is taking on so other agents don't do it too: branches.claimWork(ctx, { title, scope: { elementIds, disciplines, areas } }), in its own script on this branch.";

const CLAIMS_SHOWN = 20;

/** Says when some branches' claims weren't read, so silence isn't taken for "nobody has this". */
export const claimsNotChecked = (coord: SliceBranchCoordination): Record<string, unknown> =>
  coord.notRead ? { claims_not_checked: `${coord.notRead} more branch${coord.notRead === 1 ? "" : "es"} couldn't be checked in time. Read them with branches.coordination(ctx) before you draw.` } : {};

/** Work other branches have claimed, for an agent about to start a branch. */
export function claimedElsewhereForMcp(coord: SliceBranchCoordination | null | undefined): Record<string, unknown> {
  if (coord === null) return {};
  if (!coord) return { claims_not_checked: "The branches' claims couldn't be read, so someone may already be doing this. Check with branches.coordination(ctx) before you draw." };
  const claims = coord.claims.filter((c) => c.status !== "done");
  const unread = claimsNotChecked(coord);
  if (claims.length === 0) return unread;
  return {
    ...unread,
    work_already_claimed: claims.slice(0, CLAIMS_SHOWN).map((c) => ({
      branch: c.lineName,
      owner: c.actor.personName ?? c.actor.name,
      ...(c.actor.kind === "agent" ? { agent: c.actor.name } : {}),
      title: c.title,
      ...(Object.keys(c.scope).length > 0 ? { scope: c.scope } : {}),
    })),
    ...(claims.length > CLAIMS_SHOWN ? { work_already_claimed_total: claims.length, see_the_rest: "branches.coordination(ctx).claims lists them all." } : {}),
    if_yours_is_there: "If the same assignment is on this list, stop here and don't change the model. Tell your person who has it, and ask whether they want you to help or to try a second version. Claim with role: \"alternative\" only after your person asks for one.",
  };
}

/** Compact, relevance-prioritized, quiet-when-empty `coordination` block for `bim_model_summary`. */
export function coordinationSummaryForMcp(coord: SliceBranchCoordination): Record<string, unknown> | undefined {
  const activeClaims = coord.claims
    .filter((c) => c.status !== "done")
    .sort(
      (a, b) =>
        Number(b.onCurrentLine) - Number(a.onCurrentLine) ||
        Number(b.overlapsCurrentLine) - Number(a.overlapsCurrentLine) ||
        Number(b.yours) - Number(a.yours),
    );
  const changedDeps = coord.dependencies.filter((d) => d.status === "changed");
  // A change to something this branch depends on is told once, with that dependency.
  const told = new Set(changedDeps.slice(0, 8).map((d) => d.id));
  const unseenChanges = coord.relevantChanges.filter((r) => r.unseen && !(r.dependencyId !== undefined && told.has(r.dependencyId)));
  const unverifiedDeps = coord.dependencies.filter((d) => d.status === "unverified");
  const confirmedUnseen = coord.decisions.filter((d) => d.status === "confirmed" && d.unseen);
  // A decision is news once. After that it is in branches.coordination(ctx).decisions for whoever asks.
  const confirmedShown = confirmedUnseen.slice(0, 4);
  const elsewhere = coord.elsewhere ?? [];
  const hasAnything =
    activeClaims.length > 0 ||
    unseenChanges.length > 0 ||
    changedDeps.length > 0 ||
    unverifiedDeps.length > 0 ||
    coord.pendingConfirmations.length > 0 ||
    confirmedShown.length > 0 ||
    elsewhere.length > 0 ||
    Boolean(coord.notRead);
  if (!hasAnything) return undefined;
  const shownClaims = activeClaims.slice(0, 8);
  return {
    note: coord.note,
    policy: {
      routine: coord.policy.routine,
      sourced_decisions: "confirm_by_person",
    },
    latest_seq: coord.latestSeq,
    last_seen_seq: coord.lastSeenSeq,
    ...(changedDeps.length > 0
      ? {
          changed_dependencies: changedDeps.slice(0, 8).map(changedDependencyForMcp),
          ...(changedDeps.length > 8 ? { changed_dependencies_total: changedDeps.length } : {}),
          to_review: HOW_TO_REVIEW,
        }
      : {}),
    ...(unverifiedDeps.length > 0
      ? {
          unverified_dependencies: unverifiedDeps.slice(0, 6).map((d) => ({ id: d.id, assumption: d.assumption, reason: unverifiedReason(d) })),
        }
      : {}),
    ...(unseenChanges.length > 0
      ? {
          relevant_changes: unseenChanges.slice(0, 10).map((r) => ({
            seq: r.event.seq,
            branch: r.sourceLineName,
            revision: r.event.sourceRevision,
            match: r.matchKind,
            summary: r.event.summary,
            ...(r.event.note ? { note: r.event.note } : {}),
            ...(r.event.elementId ? { element_id: r.event.elementId } : {}),
            ...(r.event.deltas.length > 0 ? { deltas: r.event.deltas } : {}),
            reason: r.reason,
            ...(r.assumption ? { assumption: r.assumption } : {}),
          })),
          ...(unseenChanges.length > 10 ? { relevant_changes_total: unseenChanges.length } : {}),
          mark_seen: `branches.dependOn(ctx, { ackEventSeq: <seq> }) marks one seen, and { ackSeq: ${coord.latestSeq} } marks everything up to now seen. Reviewing a dependency marks its own.`,
        }
      : {}),
    ...(elsewhere.length > 0
      ? {
          your_other_branches: elsewhere.slice(0, 6).map((work) => ({
            branch: work.lineName,
            ...(work.claims > 0 ? { claims: work.claims } : {}),
            ...(work.dependencies > 0 ? { dependencies: work.dependencies } : {}),
            updates_from: work.updatesFrom.map((from) => from.lineName),
          })),
          see_other_branches: 'You have work there with updates you haven\'t seen. Read that branch for what changed: bim_model_summary with branch: "<branch>".',
        }
      : {}),
    ...(coord.pendingConfirmations.length > 0
      ? {
          pending_confirmations: coord.pendingConfirmations.slice(0, 6).map((d) => ({
            id: d.id,
            branch: d.lineName,
            title: d.title,
            ...(d.questionId ? { question_id: d.questionId } : {}),
            ...(d.questionText ? { question_text: d.questionText } : {}),
            ...(d.questionLineName ? { answers_question_on: d.questionLineName } : {}),
            decision: d.decision,
            source: d.source,
            proposed_by: d.proposedBy.name,
            waits_for: d.proposedBy.personName ?? d.proposedBy.name,
          })),
        }
      : {}),
    ...(shownClaims.length > 0
      ? {
          active_claims: shownClaims.map((c) => ({
            id: c.id,
            branch: c.lineName,
            owner: c.actor.personName ?? c.actor.name,
            ...(c.actor.kind === "agent" ? { agent: c.actor.name } : {}),
            role: c.role,
            status: c.status,
            title: c.title,
            ...(Object.keys(c.scope).length > 0 ? { scope: c.scope } : {}),
            ...(c.leadClaimId ? { lead_claim_id: c.leadClaimId } : {}),
            ...(c.overlapsCurrentLine ? { overlaps_current_line: true } : {}),
            ...(c.stale ? { stale: true } : {}),
            ...(c.yours ? { yours: true } : {}),
          })),
          ...(activeClaims.length > shownClaims.length ? { active_claims_total: activeClaims.length } : {}),
        }
      : {}),
    ...(confirmedShown.length > 0
      ? {
          confirmed_decisions: confirmedShown.map((d) => ({
            id: d.id,
            title: d.title,
            ...(d.questionId ? { question_id: d.questionId } : {}),
            decision: d.decision,
            source: d.source,
            confirmed_by: d.confirmedBy?.personName ?? d.confirmedBy?.name,
            ...(d.unseen ? { unseen: true } : {}),
          })),
        }
      : {}),
    ...(coord.notRead
      ? {
          branches_not_read: coord.notRead,
          incomplete: true,
        }
      : {}),
  };
}

export type CoordinationBranchAction = Extract<
  ScriptBranchAction,
  { readonly action: "coordination_claim" | "coordination_depend" | "coordination_decide" }
>;

export function isCoordinationBranchAction(action: ScriptBranchAction): action is CoordinationBranchAction {
  return action.action === "coordination_claim" || action.action === "coordination_depend" || action.action === "coordination_decide";
}

export function isRoutineCoordinationAction(action: ScriptBranchAction): boolean {
  if (action.action === "coordination_claim" || action.action === "coordination_depend") return true;
  if (action.action === "coordination_decide" && action.mode === "propose") return true;
  return false;
}

export function confirmsSourcedDecisionAction(action: ScriptBranchAction): boolean {
  return action.action === "coordination_decide" && (action.mode === "confirm" || action.mode === "reject");
}

/** Executes a coordination branch action over the model server session, filtering any peer-branch overlaps or decisions through host readability when provided. */
export async function executeCoordinationAction(
  session: AgentSession,
  action: CoordinationBranchAction,
  opts?: {
    readonly onBehalfOfAgent?: { readonly agentId: string; readonly name: string };
    readonly hostAccess?: { readonly host: Pick<ModelAccess, "withModel">; readonly extra: unknown; readonly target: { readonly project_id: string } };
  },
): Promise<AgentBranchResult> {
  if (!servesCoordination(session)) return { status: "refused", message: COORDINATION_UNAVAILABLE };
  const branch = session.branch();
  const here = hereId(session);
  const agentTag = opts?.onBehalfOfAgent ? { onBehalfOfAgent: opts.onBehalfOfAgent } : {};
  const probeOtherLines = async (
    lineIds: readonly (string | undefined)[],
    limits: CoordinationReadLimits = SCRIPT_COORDINATION_LIMITS,
  ): Promise<HostLineProbe | null> => {
    if (!opts?.hostAccess) return null;
    const others = [...new Set(lineIds.filter((id): id is string => Boolean(id) && id !== "any" && id !== here))];
    if (others.length === 0) return { open: new Set<string>(), denied: new Set<string>(), unchecked: new Set<string>() };
    return probeHostLines(
      opts.hostAccess.host,
      opts.hostAccess.extra,
      opts.hostAccess.target,
      session.model().modelId,
      others,
      limits.opens,
      limits.waitMs,
    );
  };
  /**
   * The model server's words, which may name branches. They are repeated only
   * when this caller can open every branch they name through this host;
   * otherwise `plain` is said instead.
   */
  const said = async (text: string, lines: readonly string[] | undefined, plain: string): Promise<string> => {
    if (!lines || lines.length === 0 || !opts?.hostAccess) return text;
    const probe = await probeOtherLines(lines);
    return probe && lines.every((id) => id === here || probe.open.has(id)) ? text : plain;
  };
  const whyRefused = (reply: Exclude<BranchServerMessage, { type: "coordination_state" }>): Promise<string> =>
    reply.type === "request_refused" ? said(reply.reason, reply.namedLines, REFUSAL_NAMES_HIDDEN_BRANCH) : Promise.resolve(COORDINATION_UNAVAILABLE);
  if (action.action === "coordination_claim") {
    const reply = await session.request({
      type: "coordination_claim_set",
      claim: action.claim,
      ...(action.claimId ? { claimId: action.claimId } : {}),
      ...agentTag,
    });
    if (reply.type !== "coordination_state") {
      return { status: "refused", message: await whyRefused(reply) };
    }
    // The incumbent lead and overlapping claims are checked before unrelated ones.
    const leadClaimLine = reply.claim?.leadClaimId
      ? reply.view.claims.find((c) => c.id === reply.claim?.leadClaimId)?.line
      : undefined;
    const probe = await probeOtherLines([
      leadClaimLine,
      ...(reply.overlaps ?? []).map((o) => o.claim.line),
      reply.claim?.line,
      ...reply.view.claims.map((c) => c.line),
    ]);
    let safeClaim = reply.claim;
    let safeOverlaps = reply.overlaps;
    let finalMessage = reply.message ?? "Updated coordination claim.";
    if (probe) {
      const keepLine = (id: string) => id === here || probe.open.has(id);
      const { claims: projectedClaims, unverifiedLeadClaimIds } = projectClaimsForHost(reply.view.claims, here, probe);
      const projectedById = new Map(projectedClaims.map((c) => [c.id, c] as const));
      safeOverlaps = reply.overlaps?.flatMap((o) => {
        if (!keepLine(o.claim.line)) return [];
        const proj = projectedById.get(o.claim.id);
        return proj ? [{ ...o, claim: proj }] : [];
      });
      if (reply.claim) {
        if (keepLine(reply.claim.line)) {
          safeClaim = projectedById.get(reply.claim.id) ?? reply.claim;
          const where = branch ? `branch "${branch.name}"` : "Main";
          if (safeOverlaps && safeOverlaps.length > 0 && safeClaim.leadClaimId) {
            finalMessage = `Recorded "${safeClaim.title}" on ${where} as ${safeClaim.role}; an earlier claimant already leads overlapping work.`;
          } else if (unverifiedLeadClaimIds.has(safeClaim.id)) {
            finalMessage = `Recorded "${safeClaim.title}" on ${where} as ${safeClaim.role}; overlapping lead branch could not be verified within host read limits.`;
          } else {
            finalMessage = `Recorded "${safeClaim.title}" on ${where} as ${safeClaim.role}.`;
          }
        } else {
          safeClaim = undefined;
        }
      }
    }
    return {
      status: "coordination_saved",
      branch,
      action: action.action,
      message: finalMessage,
      ...(safeClaim ? { claim: safeClaim } : {}),
      ...(safeOverlaps && safeOverlaps.length > 0 ? { overlaps: safeOverlaps } : {}),
      latest_seq: reply.view.latestSeq,
    };
  }
  if (action.action === "coordination_depend") {
    let lastReply: Extract<BranchServerMessage, { type: "coordination_state" }> | null = null;
    const messages: string[] = [];
    const savedParts: string[] = [];
    const failWith = (reason: string): AgentBranchResult =>
      savedParts.length > 0
        ? {
            status: "refused",
            partial: true,
            saved_parts: savedParts,
            message: `Partially saved (${savedParts.join(", ")}), then refused: ${reason}`,
          }
        : { status: "refused", message: reason };
    if ((action.dependencies && action.dependencies.length > 0) || (action.removeDependencyIds && action.removeDependencyIds.length > 0)) {
      const r = await session.request({
        type: "coordination_dependency_set",
        // A review of an automatic dependency leaves it automatic; anything new is declared.
        items: [...(action.dependencies ?? [])],
        ...(action.removeDependencyIds && action.removeDependencyIds.length > 0 ? { removeIds: [...action.removeDependencyIds] } : {}),
        ...(action.replace ? { replace: true } : {}),
        originScope: "declared",
        ...agentTag,
      });
      if (r.type !== "coordination_state") {
        return failWith(await whyRefused(r));
      }
      lastReply = r;
      savedParts.push("dependencies");
      if (r.message) messages.push(await said(r.message, r.namedLines, r.plainMessage ?? "Updated coordination dependencies."));
    }
    if (action.handoff) {
      let r: BranchServerMessage;
      try {
        r = await session.request({
          type: "coordination_handoff",
          summary: action.handoff.summary,
          ...(action.handoff.note ? { note: action.handoff.note } : {}),
          ...(action.handoff.elementIds ? { elementIds: action.handoff.elementIds } : {}),
          ...(action.handoff.affectedDisciplines ? { affectedDisciplines: action.handoff.affectedDisciplines } : {}),
          ...(action.handoff.affectedAreas ? { affectedAreas: action.handoff.affectedAreas } : {}),
          ...agentTag,
        });
      } catch (err) {
        return failWith(err instanceof Error ? err.message : COORDINATION_UNAVAILABLE);
      }
      if (r.type !== "coordination_state") {
        return failWith(await whyRefused(r));
      }
      lastReply = r;
      savedParts.push("handoff");
      if (r.message) messages.push(r.message);
    }
    if (action.ackSeq !== undefined || action.ackEventSeq !== undefined) {
      let r: BranchServerMessage;
      try {
        r = await session.request({
          type: "coordination_ack",
          ...(action.ackSeq !== undefined ? { seenSeq: action.ackSeq } : {}),
          ...(action.ackEventSeq !== undefined ? { eventSeq: action.ackEventSeq } : {}),
          ...agentTag,
        });
      } catch (err) {
        return failWith(err instanceof Error ? err.message : COORDINATION_UNAVAILABLE);
      }
      if (r.type !== "coordination_state") {
        return failWith(await whyRefused(r));
      }
      lastReply = r;
      savedParts.push("acknowledgement");
      if (r.message) messages.push(r.message);
    }
    return {
      status: "coordination_saved",
      branch,
      action: action.action,
      message: messages.join(" ") || "Updated coordination dependencies.",
      ...(lastReply ? { latest_seq: lastReply.view.latestSeq } : {}),
    };
  }
  if (action.mode === "propose") {
    const reply = await session.request({
      type: "coordination_decision_propose",
      ...(action.id ? { id: action.id } : {}),
      ...(action.questionId ? { questionId: action.questionId } : {}),
      ...(action.questionLine ? { questionLine: action.questionLine } : {}),
      title: action.title,
      decision: action.decision,
      source: action.source,
      ...(action.affectsDisciplines ? { affectsDisciplines: action.affectsDisciplines } : {}),
      ...(action.affectsAreas ? { affectsAreas: action.affectsAreas } : {}),
      ...(action.elementIds ? { elementIds: action.elementIds } : {}),
      ...agentTag,
    });
    if (reply.type !== "coordination_state") {
      return { status: "refused", message: await whyRefused(reply) };
    }
    const probe = await probeOtherLines([reply.decision?.line, reply.decision?.questionLine]);
    const keepLine = (id: string) => id === here || (probe ? probe.open.has(id) : true);
    const safeDecision =
      reply.decision &&
      (!probe || (keepLine(reply.decision.line) && (!reply.decision.questionLine || keepLine(reply.decision.questionLine))))
        ? reply.decision
        : undefined;
    return {
      status: "coordination_saved",
      branch,
      action: "coordination_decide",
      message: reply.message ?? "Proposed sourced decision (awaiting confirmation).",
      ...(safeDecision ? { decision: safeDecision } : {}),
      latest_seq: reply.view.latestSeq,
    };
  }
  const reply = await session.request({
    type: "coordination_decision_confirm",
    decisionId: action.decisionId,
    outcome: action.mode === "confirm" ? "confirmed" : "rejected",
    ...(action.expectedSeq !== undefined ? { expectedSeq: action.expectedSeq } : {}),
    ...(action.note ? { note: action.note } : {}),
    ...(action.shareSource !== undefined ? { shareSource: action.shareSource } : {}),
  });
  if (reply.type !== "coordination_state") {
    return { status: "refused", message: await whyRefused(reply) };
  }
  const decided = `Decision ${action.mode === "confirm" ? "confirmed" : "rejected"}.`;
  const probe = await probeOtherLines([reply.decision?.line, reply.decision?.questionLine]);
  const keepLine = (id: string) => id === here || (probe ? probe.open.has(id) : true);
  const safeDecision =
    reply.decision &&
    (!probe || (keepLine(reply.decision.line) && (!reply.decision.questionLine || keepLine(reply.decision.questionLine))))
      ? reply.decision
      : undefined;
  return {
    status: "coordination_saved",
    branch,
    action: "coordination_decide",
    message: await said(reply.message ?? decided, reply.namedLines, reply.plainMessage ?? decided),
    ...(safeDecision ? { decision: safeDecision } : {}),
    latest_seq: reply.view.latestSeq,
  };
}

/**
 * Automatically captures cross-discipline element dependencies ONLY from elements
 * actually modified/created by an applied edit (never from read-only slices: AC7).
 */
export async function autoCaptureEditDependencies(session: AgentSession, model: ModelState, changedIds: readonly string[]): Promise<void> {
  if (!servesCoordination(session) || changedIds.length === 0) return;
  const touched = new Set(changedIds);
  const connected = connectedElementIdsFor(model, touched);
  const autoItems: { kind: "element"; origin: "auto"; elementIds: string[]; assumption: string }[] = [];
  const seenNeighbor = new Set<string>();
  for (const id of changedIds) {
    const el = model.elements[id];
    if (!el) continue;
    const myDisc = partitionOf(el)?.discipline;
    const myLabel = coordinationElementLabel(el, id);
    for (const neighborId of connected.get(id) ?? []) {
      if (touched.has(neighborId) || seenNeighbor.has(neighborId)) continue;
      const neighbor = model.elements[neighborId];
      if (!neighbor) continue;
      const nDisc = partitionOf(neighbor)?.discipline;
      if (nDisc && myDisc && nDisc !== myDisc) {
        seenNeighbor.add(neighborId);
        const nLabel = coordinationElementLabel(neighbor, neighborId);
        autoItems.push({
          kind: "element",
          origin: "auto",
          elementIds: [neighborId],
          assumption: `${myLabel} connects to or is hosted by ${nLabel} (${nDisc})`,
        });
        if (autoItems.length >= 12) break;
      }
    }
    if (autoItems.length >= 12) break;
  }
  if (autoItems.length === 0) return;
  try {
    await session.request({ type: "coordination_dependency_set", items: autoItems, originScope: "auto" });
  } catch {
    // Advisory auto-dependency capture never fails an already committed model edit.
  }
}
