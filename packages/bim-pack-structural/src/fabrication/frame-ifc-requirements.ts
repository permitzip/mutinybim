// SPDX-License-Identifier: Apache-2.0
import { checkInformation, type IfcFileText } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import { jobBolts, jobParts } from "./frame-parts";

/**
 * What a 3D model file of steel has to say of each kind of thing, as an IDS 1.0 document, the open standard for such
 * lists. Any other program that reads IDS can hold the same file against the same document. It asks what is stated, of
 * which kind, and with which of the job's own grades and roles. It knows nothing of shapes: where steel is, and whether
 * it is the right steel, is checked apart from this and never by it.
 */
export const REQUIREMENTS_FOR = "IFC4X3_ADD2";
const SET = "Mutiny_Fabrication", xml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const simple = (v: string): string => `<ids:simpleValue>${xml(v)}</ids:simpleValue>`, oneOf = (v: readonly string[]): string => (v.length === 1 ? simple(v[0] ?? "") : `<xs:restriction base="xs:string">${[...new Set(v)].sort().map((q) => `<xs:enumeration value="${xml(q)}"/>`).join("")}</xs:restriction>`), some = '<xs:restriction base="xs:string"><xs:pattern value=".+"/></xs:restriction>', above = '<xs:restriction base="xs:double"><xs:minExclusive value="0"/></xs:restriction>';
const entity = (types: readonly string[], predefined?: string): string => `<ids:entity><ids:name>${oneOf(types)}</ids:name>${predefined ? `<ids:predefinedType>${simple(predefined)}</ids:predefinedType>` : ""}</ids:entity>`;
const property = (name: string, type: string, value: string, where = "", set = SET): string => `<ids:property dataType="${type}"${where}><ids:propertySet>${simple(set)}</ids:propertySet><ids:baseName>${simple(name)}</ids:baseName><ids:value>${value}</ids:value></ids:property>`;
const says = (name: string, value = some): string => property(name, "IFCLABEL", value, ' cardinality="required"'), measures = (name: string, type: string): string => property(name, type, above, ' cardinality="required"');
const attribute = (name: string, value: string): string => `<ids:attribute cardinality="required"><ids:name>${simple(name)}</ids:name><ids:value>${value}</ids:value></ids:attribute>`, made = (grades: readonly string[]): string => `<ids:material cardinality="required"><ids:value>${oneOf(grades)}</ids:value></ids:material>`;
const within = (relation: string, type: string): string => `<ids:partOf relation="${relation}" cardinality="required">${entity([type])}</ids:partOf>`;
const rule = (name: string, about: string, asks: string): string => `<ids:specification name="${xml(name)}" ifcVersion="${REQUIREMENTS_FOR}"><ids:applicability minOccurs="1" maxOccurs="unbounded">${about}</ids:applicability><ids:requirements>${asks}</ids:requirements></ids:specification>`;

/** Only what the job has is asked about, so a job without welds is not said to lack them. */
export function steelRequirements(e: ExpectedJob): string {
  const parts = jobParts(e), bolts = jobBolts(e), grades = (v: readonly string[]): readonly string[] => [...new Set(v)], there = new Set(e.members.map((m) => m.member.id)), goesOn = parts.filter((p) => p.shipsOn !== null && there.has(p.shipsOn)), welded = goesOn.some((p) => p.weldSize !== null), inAssembly = goesOn.length > 0 && parts.every((p) => p.shipsOn === null || there.has(p.shipsOn)), id = says("MutinyId") + says("Status", simple("NOT FOR FABRICATION")), design = says("Connection") + says("DesignBasis") + says("DesignDocument") + says("DesignRevision"), weights = measures("Length", "IFCLENGTHMEASURE") + measures("Weight", "IFCMASSMEASURE") + says("PartMark") + says("Profile"), members = e.members.map((m) => (m.member.kind === "beam" ? "IFCBEAM" : "IFCCOLUMN"));
  const all: readonly string[] = [
    rule("The project names its model and revision", entity(["IFCPROJECT"]), ["SourceModel", "Scope"].map((n) => property(n, "IFCLABEL", some, ' cardinality="required"', "Mutiny_Provenance")).join("") + property("SourceModelRevision", "IFCINTEGER", '<xs:restriction base="xs:integer"><xs:minInclusive value="0"/></xs:restriction>', ' cardinality="required"', "Mutiny_Provenance")),
    ...(members.length ? [rule("Beams and columns: the element they come from, marks, sizes in words and steel", entity(members), id + says("SourceModel") + says("SourceElement") + says("AssemblyMark") + weights + made(grades(e.members.map((m) => m.piece.grade))))] : []),
    ...(parts.length ? [rule("Plates and angles: their connection, design, marks, sizes in words and steel", entity(grades(parts.map((p) => (p.section ? "IFCMEMBER" : "IFCPLATE")))), id + says("SourceModel") + design + says("PartRole", oneOf(parts.map((p) => p.role))) + says("Attached") + weights + made(grades(parts.map((p) => p.piece.grade))))] : []),
    ...(welded ? [rule("What the shop welds on is in an assembly", entity(grades(parts.map((p) => (p.section ? "IFCMEMBER" : "IFCPLATE")))) + property("Attached", "IFCLABEL", simple("welded in the shop")), within("IFCRELAGGREGATES", "IFCELEMENTASSEMBLY") + says("AssemblyMark"))] : []),
    ...(goesOn.length ? [rule("An assembly has its main piece, mark and weight", entity(["IFCELEMENTASSEMBLY"]), id + says("MainPiece") + says("AssemblyMark") + measures("Weight", "IFCMASSMEASURE"))] : []),
    ...(bolts.length ? [rule("Bolts: what they join, their holes, grade and design", entity(["IFCMECHANICALFASTENER"], "BOLT"), attribute("NominalDiameter", above) + attribute("NominalLength", above) + id + design + says("Joins") + says("Holes") + says("Grade", oneOf(bolts.map((b) => b.grade))) + says("Placed", oneOf(["shop", "field"])) + made(grades(bolts.map((b) => b.grade))) + measures("GripLength", "IFCPOSITIVELENGTHMEASURE"))] : []),
    ...(e.bases.length ? [rule("Anchor rods: what they hold, their grade and design", entity(["IFCMECHANICALFASTENER"], "ANCHORBOLT"), attribute("NominalDiameter", above) + attribute("NominalLength", above) + id + design + says("Joins") + says("Holes") + says("Grade", oneOf(e.bases.map((b) => b.spec.rodGrade))) + made(grades(e.bases.map((b) => b.spec.rodGrade))))] : []),
    ...(e.bases.length || parts.some((p) => p.weldSize !== null) ? [rule("Welds: what they join, their size and design", entity(["IFCFASTENER"], "WELD"), id + design + says("Joins") + says("Sides", oneOf(["all around", "both sides"])) + says("WeldPlace", simple("shop")) + measures("WeldSize", "IFCLENGTHMEASURE") + measures("WeldLength", "IFCLENGTHMEASURE") + (inAssembly ? within("IFCRELAGGREGATES", "IFCELEMENTASSEMBLY") : ""))] : []),
    ...(bolts.length || e.bases.length ? [rule("Holes: the bolt they are for and the piece they are in", entity(["IFCOPENINGELEMENT"]) + property("Bolt", "IFCLABEL", some), id + measures("HoleDiameter", "IFCPOSITIVELENGTHMEASURE"))] : []),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ids:ids xmlns:ids="http://standards.buildingsmart.org/IDS" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://standards.buildingsmart.org/IDS http://standards.buildingsmart.org/IDS/1.0/ids.xsd"><ids:info><ids:title>NOT FOR FABRICATION. What a steel fabrication model has to say of its pieces</ids:title></ids:info><ids:specifications>\n${all.join("\n")}\n</ids:specifications></ids:ids>\n`;
}

/** What the file does not say, by the line of the file it is missing from. */
export function unmetRequirements(requirements: string, file: IfcFileText): readonly { readonly line: number | null; readonly says: string; readonly found: string | null }[] {
  return checkInformation(requirements, file).flatMap((r) => [
    ...(r.versionMismatch ? [{ line: null, says: `cannot be held against "${r.name}", which is for another version of the standard`, found: file.fileSchema }] : []),
    ...(r.lacking ? [{ line: null, says: `has nothing that "${r.name}" is about`, found: null }] : []),
    ...r.failures.flatMap((f) => f.facets.map((q) => ({ line: f.id, says: `does not meet "${r.name}": ${q.asks}`, found: q.found.join(", ") || "nothing" }))),
  ]);
}
