// SPDX-License-Identifier: Apache-2.0
/** Publishes nothing. Preview an optional native sheet explaining a fictional conversion scenario. */
import { checks, defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const basis = { id: "approved-demo", revision: "A", sha256: "sha256:" + "a".repeat(64) };
    const quote = { id: "fictional-daily-quote", revision: "01", sha256: "sha256:" + "b".repeat(64) };
    const scenario = {
      scenario: "Estimate in a second currency",
      asOf: "2027-01-03",
      rounding: "half-even",
      basis: { source: basis, currency: "USD", lines: [{ id: "fictional-line", amount: { minor: 315, currency: "USD" } }] },
      rate: { from: "USD", to: "EUR", targetPerSource: "0.5", effectiveDate: "2027-01-02", publishedOn: "2027-01-02", source: quote },
    };
    const report = checks.currencyEvidence(scenario);
    const revised = checks.currencyEvidence({ ...scenario, rate: { ...scenario.rate, targetPerSource: "0.55",
      source: { ...quote, revision: "02", sha256: "sha256:" + "c".repeat(64) } } });
    const sheet = documents.sheet(ctx, { number: "Q-041", name: "Synthetic currency evidence review" });
    const a = report.lines[0]!, b = revised.lines[0]!;
    ctx.edit({ type: "create_text_note", itemId: ctx.id("currency-proof"), ownerId: sheet, at: { x: 41, y: 52 }, width: 625,
      paragraphs: [
        { runs: [{ text: "CURRENCY EVIDENCE · NOT AN ISSUED ESTIMATE", bold: true }] },
        { runs: [{ text: `Approved: ${a.original.minor} USD cents. Derived: ${a.converted.minor} EUR cents at quote revision ${report.rate.source.revision}.` }] },
        { runs: [{ text: `Revised quote: ${b.converted.minor} EUR cents. Approved: still ${b.original.minor} USD cents.` }] },
      ] });
    ctx.note({ publicNote: "This synthetic review sheet compares derived currency evidence without changing the approved basis." });
    ctx.report("Original and derived currency evidence", report);
    ctx.report("New scenario from revised quote", revised);
    ctx.label("Preview a synthetic comparison without repricing the approved basis");
  },
});
