// SPDX-License-Identifier: Apache-2.0
import { rotatePlanVector } from "../geometry";
import { livePartType, localBounds } from "../parts";
import { placedConnectors, placedGeometry } from "../part-placed";
import { isLiveElement } from "../store";
import { levelElevationOf } from "../routing/levels-across";
import { traceRunPath, type RunPathTrace } from "../routing/run-path";
import type { RunSegment } from "../routing/types";
import { partLabelOf } from "../routing/validate";
import type { BimElement, ElementId, PartInstance } from "../types";
import type { ServiceLink } from "./types";

/**
 * Whether the runs assigned to a service link (`realizedBy`) make up its whole
 * route, and how long that route is. Trade-neutral: which wires or pipes ride
 * the route, and when a takeoff uses it, stay with the adapter.
 *
 * The route is complete when the assigned segments form one unbroken series
 * of rigid runs and smooth bends (`traceRunPath`), one end reaching the link's
 * source and the other its one member. An end reaches a part when it is
 * joined to it. Where the part has the connector the link uses (the member's
 * served connector, or a source connector named like the link's port), the
 * end must be joined there; otherwise an open end inside the part's case, or
 * within 50 mm of it, reaches it. The length is the centerline, bends
 * included, with no allowance for tails or slack.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type AssignedRoute =
  /** No runs are assigned. */
  | { readonly status: "none" }
  /** The assigned runs don't make the whole route; `reason` says why, in plain words. */
  | { readonly status: "incomplete"; readonly reason: string }
  /** The whole route: segments in order from the source, and their centerline length in mm. */
  | { readonly status: "complete"; readonly segmentIds: readonly ElementId[]; readonly lengthMm: number; readonly trace: RunPathTrace };

/** How far outside a part's case an open run end may stop and still reach it. */
export const ROUTE_CASE_TOLERANCE_MM = 50;

type Side = "start" | "end";

function incomplete(reason: string): AssignedRoute {
  return { status: "incomplete", reason };
}

function placedPart(elements: Elements, id: string): PartInstance | null {
  const el = elements[id];
  return el?.kind === "part" && isLiveElement(el) && el.planned === undefined ? el : null;
}

/** The assigned segments reached through one end of `seg`: across a fitting's other ports, or a segment joined straight on. */
function neighbours(elements: Elements, seg: RunSegment, side: Side, assigned: ReadonlySet<string>): string[] {
  const link = seg.links[side];
  if (!link) return [];
  if (assigned.has(link.elementId)) return [link.elementId];
  const fitting = elements[link.elementId];
  if (fitting?.kind !== "run_fitting") return [];
  const out: string[] = [];
  for (const port of fitting.ports) {
    const id = port.link?.elementId;
    if (id && id !== seg.id && assigned.has(id)) out.push(id);
  }
  return out;
}

/** The assigned segments in path order with each end's free side, or why they are not one series. */
function chain(elements: Elements, segments: ReadonlyMap<string, RunSegment>, runs: string): { readonly ids: readonly string[]; readonly first: Side; readonly last: Side } | string {
  const assigned = new Set(segments.keys());
  const near = new Map<string, Record<Side, string[]>>();
  for (const [id, seg] of segments) near.set(id, { start: neighbours(elements, seg, "start", assigned), end: neighbours(elements, seg, "end", assigned) });
  const notOne = `The ${runs} isn't one unbroken path.`;
  const ends: string[] = [];
  for (const [id, n] of near) {
    if (n.start.length > 1 || n.end.length > 1) return notOne;
    const count = n.start.length + n.end.length;
    if (count < 2) ends.push(id);
  }
  const [head] = ends;
  if (!head || (segments.size > 1 && ends.length !== 2) || (segments.size === 1 && ends.length !== 1)) return notOne;
  const freeSide = (id: string): Side => (near.get(id)?.start.length ? "end" : "start");
  const ids: string[] = [head];
  const seen = new Set(ids);
  let at = head;
  for (;;) {
    const n = near.get(at);
    const next = n && [...n.start, ...n.end].find((id) => !seen.has(id));
    if (!next) break;
    ids.push(next);
    seen.add(next);
    at = next;
  }
  if (ids.length !== segments.size) return notOne;
  const tail = ids.at(-1) ?? head;
  // A single run has both ends free: its start comes first.
  return { ids, first: freeSide(head), last: segments.size === 1 ? "end" : freeSide(tail) };
}

/** Whether a point (plan mm, height above the model's zero) is in the part's case or within the tolerance of it. */
function inCase(elements: Elements, part: PartInstance, x: number, y: number, z: number): boolean | null {
  const type = livePartType(elements, part);
  if (!type) return null;
  let box;
  try {
    box = localBounds(placedGeometry(type, part));
  } catch {
    return null;
  }
  const local = rotatePlanVector({ x: x - part.position.x, y: y - part.position.y }, -part.rotationDeg);
  const lz = z - levelElevationOf(elements, part.levelId) - part.offsetMm;
  const t = ROUTE_CASE_TOLERANCE_MM;
  return local.x >= box.min[0] - t && local.x <= box.max[0] + t && local.y >= box.min[1] - t && local.y <= box.max[1] + t && lz >= box.min[2] - t && lz <= box.max[2] + t;
}

/** The connector an end must join on `part`, when its type has it. */
function joinConnector(elements: Elements, part: PartInstance, connectorId: string): { readonly label: string } | null | "unreadable" {
  const type = livePartType(elements, part);
  if (!type) return "unreadable";
  try {
    return placedConnectors(type, part).find((c) => c.id === connectorId) ?? null;
  } catch {
    return "unreadable";
  }
}

/** Null when the end at `side` of `seg` reaches `part`, else why not. */
function reachFailure(elements: Elements, seg: RunSegment, side: Side, part: PartInstance, connectorId: string, runs: string): string | null {
  const name = partLabelOf(elements, part);
  const link = seg.links[side];
  if (link) return link.elementId === part.id ? null : `The ${runs} doesn't reach ${name}.`;
  const p = seg[side];
  const inside = inCase(elements, part, p.x, p.y, p.z + levelElevationOf(elements, seg.levelId));
  if (inside === null) return `The ${runs} can't be checked against ${name}: its type can't be read.`;
  if (!inside) return `The ${runs} doesn't reach ${name}.`;
  const connector = joinConnector(elements, part, connectorId);
  if (connector === "unreadable") return `The ${runs} can't be checked against ${name}: its connections can't be read.`;
  return connector ? `The ${runs} ends at ${name} but isn't joined to its ${connector.label} connection.` : null;
}

/** Whether `link`'s assigned runs make up its whole route from its source to its one member, and the route's length. */
/** How the reasons name the assigned runs. A trade's add-on passes its own words; absent: "assigned run". */
export interface AssignedRouteWords {
  readonly runs?: string;
}

export function assignedRoute(elements: Elements, link: ServiceLink, words: AssignedRouteWords = {}): AssignedRoute {
  const runs = words.runs ?? "assigned run";
  const ids = [...new Set(link.realizedBy ?? [])];
  if (!ids.length) return { status: "none" };
  const [member, ...more] = link.members;
  if (!member || more.length) return incomplete(`The ${runs} is used only for a link with one member.`);
  const source = placedPart(elements, link.source.elementId);
  if (!source) return incomplete(`The source ${link.source.elementId} isn't placed.`);
  const target = placedPart(elements, member.elementId);
  if (!target) return incomplete(`The part it serves, ${member.elementId}, isn't placed.`);
  const segments = new Map<string, RunSegment>();
  for (const id of ids) {
    const seg = elements[id];
    if (seg?.kind !== "run_segment" || !isLiveElement(seg)) return incomplete(`An assigned run, ${id}, is no longer in the model.`);
    segments.set(id, seg);
  }
  const order = chain(elements, segments, runs);
  if (typeof order === "string") return incomplete(order);
  const head = segments.get(order.ids[0] ?? "");
  const tail = segments.get(order.ids.at(-1) ?? "");
  if (!head || !tail) return incomplete(`The ${runs} isn't one unbroken path.`);
  const forward = reachFailure(elements, head, order.first, source, link.source.port, runs) ?? reachFailure(elements, tail, order.last, target, member.connector, runs);
  let ordered = order.ids;
  if (forward !== null) {
    const backward = reachFailure(elements, tail, order.last, source, link.source.port, runs) ?? reachFailure(elements, head, order.first, target, member.connector, runs);
    if (backward !== null) return incomplete(forward);
    ordered = [...order.ids].reverse();
  }
  const trace = traceRunPath(elements, ordered);
  if (trace.status === "broken" || trace.lengthMm === null) return incomplete(`The ${runs} can't be measured: ${trace.issues[0] ?? "its bends can't be read"}`);
  return { status: "complete", segmentIds: ordered.map((id) => segments.get(id)?.id ?? (id as ElementId)), lengthMm: trace.lengthMm, trace };
}

/** Every record `assignedRoute` reads for `link`, missing ones included, so a takeoff re-measures when any changes. */
export function assignedRouteReads(elements: Elements, link: ServiceLink): readonly string[] {
  const read = new Set<string>();
  const tracked = new Proxy(elements, {
    get(target, key, receiver) {
      if (typeof key === "string") read.add(key);
      return Reflect.get(target, key, receiver) as unknown;
    },
    has(target, key) {
      if (typeof key === "string") read.add(key);
      return Reflect.has(target, key);
    },
  });
  assignedRoute(tracked, link);
  return [...read];
}
