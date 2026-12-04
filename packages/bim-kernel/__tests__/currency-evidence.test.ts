import { prepareCurrencyEvidence, type CurrencyEvidenceRequest } from "../src/cost/currency-evidence";

const source = { id: "synthetic-approval", revision: "A", sha256: `sha256:${"a".repeat(64)}` };
const published = { id: "synthetic-rate-sheet", revision: "B", sha256: `sha256:${"b".repeat(64)}` };
const spec = (from = "USD", to = "EUR", targetPerSource = "0.5"): CurrencyEvidenceRequest => ({
  scenario: "Estimate in a second currency",
  asOf: "2027-01-03",
  rounding: "half-away-from-zero",
  basis: { source, currency: from, lines: [{ id: "one", amount: { minor: 1, currency: from } }, { id: "credit", amount: { minor: -1, currency: from } }] },
  rate: { from, to, targetPerSource, effectiveDate: "2027-01-02", publishedOn: "2027-01-02", source: published },
});

it("preserves approved amounts and binds an explicitly selected rate, direction, date, and rule", () => {
  const start = spec();
  const original = JSON.stringify(start);
  const r = prepareCurrencyEvidence(start);
  expect(r).toMatchObject({
    basis: source, rate: { targetPerSource: "0.5", source: published },
    lines: [
      { original: { minor: 1, currency: "USD" }, converted: { minor: 1, currency: "EUR" } },
      { original: { minor: -1, currency: "USD" }, converted: { minor: -1, currency: "EUR" } },
    ],
  });
  expect(prepareCurrencyEvidence(start).sha256).toBe(r.sha256);
  const changed = prepareCurrencyEvidence({ ...start, scenario: "New quote", rate: { ...start.rate, targetPerSource: "0.7" } });
  expect(changed.lines.map((line) => line.original)).toEqual(r.lines.map((line) => line.original));
  expect(changed.sha256).not.toBe(r.sha256);
  expect(JSON.stringify(start)).toBe(original);
});

it("rounds exact half ties for credit and debit, independent of display currency precision", () => {
  const row = spec("EUR", "JPY", "50");
  expect(prepareCurrencyEvidence({ ...row, rounding: "half-even" }).lines.map((l) => l.converted.minor)).toEqual([0, 0]);
  expect(prepareCurrencyEvidence(row).lines.map((l) => l.converted.minor)).toEqual([1, -1]);
  const another = spec("JPY", "KWD", "0.0015");
  expect(prepareCurrencyEvidence({ ...another, rounding: "half-even" }).lines.map((l) => l.converted.minor)).toEqual([2, -2]);
});

it("will not infer a rate, accept a reversed rate, use an unavailable future quote or mix currencies", () => {
  const row = spec();
  expect(() => prepareCurrencyEvidence({ ...row, rate: undefined })).toThrow();
  expect(() => prepareCurrencyEvidence({ ...row, rate: { ...row.rate, from: "EUR", to: "USD" } })).toThrow(/directional/);
  expect(() => prepareCurrencyEvidence({ ...row, rate: { ...row.rate, publishedOn: "2027-02-01" } })).toThrow(/not available/);
  expect(() => prepareCurrencyEvidence({ ...row, rate: { ...row.rate, effectiveDate: "2027-02-01" } })).toThrow(/not available/);
  expect(() => prepareCurrencyEvidence({ ...row, rate: { ...row.rate, targetPerSource: "0.0000" } })).toThrow(/greater than zero/);
  expect(() => prepareCurrencyEvidence({ ...row, rate: { ...row.rate, effectiveDate: "2027-02-31" } })).toThrow(/real date/);
  expect(() => prepareCurrencyEvidence({ ...row, basis: { ...row.basis, lines: [{ id: "wrong-currency", amount: { minor: 21, currency: "JPY" } }] } })).toThrow(/approved currency/);
});

it("refuses duplicate rows or inexact minor units instead of overstating a derived figure", () => {
  const row = spec("USD", "EUR", "2");
  expect(() => prepareCurrencyEvidence({ ...row, basis: { ...row.basis, lines: [row.basis.lines[0]!, row.basis.lines[0]!] } })).toThrow(/entered twice/);
  expect(() => prepareCurrencyEvidence({ ...row, basis: { ...row.basis, lines: [
    { id: "too large after conversion", amount: { minor: Number.MAX_SAFE_INTEGER, currency: "USD" } },
  ] } })).toThrow(/exact minor-unit range/);
});
