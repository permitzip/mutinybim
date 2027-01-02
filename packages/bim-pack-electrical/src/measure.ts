import { branchWireReadId, projectBranchMinimum } from "./circuiting/wire-settings";
import { assignedRoute, assignedRouteReads, catalogElementId, linkAdapterId, partLabelOf, type BimElement, type ConductorSet, type MeasureRuleDef, type PartInstance, type ServiceLink } from "@permitzip/bim-kernel";
import { NEC_EDITIONS, parseConductorSize } from "@permitzip/bim-calc";
import { extraInventory, hasExtraConductors } from "./calc/modeled-fill";
import { necRulesFor } from "./calc/aggregation-rules";
import { electricalLinkDesign, linkConstruction } from "./catalog/feeder-types";
import { isSpareBranch } from "./connections/panel";
import { electricalConnectorOf } from "./connections/systems";

/**
 * The Electrical add-on's measure rule (`MEASURE_RULE_POINT`): conductor
 * length by size on every branch circuit and feeder.
 *
 * - Run length: explicit `electrical.lengthFt` is always authoritative when
 *   set. Otherwise a feeder with one set of conductors to one piece of
 *   equipment follows its assigned conduit when the conduit is the whole
 *   route (`assignedRoute`): its centerline, bends included, with no allowance
 *   for tails or slack. Otherwise, when the source and at least one member are
 *   placed parts, it is estimated as the 3D rectilinear (Manhattan) home run
 *   to the nearest member plus a 3D Manhattan minimum spanning tree connecting
 *   all remaining members, and the takeoff says so (`assumed`), with why any
 *   assigned conduit wasn't used. Unplaced or spare links with no explicit
 *   length are counted only, never guessed. Voltage drop and fault current
 *   read their own length and are not changed by this.
 * - Conductors: the link's own conductors or its feeder type's conductors win;
 *   on populated branches without explicit conductors, the NEC minimum copper
 *   conductors for `electrical.ratingA` (with neutral on 1-pole circuits and
 *   Table 250.122 EGC) are used so branch takeoff emits `qto.conductor_length`.
 */

type Elements = Readonly<Record<string, BimElement>>;

interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const M_PER_FT = 0.3048;
const MM_PER_M = 1000;

function isElectricalLink(el: BimElement): el is ServiceLink {
  return el.kind === "service_link" && linkAdapterId(el) === "electrical";
}

function partWorld3Mm(elements: Elements, part: PartInstance): Point3 | null {
  if (part.planned !== undefined) return null;
  const lvl = elements[part.levelId];
  const baseZ = lvl?.kind === "level" ? lvl.elevationMm : 0;
  return { x: part.position.x, y: part.position.y, z: baseZ + (part.offsetMm ?? 0) };
}

function manhattan3Mm(a: Point3, b: Point3): number {
  return Math.abs(b.x - a.x) + Math.abs(b.y - a.y) + Math.abs(b.z - a.z);
}

function missingDevice(index: number): Error {
  return new RangeError(`Device ${index + 1} on this circuit has no position to measure from.`);
}

/**
 * 3D rectilinear (Manhattan) geometric run length in meters from the placed
 * source part to its placed connected members (home run to nearest member +
 * Prim MST across remaining members). Returns null when the source or all
 * members are unplaced or coincident.
 */
export function geometricRunLengthM(elements: Elements, link: ServiceLink): number | null {
  const src = elements[link.source.elementId];
  if (src?.kind !== "part") return null;
  const srcPt = partWorld3Mm(elements, src);
  if (!srcPt) return null;

  const seen = new Set<string>();
  const members: Array<{ readonly id: string; readonly pt: Point3 }> = [];
  for (const m of link.members) {
    if (seen.has(m.elementId)) continue;
    seen.add(m.elementId);
    const el = elements[m.elementId];
    if (el?.kind !== "part") continue;
    const pt = partWorld3Mm(elements, el);
    if (pt) members.push({ id: m.elementId, pt });
  }
  members.sort((a, b) => a.id.localeCompare(b.id));

  let [home] = members;
  if (!home) return null;
  let homeDist = manhattan3Mm(srcPt, home.pt);
  for (const m of members) {
    const d = manhattan3Mm(srcPt, m.pt);
    if (d < homeDist) {
      homeDist = d;
      home = m;
    }
  }

  let totalMm = homeDist;
  // Distances sit in their own packed array: other layouts took up to three times as long on a 300-device circuit.
  const remaining: Point3[] = [];
  const bestDist: number[] = [];
  for (const m of members) {
    if (m === home) continue;
    remaining.push(m.pt);
    bestDist.push(manhattan3Mm(home.pt, m.pt));
  }
  while (remaining.length > 0) {
    let bi = 0;
    let bd = bestDist[0];
    if (bd === undefined) throw missingDevice(0);
    for (let i = 1; i < bestDist.length; i++) {
      const d = bestDist[i];
      if (d === undefined) throw missingDevice(i);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    const next = remaining[bi];
    if (next === undefined) throw missingDevice(bi);
    remaining.splice(bi, 1);
    bestDist.splice(bi, 1);
    totalMm += bd;
    for (let i = 0; i < remaining.length; i++) {
      const pt = remaining[i];
      const best = bestDist[i];
      if (pt === undefined || best === undefined) throw missingDevice(i);
      const d = manhattan3Mm(next, pt);
      if (d < best) bestDist[i] = d;
    }
  }
  return totalMm > 0 ? totalMm / MM_PER_M : null;
}

function hots(elements: Elements, link: ServiceLink): number {
  const built = linkConstruction(elements, link);
  if (link.source.positions.length > 0) return link.source.positions.length;
  if (built.feederType?.poles) return built.feederType.poles;
  let maxPoles = 0;
  for (const m of link.members) {
    const member = elements[m.elementId];
    if (member?.kind === "part") {
      const p = electricalConnectorOf(elements, member, m.connector)?.poles ?? 0;
      if (p > maxPoles) maxPoles = p;
    }
  }
  if (maxPoles > 0) return maxPoles;
  return link.role === "branch" ? 1 : 3;
}

function effectiveConductors(elements: Elements, link: ServiceLink): ConductorSet | null {
  const explicit = linkConstruction(elements, link).conductors;
  if (explicit) return explicit;
  if (link.role !== "branch" || isSpareBranch(link)) return null;
  const ratingA = electricalLinkDesign(link)?.ratingA;
  if (ratingA === undefined || !Number.isFinite(ratingA) || ratingA <= 0) return null;
  // The newest edition's standard rules, by id: the list also holds occupancy variants and profiles.
  const newest = NEC_EDITIONS.at(-1);
  if (newest === undefined) throw new Error("No NEC edition is available to size conductors.");
  const min = projectBranchMinimum(elements, link, ratingA, necRulesFor(newest).conductorsFor?.(ratingA, "cu"));
  if (!min) return null;
  const poles = hots(elements, link);
  return {
    sets: 1,
    phaseSize: min.phaseSize,
    ...(poles === 1 ? { neutralSize: min.phaseSize } : {}),
    ...(min.groundSize ? { groundSize: min.groundSize } : {}),
    material: "cu",
  };
}

/** Where a link's one-way run length comes from: typed, its drawn conduit, or an estimate and why. */
type RunBasis =
  | { readonly kind: "entered" | "drawn"; readonly m: number }
  | { readonly kind: "estimated"; readonly m: number | null; readonly note: string };

/** A feeder with one set of conductors to one piece of equipment: the only links that follow their drawn conduit yet. */
function followsConduit(elements: Elements, link: ServiceLink): string | null {
  if (link.role !== "feeder" || link.members.length !== 1) return "The assigned conduit is used only for a feeder to one piece of equipment.";
  const sets = linkConstruction(elements, link).conductors?.sets ?? 1;
  return sets > 1 ? "The assigned conduit isn't used for parallel sets yet." : null;
}

function nameOf(elements: Elements, id: string): string {
  const el = elements[id];
  return el?.kind === "part" ? partLabelOf(elements, el) : id;
}

function runBasis(elements: Elements, link: ServiceLink): RunBasis {
  const lengthFt = electricalLinkDesign(link)?.lengthFt;
  if (lengthFt !== undefined && Number.isFinite(lengthFt) && lengthFt > 0) return { kind: "entered", m: lengthFt * M_PER_FT };
  const assigned = (link.realizedBy?.length ?? 0) > 0;
  const notFollowed = assigned ? followsConduit(elements, link) : null;
  let why = assigned ? notFollowed : "No conduit is assigned.";
  if (assigned && notFollowed === null) {
    const route = assignedRoute(elements, link, { runs: "assigned conduit" });
    if (route.status === "complete") return { kind: "drawn", m: route.lengthMm / MM_PER_M };
    why = route.status === "incomplete" ? route.reason : "No conduit is assigned.";
  }
  const [member, ...more] = link.members;
  const between = member && !more.length
    ? `the right-angle distance from ${nameOf(elements, link.source.elementId)} to ${nameOf(elements, member.elementId)}`
    : `right-angle runs from ${nameOf(elements, link.source.elementId)} to its ${link.members.length} connections`;
  return { kind: "estimated", m: geometricRunLengthM(elements, link), note: `Estimated as ${between}. ${why ?? ""}`.trim() };
}

export const ELECTRICAL_MEASURE_RULE: MeasureRuleDef = {
  id: "electrical.conductors",
  label: "Circuits and feeders",
  kinds: ["service_link"],
  appliesTo: (el) => isElectricalLink(el),
  measures: [
    { key: "qto.conductor_length", kind: "length", unit: "m", from: "one-way length × phase and neutral conductors × sets, plus extra conductors × their segment lengths", label: "Conductor length", primary: true },
    { key: "qto.ground_length", kind: "length", unit: "m", from: "one-way length × sets", label: "Ground length" },
    { key: "qto.length", kind: "length", unit: "m", from: "one-way length as entered, else the assigned conduit's centerline with its bends when it is a one-set feeder's whole route (no allowance for tails or slack), else 3D Manhattan run from source to connected members", label: "Run length" },
    { key: "qto.count", kind: "count", unit: "ea", from: "one per circuit or feeder", label: "Count" },
  ],
  sizeGroup(el, elements) {
    if (!isElectricalLink(el)) return null;
    const c = effectiveConductors(elements, el);
    return c ? `#${parseConductorSize(c.phaseSize) ?? c.phaseSize} ${c.material.toUpperCase()}` : null;
  },
  /** Feeder type catalog record plus source, connected members, their levels and member types so geometry/catalog edits re-measure automatically. */
  reads(el, elements) {
    if (!isElectricalLink(el)) return [];
    const ids: string[] = [];
    const seen = new Set<string>();
    const push = (id: string | undefined) => {
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    };
    if (hasExtraConductors(el)) for (const id of el.realizedBy ?? []) push(id);
    const lengthFt = electricalLinkDesign(el)?.lengthFt;
    const typed = lengthFt !== undefined && Number.isFinite(lengthFt) && lengthFt > 0;
    if (!typed && el.realizedBy?.length && followsConduit(elements, el) === null) for (const id of assignedRouteReads(elements, el)) push(id);
    const design = electricalLinkDesign(el);
    if (el.role === "branch" && el.members.length && !design?.conductors && !design?.feederType) {
      push(branchWireReadId(elements, design?.ratingA));
    }
    const mark = design?.feederType?.trim();
    if (mark) push(catalogElementId("feeder_type", mark));
    const src = elements[el.source.elementId];
    push(el.source.elementId);
    if (src?.kind === "part") {
      push(src.levelId);
      // Its name, in an estimate's note, can come from its type.
      push(src.typeId);
    }
    for (const m of el.members) {
      push(m.elementId);
      const mp = elements[m.elementId];
      if (mp?.kind === "part") {
        push(mp.levelId);
        push(mp.typeId);
      }
    }
    return ids;
  },
  measure(el, elements) {
    if (!isElectricalLink(el)) return {};
    const out: Record<string, number> = { "qto.count": 1 };
    const run = runBasis(elements, el).m;
    if (run === null) return out;
    out["qto.length"] = run;
    const c = effectiveConductors(elements, el);
    if (!c) return out;
    const sets = Math.max(1, c.sets);
    const extras = extraInventory(elements, el);
    // A partial wire total would silently omit an unreadable segment.
    if (typeof extras !== "string") {
      out["qto.conductor_length"] = run * sets * (hots(elements, el) + (c.neutralSize ? 1 : 0)) + (extras?.lengthMm ?? 0) / MM_PER_M;
    }
    if (c.groundSize) out["qto.ground_length"] = run * sets;
    return out;
  },
  /** An estimated run length, in words, on every quantity it gives: the kernel keeps only those measured. */
  assumed(el, elements): Readonly<Record<string, string>> {
    if (!isElectricalLink(el)) return {};
    const basis = runBasis(elements, el);
    if (basis.kind !== "estimated") return {};
    return { "qto.length": basis.note, "qto.conductor_length": basis.note, "qto.ground_length": basis.note };
  },
};
