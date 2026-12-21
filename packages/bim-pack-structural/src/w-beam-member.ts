import type { Beam, ModelState } from "@permitzip/bim-kernel";
import { beamSizeComponents, catalogueSectionOf } from "@permitzip/bim-kernel/elements";
import { elementPlacementOf } from "@permitzip/bim-pack/runtime";
import { convert } from "@permitzip/bim-units";

type MemberRead = { spanFt: number } | { status: "incomplete" | "unsupported"; message: string };

/** Both model-linked checks use one horizontal member axis. The kernel resolves
 * legacy level and placement data. No support faces or brace points are inferred. */
export function wBeamMember(model: Pick<ModelState, "elements">, beam: Beam): MemberRead {
  // Drawing can recover a legacy flat line from contradictory placement data.
  // An analysis must reject that ambiguity, even when the path is stale.
  if (beam.placement !== undefined && beam.placement.kind !== "line") {
    return { status: "unsupported", message: `${beam.id} has a non-line placement. Resolve the member axis before checking this beam.` };
  }
  const at = elementPlacementOf(model.elements, beam);
  const line = at?.placement;
  const level = line && model.elements[line.levelId];
  if (!at?.levelKnown || line?.kind !== "line" || level?.kind !== "level" || !Number.isFinite(level.elevationMm)) {
    return { status: "incomplete", message: `${beam.id} needs a straight member axis tied to a known level.` };
  }
  if (!Number.isFinite(line.startOffsetMm) || line.startOffsetMm !== line.endOffsetMm || line.topLevelId || line.topSurface || line.baseSurface) {
    return { status: "unsupported", message: `${beam.id} needs a horizontal span at a fixed elevation. Sloped and surface-bound beams require a separate check.` };
  }
  if ((line.rollDeg ?? 0) !== 0) {
    return { status: "unsupported", message: `${beam.id} is rolled about its axis. The web must be vertical with no section roll.` };
  }
  if (beam.sectionOutline !== undefined) {
    return { status: "unsupported", message: `${beam.id} has a stored section outline. Verify the actual profile before using a catalogue section. Only an explicit manual override can replace the outline in this workflow.` };
  }
  // An active catalogue supplies the steel profile. Without one, even a
  // type-supplied width or depth is an explicit size the edit could replace.
  const { widthMm, depthMm } = beamSizeComponents(model.elements, beam);
  if ((widthMm !== undefined || depthMm !== undefined) && !catalogueSectionOf(beam, model.elements)) {
    return { status: "unsupported", message: `${beam.id} has explicit dimensions without a resolved catalogue profile. Verify the section before replacing its size.` };
  }
  const lengthMm = Math.hypot(beam.end.x - beam.start.x, beam.end.y - beam.start.y);
  if (!Number.isFinite(lengthMm) || lengthMm <= 0) return { status: "incomplete", message: `${beam.id} has no finite positive span.` };
  return { spanFt: convert(lengthMm, "mm", "ft") };
}
