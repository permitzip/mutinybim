import { prepareCurrencyEvidence, type Command } from "@permitzip/bim-kernel";
import { formatMoney } from "@permitzip/bim-units";

/** Synthetic rate, not a financial input or a release. */
export function showcaseCurrencyEvidence(): readonly Command[] {
  const approval = { id: "sample-approved-amount", revision: "A", sha256: `sha256:${"a".repeat(64)}` };
  const quote = { id: "sample-rate", revision: "1", sha256: `sha256:${"b".repeat(64)}` };
  const evidence = prepareCurrencyEvidence({ scenario: "Example derived view", asOf: "2027-01-03", rounding: "half-even",
    basis: { source: approval, currency: "USD", lines: [{ id: "example-quantity", amount: { minor: 315, currency: "USD" } }] },
    rate: { source: quote, from: "USD", to: "EUR", effectiveDate: "2027-01-02", publishedOn: "2027-01-02", targetPerSource: "0.5" } });
  const row = evidence.lines[0]!;
  return [
    { type: "create_sheet", sheetId: "sheet-q040-currency", number: "Q-040", name: "PINNED CURRENCY EVIDENCE", discipline: "general", group: "Coordination" },
    { type: "create_text_note", itemId: "note-q040-currency", ownerId: "sheet-q040-currency", at: { x: 41, y: 52 }, width: 625,
      paragraphs: [
        { runs: [{ text: "CURRENCY EVIDENCE · SYNTHETIC EXAMPLE", bold: true }] },
        { runs: [{ text: `Approved example ${formatMoney(row.original)}. Derived example ${formatMoney(row.converted)}. The approved amount stays unchanged.` }] },
        { runs: [{ text: `Fixture quote: ${evidence.rate.targetPerSource} EUR per USD, published ${evidence.rate.publishedOn}, as of ${evidence.asOf}, rounded half even.` }] },
        { runs: [{ text: `Evidence receipt ${evidence.sha256}` }] },
        { runs: [{ text: "Run checks.currencyEvidence with an explicitly sourced quote for a new view. No exchange rate is fetched or assumed." }] },
      ],
    },
  ];
}
