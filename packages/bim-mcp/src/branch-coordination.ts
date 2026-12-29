// SPDX-License-Identifier: Apache-2.0
import {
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
import type { AgentSession, BranchServerMessage } from "@permitzip/bim-sync";
import { inTime } from "./branch-reader";
import { readableLines } from "./branch-questions";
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
): string[] {
  if (!coord) return [];
  const ordered: string[] = [];
  const seen = new Set<string>([here]);
  const add = (id: string | undefined) => {
    if (!id || id === "any" || seen.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };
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
    }
  }
  for (const r of coord.relevantChanges) if (r.unseen) add(r.event.sourceLine);
  for (const d of coord.pendingConfirmations) {
    add(d.line);
    add(d.questionLine);
  }
  for (const r of coord.relevantChanges) add(r.event.sourceLine);
  for (const c of coord.claims) if (c.overlapsCurrentLine) add(c.line);
  for (const d of coord.decisions) {
    add(d.line);
    add(d.questionLine);
  }
  for (const c of coord.claims) add(c.line);
  return ordered;
}

/**
 * Filters claim view items to host-readable lines and recomputes leadership strictly within
 * those host-readable claims so hidden branches can never leak via `role` or `leadClaimId` (Codex R8 B2).
 */
function projectClaimsForHost(claims: readonly ClaimViewItem[], keepLine: (lineId: string) => boolean): ClaimViewItem[] {
  const kept = claims.filter((c) => keepLine(c.line));
  const reconciled = reconcileClaimLeadership(kept);
  const byId = new Map(reconciled.map((c) => [c.id, c] as const));
  const activeIds = new Set(reconciled.filter((c) => c.status !== "done").map((c) => c.id));
  return kept.map((orig) => {
    const rec = byId.get(orig.id);
    if (!rec) return orig;
    const safeLeadId = rec.leadClaimId && activeIds.has(rec.leadClaimId) ? rec.leadClaimId : undefined;
    const { leadClaimId: _dropLead, ...rest } = orig;
    return {
      ...rest,
      role: rec.role,
      ...(safeLeadId ? { leadClaimId: safeLeadId } : {}),
    };
  });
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
): Promise<SliceBranchCoordination | null> {
  if (!servesCoordination(session)) return null;
  const endsAt = Date.now() + limits.waitMs;
  const reply = stateOf(await inTime(session.request({ type: "coordination_read" }), endsAt));
  const here = hereId(session);
  const others = coordinationLines(reply.view, here);
  const open = others.length > 0
    ? await readableLines(host, extra, target, session.model().modelId, others.slice(0, limits.opens), Math.max(0, endsAt - Date.now()))
    : new Set<string>();
  const keepLine = (lineId: string) => lineId === here || open.has(lineId);
  const notRead = others.length - open.size;
  const claims = projectClaimsForHost(reply.view.claims, keepLine);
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
        baselineDrifts: _dropDrifts,
        derivedElementIds: _dropDerived,
        liveSourceLine: _dropLiveLine,
        liveSourceRevision: _dropLiveRev,
        liveBaseline: _dropLiveBaseline,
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
      ...depWithoutLive
    } = dep;
    return {
      ...depWithoutLive,
      ...(!liveSourceUnreadable && rawLiveLine ? { liveSourceLine: rawLiveLine } : {}),
      ...(!liveSourceUnreadable && rawLiveRev !== undefined ? { liveSourceRevision: rawLiveRev } : {}),
      ...(!liveSourceUnreadable && rawLiveBaseline ? { liveBaseline: rawLiveBaseline } : {}),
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
            reason: "History or unread branches prevented live verification; inspect before assuming it holds.",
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
  const verifyOtherLines = async (lineIds: readonly (string | undefined)[]): Promise<ReadonlySet<string> | null> => {
    if (!opts?.hostAccess) return null;
    const others = [...new Set(lineIds.filter((id): id is string => Boolean(id) && id !== "any" && id !== here))];
    if (others.length === 0) return new Set<string>([here]);
    const opened = await readableLines(
      opts.hostAccess.host,
      opts.hostAccess.extra,
      opts.hostAccess.target,
      session.model().modelId,
      others.slice(0, SUMMARY_COORDINATION_LIMITS.opens),
      SUMMARY_COORDINATION_LIMITS.waitMs,
    );
    return new Set<string>([here, ...opened]);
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
    const allowed = await verifyOtherLines([
      reply.claim?.line,
      ...reply.view.claims.map((c) => c.line),
      ...(reply.overlaps ?? []).map((o) => o.claim.line),
    ]);
    let safeClaim = reply.claim;
    let safeOverlaps = reply.overlaps;
    let finalMessage = reply.message ?? "Updated coordination claim.";
    if (allowed) {
      const projectedClaims = projectClaimsForHost(reply.view.claims, (id) => allowed.has(id));
      const projectedById = new Map(projectedClaims.map((c) => [c.id, c] as const));
      safeOverlaps = reply.overlaps?.flatMap((o) => {
        if (!allowed.has(o.claim.line)) return [];
        const proj = projectedById.get(o.claim.id);
        return proj ? [{ ...o, claim: proj }] : [];
      });
      if (reply.claim) {
        if (allowed.has(reply.claim.line)) {
          safeClaim = projectedById.get(reply.claim.id) ?? reply.claim;
          const where = branch ? `branch "${branch.name}"` : "Main";
          finalMessage =
            safeOverlaps && safeOverlaps.length > 0 && safeClaim.leadClaimId
              ? `Recorded "${safeClaim.title}" on ${where} as ${safeClaim.role}; an earlier claimant already leads overlapping work.`
              : `Recorded "${safeClaim.title}" on ${where} as ${safeClaim.role}.`;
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
    const allowed = await verifyOtherLines([reply.decision?.line, reply.decision?.questionLine]);
    const safeDecision =
      reply.decision &&
      (!allowed || (allowed.has(reply.decision.line) && (!reply.decision.questionLine || allowed.has(reply.decision.questionLine))))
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
  const allowed = await verifyOtherLines([reply.decision?.line, reply.decision?.questionLine]);
  const safeDecision =
    reply.decision &&
    (!allowed || (allowed.has(reply.decision.line) && (!reply.decision.questionLine || allowed.has(reply.decision.questionLine))))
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
