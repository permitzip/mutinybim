// SPDX-License-Identifier: Apache-2.0
import type { IfcFacts, IfcProperty } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import { fabricationGlobalId, relationKey } from "./frame-identity";
import { jobBolts, jobHoles, jobParts, jobWelds } from "./frame-parts";
import { fastenedBy, jobRelations } from "./frame-relations";

/**
 * What the 3D model file says of the job besides its shapes: which model element or design each thing comes from, which
 * pieces a bolt or a weld joins, which bolt a hole is for, and which two members a connection holds. The shapes are the
 * drawing code's own, and the file is read back against both. Standard property names are used where the standard has one.
 */
const label = (name: string, value: string): IfcProperty => [name, "IFCLABEL", value], length = (name: string, value: number): IfcProperty => [name, "IFCPOSITIVELENGTHMEASURE", value], count = (name: string, value: number): IfcProperty => [name, "IFCCOUNTMEASURE", value];
export const FABRICATION_SET = "Mutiny_Fabrication";
export const copeId = (member: string, end: "start" | "end"): string => `${member}/${end}/top-cope`;

/** Where the whole file comes from. */
export interface FileOrigin { readonly model: string; readonly revision: number; readonly complete: boolean; readonly issue: { readonly revision: string; readonly date: string; readonly note: string } | null }
export const provenance = (o: FileOrigin): readonly IfcProperty[] => [
  label("Status", "NOT FOR FABRICATION"), label("SourceModel", o.model), ["SourceModelRevision", "IFCINTEGER", o.revision], label("Scope", o.complete ? "every member asked for" : "PARTIAL: some members are withheld"),
  ...(o.issue ? [label("IssueRevision", o.issue.revision), label("IssueDate", o.issue.date), label("IssueNote", o.issue.note)] : []),
];
export function ifcFacts(e: ExpectedJob, whole: FileOrigin, turnDeg: number): IfcFacts {
  const modelId = whole.model;
  const parts = jobParts(e), bolts = jobBolts(e), welds = jobWelds(e), about = new Map<string, readonly (readonly [string, readonly IfcProperty[]])[]>(), kinds = new Map<string, string>(), shipsWith = new Map<string, string>();
  const there = new Set([...e.members.map((m) => m.member.id), ...parts.map((p) => p.id)]);
  const main = (id: string): string => parts.find((p) => p.id === id)?.shipsOn ?? id, from = (joint: string, design: { readonly basis: string; readonly document: string; readonly revision: string }) => [label("Connection", joint), label("DesignBasis", design.basis), label("DesignDocument", design.document), label("DesignRevision", design.revision)];
  const design = new Map([...e.joints.map((j) => [j.key, j.spec.design] as const), ...e.bases.map((b) => [b.key, b.spec.design] as const), ...e.links.map((l) => [l.key, l.spec.design] as const)]), origin = (joint: string) => { const d = design.get(joint); return d ? from(joint, d) : [label("Connection", joint)]; };
  for (const m of e.members) about.set(m.member.id, [[FABRICATION_SET, [label("SourceModel", modelId), label("SourceElement", m.member.id), label("SectionSource", m.member.section.source)]]]);
  for (const p of parts) { kinds.set(p.id, p.role); about.set(p.id, [[FABRICATION_SET, [label("SourceModel", modelId), ...origin(p.joint), label("PartRole", p.role), label("Attached", p.shipsOn === null ? "ships loose" : !there.has(p.shipsOn) ? "goes on a withheld member" : p.weldSize === null ? "bolted in the shop" : "welded in the shop")]]]); }
  for (const b of bolts) {
    const f = b.fastening;
    if (b.shop) shipsWith.set(b.id, main(b.through[0] ?? ""));
    about.set(b.id, [[FABRICATION_SET, [...origin(b.joint), label("Joins", fastenedBy(b).join(", ")), label("Holes", b.holes.map((h) => h.id).join(", ")), length("GripLength", b.grip), label("Shape", "shank only"), ...(f.nutGrade ? [label("NutGrade", f.nutGrade)] : []), ...(f.washerGrade && f.washersPerBolt ? [label("WasherGrade", f.washerGrade)] : []), ...(f.installation ? [label("Installation", f.installation)] : [])]],
      ["Pset_MechanicalFastenerBolt", [length("ThreadDiameter", b.diameter), ...(f.nutsPerBolt === undefined ? [] : [count("NutsCount", f.nutsPerBolt)]), ...(f.washersPerBolt === undefined ? [] : [count("WashersCount", f.washersPerBolt)])]]]);
  }
  for (const b of e.bases) for (let i = 0; i < b.rodTops.length; i++) about.set(`${b.key}/rod-${i + 1}`, [[FABRICATION_SET, [...from(b.key, b.spec.design), label("Joins", [b.plateId, b.washerIds[i] ?? ""].join(", ")), label("Holes", [`${b.key}/plate/hole-${i + 1}`, `${b.key}/washer-${i + 1}/hole-1`].join(", ")), length("GroutThickness", b.spec.groutThickness)]], ["Pset_MechanicalFastenerAnchorBolt", [length("AnchorBoltLength", b.rodLengthMm), length("AnchorBoltDiameter", b.spec.rodDiameter), length("AnchorBoltProtrusionLength", b.spec.rodProjection)]]]);
  for (const w of welds) { shipsWith.set(w.id, main(w.between[1])); about.set(w.id, [[FABRICATION_SET, [...origin(w.joint), label("Joins", w.between.join(", ")), label("Sides", w.sides === "around" ? "all around" : "both sides")]], ["Pset_FastenerWeld", [length("WeldLegLength", w.size)]]]); }
  // A withheld piece is not in the file, so no hole in it can be.
  const { relations, assemblies } = jobRelations(e), held = jobHoles(e).filter((h) => there.has(h.piece));
  const rods = e.bases.flatMap((b) => b.rodTops.map((_, i) => `${b.key}/rod-${i + 1}`)), copes = e.members.flatMap((m) => (m.piece.copes ?? []).map((c) => copeId(m.member.id, c.end)));
  return {
    turnDeg, project: provenance(whole), about: [...about].map(([id, sets]) => ({ id, sets })), kinds: [...kinds], shipsWith: [...shipsWith],
    holes: held.map((h) => ({ id: h.id, piece: h.piece, at: h.at, bolt: h.bolt, type: h.type })), joints: relations,
    globalIds: [...there, ...assemblies.map((a) => a.id), ...held.map((h) => h.id), ...copes, ...bolts.map((b) => b.id), ...rods, ...welds.map((w) => w.id), ...relations.map((r) => relationKey(r.id))].map((id) => [id, fabricationGlobalId(modelId, id)] as const),
  };
}
