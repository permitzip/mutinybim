// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, isLiveElement } from "../store";
import type { BimElement, ElementId } from "../types";
import { isPlumbRiserSegment, linksOf, segmentAxis } from "./geometry";
import { MAX_PITCH_IN_PER_FT } from "./pipe/design";
import type { PortRef, RunSegment } from "./types";

type Elements = Readonly<Record<string, BimElement>>;

/** What a change of height moves, and what stays and stretches (#1377). */
export interface HeightChangeSet {
  /** Everything one `move_elements` with `dzMm` moves: the runs, their fittings and taps, and the parts joined only to them. */
  readonly elementIds: readonly ElementId[];
  /** Fittings and taps added because a moved run carries them. */
  readonly fittingIds: readonly ElementId[];
  /** Added terminal or junction parts and any supports picked by carrySupports. */
  readonly partIds: readonly ElementId[];
  /**
   * Plumb pieces named but joined to something that stays: they stay too, and stretch or shrink at the end that meets the move. Also a
   * named piece at an angle that rises off a branch held on its trunk (#491): its far elbow is what moves.
   */
  readonly stretchIds: readonly ElementId[];
  /** Ids that are not a run segment, run fitting or part (or don't exist): nothing can change their height this way. */
  readonly unmovableIds: readonly string[];
}

/** The fittings a straight piece carries: the takeoffs and accessories hosted on it, and the fittings in line at its ends. */
function fittingsOf(elements: Elements, seg: RunSegment): ElementId[] {
  const out: ElementId[] = [];
  for (const id of seg.branches) if (elements[id]?.kind === "run_fitting") out.push(id);
  for (const [, link] of linksOf(seg)) {
    const f = elements[link.elementId];
    if (f?.kind === "run_fitting" && !f.host) out.push(f.id);
  }
  return out;
}

/** Steeper than any drain is laid, and not plumb: a piece that rises at an angle, such as a 45° offset. */
function risesAtAngle(seg: RunSegment): boolean {
  return !seg.flex && !isPlumbRiserSegment(seg) && Math.abs(segmentAxis(seg).z) > Math.sin(Math.atan(MAX_PITCH_IN_PER_FT / 12)) + 1e-6;
}

/** The leg past `ref`: joined straight to it, or through one in-line fitting. */
function legPast(elements: Elements, ref: PortRef | undefined): { readonly leg: RunSegment; readonly port: string } | null {
  const el = ref && elements[ref.elementId];
  const next = el?.kind === "run_fitting" && !el.host && el.ports.length === 2 ? el.ports.find((p) => p.id !== ref?.port)?.link : ref;
  const leg = next && elements[next.elementId];
  return next && leg?.kind === "run_segment" ? { leg, port: next.port } : null;
}

/**
 * The elbow to move in place of `seg`, a named piece that rises at an angle off level legs nobody named, when those start at a tap on a
 * trunk that stays and isn't plumb. Neither the legs nor the tap can change height, so the piece stretches at its other end instead.
 */
function elbowAbove(elements: Elements, named: ReadonlySet<ElementId>, seg: RunSegment): ElementId | null {
  if (!risesAtAngle(seg)) return null;
  const held = (ref: PortRef | undefined): boolean => {
    let at = ref;
    for (let steps = 0; at && steps < 32; steps++) {
      const past = legPast(elements, at);
      if (!past || named.has(past.leg.id) || isPlumbRiserSegment(past.leg) || risesAtAngle(past.leg)) return false;
      at = past.port === "start" ? past.leg.links.end : past.leg.links.start;
      const tap = at && elements[at.elementId];
      const trunk = tap?.kind === "run_fitting" && tap.host ? elements[tap.host.segmentId] : undefined;
      if (trunk?.kind === "run_segment") return !named.has(trunk.id) && !isPlumbRiserSegment(trunk);
    }
    return false;
  };
  const { start, end } = seg.links;
  if (held(start) === held(end)) return null;
  const free = held(start) ? end : start;
  const elbow = free && elements[free.elementId];
  return elbow?.kind === "run_fitting" && !elbow.host ? elbow.id : null;
}

/**
 * The set a change of height moves, from the runs (and any fittings or parts)
 * named: the named run segments, the fittings in line at their ends and the
 * taps hosted on them, and the parts whose every connector joins something in
 * that set (a terminal part at the end of a branch, a junction part between
 * trunks). With carrySupports, also pick live support hardware declared on
 * the selected runs that translate. Supports of stretching risers stay put.
 * A named plumb piece joined at either end to something outside the set (a
 * vertical piece down to a part that stays) is left out: it stretches or
 * shrinks at the end that meets the move. So is a named piece that rises at
 * an angle off a branch whose tap stays on its trunk: the elbow at its other
 * end moves for it. Read only; the move is one
 * `move_elements` of `elementIds` with `dzMm`, where the kernel carries what
 * the set meets outside itself by its usual rules and refuses a plumb piece
 * that would shrink below its shortest straight piece, naming it.
 */
export function collectHeightChange(elements: Elements, ids: readonly string[], options?: { readonly carrySupports?: boolean }): HeightChangeSet {
  const unmovableIds: string[] = [];
  const named = new Set<ElementId>();
  for (const raw of ids) {
    const el = elements[raw];
    if (el?.kind === "run_segment" || el?.kind === "run_fitting" || el?.kind === "part") named.add(el.id);
    else unmovableIds.push(raw);
  }
  const segmentsOf = (set: ReadonlySet<ElementId>): RunSegment[] =>
    [...set].map((id) => elements[id]).filter((el): el is RunSegment => el?.kind === "run_segment");
  const withFittings = (base: ReadonlySet<ElementId>): Set<ElementId> => {
    const out = new Set(base);
    for (const seg of segmentsOf(base)) for (const f of fittingsOf(elements, seg)) out.add(f);
    return out;
  };

  // A named plumb piece with an end outside the set stays and stretches.
  const reach = withFittings(named);
  const stretch = new Set<ElementId>();
  for (const seg of segmentsOf(named)) {
    if (!isPlumbRiserSegment(seg)) continue;
    if (linksOf(seg).some(([, link]) => !reach.has(link.elementId))) stretch.add(seg.id);
  }
  // One that rises at an angle off a branch held on its trunk stretches as well, and its other elbow moves.
  const elbows: ElementId[] = [];
  for (const seg of segmentsOf(named)) {
    const elbow = elbowAbove(elements, named, seg);
    if (elbow === null) continue;
    stretch.add(seg.id);
    elbows.push(elbow);
  }
  const kept = new Set([...[...named].filter((id) => !stretch.has(id)), ...elbows]);
  const moving = withFittings(kept);
  const fittingIds = [...moving].filter((id) => !named.has(id));

  // Parts joined only to what moves go with it.
  const partIds: ElementId[] = [];
  const joined = new Set<ElementId>();
  for (const id of moving) {
    const el = elements[id];
    if (!el) continue;
    for (const [, link] of linksOf(el)) {
      const other = elements[link.elementId];
      if (other?.kind !== "part" || moving.has(other.id)) continue;
      joined.add(other.id);
    }
  }
  for (const partId of joined) {
    const part = elements[partId];
    if (part?.kind !== "part") continue;
    const links = linksOf(part);
    if (links.length > 0 && links.every(([, link]) => moving.has(link.elementId))) partIds.push(partId);
  }
  // Support contact is one-way. Include it only by explicit request, after
  // deciding which runs stretch. It must never affect connector traversal.
  if (options?.carrySupports === true) {
    const carried = new Set(segmentsOf(moving).map((seg) => seg.id));
    for (const part of elementsOfKind(elements, "part")) {
      if (isLiveElement(part) && part.supportedRunId && carried.has(part.supportedRunId) &&
          !part.planned && !moving.has(part.id) && !joined.has(part.id)) partIds.push(part.id);
    }
  }
  for (const id of partIds) moving.add(id);
  return { elementIds: [...moving], fittingIds, partIds, stretchIds: [...stretch], unmovableIds };
}
