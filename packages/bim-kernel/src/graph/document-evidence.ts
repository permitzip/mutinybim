import { z } from "zod";
import { sha256HexOf } from "../authorship/canonical";

/** Host-restricted project asset key, not a file path, URL, or share permission. */
const assetRef = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/);
const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const axis = z.number().finite().min(0).max(1);
const region = z.object({ left: axis, top: axis, right: axis, bottom: axis }).strict()
  .refine((p) => p.right > p.left && p.bottom > p.top, "Choose a nonempty region within the displayed page.");
const sheetName = z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f]+$/u);

function parseCell(cell: string): { readonly row: number; readonly column: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})$/.exec(cell);
  if (!m) return null;
  const column = [...m[1]!.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0), row = Number(m[2]);
  return column <= 16_384 && row <= 1_048_576 ? { row, column } : null;
}

function parseRange(range: string) {
  const [a, b = a, extra] = range.split(":");
  if (a === undefined || b === undefined || extra !== undefined) return null;
  const start = parseCell(a), end = parseCell(b);
  return start && end && end.row >= start.row && end.column >= start.column ? { start, end } : null;
}

const cellRange = z.string().trim().max(31).refine((range) => parseRange(range) !== null, "Use an ordered A1 cell or rectangle in this worksheet, such as B2 or B2:D5.");

export const documentEvidenceSchema = z.object({
  assetRef,
  digest: sha256,
  /** A direct human read, or proposed text from an unverified scan. No extracted text is stored in this locator. */
  reading: z.enum(["direct", "ocr_pending"]),
  locator: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("pdf_page"), page: z.number().int().min(1).max(10_000), region: region.optional() }).strict(),
    z.object({ kind: z.literal("image_region"), region }).strict(),
    z.object({ kind: z.literal("worksheet_cells"), sheet: sheetName, range: cellRange }).strict(),
  ]),
}).strict();

/** Project-visible locator on an existing determination input, not a grant to open the asset. */
export type DocumentEvidenceAnchor = z.output<typeof documentEvidenceSchema>;

export function documentEvidenceOf(raw: unknown): DocumentEvidenceAnchor | null {
  const checked = documentEvidenceSchema.safeParse(raw);
  if (!checked.success) return null;
  const { locator } = checked.data;
  return locator.kind === "worksheet_cells" ? { ...checked.data, locator: { ...locator, range: locator.range.replace(/\$/g, "").toUpperCase() } } : checked.data;
}

export function documentLocatorWords(anchor: DocumentEvidenceAnchor): string {
  const loc = anchor.locator;
  if (loc.kind === "worksheet_cells") return `${loc.sheet}!${loc.range}`;
  const area = loc.region ? ` · region ${(loc.region.left * 100).toFixed(1)}%, ${(loc.region.top * 100).toFixed(1)}%–${(loc.region.right * 100).toFixed(1)}%, ${(loc.region.bottom * 100).toFixed(1)}%` : "";
  return loc.kind === "pdf_page" ? `Page ${loc.page}${area}` : `Image${area}`;
}

/** Host supplies the descriptor for the authorized bytes it resolved. Dimensions are 1-based counts. */
export type EvidenceDocumentSource = { readonly assetRef: string; readonly bytes: Uint8Array } & (
  { readonly kind: "pdf"; readonly pages: number } |
  { readonly kind: "image" } |
  { readonly kind: "worksheet"; readonly sheets: readonly { readonly name: string; readonly rows: number; readonly columns: number }[] }
);

/** Refuses stale bytes and out-of-document locators before a host presents the source as verified. */
export function resolveDocumentEvidence(raw: unknown, source: EvidenceDocumentSource): DocumentEvidenceAnchor {
  const evidence = documentEvidenceOf(raw);
  if (!evidence || evidence.assetRef !== source.assetRef) throw new Error("This is not the referenced project asset.");
  if (!source.bytes.byteLength || source.bytes.byteLength > 32 * 1024 * 1024 || evidence.digest !== `sha256:${sha256HexOf(source.bytes)}`) throw new Error("The asset does not have the exact bytes recorded as evidence.");
  const loc = evidence.locator;
  switch (loc.kind) {
    case "pdf_page":
      if (source.kind !== "pdf" || !Number.isInteger(source.pages) || loc.page > source.pages) throw new Error("This exact PDF does not contain the evidence page.");
      break;
    case "image_region":
      if (source.kind !== "image") throw new Error("This exact asset is not an evidence image.");
      break;
    case "worksheet_cells": {
      const sheet = source.kind === "worksheet" ? source.sheets.find((s) => s.name === loc.sheet) : undefined;
      const range = parseRange(loc.range);
      if (!sheet || !range || !Number.isInteger(sheet.rows) || !Number.isInteger(sheet.columns) || range.end.row > sheet.rows || range.end.column > sheet.columns) {
        throw new Error("This exact workbook does not contain the evidence range.");
      }
      break;
    }
  }
  return evidence;
}
