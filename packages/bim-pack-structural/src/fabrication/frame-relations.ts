// SPDX-License-Identifier: Apache-2.0
import type { ExpectedJob } from "./frame-checks";
import type { Vec3 } from "./frame-joints";
import { LINK_WORDS } from "./frame-link";
import { jobBolts, jobParts, jobWelds, type JobBolt } from "./frame-parts";

/**
 * What holds what in a job: the two members of each connection, the two pieces each weld, group of bolts or anchor rod
 * holds together, and which pieces leave the shop as one. A piece that is withheld is not in the files. A relation that
 * needs it is then not written with one end missing. It is listed as open, with the piece it lacks and why.
 */
export interface JobRelation { readonly id: string; readonly kind: string; readonly relating: string; readonly related: string; readonly by: readonly string[] }
export interface OpenRelation { readonly id: string; readonly kind: string; readonly missing: readonly string[]; readonly why: string }
export interface JobAssembly { readonly id: string; readonly main: string; /** Every piece, shop bolt and shop weld in it, its main piece first. One alone is no assembly in the 3D model file. */ readonly holds: readonly string[] }
export interface JobRelations {
  readonly relations: readonly JobRelation[]; readonly open: readonly OpenRelation[]; readonly assemblies: readonly JobAssembly[];
  /** What leaves the shop in no assembly, or is not the steel shop's at all. */
  readonly loose: readonly { readonly id: string; readonly why: string }[];
}
export const assemblyId = (main: string): string => `${main}/assembly`;
/** The pieces a bolt goes through, from its head on. */
export function fastenedBy(b: JobBolt): readonly string[] {
  const along = (p: Vec3): number => (p[0] - b.start[0]) * b.runs[0] + (p[1] - b.start[1]) * b.runs[1] + (p[2] - b.start[2]) * b.runs[2];
  return [...b.holes].sort((p, q) => along(p.at) - along(q.at)).map((h) => h.piece);
}

export function jobRelations(e: ExpectedJob): JobRelations {
  const parts = jobParts(e), bolts = jobBolts(e), welds = jobWelds(e), there = new Set([...e.members.map((m) => m.member.id), ...parts.map((p) => p.id)]), relations: JobRelation[] = [], open: OpenRelation[] = [];
  const add = (r: JobRelation): void => {
    const missing = [r.relating, r.related].filter((id) => !there.has(id));
    if (missing.length) open.push({ id: r.id, kind: r.kind, missing, why: `${missing.join(" and ")} is withheld, so the files do not have it` }); else relations.push(r);
  };
  // A joint can hold two designs, one for its flanges and one for its web. It is one connection.
  const joints = new Map<string, Omit<JobRelation, "by">>();
  for (const l of e.links) joints.set(l.key, { id: l.key, kind: LINK_WORDS[l.kind], relating: l.members[1], related: l.members[0] });
  for (const j of e.joints) if (!joints.has(j.key)) joints.set(j.key, { id: j.key, kind: "single plate", relating: j.support, related: j.beam });
  for (const j of joints.values()) add({ ...j, by: [...parts, ...bolts, ...welds].filter((p) => p.joint === j.id).map((p) => p.id) });
  // A column stands on its plate by their weld alone. The rods hold the plate, and go into concrete that is not in these files.
  for (const b of e.bases) {
    add({ id: b.key, kind: "column base", relating: b.plateId, related: b.column, by: welds.filter((w) => w.joint === b.key).map((w) => w.id) });
    b.rodTops.forEach((_, i) => add({ id: `${b.key}/rod-${i + 1}`, kind: "anchor rod", relating: b.plateId, related: b.washerIds[i] ?? "", by: [`${b.key}/rod-${i + 1}`] }));
    open.push({ id: `${b.key}/rods`, kind: "anchor rods in their footing", missing: ["the footing"], why: "the files hold steel only, so the concrete the rods are cast in is not in them" });
  }
  for (const w of welds) add({ id: w.id, kind: "weld", relating: w.between[0], related: w.between[1], by: [w.id] });
  // Bolts that hold the same two pieces together in one joint are one relation. A bolt through three pieces is in two.
  const groups = new Map<string, { readonly joint: string; readonly a: string; readonly b: string; readonly by: string[] }>();
  for (const b of bolts) { const through = fastenedBy(b); for (const [i, a] of through.slice(0, -1).entries()) { const z = through[i + 1] ?? "", k = `${b.joint}|${a}|${z}`, g = groups.get(k); if (g) g.by.push(b.id); else groups.set(k, { joint: b.joint, a, b: z, by: [b.id] }); } }
  const nth = new Map<string, number>();
  for (const g of groups.values()) { const n = (nth.get(g.joint) ?? 0) + 1; nth.set(g.joint, n); add({ id: `${g.joint}/bolts${n > 1 ? `-${n}` : ""}`, kind: "bolts", relating: g.a, related: g.b, by: g.by }); }

  const main = (id: string): string => parts.find((p) => p.id === id)?.shipsOn ?? id, holds = new Map(e.members.map((m): [string, string[]] => [m.member.id, [m.member.id]])), loose: { id: string; why: string }[] = [];
  const put = (id: string, on: string | null, why: string): void => { const own = on === null ? undefined : holds.get(on); if (own) own.push(id); else loose.push({ id, why: on === null ? why : `${on}, the member it leaves the shop on, is withheld` }); };
  for (const p of parts) put(p.id, p.shipsOn, p.role === "plate washer" ? "goes on its anchor rod at the site" : "is bolted on at the site");
  for (const b of bolts) put(b.id, b.shop ? main(b.through[0] ?? "") : null, "is put in at the site");
  for (const b of e.bases) b.rodTops.forEach((_, i) => put(`${b.key}/rod-${i + 1}`, null, "is cast in the concrete by others"));
  for (const w of welds) put(w.id, main(w.between[1]), "");
  return { relations, open, loose, assemblies: [...holds].map(([m, all]) => ({ id: assemblyId(m), main: m, holds: all })) };
}
