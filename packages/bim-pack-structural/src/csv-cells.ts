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

/** One line of a CSV text, a cell quoted where it needs to be. A leading = + - or @ gets an apostrophe, so a spreadsheet reads it as text and not as a formula. */
export const csvLine = (cells: readonly string[]): string => cells.map((t) => (/^[=+\-@\t\r]/.test(t) ? `'${t}` : t)).map((c) => (/[",\n\r]|^\s|\s$/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",");
/** A cell as it was before csvLine guarded it. */
export const csvPlain = (cell: string): string => cell.trim().replace(/^'(?=[=+\-@])/, "");

/** A table's columns that hold anything, in `columns` order, as CSV text. */
export function csvTable(columns: readonly string[], rows: readonly Readonly<Record<string, string | undefined>>[]): string {
  const used = columns.filter((c) => rows.some((r) => r[c]));
  return `${[used, ...rows.map((r) => used.map((c) => r[c] ?? ""))].map(csvLine).join("\n")}\n`;
}
