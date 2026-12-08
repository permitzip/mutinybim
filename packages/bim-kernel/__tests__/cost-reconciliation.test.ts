/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { costReportDigest, pricedTakeoffToCostReport, reconcileCostReports, type CostReport, type CostReportLine, type PricedTakeoff } from "../src";

const usd = (minor: number) => ({ minor, currency: "USD" });
const scope = { projectId: "sample-warehouse", scopeId: "phase-1", basis: "direct-before-tax", currency: "USD" };
const line = (sourceLine: string, key: string, minor: number, objectIds?: readonly string[], category = "Fabric"): CostReportLine => ({
  category, line: key, sourceLine, amount: usd(minor), ...(objectIds ? { objectIds } : {}),
});
const budget = (lines: readonly CostReportLine[]): CostReport => ({ id: "approved", revision: "R2", kind: "approved_budget", scope, lines });
const estimate = (lines: readonly CostReportLine[]): CostReport => ({ id: "detail", revision: "R5", kind: "detail_estimate", scope, lines });
const pin = (report: CostReport) => ({ report, digest: costReportDigest(report) });
const reconcile = (approved: CostReport, detail: CostReport, minor = 1) => reconcileCostReports(pin(approved), pin(detail), { roundingTolerance: usd(minor) });

it("preserves approved source rows and the exact objects and detail rows behind a minor-unit rollup", () => {
  const b = budget([line("Budget!B12:F12", "001", 100), line("Budget!B13:F13", "002", 0), line("Budget!B14:F14", "003", 60)]);
  const e = estimate([line("Detail!4", "001", 45, ["W-01"]), line("Detail!6", "002", 0), line("Detail!5", "001", 56, ["W-02"]),
    line("Detail!7", "003", 63)]);
  const before = JSON.stringify([b, e]);
  const result = reconcile(b, e);
  expect(result.budget).toEqual({ id: "approved", revision: "R2", digest: costReportDigest(b) });
  expect(result.estimate).toEqual({ id: "detail", revision: "R5", digest: costReportDigest(e) });
  expect(result.lines.map((l) => l.status)).toEqual(["within_rounding", "match", "material_difference"]);
  expect(result.lines[0]).toMatchObject({
    budget: { sourceLine: "Budget!B12:F12", amount: usd(100) },
    estimate: { amount: usd(101), rows: [expect.objectContaining({ sourceLine: "Detail!4", objectIds: ["W-01"] }),
      expect.objectContaining({ sourceLine: "Detail!5", objectIds: ["W-02"] })] },
    difference: usd(1),
  });
  const expected = { budget: usd(160), estimate: usd(164), difference: usd(4), netStatus: "material_difference", missingLines: 0, materialLines: 1 };
  expect(result.categories).toEqual([{ category: "Fabric", ...expected }]);
  expect(result.overall).toEqual(expected);
  expect(JSON.stringify([b, e])).toBe(before);
  expect(reconcile(b, e, 0).lines[0]?.status).toBe("material_difference");
});

it("never nets absent rows against one another or treats a missing amount as zero", () => {
  const result = reconcile(budget([line("b1", "001", 500), line("b2", "002", 0),
    line("b3", "001", 200, undefined, "Services")]), estimate([line("e1", "003", 500),
    line("e2", "001", 200, undefined, "Services")]));
  expect(result.lines.slice(0, 3).map((l) => [l.status, l.difference])).toEqual([
    ["missing_estimate", null], ["missing_estimate", null], ["missing_budget", null],
  ]);
  expect(result.categories).toEqual([
    { category: "Fabric", budget: usd(500), estimate: usd(500), difference: null, netStatus: "incomplete", missingLines: 3, materialLines: 0 },
    { category: "Services", budget: usd(200), estimate: usd(200), difference: usd(0), netStatus: "match", missingLines: 0, materialLines: 0 },
  ]);
  expect(result.overall).toMatchObject({ difference: null, netStatus: "incomplete", missingLines: 3 });
});

it("retains opposing material disagreements when the category and overall net totals match", () => {
  const result = reconcile(budget([line("b1", "001", 100), line("b2", "002", 200)]),
    estimate([line("e1", "001", 98), line("e2", "002", 202)]));
  expect(result.lines.map((l) => l.difference)).toEqual([usd(-2), usd(2)]);
  expect(result.overall).toMatchObject({ difference: usd(0), netStatus: "match", materialLines: 2 });
});

it("stops a changed amount or revision at the separately retained pin", () => {
  const b = budget([line("b1", "001", 100)]);
  const e = estimate([line("e1", "001", 100)]);
  const approved = pin(b);
  const detail = pin(e);
  const options = { roundingTolerance: usd(0) };
  expect(() => reconcileCostReports({ ...approved, report: budget([line("b1", "001", 101)]) }, detail, options)).toThrow(/budget no longer matches/);
  expect(() => reconcileCostReports(approved, { ...detail, report: { ...e, revision: "R6" } }, options)).toThrow(/estimate no longer matches/);
  expect(() => reconcileCostReports(detail, approved, options)).toThrow(/first report must be the approved budget/);
  const reordered = { lines: b.lines, scope: b.scope, kind: b.kind, revision: b.revision, id: b.id };
  expect(costReportDigest(reordered)).toBe(approved.digest);
});

it.each([{ projectId: "different-building" }, { scopeId: "phase-2" }, { basis: "after-tax" }])("rejects a scope mismatch %j", (change) => {
  expect(() => reconcile(budget([]), { ...estimate([]), scope: { ...scope, ...change } })).toThrow(/cover different projects, scopes, or amount bases/);
});

it("refuses other currencies, fractional money, duplicated evidence and ambiguous approved lines", () => {
  const b = budget([line("b1", "001", 100)]);
  expect(() => reconcile(b, { ...estimate([]), scope: { ...scope, currency: "EUR" } })).toThrow(/No exchange rate/);
  expect(() => reconcile(b, estimate([{ ...line("e1", "001", 100), amount: { minor: 100, currency: "EUR" } }]))).toThrow(/not in the report's currency/);
  expect(() => reconcile(b, estimate([line("e1", "001", 100.5)]))).toThrow(/whole currency minor units/);
  expect(() => reconcile(b, estimate([]), -1)).toThrow(/explicit non-negative tolerance/);
  expect(() => reconcile(b, estimate([line("e1", "001", 100), line("e1", "001", 100)]))).toThrow(/cites e1 more than once/);
  expect(() => reconcile(budget([...b.lines, line("b2", "001", 100)]), estimate([]))).toThrow(/two rows for Fabric \/ 001/);
  expect(() => reconcile(budget([]), estimate([]))).toThrow(/Neither cost report has additive lines/);
});

it("bridges a live PricedTakeoff into a pinned detail_estimate CostReport for reconciliation", () => {
  const priced: PricedTakeoff = {
    source: { id: "firm-book-1", basis: "estimate", currency: "USD", effectiveDate: "2026-12-01", party: { kind: "gc", id: "org-1", label: "Firm" } },
    lines: [
      {
        takeoffKey: "firm:csi_2018\u001f03 30 00\u001fqto.volume\u001fstage-1",
        system: "firm:csi_2018",
        code: "03 30 00",
        stageId: "stage-1",
        typeId: null,
        measure: "qto.volume",
        quantity: 100,
        per: "yd3",
        quantityFrom: { from: "Slabs", elementCount: 4 },
        unitRate: usd(500),
        amount: usd(50_000),
        provenance: { ownedBy: { party: "org-1" }, source: "firm-book-1", date: "2026-12-01" },
      },
    ],
    unpriced: [],
    noRate: [],
    total: usd(50_000),
    coverage: { status: "complete", pricedCount: 1, unpricedCount: 0 },
    totalProvenance: { ownedBy: { party: "org-1" }, source: "firm-book-1", date: "2026-12-01", lines: ["firm:csi_2018\u001f03 30 00\u001fqto.volume\u001fstage-1"] },
  };
  const pinnedEstimate = pricedTakeoffToCostReport(priced, {
    id: "live-qto-estimate",
    revision: "r1",
    scope,
    lineMap: { "firm:csi_2018:03 30 00": { category: "Fabric", line: "Concrete slabs" } },
    objectIdsByTakeoffKey: { "03 30 00": ["slab-2", "slab-1"] },
  });
  const approved = pin(budget([line("Budget!B2", "Concrete slabs", 50_000)]));
  const reconciled = reconcileCostReports(approved, pinnedEstimate, { roundingTolerance: usd(0) });
  expect(reconciled.overall).toMatchObject({ difference: usd(0), netStatus: "match", missingLines: 0, materialLines: 0 });
  expect(reconciled.lines[0]?.estimate?.rows[0]?.objectIds).toEqual(["slab-1", "slab-2"]);
  expect(reconciled.lines[0]?.estimate?.rows[0]?.sourceLine).toBe("firm-book-1:firm:csi_2018|03 30 00|qto.volume|stage-1");
});
