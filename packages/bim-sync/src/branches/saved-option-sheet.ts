import { parseBranchModelId, type SavedVersion } from "@permitzip/bim-kernel";
import type { SyncClient } from "../client";

type Reader = Pick<SyncClient, "confirmedModel" | "request">;
type Pin = Pick<SavedVersion, "versionId" | "revision">;

export interface SavedOptionSheetSpec {
  readonly modelId: string;
  /** Original named native option, on this exact branch. */
  readonly option: Pin;
  /** Named version that captured the editable documentation. */
  readonly documented: Pin;
  readonly sheetId: string;
  readonly views: readonly { readonly viewId: string; readonly viewportId: string }[];
}

const no = (reason: string) => ({ state: "not_available" as const, reason });
const text = (value: string) => typeof value === "string" && value.trim().length > 0 && value.length <= 160;
const supported = new Set(["floor_plan", "elevation", "three_d", "schedule"]);
const owns = (object: object, key: string) => Object.hasOwn(object, key);

/** Read exact named native branch history, never substitute current paper or model geometry. */
export async function readSavedOptionSheet(reader: Reader, spec: SavedOptionSheetSpec) {
  const { modelId, option, documented, views, sheetId } = spec;
  const ids = [sheetId, ...views.flatMap(({ viewId, viewportId }) => [viewId, viewportId])];
  const same = () => reader.confirmedModel()?.modelId === modelId;
  if (!parseBranchModelId(modelId) || !same() || views.length === 0 || views.length > 4 || new Set(ids).size !== ids.length || !ids.every(text) ||
    !text(option.versionId) || !text(documented.versionId) || !Number.isSafeInteger(option.revision) || option.revision < 0 ||
    !Number.isSafeInteger(documented.revision) || documented.revision <= option.revision) {
    return no("Select one exact native option branch, two ordered saved versions, and one sheet with up to four placements.");
  }
  try {
    const versions = await reader.request({ type: "version_list" });
    if (!same() || versions.type !== "versions" || documented.revision > versions.head ||
      ![option, documented].every((pin) => versions.versions.filter((v) => v.modelId === modelId && v.versionId === pin.versionId && v.revision === pin.revision).length === 1)) {
      return no("The named native option or documented version could not be matched exactly.");
    }
    const [before, after, between] = await Promise.all([
      reader.request({ type: "state_at", revision: option.revision, ids }),
      reader.request({ type: "state_at", revision: documented.revision, ids }),
      reader.request({ type: "changed_between", from: option.revision, to: documented.revision }),
    ]);
    if (!same() || before.type !== "state_at_result" || before.revision !== option.revision ||
      after.type !== "state_at_result" || after.revision !== documented.revision || between.type !== "changed_between_result" || between.truncated) {
      return no("The model did not return the exact history of those two saved versions.");
    }
    const changed = new Set(between.ids);
    if (changed.size !== ids.length || ids.some((id) => !changed.has(id) || !owns(before.elements, id) || before.elements[id] !== null || !owns(after.elements, id))) {
      return no("Only the new sheet, its named views and their placements may change between the selected versions.");
    }
    const sheet = after.elements[sheetId];
    const viewIds = views.map(({ viewId }) => viewId);
    if (sheet?.kind !== "sheet" || sheet.id !== sheetId || sheet.deleted || sheet.viewIds.length !== viewIds.length ||
      new Set(sheet.viewIds).size !== viewIds.length || !sheet.viewIds.every((id) => viewIds.includes(id))) {
      return no("The exact saved sheet does not contain those views.");
    }
    const placed = [];
    for (const { viewId, viewportId } of views) {
      const view = after.elements[viewId], viewport = after.elements[viewportId];
      if (view?.kind !== "view" || view.id !== viewId || view.deleted || !supported.has(view.viewType) ||
        viewport?.kind !== "viewport" || viewport.id !== viewportId || viewport.deleted || viewport.viewId !== viewId || viewport.sheetId !== sheetId) {
        return no("A saved view or placement does not match that sheet and view type.");
      }
      placed.push({ viewId, viewportId, name: view.name, viewType: view.viewType, center: viewport.center, size: viewport.size, scale: viewport.scale });
    }
    if (!placed.some(({ viewType }) => viewType === "floor_plan")) return no("A saved option sheet needs a native floor plan.");
    return { state: "read" as const, scope: "saved_native_document_records" as const, modelId, option, documented,
      sheet: { id: sheet.id, number: sheet.number, title: sheet.title }, views: placed };
  } catch {
    return no("The exact saved option drawing history is unavailable.");
  }
}
