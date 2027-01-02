// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, type UnitSystem } from "@permitzip/bim-kernel";
import { near, type Check } from "./checks";
import { ifcFaults, type FrameSteel } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import { fabricationGlobalId, relationKey } from "./frame-identity";
import { steelRequirements, unmetRequirements } from "./frame-ifc-requirements";
import { copeId, provenance, type FileOrigin } from "./frame-ifc-facts";
import type { Vec3 } from "./frame-joints";
import { jobBolts, jobHoles, jobParts, jobWelds, type JobHole, type JobWeld } from "./frame-parts";
import { fastenedBy, jobRelations, type JobRelations, type OpenRelation } from "./frame-relations";
import { cornersIn, fromSurface, inPiece, jobSteel, walls, wayInPiece } from "./frame-steel";
import { cross, dot, far, IfcRead, less, plus, put, type IfcElement, type Profile, type Solid } from "./ifc-read";
import type { MemberSectionMm } from "./section-profile";

/**
 * Reads the finished 3D model file back from its own text and measures it against the steel the model and the stated
 * designs call for. What is expected never comes from the drawing code or from what the file's writer was told. Each
 * kind of fault has a check of its own, so a file that is well-formed but holds the wrong steel never passes as right.
 */
export const IFC_AREAS = ["standard", "geometry", "material", "relationships", "identity", "information"] as const;
export type IfcArea = (typeof IFC_AREAS)[number];
export interface IfcFinding { readonly area: IfcArea; /** The Mutiny ID of what is wrong, or "" for the whole file. */ readonly id: string; /** Its line in the file. */ readonly entity: string | null; readonly says: string; readonly actual: string | null; readonly expected: string | null }
export interface IfcCoverage { readonly what: string; readonly expected: number; readonly inFile: number; readonly correct: number }
export interface IfcReport {
  readonly checks: readonly Check[]; readonly findings: readonly IfcFinding[];
  readonly entities: readonly IfcCoverage[]; readonly relations: readonly IfcCoverage[];
  /** Relations that cannot be written, with what each lacks. */ readonly open: readonly OpenRelation[]; readonly loose: JobRelations["loose"];
  /** Every element and relation of the file by its Mutiny ID. */ readonly inFile: ReadonlyMap<string, { readonly entity: string; readonly globalId: string }>; readonly relationIds: ReadonlyMap<string, string>;
  /** What is in the file, or left out of it, that no check here measures. */ readonly unverified: readonly string[];
}
const CHECKS: Readonly<Record<IfcArea, string>> = {
  standard: "3D model file, the standard: a whole IFC4X3 file in millimeters, each line with the values the standard gives its kind",
  geometry: "3D model file, geometry: every member, plate, angle, hole, cope, bolt, rod and weld once, with its own size at its own place in the model",
  material: "3D model file, material: every piece, bolt and rod of the grade stated, with the section its solid has",
  relationships: "3D model file, relationships: every hole in its piece, every piece in its assembly or loose, and every connection, weld, bolt and rod with the pieces it holds",
  identity: "3D model file, identity: every piece once under its own ID, traced to its member, its design and this model revision",
  information: "3D model file, information: the marks, sizes, weights and label in words as the steel has them, and all that is asked of each kind",
};
/** The file has its numbers to 0.000001. Over a long piece that moves its far corner this much at most, mm. */
const PLACE_MM = 0.05;
/** A round section is drawn with short straight lines beside it, mm. */
const ROUND_MM = 0.25;
/** A short run across a rolled corner leaves its curve this much in the middle, mm. */
const CURVE_MM = 1;
const SQUARE = 1e-8, SHOWN = 12;
const n = (v: number): string => (Number.isFinite(v) ? String(Number(v.toFixed(3)) + 0) : "nothing"), at3 = (p: Vec3): string => `(${p.map(n).join(", ")})`, sorted = (a: readonly string[]): string => [...a].sort().join(", ");

/** How far two sets of corners are apart: the farthest any corner of one is from the nearest of the other. */
function apart(a: readonly Vec3[], b: readonly Vec3[]): number {
  const one = (p: readonly Vec3[], q: readonly Vec3[]) => p.reduce((most, x) => Math.max(most, q.reduce((least, y) => Math.min(least, far(x, y)), Infinity)), 0);
  return a.length && b.length ? Math.max(one(a, b), one(b, a)) : a.length || b.length ? Infinity : 0;
}
const fromLine = (p: Vec3, o: Vec3, way: Vec3): { readonly off: number; readonly along: number } => { const d = less(p, o), along = dot(d, way); return { off: far(d, plus([0, 0, 0], [way, along])), along }; };

/** The kind of section the standard has for a shape, and its sizes in the standard's order. */
function profileOf(s: MemberSectionMm): readonly [string, readonly number[]] {
  const z = s.sizes;
  return z.slope ? ["IFCARBITRARYCLOSEDPROFILEDEF", [z.width, z.depth]] : s.kind === "I" ? ["IFCISHAPEPROFILEDEF", [z.width, z.depth, z.web, z.flange, z.root, z.toe]] : s.kind === "C" ? ["IFCUSHAPEPROFILEDEF", [z.depth, z.width, z.web, z.flange, z.root, z.toe]]
    : s.kind === "L" ? ["IFCLSHAPEPROFILEDEF", [z.depth, z.width, z.web, z.root, z.toe]] : s.kind === "RHS" ? ["IFCRECTANGLEHOLLOWPROFILEDEF", [z.width, z.depth, z.web, z.inside, z.outside]] : ["IFCCIRCLEHOLLOWPROFILEDEF", [z.depth / 2, z.web]];
}
const sectionWords = (kind: string, sizes: readonly number[]): string => `${kind} ${sizes.map(n).join(", ")}`;
const unlike = (p: Profile, s: MemberSectionMm): boolean => { const [kind, want] = profileOf(s); return p.type !== kind || want.some((v, i) => !near(v, p.sizes[i] ?? Number.NaN)); };

/** Openings by where they are, so each bolt is compared with the few beside it and never with every hole of the job. */
class Nearby<T> {
  private readonly cells = new Map<string, T[]>();
  private static readonly MM = 100;
  private key(p: Vec3, i = 0, j = 0, k = 0): string { return `${Math.floor(p[0] / Nearby.MM) + i},${Math.floor(p[1] / Nearby.MM) + j},${Math.floor(p[2] / Nearby.MM) + k}`; }
  add(p: Vec3, what: T): void { const k = this.key(p), own = this.cells.get(k); if (own) own.push(what); else this.cells.set(k, [what]); }
  along(from: Vec3, way: Vec3, length: number): ReadonlySet<T> {
    const out = new Set<T>(), one = [-1, 0, 1];
    for (let s = 0; s <= length + Nearby.MM; s += Nearby.MM) { const p = plus(from, [way, Math.min(s, length)]); for (const i of one) for (const j of one) for (const k of one) for (const t of this.cells.get(this.key(p, i, j, k)) ?? []) out.add(t); }
    return out;
  }
}

/** What is said of the file in so many words where no check here measures it. */
export const unverifiedInModel = (e: ExpectedJob): readonly string[] => [
  ...(jobBolts(e).length || e.bases.length ? ["In the 3D model file, bolts and rods are shanks only. Their heads, nuts, washers and threads have no solid, and what is said of them in words is as stated"] : []),
  ...(jobWelds(e).length ? ["In the 3D model file, welds are drawn as straight runs. Along the curves of a rolled section or a round tube they are short straight runs or left out, and the weld's length in words counts the curves"] : []),
  ...(e.bases.length ? ["In the 3D model file, anchor rods are connected to no footing, because these files hold steel only"] : []),
  ...(e.members.some((m) => m.member.section.inexact.length) ? ["In the 3D model file, a section whose real corners are not known is checked by its stated sizes only"] : []),
  "Whether a fabrication system takes the 3D model file, and what it makes of it, is not checked",
];

function reportOf(findings: readonly IfcFinding[], entities: readonly IfcCoverage[], relations: readonly IfcCoverage[], job: JobRelations, unverified: readonly string[], inFile: IfcReport["inFile"] = new Map(), relationIds: IfcReport["relationIds"] = new Map()): IfcReport {
  const words = (q: IfcFinding): string => `${[q.id, q.entity && `(${q.entity})`].filter(Boolean).join(" ")}${q.id || q.entity ? " " : ""}${q.says}${q.actual !== null || q.expected !== null ? `. In the file: ${q.actual ?? "nothing"}${q.expected === null ? "" : `. Expected: ${q.expected}`}` : ""}`;
  const checks = IFC_AREAS.map((area): Check => { const own = findings.filter((q) => q.area === area); return { check: CHECKS[area], problems: [...own.slice(0, SHOWN).map(words), ...(own.length > SHOWN ? [`and ${own.length - SHOWN} more`] : [])] }; });
  return { checks, findings, entities, relations, open: job.open, loose: job.loose, inFile, relationIds, unverified };
}

export interface IfcAsked { readonly origin: FileOrigin; /** What the sentences give sizes in. The numbers beside them are the file's own millimeters. */ readonly units: UnitSystem; /** The marks the lists and drawings of the same job have. */ readonly steel: Pick<FrameSteel, "marks" | "assemblies"> }

export function checkFabricationIfc(source: string, e: ExpectedJob, asked: IfcAsked): IfcReport {
  const findings: IfcFinding[] = [], { origin } = asked, len = (mm: number): string => fineLengthText(mm, asked.units), relations = jobRelations(e);
  let file: IfcRead | null = null;
  const add = (area: IfcArea, id: string, el: IfcElement | number | null, says: string, actual: string | null = null, expected: string | null = null): void => { const ref = typeof el === "number" ? el : el?.ref ?? 0; findings.push({ area, id, entity: ref && file ? file.label(ref) : null, says, actual, expected }); };
  try { file = new IfcRead(source); } catch (error) { add("standard", "", null, `cannot be read: ${error instanceof Error ? error.message : String(error)}`); }
  if (!file) return reportOf(findings, [], [], relations, []);
  const f = file, schema = f.file.fileSchema;
  if (schema !== "IFC4X3_ADD2" || !source.startsWith("ISO-10303-21;") || !source.trimEnd().endsWith("END-ISO-10303-21;")) add("standard", "", null, "is not a whole IFC4X3_ADD2 file", schema || "no version", "IFC4X3_ADD2");
  for (const q of ifcFaults(f.file)) add("standard", f.idOf(q.id), q.id, q.text);
  const project = f.file.ofType("IFCPROJECT"), lengths = f.many(f.one(project[0] ?? 0, "UnitsInContext"), "Units").filter((u) => f.word(u, "UnitType") === "LENGTHUNIT"), unit = lengths.map((u) => `${f.word(u, "Prefix")} ${f.word(u, "Name")}`.trim()).join(", ");
  if (project.length !== 1) add("standard", "", null, "does not have one project", String(project.length), "1");
  if (unit !== "MILLI METRE") add("standard", "", lengths[0] ?? null, "has its lengths in another unit", unit || "none", "MILLI METRE");

  const parts = jobParts(e), bolts = jobBolts(e), welds = jobWelds(e), steel = jobSteel(e), rods = e.bases.flatMap((b) => b.rodTops.map((top, i) => ({ id: `${b.key}/rod-${i + 1}`, base: b, top, washer: b.washerIds[i] ?? "" })));
  const holes = jobHoles(e).filter((h) => steel.has(h.piece)), copes = e.members.flatMap((m) => (m.piece.copes ?? []).map((c) => ({ id: copeId(m.member.id, c.end), member: m, c }))), held = relations.assemblies.filter((a) => a.holds.length > 1);
  const TYPE: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
    ["members", e.members.map((m) => [m.member.id, m.member.kind === "beam" ? "IFCBEAM" : "IFCCOLUMN"])], ["plates and angles", parts.map((p) => [p.id, p.section ? "IFCMEMBER" : "IFCPLATE"])], ["bolts", bolts.map((b) => [b.id, "IFCMECHANICALFASTENER"])], ["anchor rods", rods.map((r) => [r.id, "IFCMECHANICALFASTENER"])],
    ["welds", welds.map((w) => [w.id, "IFCFASTENER"])], ["holes", holes.map((h) => [h.id, "IFCOPENINGELEMENT"])], ["copes", copes.map((c) => [c.id, "IFCOPENINGELEMENT"])], ["assemblies", held.map((a) => [a.id, "IFCELEMENTASSEMBLY"])],
  ];
  const wanted = new Map(TYPE.flatMap(([, all]) => all)), found = new Map<string, IfcElement>();

  // Every element once, under its own ID, and nothing else.
  for (const el of f.elements.values()) {
    if (el.type === "IFCPROJECT") continue;
    const id = f.idOf(el.ref), want = wanted.get(id);
    if (!id) { add("identity", el.name, el, "has no Mutiny ID, so nothing says what it is"); continue; }
    if (!want) { add("identity", id, el, "is not in this job"); continue; }
    if (found.has(id)) { add("identity", id, el, "is there twice"); continue; }
    found.set(id, el);
    if (el.type !== want) add("identity", id, el, "is of another kind", el.type, want);
    const guid = fabricationGlobalId(origin.model, id);
    if (el.guid !== guid) add("identity", id, el, "does not have the GlobalId of its own ID", el.guid, guid);
    if (el.words.get("Status") !== "NOT FOR FABRICATION") add("information", id, el, "is not labeled NOT FOR FABRICATION", String(el.words.get("Status") ?? "no label"), "NOT FOR FABRICATION");
  }
  for (const id of wanted.keys()) if (!found.has(id)) add("geometry", id, null, "is not in the file");
  const guids = new Map<string, number>();
  for (const ref of f.file.ofType("IFCROOT", true)) { const g = f.word(ref, "GlobalId"), other = guids.get(g); if (other) add("identity", f.idOf(ref) || f.idOf(other), ref, `has the GlobalId of ${f.label(other)}`, g); else guids.set(g, ref); if (!/^[0-3][0-9A-Za-z_$]{21}$/.test(g)) add("identity", f.idOf(ref), ref, "has a GlobalId that is not one", g || "nothing"); }

  const text = (area: IfcArea, id: string, el: IfcElement, name: string, want: string | undefined) => { const got = el.words.get(name); if (want !== undefined && got !== want) add(area, id, el, `says another ${name}`, String(got ?? "nothing"), want); };
  const figure = (area: IfcArea, id: string, el: IfcElement, name: string, want: number, t?: number) => { const got = el.words.get(name); if (typeof got !== "number" || !near(got, want, t)) add(area, id, el, `says another ${name}`, typeof got === "number" ? n(got) : "nothing", n(want)); };
  /** The one plain solid an element has to have. */
  const solidOf = (id: string, el: IfcElement): Solid | null => { const [one, ...more] = el.solids; if (!one || more.length) { add("geometry", id, el, "does not have one solid", String(el.solids.length), "1"); return null; } if (one.cut) { add("geometry", id, el, "has a solid of another form", one.cut, "a section pushed along its length"); return null; } return one; };

  const mark = new Map(asked.steel.marks.flatMap((m) => m.ids.map((id) => [id, m.mark] as const))), assemblyMark = new Map(asked.steel.assemblies.flatMap((a) => a.ids.map((id) => [id, a.mark] as const))), shipsOn = new Map(parts.map((p) => [p.id, p.shipsOn ?? p.id]));
  const gradeAt = new Map<number, ReturnType<IfcRead["material"]>>();
  const piece = (id: string, lengthMm: number, weightKg: number, grade: string): void => {
    const el = found.get(id), want = steel.get(id); if (!el || !want) return;
    text("information", id, el, "PartMark", mark.get(id)); text("information", id, el, "AssemblyMark", assemblyMark.get(shipsOn.get(id) ?? id)); figure("information", id, el, "Length", lengthMm); figure("information", id, el, "Weight", weightKg, weightKg / 200);
    const m = f.material(el.ref); gradeAt.set(el.ref, m);
    if (m?.grade.toUpperCase() !== grade.toUpperCase()) add("material", id, el, `has the material ${m?.grade || "none"}, not ${grade}`, m?.grade || "none", grade);
    else if (m.category !== "steel") add("material", id, el, "is of a material that is not steel", m.category || "nothing", "steel");
    if (want.section) { const [kind, sizes] = profileOf(want.section), p = m?.profile; if (!p || unlike(p, want.section) || p.name.toUpperCase() !== want.section.name.toUpperCase()) add("material", id, el, "has a material with another section than its steel", p ? `${p.name} ${sectionWords(p.type, p.sizes)}` : "none", `${want.section.name} ${sectionWords(kind, sizes)}`); }
    const solid = solidOf(id, el); if (!solid) return;
    const before = findings.length;
    if (want.section) {
      const [kind, sizes] = profileOf(want.section);
      if (solid.profile.name.toUpperCase() !== want.section.name.toUpperCase()) add("geometry", id, el, `names its section ${solid.profile.name}`, solid.profile.name, want.section.name);
      if (unlike(solid.profile, want.section)) add("geometry", id, el, `gives it the section ${sectionWords(solid.profile.type, solid.profile.sizes)}, not ${sectionWords(kind, sizes)}`, sectionWords(solid.profile.type, solid.profile.sizes), sectionWords(kind, sizes));
      if (!near(solid.length, want.length)) add("geometry", id, el, `is ${len(solid.length)} long, not ${len(want.length)}`, n(solid.length), n(want.length));
    } else {
      const own = f.cornersOf(solid).map((p) => inPiece(want, p)), size = [0, 1, 2].map((k) => { const all = own.map((p) => p[k] ?? 0); return all.length ? Math.max(...all) - Math.min(...all) : Number.NaN; }), flat = want.corners.map(([a, b]) => [2 * Math.abs(a), 2 * Math.abs(b)]), is = [want.length, flat[0]?.[0] ?? 0, flat[0]?.[1] ?? 0], words = ["length", "width", "thickness"];
      // Measured along the plate as it has to lie. One that is turned has the wrong size there, and is said to be turned.
      const turned = Math.abs(Math.abs(wayInPiece(want, solid.at.z)[0]) - 1) > SQUARE || [solid.at.x, solid.at.y].some((d) => { const [, a, b] = wayInPiece(want, d); return Math.min(Math.abs(a), Math.abs(b)) > 1e-5; }) || (!near(solid.profile.sizes[0] ?? 0, solid.profile.sizes[1] ?? 0) && near(solid.profile.sizes[0] ?? 0, is[2] ?? 0) !== Math.abs(wayInPiece(want, solid.at.x)[2]) > 0.5 && near(solid.profile.sizes[0] ?? 0, is[1] ?? 0) && near(solid.profile.sizes[1] ?? 0, is[2] ?? 0));
      if (!turned) size.forEach((v, k) => { if (!near(v, is[k] ?? 0, PLACE_MM)) add("geometry", id, el, `has the ${words[k]} ${len(v)}, not ${len(is[k] ?? 0)}`, n(v), n(is[k] ?? 0)); });
    }
    if (findings.length > before) return;
    // The size is right, so what is left is where it is and how it lies.
    const round = want.radius !== null, ends = (s: Vec3, x: Vec3, l: number) => [s, plus(s, [x, l])], is = round ? ends(put(solid.at, [...solid.profile.middle, 0]), solid.at.z, solid.length) : f.cornersOf(solid), has = round ? ends(want.start, want.x, want.length) : want.section?.sizes.slope ? want.section.outline.flatMap((p) => ends(plus(want.start, [want.u, p.x], [want.v, p.y]), want.x, want.length)) : cornersIn(want), off = apart(is, has);
    if (off <= PLACE_MM) return;
    const middle = (all: readonly Vec3[]): Vec3 => plus([0, 0, 0], ...all.map((p) => [p, 1 / all.length] as const)), moved = far(middle(is), middle(has)), lies = [solid.at.x, solid.at.y, solid.at.z].every((d) => wayInPiece(want, d).some((k) => Math.abs(Math.abs(k) - 1) <= SQUARE));
    if (moved > PLACE_MM && apart(is.map((p) => plus(less(p, middle(is)), [middle(has), 1])), has) <= PLACE_MM) add("geometry", id, el, `is ${len(moved)} from its place in the model`, at3(middle(is)), at3(middle(has)));
    else if (!lies || want.section || solid.profile.type === "IFCRECTANGLEPROFILEDEF") add("geometry", id, el, `is turned another way than the model, which puts a corner ${len(off)} off`, `its length runs ${at3(solid.at.z)} and its width ${at3(solid.at.x)}`, `${at3(want.x)} and ${at3(want.u)}`);
    else add("geometry", id, el, `has another outline than a full plate, a corner ${len(off)} off`, `corners ${solid.profile.corners.map((c) => c.map(n).join(", ")).join("; ")}`, `corners ${want.corners.map((c) => c.map(n).join(", ")).join("; ")}`);
  };
  for (const m of e.members) { piece(m.member.id, m.piece.lengthMm, m.weightKg, m.piece.grade); const el = found.get(m.member.id); if (el) { text("identity", m.member.id, el, "SourceElement", m.member.id); text("identity", m.member.id, el, "SourceModel", origin.model); } }
  for (const p of parts) { piece(p.id, p.piece.lengthMm, p.weightKg, p.piece.grade); const el = found.get(p.id); if (el) { text("identity", p.id, el, "Connection", p.joint); text("identity", p.id, el, "DesignDocument", p.design.document); text("identity", p.id, el, "DesignRevision", p.design.revision); } }

  // Bolts and rods: a round bar from its head, along its own line.
  const openings = new Nearby<{ readonly at: Vec3; readonly z: Vec3; readonly radius: number; readonly host: string; readonly id: string }>(), hostOf = new Map<number, number>();
  for (const rel of f.file.ofType("IFCRELVOIDSELEMENT")) { const op = f.one(rel, "RelatedOpeningElement"); if (hostOf.has(op)) add("relationships", f.idOf(op), op, "is cut in two pieces at once"); hostOf.set(op, f.one(rel, "RelatingBuildingElement")); }
  for (const el of f.elements.values()) if (el.type === "IFCOPENINGELEMENT" && el.kind === "bolt hole") { const [s] = el.solids, host = hostOf.get(el.ref); if (s && s.profile.radius !== null && host) openings.add(put(s.at, [0, 0, s.length / 2]), { at: put(s.at, [0, 0, s.length / 2]), z: s.at.z, radius: s.profile.radius, host: f.idOf(host), id: f.idOf(el.ref) }); }
  const holding = new Map<string, Set<string>>(), rows = new Map<string, number[]>();
  for (const rel of f.file.ofType("IFCRELCONNECTSELEMENTS", true)) { const name = f.word(rel, "Name"); rows.set(name, [...(rows.get(name) ?? []), rel]); const kind = f.word(rel, "ConnectionType"); if (kind === "bolts" || kind === "anchor rod") for (const el of f.many(rel, "RealizingElements")) { const id = f.idOf(el), own = holding.get(id) ?? new Set<string>(); own.add(f.idOf(f.one(rel, "RelatingElement"))); own.add(f.idOf(f.one(rel, "RelatedElement"))); holding.set(id, own); } }
  const bar = (b: { readonly id: string; readonly joint: string; readonly start: Vec3; readonly runs: Vec3; readonly length: number; readonly diameter: number; readonly grade: string; readonly through: readonly string[]; readonly holes: readonly string[] }): void => {
    const el = found.get(b.id); if (!el) return;
    const made = f.material(el.ref)?.grade;
    if (made?.toUpperCase() !== b.grade.toUpperCase()) add("material", b.id, el, `has the material ${made || "none"}, not ${b.grade}`, made || "none", b.grade);
    if (String(el.words.get("Grade") ?? "").toUpperCase() !== b.grade.toUpperCase() || el.kind.toUpperCase() !== b.grade.toUpperCase()) add("material", b.id, el, `is of grade ${el.kind || "none"}, not ${b.grade}`, `${el.kind || "none"}, and ${String(el.words.get("Grade") ?? "none")} in words`, b.grade);
    text("relationships", b.id, el, "Joins", b.through.join(", ")); text("identity", b.id, el, "Connection", b.joint); text("relationships", b.id, el, "Holes", b.holes.join(", "));
    const s = solidOf(b.id, el); if (!s) return;
    const d = 2 * (s.profile.radius ?? Number.NaN), said = [f.number(el.ref, "NominalDiameter"), f.number(el.ref, "NominalLength")] as const;
    if (!near(d, b.diameter) || !near(said[0], b.diameter)) add("geometry", b.id, el, `gives ${b.id} another size: diameter ${len(d)}, not ${len(b.diameter)}`, `${n(d)}, and ${n(said[0])} in words`, n(b.diameter));
    if (!near(s.length, b.length) || !near(said[1], b.length)) add("geometry", b.id, el, `gives ${b.id} another size: length ${len(s.length)}, not ${len(b.length)}`, `${n(s.length)}, and ${n(said[1])} in words`, n(b.length));
    const head = put(s.at, [...s.profile.middle, 0]), off = far(head, b.start), way = dot(s.at.z, b.runs);
    if (way < 1 - SQUARE) add("geometry", b.id, el, way < SQUARE - 1 ? "runs the other way, its head on the wrong side" : "does not run square through its holes", at3(s.at.z), at3(b.runs));
    if (off > PLACE_MM) add("geometry", b.id, el, `starts ${len(off)} from its place`, at3(head), at3(b.start));
    // What it holds, from the file's own holes: every opening its bar goes through says which piece that is.
    const through = [...openings.along(head, s.at.z, s.length)].flatMap((o) => { const q = fromLine(o.at, head, s.at.z); return q.off <= o.radius - s.profile.middle[0] && q.off < o.radius - d / 2 + PLACE_MM && q.along >= 0 && q.along <= s.length && Math.abs(Math.abs(dot(o.z, s.at.z)) - 1) < 1e-4 ? [o.host] : []; }), here = b.through.filter((id) => steel.has(id));
    if (sorted(through) !== sorted(here)) add("geometry", b.id, el, `goes through the holes of ${sorted(through) || "nothing"}, not of ${sorted(here)}`, sorted(through) || "nothing", sorted(here));
    const holds = sorted([...(holding.get(b.id) ?? [])]), pairs = b.through.flatMap((id, i) => { const next = b.through[i + 1]; return next !== undefined && steel.has(id) && steel.has(next) ? [id, next] : []; }), pieces = sorted([...new Set(pairs)]);
    if (holds !== pieces) add("relationships", b.id, el, `holds ${holds || "nothing"} together, not ${pieces || "anything"}`, holds || "nothing", pieces || "nothing");
  };
  for (const b of bolts) { bar({ ...b, through: fastenedBy(b), holes: b.holes.map((h) => h.id) }); const el = found.get(b.id); if (el) { figure("information", b.id, el, "GripLength", b.grip); text("information", b.id, el, "Placed", b.shop ? "shop" : "field"); } }
  for (const r of rods) bar({ id: r.id, joint: r.base.key, start: r.top, runs: [0, 0, -1], length: r.base.rodLengthMm, diameter: r.base.spec.rodDiameter, grade: r.base.spec.rodGrade, through: [r.base.plateId, r.washer], holes: [`${r.base.key}/plate/hole-${r.id.split("-").at(-1)}`, `${r.base.key}/washer-${r.id.split("-").at(-1)}/hole-1`] });

  const hole = (h: JobHole): void => {
    const el = found.get(h.id), own = steel.get(h.piece); if (!el || !own) return;
    const host = f.idOf(hostOf.get(el.ref) ?? 0);
    if (host !== h.piece) add("relationships", h.id, el, "is cut in another piece", host || "nothing", h.piece);
    text("relationships", h.id, el, "Bolt", h.bolt); figure("information", h.id, el, "HoleDiameter", h.diameter);
    const s = solidOf(h.id, el); if (!s) return;
    const d = 2 * (s.profile.radius ?? Number.NaN), from = put(s.at, [...s.profile.middle, 0]), line = fromLine(h.at, from, s.at.z), way = dot(s.at.z, h.axis);
    if (!near(d, h.diameter)) add("geometry", h.id, el, `has the diameter ${len(d)}, not ${len(h.diameter)}`, n(d), n(h.diameter));
    if (Math.abs(way) < 1 - SQUARE) { add("geometry", h.id, el, "is not square to its piece", at3(s.at.z), at3(h.axis)); return; }
    if (line.off > PLACE_MM) { add("geometry", h.id, el, `is ${len(line.off)} from its place`, at3(plus(from, [s.at.z, line.along])), at3(h.at)); return; }
    const all = walls(own, h.at, s.at.z), wall = all.find(([a, b]) => a <= PLACE_MM && b >= -PLACE_MM), start = -line.along, stop = start + s.length;
    if (!wall) add("geometry", h.id, el, "is not in any steel of its piece");
    else if (start > wall[0] + PLACE_MM || stop < wall[1] - PLACE_MM) add("geometry", h.id, el, "does not go all the way through", `${len(Math.min(stop, wall[1]) - Math.max(start, wall[0]))} deep`, `${len(wall[1] - wall[0])} of steel`);
    else if (all.some((w) => w !== wall && start < w[1] - PLACE_MM && stop > w[0] + PLACE_MM)) add("geometry", h.id, el, "goes on into another wall of its piece");
  };
  holes.forEach(hole);
  for (const { id, member: m, c } of copes) {
    const el = found.get(id), own = steel.get(m.member.id), s = el && solidOf(id, el); if (!el || !own || !s) continue;
    if (f.idOf(hostOf.get(el.ref) ?? 0) !== m.member.id) add("relationships", id, el, "is cut in another piece", f.idOf(hostOf.get(el.ref) ?? 0) || "nothing", m.member.id);
    const at = f.cornersOf(s).map((p) => inPiece(own, p)).map(([x, u, v]) => ({ x: c.end === "start" ? x : own.length - x, u, v })), by = (k: "x" | "u" | "v") => at.map((p) => p[k]), half = m.member.section.depth / 2, [length, depth] = [Math.max(...by("x")), half - Math.min(...by("v"))], low = half - c.depth;
    if (!near(length, c.length, PLACE_MM)) add("geometry", id, el, `is ${len(length)} long, not ${len(c.length)}`, n(length), n(c.length));
    if (!near(depth, c.depth, PLACE_MM)) add("geometry", id, el, `is ${len(depth)} deep, not ${len(c.depth)}`, n(depth), n(c.depth));
    if (Math.min(...by("x")) > PLACE_MM || Math.max(...by("v")) < half - PLACE_MM || Math.max(...by("u")) < m.member.section.flangeWidth / 2 - PLACE_MM || Math.min(...by("u")) > PLACE_MM - m.member.section.flangeWidth / 2) add("geometry", id, el, "does not cut the whole corner of its member");
    const has = (x: number, v: number) => at.some((p) => Math.hypot(p.x - x, p.v - v) <= PLACE_MM), k = c.radius * (1 - Math.SQRT1_2);
    if (near(length, c.length, PLACE_MM) && near(depth, c.depth, PLACE_MM) && !(c.radius > 0 ? has(c.length - c.radius, low) && has(c.length, low + c.radius) && has(c.length - k, low + k) : has(c.length, low))) add("geometry", id, el, `does not have the corner radius ${len(c.radius)}`, null, n(c.radius));
  }
  const cuts = new Map<string, number>(); for (const host of hostOf.values()) cuts.set(f.idOf(host), (cuts.get(f.idOf(host)) ?? 0) + 1);
  const must = new Map<string, number>(); for (const id of [...holes.map((h) => h.piece), ...copes.map((c) => c.member.member.id)]) must.set(id, (must.get(id) ?? 0) + 1);
  for (const id of steel.keys()) { const want = must.get(id) ?? 0; if (found.has(id) && (cuts.get(id) ?? 0) !== want) add("relationships", id, found.get(id) ?? null, `has ${cuts.get(id) ?? 0} openings in ${id}, not ${want}`, String(cuts.get(id) ?? 0), String(want)); }

  const weld = (w: JobWeld): void => {
    const el = found.get(w.id); if (!el) return;
    text("relationships", w.id, el, "Joins", w.between.join(", ")); text("identity", w.id, el, "Connection", w.joint); text("information", w.id, el, "WeldPlace", "shop");
    figure("geometry", w.id, el, "WeldSize", w.size); figure("geometry", w.id, el, "WeldLength", w.length, w.sides === "around" ? 0.5 : undefined);
    const ends = w.between.map((id) => steel.get(id)).filter((s) => s !== undefined), runs = el.solids.map((s) => ({ s, root: put(s.at, [0, 0, 0]), middle: put(s.at, [0, 0, s.length / 2]), end: put(s.at, [0, 0, s.length]) }));
    if (!runs.length) { add("geometry", w.id, el, "has no solid"); return; }
    const legs = (s: Solid) => apart(s.profile.corners.map(([x, y]): Vec3 => [x, y, 0]), [[0, 0, 0], [w.size, 0, 0], [0, w.size, 0]]);
    if (runs.some(({ s }) => s.cut || legs(s) > PLACE_MM)) add("geometry", w.id, el, `gives ${w.id} another size or length: its legs are not ${len(w.size)}`, runs[0]?.s.profile.sizes.map(n).join(" x ") ?? null, n(w.size));
    // Its root lies where both pieces meet, and both of its legs lie on their faces.
    const round = ends.some((s) => s.radius !== null) ? ROUND_MM : PLACE_MM, gap = (p: Vec3) => Math.max(...ends.map((s) => fromSurface(s, p))), worst = Math.max(...runs.flatMap((r) => [gap(r.root), gap(r.end), Math.max(0, gap(r.middle) - (!w.line && r.s.length < 2 * w.size ? CURVE_MM : 0))]));
    if (ends.length === 2 && worst > round) add("geometry", w.id, el, `is not where ${w.between.join(" and ")} meet: up to ${len(worst)} away`, n(worst), "0");
    const { line } = w;
    if (line) {
      const sides = runs.map((r) => ({ ...r, ...fromLine(r.root, line.at, line.along), face: dot(less(r.root, line.at), cross(line.along, line.into)), turned: Math.abs(Math.abs(dot(r.s.at.z, line.along)) - 1) }));
      if (sides.length !== 2 || sides.some((r) => !near(line.length, r.s.length) || !near(Math.abs(r.along), line.length / 2, PLACE_MM) || r.turned > SQUARE || !near(Math.abs(r.face), line.thickness / 2, PLACE_MM)) || (sides[0]?.face ?? 0) * (sides[1]?.face ?? 0) >= 0) add("geometry", w.id, el, `does not have ${w.id} as a weld along the edge of its plate on both faces`, `${sides.length} runs, ${sides.map((r) => len(r.s.length)).join(" and ")} long`, `2 runs, ${len(line.length)} long`);
    } else {
      // All around: beside every straight side of the section, and nowhere else.
      const [main, plate] = ends; if (!main || !plate) return;
      const ring = main.rings[0] ?? [], level = inPiece(main, runs[0]?.root ?? main.start)[0], spots = ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length] ?? a, l = Math.hypot(b[0] - a[0], b[1] - a[1]); return main.radius !== null ? [a] : l < w.size ? [] : [0.05, 0.5, 0.95].map((k): readonly [number, number] => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]); });
      const bare = spots.filter(([u, v]) => { const p = plus(main.start, [main.x, level], [main.u, u], [main.v, v]); return !runs.some((r) => { const q = fromLine(p, r.root, r.s.at.z); return q.off <= round && q.along >= -round && q.along <= r.s.length + round; }); });
      if (bare.length) add("geometry", w.id, el, `does not go all the way around ${w.between[0]}`, `${bare.length} of ${spots.length} places without weld`, "weld at every side");
    }
  };
  welds.forEach(weld);

  // Who holds whom: each element is in one assembly or on one level, and never in both.
  const inside = new Map<number, number[]>(); for (const [type, whole, part] of [["IFCRELAGGREGATES", "RelatingObject", "RelatedObjects"], ["IFCRELCONTAINEDINSPATIALSTRUCTURE", "RelatingStructure", "RelatedElements"], ["IFCRELNESTS", "RelatingObject", "RelatedObjects"]] as const) for (const rel of f.file.ofType(type)) for (const el of f.many(rel, part)) inside.set(el, [...(inside.get(el) ?? []), f.one(rel, whole)]);
  const assemblyOf = new Map(held.flatMap((a) => a.holds.map((id) => [id, a.id] as const)));
  for (const [id, el] of found) {
    if (el.type === "IFCOPENINGELEMENT") { if (inside.has(el.ref)) add("relationships", id, el, "is an opening and stands in the building by itself"); continue; }
    const want = assemblyOf.get(id) ?? "a level", got = (inside.get(el.ref) ?? []).map((ref) => (f.file.type(ref) === "IFCBUILDINGSTOREY" ? "a level" : f.idOf(ref) || f.label(ref)));
    if (got.length !== 1 || got[0] !== want) add("relationships", id, el, `is in ${got.join(" and ") || "nothing"}, not in ${want === "a level" ? "a level, loose" : want}`, got.join(" and ") || "nothing", want);
  }
  for (const a of held) { const el = found.get(a.id); if (!el) continue; text("identity", a.id, el, "MainPiece", a.main); text("information", a.id, el, "AssemblyMark", assemblyMark.get(a.main)); const weight = a.holds.reduce((sum, id) => sum + (e.members.find((m) => m.member.id === id)?.weightKg ?? parts.find((p) => p.id === id)?.weightKg ?? 0), 0); figure("information", a.id, el, "Weight", weight, weight / 200); }
  const seen = new Set<string>(), named = (ref: number) => f.idOf(ref) || f.label(ref);
  for (const r of relations.relations) {
    const [rel, twice] = rows.get(r.id) ?? []; seen.add(r.id);
    if (!rel) { add("relationships", r.id, null, "has no relation in the file", null, `${r.relating} and ${r.related}, by ${r.by.join(", ")}`); continue; }
    if (twice) add("relationships", r.id, twice, "has two relations in the file");
    const ends = [named(f.one(rel, "RelatingElement")), named(f.one(rel, "RelatedElement"))], by = f.many(rel, "RealizingElements").map(named), guid = fabricationGlobalId(origin.model, relationKey(r.id));
    if (ends[0] !== r.relating || ends[1] !== r.related) add("relationships", r.id, rel, "joins other pieces", ends.join(" and "), `${r.relating} and ${r.related}`);
    if (sorted(by) !== sorted(r.by)) add("relationships", r.id, rel, "is made by other things", sorted(by), sorted(r.by));
    if (f.word(rel, "ConnectionType") !== r.kind) add("relationships", r.id, rel, "is of another kind", f.word(rel, "ConnectionType"), r.kind);
    if (f.word(rel, "GlobalId") !== guid) add("identity", r.id, rel, "does not have the GlobalId of its own ID", f.word(rel, "GlobalId"), guid);
  }
  for (const [name, [rel]] of rows) if (!seen.has(name)) add("relationships", name, rel ?? null, "is a relation that is not in this job");
  for (const s of f.file.ofType("IFCBUILDINGSTOREY")) { const z = f.frame(s).o[2], says = f.number(s, "Elevation"); if (!near(z, says)) add("geometry", "", s, `puts the level ${f.word(s, "Name")} at another height than it says`, n(z), n(says)); }
  const top = f.elements.get(project[0] ?? 0);
  if (top) for (const [name, , want] of provenance(origin)) { const got = top.words.get(name); if (got !== want) add("identity", "", top, `does not say which model and issue it is from: its ${name} is not right`, String(got ?? "nothing"), String(want)); }
  const asks = steelRequirements(e);
  for (const q of unmetRequirements(asks, f.file)) add("information", q.line === null ? "" : f.idOf(q.line), q.line, q.says, q.found);

  const wrong = new Set(findings.map((q) => q.id)), count = (what: string, ids: readonly string[], inFile: number): IfcCoverage => ({ what, expected: ids.length, inFile, correct: ids.filter((id) => !wrong.has(id)).length });
  const kindsIn = new Map<string, number>(); for (const rel of f.file.ofType("IFCRELCONNECTSELEMENTS", true)) { const k = f.word(rel, "ConnectionType"); kindsIn.set(k, (kindsIn.get(k) ?? 0) + 1); }
  const kinds = [...new Set([...relations.relations.map((r) => r.kind), ...kindsIn.keys()])], inAssembly = held.flatMap((a) => a.holds);
  return reportOf(findings, TYPE.map(([what, all]) => count(what, all.map(([id]) => id), all.filter(([id]) => found.has(id)).length)), [
    ...kinds.map((k) => count(k, relations.relations.filter((r) => r.kind === k).map((r) => r.id), kindsIn.get(k) ?? 0)), count("hole or cope in its piece", [...holes, ...copes].map((h) => h.id), hostOf.size), count("piece, bolt or weld in its assembly", inAssembly, f.file.ofType("IFCRELAGGREGATES").filter((r) => f.file.type(f.one(r, "RelatingObject")) === "IFCELEMENTASSEMBLY").reduce((sum, r) => sum + f.many(r, "RelatedObjects").length, 0)),
  ], relations, unverifiedInModel(e), new Map([...found].map(([id, el]) => [id, { entity: el.type, globalId: el.guid }])), new Map([...rows].map(([id, [rel]]) => [id, rel ? f.word(rel, "GlobalId") : ""])));
}
