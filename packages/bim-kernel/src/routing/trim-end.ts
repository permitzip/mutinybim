import type { TrackedReader } from "../model";
import { asElementId, type BimElement, type ElementId, type ModelState } from "../types";
import { isPitchedOrLevel } from "./pipe/gravity";
import { dot3, segmentAxis, sub3 } from "./geometry";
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
 * pipe's grade. The far end stays where it is. The command as given for any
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
  const was = Math.hypot(from.x - held.x, from.y - held.y);
  const now = { x: from.x + cmd.delta.x - held.x, y: from.y + cmd.delta.y - held.y };
  // Pulled back past the held end: the drag says so itself.
  if (now.x * (from.x - held.x) + now.y * (from.y - held.y) <= 0) return cmd;
  const rise = from.z - held.z;
  // Never a hair flatter than it was: a pipe at its least grade is pulled many times.
  const next = Math.sign(rise) * Math.ceil((Math.abs(rise) * Math.hypot(now.x, now.y) * 1000) / was - 1e-6) / 1000;
  return { ...cmd, delta: { ...cmd.delta, z: Math.round((next - rise) * 1000) / 1000 } };
}
