// SPDX-License-Identifier: Apache-2.0
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const id = ctx.decisions.record({
      subject: { kind: "model" }, key: "walk.intent.entry", title: "Arrival sequence",
      value: "Courtyard", reasoning: "Keep the street entrance clear.",
      publicNote: "Visitors enter through the courtyard to keep the street entrance clear.",
      decidedBy: "Design team", confidence: "high",
    });
    const deck = documents.walkDeck(ctx, { ids: [id] });
    ctx.report("Walk presentation", { revision: deck.revision, slide: deck.slide?.text ?? "No public note" });
  },
});
