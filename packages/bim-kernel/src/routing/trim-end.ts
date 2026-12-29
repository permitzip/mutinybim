import type { TrackedReader } from "../model";
import { asElementId, type BimElement, type ElementId, type ModelState } from "../types";
import { isGravity, minSlopeFor } from "./pipe/design";
import { isPitchedOrLevel, isPumpedSegment, nominalInOf } from "./pipe/gravity";
import { RUN_POINT_UNITS_PER_MM, dot3, round3, segmentAxis, sub3 } from "./geometry";
import type { RunPoint, RunSegment } from "./types";

/**
 * Moving a straight run's start changes the origin of every hosted station,
 * not the physical takeoff. Always measure from the original run and hosts:
 * trial placements (for example, allowing space for a cap) must not add up.
 */
export function moveTrimEnd(
  reader: TrackedReader,
  working: Record<string, BimElement>,
  touched: Set<ElementId>,
  seg: RunSegment,
  end: "start" | "end",
  at: RunPoint,
): RunSegment {
  if (end === "end") return { ...seg, end: at };
  const along = dot3(sub3(at, seg.start), segmentAxis(seg));
  for (const id of seg.branches) {
    const b = reader.find(id);
    if (b?.kind !== "run_fitting" || !b.host) continue;
    const s = Math.round((b.host.s - along) * 1000) / 1000;
    working[b.id] = { ...b, host: { ...b.host, s } };
    touched.add(b.id);
  }
  return { ...seg, start: at };
}

/**
 * A level pull on the free end of a sloped pipe, with the height that keeps the
 * pipe's grade. Only travel along the pipe changes its fall. Keep the command for any
 * other drag: one that gives a height, a level or steep piece, or an end
 * joined to more than a cap, where what it joins decides the height.
 */
export function dragAtGrade<T extends { readonly exactDelta?: boolean | undefined; readonly elementId: string; readonly delta: RunPoint; readonly grip?: "start" | "end" | undefined }>(model: ModelState, cmd: T): T {
  const el = model.elements[asElementId(cmd.elementId)];
  if (cmd.exactDelta || !cmd.grip || cmd.delta.z !== 0 || el?.kind !== "run_segment" || el.domain !== "pipe" || el.flex) return cmd;
  if (el.start.z === el.end.z || !isPitchedOrLevel(el)) return cmd;
  const link = el.links[cmd.grip];
  const joined = link ? model.elements[link.elementId] : undefined;
  if (link && !(joined?.kind === "run_fitting" && joined.fittingType === "cap")) return cmd;
  const from = el[cmd.grip];
  const held = el[cmd.grip === "start" ? "end" : "start"];
  const dx = from.x - held.x, dy = from.y - held.y;
  const was = Math.hypot(dx, dy);
  const d = round3(cmd.delta);
  // RunPropagator carries the far end sideways too. Only the projection
  // along the original plan axis extends or shortens the pipe.
  const along = (d.x * dx + d.y * dy) / was;
  if (along === 0 || was + along <= 0) return cmd;
  const rise = from.z - held.z;
  const units = RUN_POINT_UNITS_PER_MM;
  let pitch = Math.abs(rise) / was;
  const system = model.elements[el.systemId];
  if (system?.kind === "mep_system" && isGravity(system.systemKind) && !isPumpedSegment(el)) {
    // A minimum grade stored on the coordinate grid can be half a unit
    // high or low. Do not multiply that error when lengthening a short run.
    const minimum = minSlopeFor(nominalInOf(el.size), system.design?.pipe) / 12;
    const nominal = minimum * was * units;
    const stored = Math.round(Math.abs(rise) * units);
    if (minimum > 0 && Math.abs(nominal - stored) <= 0.5 + Number.EPSILON * nominal * 4) pitch = minimum;
  }
  const next = Math.sign(rise) * Math.round(pitch * (was + along) * units) / units;
  return { ...cmd, delta: round3({ ...d, z: next - rise }) };
}
