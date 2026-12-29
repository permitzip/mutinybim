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
  type ModelState,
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

export interface CoordinationReadLimits {
  readonly opens: number;
  readonly waitMs: number;
}

export const SCRIPT_COORDINATION_LIMITS: CoordinationReadLimits = { opens: 20, waitMs: 10_000 };
export const SUMMARY_COORDINATION_LIMITS: CoordinationReadLimits = { opens: 6, waitMs: 2_500 };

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
  coord: Pick<CoordinationView, "claims" | "dependencies" | "relevantChanges" | "decisions" | "pendingConfirmations"> | null | undefined,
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
    // are confirmed openable instead of falsely redacted (Claude N3 / Codex #6).
    if (!dep.sourceRedacted) {
      add(dep.targetLine);
      add(dep.baselineLine);
      add(dep.liveSourceLine);
      for (const srcLine of dep.baselineSourceLines ?? []) add(srcLine);
      for (const gapLine of dep.historyGapLines ?? []) add(gapLine);
      for (const detail of dep.historyGapDetails ?? []) add(detail.line);
    }
  }
  for (const r of coord.relevantChanges) if (r.unseen) add(r.event.sourceLine);
  for (const d of coord.pendingConfirmations) {
    add(d.line);
    add(d.questionLine);
  }
  for (const r of coord.relevantChanges) add(r.event.sourceLine);
  // Prioritize incumbent lead claims and overlapping claims ahead of unrelated claims (Claude R9 B1 / Codex R9 B4).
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
 * open cap or timeout (Claude R9 B1 / Codex R9 B4 / Codex R10 B5).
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
 * branch was merely unchecked due to an open cap or timeout — Claude R9 B1 / Codex R9 B4).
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
  const others = coordinationLines(reply.view, here, focusLine);
  const probe: HostLineProbe =
    others.length > 0
      ? await probeHostLines(host, extra, target, session.model().modelId, others, limits.opens, Math.max(0, endsAt - Date.now()))
      : { open: new Set<string>(), denied: new Set<string>(), unchecked: new Set<string>() };
  const keepLine = (lineId: string) => lineId === here || probe.open.has(lineId);
  const notRead = others.length - probe.open.size;
  const { claims } = projectClaimsForHost(reply.view.claims, here, probe);
  const decisions = reply.view.decisions.filter((d) => keepLine(d.line) && (!d.questionLine || keepLine(d.questionLine)));
  const visibleDecisionIds = new Set(decisions.map((d) => d.id));
  const pendingConfirmations = reply.view.pendingConfirmations.filter((d) => visibleDecisionIds.has(d.id));
  const dependencies = reply.view.dependencies.map((dep) => {
    const targetUnreadable = dep.targetLine !== undefined && dep.targetLine !== "any" && !keepLine(dep.targetLine);
    const baselineUnreadable = dep.baselineLine !== undefined && !keepLine(dep.baselineLine);
    const contributingUnreadable = (dep.baselineSourceLines ?? []).some((lineId) => !keepLine(lineId));
    const liveSourceUnreadable = dep.liveSourceLine !== undefined && !keepLine(dep.liveSourceLine);
    if (targetUnreadable || baselineUnreadable || contributingUnreadable || dep.sourceRedacted) {
      const {
        targetLine: _dropTarget,
        baselineLine: _dropBaselineLine,
        baselineRevision: _dropBaselineRev,
        baseline: _dropBaseline,
        baselinePresence: _dropPresence,
        reviewedAbsentIds: _dropRevAbsent,
        baselineSourceLines: _dropSources,
        closedBaselineLines: _dropClosedSources,
        targetClosedUnmerged: _dropTargetClosed,
        recoveryBaseline: _dropRecoveryBaseline,
        recoveryPresence: _dropRecoveryPresence,
        historyGapLines: _dropHistoryGapLines,
        historyGapDetails: _dropHistoryGapDetails,
        baselineFieldMeta: _dropFieldMeta,
        baselineDrifts: _dropDrifts,
        derivedElementIds: _dropDerived,
        liveSourceLine: _dropLiveLine,
        liveSourceRevision: _dropLiveRev,
        liveBaseline: _dropLiveBaseline,
        livePresence: _dropLivePresence,
        ...safeDep
      } = dep;
      return {
        ...safeDep,
        status: "unverified" as const,
        matchingEvents: [],
        sourceRedacted: true,
      };
    }
    const filteredEvents = dep.matchingEvents.filter(
      (ev) => keepLine(ev.sourceLine) && (ev.kind !== "decision_confirmed" || (ev.decisionId !== undefined && visibleDecisionIds.has(ev.decisionId))),
    );
    const filteredDrifts = dep.baselineDrifts?.filter((drift) => drift.sourceLine !== undefined && keepLine(drift.sourceLine));
    const hasDrift = (filteredDrifts?.length ?? 0) > 0;
    const status =
      dep.status === "changed" && filteredEvents.length === 0 && !hasDrift
        ? notRead > 0 || liveSourceUnreadable
          ? "unverified"
          : "holds"
        : dep.status;
    const {
      liveSourceLine: rawLiveLine,
      liveSourceRevision: rawLiveRev,
      liveBaseline: rawLiveBaseline,
      livePresence: rawLivePresence,
      historyGapLines: rawGapLines,
      historyGapDetails: rawGapDetails,
      ...depWithoutLive
    } = dep;
    const filteredGapLines = rawGapLines?.filter((ln) => keepLine(ln));
    const filteredGapDetails = rawGapDetails?.filter((d) => keepLine(d.line));
    return {
      ...depWithoutLive,
      ...(!liveSourceUnreadable && rawLiveLine ? { liveSourceLine: rawLiveLine } : {}),
      ...(!liveSourceUnreadable && rawLiveRev !== undefined ? { liveSourceRevision: rawLiveRev } : {}),
      ...(!liveSourceUnreadable && rawLiveBaseline ? { liveBaseline: rawLiveBaseline } : {}),
      ...(!liveSourceUnreadable && rawLivePresence ? { livePresence: rawLivePresence } : {}),
      ...(filteredGapLines && filteredGapLines.length > 0 ? { historyGapLines: filteredGapLines } : {}),
      ...(filteredGapDetails && filteredGapDetails.length > 0 ? { historyGapDetails: filteredGapDetails } : {}),
      status,
      matchingEvents: filteredEvents,
      ...(filteredDrifts && filteredDrifts.length > 0 ? { baselineDrifts: filteredDrifts } : { baselineDrifts: undefined }),
    };
  });
  const relevantChanges = reply.view.relevantChanges.filter(
    (r) =>
      keepLine(r.event.sourceLine) &&
      (r.event.kind !== "decision_confirmed" || (r.event.decisionId !== undefined && visibleDecisionIds.has(r.event.decisionId))),
  );
  return {
    ...reply.view,
    claims,
    dependencies,
    relevantChanges,
    decisions,
    pendingConfirmations,
    policy: reply.policy,
    ...(notRead > 0 ? { notRead } : {}),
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
  const unseenChanges = coord.relevantChanges.filter((r) => r.unseen);
  const changedDeps = coord.dependencies.filter((d) => d.status === "changed");
  const unverifiedDeps = coord.dependencies.filter((d) => d.status === "unverified");
  const confirmedUnseen = coord.decisions.filter((d) => d.status === "confirmed" && d.unseen);
  const confirmedShown = confirmedUnseen.length > 0 ? confirmedUnseen.slice(0, 4) : coord.decisions.filter((d) => d.status === "confirmed").slice(0, 2);
  const hasAnything =
    activeClaims.length > 0 ||
    unseenChanges.length > 0 ||
    changedDeps.length > 0 ||
    unverifiedDeps.length > 0 ||
    coord.pendingConfirmations.length > 0 ||
    confirmedShown.length > 0 ||
    Boolean(coord.historyTrimmedBeforeSeq) ||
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
    ...(coord.historyTrimmedBeforeSeq !== undefined
      ? {
          history_trimmed_before_seq: coord.historyTrimmedBeforeSeq,
          history_note: `Older coordination events before #${coord.historyTrimmedBeforeSeq} were trimmed; recent per-field alerts for watched dependencies and active claims are retained up to the 250-event reserve.`,
        }
      : {}),
    ...(changedDeps.length > 0
      ? {
          changed_dependencies: changedDeps.slice(0, 8).map((d) => ({
            id: d.id,
            assumption: d.assumption,
            element_ids: d.elementIds,
            latest_change: d.matchingEvents.at(-1)?.summary,
            ...(d.baselineDrifts && d.baselineDrifts.length > 0 ? { baseline_drifts: d.baselineDrifts } : {}),
          })),
        }
      : {}),
    ...(unverifiedDeps.length > 0
      ? {
          unverified_dependencies: unverifiedDeps.slice(0, 6).map((d) => ({
            id: d.id,
            assumption: d.assumption,
            ...(d.closedBaselineLines && d.closedBaselineLines.length > 0 ? { closed_baseline_lines: d.closedBaselineLines } : {}),
            ...(d.targetClosedUnmerged ? { target_closed_unmerged: true } : {}),
            ...(d.historyGapLines && d.historyGapLines.length > 0 ? { history_gap_lines: d.historyGapLines } : {}),
            ...(d.historyGapDetails && d.historyGapDetails.length > 0
              ? {
                  history_gap_details: d.historyGapDetails.map((g) => ({
                    line: g.line,
                    branch: g.lineName,
                    ...(g.revision !== undefined ? { revision: g.revision } : {}),
                    ...(g.drifts.length > 0 ? { drifts: g.drifts } : {}),
                  })),
                }
              : {}),
            reason: d.sourceRedacted
              ? "A contributing branch is restricted; baseline cannot be verified from your access."
              : d.closedBaselineLines && d.closedBaselineLines.length > 0
                ? "A contributing branch closed without merging; recapture affected values from your branch before relying on it."
                : d.historyGapLines && d.historyGapLines.length > 0
                  ? "A coordination publish failure or index cap left history incomplete; pass reviewFromLine to adopt a gapped branch, pass reviewFromLine with keepBaseline: true to acknowledge it while keeping your current baseline, or re-save by id (without reviewFromLine) to verify unchanged branches."
                  : "Unread branches or incomplete history prevented live verification; re-save by id (without reviewFromLine) to verify open branches while preserving accepted values.",
          })),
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
            ...(r.event.elementId ? { element_id: r.event.elementId } : {}),
            ...(r.event.deltas.length > 0 ? { deltas: r.event.deltas } : {}),
            reason: r.reason,
            ...(r.assumption ? { assumption: r.assumption } : {}),
          })),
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
            decision: d.decision,
            source: d.source,
            proposed_by: d.proposedBy.name,
            can_confirm: d.canConfirm,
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
  if (action.action === "coordination_claim") {
    const reply = await session.request({
      type: "coordination_claim_set",
      claim: action.claim,
      ...(action.claimId ? { claimId: action.claimId } : {}),
      ...agentTag,
    });
    if (reply.type !== "coordination_state") {
      return { status: "refused", message: reply.type === "request_refused" ? reply.reason : COORDINATION_UNAVAILABLE };
    }
    // Claude R9 B1 / Codex R9 B4: Prioritize the incumbent lead and overlapping claims BEFORE unrelated claims!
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
        items: (action.dependencies ?? []).map((d) => ({ ...d, origin: "declared" as const })),
        ...(action.removeDependencyIds && action.removeDependencyIds.length > 0 ? { removeIds: [...action.removeDependencyIds] } : {}),
        ...(action.replace ? { replace: true } : {}),
        originScope: "declared",
        ...agentTag,
      });
      if (r.type !== "coordination_state") {
        return failWith(r.type === "request_refused" ? r.reason : COORDINATION_UNAVAILABLE);
      }
      lastReply = r;
      savedParts.push("dependencies");
      if (r.message) messages.push(r.message);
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
        return failWith(r.type === "request_refused" ? r.reason : COORDINATION_UNAVAILABLE);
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
        return failWith(r.type === "request_refused" ? r.reason : COORDINATION_UNAVAILABLE);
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
      return { status: "refused", message: reply.type === "request_refused" ? reply.reason : COORDINATION_UNAVAILABLE };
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
    return { status: "refused", message: reply.type === "request_refused" ? reply.reason : COORDINATION_UNAVAILABLE };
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
    message: reply.message ?? `Decision ${action.mode === "confirm" ? "confirmed" : "rejected"}.`,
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
