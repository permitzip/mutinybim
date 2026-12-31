// SPDX-License-Identifier: Apache-2.0
import { near, type Check } from "./checks";
import type { FrameCoreResult } from "./core.js";
import type { ExpectedJob } from "./frame-checks";
import type { Vec3 } from "./frame-joints";

/**
 * Reads the finished 3D model file back from its own text: every piece, bolt, rod and weld once, by the ID it has in the
 * manifest, at its own place in the model, with its marks, and every hole as an opening in its piece.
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

export function checkFabricationIfc(source: string, e: ExpectedJob, core: FrameCoreResult): Check {
  const check = "3D model file: every piece, bolt, rod and weld once, at its place in the model with its marks, and every hole as an opening, read back from the file", problems: string[] = [], no = (bad: boolean, words: string) => { if (bad) problems.push(words); };
  const all = new Map<string, Entity>(), body = source.split("\n"), get = (ref: string | undefined) => (ref ? all.get(ref) : undefined);
  for (const line of body.slice(body.indexOf("DATA;") + 1)) { const m = LINE.exec(line); if (m) all.set(`#${m[1]}`, { type: m[2] ?? "", args: split(m[3] ?? "") }); }
  no(!source.startsWith("ISO-10303-21;") || !source.trimEnd().endsWith("END-ISO-10303-21;") || !source.includes("FILE_SCHEMA(('IFC4'));"), "is not a whole IFC4 file");
  no([...all.values()].some((x) => x.args.some((a) => refs(a).some((r) => !all.has(r)))), "points at something that is not in it");
  const point = (ref: string | undefined): Vec3 => { const [x = 0, y = 0, z = 0] = (get(ref)?.args[0] ?? "").replace(/[()]/g, "").split(",").map(Number); return [x, y, z]; };
  /** Where a placement is, with the levels it stands on. Those are never turned. */
  const placeOf = (ref: string | undefined): Vec3 => { const p = get(ref); if (p?.type !== "IFCLOCALPLACEMENT") return [0, 0, 0]; const under = placeOf(refs(p.args[0])[0]), at = point(refs(get(refs(p.args[1])[0])?.args[0])[0]); return [under[0] + at[0], under[1] + at[1], under[2] + at[2]]; };
  const owns = new Map<string, Map<string, string>>(), openings = new Map<string, number>(), guids: string[] = [];
  for (const x of all.values()) {
    if (x.type === "IFCRELDEFINESBYPROPERTIES") for (const el of refs(x.args[4])) owns.set(el, new Map(refs(get(refs(x.args[5])[0])?.args[4]).map((r) => { const a = get(r)?.args ?? []; return [word(a[0]), a[2] ?? ""] as const; })));
    if (x.type === "IFCRELVOIDSELEMENT") { const el = refs(x.args[4])[0] ?? ""; openings.set(el, (openings.get(el) ?? 0) + 1); }
    if (/^'[0-9A-Za-z_$]{22}'$/.test(x.args[0] ?? "")) guids.push(x.args[0] ?? "");
  }
  no(new Set(guids).size !== guids.length, "gives two things one ID");
  const mark = new Map(core.marks.flatMap((m) => m.ids.map((id) => [id, m.mark] as const))), held = new Map(core.assemblies.flatMap((a) => a.ids.flatMap((id) => [[id, a.mark] as const, ...e.joints.filter((j) => j.support === id).map((j) => [j.plateId, a.mark] as const), ...e.bases.filter((b) => b.column === id).map((b) => [b.plateId, a.mark] as const)])));
  interface Want { readonly type: string; readonly openings?: number; readonly marks?: readonly [string, string]; readonly at?: readonly Vec3[] }
  const along = (p: Vec3, way: Vec3, by: number): Vec3 => [p[0] + way[0] * by, p[1] + way[1] * by, p[2] + way[2] * by];
  // A beam is placed on its top line and a column on its middle line, where their steel starts. A plate is placed at the middle of either end.
  const piece = (id: string, type: string, holes: number, at: readonly Vec3[]): readonly [string, Want] => [id, { type, openings: holes, marks: [mark.get(id) ?? "", held.get(id) ?? ""], at }], ends = (middle: Vec3, way: Vec3, length: number) => [along(middle, way, length / 2), along(middle, way, -length / 2)];
  const wanted = new Map<string, Want>([
    ...e.members.map((m) => piece(m.member.id, m.member.kind === "beam" ? "IFCBEAM" : "IFCCOLUMN", m.piece.holes.length + (m.piece.copes?.length ?? 0), [along(along(m.member.origin, m.member.axes.x, m.startCut), m.member.axes.v, m.member.kind === "beam" ? m.member.section.depth / 2 : 0)])), ...e.joints.map((j) => piece(j.plateId, "IFCPLATE", j.plateHoles.length, ends(j.plateAt, j.axes.up, j.spec.plateHeight))), ...e.bases.flatMap((b) => [piece(b.plateId, "IFCPLATE", 4, ends(b.plateAt, b.axes.along, b.spec.plateLength)), ...b.washerIds.map((id, i) => { const at = b.washersAt[i] ?? b.plateAt; return piece(id, "IFCPLATE", 1, [...ends(at, b.axes.along, b.spec.washerSize), ...ends(at, b.axes.across, b.spec.washerSize)]); })]),
    ...e.joints.flatMap((j) => [...j.beamHoles.map((_, i) => [`${j.key}/bolt-${i + 1}`, { type: "IFCMECHANICALFASTENER" }] as const), [`${j.key}/weld`, { type: "IFCFASTENER" }] as const]), ...e.bases.flatMap((b) => [...b.rodTops.map((_, i) => [`${b.key}/rod-${i + 1}`, { type: "IFCMECHANICALFASTENER" }] as const), [`${b.key}/weld`, { type: "IFCFASTENER" }] as const]),
  ]);
  const seen = new Set<string>();
  for (const [ref, x] of all) {
    if (!["IFCBEAM", "IFCCOLUMN", "IFCPLATE", "IFCMECHANICALFASTENER", "IFCFASTENER"].includes(x.type)) continue;
    const props = owns.get(ref), id = word(props?.get("MutinyId")), want = wanted.get(id);
    if (!want || seen.has(id) || want.type !== x.type) { problems.push(`has ${id || "a piece with no ID"}, which is not in this job, is there twice or is of another kind`); continue; }
    seen.add(id);
    no(word(props?.get("Status")) !== "NOT FOR FABRICATION", `does not label ${id}`);
    no(want.openings !== undefined && (openings.get(ref) ?? 0) !== want.openings, `has ${openings.get(ref) ?? 0} openings in ${id}, not ${want.openings}`);
    no(want.marks !== undefined && (word(props?.get("PartMark")) !== want.marks[0] || word(props?.get("AssemblyMark")) !== want.marks[1]), `gives ${id} the wrong marks`);
    const at = placeOf(refs(x.args[5])[0]);
    if (want.at) no(!want.at.some((p) => p.every((v, i) => near(v, at[i] ?? Number.NaN))), `does not have ${id} at its place in the model`);
  }
  no(seen.size !== wanted.size, `lacks ${[...wanted.keys()].filter((id) => !seen.has(id)).slice(0, 5).join(", ")}`);
  return { check, problems };
}
