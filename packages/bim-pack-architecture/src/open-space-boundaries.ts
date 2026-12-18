// SPDX-License-Identifier: Apache-2.0
import {
  add, boundarySegmentsOnLevel, boxOf, clipPolygonToConvex, componentPlanOutline, coverageLevels, cross, distance, dot,
  elementLevel, elementsOfKind, findingRefId, findingSubjects, flatSlabTopOffsetMm, isLiveElement, keepsOwnHeight, localFindingId,
  organizationOf, outlineProblem, parseEdgeBoundaryOverrides, perp, phaseStatusAt, planAreaCoverage,
  roundVec, scale, slabMaterialProblem, spaceOutlines, SPACE_ROLE_KEY, sub, unit,
  type AreaPlacement, type BimElement, type Level, type ModelState, type Vec2,
} from "@permitzip/bim-kernel";
import { convexHull2 } from "@permitzip/bim-lint";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { modelScene, type CodeScene } from "./building-code-geometry";

export interface OpenSpaceBoundariesSpec {
  /** A saved floor slab, independent of the space outlines. */
  readonly slabId: string;
  /** Selected native rooms or selected drawn spaces on that floor. */
  readonly spaceIds: readonly string[];
}

export interface OpenSpaceBoundary {
  readonly id: string;
  readonly subjects: readonly string[];
  readonly severity: "info";
  readonly words: string;
  /** Widest continuous run found, with a point halfway along it. */
  readonly width: Measure;
  readonly at: { readonly x: Measure; readonly y: Measure };
}

export type OpenSpaceBoundariesResult =
  | { readonly status: "not_verified"; readonly reason: string }
  | { readonly status: "checked"; readonly slabId: string; readonly levelId: string; readonly findings: readonly OpenSpaceBoundary[] };

type Ring = readonly Vec2[];
type Footprint = Pick<AreaPlacement, "outline" | "holes">;
type Region = Footprint & { id: string; kind: "space" | "room"; edges: readonly Edge[] };
type Edge = { start: Vec2; end: Vec2 };
type Evidence = { floor: Footprint; z: number; scene: CodeScene; barriers: readonly Ring[]; present: (el: BimElement | undefined) => boolean };
type Passage = { width: number; at: Vec2 };
const mm = (value: number) => measure("length", value, "mm");
// A conservative review filter, not an egress or accessibility standard.
const WIDTH_MM = 600;
const HEIGHT_MM = 2000;
const DEPTH_MM = WIDTH_MM / 2;
const EPS_MM = 1e-7; // Below the writer's 0.001 mm grid.

function agrees(outline: Ring, placement: AreaPlacement): boolean {
  return Array.isArray(placement.outline) && placement.outline.length === outline?.length && placement.outline.every((p, i) => {
    if (!p) return false;
    const saved = roundVec(p);
    return saved.x === outline[i]?.x && saved.y === outline[i]?.y;
  });
}

function region(el: BimElement, level: Level, levels: ReturnType<typeof coverageLevels>): Region | string {
  const unknown = `Choose an occupied, independently drawn room or space on ${level.id} for ${el.id}.`;
  if (el.kind !== "space" && el.kind !== "room") return unknown;
  let outline: Ring;
  let holes: readonly Ring[] | undefined;
  if (el.kind === "space") {
    if (el.levelId !== level.id || el.parentId || el.bounds.kind !== "outline" ||
        (el.values?.[SPACE_ROLE_KEY] ?? "occupied") !== "occupied" || el.origin.kind === "from_linked_room") return unknown;
    outline = el.bounds.outline;
  } else {
    const p = el.placement;
    if (p && (p.kind !== "area" || p.slope || p.vertical !== "bottom" || p.offsetMm !== 0 || !agrees(el.outline, p))) return unknown;
    if ((p?.levelId ?? levels.levelIdsByName.get(el.partition?.level ?? "")) !== level.id) return unknown;
    outline = el.outline;
    holes = p?.holes;
  }
  if (!Array.isArray(outline) || outline.length > 128 || outline.some(p => !p) || outlineProblem(outline)) return `Check the outline of ${el.id}. Use up to 128 corners.`;
  // Keep the original edge indices, even on a clockwise ring.
  const overrides = parseEdgeBoundaryOverrides(el);
  const edges: Edge[] = [];
  for (const [i, start] of outline.entries()) {
    const end = outline[(i + 1) % outline.length]!;
    if (overrides.has(String(i)) || distance(start, end) === 0) continue;
    edges.push({ start, end });
  }
  // Redundant vertices must not split a usable run into short fragments.
  for (let i = edges.length - 1; i >= 0 && edges.length > 1; i--) {
    const prev = edges[(i + edges.length - 1) % edges.length]!, next = edges[i]!;
    if (distance(prev.end, next.start) === 0 && cross(sub(prev.end, prev.start), sub(next.end, next.start)) === 0) {
      prev.end = next.end;
      edges.splice(i, 1);
    }
  }
  return { id: el.id, kind: el.kind, outline, holes, edges };
}

/** The positive common interval of two collinear sides, independent of winding. */
function shared(a: Edge, b: Edge): Edge | undefined {
  const axis = unit(sub(a.end, a.start));
  const x = sub(b.start, a.start), y = sub(b.end, a.start);
  const normal = perp(axis);
  if (Math.abs(dot(x, normal)) > EPS_MM || Math.abs(dot(y, normal)) > EPS_MM) return;
  const left = dot(x, axis), right = dot(y, axis);
  const lo = Math.max(0, Math.min(left, right));
  const hi = Math.min(distance(a.start, a.end), Math.max(left, right));
  if (hi - lo < WIDTH_MM) return undefined;
  return { start: add(a.start, scale(axis, lo)), end: add(a.start, scale(axis, hi)) };
}

/**
 * Project every missing or obstructed part of the crossing onto the shared
 * edge. A single station cannot prove continuous floor. A hole touching the
 * edge from either side removes its full width, even if its centre is clear.
 */
function passage({ start, end }: Edge, a: Region, b: Region, evidence: Evidence): Passage | string {
  const axis = unit(sub(end, start));
  const side = scale(perp(axis), DEPTH_MM);
  const strip = [sub(start, side), sub(end, side), add(end, side), add(start, side)];
  const length = distance(start, end);
  const cuts: [number, number][] = [];
  function block(points: Ring) {
    if (!points.length) return;
    const offsets = points.map(p => dot(sub(p, start), axis));
    cuts.push([Math.max(0, Math.min(...offsets)), Math.min(length, Math.max(...offsets))]);
  }
  // Require independent coverage by the floor and by the two rooms together.
  for (const shapes of [[evidence.floor], [a, b]]) {
    const gaps = planAreaCoverage({ outline: strip }, [], shapes);
    if (typeof gaps === "string") return gaps;
    for (const gap of gaps.regions) block(gap.outline.map(p => ({ x: measureIn(p.x, "mm"), y: measureIn(p.y, "mm") })));
  }
  for (const barrier of evidence.barriers) block(clipPolygonToConvex(barrier, strip));

  const { minX, minY, maxX, maxY } = boxOf(strip);
  const solids = evidence.scene.near({
    min: { x: minX, y: minY, z: evidence.z }, max: { x: maxX, y: maxY, z: evidence.z + HEIGHT_MM },
  });
  for (const solid of solids) {
    // The clash shape keeps a wall whole across a door. A doorway is a
    // deliberate transition. A slab ending at the floor is support.
    if (solid.box.max.z <= evidence.z || !evidence.present(evidence.scene.model.elements[solid.id])) continue;
    const pieces = solid.pieces();
    if (!pieces.length) return `Cannot resolve the geometry of ${solid.id} beside the shared edge.`;
    for (const piece of pieces) block(clipPolygonToConvex(convexHull2(piece.points), strip));
  }

  cuts.sort(([x], [y]) => x - y);
  let from = 0, width = 0, mid = 0;
  cuts.push([length, length]);
  for (const [lo, hi] of cuts) {
    if (lo - from > width) {
      width = lo - from;
      mid = (lo + from) / 2;
    }
    from = Math.max(from, hi);
  }
  return { width, at: add(start, scale(axis, mid)) };
}

export function checkOpenSpaceBoundaries(model: ModelState, spec: OpenSpaceBoundariesSpec): OpenSpaceBoundariesResult {
  const unknown = (reason: string): OpenSpaceBoundariesResult => ({ status: "not_verified", reason });
  if (!Array.isArray(spec?.spaceIds) || spec.spaceIds.length > 8 || spec.spaceIds.some(id => typeof id !== "string" || !id.trim()) ||
      typeof spec.slabId !== "string" || Object.keys(spec).some(k => k !== "slabId" && k !== "spaceIds")) {
    return unknown("Supply a floor slabId and 2 to 8 spaceIds.");
  }
  const ids = findingSubjects(spec.spaceIds);
  if (ids.length < 2) return unknown("Select at least two distinct rooms or spaces.");
  const { elements } = model;
  const org = organizationOf(model);
  const present = (el: BimElement | undefined): el is BimElement => isLiveElement(el) &&
    ["existing", "new"].includes(phaseStatusAt(org, el, org.phases.length - 1));
  const slab = elements[spec.slabId];
  if (!present(slab) || slab.id !== spec.slabId || slab.kind !== "slab" || slab.placement?.kind !== "area" ||
      !["arch.slab", "struct.floor_deck"].includes(slab.classId ?? "")) return unknown("Name a saved floor slab.");
  const p = slab.placement;
  const level = elements[p.levelId];
  if (level?.kind !== "level" || !Number.isFinite(level.elevationMm) || p.slope || !Number.isFinite(p.offsetMm) ||
      !["top", "bottom", "center"].includes(p.vertical) || !Number.isFinite(slab.thickness) || slab.thickness <= 0 ||
      flatSlabTopOffsetMm(slab) !== 0 || !agrees(slab.outline, p)) return unknown("Choose a flat slab with its top at the level datum.");
  const problem = slabMaterialProblem(elements, slab);
  if (problem) return unknown(problem);

  const levels = coverageLevels(elementsOfKind(elements, "level"));
  const regions: Region[] = [];
  for (const id of ids) {
    const el = elements[id];
    if (!present(el) || el.id !== id) return unknown(`Read a current room or space for ${id}.`);
    const item = region(el, level, levels);
    if (typeof item === "string") return unknown(item);
    if (regions.length && regions[0]!.kind !== item.kind) return unknown("Check rooms and engineering spaces separately.");
    regions.push(item);
  }

  const boundaries = boundarySegmentsOnLevel(model, level.id);
  if ("refused" in boundaries) return unknown(boundaries.refused);
  const barriers: Ring[] = boundaries.filter(line => present(elements[line.elementId])).map(line => [line.start, line.end]);
  // The scene contains native solids and resolved parts. Standing component
  // boxes (furniture and casework) have a separate plan reader.
  for (const el of elementsOfKind(elements, "component")) {
    if (keepsOwnHeight(el.category) && present(el) && elementLevel(elements, el)?.id === level.id) barriers.push(componentPlanOutline(el));
  }
  for (const space of elementsOfKind(elements, "space")) {
    if (space.levelId !== level.id || !present(space) || (space.values?.[SPACE_ROLE_KEY] ?? "occupied") === "occupied") continue;
    const rings = spaceOutlines(elements, space);
    if (!rings.length || rings.some(r => outlineProblem(r)) || (space.bounds.kind === "bounded" && space.bounds.open)) {
      return unknown(`Check the non-occupied footprint of ${space.id}.`);
    }
    barriers.push(...rings);
  }
  const findings: OpenSpaceBoundary[] = [];
  let evidence: Evidence | undefined;
  for (const [i, a] of regions.entries()) for (const b of regions.slice(i + 1)) {
    const overlap = planAreaCoverage(a, [], [b]);
    if (typeof overlap === "string") return unknown(overlap);
    if (overlap.coveredArea.value > 0) continue;
    let best: Passage | undefined;
    for (const first of a.edges) for (const second of b.edges) {
      const edge = shared(first, second);
      if (!edge) continue;
      if (!evidence) {
        let unresolved: string | undefined;
        const scene = modelScene(model, el => {
          if (!present(el) || (el.kind === "part" && el.planned !== undefined)) return;
          // Hosted openings and inline accessories can have no independent
          // clash body. Their wall or segment is tested in full.
          if (el.kind === "opening" && elements[el.hostId]?.kind === "wall" && present(elements[el.hostId])) return;
          if (el.kind === "run_fitting" && !el.ports.length && el.host && present(elements[el.host.segmentId])) return;
          unresolved ??= el.id;
        });
        if (unresolved) return unknown(`Cannot resolve the geometry of ${unresolved}. Check the saved element.`);
        evidence = { scene, floor: { outline: slab.outline, holes: p.holes }, z: level.elevationMm, barriers, present };
      }
      const run = passage(edge, a, b, evidence);
      if (typeof run === "string") return unknown(run);
      if (run.width >= WIDTH_MM && (!best || run.width > best.width)) best = run;
    }
    if (best) {
      const subjects = [a.id, b.id];
      findings.push({
        id: findingRefId("architecture", localFindingId("open-space-boundary", subjects)), subjects, severity: "info",
        words: "These two spaces share an open walkable boundary with no modeled divider. Is the split intentional?",
        width: mm(best.width), at: { x: mm(best.at.x), y: mm(best.at.y) },
      });
    }
  }
  return { status: "checked", slabId: slab.id, levelId: level.id, findings };
}
