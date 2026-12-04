import type { Command } from "@permitzip/bim-kernel";
import { reviewStyledGantt, type StyledGanttEvidence, type StyledGanttLayout } from "@permitzip/bim-kernel/schedules";

// Small, wholly synthetic example from bim-cli/__tests__/fixtures/styled-gantt-program.xlsx.
const layout: StyledGanttLayout = { sheet: "Monthly", range: "B5:E5", labelColumn: "A", dateRow: 2, period: "month", legend: [{ rgb: "1D66B1", label: "Commissioning" }] };
const unfilled = { kind: "unfilled" } as const;
const marked = { value: { kind: "blank" }, fill: { kind: "solid", rgb: "1D66B1", argb: "001D66B1", style: 2 } } as const;
const header = (raw: string) => ({ value: { kind: "number", raw } as const, fill: unfilled });
const cells: StyledGanttEvidence = {
  format: "mutiny-styled-gantt-cells-v1",
  workbookSha256: "sha256:d74bcc70c6d02e1da0dce27aacb6e1183420ff62440638453150290d8617ee6b",
  byteLength: 5523,
  sheet: "Monthly",
  sheetPart: "xl/worksheets/sheet1.xml",
  dateSystem: "1900",
  scope: { range: "B5:E5", labelColumn: 1, dateRow: 2 },
  cells: {
    B2: header("46023"), C2: header("46054"), D2: header("46082"), E2: header("46113"),
    A5: { value: { kind: "text", raw: "Equipment commissioning" }, fill: unfilled },
    B5: marked, C5: marked, D5: { value: { kind: "blank" }, fill: unfilled }, E5: marked,
  },
};

export function styledGanttShowcaseCommands(): readonly Command[] {
  const report = reviewStyledGantt(cells, layout);
  const row = report.rows[0]!;
  const paragraph = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  const sheetId = "sheet-g701-styled-gantt";
  return [
    { type: "create_sheet", sheetId, number: "G-701", name: "PLANNED SCHEDULE EVIDENCE", discipline: "general", group: "Coordination", sortOrder: 701 },
    { type: "create_text_note", itemId: "note-g701-styled-gantt", ownerId: sheetId, at: { x: 90, y: 120 }, width: 380, textSize: 4,
      paragraphs: [
        paragraph("WORKBOOK REVIEW  /  PLANNED BAR EVIDENCE", true),
        paragraph(`Synthetic source: ${report.workbook.sheet} ${report.workbook.scope.range} | ${row.label ?? "Unnamed row"}`),
        paragraph(`Exact workbook ${report.workbook.workbookSha256}`),
        paragraph("Legend #1D66B1 = Commissioning; end dates are exclusive."),
        ...row.bands.map((band) => paragraph(`${band.label}: ${band.start} to ${band.endExclusive}   (${band.sourceCells.join(", ")})`)),
        ...row.periods.flatMap((cell) => cell.confidence === "unknown" ? [paragraph(`${cell.cell}: unknown (${cell.reason})`)] : []),
        paragraph("Read-only demonstration. Blank does not mean no work. No completion inferred.", true),
      ] },
  ];
}
