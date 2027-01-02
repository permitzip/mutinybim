// SPDX-License-Identifier: Apache-2.0
import { near, type Check } from "./checks";
import type { FrameCoreResult, IfcFacts } from "./core.js";
import { jobBolts, jobHoles, jobParts, jobWelds } from "./frame-parts";
import type { ExpectedJob } from "./frame-checks";
import type { Vec3 } from "./frame-joints";
import type { MemberSectionMm } from "./section-profile";

/**
 * Reads the finished 3D model file back from its own text: every piece, bolt, rod and weld once, by the ID it has in the
 * manifest, at its own place in the model, with its marks, every hole as an opening in its piece with the bolt that goes
 * through it, every connection with what it joins and what makes it, and every assembly with what the shop puts on it.
 */
const LINE = /^#(\d+)=([A-Z0-9]+)\((.*)\);$/;
interface Entity { readonly type: string; readonly args: readonly string[] }

/** The arguments of one line, split at the commas that are not inside brackets or words. */
function split(source: string): readonly string[] {
  const out: string[] = [];
  let depth = 0, quoted = false, from = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "'") quoted = !quoted;
    if (quoted) continue;
    if (c === "(") depth++; else if (c === ")") depth--; else if (c === "," && !depth) { out.push(source.slice(from, i)); from = i + 1; }
  }
  return [...out, source.slice(from)];
}
const refs = (s: string | undefined): readonly string[] => (s ?? "").match(/#\d+/g) ?? [];
const word = (s: string | undefined): string => /'((?:[^']|'')*)'/.exec(s ?? "")?.[1]?.replaceAll("''", "'") ?? "";

/** A placement in the model: where it is, and its own three directions. */
interface Frame { readonly o: Vec3; readonly x: Vec3; readonly y: Vec3; readonly z: Vec3 }
const HOME: Frame = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: Vec3): Vec3 => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
const turn = (f: Frame, p: Vec3): Vec3 => [0, 1, 2].map((k) => (f.x[k] ?? 0) * p[0] + (f.y[k] ?? 0) * p[1] + (f.z[k] ?? 0) * p[2]) as [number, number, number], put = (f: Frame, p: Vec3): Vec3 => { const t = turn(f, p); return [f.o[0] + t[0], f.o[1] + t[1], f.o[2] + t[2]]; };
/** How far a point is from a line, and how far along it. */
const from = (p: Vec3, o: Vec3, way: Vec3): { readonly off: number; readonly along: number } => { const d: Vec3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]], along = d[0] * way[0] + d[1] * way[1] + d[2] * way[2]; return { off: Math.hypot(d[0] - way[0] * along, d[1] - way[1] * along, d[2] - way[2] * along), along }; };
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");
/** A line's own end can be off by the file's rounding of a direction, over the length of a bolt. */
const LINE_TOLERANCE = 0.05;

const boxOf = (points: readonly Vec3[]): readonly number[] => [0, 1].map((k) => { const all = points.map((p) => p[k] ?? 0); return Math.max(...all) - Math.min(...all); });

export function checkFabricationIfc(source: string, e: ExpectedJob, core: FrameCoreResult, facts: IfcFacts): Check {
  const check = "3D model file: every piece, bolt, rod and weld once, at its place in the model with its marks, every hole as an opening with its bolt, and every connection and assembly with what is in it, read back from the file", problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  const all = new Map<string, Entity>(), body = source.split("\n"), get = (ref: string | undefined) => (ref ? all.get(ref) : undefined);
  for (const line of body.slice(body.indexOf("DATA;") + 1)) { const m = LINE.exec(line); if (m) all.set(`#${m[1]}`, { type: m[2] ?? "", args: split(m[3] ?? "") }); }
  no(!source.startsWith("ISO-10303-21;") || !source.trimEnd().endsWith("END-ISO-10303-21;") || !source.includes("FILE_SCHEMA(('IFC4X3_ADD2'));"), "is not a whole IFC4X3_ADD2 file");
  no([...all.values()].some((x) => x.args.some((a) => refs(a).some((r) => !all.has(r)))), "points at something that is not in it");
  const point = (ref: string | undefined): Vec3 => { const [x = 0, y = 0, z = 0] = (get(ref)?.args[0] ?? "").replace(/[()]/g, "").split(",").map(Number); return [x, y, z]; };
  const axesOf = (ref: string | undefined): Frame => { const a = get(ref)?.args ?? [], z = a[1] && a[1] !== "$" ? unit(point(refs(a[1])[0])) : HOME.z, near3 = a[2] && a[2] !== "$" ? point(refs(a[2])[0]) : HOME.x, y = unit(cross(z, near3)); return { o: point(refs(a[0])[0]), x: cross(y, z), y, z }; };
  const within = (under: Frame, own: Frame): Frame => ({ o: put(under, own.o), x: turn(under, own.x), y: turn(under, own.y), z: turn(under, own.z) });
  /** Where a placement is, with every placement it stands on. */
  const placeOf = (ref: string | undefined): Frame => { const p = get(ref); return p?.type === "IFCLOCALPLACEMENT" ? within(placeOf(refs(p.args[0])[0]), axesOf(refs(p.args[1])[0])) : HOME; };
  /** The solids of an element, each with its place in the model, its drawn section and its length. */
  const solidsOf = (x: Entity): readonly { readonly at: Frame; readonly section: Entity | undefined; readonly length: number }[] => refs(get(refs(get(refs(x.args[6])[0])?.args[2])[0])?.args[3]).map((r) => { const q = get(r), swept = q?.type === "IFCEXTRUDEDAREASOLID" ? q : get(refs(q?.args[0])[0]); return { at: within(placeOf(refs(x.args[5])[0]), axesOf(refs(swept?.args[1])[0])), section: get(refs(swept?.args[0])[0]), length: Number(swept?.args[3]) }; });
  const owns = new Map<string, Map<string, string>>(), openings = new Map<string, number>(), hostOf = new Map<string, string>(), gradeOf = new Map<string, string>(), guids: string[] = [];
  for (const x of all.values()) {
    if (x.type === "IFCRELDEFINESBYPROPERTIES") for (const el of refs(x.args[4])) owns.set(el, new Map([...(owns.get(el) ?? []), ...refs(get(refs(x.args[5])[0])?.args[4]).map((r) => { const a = get(r)?.args ?? []; return [word(a[0]), a[2] ?? ""] as const; })]));
    if (x.type === "IFCRELVOIDSELEMENT") { const el = refs(x.args[4])[0] ?? ""; openings.set(el, (openings.get(el) ?? 0) + 1); hostOf.set(refs(x.args[5])[0] ?? "", el); }
    if (x.type === "IFCRELASSOCIATESMATERIAL") { const m = get(refs(x.args[5])[0]), grade = m?.type === "IFCMATERIALPROFILESETUSAGE" ? get(refs(get(refs(get(refs(m.args[0])[0])?.args[2])[0])?.args[2])[0]) : m; for (const el of refs(x.args[4])) gradeOf.set(el, word(grade?.args[0])); }
    if (/^'[0-9A-Za-z_$]{22}'$/.test(x.args[0] ?? "")) guids.push(x.args[0] ?? "");
  }
  no(new Set(guids).size !== guids.length, "gives two things one ID");
  const mark = new Map(core.marks.flatMap((m) => m.ids.map((id) => [id, m.mark] as const))), parts = jobParts(e), held = new Map(core.assemblies.flatMap((a) => a.ids.flatMap((id) => [[id, a.mark] as const, ...parts.filter((p) => p.shipsOn === id).map((p) => [p.id, a.mark] as const)])));
  interface Want { readonly grade?: string; readonly section?: MemberSectionMm; readonly axes?: { readonly x: Vec3; readonly u: Vec3 }; readonly type: string; readonly openings?: number; readonly marks?: readonly [string, string]; readonly at?: readonly Vec3[] }
  const along = (p: Vec3, way: Vec3, by: number): Vec3 => [p[0] + way[0] * by, p[1] + way[1] * by, p[2] + way[2] * by];
  // A beam of a catalog wide flange is placed on its top line and every other member on its middle line, where their steel starts. A plate is placed at the middle of either end.
  const piece = (id: string, type: string, holes: number, at: readonly Vec3[]): readonly [string, Want] => [id, { type, openings: holes, marks: [mark.get(id) ?? "", held.get(id) ?? ""], at }], ends = (middle: Vec3, way: Vec3, length: number) => [along(middle, way, length / 2), along(middle, way, -length / 2)];
  const wanted = new Map<string, Want>([
    ...e.members.map((m): readonly [string, Want] => { const [id, want] = piece(m.member.id, m.member.kind === "beam" ? "IFCBEAM" : "IFCCOLUMN", m.piece.holes.length + (m.piece.copes?.length ?? 0), [along(along(m.member.origin, m.member.axes.x, m.startCut), m.member.axes.v, m.member.kind === "beam" && !m.member.section.own ? m.member.section.depth / 2 : 0)]); return [id, { ...want, section: m.member.section, axes: m.member.axes, grade: m.piece.grade }]; }), ...parts.map((p): readonly [string, Want] => { const [id, want] = piece(p.id, p.section ? "IFCMEMBER" : "IFCPLATE", p.holes.length, [...ends(p.at, p.axes.x, p.piece.lengthMm), ...(p.role === "plate washer" ? ends(p.at, p.axes.u, p.piece.heightMm) : [])]); return [id, { ...want, grade: p.piece.grade, ...(p.section ? { section: p.section } : {}) }]; }),
    ...jobBolts(e).map((b) => [b.id, { type: "IFCMECHANICALFASTENER" }] as const), ...e.bases.flatMap((b) => b.rodTops.map((_, i) => [`${b.key}/rod-${i + 1}`, { type: "IFCMECHANICALFASTENER" }] as const)), ...jobWelds(e).map((w) => [w.id, { type: "IFCFASTENER" }] as const),
  ]);
  const seen = new Set<string>(), nameOf = new Map([...owns].map(([ref, p]) => [ref, word(p.get("MutinyId"))] as const)), named = (r: string): string => nameOf.get(r) ?? "";
  const drawn = new Set(facts.holes.map((h) => h.id)), holes = new Map(jobHoles(e).filter((h) => wanted.has(h.piece)).map((h) => [h.id, h] as const)), holesSeen = new Set<string>(), throughBolt = new Map<string, Vec3[]>();
  for (const h of holes.values()) throughBolt.set(h.bolt, [...(throughBolt.get(h.bolt) ?? []), h.at]);
  const sizeOf = new Map([...jobBolts(e).map((b) => [b.id, { d: b.diameter, long: b.length, through: b.through }] as const), ...e.bases.flatMap((b) => b.rodTops.map((_, i) => [`${b.key}/rod-${i + 1}`, { d: b.spec.rodDiameter, long: b.rodLengthMm, through: [b.plateId, b.washerIds[i] ?? ""] }] as const))]);
  const welds = new Map(jobWelds(e).map((w) => [w.id, w] as const)), middles = new Map(parts.map((p) => [p.id, p] as const));
  /** The area and box of a drawn section, whichever way the file says it. Curves count as they are. */
  const drawnSection = (x: Entity | undefined): { readonly name: string; readonly kind: string; readonly sizes: readonly number[] } => ({ name: word(x?.args[1]), kind: x?.type ?? "", sizes: x?.type === "IFCARBITRARYCLOSEDPROFILEDEF" ? boxOf(refs(get(refs(x.args[2])[0])?.args[0]).map(point)) : (x?.args.slice(3) ?? []).map((a) => (a === "$" ? 0 : Number(a))) });
  const sectionProblem = (s: MemberSectionMm, product: Entity): string | null => {
    const shape = refs(get(refs(get(refs(product.args[6])[0])?.args[2])[0])?.args[3])[0], solid = get(shape), swept = solid?.type === "IFCEXTRUDEDAREASOLID" ? solid : get(refs(solid?.args[0])[0]), got = drawnSection(get(refs(swept?.args[0])[0])), z = s.sizes;
    const [kind, want]: readonly [string, readonly number[]] = z.slope ? ["IFCARBITRARYCLOSEDPROFILEDEF", [z.width, z.depth]] : s.kind === "I" ? ["IFCISHAPEPROFILEDEF", [z.width, z.depth, z.web, z.flange, z.root, z.toe]] : s.kind === "C" ? ["IFCUSHAPEPROFILEDEF", [z.depth, z.width, z.web, z.flange, z.root, z.toe]]
      : s.kind === "L" ? ["IFCLSHAPEPROFILEDEF", [z.depth, z.width, z.web, z.root, z.toe]] : s.kind === "RHS" ? ["IFCRECTANGLEHOLLOWPROFILEDEF", [z.width, z.depth, z.web, z.inside, z.outside]] : ["IFCCIRCLEHOLLOWPROFILEDEF", [z.depth / 2, z.web]];
    return got.name.toUpperCase() !== s.name.toUpperCase() ? `names its section ${got.name}` : got.kind !== kind || want.some((v, i) => !near(v, got.sizes[i] ?? Number.NaN)) ? `gives it the section ${got.kind} ${got.sizes.join(", ")}, not ${kind} ${want.map((v) => Number(v.toFixed(3))).join(", ")}` : null;
  };
  for (const [ref, x] of all) {
    if (!["IFCBEAM", "IFCCOLUMN", "IFCPLATE", "IFCMEMBER", "IFCMECHANICALFASTENER", "IFCFASTENER"].includes(x.type)) continue;
    const props = owns.get(ref), id = word(props?.get("MutinyId")), want = wanted.get(id);
    if (!want || seen.has(id) || want.type !== x.type) { problems.push(`has ${id || "a piece with no ID"}, which is not in this job, is there twice or is of another kind`); continue; }
    seen.add(id);
    no(word(props?.get("Status")) !== "NOT FOR FABRICATION", `does not label ${id}`);
    no(want.openings !== undefined && (openings.get(ref) ?? 0) !== want.openings, `has ${openings.get(ref) ?? 0} openings in ${id}, not ${want.openings}`);
    no(want.marks !== undefined && (word(props?.get("PartMark")) !== want.marks[0] || word(props?.get("AssemblyMark")) !== want.marks[1]), `gives ${id} the wrong marks`);
    no(want.grade !== undefined && gradeOf.get(ref)?.toUpperCase() !== want.grade.toUpperCase(), `gives ${id} the material ${gradeOf.get(ref) ?? "none"}`);
    const place = placeOf(refs(x.args[5])[0]), at = place.o, bolt = sizeOf.get(id), weld = welds.get(id);
    if (bolt) {
      const [solid] = solidsOf(x);
      no(!solid || !near(bolt.long, solid.length) || !near(bolt.d / 2, Number(solid.section?.args[3])) || !near(bolt.d, Number(x.args[8])) || !near(bolt.long, Number(x.args[9])), `gives ${id} another size`);
      no((throughBolt.get(id) ?? []).some((p) => { const d = from(p, at, place.z); return d.off > LINE_TOLERANCE || d.along < 0 || d.along > bolt.long; }), `does not have ${id} in its holes`);
      no(word(props?.get("Joins")) !== bolt.through.join(", "), `has ${id} joining other pieces`);
    }
    if (weld) {
      const plate = middles.get(weld.between[1]), reach = plate ? Math.hypot(plate.piece.lengthMm, plate.piece.heightMm, plate.piece.thicknessMm) / 2 + 2 * weld.size : 0, solids = solidsOf(x);
      no(!solids.length || solids.some((q) => !near(weld.size, boxOf(refs(get(refs(q.section?.args[2])[0])?.args[0]).map(point))[0] ?? Number.NaN)) || !near(weld.length, Number(/\(([^)]*)\)/.exec(props?.get("WeldLength") ?? "")?.[1]), weld.sides === "around" ? 0.5 : undefined), `gives ${id} another size or length`);
      no(!plate || solids.some((q) => Math.hypot(q.at.o[0] - plate.at[0], q.at.o[1] - plate.at[1], q.at.o[2] - plate.at[2]) > reach), `does not have ${id} at its plate`);
      // One on both sides is a run on each face of the plate, along all of the edge against its support.
      const { line } = weld, runs = line ? solids.map((q) => ({ q, ...from(q.at.o, line.at, line.along), out: from(q.at.o, line.at, line.into).along, turned: from(q.at.z, HOME.o, line.along).off, leg: from(q.at.x, HOME.o, line.into).along })) : [];
      no(line !== null && (runs.length !== 2 || runs.some((r) => !near(line.length, r.q.length) || Math.abs(r.off - line.thickness / 2) > LINE_TOLERANCE || Math.abs(r.out) > LINE_TOLERANCE || Math.abs(Math.abs(r.along) - line.length / 2) > LINE_TOLERANCE || r.turned > 1e-6 || r.leg < 0.999999)), `does not have ${id} along the edge of its plate that is against ${weld.between[0]}`);
      no(word(props?.get("Joins")) !== weld.between.join(", "), `has ${id} joining other pieces`);
    }
    if (want.section && want.axes) {
      const wrong = sectionProblem(want.section, x), { z, x: ref3 } = place, { axes } = want;
      if (wrong) problems.push(`${id}: ${wrong}`);
      no([0, 1, 2].some((i) => Math.abs((z[i] ?? 0) - (axes.x[i] ?? 0)) > 1e-5 || Math.abs((ref3[i] ?? 0) - (axes.u[i] ?? 0)) > 1e-5) && want.section.own, `has ${id} turned another way than the model`);
    }
    if (want.at) no(!want.at.some((p) => p.every((v, i) => near(v, at[i] ?? Number.NaN))), `does not have ${id} at its place in the model`);
  }
  for (const [ref, x] of all) {
    if (x.type !== "IFCOPENINGELEMENT" || word(x.args[4]) !== "bolt hole") continue;
    const id = named(ref), h = holes.get(id), props = owns.get(ref), [solid] = solidsOf(x);
    if (!h || holesSeen.has(id)) { problems.push(`has a hole ${id || "with no ID"}, which is not in this job or is there twice`); continue; }
    holesSeen.add(id);
    const at = solid ? from(h.at, solid.at.o, solid.at.z) : null;
    no(!at || !solid || at.off > LINE_TOLERANCE || at.along < 0 || at.along > solid.length || !near(h.diameter / 2, Number(solid.section?.args[3])), `does not have ${id} at its place or size`);
    no(named(hostOf.get(ref) ?? "") !== h.piece || word(props?.get("Bolt")) !== h.bolt, `has ${id} in another piece or for another bolt`);
  }
  no(holesSeen.size !== holes.size || drawn.size !== holes.size, `lacks the holes ${[...holes.keys()].filter((id) => !holesSeen.has(id)).slice(0, 5).join(", ")}`);
  const joints = new Map(facts.joints.map((j) => [j.id, j] as const)), jointsSeen = new Set<string>();
  for (const x of all.values()) if (x.type === "IFCRELCONNECTSWITHREALIZINGELEMENTS") {
    const j = joints.get(word(x.args[2]));
    no(!j || jointsSeen.has(j.id) || named(refs(x.args[5])[0] ?? "") !== j.relating || named(refs(x.args[6])[0] ?? "") !== j.related || word(x.args[8]) !== j.kind || !same(refs(x.args[7]).map(named), j.by), `has the connection ${word(x.args[2])} wrong or twice`);
    if (j) jointsSeen.add(j.id);
  }
  no(jointsSeen.size !== joints.size, `lacks the connections ${[...joints.keys()].filter((id) => !jointsSeen.has(id)).slice(0, 5).join(", ")}`);
  // An assembly holds its main piece, what is welded or bolted to it in the shop, and those welds and bolts.
  const groups = new Map([...all.values()].filter((x) => x.type === "IFCRELAGGREGATES" && get(refs(x.args[4])[0])?.type === "IFCELEMENTASSEMBLY").map((x) => [word(owns.get(refs(x.args[4])[0] ?? "")?.get("MainPiece")), refs(x.args[5]).map(named)] as const)), mains = core.assemblies.flatMap((a) => a.ids);
  for (const id of mains) { const on = parts.filter((p) => p.shipsOn === id).map((p) => p.id), all3 = [id, ...on, ...facts.shipsWith.filter(([, m]) => m === id).map(([k]) => k)]; no(on.length ? !same(groups.get(id) ?? [], all3) : groups.has(id), `has other pieces in the assembly of ${id}`); }
  no(groups.size !== mains.filter((id) => parts.some((p) => p.shipsOn === id)).length, "has an assembly that is not in this job");
  const project = owns.get([...all].find(([, x]) => x.type === "IFCPROJECT")?.[0] ?? "");
  no(facts.project.some(([k, , v]) => (typeof v === "string" ? word(project?.get(k)) !== v : !(project?.get(k) ?? "").includes(`(${v})`))), "does not say which model and issue it is from");
  no(seen.size !== wanted.size, `lacks ${[...wanted.keys()].filter((id) => !seen.has(id)).slice(0, 5).join(", ")}`);
  return { check, problems };
}
