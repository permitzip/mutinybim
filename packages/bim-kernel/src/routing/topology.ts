import { endHasLoadPoint } from "../load-points/walk-loads";
import type { BimElement, ElementId } from "../types";
import { linksOf } from "./geometry";
import type { PortRef, RunFitting } from "./types";

type Elements = Readonly<Record<string, BimElement>>;

/** Why a `run_fitting` is orphaned and serves no live run or hosted inline function. */
export type OrphanedFittingReason = "zero_links" | "dead_branch_takeoff" | "fitting_only_island";

/** True for branch takeoffs hosted on a continuous trunk (every hosted fitting except inline accessories). */
export function isBranchTakeoff(el: RunFitting): boolean {
  return el.host !== undefined && el.fittingType !== "accessory";
}

/** True for an inline accessory (`accessory`) still hosted on an existing run segment. */
export function isHostedAccessory(
  elements: Elements,
  el: RunFitting,
  excluded?: ReadonlySet<ElementId>,
): boolean {
  if (el.fittingType !== "accessory" || !el.host) return false;
  if (excluded?.has(el.host.segmentId)) return false;
  return elements[el.host.segmentId]?.kind === "run_segment";
}

/** True when a fitting port either links to a live non-excluded element or hosts a non-excluded load point. */
function portHasLiveLoadPoint(
  elements: Elements,
  el: RunFitting,
  portId: string,
  excluded?: ReadonlySet<ElementId>,
): boolean {
  if (!excluded || excluded.size === 0) return endHasLoadPoint(elements, el.id, portId);
  for (const candidate of Object.values(elements)) {
    if (candidate.kind !== "load_point" || excluded.has(candidate.id)) continue;
    if (candidate.host?.elementId === el.id && candidate.host.port === portId) return true;
    if (candidate.joinedTo?.elementId === el.id && candidate.joinedTo.port === portId) return true;
  }
  return false;
}

interface FittingComponentAnalysis {
  readonly component: RunFitting[];
  readonly anchored: boolean;
}

/**
 * Walk a connected cluster of surviving `run_fitting` elements and determine
 * whether the cluster is anchored to a live run or valid part-to-part joint.
 *
 * A fitting cluster is anchored when:
 * - it contains a hosted inline accessory on a live segment, OR
 * - it touches at least one live `run_segment` or `load_point`, OR
 * - it bridges at least two distinct part connectors (direct `join_parts`), OR
 * - it is a single `cap` sealing one part connector.
 *
 * A non-cap fitting (e.g. a reducer/transition or elbow) left hanging off a
 * single part connector with zero live `run_segment`s is NOT anchored — it is
 * an abandoned stub that would block re-routing to that connector.
 */
function analyzeFittingComponent(
  elements: Elements,
  seed: RunFitting,
  excluded?: ReadonlySet<ElementId>,
): FittingComponentAnalysis {
  const component: RunFitting[] = [];
  const seen = new Set<ElementId>([seed.id]);
  const queue: RunFitting[] = [seed];
  let hasRunOrLoadAnchor = false;
  const partConnectorAnchors = new Set<string>();

  while (queue.length > 0) {
    const cur = queue.shift() as RunFitting;
    component.push(cur);
    if (isHostedAccessory(elements, cur, excluded)) {
      hasRunOrLoadAnchor = true;
    }
    for (const p of cur.ports) {
      if (portHasLiveLoadPoint(elements, cur, p.id, excluded)) {
        hasRunOrLoadAnchor = true;
      }
      const link = p.link;
      if (!link || excluded?.has(link.elementId)) continue;
      const target = elements[link.elementId];
      if (!target) continue;
      if (target.kind === "run_segment" || target.kind === "load_point") {
        hasRunOrLoadAnchor = true;
      } else if (target.kind === "part") {
        partConnectorAnchors.add(`${target.id}:${link.port}`);
      } else if (target.kind === "run_fitting" && !seen.has(target.id)) {
        seen.add(target.id);
        queue.push(target);
      }
    }
  }

  const anchored =
    hasRunOrLoadAnchor ||
    partConnectorAnchors.size >= 2 ||
    (partConnectorAnchors.size === 1 && component.length === 1 && component[0]!.fittingType === "cap");

  return { component, anchored };
}

/**
 * Inspect a single `run_fitting` and explain why it is orphaned, or return `null`
 * when it belongs to a live run, a valid part-to-part joint, a capped port, or
 * a hosted inline accessory on a live segment.
 *
 * Complexity: O(k) local walk across immediately linked fittings (zero full-model scans).
 */
export function orphanedFittingReason(
  elements: Elements,
  el: RunFitting,
  excluded?: ReadonlySet<ElementId>,
): OrphanedFittingReason | null {
  if (isHostedAccessory(elements, el, excluded)) return null;

  const liveLinks: PortRef[] = [];
  for (const p of el.ports) {
    if (p.link && !excluded?.has(p.link.elementId) && elements[p.link.elementId]) {
      liveLinks.push(p.link);
    } else if (portHasLiveLoadPoint(elements, el, p.id, excluded)) {
      return null;
    }
  }

  if (liveLinks.length === 0) {
    if (isBranchTakeoff(el) && el.host && !excluded?.has(el.host.segmentId) && elements[el.host.segmentId]?.kind === "run_segment") {
      return "dead_branch_takeoff";
    }
    return "zero_links";
  }

  const { anchored } = analyzeFittingComponent(elements, el, excluded);
  return anchored ? null : "fitting_only_island";
}

/**
 * Given a delete's `removed` set and the surviving neighbors whose links were
 * cut, return every surviving `run_fitting` that would become orphaned
 * (zero-link fittings, dead trunk-hosted branch takeoffs, fitting-only islands,
 * or non-cap fittings left dangling from a single part connector with no live
 * run segments).
 *
 * Inspects only connected fitting components reachable from `cutNeighbors`
 * (O(local cuts), never scans the full model).
 */
export function findOrphanedFittingsAfterDelete(
  elements: Elements,
  removed: ReadonlySet<ElementId>,
  cutNeighbors: Iterable<ElementId>,
): ElementId[] {
  const checked = new Set<ElementId>();
  const orphaned: ElementId[] = [];

  for (const seedId of cutNeighbors) {
    if (removed.has(seedId) || checked.has(seedId)) continue;
    const seed = elements[seedId];
    if (seed?.kind !== "run_fitting") continue;

    const { component, anchored } = analyzeFittingComponent(elements, seed, removed);
    for (const f of component) checked.add(f.id);
    if (!anchored) {
      for (const f of component) orphaned.push(f.id);
    }
  }

  return orphaned;
}

export interface FreedPartConnector {
  readonly partId: ElementId;
  readonly connectorId: string;
}

export interface BranchCollection {
  /** Every run segment and fitting in the branch, including its trunk takeoff(s). */
  readonly elementIds: readonly ElementId[];
  readonly segmentIds: readonly ElementId[];
  readonly fittingIds: readonly ElementId[];
  /** Hosted takeoffs (`tap`, `tee`, `wye`) whose host trunks stay intact. */
  readonly takeoffIds: readonly ElementId[];
  /** Surviving host trunks that the removed branch left from. */
  readonly trunkIds: readonly ElementId[];
  /** Part connectors freed when the branch is removed. */
  readonly freedParts: readonly FreedPartConnector[];
}

export type BranchSeed =
  | ElementId
  | { readonly partId: ElementId; readonly connectorId: string };

/**
 * Walk a connected branch from a segment, fitting, takeoff, or part connector
 * and collect every segment and fitting belonging to it — including its hosted
 * trunk takeoff (`tap`/`tee`/`wye`) — without traversing onto the host trunk
 * itself. Optionally follows nested sub-branches hosted on segments in the
 * branch (`includeSubBranches`, default `true`).
 */
export function collectBranchElements(
  elements: Elements,
  seed: BranchSeed,
  options: { readonly includeSubBranches?: boolean } = {},
): BranchCollection {
  const includeSubBranches = options.includeSubBranches ?? true;
  const startIds: ElementId[] = [];
  if (typeof seed === "string") {
    if (elements[seed]) startIds.push(seed);
  } else {
    const part = elements[seed.partId];
    if (part?.kind === "part") {
      const link = part.links?.[seed.connectorId];
      if (link && elements[link.elementId]) startIds.push(link.elementId);
    }
  }

  const visited = new Set<ElementId>();
  const segmentIds: ElementId[] = [];
  const fittingIds: ElementId[] = [];
  const takeoffIds: ElementId[] = [];
  const trunkSet = new Set<ElementId>();
  const freedMap = new Map<string, FreedPartConnector>();
  const queue: ElementId[] = [];

  const enqueue = (id: ElementId) => {
    if (visited.has(id)) return;
    const el = elements[id];
    if (!el || (el.kind !== "run_segment" && el.kind !== "run_fitting")) return;
    visited.add(id);
    queue.push(id);
  };

  for (const id of startIds) enqueue(id);

  while (queue.length > 0) {
    const id = queue.shift() as ElementId;
    const el = elements[id];
    if (!el) continue;

    if (el.kind === "run_segment") {
      segmentIds.push(id);
      for (const [, link] of linksOf(el)) {
        const target = elements[link.elementId];
        if (!target) continue;
        if (target.kind === "part") {
          freedMap.set(`${target.id}:${link.port}`, { partId: target.id, connectorId: link.port });
        } else if (target.kind === "run_segment" || target.kind === "run_fitting") {
          enqueue(target.id);
        }
      }
      if (includeSubBranches) {
        for (const brId of el.branches) enqueue(brId);
      }
    } else if (el.kind === "run_fitting") {
      fittingIds.push(id);
      if (isBranchTakeoff(el) && el.host) {
        takeoffIds.push(id);
        trunkSet.add(el.host.segmentId);
      }
      for (const [, link] of linksOf(el)) {
        const target = elements[link.elementId];
        if (!target) continue;
        if (target.kind === "part") {
          freedMap.set(`${target.id}:${link.port}`, { partId: target.id, connectorId: link.port });
        } else if (target.kind === "run_segment" || target.kind === "run_fitting") {
          enqueue(target.id);
        }
      }
    }
  }

  // A trunk segment that was itself collected (nested sub-branch) is not a surviving trunk.
  for (const id of visited) trunkSet.delete(id);

  return {
    elementIds: [...segmentIds, ...fittingIds],
    segmentIds,
    fittingIds,
    takeoffIds,
    trunkIds: [...trunkSet],
    freedParts: [...freedMap.values()],
  };
}

export interface RunCollection {
  readonly elementIds: readonly ElementId[];
  readonly segmentIds: readonly ElementId[];
  readonly fittingIds: readonly ElementId[];
  readonly trunkIds: readonly ElementId[];
  readonly freedParts: readonly FreedPartConnector[];
}

/**
 * Collect every `run_segment` and `run_fitting` matching an id prefix (`"<prefix>-*"`),
 * a connected run starting at `segmentId`, or an explicit list of ids, plus any
 * fittings that would be orphaned by removing them.
 */
export function collectRunElements(
  elements: Elements,
  spec: {
    readonly prefix?: string;
    readonly segmentId?: ElementId;
    readonly ids?: readonly ElementId[];
    readonly includeSubBranches?: boolean;
  },
): RunCollection {
  if (spec.segmentId && !spec.prefix && (!spec.ids || spec.ids.length === 0)) {
    const br = collectBranchElements(elements, spec.segmentId, { includeSubBranches: spec.includeSubBranches ?? true });
    return {
      elementIds: br.elementIds,
      segmentIds: br.segmentIds,
      fittingIds: br.fittingIds,
      trunkIds: br.trunkIds,
      freedParts: br.freedParts,
    };
  }

  const removed = new Set<ElementId>();
  const includeSubBranches = spec.includeSubBranches ?? true;

  if (spec.prefix) {
    const head = `${spec.prefix}-`;
    for (const el of Object.values(elements)) {
      if ((el.kind === "run_segment" || el.kind === "run_fitting") && (el.id === spec.prefix || el.id.startsWith(head))) {
        removed.add(el.id);
      }
    }
  }
  if (spec.ids) {
    for (const id of spec.ids) {
      const el = elements[id];
      if (el && (el.kind === "run_segment" || el.kind === "run_fitting")) removed.add(el.id);
    }
  }
  if (spec.segmentId) {
    const br = collectBranchElements(elements, spec.segmentId, { includeSubBranches });
    for (const id of br.elementIds) removed.add(id);
  }

  // Cascade sub-branches hosted on collected segments when requested.
  if (includeSubBranches) {
    const queue = [...removed];
    while (queue.length > 0) {
      const id = queue.shift() as ElementId;
      const el = elements[id];
      if (el?.kind !== "run_segment") continue;
      for (const brId of el.branches) {
        if (removed.has(brId) || !elements[brId]) continue;
        const sub = collectBranchElements(elements, brId, { includeSubBranches: true });
        for (const subId of sub.elementIds) {
          if (!removed.has(subId)) {
            removed.add(subId);
            queue.push(subId);
          }
        }
      }
    }
  }

  // Also include any adjacent fittings that would become orphaned by deleting `removed`.
  const cutNeighbors = new Set<ElementId>();
  for (const id of removed) {
    const el = elements[id];
    if (!el) continue;
    for (const [, link] of linksOf(el)) {
      if (!removed.has(link.elementId)) cutNeighbors.add(link.elementId);
    }
  }
  for (const orphanId of findOrphanedFittingsAfterDelete(elements, removed, cutNeighbors)) {
    removed.add(orphanId);
  }

  const segmentIds: ElementId[] = [];
  const fittingIds: ElementId[] = [];
  const trunkSet = new Set<ElementId>();
  const freedMap = new Map<string, FreedPartConnector>();

  for (const id of removed) {
    const el = elements[id];
    if (!el) continue;
    if (el.kind === "run_segment") segmentIds.push(id);
    else if (el.kind === "run_fitting") {
      fittingIds.push(id);
      if (el.host && !removed.has(el.host.segmentId)) trunkSet.add(el.host.segmentId);
    }
    for (const [, link] of linksOf(el)) {
      if (removed.has(link.elementId)) continue;
      const target = elements[link.elementId];
      if (target?.kind === "part") {
        freedMap.set(`${target.id}:${link.port}`, { partId: target.id, connectorId: link.port });
      }
    }
  }

  return {
    elementIds: [...segmentIds, ...fittingIds],
    segmentIds,
    fittingIds,
    trunkIds: [...trunkSet],
    freedParts: [...freedMap.values()],
  };
}
