// SPDX-License-Identifier: Apache-2.0
/**
 * Damages a finished 3D model file the way a faulty writer or a later edit could, one thing at a time, by editing its own
 * text. It knows nothing of the writer or of the checks: it finds an element by the ID the file gives it and changes lines.
 */
type Vec3 = readonly [number, number, number];
interface Line { type: string; args: string[] }

const split = (source: string): string[] => {
  const out: string[] = [];
  let depth = 0, quoted = false, from = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "'") quoted = !quoted;
    if (quoted) continue;
    if (c === "(") depth++; else if (c === ")") depth--; else if (c === "," && !depth) { out.push(source.slice(from, i)); from = i + 1; }
  }
  return [...out, source.slice(from)];
};
const refs = (s: string | undefined): string[] => (s ?? "").match(/#\d+/g) ?? [];
const num = (v: number): string => (Number.isInteger(v) ? `${v}.` : String(v));

export class StepFile {
  head: string; private readonly tail: string;
  readonly lines = new Map<string, Line>(); private last = 0;
  constructor(text: string) {
    const at = text.indexOf("DATA;\n") + 6, end = text.lastIndexOf("ENDSEC;");
    this.head = text.slice(0, at); this.tail = text.slice(end);
    for (const row of text.slice(at, end).split("\n")) { const m = /^#(\d+)=([A-Z0-9]+)\((.*)\);$/.exec(row); if (m) { this.lines.set(`#${m[1]}`, { type: m[2] ?? "", args: split(m[3] ?? "") }); this.last = Math.max(this.last, Number(m[1])); } }
  }
  text(): string { return `${this.head}${[...this.lines].map(([ref, l]) => `${ref}=${l.type}(${l.args.join(",")});`).join("\n")}\n${this.tail}`; }
  get(ref: string | undefined): Line { const l = this.lines.get(ref ?? ""); if (!l) throw new Error(`the file has no ${ref}`); return l; }
  add(type: string, ...args: string[]): string { const ref = `#${++this.last}`; this.lines.set(ref, { type, args }); return ref; }
  of(type: string): [string, Line][] { return [...this.lines].filter(([, l]) => l.type === type); }
  drop(ref: string): void { this.lines.delete(ref); }
  /** The line of a property of an element. */
  property(ref: string, name: string): Line {
    for (const [, rel] of this.of("IFCRELDEFINESBYPROPERTIES")) if (refs(rel.args[4]).includes(ref)) for (const p of refs(this.get(refs(rel.args[5])[0]).args[4])) if (this.get(p).args[0] === `'${name}'`) return this.get(p);
    throw new Error(`${ref} has no ${name}`);
  }
  /** An element by the ID the file gives it. */
  find(id: string): string {
    for (const [, rel] of this.of("IFCRELDEFINESBYPROPERTIES")) for (const p of refs(this.get(refs(rel.args[5])[0]).args[4])) { const l = this.get(p); if (l.args[0] === "'MutinyId'" && l.args[2] === `IFCLABEL('${id}')`) return refs(rel.args[4])[0] ?? ""; }
    throw new Error(`the file has no ${id}`);
  }
  point(ref: string | undefined): Vec3 { const [x = 0, y = 0, z = 0] = (this.get(ref).args[0] ?? "").replace(/[()]/g, "").split(",").map(Number); return [x, y, z]; }
  /** The placement an element stands on, made its own first because points and directions are shared. */
  private own(element: string): Line { const lp = this.get(refs(this.get(element).args[5])[0]), copy = this.add("IFCAXIS2PLACEMENT3D", ...this.get(refs(lp.args[1])[0]).args); lp.args[1] = copy; return this.get(copy); }
  move(element: string, by: Vec3): void { const a = this.own(element), p = this.point(refs(a.args[0])[0]); a.args[0] = this.add("IFCCARTESIANPOINT", `(${p.map((v, i) => num(v + (by[i] ?? 0))).join(",")})`); }
  turn(element: string, axis: Vec3, ref: Vec3): void { const a = this.own(element); a.args[1] = this.add("IFCDIRECTION", `(${axis.map(num).join(",")})`); a.args[2] = this.add("IFCDIRECTION", `(${ref.map(num).join(",")})`); }
  way(element: string): { readonly z: Vec3; readonly x: Vec3 } { const a = this.get(refs(this.get(refs(this.get(element).args[5])[0]).args[1])[0]); return { z: this.point(refs(a.args[1])[0]), x: this.point(refs(a.args[2])[0]) }; }
  /** Its solids, and the section one is drawn from, made its own. */
  solids(element: string): Line[] { return refs(this.get(refs(this.get(refs(this.get(element).args[6])[0]).args[2])[0]).args[3]).map((r) => this.get(r)); }
  section(solid: Line): Line { const copy = this.add(this.get(solid.args[0]).type, ...this.get(solid.args[0]).args); solid.args[0] = copy; return this.get(copy); }
  /** Every relationship that names an element in a list forgets it. One that is left with nothing goes too. */
  forget(element: string, type?: string): void {
    for (const [ref, l] of [...this.lines]) if (l.type.startsWith("IFCREL") && (!type || l.type === type)) {
      const k = l.args.findIndex((a) => a.startsWith("(") && refs(a).includes(element));
      if (k >= 0) { const left = refs(l.args[k]).filter((r) => r !== element); if (left.length) l.args[k] = `(${left.join(",")})`; else this.drop(ref); } else if (l.args.includes(element)) this.drop(ref);
    }
  }
  remove(element: string): void { this.forget(element); this.drop(element); }
  material(element: string): Line { const found = this.of("IFCRELASSOCIATESMATERIAL").find(([, l]) => refs(l.args[4]).includes(element)); if (!found) throw new Error(`${element} has no material`); return found[1]; }
  host(opening: string): Line { const found = this.of("IFCRELVOIDSELEMENT").find(([, l]) => l.args[5] === opening); if (!found) throw new Error(`${opening} has no host`); return found[1]; }
  holder(element: string): Line { const found = this.of("IFCRELAGGREGATES").find(([, l]) => refs(l.args[5]).includes(element)); if (!found) throw new Error(`${element} is in no assembly`); return found[1]; }
  named(relation: string): Line { const found = this.of("IFCRELCONNECTSWITHREALIZINGELEMENTS").find(([, l]) => l.args[2] === `'${relation}'`); if (!found) throw new Error(`no connection ${relation}`); return found[1]; }
}

export type DamageArea = "file" | "geometry" | "material" | "relationship" | "identity" | "information";
export interface Damage { readonly name: string; readonly area: DamageArea; /** What the report has to name. */ readonly about: string; readonly change: (f: StepFile) => void; /** One of the plain kinds of fault every check of a fabrication model has to find first. */ readonly first?: true }
const scaled = (l: Line, k: number, to: number): void => { l.args[k] = num(to); };
const label = (v: string): string => `IFCLABEL('${v}')`;
const swap = (l: Line, k: number, a: string, b: string): void => { l.args[k] = `(${refs(l.args[k]).map((r) => (r === a ? b : r)).join(",")})`; };

/**
 * The test frame's damages: a girder `g0` on column flanges, a filler `f1` with a cope, plates, bolts, welds and the base
 * of `c00`. IDs are those the file gives.
 */
export const DAMAGES: readonly Damage[] = [
  // Bolts and rods
  { name: "a bolt 50 mm to one side", area: "geometry", about: "g0:start/bolt-1", first: true, change: (f) => f.move(f.find("g0:start/bolt-1"), [0, 0, 50]) },
  { name: "a bolt 30 mm along its own line", area: "geometry", about: "g0:start/bolt-2", change: (f) => { const b = f.find("g0:start/bolt-2"), { z } = f.way(b); f.move(b, [z[0] * 30, z[1] * 30, z[2] * 30]); } },
  { name: "a bolt turned end for end", area: "geometry", about: "g0:start/bolt-3", change: (f) => { const b = f.find("g0:start/bolt-3"), { z, x } = f.way(b); f.turn(b, [-z[0], -z[1], -z[2]], x); } },
  { name: "a bolt of another diameter", area: "geometry", about: "g0:start/bolt-1", change: (f) => { const b = f.find("g0:start/bolt-1"), [s] = f.solids(b); if (s) scaled(f.section(s), 3, 11.1125); scaled(f.get(b), 8, 22.225); } },
  { name: "a bolt of another length", area: "geometry", about: "g0:start/bolt-1", change: (f) => { const b = f.find("g0:start/bolt-1"), [s] = f.solids(b); if (s) scaled(s, 3, 76.2); scaled(f.get(b), 9, 76.2); } },
  { name: "a bolt that is not there", area: "geometry", about: "g0:start/bolt-4", change: (f) => f.remove(f.find("g0:start/bolt-4")) },
  { name: "a bolt too many", area: "identity", about: "g0:start/bolt-99", change: (f) => { const b = f.find("g0:start/bolt-1"), copy = f.add("IFCMECHANICALFASTENER", ...f.get(b).args.map((a, i) => (i === 0 ? "'0abcdefghijklmnopqrstu'" : a))), id = f.add("IFCPROPERTYSINGLEVALUE", "'MutinyId'", "$", label("g0:start/bolt-99"), "$"), set = f.add("IFCPROPERTYSET", "'0abcdefghijklmnopqrstv'", "$", "'Mutiny_Fabrication'", "$", `(${id})`); f.add("IFCRELDEFINESBYPROPERTIES", "'0abcdefghijklmnopqrstw'", "$", "$", "$", `(${copy})`, set); } },
  { name: "the same bolt twice", area: "identity", about: "g0:start/bolt-1", change: (f) => { const b = f.find("g0:start/bolt-1"), copy = f.add("IFCMECHANICALFASTENER", ...f.get(b).args.map((a, i) => (i === 0 ? "'0abcdefghijklmnopqrstu'" : a))); for (const [, l] of f.of("IFCRELDEFINESBYPROPERTIES")) if (refs(l.args[4]).includes(b)) l.args[4] = `(${b},${copy})`; } },
  { name: "an anchor rod 50 mm to one side", area: "geometry", about: "c00:base/rod-1", change: (f) => f.move(f.find("c00:base/rod-1"), [50, 0, 0]) },
  { name: "an anchor rod 50 mm too low", area: "geometry", about: "c00:base/rod-2", change: (f) => f.move(f.find("c00:base/rod-2"), [0, 0, -50]) },
  { name: "a bolt of another grade", area: "material", about: "g0:start/bolt-1", change: (f) => { const b = f.find("g0:start/bolt-1"); f.property(b, "Grade").args[2] = label("A490"); f.get(b).args[4] = "'A490'"; } },
  // Holes and copes
  { name: "a hole 50 mm to one side", area: "geometry", about: "g0:start/plate/hole-1", first: true, change: (f) => f.move(f.find("g0:start/plate/hole-1"), [0, 0, 50]) },
  { name: "a hole that is not there", area: "geometry", about: "g0:start/beam/hole-1", first: true, change: (f) => f.remove(f.find("g0:start/beam/hole-1")) },
  { name: "a hole of another diameter", area: "geometry", about: "g0:start/plate/hole-2", change: (f) => { const [s] = f.solids(f.find("g0:start/plate/hole-2")); if (s) scaled(f.section(s), 3, 15); } },
  { name: "a hole that stops inside the steel", area: "geometry", about: "g0:start/plate/hole-3", change: (f) => { const [s] = f.solids(f.find("g0:start/plate/hole-3")); if (s) scaled(s, 3, 6); } },
  { name: "a hole drilled at an angle", area: "geometry", about: "g0:start/plate/hole-4", change: (f) => { const h = f.find("g0:start/plate/hole-4"), { z, x } = f.way(h), a = 0.3; f.turn(h, [z[0] * Math.cos(a) + x[0] * Math.sin(a), z[1] * Math.cos(a) + x[1] * Math.sin(a), z[2] * Math.cos(a) + x[2] * Math.sin(a)], [x[0] * Math.cos(a) - z[0] * Math.sin(a), x[1] * Math.cos(a) - z[1] * Math.sin(a), x[2] * Math.cos(a) - z[2] * Math.sin(a)]); } },
  { name: "a hole given to another piece", area: "relationship", about: "g0:start/plate/hole-1", change: (f) => { f.host(f.find("g0:start/plate/hole-1")).args[4] = f.find("g0:end.plate"); } },
  { name: "a hole for another bolt", area: "relationship", about: "g0:start/plate/hole-1", change: (f) => { f.property(f.find("g0:start/plate/hole-1"), "Bolt").args[2] = label("g0:start/bolt-2"); } },
  { name: "a cope of another depth", area: "geometry", about: "f1", change: (f) => { const [, cope] = f.of("IFCOPENINGELEMENT").find(([, l]) => l.args[2] === "'Cope'" || l.args[2]?.startsWith("'Cope ")) ?? []; if (!cope) throw new Error("no cope"); const [s] = refs(f.get(refs(f.get(refs(cope.args[6])[0]).args[2])[0]).args[3]).map((r) => f.get(r)); if (s) { s.args[1] = f.add("IFCAXIS2PLACEMENT3D", f.add("IFCCARTESIANPOINT", "(0.,12.,0.)"), "$", "$"); } } },
  { name: "a cope that is not there", area: "geometry", about: "f1", change: (f) => { const [ref] = f.of("IFCOPENINGELEMENT").find(([, l]) => l.args[2] === "'Cope'" || l.args[2]?.startsWith("'Cope ")) ?? []; if (!ref) throw new Error("no cope"); f.remove(ref); } },
  // Plates
  { name: "a plate of another thickness", area: "geometry", about: "g0:start.plate", first: true, change: (f) => { const [s] = f.solids(f.find("g0:start.plate")); if (s) scaled(f.section(s), 4, 15.875); } },
  { name: "a plate of another width", area: "geometry", about: "g0:start.plate", change: (f) => { const [s] = f.solids(f.find("g0:start.plate")); if (s) scaled(f.section(s), 3, 152.4); } },
  { name: "a plate of another length", area: "geometry", about: "g0:start.plate", change: (f) => { const [s] = f.solids(f.find("g0:start.plate")); if (s) scaled(s, 3, 280); } },
  { name: "a plate turned a quarter about its length", area: "geometry", about: "g0:start.plate", change: (f) => { const p = f.find("g0:start.plate"), { z, x } = f.way(p); f.turn(p, z, [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]); } },
  { name: "a plate on the other side of the web", area: "geometry", about: "g0:start.plate", change: (f) => { const p = f.find("g0:start.plate"), { z, x } = f.way(p), v: Vec3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]; f.move(p, [v[0] * 18.73, v[1] * 18.73, v[2] * 18.73]); } },
  { name: "a base plate 25 mm too low", area: "geometry", about: "c00:base.plate", change: (f) => f.move(f.find("c00:base.plate"), [0, 0, -25]) },
  { name: "a plate that is not there", area: "geometry", about: "g0:start.plate", change: (f) => f.remove(f.find("g0:start.plate")) },
  { name: "a plate's corner cut off", area: "geometry", about: "g0:end.plate", change: (f) => { const [s] = f.solids(f.find("g0:end.plate")); if (!s) return; const old = f.get(s.args[0]), b = Number(old.args[3]) / 2, t = Number(old.args[4]) / 2, pts = [[-b, -t], [b - 30, -t], [b, t], [-b, t], [-b, -t]].map(([x, y]) => f.add("IFCCARTESIANPOINT", `(${num(x ?? 0)},${num(y ?? 0)})`)); s.args[0] = f.add("IFCARBITRARYCLOSEDPROFILEDEF", ".AREA.", old.args[1] ?? "$", f.add("IFCPOLYLINE", `(${pts.join(",")})`)); } },
  // Members
  { name: "a member 100 mm too long", area: "geometry", about: "g0", change: (f) => { const [s] = f.solids(f.find("g0")); if (s) scaled(s, 3, Number(s.args[3]) + 100); } },
  { name: "a member with another section's name", area: "geometry", about: "g0", change: (f) => { const [s] = f.solids(f.find("g0")); if (s) f.section(s).args[1] = "'W18X40'"; } },
  { name: "a member with a thicker web", area: "geometry", about: "g0", change: (f) => { const [s] = f.solids(f.find("g0")); if (s) { const p = f.section(s); scaled(p, 5, Number(p.args[5]) + 2); } } },
  { name: "a member 50 mm to one side", area: "geometry", about: "b00", change: (f) => f.move(f.find("b00"), [0, 50, 0]) },
  { name: "a member turned a quarter about its length", area: "geometry", about: "g0", change: (f) => { const p = f.find("g0"), { z, x } = f.way(p); f.turn(p, z, [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]); } },
  { name: "a member upside down about its own line", area: "geometry", about: "g0", change: (f) => { const p = f.find("g0"), { z, x } = f.way(p); f.turn(p, z, [-x[0], -x[1], -x[2]]); } },
  { name: "a member that is not there", area: "geometry", about: "f0", change: (f) => f.remove(f.find("f0")) },
  { name: "a whole level 300 mm higher", area: "geometry", about: "", change: (f) => { const [, s] = f.of("IFCBUILDINGSTOREY").at(-1) ?? []; if (!s) return; const lp = f.get(refs(s.args[5])[0]), a = f.get(refs(lp.args[1])[0]), p = f.point(refs(a.args[0])[0]); lp.args[1] = f.add("IFCAXIS2PLACEMENT3D", f.add("IFCCARTESIANPOINT", `(${num(p[0])},${num(p[1])},${num(p[2] + 300)})`), "$", "$"); } },
  // Welds
  { name: "a weld 20 mm from its edge", area: "geometry", about: "g0:start/weld", change: (f) => f.move(f.find("g0:start/weld"), [20, 0, 0]) },
  { name: "a weld that is not there", area: "geometry", about: "g0:start/weld", change: (f) => f.remove(f.find("g0:start/weld")) },
  { name: "a weld of another size", area: "geometry", about: "g0:start/weld", change: (f) => { f.property(f.find("g0:start/weld"), "WeldSize").args[2] = "IFCLENGTHMEASURE(6.35)"; } },
  { name: "a weld on one side only", area: "geometry", about: "g0:start/weld", change: (f) => { const rep = f.get(refs(f.get(refs(f.get(f.find("g0:start/weld")).args[6])[0]).args[2])[0]); rep.args[3] = `(${refs(rep.args[3])[0]})`; } },
  { name: "a base weld with a side left out", area: "geometry", about: "c00:base/weld", change: (f) => { const rep = f.get(refs(f.get(refs(f.get(f.find("c00:base/weld")).args[6])[0]).args[2])[0]); rep.args[3] = `(${refs(rep.args[3]).slice(1).join(",")})`; } },
  { name: "a base weld 15 mm away from its column", area: "geometry", about: "c00:base/weld", change: (f) => f.move(f.find("c00:base/weld"), [15, 0, 0]) },
  // Grades
  { name: "every wide flange of another grade", area: "material", about: "g0", first: true, change: (f) => { for (const [, l] of f.of("IFCMATERIAL")) if (l.args[0] === "'A992'") l.args[0] = "'A36'"; } },
  { name: "the bolts' material of another grade, and their words left right", area: "material", about: "g0:start/bolt-1", first: true, change: (f) => { for (const [, l] of f.of("IFCMATERIAL")) if (l.args[0] === "'A325'") l.args[0] = "'A307'"; } },
  { name: "one plate of another grade", area: "material", about: "g0:start.plate", change: (f) => { const p = f.find("g0:start.plate"), was = f.material(p); was.args[4] = `(${refs(was.args[4]).filter((r) => r !== p).join(",")})`; f.add("IFCRELASSOCIATESMATERIAL", "'0abcdefghijklmnopqrstx'", "$", "$", "$", `(${p})`, f.add("IFCMATERIAL", "'A572-50'", "$", "'steel'")); } },
  { name: "a member with no material", area: "material", about: "g0", change: (f) => { const p = f.find("g0"); f.forget(p, "IFCRELASSOCIATESMATERIAL"); } },
  { name: "a material profile unlike the steel drawn", area: "material", about: "g0", change: (f) => { const usage = f.get(f.material(f.find("g0")).args[5]), profile = f.get(refs(f.get(refs(usage.args[0])[0]).args[2])[0]), copy = f.get(profile.args[3]); profile.args[3] = f.add(copy.type, ...copy.args.map((a, i) => (i === 4 ? num(Number(a) + 25) : a))); } },
  // Relationships
  { name: "a plate left out of its assembly", area: "relationship", about: "g0:start.plate", first: true, change: (f) => f.forget(f.find("g0:start.plate"), "IFCRELAGGREGATES") },
  { name: "a plate in another column's assembly", area: "relationship", about: "g0:start.plate", change: (f) => { const p = f.find("g0:start.plate"), other = f.holder(f.find("c20")); f.forget(p, "IFCRELAGGREGATES"); other.args[5] = `(${[...refs(other.args[5]), p].join(",")})`; } },
  { name: "a weld left out of its assembly", area: "relationship", about: "g0:start/weld", change: (f) => f.forget(f.find("g0:start/weld"), "IFCRELAGGREGATES") },
  { name: "a field bolt put in an assembly", area: "relationship", about: "g0:start/bolt-1", change: (f) => { const b = f.find("g0:start/bolt-1"), other = f.holder(f.find("c00")); f.forget(b, "IFCRELCONTAINEDINSPATIALSTRUCTURE"); other.args[5] = `(${[...refs(other.args[5]), b].join(",")})`; } },
  { name: "a piece in an assembly and loose on its level", area: "relationship", about: "g0:start.plate", change: (f) => { const [, s] = f.of("IFCRELCONTAINEDINSPATIALSTRUCTURE")[0] ?? []; if (s) s.args[4] = `(${[...refs(s.args[4]), f.find("g0:start.plate")].join(",")})`; } },
  { name: "a loose piece that is nowhere", area: "relationship", about: "g0:start/bolt-1", change: (f) => f.forget(f.find("g0:start/bolt-1"), "IFCRELCONTAINEDINSPATIALSTRUCTURE") },
  { name: "a connection with another beam", area: "relationship", about: "g0:start", change: (f) => { f.named("g0:start").args[6] = f.find("g1"); } },
  { name: "a connection without one of its bolts", area: "relationship", about: "g0:start", change: (f) => { const c = f.named("g0:start"), b = f.find("g0:start/bolt-1"); c.args[7] = `(${refs(c.args[7]).filter((r) => r !== b).join(",")})`; } },
  { name: "a connection that is not there", area: "relationship", about: "g0:start", change: (f) => { const c = f.named("g0:start"); for (const [ref, l] of f.lines) if (l === c) f.drop(ref); } },
  { name: "a weld that joins another piece", area: "relationship", about: "g0:start/weld", change: (f) => { f.named("g0:start/weld").args[6] = f.find("g1:start.plate"); } },
  { name: "bolts that fasten another plate", area: "relationship", about: "g0:start", change: (f) => { const p = f.find("g0:start.plate"), q = f.find("g1:start.plate"); for (const [, l] of f.of("IFCRELCONNECTSWITHREALIZINGELEMENTS")) if (l.args[8] === "'bolts'") for (const k of [5, 6]) if (l.args[k] === p) l.args[k] = q; f.property(f.find("g0:start/bolt-1"), "Joins").args[2] = label("g0, g1:start.plate"); } },
  { name: "a relationship with something that is not in the file", area: "file", about: "", change: (f) => { const c = f.named("g0:start"); swap(c, 7, f.find("g0:start/bolt-1"), "#9999999"); } },
  // Identity
  { name: "one GlobalId on two elements", area: "identity", about: "b01", change: (f) => { f.get(f.find("b01")).args[0] = f.get(f.find("b00")).args[0] ?? ""; } },
  { name: "a new GlobalId for a piece", area: "identity", about: "b00", change: (f) => { f.get(f.find("b00")).args[0] = "'0abcdefghijklmnopqrstu'"; } },
  { name: "a piece with no Mutiny ID", area: "identity", about: "B00", change: (f) => { f.property(f.find("b00"), "MutinyId").args[2] = label(""); } },
  { name: "a piece with another's Mutiny ID", area: "identity", about: "b01", change: (f) => { f.property(f.find("b00"), "MutinyId").args[2] = label("b01"); } },
  { name: "a piece said to come from another element", area: "identity", about: "b00", change: (f) => { f.property(f.find("b00"), "SourceElement").args[2] = label("b11"); } },
  { name: "a file said to be of another model revision", area: "identity", about: "", change: (f) => { f.property(f.of("IFCPROJECT")[0]?.[0] ?? "", "SourceModelRevision").args[2] = "IFCINTEGER(999)"; } },
  // What the file says in words
  { name: "a length in words unlike the steel", area: "information", about: "g0", change: (f) => { f.property(f.find("g0"), "Length").args[2] = "IFCLENGTHMEASURE(5000.)"; } },
  { name: "a weight in words that is wrong", area: "information", about: "g0", change: (f) => { f.property(f.find("g0"), "Weight").args[2] = "IFCMASSMEASURE(10.)"; } },
  { name: "a wrong assembly mark", area: "information", about: "g0", change: (f) => { f.property(f.find("g0"), "AssemblyMark").args[2] = label("B99"); } },
  { name: "a piece without its warning", area: "information", about: "g0", change: (f) => { f.property(f.find("g0"), "Status").args[2] = label("FOR FABRICATION"); } },
  // The file itself
  { name: "lengths in meters", area: "file", about: "", change: (f) => { for (const [, l] of f.of("IFCSIUNIT")) if (l.args[1] === ".LENGTHUNIT.") l.args[2] = "$"; } },
  { name: "a line with a value missing", area: "file", about: "", change: (f) => { f.get(f.find("g0:start/bolt-1")).args.pop(); } },
  { name: "a file of another version of the standard", area: "file", about: "", change: (f) => { f.head = f.head.replace("IFC4X3_ADD2", "IFC4"); } },
  { name: "a plate written as another kind of element", area: "identity", about: "g0:start.plate", change: (f) => { f.get(f.find("g0:start.plate")).type = "IFCMEMBER"; } },
  { name: "a grade as a number", area: "information", about: "g0:start/bolt-1", change: (f) => { f.property(f.find("g0:start/bolt-1"), "Grade").args[2] = "IFCINTEGER(325)"; } },
  { name: "a plate without its design document", area: "information", about: "g0:start.plate", change: (f) => { f.property(f.find("g0:start.plate"), "DesignDocument").args[0] = "'Document'"; } },
  { name: "a weld without its size", area: "information", about: "g0:start/weld", change: (f) => { f.property(f.find("g0:start/weld"), "WeldSize").args[0] = "'Size'"; } },
  { name: "a value the standard does not have", area: "file", about: "", change: (f) => { const b = f.get(f.find("g0:start/bolt-1")); b.args[b.args.length - 1] = ".RIVETED."; } },
];
export const damaged = (text: string, d: Damage): string => { const f = new StepFile(text); d.change(f); const out = f.text(); if (out === new StepFile(text).text()) throw new Error(`${d.name} changed nothing`); return out; };
