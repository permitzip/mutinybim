// SPDX-License-Identifier: Apache-2.0
/** Synthetic coordination plates and a portable clarification round. Nothing is issued. */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  async run(ctx) {
    ctx.label("Draw two coordination sheets and prepare a clarification review");
    const level = building.level(ctx, { name: "Coordination Level", elevation: units.ft(0) });
    const arch = documents.sheet(ctx, { number: "A-101", name: "Existing opening coordination" });
    const mech = documents.sheet(ctx, { number: "M-301", name: "Proposed clearance coordination" });
    const a = documents.planView(ctx, { level, name: "Architecture coordination", scale: 48, discipline: "architecture" });
    const m = documents.planView(ctx, { level, name: "Mechanical coordination", scale: 48, discipline: "mechanical" });
    documents.place(ctx, arch, a, { x: units.mm(300), y: units.mm(250) });
    documents.place(ctx, mech, m, { x: units.mm(300), y: units.mm(250) });
    const questionId = ctx.id("coord-q");
    ctx.edit({ type: "add_question", questions: [{ questionId, text: "Which clearance is recorded across both drawing revisions?",
      askOf: "design review", anchor: { elementIds: [level] } }] });

    // Sample content pins for a dry planning preview. The host resolves the actual coordination sources before preparing any files.
    const original = { key: "sample-filing", revision: "A", digest: `sha256:${"a".repeat(64)}`, discipline: "architecture", name: "Filing sample", classification: "coordination" as const };
    const revised = { key: "sample-revised", revision: "B", digest: `sha256:${"b".repeat(64)}`, discipline: "mechanical", name: "Revised sample", classification: "coordination" as const };
    const determinationId = ctx.decisions.record({ subject: { kind: "model" }, key: "coordination.clearance", value: 1000, unit: "mm",
      reasoning: "Read the synthetic revised clearance callout for coordination review.", decidedBy: "Example Review" });
    const scope = documents.handoffScope(ctx, { sheets: [arch, mech], targetDiscipline: "mechanical", sources: [{ ...original, page: 1 }, { ...revised, page: 2 }] });
    const ledger = await documents.reviewSources(ctx, [{ id: "sample-round-1", questionId,
      evidence: [{ stage: "filing", ref: { ...original, page: 1 } }, { stage: "query", ref: { ...original, page: 2 } },
        { stage: "response", ref: { ...revised, page: 1 } }, { stage: "revised_drawing", ref: { ...revised, page: 2 } }],
      decisions: [{ determinationId, source: { ...revised, page: 2 } }],
    }], [original, revised]);
    ctx.report("Review scope only", scope);
    ctx.report("Unsigned source-to-decision ledger", ledger);
  },
});
