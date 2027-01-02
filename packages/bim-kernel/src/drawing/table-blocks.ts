import { drawingCaps, drawingText, measuringCapitals } from "../annotation/drawing-caps";
import { STANDARD_SHEET_CAP_RATIO, STAND_INS, numericGlyphFallback } from "../annotation/glyph-fallback";
import { advance, emForCapHeight, printable } from "../annotation/text-layout";
import type { TextBlock } from "../annotation/text-note";
import { tableCellLineAt, type TableCell } from "./proof-viewports";
import { addSource } from "./primitive-source";
import type { Primitive, SheetItemBox, SheetScene } from "./sheet";
import {
  pushTableFillRect,
  pushTableOuterBorder,
  resolveTableDividerPen,
  resolveTableHeaderGrey,
  type SheetTableBorder,
  type SheetTableDivider,
  type SheetTableGraphics,
  type SheetTableHeaderFill,
  type SheetTableTitleAlign,
} from "./table-graphics";

/**
 * Shared discipline-neutral structured table expansion for pipe-delimited
 * calculation and tabular field blocks. Used directly by `buildSheetSceneFor`
 * so the browser SVG canvas and vector PDF export draw identical bordered,
 * header-filled, column-aligned tables without raw delimiter strings.
 */

/** Parsed supplemental subtable inside a calculation/tabular block. */
export interface ParsedBlockSubtable {
  readonly title: string;
  readonly headers: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
}

/** Parsed representation of a pipe-delimited calculation or tabular block (discipline-neutral). */
export interface ParsedBlockTable {
  readonly title: string | null;
  readonly headers: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
  readonly sections?: readonly ParsedBlockSubtable[];
  readonly summaryLines: readonly string[];
  readonly statusLines: ReadonlyArray<{ readonly status: "PASS" | "FAIL" | "INFO"; readonly text: string }>;
  readonly footnotes: readonly string[];
}

/** Optional obstacle rectangle on a sheet (viewport, schedule, or title strip) that tables should clamp clear of. */
export interface SheetObstacleRect {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

const CELL_SPLIT_RE = /\s*\|\s*/;

function hasDelimiter(line: string): boolean {
  return line.includes("|");
}

function splitRowCells(line: string): string[] {
  const trimmed = line.replace(/^\|\s*/, "").replace(/\s*\|$/, "");
  return trimmed.split(CELL_SPLIT_RE).map((c) => c.trim());
}

/**
 * Parses a pipe-delimited block (`"Col1 | Col2 | ..."` header + data rows +
 * optional Result/PASS/FAIL/Reference lines). Cleanly handles empty cells
 * (`"A | 1.0 | | note"` or `"A | 1.0 |  | note"`) without leaving raw `|`
 * characters behind. Returns null for ordinary prose blocks.
 */
export function parseStructuredBlockTable(rawText: string, explicitTitle?: string | null): ParsedBlockTable | null {
  const rawLines = rawText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (rawLines.length < 2) return null;

  const headerIdx = rawLines.findIndex((l) => hasDelimiter(l));
  const headerLine = rawLines[headerIdx];
  if (headerLine === undefined || headerIdx > 1) return null;

  const title = explicitTitle?.trim() || (headerIdx === 1 && rawLines[0]) || null;
  const headers = splitRowCells(headerLine);
  if (headers.length < 2 || headers.every((h) => h.length === 0)) return null;

  const rows: string[][] = [];
  const sections: Array<{ title: string; headers: string[]; rows: string[][] }> = [];
  let activeSection: { title: string; headers: string[]; rows: string[][] } | null = null;
  const summaryLines: string[] = [];
  const statusLines: Array<{ readonly status: "PASS" | "FAIL" | "INFO"; readonly text: string }> = [];
  const footnotes: string[] = [];

  for (const line of rawLines.slice(headerIdx + 1)) {
    // A single-column note can itself start with "Section:" or contain a pipe.
    // Its final delimiter belongs to the table, the rest belongs to the cell.
    const singleCell = activeSection?.headers.length === 1 && line.endsWith("|");
    if (!singleCell && /^Section:\s+/i.test(line) && summaryLines.length === 0 && statusLines.length === 0 && footnotes.length === 0) {
      activeSection = { title: line.replace(/^Section:\s+/i, "").trim(), headers: [], rows: [] };
      sections.push(activeSection);
    } else if (activeSection && hasDelimiter(line) && summaryLines.length === 0 && statusLines.length === 0 && footnotes.length === 0) {
      const cells = singleCell ? [line.slice(0, -1).trim()] : splitRowCells(line);
      if (activeSection.headers.length === 0) {
        activeSection.headers = cells;
      } else {
        while (cells.length < activeSection.headers.length) cells.push("");
        activeSection.rows.push(cells.slice(0, activeSection.headers.length));
      }
    } else if (hasDelimiter(line) && summaryLines.length === 0 && statusLines.length === 0 && footnotes.length === 0) {
      const cells = splitRowCells(line);
      while (cells.length < headers.length) cells.push("");
      rows.push(cells.slice(0, headers.length));
    } else if (/^Result:/i.test(line)) {
      activeSection = null;
      summaryLines.push(line);
    } else if (/^PASS:/i.test(line)) {
      activeSection = null;
      statusLines.push({ status: "PASS", text: line });
    } else if (/^FAIL:/i.test(line)) {
      activeSection = null;
      statusLines.push({ status: "FAIL", text: line });
    } else if (/^CAN'T CHECK:/i.test(line)) {
      activeSection = null;
      statusLines.push({ status: "INFO", text: line });
    } else if (/^(Reference:|Needs:)/i.test(line)) {
      activeSection = null;
      footnotes.push(line);
    } else {
      activeSection = null;
      footnotes.push(line);
    }
  }

  if (rows.length === 0) return null;
  const validSections = sections.filter((s) => s.headers.length >= 1 && s.rows.length > 0);
  return {
    title,
    headers,
    rows,
    ...(validSections.length > 0 ? { sections: validSections } : {}),
    summaryLines,
    statusLines,
    footnotes,
  };
}

/**
 * Estimates rendered paper-mm width of a Helvetica/sans-serif string whose cap height
 * is `capHeightMm`. SVG renders `font-size = capHeightMm / 0.72` (`em ≈ 1.389 * capHeightMm`),
 * so per-character advance widths are scaled by `1 / 0.72` plus a safety margin to guarantee
 * zero right-edge text overflow in both browser SVG and vector PDF exports. Measures the
 * capitals a drawing prints (`drawingText`), whatever case the text is stored in.
 */
export function estimateTextWidthMm(text: string, capHeightMm: number, bold = false): number {
  return printedWidthMm(drawingText(text), capHeightMm, bold);
}

/** The width of text already in the capitals it prints in. */
function printedWidthMm(printed: string, capHeightMm: number, bold = false): number {
  const em = capHeightMm / 0.72;
  const boldFactor = bold ? 1.07 : 1.0;
  const wide = measuringCapitals() ? "MWmw@%—–→←" : "MW@%—–→←";
  let units = 0;
  for (let i = 0; i < printed.length; i++) {
    const ch = printed.charAt(i);
    if (ch === " ") units += 0.30;
    else if ("ilI|!.,;:'`".includes(ch)) units += 0.28;
    else if ("fjrt()[]/\\-".includes(ch)) units += 0.36;
    else if (wide.includes(ch)) units += 0.90;
    else if (ch >= "A" && ch <= "Z") units += 0.70;
    else if (ch >= "0" && ch <= "9") units += 0.58;
    else units += 0.56;
  }
  return units * em * boldFactor * 1.06;
}

/** Size the legend and fit its text with the same glyph widths used for tables. */
export function fitTextToWidth(text: string, size: number, width: number, bold = false): string {
  if (estimateTextWidthMm(text, size, bold) <= width) return text;
  let room = width - estimateTextWidthMm("…", size, bold);
  if (room < 0) return "";
  let prefix = "";
  for (const ch of text) {
    room -= estimateTextWidthMm(ch, size, bold);
    if (room < 0) break;
    prefix += ch;
  }
  return `${prefix.trimEnd()}…`;
}

interface CharacterWidths {
  /** As the character itself. */
  readonly own: number;
  /** As what a PDF's standard fonts print for it (`Δ` is `DELTA`). */
  readonly pdf: number;
}

const characterWidths = { bold: new Map<string, CharacterWidths>(), regular: new Map<string, CharacterWidths>() };

function widthsOf(ch: string, afterDigit: boolean, face: "bold" | "regular"): CharacterWidths {
  // A PDF puts a hyphen between a digit and a fraction it spells out.
  const previous = afterDigit ? "0" : "";
  const key = previous + ch;
  const known = characterWidths[face].get(key);
  if (known) return known;
  const width = (c: string) => advance(face, c, 1, "", c);
  // Another font draws what the sheet font can't, up to a full em wide.
  const own = printable(ch) === ch ? width(ch) : 1;
  const words = ch > "\u00ff" ? numericGlyphFallback(ch, previous) ?? STAND_INS[ch] : undefined;
  // These, and the `?` a PDF prints for a symbol it can't spell out, are up to 0.611 em there and can be less here.
  const pdf = (c: string, w: number) => c > "\u00ff" || "±÷µ".includes(c) ? Math.max(w, 0.611) : w;
  const widths = { own, pdf: words === undefined ? pdf(ch, own) : [...words].reduce((w, c) => w + pdf(c, width(c)), 0) };
  characterWidths[face].set(key, widths);
  return widths;
}

/** The sheet font is drawn larger than the standard fonts for the same cap height. A PDF uses it for text with a letter such as `Ł`. */
const SHEET_FONT_LETTER = /[\u0100-\u017f]/;

/**
 * Room to reserve for text already in the capitals it prints in: the widest it
 * can draw on screen or in a PDF. The estimate alone is short for some text,
 * such as `&`, `GOOD` and a small `m`.
 */
function printedRoomMm(printed: string, capHeightMm: number, bold: boolean): number {
  const face = bold ? "bold" : "regular";
  let own = 0;
  let pdf = 0;
  let afterDigit = false;
  for (const ch of printed) {
    const widths = widthsOf(ch, afterDigit, face);
    own += widths.own;
    pdf += widths.pdf;
    afterDigit = ch >= "0" && ch <= "9";
  }
  const em = SHEET_FONT_LETTER.test(printed) ? emForCapHeight(capHeightMm) : capHeightMm / STANDARD_SHEET_CAP_RATIO;
  return Math.max(printedWidthMm(printed, capHeightMm, bold), own * em, pdf * em);
}

const lineRoomMm = (text: string, capHeightMm: number, bold: boolean): number => printedRoomMm(drawingText(text), capHeightMm, bold);

/** The words of `text` as they print. */
const wordsInPrint = (text: string): string[] => drawingText(text).trim().split(/\s+/);

/** Whether `lines` print the words of `text` whole and in the same capitals. */
const printsAs = (lines: readonly string[], text: string): boolean => lines.flatMap(wordsInPrint).join(" ") === wordsInPrint(text).join(" ");

/** A word's capitals depend on a few words beside it at most, as in `3 1/2 in the`. Looking no further keeps a long cell quick. */
const UNIT_CONTEXT_WORDS = 16;

interface PrintedWords {
  readonly count: number;
  /** Words `from` up to `to`, spaced as typed. */
  readonly line: (from: number, to: number) => string;
  /** Whether that line prints as it does in the whole text. */
  readonly printsAlone: (from: number, to: number) => boolean;
}

/** The narrowest words that each print alone as they do in `text`. `75 cd` stays one word, since `cd` alone prints as `CD`. */
function printedWords(text: string, bold: boolean): PrintedWords {
  const typed = [...text.matchAll(/\S+/g)];
  const printed = wordsInPrint(text);
  const slice = (from: number, to: number) => text.slice(typed[from]?.index, (typed[to - 1]?.index ?? 0) + (typed[to - 1]?.[0].length ?? 0));
  const same = (from: number, to: number) => wordsInPrint(slice(from, to)).join(" ") === printed.slice(from, to).join(" ");
  const words = (starts: readonly number[]): PrintedWords => {
    const at = (word: number) => starts[word] ?? typed.length;
    return { count: starts.length, line: (from, to) => slice(at(from), at(to)), printsAlone: (from, to) => same(at(from), at(to)) };
  };
  // Most text has no word that changes alone.
  if (typed.every((_, i) => same(i, i + 1))) return words([...typed.keys()]);
  // For the text up to each word: how wide its widest piece has to be, and where its last piece starts.
  const ends = [{ widest: 0, from: 0 }];
  // A piece that prints right is as wide as its words in the whole text.
  const widths = printed.map((word) => printedRoomMm(word, 1, bold));
  const gaps = typed.map((word, i) => printedRoomMm(text.slice(word.index + word[0].length, typed[i + 1]?.index), 1, bold));
  for (let to = 1; to <= typed.length; to += 1) {
    let best = { widest: Infinity, from: 0 };
    let width = 0;
    for (let from = to - 1; from >= Math.max(0, to - UNIT_CONTEXT_WORDS); from -= 1) {
      width += (widths[from] ?? 0) + (from < to - 1 ? (gaps[from] ?? 0) : 0);
      if (width >= best.widest) break;
      const widest = Math.max(width, ends[from]?.widest ?? Infinity);
      if (widest < best.widest && same(from, to)) best = { widest, from };
    }
    ends.push(best);
  }
  if (ends.at(-1)?.widest === Infinity) return words([0]);
  const starts: number[] = [];
  for (let to = typed.length; to > 0; to = ends[to]?.from ?? 0) starts.push(ends[to]?.from ?? 0);
  return words(starts.reverse());
}

/** Lines of `printedWords` no wider than `widthMm`, which each word is known to fit. Each line prints as it does in the whole text. */
function wrapPrintedWords(text: string, widthMm: number, textSizeMm: number, bold: boolean): string[] {
  const clean = text.trim();
  if (lineRoomMm(clean, textSizeMm, bold) <= widthMm) return [clean];
  const { count, line, printsAlone } = printedWords(clean, bold);
  const lines: string[] = [];
  for (let from = 0, to = 1; from < count; from = to, to = from + 1) {
    while (to < count && lineRoomMm(line(from, to + 1), textSizeMm, bold) <= widthMm) to += 1;
    while (to > from + 1 && !printsAlone(from, to)) to -= 1;
    lines.push(line(from, to));
  }
  return lines;
}

/** Text as lines no wider than `widthMm`, broken at words, then inside a word that is too long alone. */
export function wrapTextToWidth(text: string, widthMm: number, textSizeMm: number, bold = false): string[] {
  const clean = text.trim();
  if (!clean) return [""];
  const maxW = Math.max(6, widthMm);
  if (estimateTextWidthMm(clean, textSizeMm, bold) <= maxW) return [clean];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  const pushHardSplit = (word: string) => {
    let chunk = "";
    for (const ch of word) {
      if (chunk && estimateTextWidthMm(chunk + ch, textSizeMm, bold) > maxW) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    cur = chunk;
  };
  for (const w of words) {
    if (!cur) {
      if (estimateTextWidthMm(w, textSizeMm, bold) <= maxW) {
        cur = w;
      } else {
        pushHardSplit(w);
      }
      continue;
    }
    const candidate = `${cur} ${w}`;
    if (estimateTextWidthMm(candidate, textSizeMm, bold) <= maxW) {
      cur = candidate;
    } else {
      lines.push(cur);
      if (estimateTextWidthMm(w, textSizeMm, bold) <= maxW) {
        cur = w;
      } else {
        pushHardSplit(w);
      }
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : [""];
}

/** The narrowest column that keeps each word of its heading on one line. */
const headerWordRoomMm = (header: string, textSizeMm: number, padXMm: number): number => header.split(/\s+/).reduce((n, w) => Math.max(n, estimateTextWidthMm(w, textSizeMm, true)), 0) + padXMm * 2 + 0.05;

/** The number for a column that the caller has already matched to its header. */
function forColumn(values: readonly number[], column: number): number {
  const value = values[column];
  if (value === undefined) throw new RangeError(`The table has no column ${column + 1}.`);
  return value;
}

/** A row can carry more cells than the table has columns. The extra ones aren't printed, but their wrapped lines still count toward the row's height. */
function wrapCells(cells: readonly string[], columns: readonly TableColumn[], textSizeMm: number, bold = false): string[][] {
  return cells.map((cell, c) => {
    const { room, fits } = columns[c] ?? { room: NaN, fits: false };
    return fits ? wrapPrintedWords(cell, room, textSizeMm, bold) : wrapTextToWidth(cell, room, textSizeMm, bold);
  });
}

interface TableColumn {
  readonly left: number;
  readonly width: number;
  /** The width its text wraps to. */
  readonly room: number;
  /** Every word fits in `room`. */
  readonly fits: boolean;
}

/** Columns side by side from `left`. */
function placeColumns(left: number, widths: ReadonlyArray<Omit<TableColumn, "left">>): TableColumn[] {
  let x = left;
  return widths.map(({ width, room, fits }) => {
    const column = { left: x, width, room, fits };
    x += width;
    return column;
  });
}

/**
 * Widens any column whose header has a word that would not fit on one line
 * (`VALUE` in a narrow calc block), taking the room from the `donors` (the
 * columns that wrap words anyway) in proportion to what each has to spare.
 * Widths are unchanged when every header word already fits or the donors have
 * nothing to give.
 */
function withHeaderWordRoom(widths: readonly number[], headers: readonly string[], textSizeMm: number, padXMm: number, donors?: readonly number[]): number[] {
  const need = headers.map((h) => headerWordRoomMm(h, textSizeMm, padXMm));
  const gives = (i: number) => donors?.includes(i) ?? (forColumn(widths, i) >= forColumn(need, i));
  const short = widths.map((w, i) => (gives(i) ? 0 : Math.max(0, forColumn(need, i) - w)));
  const shortfall = short.reduce((a, b) => a + b, 0);
  if (shortfall <= 0) return [...widths];
  const spare = widths.map((w, i) => (gives(i) ? Math.max(0, w - forColumn(need, i)) : 0));
  const spareSum = spare.reduce((a, b) => a + b, 0);
  if (spareSum < shortfall) return [...widths];
  return widths.map((w, i) => w + forColumn(short, i) - (shortfall * forColumn(spare, i)) / spareSum);
}

function computeColumnWidths(headers: readonly string[], rows: ReadonlyArray<readonly string[]>, totalWidthMm: number, textSizeMm = 1.9, padXMm = 1.6): number[] {
  const cols = headers.length;
  if (cols === 4 && /^line$/i.test(headers[0] ?? "") && /^how$/i.test(headers[3] ?? "")) {
    // Standard 4-column calculation layout: Line / Value / Unit / Basis (extra room for explicit basis evidence).
    // A narrow block still keeps each header word whole: Line and How give up the room.
    return withHeaderWordRoom([
      totalWidthMm * 0.34,
      totalWidthMm * 0.13,
      totalWidthMm * 0.09,
      totalWidthMm * 0.44,
    ], headers, textSizeMm, padXMm, [0, 3]);
  }
  const weights = headers.map((h, ci) => {
    const longestHeaderWord = h.split(/\s+/).reduce((n, w) => Math.max(n, w.length), 0);
    const maxLen = rows.reduce((n, r) => Math.max(n, (r[ci] ?? "").length), Math.max(h.length, longestHeaderWord + 3));
    return Math.max(8, Math.min(36, maxLen));
  });
  const sum = weights.reduce((a, b) => a + b, 0) || cols;
  const raw = weights.map((w) => (totalWidthMm * w) / sum);
  if (cols < 6) {
    // A narrow column of short words still keeps its heading whole; the columns with room to spare give it.
    return withHeaderWordRoom(raw, headers, textSizeMm, padXMm);
  }
  const padX = 1.6;
  const minWidths = headers.map((h, ci) => {
    const isNum = looksNumericColumn(rows, ci);
    let longestToken = 6;
    for (const word of h.split(/\s+/)) longestToken = Math.max(longestToken, estimateTextWidthMm(word, textSizeMm, true));
    for (const row of rows) {
      const cell = row[ci] ?? "";
      for (const word of isNum ? [cell.trim()] : cell.split(/\s+/)) longestToken = Math.max(longestToken, estimateTextWidthMm(word, textSizeMm, false));
    }
    return Math.min(totalWidthMm * 0.35, longestToken + padX * 2.4);
  });
  const minSum = minWidths.reduce((a, b) => a + b, 0);
  if (minSum <= totalWidthMm) {
    const spare = totalWidthMm - minSum;
    const excess = raw.map((w, i) => Math.max(0, w - forColumn(minWidths, i)));
    const excessSum = excess.reduce((a, b) => a + b, 0);
    if (excessSum > 0) {
      return minWidths.map((mw, i) => mw + (spare * forColumn(excess, i)) / excessSum);
    }
    return minWidths.map((mw) => mw + spare / cols);
  }
  return minWidths.map((mw) => (totalWidthMm * mw) / minSum);
}

/**
 * Keeps `widths` unless, at the size and padding the table prints with, they
 * split a word or put it in the wrong capitals and every word has room. Then
 * each column gets its longest word and a share of what is left.
 */
function withWordRoom(widths: readonly number[], headers: readonly string[], rows: ReadonlyArray<readonly string[]>, totalWidthMm: number, textSizeMm: number, padXMm: number): Array<Omit<TableColumn, "left">> {
  // A column too narrow for its padding still wraps at 8 mm.
  const kept = widths.map((width) => ({ width, room: Math.max(8, width - padXMm * 2), fits: false }));
  const cells = [{ row: headers, bold: true }, ...rows.map((row) => ({ row, bold: false }))];
  const columnCells = (c: number) => cells.map(({ row, bold }) => ({ text: row[c] ?? "", bold }));
  if (kept.every(({ room }, c) => columnCells(c).every(({ text, bold }) => printsAs(wrapTextToWidth(text, room, textSizeMm, bold), text)))) return kept;
  const words = widths.map((_, c) => columnCells(c).reduce((n, { text, bold }) => {
    const { count, line } = printedWords(text, bold);
    return Array.from({ length: count }, (_cell, w) => lineRoomMm(line(w, w + 1), textSizeMm, bold)).reduce((a, b) => Math.max(a, b), n);
  }, 0));
  const spare = words.reduce((left, w) => left - w - padXMm * 2, totalWidthMm);
  // Adding the widths up can land a hair under an exact fit.
  if (spare < -1e-6) return kept;
  const over = widths.map((w, c) => Math.max(0, w - padXMm * 2 - forColumn(words, c)));
  const overSum = over.reduce((a, b) => a + b, 0);
  return words.map((w, c) => {
    const room = w + Math.max(0, overSum > 0 ? (spare * forColumn(over, c)) / overSum : spare / words.length);
    return { width: room + padXMm * 2, room, fits: true };
  });
}

function looksNumericColumn(rows: ReadonlyArray<readonly string[]>, colIndex: number): boolean {
  const nonEmpty = rows.map((r) => (r[colIndex] ?? "").trim()).filter((v) => v.length > 0 && v !== "—");
  if (nonEmpty.length === 0) return false;
  return nonEmpty.every((v) => /^[-+]?[\d,]+(?:\.\d+)?%?$/.test(v));
}

export interface StructuredTableRenderOptions {
  /** Preserve case-sensitive symbols in headings, including those of subtables. */
  readonly preserveHeaderCase?: boolean;
  /** Maximum table width in paper mm (default 175 mm). */
  readonly widthMm?: number;
  /** Base body cap height in paper mm (default 1.9 mm). */
  readonly textSizeMm?: number;
  /** Right boundary of the sheet drawing area in paper mm so tables never collide with adjacent viewports or the title block. */
  readonly maxRightXMm?: number;
  /** Optional owning item id attached to emitted primitives for selection and live dragging. */
  readonly itemId?: string;
  /** Optional shared sheet table graphics overrides. */
  readonly graphics?: SheetTableGraphics;
}

/**
 * Renders a parsed calculation/tabular block into crisp bordered, header-filled,
 * column-aligned sheet primitives (`fill`, `rect`, `line`, `text`) that fit cleanly
 * within the sheet drawing area without overflowing into adjacent schedules or the title block.
 */
export function renderStructuredTablePrimitives(
  table: ParsedBlockTable,
  origin: { readonly x: number; readonly y: number },
  opts: StructuredTableRenderOptions = {},
): { readonly primitives: Primitive[]; readonly widthMm: number; readonly heightMm: number } {
  const g = opts.graphics;
  const border: SheetTableBorder = g?.border ?? "box";
  const rowDivider: SheetTableDivider = g?.rowDivider ?? "hairline";
  const columnDivider: SheetTableDivider = g?.columnDivider ?? "hairline";
  const headerFill: SheetTableHeaderFill = g?.headerFill ?? "light";
  const zebraStripe = g?.zebraStripe !== false;
  const titleAlign: SheetTableTitleAlign = g?.titleAlign ?? "left";
  const rowPen = resolveTableDividerPen(rowDivider);
  const colPen = resolveTableDividerPen(columnDivider);
  const titleGrey = resolveTableHeaderGrey(headerFill, "title");
  const hdrGrey = resolveTableHeaderGrey(headerFill, "header");
  const subBannerGrey = resolveTableHeaderGrey(headerFill, "group");

  const baseTextSize = Math.max(1.2, Math.min(6, g?.textSizeMm ?? opts.textSizeMm ?? 1.9));
  const requestedWidth = g?.maxWidthMm ?? opts.widthMm ?? 175;
  const maxAllowedWidth = opts.maxRightXMm !== undefined ? Math.max(85, opts.maxRightXMm - origin.x) : requestedWidth;
  const widthMm = Math.round(Math.min(requestedWidth, maxAllowedWidth) * 100) / 100;
  // Measure and wrap exactly what we print. A case change can change the unit.
  const headings = (row: readonly string[]) => opts.preserveHeaderCase ? row : row.map((h) => drawingCaps(h));
  const headers = headings(table.headers);
  const padX = Math.max(0.6, Math.min(6, g?.cellPaddingMm ?? 1.6));
  const colWidths = withWordRoom(computeColumnWidths(headers, table.rows, widthMm, baseTextSize, padX), headers, table.rows, widthMm, baseTextSize, padX);
  const columns = placeColumns(origin.x, colWidths);

  const numericCols = table.headers.map((_, i) => looksNumericColumn(table.rows, i));
  const unitCols = table.headers.map((h) => /^unit$/i.test(h.trim()));
  const padY = Math.max(0.6, padX * 0.75);
  const lineStep = baseTextSize * 1.48;
  const prims: Primitive[] = [];
  const owner = opts.itemId ? { noteId: opts.itemId } : {};

  const rectFill = (x0: number, y0: number, w: number, h: number, grey: number) => {
    pushTableFillRect(prims, x0, y0, w, h, grey, opts.itemId);
  };

  // Opaque white card backing so structured tables always read crisply on top of paper.
  const startFillIdx = prims.length;
  rectFill(origin.x, origin.y, widthMm, 10, 1);

  let curY = origin.y;

  // 1. Bold Title Banner
  if (table.title) {
    const titleSize = baseTextSize * 1.12;
    const titleH = titleSize + padY * 2.4;
    if (titleGrey !== null) rectFill(origin.x, curY, widthMm, titleH, titleGrey);
    const titleAnchor = titleAlign === "center" ? "middle" : "start";
    const titleX = titleAlign === "center" ? origin.x + widthMm / 2 : origin.x + padX;
    prims.push({
      kind: "text",
      at: { x: titleX, y: curY + titleH / 2 },
      text: drawingCaps(table.title),
      size: titleSize,
      anchor: titleAnchor,
      vAlign: "middle",
      bold: true,
      ...owner,
    });
    curY += titleH;
    if (border !== "none" || rowDivider !== "none") {
      prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });
    }
  }

  // 2. Column Header Row (wrapped to column width so wide schedules never collide across headers)
  const headerTopY = curY;
  const headerWrapped = wrapCells(headers, columns, baseTextSize, true);
  const headerMaxLines = Math.max(1, ...headerWrapped.map((ls) => ls.length));
  const headerH = headerMaxLines * lineStep + padY * 1.8;
  if (hdrGrey !== null) rectFill(origin.x, curY, widthMm, headerH, hdrGrey);
  for (const [c, { left, width: colW }] of columns.entries()) {
    const anchor = numericCols[c] ? "end" : unitCols[c] ? "middle" : "start";
    const tx = anchor === "end" ? left + colW - padX : anchor === "middle" ? left + colW / 2 : left + padX;
    const lines = headerWrapped[c] ?? [""];
    const cell: TableCell = { text: headers[c] ?? "", lines };
    const blockH = lines.length * lineStep;
    const startBaselineY = curY + (headerH - blockH) / 2 + baseTextSize;
    for (const [li, text] of lines.entries()) {
      if (!text) continue;
      const at = { x: tx, y: startBaselineY + li * lineStep };
      tableCellLineAt.set(at, { cell, index: li });
      prims.push({
        kind: "text",
        at,
        text,
        size: baseTextSize,
        anchor,
        bold: true,
        ...owner,
      });
    }
  }
  curY += headerH;
  const headerBottomY = curY;
  if (border !== "none" || rowDivider !== "none") {
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });
  }

  // 3. Body Data Rows
  for (const [r, row] of table.rows.entries()) {
    const wrappedCells = wrapCells(row, columns, baseTextSize);
    const maxLines = Math.max(1, ...wrappedCells.map((ls) => ls.length));
    const rowH = maxLines * lineStep + padY * 1.6;
    if (zebraStripe && r % 2 === 1) rectFill(origin.x, curY, widthMm, rowH, 0.985);
    for (const [c, { left, width: colW }] of columns.entries()) {
      const lines = wrappedCells[c] ?? [""];
      const cell: TableCell = { text: row[c] ?? "", lines };
      const anchor = numericCols[c] ? "end" : unitCols[c] ? "middle" : "start";
      const tx = anchor === "end" ? left + colW - padX : anchor === "middle" ? left + colW / 2 : left + padX;
      for (const [li, text] of lines.entries()) {
        if (!text) continue;
        const at = { x: tx, y: curY + padY + baseTextSize + li * lineStep };
        tableCellLineAt.set(at, { cell, index: li });
        prims.push({
          kind: "text",
          at,
          text,
          size: baseTextSize,
          anchor,
          ...owner,
        });
      }
    }
    curY += rowH;
    if (rowPen) {
      prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: rowPen, ...owner });
    }
  }

  // Vertical column dividers spanning header + data rows
  const gridBottomY = curY;
  if (colPen) {
    for (const { left: xLine } of columns.slice(1)) {
      prims.push({ kind: "line", a: { x: xLine, y: headerTopY }, b: { x: xLine, y: gridBottomY }, pen: colPen, ...owner });
    }
  }

  // 3b. Optional Supplemental Breakdown Subtables (e.g. per-zone summaries)
  const subTextSize = Math.max(1.45, baseTextSize * 0.92);
  const subStep = subTextSize * 1.46;
  for (const sec of table.sections ?? []) {
    const subBannerH = subTextSize + padY * 2.0;
    if (subBannerGrey !== null) rectFill(origin.x, curY, widthMm, subBannerH, subBannerGrey);
    prims.push({
      kind: "text",
      at: { x: origin.x + padX, y: curY + subBannerH / 2 },
      text: drawingCaps(sec.title),
      size: subTextSize,
      anchor: "start",
      vAlign: "middle",
      bold: true,
      ...owner,
    });
    curY += subBannerH;
    if (border !== "none" || rowDivider !== "none") {
      prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });
    }

    const subHeaders = headings(sec.headers);
    // Up to five columns are measured at the size they print, so a heading stays whole. Wider tables keep the widths they had.
    const sBaseWidths = subHeaders.length < 6 ? computeColumnWidths(subHeaders, sec.rows, widthMm, baseTextSize) : computeColumnWidths(subHeaders, sec.rows, widthMm);
    const sColWidths = withWordRoom(sBaseWidths, subHeaders, sec.rows, widthMm, subTextSize, padX);
    const sColumns = placeColumns(origin.x, sColWidths);
    const sNumeric = sec.headers.map((_, i) => looksNumericColumn(sec.rows, i));
    const sHeaderTopY = curY;
    const sHeaderWrapped = wrapCells(subHeaders, sColumns, subTextSize, true);
    const sHeaderMaxLines = Math.max(1, ...sHeaderWrapped.map((ls) => ls.length));
    const sHeaderH = sHeaderMaxLines * subStep + padY * 1.6;
    if (hdrGrey !== null) rectFill(origin.x, curY, widthMm, sHeaderH, hdrGrey);
    for (const [c, { left, width: colW }] of sColumns.entries()) {
      const anchor = sNumeric[c] ? "end" : "start";
      const tx = anchor === "end" ? left + colW - padX : left + padX;
      const lines = sHeaderWrapped[c] ?? [""];
      const cell: TableCell = { text: subHeaders[c] ?? "", lines };
      for (const [li, text] of lines.entries()) {
        const at = { x: tx, y: curY + padY + subTextSize + li * subStep };
        tableCellLineAt.set(at, { cell, index: li });
        prims.push({
          kind: "text",
          at,
          text,
          size: subTextSize,
          anchor,
          bold: true,
          ...owner,
        });
      }
    }
    curY += sHeaderH;
    if (rowPen) {
      prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: rowPen, ...owner });
    }

    for (const [r, row] of sec.rows.entries()) {
      const wrappedCells = wrapCells(row, sColumns, subTextSize);
      const maxLines = Math.max(1, ...wrappedCells.map((ls) => ls.length));
      const rowH = maxLines * subStep + padY * 1.5;
      if (zebraStripe && r % 2 === 1) rectFill(origin.x, curY, widthMm, rowH, 0.985);
      for (const [c, { left, width: colW }] of sColumns.entries()) {
        const anchor = sNumeric[c] ? "end" : "start";
        const tx = anchor === "end" ? left + colW - padX : left + padX;
        const lines = wrappedCells[c] ?? [""];
        const cell: TableCell = { text: row[c] ?? "", lines };
        for (const [li, text] of lines.entries()) {
          if (!text) continue;
          const at = { x: tx, y: curY + padY + subTextSize + li * subStep };
          tableCellLineAt.set(at, { cell, index: li });
          prims.push({
            kind: "text",
            at,
            text,
            size: subTextSize,
            anchor,
            ...owner,
          });
        }
      }
      curY += rowH;
      if (rowPen) {
        prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: rowPen, ...owner });
      }
    }
    if (colPen) {
      for (const { left: xLine } of sColumns.slice(1)) {
        prims.push({ kind: "line", a: { x: xLine, y: sHeaderTopY }, b: { x: xLine, y: curY }, pen: colPen, ...owner });
      }
    }
  }

  // 4. Summary & Check Status Bands
  const footerTextSize = Math.max(1.45, baseTextSize * 0.9);
  const footerStep = footerTextSize * 1.45;
  for (const sLine of table.summaryLines) {
    const wrapped = wrapTextToWidth(sLine, widthMm - padX * 2, baseTextSize, true);
    const bandH = wrapped.length * lineStep + padY * 1.8;
    rectFill(origin.x, curY, widthMm, bandH, 0.94);
    wrapped.forEach((line, li) => {
      prims.push({
        kind: "text",
        at: { x: origin.x + padX, y: curY + padY + baseTextSize + li * lineStep },
        text: line,
        size: baseTextSize,
        anchor: "start",
        bold: true,
        ...owner,
      });
    });
    curY += bandH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "thin", ...owner });
  }

  for (const st of table.statusLines) {
    const wrapped = wrapTextToWidth(st.text, widthMm - padX * 2, footerTextSize, true);
    const bandH = wrapped.length * footerStep + padY * 1.5;
    wrapped.forEach((line, li) => {
      prims.push({
        kind: "text",
        at: { x: origin.x + padX, y: curY + padY + footerTextSize + li * footerStep },
        text: line,
        size: footerTextSize,
        anchor: "start",
        bold: li === 0,
        ...(st.status === "PASS" ? { color: "#15803d" } : st.status === "FAIL" ? { color: "#b91c1c" } : { color: "#b45309" }),
        ...owner,
      });
    });
    curY += bandH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "thin", ...owner });
  }

  // 5. Compact Wrapped Footnotes / Citations
  if (table.footnotes.length > 0) {
    const wrappedNotes = table.footnotes.flatMap((n) => wrapTextToWidth(n, widthMm - padX * 2, footerTextSize));
    const notesH = wrappedNotes.length * footerStep + padY * 1.8;
    wrappedNotes.forEach((line, li) => {
      prims.push({
        kind: "text",
        at: { x: origin.x + padX, y: curY + padY + footerTextSize + li * footerStep },
        text: line,
        size: footerTextSize,
        anchor: "start",
        tone: "halftone",
        ...owner,
      });
    });
    curY += notesH;
  }

  // Finalize outer white card backing height and crisp outer border rectangle
  const heightMm = Math.round((curY - origin.y) * 100) / 100;
  prims[startFillIdx] = {
    kind: "fill",
    points: [
      { x: origin.x, y: origin.y },
      { x: origin.x + widthMm, y: origin.y },
      { x: origin.x + widthMm, y: origin.y + heightMm },
      { x: origin.x, y: origin.y + heightMm },
    ],
    grey: 1,
    ...owner,
  };
  pushTableOuterBorder(prims, origin.x, origin.y, widthMm, heightMm, border, {
    pen: "medium",
    headerBottomY,
    noteId: opts.itemId,
  });

  return { primitives: prims, widthMm, heightMm };
}

function textBlockRawLines(block: TextBlock): { readonly firstBoldTitle: string | null; readonly text: string } {
  const paraLines = new Map<number, string[]>();
  let firstParaBold = false;
  for (const line of block.layout.lines) {
    const arr = paraLines.get(line.paragraph) ?? [];
    const lineText = line.pieces.map((p) => p.text).join("");
    if (line.paragraph === 0 && line.pieces.length > 0 && line.pieces.every((p) => p.face === "bold" || p.face === "boldItalic")) {
      firstParaBold = true;
    }
    arr.push(lineText);
    paraLines.set(line.paragraph, arr);
  }
  const ordered = Array.from(paraLines.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, parts]) => parts.join(" ").replace(/\s+/g, " ").trim());
  const [firstPara] = ordered;
  if (firstPara === undefined) return { firstBoldTitle: null, text: "" };
  const firstBoldTitle = firstParaBold && !hasDelimiter(firstPara) ? firstPara : null;
  const body = firstBoldTitle ? ordered.slice(1) : ordered;
  return { firstBoldTitle, text: body.join("\n") };
}

/**
 * Older drawings store tables as notes. Only infer a table when the first
 * paragraph after any bold title is a header and its rows line up. Do this
 * before the calculation parser pads short rows or discards extra cells.
 */
function isTableNote(text: string, titled: boolean): boolean {
  const [first, ...lines] = text.trim().split("\n");
  if (!first || !hasDelimiter(first)) return false;
  const headers = splitRowCells(first);
  if (headers.length < 2 || headers.some((h) => !/\p{L}/u.test(h) || /[:=]/.test(h))) return false;
  // Untitled detail tables use capitalized headings above measured values.
  if (!titled && headers.some((h) => h !== h.toUpperCase() || /\d/.test(h))) return false;
  let rows = 0;
  for (const line of lines) {
    if (!hasDelimiter(line)) break;
    if (splitRowCells(line).length !== headers.length) return false;
    rows++;
  }
  return titled ? rows >= 2 : rows > 0 && /\d/.test(lines[0] ?? "");
}

export interface ExpandStructuredTableOptions {
  /** Preserve case-sensitive symbols in headings, including those of subtables. */
  readonly preserveHeaderCase?: boolean;
  /** Optional sheet obstacles (placed viewports and schedules) to clamp table right edges clear of. */
  readonly obstacles?: readonly SheetObstacleRect[];
  /** Optional per-item shared `SheetTableGraphics` overrides (from `FieldBlockSpec.graphics`). */
  readonly graphicsByItemId?: Readonly<Record<string, SheetTableGraphics>>;
  /** Say on each table's primitives which viewport it is in (`SheetDrawOptions.traceSources`). */
  readonly traceSources?: boolean;
}

/**
 * Converts any pipe-delimited calculation/tabular `TextBlock` in a `SheetScene` into
 * real bordered, header-filled, column-aligned table primitives clamped cleanly inside
 * the sheet drawing area (clear of adjacent viewports/schedules and the title block),
 * preserving `itemId` hit-test bounds on `scene.itemBounds` for interactive selection
 * and dragging. Ordinary text blocks are left untouched.
 */
export function expandStructuredTableBlocks(scene: SheetScene, opts: ExpandStructuredTableOptions = {}): SheetScene {
  const blocks = scene.textBlocks ?? [];
  if (blocks.length === 0) return scene;

  // Standard drawing-area right edge stays clear of the sheet border & title block strip (~118 mm on Arch D/E, 25 mm on small sheets).
  const titleStripMm = scene.paper.x >= 500 ? 134 : 25;
  const sheetMaxRightX = scene.paper.x - titleStripMm;
  const obstacles = opts.obstacles ?? [];

  const keptBlocks: TextBlock[] = [];
  const addedPrimitives: Primitive[] = [];
  const nextBounds: Record<string, SheetItemBox> = { ...(scene.itemBounds ?? {}) };
  let changed = false;

  for (const block of blocks) {
    const { firstBoldTitle, text } = textBlockRawLines(block);
    const parsed = block.sourceShape === "text" && !isTableNote(text, firstBoldTitle !== null) ? null : parseStructuredBlockTable(text, firstBoldTitle);
    if (!parsed) {
      keptBlocks.push(block);
      continue;
    }
    const sampleEm = block.layout.lines[1]?.pieces[0]?.em ?? block.layout.lines[0]?.pieces[0]?.em ?? 2.65;
    const baseSize = Math.round(sampleEm * 0.718 * 100) / 100;
    const colCount = parsed.headers.length;
    const baseBlockW = block.layout.width > 0 ? block.layout.width : 175;
    // Scale wide multi-column schedules (6+ columns) to a readable natural width
    // while staying clamped clear of adjacent blocks, viewports and the title strip.
    const naturalWideW =
      colCount >= 9 ? Math.max(baseBlockW, colCount * 36) : colCount >= 6 ? Math.max(baseBlockW, colCount * 34) : baseBlockW;
    const maxNaturalCap = colCount >= 9 ? 680 : colCount >= 6 ? 380 : 220;
    const targetWidth = Math.max(135, Math.min(maxNaturalCap, naturalWideW));

    // Clamp right edge clear of any adjacent viewport/schedule or sibling text block sitting to the right on the same vertical band.
    let maxRightXMm = sheetMaxRightX;
    for (const obs of obstacles) {
      if (obs.minX > block.origin.x + 85 && obs.minY < block.origin.y + 180 && obs.maxY > block.origin.y - 5) {
        maxRightXMm = Math.min(maxRightXMm, obs.minX - 6);
      }
    }
    for (const other of blocks) {
      if (other.itemId === block.itemId) continue;
      if (other.origin.x > block.origin.x + 85 && Math.abs(other.origin.y - block.origin.y) < 160) {
        maxRightXMm = Math.min(maxRightXMm, other.origin.x - 10);
      }
    }

    const itemGraphics = opts.graphicsByItemId?.[block.itemId];
    const rendered = renderStructuredTablePrimitives(parsed, block.origin, {
      preserveHeaderCase: opts.preserveHeaderCase === true,
      widthMm: targetWidth,
      textSizeMm: baseSize,
      maxRightXMm,
      itemId: block.itemId,
      ...(itemGraphics ? { graphics: itemGraphics } : {}),
    });
    const from = addedPrimitives.length;
    addedPrimitives.push(...rendered.primitives);
    if (opts.traceSources) addSource(addedPrimitives, from, { item: "field_block", ...(block.viewportId ? { viewportId: block.viewportId } : {}) });
    nextBounds[block.itemId] = {
      x: block.origin.x,
      y: block.origin.y,
      w: rendered.widthMm,
      h: rendered.heightMm,
    };
    changed = true;
  }

  if (!changed) return scene;
  return {
    ...scene,
    primitives: [...scene.primitives, ...addedPrimitives],
    textBlocks: keptBlocks,
    itemBounds: nextBounds,
  };
}
