// SPDX-License-Identifier: Apache-2.0
import { importedIfcGlobalId, isUuid, preferredIfcGlobalId, projectNamespace, sameCanonicalJson, sha384Digest, utf8Bytes } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import { z } from "zod";
import type { Check } from "./checks";
import type { FrameCoreResult } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import { fabricationGlobalId, relationKey } from "./frame-identity";
import { copeId, type FileOrigin } from "./frame-ifc-facts";
import type { MemberState, Vec3 } from "./frame-joints";
import type { JobFile } from "./frame-manifest";
import { jobBolts, jobHoles, jobParts, jobWelds } from "./frame-parts";
import { jobRelations } from "./frame-relations";
import type { DrawingRow } from "./frame-reports";

/**
 * The job's identity map: every member, plate, angle, hole, cope, bolt, rod, weld, assembly and connection under the one
 * ID Mutiny gives it, with what it has in each file. That ID is the same in the model's own 3D fabrication view, the
 * manifest and the IFC file, and it stays from one issue to the next. Marks and drawing numbers can change, so they only
 * point at it. Nobody has to read a drawing to follow a bolt back to its beam.
 */
export const IDENTITY_VERSION = 0;
const text = z.string(), digest = z.string().regex(/^[0-9a-f]{96}$/), missing = z.array(text);
const THING = z.looseObject({
  id: text, kind: text, state: z.enum(["included", "withheld"]), reasons: missing,
  /** In the fabrication IFC file. Nothing for what is withheld. */
  ifc: z.looseObject({ entity: text, globalId: text }).nullable(),
  /** The model element it is made from: for a member itself, and for anything at a connection the two it is between. */
  elements: z.array(text), version: z.number().nullable(),
  /** The same member in the design model's own IFC file. Only a member has one. */
  design: z.looseObject({ globalId: text, basis: z.enum(["imported", "element_id", "derived"]) }).nullable(),
  connection: text.nullable(), assembly: text.nullable(), /** What it holds together, is cut in or is made of. */ of: z.array(text),
  mark: text.nullable(), drawings: z.array(text), machineFiles: z.array(text),
  /** What it is, apart from where it is. Two issues with the same digest hold the same steel. */
  shape: digest.nullable(), material: digest.nullable(), place: digest.nullable(),
});
const IDENTITY_MAP: z.ZodType<IdentityMap> = z.looseObject({
  status: z.literal("NOT FOR FABRICATION"), mapVersion: z.literal(IDENTITY_VERSION),
  model: z.looseObject({ id: text, revision: z.number() }), complete: z.boolean(),
  issue: z.looseObject({ revision: text, date: text, note: text }).nullable(), marks: text, designIfc: text,
  things: z.array(THING), relations: z.array(z.looseObject({ id: text, globalId: text, kind: text, relating: text, related: text, by: z.array(text) })),
  open: z.array(z.looseObject({ id: text, kind: text, missing, why: text })), loose: z.array(z.looseObject({ id: text, why: text })),
  drawings: z.array(z.looseObject({ number: text, revision: text, title: text, file: text })), files: z.looseObject({ model: text, manifest: text }),
});
export interface IdentityThing {
  readonly id: string; readonly kind: string; readonly state: "included" | "withheld"; readonly reasons: readonly string[];
  readonly ifc: { readonly entity: string; readonly globalId: string } | null; readonly elements: readonly string[]; readonly version: number | null;
  readonly design: { readonly globalId: string; readonly basis: "imported" | "element_id" | "derived" } | null;
  readonly connection: string | null; readonly assembly: string | null; readonly of: readonly string[];
  readonly mark: string | null; readonly drawings: readonly string[]; readonly machineFiles: readonly string[];
  readonly shape: string | null; readonly material: string | null; readonly place: string | null;
}
export interface IdentityMap {
  readonly status: "NOT FOR FABRICATION"; readonly mapVersion: typeof IDENTITY_VERSION; readonly model: { readonly id: string; readonly revision: number }; readonly complete: boolean;
  readonly issue: FileOrigin["issue"]; readonly marks: string; readonly designIfc: string; readonly things: readonly IdentityThing[];
  readonly relations: readonly { readonly id: string; readonly globalId: string; readonly kind: string; readonly relating: string; readonly related: string; readonly by: readonly string[] }[];
  readonly open: readonly { readonly id: string; readonly kind: string; readonly missing: readonly string[]; readonly why: string }[]; readonly loose: readonly { readonly id: string; readonly why: string }[];
  readonly drawings: readonly { readonly number: string; readonly revision: string; readonly title: string; readonly file: string }[]; readonly files: { readonly model: string; readonly manifest: string };
}

const fine = (v: unknown): unknown => (typeof v === "number" ? Number(v.toFixed(3)) + 0 : Array.isArray(v) ? v.map(fine) : v), digestOf = (...v: readonly unknown[]): string => sha384Digest(utf8Bytes(JSON.stringify(fine([...v])))).replace(/^sha384:/, "");
/** Ways need more places than lengths: a hundredth of a degree moves a long member's far end. */
const ways = (...v: readonly Vec3[]): readonly string[] => v.flatMap((w) => w.map((k) => (Math.abs(k) < 5e-9 ? 0 : k).toFixed(8)));

export interface IdentityInput { readonly model: ModelState; readonly origin: FileOrigin; readonly members: readonly MemberState[]; /** In the model's axes. */ readonly expected: ExpectedJob; readonly core: Pick<FrameCoreResult, "marks" | "assemblies">; readonly files: readonly JobFile[]; readonly drawings: readonly DrawingRow[]; readonly manifest: string }

export function identityMap({ model, origin, members, expected: e, core, files, drawings, manifest }: IdentityInput): IdentityMap {
  const { relations, open, loose, assemblies } = jobRelations(e), space = projectNamespace(origin.model), held = new Map(assemblies.flatMap((a) => a.holds.map((id) => [id, a] as const))), mark = new Map(core.marks.flatMap((m) => m.ids.map((id) => [id, m.mark] as const))), asm = new Map(core.assemblies.flatMap((a) => a.ids.map((id) => [id, a.mark] as const)));
  const numbers = new Map(drawings.map((d) => [d.file, d.number])), sheets = (...kinds: readonly JobFile["shows"][]) => (of?: string): readonly string[] => files.flatMap((f) => (kinds.includes(f.shows) && (of === undefined || f.of.includes(of)) ? [numbers.get(f.name) ?? f.name] : [])), once = (v: readonly string[]): readonly string[] => [...new Set(v)];
  const pieceSheets = (id: string): readonly string[] => { const m = mark.get(id), a = asm.get(held.get(id)?.main ?? id); return once([...(m === undefined ? [] : sheets("piece")(m)), ...(a === undefined ? [] : sheets("assembly")(a)), ...sheets("plan", "elevation")()]); }, cut = (id: string): readonly string[] => { const m = mark.get(id); return m === undefined ? [] : files.filter((f) => (f.shows === "machine_file" || f.shows === "cutting_file") && f.of.includes(m)).map((f) => f.name); };
  const between = new Map<string, readonly string[]>([...e.joints.map((j) => [j.key, [j.beam, j.support]] as const), ...e.links.map((l) => [l.key, l.members] as const), ...e.bases.map((b) => [b.key, [b.column]] as const)]), included = new Map(e.members.map((m) => [m.member.id, m])), parts = jobParts(e), there = new Set([...included.keys(), ...parts.map((p) => p.id)]);
  const things: IdentityThing[] = [], put = (id: string, kind: string, entity: string, t: Partial<IdentityThing>): void => { things.push({ id, kind, state: "included", reasons: [], ifc: { entity, globalId: fabricationGlobalId(origin.model, id) }, elements: between.get(t.connection ?? "") ?? [], version: null, design: null, connection: null, assembly: null, of: [], mark: null, drawings: [], machineFiles: [], shape: null, material: null, place: null, ...t }); };
  const assembly = (id: string): string | null => { const a = held.get(id); return a && a.holds.length > 1 ? a.id : null; };
  for (const s of members) {
    const el = model.elements[s.id], m = included.get(s.id), design = el ? { globalId: preferredIfcGlobalId(el, space), basis: importedIfcGlobalId(el) ? "imported" as const : isUuid(s.id) ? "element_id" as const : "derived" as const } : null, same = { elements: [s.id], version: el?.version ?? null, design };
    if (!m) { things.push({ id: s.id, kind: s.member?.kind ?? el?.kind ?? "member", state: "withheld", reasons: s.reasons.length ? s.reasons : ["a connection of it is not ready"], ifc: null, ...same, connection: null, assembly: null, of: [], mark: null, drawings: [], machineFiles: [], shape: null, material: null, place: null }); continue; }
    const { member: b, piece: p } = m;
    put(s.id, b.kind, b.kind === "beam" ? "IFCBEAM" : "IFCCOLUMN", { ...same, assembly: assembly(s.id), mark: mark.get(s.id) ?? null, drawings: pieceSheets(s.id), machineFiles: cut(s.id), shape: digestOf(b.section.name, b.section.digest ?? "", Object.values(b.section.sizes), p.lengthMm, p.holes.map((h) => [h.x, h.y, h.diameter, h.face ?? "web"]), (p.copes ?? []).map((c) => [c.end, c.length, c.depth, c.radius])), material: digestOf(p.grade), place: digestOf(b.origin, m.startCut, ways(b.axes.x, b.axes.u, b.axes.v)) });
    for (const c of p.copes ?? []) put(copeId(s.id, c.end), "cope", "IFCOPENINGELEMENT", { elements: [s.id], assembly: assembly(s.id), of: [s.id], drawings: pieceSheets(s.id), machineFiles: cut(s.id), shape: digestOf(c.length, c.depth, c.radius), place: digestOf(c.end) });
  }
  for (const p of parts) put(p.id, p.role, p.section ? "IFCMEMBER" : "IFCPLATE", { connection: p.joint, assembly: assembly(p.id), mark: mark.get(p.id) ?? null, drawings: pieceSheets(p.id), machineFiles: cut(p.id), shape: digestOf(p.section?.name ?? "", p.section ? Object.values(p.section.sizes) : [], p.piece.lengthMm, p.piece.heightMm, p.piece.thicknessMm, p.piece.holes.map((h) => [h.x, h.y, h.diameter, h.face ?? ""])), material: digestOf(p.piece.grade), place: digestOf(p.at, ways(p.axes.x, p.axes.u, p.axes.v)) });
  const made = (id: string): boolean => there.has(id), ownSheets = (id: string): readonly string[] => { const a = held.get(id), m = a && asm.get(a.main); return m === undefined ? [] : sheets("assembly")(m); };
  for (const h of jobHoles(e)) if (made(h.piece)) put(h.id, "hole", "IFCOPENINGELEMENT", { connection: h.joint, assembly: assembly(h.piece), of: [h.piece, h.bolt], drawings: pieceSheets(h.piece), machineFiles: cut(h.piece), shape: digestOf(h.diameter), place: digestOf(h.at, ways(h.axis)) });
  for (const b of jobBolts(e)) put(b.id, b.shop ? "shop bolt" : "field bolt", "IFCMECHANICALFASTENER", { connection: b.joint, assembly: assembly(b.id), of: b.through.filter(made), drawings: b.shop ? ownSheets(b.id) : sheets("field")(), shape: digestOf(b.diameter, b.length), material: digestOf(b.grade), place: digestOf(b.start, ways(b.runs)) });
  for (const b of e.bases) b.rodTops.forEach((top, i) => { put(`${b.key}/rod-${i + 1}`, "anchor rod", "IFCMECHANICALFASTENER", { connection: b.key, of: [b.plateId, b.washerIds[i] ?? ""], drawings: sheets("anchor")(), shape: digestOf(b.spec.rodDiameter, b.rodLengthMm), material: digestOf(b.spec.rodGrade), place: digestOf(top) }); });
  const placeOf = new Map(things.map((q) => [q.id, q.place]));   // a weld all around is where the plate it joins is
  for (const w of jobWelds(e)) put(w.id, "weld", "IFCFASTENER", { connection: w.joint, assembly: assembly(w.id), of: w.between.filter(made), drawings: ownSheets(w.id), shape: digestOf(w.size, w.length, w.sides), place: w.line ? digestOf(w.line.at, ways(w.line.along, w.line.into)) : placeOf.get(w.between[1]) ?? null });
  for (const a of assemblies) if (a.holds.length > 1) put(a.id, "assembly", "IFCELEMENTASSEMBLY", { elements: [a.main], of: a.holds, mark: asm.get(a.main) ?? null, drawings: sheets("assembly")(asm.get(a.main) ?? "") });
  return {
    status: "NOT FOR FABRICATION", mapVersion: IDENTITY_VERSION, model: { id: origin.model, revision: origin.revision }, complete: origin.complete, issue: origin.issue,
    marks: "Provisional. A mark or drawing number can change from one issue to the next. An id or a GlobalId here does not.",
    designIfc: "design.globalId is the member's GlobalId in the design model's own IFC file where that file is written for a project with the model's ID. A project with another ID gives derived ones another value. imported and element_id ones are the same everywhere",
    things, relations: relations.map((r) => ({ ...r, globalId: fabricationGlobalId(origin.model, relationKey(r.id)) })), open, loose,
    drawings: drawings.map((d) => ({ number: d.number, revision: d.revision, title: d.title, file: d.file })), files: { model: files.find((f) => f.shows === "model")?.name ?? "", manifest },
  };
}

export function readIdentityMap(source: string): IdentityMap | { readonly problems: readonly string[] } {
  let stored: unknown = null;
  try { stored = JSON.parse(source); } catch { /* the schema says so below */ }
  const parsed = IDENTITY_MAP.safeParse(stored);
  return parsed.success ? parsed.data : { problems: [`the identity map is damaged at ${parsed.error.issues[0]?.path.join(".") || "its start"}`] };
}

/** Holds the finished map against the finished 3D model file and the other files: each thing once, and nothing it names missing. */
export function checkIdentityMap(source: string, inFile: ReadonlyMap<string, { readonly entity: string; readonly globalId: string }>, relationIds: ReadonlyMap<string, string>, files: readonly string[]): Check {
  const check = "The identity map has everything in the 3D model file once, with the same GlobalId, and names nothing that is missing", map = readIdentityMap(source);
  if ("problems" in map) return { check, problems: map.problems };
  const problems: string[] = [], no = (bad: boolean, words: string): void => { if (bad) problems.push(words); }, things = new Map(map.things.map((t) => [t.id, t])), named = new Set(files), numbers = new Set(map.drawings.map((d) => d.number)), connections = new Set(map.things.flatMap((t) => (t.connection === null ? [] : [t.connection])));
  no(things.size !== map.things.length, "two things in the map have one ID");
  for (const [id, f] of inFile) { const t = things.get(id); no(t?.ifc?.entity !== f.entity || t.ifc.globalId !== f.globalId, `${id} is in the 3D model file as ${f.entity} ${f.globalId}, and in the map as ${t?.ifc ? `${t.ifc.entity} ${t.ifc.globalId}` : "nothing"}`); }
  for (const t of map.things) {
    no(t.state === "included" ? !inFile.has(t.id) : t.ifc !== null || !t.reasons.length, `${t.id} is ${t.state} and ${inFile.has(t.id) ? "" : "not "}in the 3D model file`);
    for (const id of t.of) no(things.get(id)?.state !== "included", `${t.id} names ${id}, which is not in the files`);
    for (const id of t.elements) no(!things.has(id), `${t.id} comes from ${id}, which the map does not have`);
    no(t.assembly !== null && things.get(t.assembly)?.kind !== "assembly", `${t.id} is in ${t.assembly}, which is no assembly`);
    no(!t.elements.length || (t.kind !== "assembly" && t.state === "included" && t.kind !== "beam" && t.kind !== "column" && t.kind !== "cope" && t.connection === null), `${t.id} is traced to no member or connection`);
    for (const d of t.drawings) no(!numbers.has(d), `${t.id} is on drawing ${d}, which is not there`);
    for (const f of t.machineFiles) no(!named.has(f), `${t.id} is cut by ${f}, which is not there`);
  }
  no(map.relations.length !== relationIds.size || map.relations.some((r) => relationIds.get(r.id) !== r.globalId), "the map's relations are not those of the 3D model file");
  for (const r of map.relations) for (const id of [r.relating, r.related, ...r.by]) no(things.get(id)?.state !== "included", `${r.id} names ${id}, which is not in the files`);
  for (const f of [...map.drawings.map((d) => d.file), map.files.model]) no(!named.has(f), `the map names ${f}, which is not there`);
  for (const r of map.relations) no(r.kind !== "weld" && r.kind !== "bolts" && r.kind !== "anchor rod" && !connections.has(r.id), `${r.id} is a connection of nothing`);
  return { check, problems: problems.slice(0, 12) };
}

export interface IdentityTrace {
  readonly thing: IdentityThing; /** The members of the model it comes from. */ readonly sources: readonly IdentityThing[];
  /** The assembly it is in, with everything in it. Without one it stands alone or ships loose, which `loose` explains. */
  readonly assembly: IdentityThing | null; readonly holds: readonly IdentityThing[]; readonly loose: string | null;
  readonly connections: readonly { readonly id: string; readonly kind: string; readonly to: readonly string[]; readonly parts: readonly string[]; readonly fasteners: readonly string[]; readonly welds: readonly string[] }[];
  readonly relations: IdentityMap["relations"]; readonly open: IdentityMap["open"]; readonly drawings: IdentityMap["drawings"]; readonly issue: IdentityMap["issue"]; readonly model: IdentityMap["model"];
}
/** Follows one thing both ways, by its Mutiny ID, its GlobalId in the fabrication IFC file or a member's in the design one. */
export function traceIdentity(map: IdentityMap, about: string): IdentityTrace | null {
  const thing = map.things.find((t) => t.id === about || t.ifc?.globalId === about || t.design?.globalId === about) ?? null;
  if (!thing) return null;
  const member = thing.design !== null, things = new Map(map.things.map((t) => [t.id, t])), known = (ids: readonly string[]): readonly IdentityThing[] => ids.flatMap((id) => { const t = things.get(id); return t ? [t] : []; }), assembly = thing.kind === "assembly" ? thing : thing.assembly === null ? null : things.get(thing.assembly) ?? null, holds = known(assembly?.of ?? []);
  const keys = [...new Set(map.things.flatMap((t) => (t.connection !== null && (member ? t.elements.includes(thing.id) : t.connection === thing.connection || (thing.kind === "assembly" && thing.of.includes(t.id))) ? [t.connection] : [])))], mine = new Set([thing.id, ...(thing.kind === "assembly" ? thing.of : [])]), numbers = new Set(thing.drawings);
  return {
    thing, sources: known(thing.elements), assembly, holds, loose: map.loose.find((l) => l.id === thing.id)?.why ?? null,
    connections: keys.map((id) => { const own = map.things.filter((t) => t.connection === id), of = (...kinds: readonly string[]) => own.filter((t) => kinds.includes(t.kind)).map((t) => t.id), bars = of("shop bolt", "field bolt", "anchor rod"), welds = of("weld"); return { id, kind: map.relations.find((r) => r.id === id)?.kind ?? "", to: own[0]?.elements ?? [], parts: own.filter((t) => t.ifc?.entity === "IFCPLATE" || t.ifc?.entity === "IFCMEMBER").map((t) => t.id), fasteners: bars, welds }; }),
    relations: map.relations.filter((r) => [r.relating, r.related, ...r.by].some((id) => mine.has(id))), open: map.open.filter((o) => o.missing.includes(thing.id) || keys.some((k) => o.id === k || o.id.startsWith(`${k}/`))), drawings: map.drawings.filter((d) => numbers.has(d.number)), issue: map.issue, model: map.model,
  };
}

export type IdentityChange = "new" | "removed" | "changed" | "replaced" | "withheld" | "unchanged";
/** What became of each thing from one map to a later one of the same model. An ID that another member took over is said to be replaced, never changed. */
export function identityChanges(before: IdentityMap, now: IdentityMap): readonly { readonly id: string; readonly kind: string; readonly change: IdentityChange; readonly what: readonly string[] }[] {
  const was = new Map(before.things.map((t) => [t.id, t])), is = new Map(now.things.map((t) => [t.id, t])), remade = new Set([...is.values()].filter((t) => { const o = was.get(t.id); return o !== undefined && t.design !== null && (o.kind !== t.kind || (o.version !== null && t.version !== null && t.version < o.version)); }).map((t) => t.id));
  return [...new Set([...was.keys(), ...is.keys()])].map((id) => {
    const a = was.get(id), b = is.get(id), kind = (b ?? a)?.kind ?? "";
    if (!a || !b) return { id, kind, change: a ? "removed" : "new", what: [] };
    if (remade.has(id)) return { id, kind, change: "replaced", what: ["another member has this ID now"] };
    if (b.state === "withheld") return { id, kind, change: a.state === "withheld" ? "unchanged" : "withheld", what: a.state === "withheld" ? [] : b.reasons };
    const what = [...(a.state === "withheld" ? ["was withheld"] : []), ...(["shape", "material", "place", "mark", "assembly", "connection"] as const).filter((k) => a[k] !== b[k]), ...(sameCanonicalJson([...a.of].sort(), [...b.of].sort()) ? [] : ["what it holds"]), ...(sameCanonicalJson(a.drawings, b.drawings) ? [] : ["drawings"]), ...(sameCanonicalJson(a.machineFiles, b.machineFiles) ? [] : ["machine files"])];
    return { id, kind, change: what.length ? "changed" : "unchanged", what };
  });
}
