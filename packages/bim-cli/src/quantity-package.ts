import { createHash } from "node:crypto";
import {
  buildSheetSceneFor, canonicalJson, elementsOfKind, modelSetupOf, resolveModelSetup, scheduleV2Paper, sheetViewportOverhangs,
  sheetViewports, takeoffWithContributors, type ModelState,
} from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, withPackSet } from "@permitzip/bim-kernel/packs";
import { modelPrintOptions, renderSheetPdf } from "@permitzip/bim-sheets";
import { artifactZip, staticWorkbook } from "./workbook";

export class QuantityPackageError extends Error {}

const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const asJson = (data: unknown) => new TextEncoder().encode(canonicalJson(data) + "\n");

/**
 * An estimating handoff, not issuance. The normal sheet and schedule paths
 * read one saved model. The printed rows define workbook scope; the native
 * takeoff engine supplies exact values before display rounding.
 */
interface QuantityPackageOptions {
  readonly sheet: string;
  readonly viewId: string;
  readonly revision: number;
  readonly snapshotSha256?: string;
}

function prepareQuantityPackage(model: ModelState, options: QuantityPackageOptions) {
  if (model.revision !== options.revision) {
    throw new QuantityPackageError(`The saved model is revision ${model.revision}, not requested revision ${options.revision}.`);
  }
  const snapshotSha256 = digest(canonicalJson(model));
  if (options.snapshotSha256 !== undefined && snapshotSha256 !== options.snapshotSha256) {
    throw new QuantityPackageError("The saved model contents do not match the requested snapshot hash.");
  }
  const sheets = elementsOfKind(model.elements, "sheet").filter((sheet) => !sheet.deleted);
  const match = sheets.find((sheet) => sheet.id === options.sheet);
  const numbered = match ? [match] : sheets.filter((sheet) => sheet.number === options.sheet);
  const sheet = numbered[0];
  if (!sheet || numbered.length !== 1) throw new QuantityPackageError("Name exactly one saved sheet by id or unique number.");
  const placed = sheetViewports(model, sheet).filter(({ view }) => view.id === options.viewId);
  const selected = placed[0];
  if (!selected || placed.length !== 1 || selected.view.viewType !== "schedule") {
    throw new QuantityPackageError("Name a schedule view placed exactly once on the selected sheet.");
  }
  const { view, viewport } = selected;
  const def = view.props?.scheduleV2;
  if (view.props?.schedule || view.props?.formSchedule || def?.presentation.kind !== "list" ||
      def.source.kind !== "classes" || def.source.scope?.links ||
      !def.columns.some((column) => column.kind === "field" && column.path.startsWith("qto.") && column.total)) {
    throw new QuantityPackageError("The selected view must be a native class list takeoff with a totalled quantity column and no linked models.");
  }
  const paper = scheduleV2Paper(model, def);
  if (paper.kind !== "list") throw new QuantityPackageError("The selected schedule is not a printable list.");
  const table = paper.table.evaluated;
  const members = new Set(table.elementIds.flatMap((ids, i) => (table.rowStyles?.[i] ?? "item") === "item" ? ids : []));
  const printedKeys = new Set(table.columnKeys?.filter((key): key is string => key !== null && key.startsWith("qto.")));
  if (members.size === 0) throw new QuantityPackageError("No measured rows are printable in that schedule.");
  if (sheetViewportOverhangs(model, sheet.id).some((item) => item.viewportId === viewport.id)) {
    throw new QuantityPackageError("The takeoff schedule runs off the drawing area. Fit it on the sheet before exporting.");
  }
  const counted = new Set<string>();
  const excluded = new Set<string>();
  const omittedMeasures = new Set<string>();
  const lines = takeoffWithContributors(model.elements).flatMap((line) => {
    const contributors = line.contributors.filter(({ elementId }) => {
      if (members.has(elementId)) return true;
      excluded.add(elementId);
      return false;
    });
    if (contributors.length === 0) return [];
    if (!printedKeys.has(line.measure.key)) {
      omittedMeasures.add(line.measure.key);
      return [];
    }
    contributors.forEach(({ elementId }) => counted.add(elementId));
    const value = contributors.reduce((sum, item) => sum + item.value, 0);
    return [{
      label: line.group.label, group: line.group.key, size: line.sizeGroup ?? "", stageId: line.stageId ?? "", typeId: line.typeId ?? "",
      measure: line.measure.key, kind: line.measure.kind, unit: line.measure.unit, basis: line.measure.from, value, contributors,
    }];
  });
  if (counted.size === 0) throw new QuantityPackageError("The selected schedule rows are not backed by native takeoff measurements.");
  const identity = { modelId: model.modelId, revision: model.revision, snapshotSha256 };
  const scope = {
    sheetId: sheet.id, sheetNumber: sheet.number, viewId: view.id, viewportId: viewport.id,
    measuredElementIds: [...counted].sort(), scheduledButUnmeasuredIds: [...members].filter((id) => !counted.has(id)).sort(),
    measuredElementsOutsideSchedule: excluded.size,
    measuresNotPrinted: [...omittedMeasures].sort(),
    referenceMeasurementsExcluded: elementsOfKind(model.elements, "drawing_underlay")
      .reduce((n, item) => n + (item.referenceMeasurements?.length ?? 0), 0),
    excludes: ["Non-model reference measurements", "Procurement-only entries and pricing", "Native measurements outside the selected schedule"],
    drawingScope: "Whole selected sheet, including any other placed views. Workbook scope is not a drawing visibility filter.",
  };
  const scene = buildSheetSceneFor(model, sheet.id, { projectName: model.modelId, projectNumber: "", firmName: "" });
  if (scene.images?.length) throw new QuantityPackageError("The sheet needs host-supplied image bytes. Print on that host instead of exporting an incomplete drawing.");
  return { identity, scope, lines, table, scene, sheet, view, print: modelPrintOptions(model) };
}

export async function makeQuantityPackage(model: ModelState, options: QuantityPackageOptions) {
  const resolved = resolveModelSetup(modelSetupOf(model), installedFirstPartyPacks());
  if (resolved.missing.length || resolved.firmProblems.length) {
    throw new QuantityPackageError("The saved model needs add-ons or setup this CLI cannot load. Export from a host that can open the same setup.");
  }
  const { identity, scope, lines, table, scene, sheet, view, print } = withPackSet(resolved.set, () => prepareQuantityPackage(model, options));
  const { bytes: pdf } = await renderSheetPdf(scene, {
    title: `${sheet.number} ${sheet.title}`, modelRevision: model.revision, snapshotSha256: identity.snapshotSha256, renderer: "mutiny quantity package",
  }, undefined, null, print);
  const workbook = staticWorkbook([
    { name: "Snapshot", cells: [
      ["Model", identity.modelId], ["Revision", identity.revision], ["Snapshot SHA-256", identity.snapshotSha256],
      ["Sheet", scope.sheetNumber], ["Schedule view", scope.viewId], ["Measured elements", scope.measuredElementIds.length],
      ["Measured elements outside schedule", scope.measuredElementsOutsideSchedule],
      ["Reference measurements excluded", scope.referenceMeasurementsExcluded],
      ["Drawing scope", scope.drawingScope], ...scope.excludes.map((note) => ["Excluded", note]),
    ] },
    { name: "As printed", cells: [table.headings, ...table.rows] },
    { name: "Native quantities", cells: [
      ["Line", "Group", "Group key", "Size", "Stage", "Type", "Measure", "Kind", "Unit", "Value", "Measured from"],
      ...lines.map((line, i) => [i + 1, line.label, line.group, line.size, line.stageId, line.typeId, line.measure, line.kind, line.unit, line.value, line.basis]),
    ] },
    { name: "Contributors", cells: [
      ["Line", "Model element ID", "Unit", "Value"],
      ...lines.flatMap((line, i) => line.contributors.map(({ elementId, value }) => [i + 1, elementId, line.unit, value])),
    ] },
  ]);
  const report = asJson({
    schema: "mutiny.quantity-package-report/1", identity, scope, lines,
    printedSchedule: { heading: table.title, cells: [table.headings, ...table.rows] },
  });
  const outputs = { "quantities.xlsx": workbook, "drawing.pdf": pdf, "report.json": report };
  const receipt = {
    schema: "mutiny.quantity-package-receipt/1", identity,
    scope: { sheet: sheet.number, view: view.id, measuredElements: scope.measuredElementIds.length },
    outputs: Object.entries(outputs).map(([name, bytes]) => ({ name, length: bytes.byteLength, sha256: digest(bytes) })),
  };
  return { bytes: artifactZip({ ...outputs, "receipt.json": asJson(receipt) }), receipt };
}
