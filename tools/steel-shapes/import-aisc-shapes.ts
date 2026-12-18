/**
 * Imports the AISC Shapes Database workbook into a MutinyBIM steel catalogue
 * file, on this computer, with a summary and no silent skips.
 *
 *   node --import tsx tools/steel-shapes/import-aisc-shapes.ts <workbook.xlsx> [--out <catalogue.json>] [--attest "<note>"] [--report <summary.json>]
 *
 * The output defaults to `.steel-catalogue/aisc-shapes.json`, which is
 * git-ignored. Load it with `loadSteelCatalogue(JSON.parse(readFileSync(path, "utf8")))`.
 * The importer never marks values verified; pass `--attest` with the note of
 * the person who checked them against the printed reference.
 *
 * Exit status: 0 when the file was written, 1 when any row was refused (no
 * file is written), 2 on a usage error.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { importSteelShapes } from "../../packages/bim-pack-structural/src/steel-catalogue/import";
import { readWorkbook, sheetToTable, type WorkbookSheet } from "./xlsx-table";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const workbook = process.argv[2];
if (!workbook || workbook.startsWith("--")) {
  console.error("usage: import-aisc-shapes.ts <workbook.xlsx> [--out file.json] [--attest note] [--report summary.json]");
  process.exit(2);
}
const out = arg("--out") ?? ".steel-catalogue/aisc-shapes.json";

const sheets = readWorkbook(workbook);
const readme: WorkbookSheet | undefined = sheets.find((s) => /readme/i.test(s.name));
const data = sheets.find((s) => /database/i.test(s.name));
if (!data) {
  console.error(`No "Database" sheet in ${workbook}; found: ${sheets.map((s) => s.name).join(", ")}.`);
  process.exit(2);
}
const readmeText = (readme?.rows ?? []).map((r) => r.cells.filter((c) => c !== undefined).join(" ")).join("\n");
const release = /Database\s+(v[\d.]+)/i.exec(data.name)?.[1] ?? /\b(v\d+\.\d+)\b/i.exec(readmeText)?.[1] ?? "unknown";
const consistent = /consistent with[^.]*?(\d+(?:th|st|nd|rd) Edition[^.]*)/i.exec(readmeText)?.[1]?.trim();
const dated = /\(([A-Z][a-z]+ \d{4})\)/.exec(readmeText)?.[1];

const result = importSteelShapes(sheetToTable(data), {
  source: { publication: "AISC Shapes Database", release, ...(consistent ? { consistentWith: `AISC Steel Construction Manual, ${consistent}` } : {}), ...(dated ? { releaseDate: dated } : {}) },
  attest: arg("--attest"),
});

const report = arg("--report");
if (report) {
  mkdirSync(dirname(report), { recursive: true });
  writeFileSync(report, `${JSON.stringify({ summary: result.summary, problems: result.problems }, null, 2)}\n`);
}
const s = result.summary;
console.log(`${s.recordCount} shapes (${s.blankRows} blank rows ignored): ${Object.entries(s.byFamily).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`designations: ${s.uniqueManualDesignations} manual, ${s.uniqueEdiDesignations} EDI, ${s.uniqueMetricDesignations} metric; ${s.ambiguousAliases.length} ambiguous alias(es)`);
console.log(`cells: ${s.numericCells} numeric, ${s.notApplicableCells} not applicable; metric vs customary: ${s.metricAgainstCustomary.compared} compared, ${s.metricAgainstCustomary.outsideRounding} outside rounding`);
for (const p of result.problems.slice(0, 40)) console.error(`${p.severity} ${p.code}${p.row ? ` row ${p.row}` : ""}${p.designation ? ` ${p.designation}` : ""}: ${p.message}`);
if (result.problems.length > 40) console.error(`… and ${result.problems.length - 40} more (use --report).`);
if (!result.file) {
  console.error(`Refused: ${s.errors} error(s); nothing written.`);
  process.exit(1);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(result.file)}\n`);
console.log(`wrote ${out} (${result.file.verification.state})`);
