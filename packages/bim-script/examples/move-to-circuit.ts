// SPDX-License-Identifier: Apache-2.0
import { defineScript, electrical } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  notes: { publicNote: "Move the reception receptacle to the spare 20 A circuit on LP-1 for the Showcase circuiting example." },
  parameters: {},
  run(ctx) {
    const device = ctx.model.find("rec-105");
    const panel = ctx.model.find("lp-1");
    if (device?.kind !== "part" || device.mark !== "R-01" || panel?.kind !== "part") {
      ctx.report("No move", "Run this example on a fresh Showcase to move R-01 on panel LP-1.");
      return;
    }
    type Circuit = { linkId: string; positions: number[]; ratingA: number | null; members: { elementId: string }[] };
    const { links } = ctx.read<{ links: Circuit[] }>("electrical.loads", { panel: panel.id });
    const branch = links.find(link => link.linkId === "ckt-lp-rec");
    const spare = links.find(link => link.linkId === "ckt-lp-spare");
    if (branch?.positions[0] !== 3 || !branch.members.some(m => m.elementId === device.id) ||
        spare?.positions[0] !== 24 || spare.ratingA !== 20 || spare.members.length !== 0) {
      ctx.report("No move", "Expected R-01 on LP-1 circuit 3 and an unused 20 A breaker at circuit 24.");
      return;
    }
    const summary = electrical.moveToCircuit(ctx, spare.linkId, [device.id]);
    ctx.report("Destination on E-101", summary);
    ctx.label("Move R-01 from LP-1 circuit 3 to circuit 24");
  },
});
