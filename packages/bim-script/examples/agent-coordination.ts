// SPDX-License-Identifier: Apache-2.0
/**
 * Coordinate work, dependencies, and sourced project decisions across branches.
 *
 * Keeps claims, element/assumption dependencies, cross-branch property deltas,
 * and sourced decisions in a shared record per model outside branch revisions.
 *
 * Read the board (changes nothing, creates no claims or notifications):
 *   npm run example -- agent-coordination
 * Claim work on your branch:
 *   parameters: { step: "claim", title: "Rooftop mechanical equipment", discipline: "mechanical", area: "Roof" }
 * Record a dependency on an equipment element:
 *   parameters: { step: "depend", elementId: "dc-crah-1", field: "chw_loop", assumption: "Hanger spacing sized for Primary CHW loop" }
 * Settle one that changed, after checking your work:
 *   parameters: { step: "review", dependencyId: "<id from the board>", accept: "theirs", assumption: "Hanger spacing checked for the new loop" }
 * Propose a sourced decision resolving a question:
 *   parameters: { step: "propose", questionId: "q-g713-busway", title: "CRAH-1 busway clearance", decision: "Maintain 36 in. clear on busway side per OAC #4", sourceTitle: "OAC Meeting Minutes #4" }
 */
import { branches, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { coordination: true },
  parameters: {
    step: {
      type: "choice",
      label: "Step",
      default: "read",
      choices: [
        { value: "read", label: "Read coordination board" },
        { value: "claim", label: "Claim work on this branch" },
        { value: "release", label: "Release your claim on this branch" },
        { value: "depend", label: "Record an element dependency" },
        { value: "review", label: "Settle a changed dependency" },
        { value: "propose", label: "Propose a sourced decision" },
        { value: "confirm", label: "Confirm a proposed decision" },
      ],
    },
    title: { type: "text", label: "Claim or decision title", default: "Rooftop mechanical layout", maxLength: 160 },
    discipline: { type: "text", label: "Discipline", default: "mechanical", maxLength: 60 },
    area: { type: "text", label: "Area or level", default: "Roof", maxLength: 80 },
    excludes: { type: "text", label: "Explicit exclusion (optional)", default: "", maxLength: 80 },
    elementId: { type: "text", label: "Watched element ID", default: "dc-crah-1", maxLength: 120 },
    field: { type: "text", label: "Watched field (optional)", default: "", maxLength: 80 },
    assumption: { type: "text", label: "Assumption or design basis (blank when settling: keep the words)", default: "", maxLength: 300 },
    dependencyId: { type: "text", label: "Dependency to settle", default: "", maxLength: 100 },
    from: { type: "text", label: "Branch to settle it with (when several changed it)", default: "", maxLength: 100 },
    accept: { type: "choice", label: "Whose value to use", default: "theirs", choices: [{ value: "theirs", label: "The other branch's" }, { value: "ours", label: "Keep ours" }] },
    questionId: { type: "text", label: "Linked question ID (optional)", default: "", maxLength: 120 },
    decision: { type: "text", label: "Proposed answer / decision", default: "Maintain 36 in. clear on busway side.", maxLength: 400 },
    sourceTitle: { type: "text", label: "Source document or meeting", default: "OAC Meeting Minutes #4", maxLength: 160 },
    decisionId: { type: "text", label: "Decision ID to confirm", default: "", maxLength: 100 },
  },
  run(ctx, p) {
    if (p.step === "claim") {
      branches.claimWork(ctx, {
        title: p.title,
        scope: {
          ...(p.discipline.trim() ? { disciplines: [p.discipline.trim()] } : {}),
          ...(p.area.trim() ? { areas: [p.area.trim()] } : {}),
          ...(p.excludes.trim() ? { excludes: [p.excludes.trim()] } : {}),
        },
      });
      return;
    }
    if (p.step === "release") {
      branches.claimWork(ctx, { release: true });
      return;
    }
    if (p.step === "depend") {
      branches.dependOn(ctx, {
        dependencies: [
          {
            kind: "element",
            elementIds: [p.elementId],
            ...(p.field.trim() ? { fields: [p.field.trim()] } : {}),
            assumption: p.assumption.trim() || "Support framing sized for current unit weight",
          },
        ],
      });
      return;
    }
    if (p.step === "review") {
      branches.reviewDependency(ctx, {
        id: p.dependencyId,
        accept: p.accept === "ours" ? "ours" : "theirs",
        ...(p.from.trim() ? { from: p.from.trim() } : {}),
        ...(p.assumption.trim() ? { assumption: p.assumption.trim() } : {}),
      });
      return;
    }
    if (p.step === "propose") {
      branches.decide(ctx, {
        action: "propose",
        ...(p.questionId.trim() ? { questionId: p.questionId.trim() } : {}),
        title: p.title,
        decision: p.decision,
        source: { kind: "meeting", title: p.sourceTitle },
        ...(p.discipline.trim() ? { affectsDisciplines: [p.discipline.trim()] } : {}),
      });
      return;
    }
    if (p.step === "confirm") {
      branches.decide(ctx, { action: "confirm", decisionId: p.decisionId });
      return;
    }

    const board = branches.coordination(ctx);
    if (!board) {
      ctx.report("Coordination", "This model server doesn't keep a shared coordination board.");
      return;
    }
    ctx.report("Coordination board", {
      note: board.note,
      branch: board.currentLine.name,
      policy: board.policy,
      latestSeq: board.latestSeq,
      lastSeenSeq: board.lastSeenSeq,
      claims: board.claims.map((c) => ({
        id: c.id,
        branch: c.lineName,
        owner: c.actor.personName ?? c.actor.name,
        agent: c.actor.kind === "agent" ? c.actor.name : undefined,
        role: c.role,
        status: c.status,
        title: c.title,
        scope: c.scope,
      })),
      dependencies: board.dependencies.map((d) => ({
        id: d.id,
        status: d.status,
        assumption: d.assumption,
        elementIds: d.elementIds,
        changedBy: d.sources?.map((source) => ({ branch: source.lineName, changes: source.drifts, unreadNotes: source.notes?.map((note) => [note.summary, note.note].filter(Boolean).join(" ")) })),
      })),
      relevantChanges: board.relevantChanges.map((r) => ({
        seq: r.event.seq,
        branch: r.sourceLineName,
        summary: r.event.summary,
        deltas: r.event.deltas,
        reason: r.reason,
        unseen: r.unseen,
      })),
      pendingConfirmations: board.pendingConfirmations.map((d) => ({ id: d.id, title: d.title, decision: d.decision, source: d.source.title })),
      confirmedDecisions: board.decisions.filter((d) => d.status === "confirmed").map((d) => ({ id: d.id, title: d.title, decision: d.decision, source: d.source.title })),
    });
  },
});
