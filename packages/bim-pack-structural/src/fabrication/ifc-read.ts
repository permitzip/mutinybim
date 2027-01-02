// SPDX-License-Identifier: Apache-2.0
import { openIfc, type IfcFileText, type IfcValue } from "./core.js";
import type { Vec3 } from "./frame-joints";

/**
 * A finished 3D model file, opened once and read into what the checks ask about: each element at its place in the model
 * with its solids, its words and its material. It follows the standard's own meaning of each line and knows nothing of
 * how the file was written. Millimeters.
 */
export interface Frame { readonly o: Vec3; readonly x: Vec3; readonly y: Vec3; readonly z: Vec3 }
export type Point2 = readonly [number, number];
/** A drawn section: its own numbers as the file has them, and its sharp corners in its own plane. */
export interface Profile { readonly type: string; readonly name: string; readonly sizes: readonly number[]; readonly corners: readonly Point2[]; readonly inner: readonly Point2[]; /** For a round one. */ readonly radius: number | null; readonly middle: Point2 }
/** A section pushed along `at.z` by `length`. */
export interface Solid { readonly at: Frame; readonly length: number; readonly profile: Profile; /** What else shapes it, where it is not a plain push. */ readonly cut: string | null }
export interface IfcElement { readonly ref: number; readonly type: string; readonly guid: string; readonly name: string; readonly kind: string; readonly at: Frame; readonly solids: readonly Solid[]; readonly words: ReadonlyMap<string, string | number> }

const HOME: Frame = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const less = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], plus = (p: Vec3, ...more: readonly (readonly [Vec3, number])[]): Vec3 => more.reduce<Vec3>((s, [d, k]) => [s[0] + d[0] * k, s[1] + d[1] * k, s[2] + d[2] * k], p), far = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const unit = (a: Vec3): Vec3 => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
export const put = (f: Frame, p: Vec3): Vec3 => plus(f.o, [f.x, p[0]], [f.y, p[1]], [f.z, p[2]]);
const turned = (f: Frame, p: Vec3): Vec3 => plus([0, 0, 0], [f.x, p[0]], [f.y, p[1]], [f.z, p[2]]), within = (under: Frame, own: Frame): Frame => ({ o: put(under, own.o), x: turned(under, own.x), y: turned(under, own.y), z: turned(under, own.z) });

const isList = (v: IfcValue): v is readonly IfcValue[] => Array.isArray(v);
export const refOf = (v: IfcValue): number => (v !== null && typeof v === "object" && "ref" in v ? v.ref : 0);
export const refsOf = (v: IfcValue): readonly number[] => (isList(v) ? v.flatMap(refsOf) : refOf(v) ? [refOf(v)] : []);
export const numberOf = (v: IfcValue): number => (typeof v === "number" ? v : v !== null && typeof v === "object" && "typed" in v ? numberOf(v.value) : 0);
const wordOf = (v: IfcValue): string => (typeof v === "string" ? v : v !== null && typeof v === "object" ? ("typed" in v ? wordOf(v.value) : "enum" in v ? v.enum : "") : "");

export class IfcRead {
  readonly file: IfcFileText;
  /** Every element, opening and assembly. */
  readonly elements = new Map<number, IfcElement>();
  /** By the ID the file gives them. More than one means the file has it twice. */
  readonly byId = new Map<string, IfcElement[]>();
  private readonly frames = new Map<number, Frame>();
  constructor(text: string) {
    this.file = openIfc(text);
    for (const ref of [...this.file.ofType("IFCELEMENT", true), ...this.file.ofType("IFCPROJECT")]) {
      const words = this.wordsOf(ref), shaped = this.file.type(ref) !== "IFCPROJECT";
      const el: IfcElement = { ref, type: this.file.type(ref) ?? "", guid: this.word(ref, "GlobalId"), name: this.word(ref, "Name"), kind: this.word(ref, "ObjectType"), at: shaped ? this.frameOf(refOf(this.file.attr(ref, "ObjectPlacement"))) : HOME, solids: shaped ? this.solidsOf(ref) : [], words };
      this.elements.set(ref, el);
      const id = words.get("MutinyId");
      if (typeof id === "string" && id) this.byId.set(id, [...(this.byId.get(id) ?? []), el]);
    }
  }
  word(ref: number, name: string): string { return wordOf(this.file.attr(ref, name)); }
  number(ref: number, name: string): number { return numberOf(this.file.attr(ref, name)); }
  one(ref: number, name: string): number { return refOf(this.file.attr(ref, name)); }
  many(ref: number, name: string): readonly number[] { return refsOf(this.file.attr(ref, name)); }
  /** What an element is called in a report: its line and its kind. */
  label(ref: number): string { return `#${ref} ${this.file.type(ref) ?? "nothing"}`; }
  idOf(ref: number): string { return String(this.elements.get(ref)?.words.get("MutinyId") ?? ""); }
  /** The relations of one kind that name an element in one of their places. */
  relations(type: string, place: string, ref: number): readonly number[] { return this.file.inverse(type, place).get(ref) ?? []; }

  /** Every word and number said of an element, by name. A set that comes later does not hide one that came before. */
  private wordsOf(ref: number): ReadonlyMap<string, string | number> {
    const out = new Map<string, string | number>();
    for (const rel of this.relations("IFCRELDEFINESBYPROPERTIES", "RelatedObjects", ref)) for (const p of this.many(this.one(rel, "RelatingPropertyDefinition"), "HasProperties")) {
      const v = this.file.attr(p, "NominalValue"), inner = v !== null && typeof v === "object" && "typed" in v ? v.value : v, name = this.word(p, "Name");
      if (!out.has(name)) out.set(name, typeof inner === "number" ? inner : wordOf(inner));
    }
    return out;
  }
  private point(ref: number): Vec3 { const at = this.file.attr(ref, "Coordinates"), [x = 0, y = 0, z = 0] = isList(at) ? at.map(numberOf) : []; return [x, y, z]; }
  private way(ref: number, other: Vec3): Vec3 { const at = ref ? this.file.attr(ref, "DirectionRatios") : null; if (!isList(at)) return other; const [x = 0, y = 0, z = 0] = at.map(numberOf); return unit([x, y, z]); }
  private axes(ref: number): Frame { if (!ref) return HOME; const z = this.way(this.one(ref, "Axis"), HOME.z), y = unit(cross(z, this.way(this.one(ref, "RefDirection"), Math.abs(z[0]) > 0.999999 ? HOME.z : HOME.x))); return { o: this.point(this.one(ref, "Location")), x: cross(y, z), y, z }; }
  /** Where a placement is in the model, with every placement it stands on. */
  private frameOf(ref: number): Frame {
    if (this.file.type(ref) !== "IFCLOCALPLACEMENT") return HOME;
    const known = this.frames.get(ref); if (known) return known;
    this.frames.set(ref, HOME); // One that stands on itself ends here.
    const f = within(this.frameOf(this.one(ref, "PlacementRelTo")), this.axes(this.one(ref, "RelativePlacement")));
    this.frames.set(ref, f); return f;
  }
  private solidsOf(element: number): readonly Solid[] {
    const at = this.frameOf(this.one(element, "ObjectPlacement"));
    return this.many(this.one(element, "Representation"), "Representations").filter((r) => this.word(r, "RepresentationIdentifier") === "Body").flatMap((r) => this.many(r, "Items")).map((item): Solid => {
      const plain = this.file.type(item) === "IFCEXTRUDEDAREASOLID", first = plain ? item : this.one(item, "FirstOperand"), own = within(at, this.axes(this.one(first, "Position"))), push = this.way(this.one(first, "ExtrudedDirection"), HOME.z);
      return { at: own, length: this.number(first, "Depth"), profile: this.profile(this.one(first, "SweptArea")), cut: !plain ? this.file.type(item) : far(push, HOME.z) > 1e-9 ? "a push that is not square to its section" : null };
    });
  }
  /** A section as the standard draws it: its outside box about its own middle, and then moved and turned where it says. */
  profile(ref: number): Profile {
    const type = this.file.type(ref) ?? "", n = (name: string) => this.number(ref, name), place = this.one(ref, "Position"), mid = this.point(this.one(place, "Location")), way = this.way(this.one(place, "RefDirection"), HOME.x), at = ([x, y]: Point2): Point2 => [mid[0] + way[0] * x - way[1] * y, mid[1] + way[1] * x + way[0] * y];
    const box = (b: number, h: number): readonly Point2[] => [[-b, -h], [b, -h], [b, h], [-b, h]], made = (sizes: readonly number[], corners: readonly Point2[], inner: readonly Point2[] = [], radius: number | null = null): Profile => ({ type, name: this.word(ref, "ProfileName"), sizes, corners: corners.map(at), inner: inner.map(at), radius, middle: at([0, 0]) });
    switch (type) {
      case "IFCISHAPEPROFILEDEF": { const b = n("OverallWidth") / 2, h = n("OverallDepth") / 2, w = n("WebThickness") / 2, f = h - n("FlangeThickness"); return made([2 * b, 2 * h, 2 * w, h - f, n("FilletRadius"), n("FlangeEdgeRadius")], [[-b, -h], [b, -h], [b, -f], [w, -f], [w, f], [b, f], [b, h], [-b, h], [-b, f], [-w, f], [-w, -f], [-b, -f]]); }
      case "IFCUSHAPEPROFILEDEF": { const h = n("Depth") / 2, b = n("FlangeWidth") / 2, w = n("WebThickness"), f = h - n("FlangeThickness"); return made([2 * h, 2 * b, w, h - f, n("FilletRadius"), n("EdgeRadius")], [[-b, -h], [b, -h], [b, -f], [w - b, -f], [w - b, f], [b, f], [b, h], [-b, h]]); }
      case "IFCLSHAPEPROFILEDEF": { const h = n("Depth") / 2, b = (n("Width") || n("Depth")) / 2, t = n("Thickness"); return made([2 * h, 2 * b, t, n("FilletRadius"), n("EdgeRadius")], [[-b, -h], [b, -h], [b, t - h], [t - b, t - h], [t - b, h], [-b, h]]); }
      case "IFCRECTANGLEHOLLOWPROFILEDEF": { const b = n("XDim") / 2, h = n("YDim") / 2, t = n("WallThickness"); return made([2 * b, 2 * h, t, n("InnerFilletRadius"), n("OuterFilletRadius")], box(b, h), box(b - t, h - t)); }
      case "IFCCIRCLEHOLLOWPROFILEDEF": return made([n("Radius"), n("WallThickness")], [], [], n("Radius"));
      case "IFCCIRCLEPROFILEDEF": return made([n("Radius")], [], [], n("Radius"));
      case "IFCRECTANGLEPROFILEDEF": return made([n("XDim"), n("YDim")], box(n("XDim") / 2, n("YDim") / 2));
      case "IFCARBITRARYCLOSEDPROFILEDEF": { const points = this.curve(this.one(ref, "OuterCurve")); return { ...made([0, 1].map((k) => { const all = points.map((p) => p[k] ?? 0); return Math.max(...all) - Math.min(...all); }), points) }; }
      default: return made([], []);
    }
  }
  private curve(ref: number): readonly Point2[] {
    const points = this.file.type(ref) === "IFCPOLYLINE" ? this.many(ref, "Points").map((p): Point2 => { const [x, y] = this.point(p); return [x, y]; }) : this.file.type(ref) === "IFCINDEXEDPOLYCURVE" ? ((list): readonly Point2[] => (isList(list) ? list.map((p): Point2 => { const [x = 0, y = 0] = isList(p) ? p.map(numberOf) : []; return [x, y]; }) : []))(this.file.attr(this.one(ref, "Points"), "CoordList")) : [];
    const [a] = points, z = points.at(-1);
    return a && z && points.length > 1 && Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-9 ? points.slice(0, -1) : points;
  }
  /** The grade of an element, and for a member the section its material is given with. */
  material(ref: number): { readonly grade: string; readonly category: string; readonly profile: Profile | null } | null {
    const all = this.relations("IFCRELASSOCIATESMATERIAL", "RelatedObjects", ref).map((r) => this.one(r, "RelatingMaterial"));
    if (all.length !== 1) return null;
    const m = all[0] ?? 0, usage = this.file.type(m) === "IFCMATERIALPROFILESETUSAGE", one = usage ? this.many(this.one(m, "ForProfileSet"), "MaterialProfiles") : [], grade = usage ? this.one(one[0] ?? 0, "Material") : m;
    return { grade: this.word(grade, "Name"), category: this.word(grade, "Category"), profile: usage && one.length === 1 ? this.profile(this.one(one[0] ?? 0, "Profile")) : null };
  }
  /** Where an element, a level or a building stands in the model. */
  frame(ref: number): Frame { return this.frameOf(this.one(ref, "ObjectPlacement")); }
  /** Every corner of a solid, in the model. */
  cornersOf(s: Solid): readonly Vec3[] { return [...s.profile.corners, ...s.profile.inner].flatMap(([x, y]) => [put(s.at, [x, y, 0]), put(s.at, [x, y, s.length])]); }
}
