import { createHash } from "node:crypto";
import type { BlockFreshness, BlockSnapshot, ElementId, ModelState, Primitive, RenderedBlock, SheetScene, TextBlock } from "@permitzip/bim-kernel";
import { blockFreshness, blockHashInput, renderFieldBlock, sheetFieldBlocks, type BlockRenderOptions } from "../../bim-kernel/src/blocks/render";
import type { FrozenBlocks } from "../../bim-kernel/src/blocks/sheet-block";

export { blockFreshnessLabel, fieldBlockTemplateProblem, LOAD_SUMMARY_TEMPLATE, LOAD_SUMMARY_TITLE } from "../../bim-kernel/src/blocks/render";
export { blockFieldChoices, type BlockFieldChoice } from "../../bim-kernel/src/blocks/fields";
export type { FrozenBlocks } from "../../bim-kernel/src/blocks/sheet-block";

/**
 * Live blocks frozen at issue (ROADMAP F5). The kernel renders a block and
 * says what its hash covers; this file hashes it and builds the snapshot an
 * issue stores. The host keeps snapshots; "changed since SD issue" is the
 * live hash against the stored one, and an issued copy draws its snapshot.
 */

export interface BlockHashOptions extends BlockRenderOptions {
  /** Library versions the model's types came from, by library id. Absent: none. */
  readonly libraryPins?: Readonly<Record<string, string>>;
}

export interface SheetBlockValue {
  readonly sheetId: ElementId;
  readonly blockId: ElementId;
  readonly title: string | null;
  readonly valueHash: string;
  readonly rendered: RenderedBlock;
}

export function blockValueHash(rendered: Pick<RenderedBlock, "text" | "unresolved">, libraryPins: Readonly<Record<string, string>> = {}): string {
  return createHash("sha256").update(blockHashInput(rendered, libraryPins)).digest("hex");
}

/** Every field block on the sheets, rendered and hashed now, sheet by sheet in the order given. */
export function sheetBlockValues(model: ModelState, sheetIds: readonly string[], opts: BlockHashOptions = {}): SheetBlockValue[] {
  const out: SheetBlockValue[] = [];
  for (const sheetId of sheetIds) {
    for (const item of sheetFieldBlocks(model, sheetId as ElementId)) {
      if (!item.block) continue;
      const rendered = renderFieldBlock(model, item.block, opts);
      out.push({ sheetId: sheetId as ElementId, blockId: item.id, title: item.block.title ?? null, valueHash: blockValueHash(rendered, opts.libraryPins), rendered });
    }
  }
  return out;
}

/** The snapshots an issue stores, one per block on the issued sheets, from the captured model. */
export function blockSnapshotsAt(model: ModelState, sheetIds: readonly string[], opts: BlockHashOptions = {}): Array<BlockSnapshot & { readonly sheetId: ElementId }> {
  return sheetBlockValues(model, sheetIds, opts).map((v) => ({ sheetId: v.sheetId, blockId: v.blockId, modelRevision: model.revision, valueHash: v.valueHash, rendered: v.rendered, libraryPins: opts.libraryPins ?? {} }));
}

/** What an issued copy draws instead of the live value. */
export function frozenBlocksFrom(snapshots: readonly Pick<BlockSnapshot, "blockId" | "rendered">[]): FrozenBlocks {
  return Object.fromEntries(snapshots.map((s) => [s.blockId, s.rendered]));
}

export interface BlockStatus extends SheetBlockValue {
  readonly freshness: BlockFreshness;
  /** The issued text when it differs from the live one. */
  readonly issuedText: string | null;
}

/** Each live block against its latest issue snapshot (absent: never issued, live). */
export function blockStatuses(live: readonly SheetBlockValue[], latest: ReadonlyMap<string, { readonly valueHash: string; readonly issueLabel: string; readonly rendered: RenderedBlock }>): BlockStatus[] {
  return live.map((v) => {
    const snap = latest.get(v.blockId) ?? null;
    const freshness = blockFreshness(v.valueHash, snap, snap?.issueLabel ?? "");
    return { ...v, freshness, issuedText: snap && freshness.state === "changed_since" ? snap.rendered.text : null };
  });
}

/** Parsed representation of a pipe-delimited calculation or tabular block (discipline-neutral). */
export interface ParsedBlockTable {
  readonly title: string | null;
  readonly headers: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
  readonly summaryLines: readonly string[];
  readonly statusLines: ReadonlyArray<{ readonly status: "PASS" | "FAIL" | "INFO"; readonly text: string }>;
  readonly footnotes: readonly string[];
}

const TABLE_SEP = " | ";

/** Parses a pipe-delimited block (`"Col1 | Col2 | ..."` header + data rows + optional Result/PASS/FAIL/Reference lines). Returns null for plain prose blocks. */
export function parseStructuredBlockTable(rawText: string, explicitTitle?: string | null): ParsedBlockTable | null {
  const rawLines = rawText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (rawLines.length < 2) return null;

  const headerIdx = rawLines.findIndex((l) => l.includes(TABLE_SEP));
  if (headerIdx < 0 || headerIdx > 1) return null;

  const title = explicitTitle?.trim() || (headerIdx === 1 ? rawLines[0]! : null);
  const headers = rawLines[headerIdx]!.split(TABLE_SEP).map((c) => c.trim());
  if (headers.length < 2) return null;

  const rows: string[][] = [];
  const summaryLines: string[] = [];
  const statusLines: Array<{ readonly status: "PASS" | "FAIL" | "INFO"; readonly text: string }> = [];
  const footnotes: string[] = [];

  for (let i = headerIdx + 1; i < rawLines.length; i++) {
    const line = rawLines[i]!;
    if (line.includes(TABLE_SEP) && summaryLines.length === 0 && statusLines.length === 0 && footnotes.length === 0) {
      const cells = line.split(TABLE_SEP).map((c) => c.trim());
      while (cells.length < headers.length) cells.push("");
      rows.push(cells.slice(0, headers.length));
    } else if (/^Result:/i.test(line)) {
      summaryLines.push(line);
    } else if (/^PASS:/i.test(line)) {
      statusLines.push({ status: "PASS", text: line });
    } else if (/^FAIL:/i.test(line)) {
      statusLines.push({ status: "FAIL", text: line });
    } else if (/^(Reference:|Needs:|CAN'T CHECK:)/i.test(line)) {
      footnotes.push(line);
    } else {
      footnotes.push(line);
    }
  }

  if (rows.length === 0) return null;
  return { title, headers, rows, summaryLines, statusLines, footnotes };
}

function wrapTextToWidth(text: string, widthMm: number, textSizeMm: number): string[] {
  const clean = text.trim();
  if (!clean) return [""];
  const charW = textSizeMm * 0.56;
  const maxChars = Math.max(4, Math.floor(widthMm / charW));
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      if (w.length <= maxChars) {
        cur = w;
      } else {
        for (let k = 0; k < w.length; k += maxChars) lines.push(w.slice(k, k + maxChars));
      }
      continue;
    }
    if (cur.length + 1 + w.length <= maxChars) {
      cur = `${cur} ${w}`;
    } else {
      lines.push(cur);
      if (w.length <= maxChars) {
        cur = w;
      } else {
        for (let k = 0; k < w.length; k += maxChars) {
          const chunk = w.slice(k, k + maxChars);
          if (k + maxChars < w.length) lines.push(chunk);
          else cur = chunk;
        }
      }
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : [""];
}

function computeColumnWidths(table: ParsedBlockTable, totalWidthMm: number): number[] {
  const cols = table.headers.length;
  if (cols === 4) {
    // Standard 4-column calculation layout: Line / Value / Unit / Basis
    return [
      totalWidthMm * 0.44,
      totalWidthMm * 0.14,
      totalWidthMm * 0.11,
      totalWidthMm * 0.31,
    ];
  }
  const weights = table.headers.map((h, ci) => {
    const maxLen = Math.max(h.length, ...table.rows.map((r) => (r[ci] ?? "").length));
    return Math.max(6, Math.min(40, maxLen));
  });
  const sum = weights.reduce((a, b) => a + b, 0) || cols;
  return weights.map((w) => (totalWidthMm * w) / sum);
}

function looksNumericColumn(table: ParsedBlockTable, colIndex: number): boolean {
  const nonEmpty = table.rows.map((r) => (r[colIndex] ?? "").trim()).filter((v) => v.length > 0 && v !== "—");
  if (nonEmpty.length === 0) return false;
  return nonEmpty.every((v) => /^[-+]?[\d,]+(?:\.\d+)?%?$/.test(v));
}

export interface StructuredTableRenderOptions {
  /** Maximum table width in paper mm (default 175 mm). */
  readonly widthMm?: number;
  /** Base body cap height in paper mm (default 1.9 mm). */
  readonly textSizeMm?: number;
  /** Right boundary of the sheet drawing area in paper mm so tables never enter the title block. */
  readonly maxRightXMm?: number;
}

/**
 * Renders a parsed calculation/tabular block into crisp bordered, header-filled,
 * column-aligned sheet primitives (`fill`, `rect`, `line`, `text`) that fit cleanly
 * within the sheet viewport without overflowing into the title block.
 */
export function renderStructuredTablePrimitives(
  table: ParsedBlockTable,
  origin: { readonly x: number; readonly y: number },
  opts: StructuredTableRenderOptions = {},
): { readonly primitives: Primitive[]; readonly widthMm: number; readonly heightMm: number } {
  const baseTextSize = Math.max(1.5, Math.min(2.6, opts.textSizeMm ?? 1.9));
  const requestedWidth = opts.widthMm ?? 175;
  const maxAllowedWidth = opts.maxRightXMm !== undefined ? Math.max(85, opts.maxRightXMm - origin.x) : requestedWidth;
  const widthMm = Math.round(Math.min(requestedWidth, maxAllowedWidth) * 100) / 100;
  const colWidths = computeColumnWidths(table, widthMm);
  const colLefts: number[] = [];
  let accX = origin.x;
  for (const w of colWidths) {
    colLefts.push(accX);
    accX += w;
  }

  const numericCols = table.headers.map((_, i) => looksNumericColumn(table, i));
  const unitCols = table.headers.map((h) => /^unit$/i.test(h.trim()));
  const padX = 1.6;
  const padY = 1.2;
  const lineStep = baseTextSize * 1.48;
  const prims: Primitive[] = [];

  const rectFill = (x0: number, y0: number, w: number, h: number, grey: number) => {
    prims.push({
      kind: "fill",
      points: [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + h },
        { x: x0, y: y0 + h },
      ],
      grey,
    });
  };

  let curY = origin.y;

  // 1. Bold Title Banner
  if (table.title) {
    const titleSize = baseTextSize * 1.15;
    const titleH = titleSize + padY * 2.4;
    rectFill(origin.x, curY, widthMm, titleH, 0.9);
    prims.push({
      kind: "text",
      at: { x: origin.x + padX, y: curY + titleH / 2 },
      text: table.title.toUpperCase(),
      size: titleSize,
      anchor: "start",
      vAlign: "middle",
      bold: true,
    });
    curY += titleH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium" });
  }

  // 2. Column Header Row
  const headerTopY = curY;
  const headerH = baseTextSize + padY * 2.2;
  rectFill(origin.x, curY, widthMm, headerH, 0.95);
  for (let c = 0; c < table.headers.length; c++) {
    const colW = colWidths[c]!;
    const left = colLefts[c]!;
    const anchor = numericCols[c] ? "end" : unitCols[c] ? "middle" : "start";
    const tx = anchor === "end" ? left + colW - padX : anchor === "middle" ? left + colW / 2 : left + padX;
    prims.push({
      kind: "text",
      at: { x: tx, y: curY + headerH / 2 },
      text: table.headers[c]!.toUpperCase(),
      size: baseTextSize,
      anchor,
      vAlign: "middle",
      bold: true,
    });
  }
  curY += headerH;
  prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium" });

  // 3. Body Data Rows
  for (let r = 0; r < table.rows.length; r++) {
    const row = table.rows[r]!;
    const wrappedCells = row.map((cell, c) => wrapTextToWidth(cell, Math.max(8, colWidths[c]! - padX * 2), baseTextSize));
    const maxLines = Math.max(1, ...wrappedCells.map((ls) => ls.length));
    const rowH = maxLines * lineStep + padY * 1.6;
    if (r % 2 === 1) rectFill(origin.x, curY, widthMm, rowH, 0.985);
    for (let c = 0; c < table.headers.length; c++) {
      const colW = colWidths[c]!;
      const left = colLefts[c]!;
      const lines = wrappedCells[c] ?? [""];
      const anchor = numericCols[c] ? "end" : unitCols[c] ? "middle" : "start";
      const tx = anchor === "end" ? left + colW - padX : anchor === "middle" ? left + colW / 2 : left + padX;
      for (let li = 0; li < lines.length; li++) {
        const text = lines[li]!;
        if (!text) continue;
        prims.push({
          kind: "text",
          at: { x: tx, y: curY + padY + baseTextSize + li * lineStep },
          text,
          size: baseTextSize,
          anchor,
        });
      }
    }
    curY += rowH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "thin" });
  }

  // Vertical column dividers spanning header + data rows
  const gridBottomY = curY;
  for (let c = 1; c < colLefts.length; c++) {
    const xLine = colLefts[c]!;
    prims.push({ kind: "line", a: { x: xLine, y: headerTopY }, b: { x: xLine, y: gridBottomY }, pen: "thin" });
  }

  // 4. Summary & Check Status Band
  const footerTextSize = Math.max(1.45, baseTextSize * 0.9);
  const footerStep = footerTextSize * 1.45;
  for (const sLine of table.summaryLines) {
    const wrapped = wrapTextToWidth(sLine, widthMm - padX * 2, baseTextSize);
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
      });
    });
    curY += bandH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "thin" });
  }

  for (const st of table.statusLines) {
    const wrapped = wrapTextToWidth(st.text, widthMm - padX * 2, footerTextSize);
    const bandH = wrapped.length * footerStep + padY * 1.5;
    wrapped.forEach((line, li) => {
      prims.push({
        kind: "text",
        at: { x: origin.x + padX, y: curY + padY + footerTextSize + li * footerStep },
        text: line,
        size: footerTextSize,
        anchor: "start",
        bold: li === 0,
        ...(st.status === "PASS" ? { color: "#15803d" } : st.status === "FAIL" ? { color: "#b91c1c" } : {}),
      });
    });
    curY += bandH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "thin" });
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
      });
    });
    curY += notesH;
  }

  // Crisp outer border rectangle
  const heightMm = Math.round((curY - origin.y) * 100) / 100;
  prims.push({ kind: "rect", at: { x: origin.x, y: origin.y }, size: { x: widthMm, y: heightMm }, pen: "medium" });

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
  if (ordered.length === 0) return { firstBoldTitle: null, text: "" };
  const firstBoldTitle = firstParaBold && !ordered[0]!.includes(TABLE_SEP) ? ordered[0]! : null;
  const body = firstBoldTitle ? ordered.slice(1) : ordered;
  return { firstBoldTitle, text: body.join("\n") };
}

/**
 * Converts any pipe-delimited calculation/tabular `TextBlock` in a `SheetScene` into
 * real bordered, header-filled, column-aligned table primitives clamped cleanly inside
 * the sheet drawing area (never overflowing into the title block), leaving ordinary
 * text blocks untouched.
 */
export function expandStructuredTableBlocks(scene: SheetScene): SheetScene {
  const blocks = scene.textBlocks ?? [];
  if (blocks.length === 0) return scene;

  // Standard drawing-area right edge stays clear of the sheet border & title block strip (~118 mm on Arch D/E, 25 mm on small sheets).
  const titleStripMm = scene.paper.x >= 500 ? 118 : 25;
  const maxRightXMm = scene.paper.x - titleStripMm;

  const keptBlocks: TextBlock[] = [];
  const addedPrimitives: Primitive[] = [];
  let changed = false;

  for (const block of blocks) {
    const { firstBoldTitle, text } = textBlockRawLines(block);
    const parsed = parseStructuredBlockTable(text, firstBoldTitle);
    if (!parsed) {
      keptBlocks.push(block);
      continue;
    }
    const sampleEm = block.layout.lines[1]?.pieces[0]?.em ?? block.layout.lines[0]?.pieces[0]?.em ?? 2.65;
    const baseSize = Math.round(sampleEm * 0.718 * 100) / 100;
    const targetWidth = Math.max(135, Math.min(200, block.layout.width > 0 ? block.layout.width : 175));
    const rendered = renderStructuredTablePrimitives(parsed, block.origin, {
      widthMm: targetWidth,
      textSizeMm: baseSize,
      maxRightXMm,
    });
    addedPrimitives.push(...rendered.primitives);
    changed = true;
  }

  if (!changed) return scene;
  return {
    ...scene,
    primitives: [...scene.primitives, ...addedPrimitives],
    textBlocks: keptBlocks,
  };
}
