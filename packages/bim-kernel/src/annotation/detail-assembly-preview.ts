import { commandSchema, executeCommand } from "../commands";
import { buildViewScene } from "../drawing/views";
import { sceneToSvg } from "../drawing/svg";
import { DEFAULT_UNIT_SYSTEM, type UnitSystem } from "../display-units";
import { DEFAULT_DETAIL_SCALE } from "../documents";
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "../types";
import { detailAssemblyCommands, type DetailAssemblyDef } from "./detail-assemblies";
import { withUpgradePolicy } from "../schema-version/registry";
import { DRAFTING_COMPONENT_OPTIONS_FEATURE } from "./component-forms";
import { DRAFTING_CAD_STANDARDS_FEATURE, DRAFTING_CALLOUTS_FEATURE } from "./detailing";
import { detailAssemblyDefProblems } from "./detail-assembly-capture";

/**
 * A picture of a reusable detail, drawn by the same view renderer that draws
 * a detail on a sheet and in the PDF: lines, hatches, components, notes with
 * their leaders and dimensions look as they will when placed. It works from
 * the definition alone, so a built-in, add-on, firm, project or just-drawn
 * detail all preview the same way, and it never touches any open model.
 */

export type DetailPreviewResult =
  | { readonly ok: true; readonly svg: string; readonly widthMm: number; readonly heightMm: number }
  | { readonly ok: false; readonly message: string };

const PREVIEW_VIEW = "preview-view";

export function detailAssemblyPreview(def: DetailAssemblyDef, unitSystem: UnitSystem = DEFAULT_UNIT_SYSTEM): DetailPreviewResult {
  const problems = detailAssemblyDefProblems(def);
  if (problems.length > 0) return { ok: false, message: `This detail's drawing is not valid, so it cannot be shown: ${problems[0]}` };
  try {
    let model: ModelState = { modelId: "detail-preview", revision: asRevision(0), elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem } };
    const run = (command: Record<string, unknown> & { readonly type: string }): void => {
      const res = executeCommand(model, commandSchema.parse(command));
      if (!res.ok) throw new Error(res.error.message);
      model = { ...res.model, revision: asRevision(model.revision + 1) };
    };
    run({ type: "create_view", viewId: PREVIEW_VIEW, name: def.name.slice(0, 100) || "Preview", viewType: "detail", props: { scale: def.defaultScale ?? DEFAULT_DETAIL_SCALE } });
    const commands = detailAssemblyCommands(def, { ownerId: PREVIEW_VIEW, idPrefix: "pv" });
    // Only this isolated drawing needs to read these shapes. Nothing leaves the
    // preview model, and a real placement must still pass the host's write gates.
    withUpgradePolicy(
      (feature) => feature === DRAFTING_COMPONENT_OPTIONS_FEATURE || feature === DRAFTING_CAD_STANDARDS_FEATURE || feature === DRAFTING_CALLOUTS_FEATURE,
      () => run({ type: "batch_edits", label: "preview", commands }),
    );
    run({ type: "set_view_crop", viewId: PREVIEW_VIEW, fit: true });
    const { scene } = buildViewScene(model, PREVIEW_VIEW);
    return { ok: true, svg: sceneToSvg(scene), widthMm: scene.paper.x, heightMm: scene.paper.y };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "The detail could not be drawn." };
  }
}
