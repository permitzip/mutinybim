// SPDX-License-Identifier: Apache-2.0
import { drawingCaps, isLiteralScheduleCell, formScheduleSupport as forms, type FormScheduleDef, type ModelState } from "@permitzip/bim-kernel";
import { activePackSet, type PackReadDef } from "@permitzip/bim-kernel/packs";
import { z } from "zod";
import { printed, requireColumns, wetSubjects, widestDigest, widestRevision } from "./fp-balanced";
import { formUnits } from "./fp-form-units";
import { complete, snapshotDigestOf, snapshotDigestSchema, snapshotRequest, studyAt } from "./fp-schedule";

const selection = z.strictObject({
  systemIds: z.array(z.string().min(1)).min(1).max(200),
  snapshotDigest: snapshotDigestSchema.optional(),
});

/** Each system solved alone on the one snapshot. A system that refuses keeps its row and says why. */
function studyEach(model: ModelState, systemIds: readonly string[], snapshotDigest: string) {
  return systemIds.map(systemId => {
    try {
      return { systemId, report: studyAt(model, systemId, snapshotDigest) };
    } catch (error) {
      return { systemId, refused: error instanceof Error ? error.message : "Invalid hydraulic data" };
    }
  });
}

/**
 * Several wet systems from one complete model, digested once. The systems are
 * never added together: nothing here knows whether they share a supply.
 */
export function reviewWetSystems(model: ModelState, input: unknown, scope: Parameters<PackReadDef["run"]>[2]) {
  if (!complete(model, scope)) return { refused: "INCOMPLETE_SCOPE Complete FP scope required" };
  try {
    const parsed = selection.safeParse(snapshotRequest(input));
    if (!parsed.success) return { refused: "Invalid wet system selection" };
    const { systemIds, snapshotDigest: expected } = parsed.data;
    if (new Set(systemIds).size !== systemIds.length) return { refused: "DUPLICATE_SYSTEM Select each system once" };
    const snapshotDigest = snapshotDigestOf(model, expected);
    if (expected !== undefined && expected !== snapshotDigest) return { refused: "STALE_SNAPSHOT Reconfirm the complete model" };
    return { modelId: model.modelId, revision: model.revision, snapshotDigest, rows: studyEach(model, systemIds, snapshotDigest) };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : "Invalid wet system selection" };
  }
}

export const FP_WET_SYSTEMS = {
  id: "fire_protection.wet_systems",
  label: "Study several wet sprinkler systems on one complete model. Pass systemIds, each once, and optionally the snapshotDigest of an earlier answer to refuse a model that has changed. Returns one snapshot digest and a row per system in the order given: its own full study, or refused with the reason. No combined pressure, flow or supply, and no assumption that systems share one. No compliance assessment.",
  run: reviewWetSystems,
} satisfies PackReadDef;

/** Every wet system on this snapshot, solved once however many templates, sizings and paintings ask. */
function liveSystems(model: ModelState) {
  const seen = activePackSet().memo("fire_protection#wetSystems", () => new WeakMap<ModelState, ReturnType<typeof solveSystems>>());
  let known = seen.get(model);
  if (!known) seen.set(model, known = solveSystems(model));
  return known;
}

function solveSystems(model: ModelState) {
  const systemIds = wetSubjects(model).map(s => s.id).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  if (!systemIds.length) return { snapshotDigest: null, rows: [] };
  const snapshotDigest = snapshotDigestOf(model);
  return { snapshotDigest, rows: studyEach(model, systemIds, snapshotDigest) };
}

/** A single printable ASCII line that remains literal on every host. */
const printsAsWritten = (text: string) => /^[\x20-\x7e]+$/.test(text) && isLiteralScheduleCell(text);

/** IDs a drawing can print, and tell apart from every other one in the list. */
function printableIds(ids: readonly string[]): ReadonlySet<string> {
  const drawn = new Map<string, number>();
  for (const id of ids) drawn.set(drawingCaps(id), (drawn.get(drawingCaps(id)) ?? 0) + 1);
  return new Set(ids.filter(id => !id.includes(" ") && printsAsWritten(id) && drawn.get(drawingCaps(id)) === 1));
}

/** One printed row. A system whose own answer can't be printed becomes a refused row, not a blank sheet. */
function systemLine({ systemId, report, refused }: ReturnType<typeof studyEach>[number], row: number, printable: boolean, u: ReturnType<typeof formUnits>): Record<string, string> {
  // A printable ID has no space, so a row number can't be taken for one.
  const blank = (reason: string) => ({ system: printable ? systemId : "Row " + row, outlets: "-", governs: "-", entry: "-", flow: "-", margin: "-",
    result: printsAsWritten(reason) ? reason : "REFUSED. Read plumbing.wetSystems for the reason." });
  if (!printable) return blank("SYSTEM_ID Use a distinct, printable ASCII ID that isn't a link. plumbing.wetSystems still answers.");
  if (!report) return blank(refused);
  try {
    const outlets = printableIds(report.audit.outlets.map(h => h.id));
    const heads = report.audit.criticalPaths.map(p => p.headId), governs = heads.join(", ");
    if (!heads.every(id => outlets.has(id)) || !printsAsWritten(governs))
      return blank("OUTLET_ID Use a distinct, printable ASCII ID that isn't a link for the governing sprinkler. plumbing.wetSystems still answers.");
    const curve = report.audit.supplyCurve;
    const result = curve
      ? `Q^${curve.exponent} ${curve.status === "above_range" ? "above" : "within"} ${printed(u.q(curve.residualGpm), 3)} ${u.flow} test`
      : "Solved";
    return { system: systemId, outlets: String(report.audit.outlets.length), governs,
      entry: printed(u.p(report.entryPsi), 3), flow: printed(u.q(report.totalGpm), 3),
      margin: !curve ? "No supply" : curve.marginPsi === null ? "Unknown" : printed(u.p(curve.marginPsi), 3), result };
  } catch (error) {
    return blank(error instanceof Error ? error.message : "Value outside display range");
  }
}

/** Which saved model the rows read. Any edit to the model changes it, so it isn't the sheet's own content. */
const receiptText = (revision: string, digest: string) => "Model rev " + revision + ". Snapshot " + digest + ". Study only.";

const title = "WET SYSTEMS / EACH SOLVED ALONE / SYNTHETIC STUDY";

export const FP_SYSTEMS_FORM: FormScheduleDef = {
  requiresWholeModel: true,
  kind: "fire_protection.wet_systems", label: "FP wet systems",
  template: {
    name: "FP wet systems", title,
    header: { fields: [], columns: 1 },
    notes: [],
    body: { layout: "rows", columns: [
      { heading: "System", value: "{system}" }, { heading: "Outlets", value: "{outlets}" },
      { heading: "Governs", value: "{governs}" }, { heading: "Entry psi", value: "{entry}" },
      { heading: "Flow gpm", value: "{flow}" }, { heading: "Supply margin psi", value: "{margin}" },
      { heading: "Result", value: "{result}" },
    ] },
  },
  evaluate(model, def) {
    try {
      if (!forms.completeModel(model)) throw Error("INCOMPLETE_SCOPE Complete model and connections required");
      const u = formUnits(model);
      requireColumns(def, FP_SYSTEMS_FORM.template?.body.columns.map(c => c.value) ?? []);
      const paper = u.columns(def, FP_SYSTEMS_FORM);
      const { snapshotDigest, rows } = liveSystems(model);
      const printable = printableIds(rows.map(r => r.systemId));
      const lines = rows.map((row, index) => {
        const values = systemLine(row, index + 1, printable.has(row.systemId), u);
        return { ids: [row.systemId], value: (path: string) => values[path] ?? "" };
      });
      const notes = [...paper.template.notes,
        { mark: "A", text: "Each system is solved alone at its own entry. Rows are never added, and no shared supply is assumed." }];
      const provenance: Record<number, string> = {};
      if (snapshotDigest) {
        const prefix = snapshotDigest.slice(0, 23);
        provenance[notes.length] = "[D] " + receiptText(widestRevision, widestDigest(prefix));
        notes.push({ mark: "D", text: receiptText(String(model.revision), prefix) });
      }
      return forms.fitSingleLineList({ ...forms.listForm(model, { ...paper, template: { ...paper.template, notes } }, lines), provenance }, paper);
    } catch (err) {
      return forms.empty(def, title, err instanceof Error ? err.message : "Invalid wet systems");
    }
  },
};
