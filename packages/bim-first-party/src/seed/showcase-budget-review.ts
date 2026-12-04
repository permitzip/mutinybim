// SPDX-License-Identifier: Apache-2.0
import { costReportDigest, reconcileCostReports, type Command, type CostLineComparison, type CostReport } from "@permitzip/bim-kernel";

/** Synthetic Showcase-only inputs. Only the derived standings and citations go on the sheet. */
export function showcaseBudgetReview(modelId: string): readonly Command[] {
  const scope = { projectId: modelId, scopeId: "demo-equipment", basis: "direct-costs-before-tax", currency: "USD" };
  const usd = (minor: number) => ({ minor, currency: scope.currency });
  const budget: CostReport = { id: "demo-approved-budget", revision: "R2", kind: "approved_budget", scope, lines: [
    { category: "Air equipment", line: "RTU and exhaust fan", sourceLine: "Budget!B12:F12", amount: usd(10000) },
    { category: "Air equipment", line: "Controls allowance", sourceLine: "Budget!B13:F13", amount: usd(1000) },
    { category: "Water equipment", line: "Water heater", sourceLine: "Budget!B17:F17", amount: usd(2000) },
    { category: "Water equipment", line: "Backflow assembly", sourceLine: "Budget!B18:F18", amount: usd(1200) },
  ] };
  const estimate: CostReport = { id: "demo-estimate", revision: "R5", kind: "detail_estimate", scope, lines: [
    { category: "Air equipment", line: "RTU and exhaust fan", sourceLine: "Estimate!B4:G4", amount: usd(9501), objectIds: ["rtu-1"] },
    { category: "Air equipment", line: "RTU and exhaust fan", sourceLine: "Estimate!B5:G5", amount: usd(500), objectIds: ["ef-1"] },
    { category: "Water equipment", line: "Water heater", sourceLine: "Estimate!B8:G8", amount: usd(2500), objectIds: ["wh-1"] },
    { category: "Water equipment", line: "Backflow assembly", sourceLine: "Estimate!B9:G9", amount: usd(1200), objectIds: ["rpz-1"] },
  ] };
  const pin = (report: CostReport) => ({ report, digest: costReportDigest(report) });
  const report = reconcileCostReports(pin(budget), pin(estimate), { roundingTolerance: usd(1) });
  const words: Readonly<Record<CostLineComparison["status"], string>> = {
    match: "Exact match", within_rounding: "Within the rounding tolerance", material_difference: "Material difference",
    missing_budget: "Missing approved budget line", missing_estimate: "Missing estimate line",
  };
  const source = (row: CostLineComparison) => [row.budget?.sourceLine, ...(row.estimate?.rows.map((entry) => entry.sourceLine) ?? [])].filter(Boolean).join(" + ");
  const net = report.overall.netStatus === "incomplete" ? "Incomplete scope: no net comparison is shown." : words[report.overall.netStatus];
  const id = "sheet-g901-budget-review";
  return [
    { type: "create_sheet", sheetId: id, number: "G-901", name: "Budget and estimate review", group: "General", sortOrder: 901 },
    {
      type: "create_text_note", itemId: "note-g901-budget-head", ownerId: id, at: { x: 65, y: 145 }, width: 580, textSize: 5.5,
      paragraphs: [{ runs: [{ text: "BUDGET & ESTIMATE REVIEW", bold: true }] }],
    },
    {
      type: "create_text_note", itemId: "note-g901-budget-review", ownerId: id, at: { x: 65, y: 176 }, width: 580, textSize: 3.5,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC SHOWCASE ONLY", bold: true }] },
        { runs: [{ text: `Approved budget ${report.budget.revision} compared with detail estimate ${report.estimate.revision}. Scope: demo equipment, before tax. Tolerance: one USD minor unit.` }] },
        { runs: [{ text: "LINE REVIEW", bold: true }] },
        ...report.lines.map((row) => ({ runs: [{ text: `${row.line} — ${words[row.status]}. ${source(row)}.` }] })),
        { runs: [{ text: "OVERALL REVIEW", bold: true }] },
        { runs: [{ text: `Unmatched lines: ${report.overall.missingLines}. Material differences: ${report.overall.materialLines}. ${net}` }] },
        { runs: [{ text: "Try the read-only budget-reconciliation script example to inspect exact pins, object IDs, and amounts without adding prices to the model." }] },
      ],
    },
  ];
}
