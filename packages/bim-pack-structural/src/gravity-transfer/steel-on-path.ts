// SPDX-License-Identifier: Apache-2.0
import { derivedId, type BimElement, type UnitSystem, type Vec2 } from "@permitzip/bim-kernel";
import type { CfsDeckMember, CfsDeckSupport } from "../cfs/cfs-deck-members";
import { cfsDeckLayout, cfsDeckOf } from "../cfs/cfs-deck-from-model";
import { cfsDeckKind, readCfsDeckSettings } from "../cfs/cfs-deck-settings";
import { cfsPurlinLayoutOf, cfsPurlinsOf } from "../cfs/cfs-purlin-from-model";
import type { PurlinLine } from "../cfs/cfs-purlin-layout";
import { isCfsPurlins, readCfsPurlinSettings, type CfsPurlinLayout } from "../cfs/cfs-purlin-settings";
import { pick } from "../cfs/plane-frame";
import type { RoofTrussFit } from "../truss-fit";
import type { RoofLoadedArea } from "../wood-roof/roof-framing-from-model";
import type { Ply } from "./transfer-from-model";
import type { PostNode } from "./transfer-engine";

/**
 * Cold-formed steel floor and roof framing as the gravity path reads it: the
 * same laid members its own checks use, each with what it bears on and where.
 * The path is material-neutral, so nothing about strength comes with them.
 */

export interface SteelOnPath {
  readonly kind: "floor" | "roof";
  readonly hostId: string | null;
  readonly supports: readonly string[];
  readonly plies: readonly Ply[];
  readonly posts: readonly PostNode[];
  /** Ridges on ties: they close the rafters' ends and carry nothing. */
  readonly ridgeBoards: readonly { readonly key: string; readonly a: Vec2; readonly b: Vec2 }[];
  readonly trusses: readonly RoofTrussFit[];
  readonly planes: readonly RoofLoadedArea[];
  readonly members: number;
  readonly complete: boolean;
  /** Why part of it isn't framed, in its own words. */
  readonly why: string | null;
  readonly duplicateOf: string | null;
  readonly dependsOn: readonly string[];
}

/** A member runs on past its end support this far, clear of the seat, before it counts as an overhang. */
const PAST_SEAT_MM = 25;
const POST = /:post$/;

export function steelOnPath(elements: Readonly<Record<string, BimElement>>, set: BimElement, units?: UnitSystem): SteelOnPath | null {
  if (isCfsPurlins(set)) return purlinsOnPath(elements, set);
  const kind = cfsDeckKind(set);
  if (!kind) return null;
  const { settings } = readCfsDeckSettings(set);
  const supports = (kind === "floor" ? settings.floor?.supports : settings.roof?.supports) ?? settings.trusses?.supports ?? [];
  const base = { kind, hostId: settings.hostId, supports };
  const laid = settings.trusses ? null : cfsDeckLayout(elements, set);
  if (!laid) {
    const read = cfsDeckOf(elements, set, units);
    return { ...base, plies: [], posts: [], ridgeBoards: [], planes: [], trusses: read?.trusses ?? [], members: 0, complete: read?.complete ?? false, why: read?.findings.find((f) => f.severity === "error" || f.incomplete)?.message ?? null, duplicateOf: read?.duplicateOf ?? null, dependsOn: read?.dependsOn ?? [] };
  }
  const { members } = laid;
  return {
    ...base, trusses: [], duplicateOf: null, complete: laid.complete, why: laid.why, planes: laid.planes, members: members.length,
    plies: members.flatMap((m) => ply(m, kind)),
    posts: posts(members.filter((m) => m.role === "post"), set.id),
    ridgeBoards: members.filter((m) => m.role === "ridge_board" && m.ply === 1).map((m) => ({ key: m.beam, a: m.a, b: m.b })),
    dependsOn: [...(settings.hostId ? [settings.hostId] : []), ...laid.reads],
  };
}

/** What the path calls a steel wall's own weight. */
export const ownWeightId = (wallId: string): string => derivedId(`own-weight~${wallId}`);

const at = (s: CfsDeckSupport): "post" | "hung" | "bearing" => (POST.test(s.id) ? "post" : s.end === "hung" ? "hung" : "bearing");

function ply(m: CfsDeckMember, kind: "floor" | "roof"): Ply[] {
  if (m.role === "post" || m.role === "strap" || m.role === "ridge_board" || m.role === "rafter_tie" || m.role === "blocking" || m.role === "rim_track" || m.role === "band_track") return [];
  const first = m.supports[0];
  const last = m.supports.length > 1 ? m.supports[m.supports.length - 1] : undefined;
  const plan = Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y);
  const past = (mm: number, s: CfsDeckSupport | undefined) => (kind === "floor" && s && s.end === "seat" && mm - s.bearingMm / 2 > PAST_SEAT_MM ? mm : 0);
  const overhang = [past(first?.atMm ?? 0, first), past(plan - (last?.atMm ?? plan), last)] as const;
  const inner = m.supports.slice(1, -1);
  return [{
    id: m.id, key: m.key, beam: m.beam, role: m.role, bearsOn: [first?.id ?? "nothing", last?.id ?? "nothing"], ...(m.openingId ? { openingId: m.openingId } : {}), ...(m.role === "girder" && m.carrierId ? { girderId: m.carrierId } : {}), ...(m.facetId ? { facetId: m.facetId } : {}),
    p0: m.a, p1: m.b, width: m.widthMm, outline: m.outline, baseZ: m.zMin, topZ: m.zMax, ...(kind === "roof" ? { top: m.top } : {}),
    ends: [first ? at(first) : "missing", last ? at(last) : "missing"],
    ...(first && last ? { bearAtMm: [first.atMm, last.atMm] as const } : {}),
    ...(inner.length ? { between: inner.map((s) => ({ on: s.id, atMm: s.atMm })) } : {}),
    ...(overhang.some((x) => x > 0) ? { overhang } : {}),
    ...(m.plies > 1 ? { assembly: `${m.plies}-${m.designation}`, pack: m.beam } : {}),
  }];
}

/** One post for each pair: the load is on both. */
function posts(members: readonly CfsDeckMember[], setId: string): PostNode[] {
  const by = new Map<string, CfsDeckMember[]>();
  for (const m of members) by.set(m.beam, [...(by.get(m.beam) ?? []), m]);
  return [...by].flatMap(([beam, all]): PostNode[] => {
    const lead = all[0];
    if (!lead) return [];
    const n = all.length;
    const corners = all.flatMap((m) => m.outline);
    const size = (of: (p: Vec2) => number) => Math.max(...corners.map(of)) - Math.min(...corners.map(of));
    return [{
      kind: "post", id: lead.id, label: beam, setId, at: { x: all.reduce((s, m) => s + m.a.x / n, 0), y: all.reduce((s, m) => s + m.a.y / n, 0) },
      baseZ: lead.zMin, topZ: lead.zMax, size: n > 1 ? `${n}-${lead.designation}` : lead.designation, widthMm: size((p) => p.x), depthMm: size((p) => p.y),
    }];
  });
}

/** Purlins as the roof's own area members. Null for girts: a wall's wind isn't on the gravity path. */
function purlinsOnPath(elements: Readonly<Record<string, BimElement>>, set: BimElement): SteelOnPath | null {
  const { hostId, layout } = readCfsPurlinSettings(set).settings;
  if (hostId && elements[hostId]?.kind === "wall") return null;
  const base = { kind: "roof" as const, hostId, supports: layout?.supports ?? [], posts: [], ridgeBoards: [], trusses: [] };
  const laid = cfsPurlinLayoutOf(elements, set);
  if (!laid || !layout) {
    const read = cfsPurlinsOf(elements, set);
    return { ...base, plies: [], planes: [], members: 0, complete: false, why: read?.findings.find((f) => f.severity === "error")?.message ?? null, duplicateOf: read?.duplicateOf ?? null, dependsOn: read?.dependsOn ?? [] };
  }
  const why = laid.findings.find((f) => f.severity === "error" || f.incomplete)?.message ?? null;
  return {
    ...base, planes: laid.planes, members: laid.lines.length, complete: !why && laid.lines.length > 0, why, duplicateOf: null, dependsOn: [...(hostId ? [hostId] : []), ...laid.reads],
    plies: laid.lines.flatMap((x) => purlinPlies(set.id, layout, x)).map((p) => { const top = laid.planePlanes.get(p.facetId ?? ""); return top ? { ...p, top } : p; }),
  };
}

/** Pieces that only meet are apart. Pieces lapped or run through are one member of one stiffness, as the path takes every member that runs on. */
function purlinPlies(setId: string, l: CfsPurlinLayout, x: PurlinLine): Ply[] {
  const meets = (k: number) => (Array.isArray(l.joints) ? l.joints[k - 1] : l.joints) === "meet";
  const out: Ply[] = [];
  const last = x.supports.length - 1;
  const { along, up, out: face } = x.axes;
  const deep = Math.max(...l.sections.map((s) => s.depthIn)) * 25.4;
  const wide = Math.max(...l.sections.map((s) => s.thicknessIn)) * 25.4;
  let first = 0;
  for (let k = 1; k <= last; k++) {
    if (k < last && !meets(k)) continue;
    const from = first === 0 ? 0 : pick(x.supports, first).atMm;
    const to = k === last ? x.lengthMm : pick(x.supports, k).atMm;
    // On the web's line at the underside, where it bears.
    const at = (d: number, v = 0): Vec2 => ({ x: x.start.x + along.x * d + up.x * v - face.x * deep, y: x.start.y + along.y * d + up.y * v - face.y * deep });
    const key = out.length || k < last ? `${x.key}.${out.length + 1}` : x.key;
    const inner = x.supports.slice(first + 1, k);
    const overhang = [first === 0 ? x.overhangMm[0] : 0, k === last ? x.overhangMm[1] : 0] as const;
    out.push({
      id: derivedId(`${setId}~${key}`), key, role: "roof_purlin", bearsOn: [pick(x.supports, first).id, pick(x.supports, k).id], facetId: x.plane,
      p0: at(from), p1: at(to), width: wide, outline: [at(from, -wide / 2), at(to, -wide / 2), at(to, wide / 2), at(from, wide / 2)],
      baseZ: x.start.z - face.z * deep, topZ: x.start.z, ends: ["bearing", "bearing"], bearAtMm: [pick(x.supports, first).atMm - from, pick(x.supports, k).atMm - from],
      ...(inner.length ? { between: inner.map((s) => ({ on: s.id, atMm: s.atMm - from })) } : {}), ...(overhang.some((v) => v > 0) ? { overhang } : {}),
    });
    first = k;
  }
  return out;
}
