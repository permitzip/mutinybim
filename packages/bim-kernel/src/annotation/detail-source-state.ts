import { canonicalJson } from "../canonical";
import { sha256HexOf } from "../authorship/canonical";
import { commandSchema, executeCommand } from "../commands";
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "../types";
import { captureDetailAssembly, detailAssemblyDefProblems, detailViewItems } from "./detail-assembly-capture";
import { detailAssemblyCommands, type DetailAssemblyDef } from "./detail-assemblies";
import type { DetailLocalState, DetailSource } from "./detail-source";

/** Reads whether a placed detail still matches the drawing it was placed from (see `detail-source.ts`). */

const SCRATCH_VIEW = "scratch-view";
const CAPTURE_AS = { id: "digest", name: "digest", discipline: "general", category: "digest" } as const;

function scratchPlacement(def: DetailAssemblyDef): ModelState {
  let model: ModelState = { modelId: "detail-digest", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const run = (command: Record<string, unknown> & { readonly type: string }): void => {
    const res = executeCommand(model, commandSchema.parse(command));
    if (!res.ok) throw new Error(res.error.message);
    model = { ...res.model, revision: asRevision(model.revision + 1) };
  };
  run({ type: "create_view", viewId: SCRATCH_VIEW, name: "Digest", viewType: "detail", props: { scale: def.defaultScale ?? 20 } });
  run({ type: "batch_edits", label: "place", commands: detailAssemblyCommands(def, { ownerId: SCRATCH_VIEW, idPrefix: "q" }) });
  return model;
}

function digestOfItems(items: DetailAssemblyDef["items"]): string {
  return `sha256:${sha256HexOf(canonicalJson(items.map(({ id: _id, ...rest }) => rest)))}`;
}

/**
 * The digest of a drawing as it reads once placed: the definition is placed
 * in a scratch model and read back, so it matches `detailViewDigest` of the
 * untouched placed copy wherever the copy sits.
 */
export function detailDrawingDigest(def: DetailAssemblyDef): string {
  const captured = captureDetailAssembly(scratchPlacement(def), SCRATCH_VIEW, CAPTURE_AS);
  if (!captured.ok) throw new Error(captured.message);
  return digestOfItems(captured.definition.items);
}

/** The digest of what a detail view holds now, or null when it holds something a reusable detail cannot (which is itself a change). */
export function detailViewDigest(model: Pick<ModelState, "elements">, viewId: string): string | null {
  const captured = captureDetailAssembly(model, viewId, CAPTURE_AS);
  return captured.ok ? digestOfItems(captured.definition.items) : null;
}

/** Whether a placed detail view still matches the drawing it was placed from. */
export function detailLocalState(model: Pick<ModelState, "elements">, viewId: string): DetailLocalState {
  const view = model.elements[viewId];
  if (view?.kind !== "view" || view.deleted) return { state: "none" };
  const source = view.props?.detailSource;
  if (!source) return { state: "none" };
  return detailViewDigest(model, viewId) === source.placedDigest ? { state: "unchanged", source } : { state: "modified", source };
}

export interface DetailUpdatePlanOptions {
  /** A prefix no earlier item id used (ids of removed items are never reused). */
  readonly idPrefix: string;
  /** The record to keep once updated: the new revision, its hash and the digest of the drawing as placed now. */
  readonly source: DetailSource;
}

/**
 * The one batch that replaces a placed detail's drawing with a newer
 * definition: its items are removed, the new drawing is placed in the same
 * view and the source record moves to the new revision. The view, its
 * viewports on sheets and its name stay. It is a single undoable step, and
 * undo restores the earlier drawing exactly.
 *
 * Nothing here merges: whatever was changed in the placed copy is replaced.
 * Callers show `detailLocalState` first and ask before doing this to a copy
 * that was modified.
 */
export function detailUpdateCommand(model: Pick<ModelState, "elements">, viewId: string, def: DetailAssemblyDef, opts: DetailUpdatePlanOptions): { readonly ok: true; readonly command: Record<string, unknown> & { readonly type: "batch_edits" } } | { readonly ok: false; readonly message: string } {
  const view = model.elements[viewId];
  if (view?.kind !== "view" || view.deleted || view.viewType !== "detail") return { ok: false, message: "This detail is no longer in the model, so it cannot be updated." };
  const problems = detailAssemblyDefProblems(def);
  if (problems.length > 0) return { ok: false, message: `The newer detail's drawing is not valid, so nothing was changed: ${problems[0]}` };
  let adds: ReturnType<typeof detailAssemblyCommands>;
  try {
    adds = detailAssemblyCommands(def, { ownerId: viewId, idPrefix: opts.idPrefix, origin: { x: 0, y: 0 }, detailGroup: def.id });
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "The newer detail could not be placed." };
  }
  const commands = [
    ...detailViewItems(model, viewId).map((item) => ({ type: "delete_drawing_item", itemId: item.id })),
    ...adds,
    { type: "set_view_crop", viewId, fit: true },
    { type: "set_view_properties", viewId, props: { detailSource: opts.source } },
  ];
  return { ok: true, command: { type: "batch_edits", label: `Update detail "${view.name}" to revision ${opts.source.revision}`, commands } };
}
