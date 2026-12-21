import type { Sheet } from "../types";

/** Discipline designators in the order a set binds them (National CAD Standard order), unknown prefixes last. */
const DISCIPLINE_ORDER = ["G", "H", "V", "B", "C", "L", "S", "A", "I", "Q", "F", "FP", "P", "D", "M", "E", "T", "R", "X", "Z", "O"];

function designator(number: string): string {
  return /^[A-Za-z]+/.exec(number)?.[0]?.toUpperCase() ?? "";
}

/** One collator, built once: a comparer per comparison was most of a 30k-row sort. Digit runs compare by value, so S-9 comes before S-10. */
const NATURAL = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const rank = (prefix: string): number => {
  const i = DISCIPLINE_ORDER.indexOf(prefix);
  return i < 0 ? DISCIPLINE_ORDER.length : i;
};

type Ordered = { readonly number: string; readonly id?: string; readonly sheetId?: string };
type ReportSheet = Ordered & { readonly sortOrder: number | null };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The one order sheets are listed in, wherever a person sees a list of sheets: discipline designator in binding order
 * (G, C, S, A, ... unknown prefixes last, then alphabetically), then the number's digit runs by value (S-001, S-9, S-10,
 * S-100, S-101, S-101A, S-102), then the number as typed so `S-1` and `S-001` keep a fixed order, then the id so equal
 * numbers (an imported duplicate) never swap between renders. A sheet with no number sorts after every numbered one.
 * It reads the number only: it never renumbers, and it ignores `props.sortOrder`.
 */
export function compareSheetNumbers(a: Ordered, b: Ordered): number {
  const an = a.number.trim();
  const bn = b.number.trim();
  if ((an === "") !== (bn === "")) return an === "" ? 1 : -1;
  const da = designator(an);
  const db = designator(bn);
  if (da !== db) return rank(da) - rank(db) || compareText(da, db);
  return NATURAL.compare(an, bn) || compareText(an, bn) || compareText(a.id ?? a.sheetId ?? "", b.id ?? b.sheetId ?? "");
}

/** Reports honor an explicit rank first, even above 9999. Ties and unranked rows follow the printed set. */
export function compareSheetReportOrder(a: ReportSheet, b: ReportSheet): number {
  if (a.sortOrder === null && b.sortOrder !== null) return 1;
  if (a.sortOrder !== null && b.sortOrder === null) return -1;
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || compareSheetNumbers(a, b);
}

/** Sheets in natural number order (a new array). The printer, the sheet browser and every sheet picker share it, so a person's sheet list is the page order. */
export function sheetsByNumber<T extends Ordered>(sheets: readonly T[]): T[] {
  return [...sheets].sort(compareSheetNumbers);
}

/** Sheets in binding order: by discipline designator, then sheet number (numerically). */
export function setOrder<T extends Pick<Sheet, "number"> & { readonly id?: string }>(sheets: readonly T[]): T[] {
  return sheetsByNumber(sheets);
}
