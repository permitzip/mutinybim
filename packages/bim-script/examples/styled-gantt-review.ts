/**
 * Review planned dates from a small synthetic workbook. The example can preview
 * a sample notes sheet, never an update to planned dates. Set `preview_sample_sheet`
 * to false for just the report. For your own file, run `mutiny schedule gantt program.xlsx
 * --layout layout.json --evidence cells.json` locally first. Replace the
 * two sample values below with those JSON objects. Use the CLI report itself
 * for data too large to include in a script source.
 */
import { defineScript, documents, drafting, units } from "@permitzip/bim-script";

const sampleLayout = { sheet: "Monthly", range: "B5:E5", labelColumn: "A", dateRow: 2, period: "month", legend: [{ rgb: "1D66B1", label: "Commissioning" }] };
const unfilled = { kind: "unfilled" };
const selected = { kind: "solid", rgb: "1D66B1", argb: "001D66B1", style: 2 };
const period = (raw: string) => ({ value: { kind: "number", raw }, fill: unfilled });
const sampleCells = {
  format: "mutiny-styled-gantt-cells-v1",
  workbookSha256: "sha256:d74bcc70c6d02e1da0dce27aacb6e1183420ff62440638453150290d8617ee6b",
  byteLength: 5523,
  sheet: "Monthly",
  sheetPart: "xl/worksheets/sheet1.xml",
  dateSystem: "1900",
  scope: { range: "B5:E5", labelColumn: 1, dateRow: 2 },
  cells: {
    B2: period("46023"), C2: period("46054"), D2: period("46082"), E2: period("46113"),
    A5: { value: { kind: "text", raw: "Equipment commissioning" }, fill: unfilled },
    B5: { value: { kind: "blank" }, fill: selected }, C5: { value: { kind: "blank" }, fill: selected },
    D5: { value: { kind: "blank" }, fill: unfilled }, E5: { value: { kind: "blank" }, fill: selected },
  },
};

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet", "drawing_item"] },
  parameters: { preview_sample_sheet: { type: "boolean", label: "Preview synthetic schedule notes sheet", default: true } },
  run(ctx, input) {
    const report = documents.reviewStyledGantt(sampleCells, sampleLayout);
    // Keep tool output readable even when the supplied sheet has many rows.
    const rows = report.rows.slice(0, 3).map((row) => ({ row: row.row, label: row.label, labelCell: row.labelCell,
      bandCount: row.bands.length, bands: row.bands.slice(0, 6),
      unknown: row.periods.filter((cell) => cell.confidence === "unknown").length,
      unknownExamples: row.periods.filter((cell) => cell.confidence === "unknown").slice(0, 6) }));
    ctx.report("Planned XLSX schedule (read only)", { workbook: report.workbook, rowCount: report.rows.length, rows });
    if (!input.preview_sample_sheet) return;
    ctx.note({ publicNote: "Add a synthetic workbook evidence example to illustrate planned intervals and unknown dates. No model schedule is changed." });
    ctx.label("Preview synthetic workbook evidence notes, no schedule changes");
    const sheet = documents.sheet(ctx, { number: "G-702", name: "Synthetic planned schedule review" });
    drafting.note(ctx, { view: sheet, at: { x: units.mm(90), y: units.mm(120) }, width: units.mm(380), textHeight: units.mm(4),
      text: ["SYNTHETIC WORKBOOK EVIDENCE — PLANNED ONLY", `Source: ${report.workbook.sheet} ${report.workbook.scope.range}`,
        ...rows.flatMap((row) => row.bands.map((band) => `${band.label}: ${band.start} to ${band.endExclusive} (${band.sourceCells.join(", ")}; end excluded)`)),
        ...rows.flatMap((row) => row.unknownExamples.map((cell) => `${cell.cell}: unknown`))].join("\n") });
  },
});
