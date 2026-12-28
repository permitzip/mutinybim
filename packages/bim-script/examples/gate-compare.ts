// SPDX-License-Identifier: Apache-2.0
/**
 * Design record against as-built, quantity by quantity (#2261, Showcase G-963).
 *
 * A small room is drawn and its construction documents stage is frozen: the
 * gate keeps the model's quantities by basis at that revision. On site a
 * partition is added that the drawings did not show. The as-built is then
 * frozen on its own copy ("as-built"). `cost.gates` lists both gates and
 * `cost.compareGates` says what differs between them: one more wall, its
 * length and its face area. The same lines go on a new sheet as a live block
 * (`cost.gateComparisonBlock` with `documents.placeCalcBlock`): it keeps only
 * the two gate ids and reads both gates again each time the sheet draws.
 *
 * Freezing a stage is a sign-off: the person who approves this script's apply
 * freezes both. Reading and comparing gates writes nothing. Quantities only;
 * price both gates with your own list by passing `price: { sourceId, reader }`.
 *
 * Run it: npm run example -- gate-compare
 */
import { building, cost, defineScript, documents, units } from "@permitzip/bim-script";

const { ft } = units;
const X0 = 1400;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(y) });
const FROZEN_BY = { provider: "unsigned", subject: "example-reviewer", kind: "person", displayName: "R. Example" } as const;

export default defineScript({
  kind: "layout",
  // Gates are records of the whole model: the comparison needs every record.
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.label("Compare the design record with the as-built, gate to gate");
    ctx.note({ publicNote: "Freeze the design record, add a partition built on site, freeze the as-built and compare their quantities." });
    const level = building.level(ctx, { id: "gate-sample-level", name: "Gate sample level", elevation: ft(700) });
    const outline = [at(0, 0), at(30, 0), at(30, 20), at(0, 20)];
    outline.forEach((from, i) => building.wall(ctx, { level, from, to: outline[(i + 1) % outline.length]!, thickness: units.in(6), height: ft(10) }));

    ctx.edit({ type: "freeze_stage", gateId: "gate-sample-cd", stageId: "construction_documents", label: "Design record (CD issue)", frozenBy: FROZEN_BY, frozenAt: "2026-11-02T15:00:00.000Z" });
    // Built on site, not on the drawings.
    building.wall(ctx, { level, from: at(12, 0), to: at(12, 20), thickness: units.in(4), height: ft(10) });
    ctx.edit({ type: "freeze_stage", gateId: "gate-sample-ab", stageId: "occupancy", lineageId: "as-built", label: "As built at handover", frozenBy: FROZEN_BY, frozenAt: "2026-12-01T15:00:00.000Z" });

    const gates = cost.gates(ctx);
    ctx.report("Gates", gates.map((g) => ({ id: g.id, label: g.label, stage: g.stageId, copy: g.lineageId, frozenAt: g.frozenAt, frozenBy: g.frozenBy, intact: g.intact })));
    const cmp = cost.compareGates(ctx, { from: "gate-sample-cd", to: "gate-sample-ab" });
    ctx.report("Design record against as-built", {
      from: cmp.from.label, to: cmp.to.label, sameCopy: cmp.sameLineage,
      lines: cmp.lines.map((l) => ({ group: l.label, measure: l.measure, before: l.before, after: l.after, change: l.delta, unit: l.unit })),
    });

    const block = cost.gateComparisonBlock({ from: "gate-sample-cd", to: "gate-sample-ab" });
    const sheet = documents.sheet(ctx, { number: "G-964", name: "DESIGN RECORD AGAINST AS-BUILT (LIVE)" });
    documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(19), y: units.mm(40) }, { title: "DESIGN RECORD AGAINST AS-BUILT", options: block.options, textSize: units.mm(2.6) });
  },
});
