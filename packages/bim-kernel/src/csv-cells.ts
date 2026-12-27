// SPDX-License-Identifier: Apache-2.0

/** Cells of a CSV text, quotes and doubled quotes as RFC 4180 has them; or the row an open quote starts on. */
export function csvCells(text: string): string[][] | number {
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  let from = 1;
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const endCell = () => { rows[rows.length - 1]?.push(cell); cell = ""; };
  for (let i = 0; i < src.length; i++) {
    const ch = src.charAt(i);
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src.charAt(i + 1) === '"') { cell += ch; i++; } else quoted = false;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ""; from = rows.length; } else if (ch === ",") endCell();
    else if (ch === "\n") { endCell(); rows.push([]); } else cell += ch;
  }
  if (quoted) return from;
  if (cell || rows[rows.length - 1]?.length) endCell(); else rows.pop();
  return rows;
}

// Some spreadsheets skip leading whitespace before interpreting formulas.
// Preserve a literal apostrophe before such text when writing a round trip.
const guarded = /^(?:[\t\r\n]|'*\s*[=+@-])/;

export function csvLine(cells: readonly string[], opts?: { readonly quoteAll?: boolean }): string {
  return cells.map((text) => {
    const cell = guarded.test(text) ? "'" + text : text;
    return opts?.quoteAll || /[",\n\r]|^\s|\s$/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell;
  }).join(",");
}

/** Read a trimmed table value, removing one spreadsheet guard if present. */
export function csvPlain(cell: string): string {
  const trimmed = cell.trim();
  return trimmed.startsWith("'") && guarded.test(trimmed.slice(1)) ? trimmed.slice(1).trim() : trimmed;
}

/** A table's columns that hold anything, in `columns` order, as CSV text. */
export function csvTable(columns: readonly string[], rows: readonly Readonly<Record<string, string | undefined>>[]): string {
  const used = columns.filter((c) => rows.some((r) => r[c]));
  return `${[used, ...rows.map((r) => used.map((c) => r[c] ?? ""))].map((row) => csvLine(row)).join("\n")}\n`;
}
