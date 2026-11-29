import type { TextBlock } from "../annotation/text-note";
import type { Primitive, SheetItemBox, SheetScene } from "./sheet";

/**
 * Shared discipline-neutral structured table expansion for pipe-delimited
 * calculation and tabular field blocks. Used directly by `buildSheetSceneFor`
 * so the browser SVG canvas and vector PDF export draw identical bordered,
 * header-filled, column-aligned tables without raw delimiter strings.
 */

/** Parsed representation of a pipe-delimited calculation or tabular block (discipline-neutral). */
export interface ParsedBlockTable {
  readonly title: string | null;
  readonly headers: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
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
  if (headerIdx < 0 || headerIdx > 1) return null;

  const title = explicitTitle?.trim() || (headerIdx === 1 ? rawLines[0]! : null);
  const headers = splitRowCells(rawLines[headerIdx]!);
  if (headers.length < 2 || headers.every((h) => h.length === 0)) return null;

  const rows: string[][] = [];
  const summaryLines: string[] = [];
  const statusLines: Array<{ readonly status: "PASS" | "FAIL" | "INFO"; readonly text: string }> = [];
  const footnotes: string[] = [];

  for (let i = headerIdx + 1; i < rawLines.length; i++) {
    const line = rawLines[i]!;
    if (hasDelimiter(line) && summaryLines.length === 0 && statusLines.length === 0 && footnotes.length === 0) {
      const cells = splitRowCells(line);
      while (cells.length < headers.length) cells.push("");
      rows.push(cells.slice(0, headers.length));
    } else if (/^Result:/i.test(line)) {
      summaryLines.push(line);
    } else if (/^PASS:/i.test(line)) {
      statusLines.push({ status: "PASS", text: line });
    } else if (/^FAIL:/i.test(line)) {
      statusLines.push({ status: "FAIL", text: line });
    } else if (/^CAN'T CHECK:/i.test(line)) {
      statusLines.push({ status: "INFO", text: line });
    } else if (/^(Reference:|Needs:)/i.test(line)) {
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
      totalWidthMm * 0.42,
      totalWidthMm * 0.14,
      totalWidthMm * 0.10,
      totalWidthMm * 0.34,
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
  /** Right boundary of the sheet drawing area in paper mm so tables never collide with adjacent viewports or the title block. */
  readonly maxRightXMm?: number;
  /** Optional owning item id attached to emitted primitives for selection and live dragging. */
  readonly itemId?: string;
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
  const owner = opts.itemId ? { noteId: opts.itemId } : {};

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
      ...owner,
    });
  };

  // Opaque white card backing so structured tables always read crisply on top of paper.
  const startFillIdx = prims.length;
  prims.push({
    kind: "fill",
    points: [
      { x: origin.x, y: origin.y },
      { x: origin.x + widthMm, y: origin.y },
      { x: origin.x + widthMm, y: origin.y + 10 },
      { x: origin.x, y: origin.y + 10 },
    ],
    grey: 1,
    ...owner,
  });

  let curY = origin.y;

  // 1. Bold Title Banner
  if (table.title) {
    const titleSize = baseTextSize * 1.12;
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
      ...owner,
    });
    curY += titleH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });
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
      ...owner,
    });
  }
  curY += headerH;
  prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });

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
          ...owner,
        });
      }
    }
    curY += rowH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "thin", ...owner });
  }

  // Vertical column dividers spanning header + data rows
  const gridBottomY = curY;
  for (let c = 1; c < colLefts.length; c++) {
    const xLine = colLefts[c]!;
    prims.push({ kind: "line", a: { x: xLine, y: headerTopY }, b: { x: xLine, y: gridBottomY }, pen: "thin", ...owner });
  }

  // 4. Summary & Check Status Bands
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
        ...owner,
      });
    });
    curY += bandH;
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "thin", ...owner });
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
  prims.push({ kind: "rect", at: { x: origin.x, y: origin.y }, size: { x: widthMm, y: heightMm }, pen: "medium", ...owner });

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
  const firstBoldTitle = firstParaBold && !hasDelimiter(ordered[0]!) ? ordered[0]! : null;
  const body = firstBoldTitle ? ordered.slice(1) : ordered;
  return { firstBoldTitle, text: body.join("\n") };
}

export interface ExpandStructuredTableOptions {
  /** Optional sheet obstacles (placed viewports and schedules) to clamp table right edges clear of. */
  readonly obstacles?: readonly SheetObstacleRect[];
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
  const titleStripMm = scene.paper.x >= 500 ? 118 : 25;
  const sheetMaxRightX = scene.paper.x - titleStripMm;
  const obstacles = opts.obstacles ?? [];

  const keptBlocks: TextBlock[] = [];
  const addedPrimitives: Primitive[] = [];
  const nextBounds: Record<string, SheetItemBox> = { ...(scene.itemBounds ?? {}) };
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

    // Clamp right edge clear of any adjacent viewport/schedule sitting to the right on the same vertical band.
    let maxRightXMm = sheetMaxRightX;
    for (const obs of obstacles) {
      if (obs.minX > block.origin.x + 85 && obs.minY < block.origin.y + 180 && obs.maxY > block.origin.y - 5) {
        maxRightXMm = Math.min(maxRightXMm, obs.minX - 6);
      }
    }

    const rendered = renderStructuredTablePrimitives(parsed, block.origin, {
      widthMm: targetWidth,
      textSizeMm: baseSize,
      maxRightXMm,
      itemId: block.itemId,
    });
    addedPrimitives.push(...rendered.primitives);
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
