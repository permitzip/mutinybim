import { elementsOfKind } from "../../store";
import type { RunFitting, RunSegment, RunSize } from "../../routing/types";
import type { BimElement, PartInstance } from "../../types";
import type { GravityEdge, GravityNetwork, GravityNode } from "./gravity";

/**
 * The gravity regime's input built from drawn runs (FOUNDATION-COVERAGE §2.5):
 * the run segments of a service, joined through the parts, fittings and other
 * segments their ends link to, so a pack calls `walkGravity` on its own runs
 * without rebuilding the graph. Generic: which systems, which parts have a
 * fixed invert and where the network ends are the caller's.
 *
 * - Nodes: a part (all its connectors are one structure), a fitting, or a
 *   segment end that links to nothing (`<segmentId>@start` / `@end`).
 * - Edges: each segment, by its plan length, oriented downhill: toward the
 *   outfalls when given, else from its higher end to its lower (start to end
 *   when level). A segment whose values carry `flow.pumped: true` is a pumped
 *   edge. Neutral keys `gravity.start_invert_mm` and `gravity.end_invert_mm`
 *   carry per-end inverts when a segment connects into a multi-port structure
 *   at a distinct elevation.
 * - A branch fitting hosted on a trunk is a node on the trunk: an extra edge
 *   from it to the trunk's downstream end, over the rest of the trunk, under
 *   the trunk's id.
 */

/** The kernel-read key that marks a run segment as lifted by a pump (`values`, element-core; a boolean). */
export const PUMPED_SEGMENT_KEY = "flow.pumped";

/** Neutral `values` key for an explicit invert elevation at a run segment's `start` end, in mm. */
export const START_INVERT_KEY = "gravity.start_invert_mm";

/** Neutral `values` key for an explicit invert elevation at a run segment's `end` end, in mm. */
export const END_INVERT_KEY = "gravity.end_invert_mm";

/** Neutral `values` key for an explicit vertical offset applied to a run segment's 3D endpoints, in mm. */
export const VERTICAL_OFFSET_KEY = "routing.vertical_offset_mm";

/** Neutral `values` key for an explicit outer diameter (or vertical envelope) override on a run segment, in mm. */
export const OUTER_DIAMETER_KEY = "geometry.outer_diameter_mm";

type Elements = Readonly<Record<string, BimElement>>;

/** Per-end invert elevations for a gravity edge, aligned with its flow direction (mm). */
export interface GravityEdgeInverts {
  readonly upstreamMm?: number;
  readonly downstreamMm?: number;
}

export interface GravityModelOptions {
  /** System kinds whose segments are in the network (a built-in drain or a pack's gravity service). */
  readonly systemKinds: readonly string[];
  /** A part's known invert, model elevation in mm (a structure's measured invert value), or undefined to derive it. */
  readonly fixedInvertMm?: (part: PartInstance, elements: Elements) => number | undefined;
  /** A part's surface above it (rim), model elevation in mm. */
  readonly topMm?: (part: PartInstance, elements: Elements) => number | undefined;
  /** Element ids (parts or fittings) the network drains to. Absent: each segment runs from its higher end to its lower. */
  readonly outfalls?: readonly string[];
  /**
   * Explicit per-end inverts for a run segment (mm, oriented upstream → downstream).
   * Omitted fields fall back to `values["gravity.start_invert_mm"]` and
   * `values["gravity.end_invert_mm"]` aligned with edge orientation.
   */
  readonly edgeInvertsMm?: (segment: RunSegment, elements: Elements) => GravityEdgeInverts | undefined;
  /** Explicit outer diameter (vertical envelope) override for a run segment, in mm. */
  readonly outerDiameterMm?: (segment: RunSegment, elements: Elements) => number | undefined;
}

export interface GravityModelNetwork {
  readonly network: GravityNetwork;
  /** The segment an edge stands for (hosted-branch edges stand for their trunk). */
  readonly segmentOf: ReadonlyMap<string, string>;
  /** The node a part, a fitting or a segment end is. */
  nodeOf(elementId: string, port?: "start" | "end"): string | null;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Vertical offset carried on a run segment's `values` under `VERTICAL_OFFSET_KEY` (0 when absent). */
export function segmentVerticalOffsetMm(segment: RunSegment): number {
  return finiteNumber(segment.values?.[VERTICAL_OFFSET_KEY]) ?? 0;
}

/** Vertical envelope (outer diameter or height) of a run size, in mm. */
export function runSizeOuterDiameterMm(size: RunSize): number {
  if ("diameter" in size) return size.diameter;
  if ("height" in size) return size.height;
  if ("nominalMm" in size) return size.nominalMm;
  if ("tradeSizeMm" in size) return size.tradeSizeMm;
  return 0;
}

/** Plan width (horizontal envelope) of a run size, in mm. */
export function runSizePlanWidthMm(size: RunSize): number {
  if ("width" in size) return size.width;
  return runSizeOuterDiameterMm(size);
}

/** Outer diameter (vertical envelope) of a run segment, reading `OUTER_DIAMETER_KEY` before its size. */
export function segmentOuterDiameterMm(segment: RunSegment): number {
  const override = finiteNumber(segment.values?.[OUTER_DIAMETER_KEY]);
  return override !== undefined && override > 0 ? override : runSizeOuterDiameterMm(segment.size);
}

/** Plan width (horizontal envelope) of a run segment, reading `OUTER_DIAMETER_KEY` before its size. */
export function segmentPlanWidthMm(segment: RunSegment): number {
  const override = finiteNumber(segment.values?.[OUTER_DIAMETER_KEY]);
  return override !== undefined && override > 0 ? override : runSizePlanWidthMm(segment.size);
}

/** Elevation of the level a run segment is hosted on, in mm (0 when the level record is absent). */
export function segmentLevelElevationMm(elements: Elements, segment: RunSegment): number {
  const level = elements[segment.levelId];
  return level?.kind === "level" ? level.elevationMm : 0;
}

/**
 * Centerline Z elevation of a run segment at normalized parameter `t` in [0, 1], in mm.
 * Uses explicit `gravity.start_invert_mm` / `gravity.end_invert_mm` (plus half outer diameter)
 * when both are present; otherwise interpolates `start.z` → `end.z` shifted by the level
 * elevation and any `routing.vertical_offset_mm`.
 */
export function segmentCenterlineZMm(segment: RunSegment, t: number, elements?: Elements, outerDiameterMm?: number): number {
  const startInv = finiteNumber(segment.values?.[START_INVERT_KEY]);
  const endInv = finiteNumber(segment.values?.[END_INVERT_KEY]);
  if (startInv !== undefined && endInv !== undefined) {
    const od = outerDiameterMm ?? segmentOuterDiameterMm(segment);
    return startInv + t * (endInv - startInv) + od / 2;
  }
  const levelZ = elements ? segmentLevelElevationMm(elements, segment) : 0;
  const vOff = segmentVerticalOffsetMm(segment);
  return levelZ + vOff + segment.start.z + t * (segment.end.z - segment.start.z);
}

function systemKindOf(elements: Elements, seg: RunSegment): string | null {
  const sys = elements[seg.systemId];
  return sys?.kind === "mep_system" ? sys.systemKind : null;
}

const plan = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(b.x - a.x, b.y - a.y);

/** The gravity network of the segments on `opts.systemKinds`, with node and edge maps back to the model. */
export function gravityNetworkOf(elements: Elements, opts: GravityModelOptions): GravityModelNetwork {
  const kinds = new Set(opts.systemKinds);
  const segments: RunSegment[] = [];
  for (const el of elementsOfKind(elements, "run_segment")) {
    const k = systemKindOf(elements, el);
    if (k !== null && kinds.has(k)) segments.push(el);
  }
  const fittings: readonly RunFitting[] = elementsOfKind(elements, "run_fitting");
  const segIds = new Set(segments.map((s) => s.id));

  // Union-find over node keys: a segment end linked to another segment's end is one node.
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r) ?? r;
    let c = k;
    while (c !== r) {
      const next = parent.get(c) ?? r;
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const endKey = (seg: RunSegment, end: "start" | "end"): string => {
    const link = seg.links[end];
    if (!link) return `${seg.id}@${end}`;
    const target = elements[link.elementId];
    if (target?.kind === "part" || target?.kind === "run_fitting") return target.id;
    if (target?.kind === "run_segment" && segIds.has(target.id) && (link.port === "start" || link.port === "end")) {
      union(`${seg.id}@${end}`, `${target.id}@${link.port}`);
      return `${seg.id}@${end}`;
    }
    return `${seg.id}@${end}`;
  };
  const raw = segments.map((s) => ({ seg: s, a: endKey(s, "start"), b: endKey(s, "end") }));
  const node = (k: string) => find(k);

  const ends = raw.map((r) => ({ ...r, a: node(r.a), b: node(r.b) }));
  const outfalls = new Set((opts.outfalls ?? []).map((id) => node(id)));
  // Orientation toward the outfalls: breadth-first distance in segments from them.
  const dist = new Map<string, number>();
  if (outfalls.size > 0) {
    const adj = new Map<string, string[]>();
    for (const e of ends) {
      adj.set(e.a, [...(adj.get(e.a) ?? []), e.b]);
      adj.set(e.b, [...(adj.get(e.b) ?? []), e.a]);
    }
    const queue = [...outfalls];
    for (const o of queue) dist.set(o, 0);
    for (let i = 0; i < queue.length; i++) {
      const n = queue[i];
      if (n === undefined) continue;
      for (const m of adj.get(n) ?? []) {
        if (dist.has(m)) continue;
        dist.set(m, (dist.get(n) ?? 0) + 1);
        queue.push(m);
      }
    }
  }

  const edges: GravityEdge[] = [];
  const segmentOf = new Map<string, string>();
  const downEnd = new Map<string, "start" | "end">();
  const edgeBySegId = new Map<string, GravityEdge>();
  for (const e of ends) {
    const da = dist.get(e.a);
    const db = dist.get(e.b);
    const rawStartInv = finiteNumber(e.seg.values?.[START_INVERT_KEY]);
    const rawEndInv = finiteNumber(e.seg.values?.[END_INVERT_KEY]);
    const startHigher =
      e.seg.start.z !== e.seg.end.z
        ? e.seg.start.z >= e.seg.end.z
        : rawStartInv !== undefined && rawEndInv !== undefined
          ? rawStartInv >= rawEndInv
          : true;
    const towardEnd = da !== undefined && db !== undefined ? db <= da : startHigher;
    const pumped = e.seg.values?.[PUMPED_SEGMENT_KEY] === true;
    const customInv = opts.edgeInvertsMm?.(e.seg, elements);
    const upstreamInvertMm = customInv?.upstreamMm ?? (towardEnd ? rawStartInv : rawEndInv);
    const downstreamInvertMm = customInv?.downstreamMm ?? (towardEnd ? rawEndInv : rawStartInv);
    const od = opts.outerDiameterMm?.(e.seg, elements) ?? segmentOuterDiameterMm(e.seg);
    const built: GravityEdge = {
      id: e.seg.id,
      from: towardEnd ? e.a : e.b,
      to: towardEnd ? e.b : e.a,
      lengthMm: plan(e.seg.start, e.seg.end),
      ...(pumped ? { pumped: true } : {}),
      ...(upstreamInvertMm !== undefined ? { upstreamInvertMm } : {}),
      ...(downstreamInvertMm !== undefined ? { downstreamInvertMm } : {}),
      ...(od > 0 ? { outerDiameterMm: od } : {}),
    };
    edges.push(built);
    edgeBySegId.set(e.seg.id, built);
    segmentOf.set(e.seg.id, e.seg.id);
    downEnd.set(e.seg.id, towardEnd ? "end" : "start");
  }
  const byId = new Map(ends.map((e) => [e.seg.id, e]));
  for (const f of fittings) {
    const host = f.host ? byId.get(f.host.segmentId) : undefined;
    if (!f.host || !host) continue;
    const length = plan(host.seg.start, host.seg.end);
    const toEnd = downEnd.get(host.seg.id) === "end";
    const rest = toEnd ? Math.max(0, length - f.host.s) : Math.max(0, f.host.s);
    const id = `${host.seg.id}~${f.id}`;
    const hostEdge = edgeBySegId.get(host.seg.id);
    edges.push({
      id,
      from: node(f.id),
      to: toEnd ? host.b : host.a,
      lengthMm: rest,
      ...(hostEdge?.downstreamInvertMm !== undefined ? { downstreamInvertMm: hostEdge.downstreamInvertMm } : {}),
      ...(hostEdge?.outerDiameterMm !== undefined ? { outerDiameterMm: hostEdge.outerDiameterMm } : {}),
    });
    segmentOf.set(id, host.seg.id);
  }

  const nodeIds = new Set<string>();
  for (const e of edges) {
    nodeIds.add(e.from);
    nodeIds.add(e.to);
  }
  const nodes: GravityNode[] = [];
  for (const id of nodeIds) {
    const el = elements[id];
    if (el?.kind !== "part") {
      nodes.push({ id });
      continue;
    }
    const inv = opts.fixedInvertMm?.(el, elements);
    const top = opts.topMm?.(el, elements);
    nodes.push({ id, ...(inv !== undefined ? { invertMm: inv } : {}), ...(top !== undefined ? { topMm: top } : {}) });
  }
  return {
    network: { nodes, edges },
    segmentOf,
    nodeOf: (elementId, port) => {
      const key = port ? `${elementId}@${port}` : elementId;
      const n = node(key);
      return nodeIds.has(n) ? n : null;
    },
  };
}
