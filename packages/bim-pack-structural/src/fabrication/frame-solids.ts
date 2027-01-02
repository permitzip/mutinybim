// SPDX-License-Identifier: Apache-2.0
import { fineLengthText, unitSystemOf, type UnitSystem } from "@permitzip/bim-kernel";
import type { ModelState } from "@permitzip/bim-kernel/types";
import type { PackReadScope } from "@permitzip/bim-pack/runtime";
import { inchText } from "./checks";
import { runFrameParts, type FrameSteel, type WeldRun } from "./core.js";
import { checkFrameBuilt, checkFrameMarks } from "./frame-checks";
import type { Vec3 } from "./frame-joints";
import { historyOf, memberRecords, settle, type Settled } from "./frame-package";
import { jobBolts, jobHoles, jobParts, jobWelds, type JobHole } from "./frame-parts";
import { changesFrom, type JobRecord } from "./frame-record";
import { readFrameJob, type DesignSource } from "./frame-request";
import { coreState } from "./frame-state";
import { expectedInModel } from "./job-axes";
import { printedName } from "./section-profile";
import { FABRICATION_LABEL } from "./shear-plate";
import { barFaces, filletFaces, pieceFaces, type SolidFace } from "./solid-faces";

/**
 * A job's steel as it is made, for the 3D view: every piece with its cuts and holes, every bolt, rod and weld, at its
 * place in the model. It is worked out from the model and the stated designs each time and is never kept, so it cannot
 * disagree with either. The files of the job are made from the same geometry and checked against the same figures.
 */
export type SolidKind = "member" | "plate" | "bolt" | "anchor rod" | "weld";
export interface FactRow { readonly label: string; readonly value: string }
export interface FabricationSolid {
  readonly id: string; readonly kind: SolidKind; readonly title: string;
  /** The members of the model it is cut from, is fixed to or joins. The first is the one it leaves the shop on. */
  readonly memberIds: readonly string[];
  readonly connection: string | null;
  readonly mark: string | null; readonly assembly: { readonly mark: string; readonly main: string } | null;
  readonly faces: readonly SolidFace[];
  readonly facts: readonly { readonly title: string; readonly rows: readonly FactRow[] }[];
}
export type IssueState = "not given out" | "as given out" | "changed since";
export interface FabricationSolids {
  readonly status: string; readonly complete: boolean;
  readonly solids: readonly FabricationSolid[];
  /** Members the job names whose fabrication steel cannot be shown, and why. They stay as the model draws them. */
  readonly withheld: readonly { readonly id: string; readonly name: string; readonly reasons: readonly string[] }[];
  /** Joints and bases that are not ready, and why. */
  readonly open: readonly { readonly id: string; readonly state: string; readonly reasons: readonly string[]; readonly members: readonly string[] }[];
  /** Against the last issue the model keeps of this job, or null where it keeps none. */
  readonly issue: { readonly revision: string; readonly outdated: readonly string[] } | null;
  /** Steel in a drawing or machine file of that issue that is not as it was, by piece mark of that issue. */
  readonly notes: readonly string[];
}

const weightText = (kg: number, units: UnitSystem): string => (units === "imperial" ? `${(kg / 0.45359237).toFixed(1)} lb` : `${kg.toFixed(1)} kg`);
const failed = (checks: readonly { readonly check: string; readonly problems: readonly string[] }[]): readonly string[] => checks.flatMap((c) => c.problems.map((p) => `${c.check}: ${p}`));
const along = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const rows = (all: readonly (readonly [string, string | number | null | undefined])[]): readonly FactRow[] => all.flatMap(([label, v]) => (v === null || v === undefined || v === "" ? [] : [{ label, value: String(v) }]));

/** Problems mean the request is wrong or the steel failed a check. Then there is nothing to show. */
export function frameSolids(model: ModelState, input: unknown, options: { readonly scope?: PackReadScope; /** The name the model keeps this job's issues under. */ readonly keptAs?: string } = {}): FabricationSolids | { readonly problems: readonly string[] } {
  const units = unitSystemOf(model), asked = readFrameJob(input, units);
  if ("problems" in asked) return asked;
  const s = settle(model, options.keptAs === undefined ? asked.job : { ...asked.job, keepAs: options.keptAs }, options.scope);
  if ("problems" in s) return s;
  const past = historyOf(model, s.job, s.members, options.scope);
  if ("problems" in past) return past;
  const held = new Set(s.withheld), open = [...s.joints, ...s.feet].filter((j) => j.status !== "ready");
  const base = {
    status: `${FABRICATION_LABEL}. Geometry only. The designs are as stated and were not checked`, complete: s.complete,
    withheld: s.members.filter((m) => held.has(m.id)).map((m) => ({ id: m.id, name: m.name, reasons: m.reasons.length ? m.reasons : open.filter((j) => j.touches.includes(m.id)).map((j) => `${j.key} is not ready: ${j.reasons.join(". ")}`) })),
    open: open.map((j) => ({ id: j.key, state: j.status, reasons: j.reasons, members: j.touches })),
  };
  const shop = s.job.fabricator;
  if (!shop || !s.expected.members.length) return { ...base, solids: [], issue: null, notes: [...s.job.missing.map((m) => `The job does not state ${m}`), ...s.notes] };
  const last = past.given?.record ?? past.job.previous;
  let steel: ReturnType<typeof runFrameParts>;
  try {
    steel = runFrameParts({ state: coreState(s.members, s.expected, s.grids, shop, String(model.modelId)), withheld: s.withheld, units: shop.drawingUnits === "feet_inches" ? "ftin" : "mm", paper: shop.paper, previous: past.job.previous && { sheets: past.job.previous.sheets, marks: past.job.previous.marks } });
  } catch (error) { return { problems: [`the drawing code stopped: ${error instanceof Error ? error.message : String(error)}`] }; }
  const wrong = failed([...checkFrameBuilt(steel, s.expected, units), checkFrameMarks(steel, s.expected)]);
  if (wrong.length) return { problems: wrong };
  const issue = last ? sinceIssue(last, memberRecords(model, expectedInModel(s.expected, s.axes), steel)) : null;
  const { solids, notes } = solidsOf(s, steel, units, last, new Set(issue?.outdated));
  return { ...base, solids, issue, notes: [...s.notes, ...notes] };
}

/** Which members are no longer the steel an issue was made for. */
function sinceIssue(was: JobRecord, members: JobRecord["members"]): NonNullable<FabricationSolids["issue"]> {
  return { revision: was.revisions.at(-1)?.revision ?? "", outdated: changesFrom(was, { ...was, members }).members.filter((m) => m.change !== "unchanged").map((m) => m.id) };
}

function solidsOf(s: Settled, steel: FrameSteel & { readonly runs: readonly { readonly id: string; readonly runs: readonly WeldRun[] }[] }, units: UnitSystem, last: JobRecord | null, outdated: ReadonlySet<string>): { readonly solids: readonly FabricationSolid[]; readonly notes: readonly string[] } {
  const { expected: e, axes } = s, held = new Set(s.withheld), size = (mm: number): string => (units === "imperial" ? inchText(mm) : fineLengthText(mm, units)), notes: string[] = [];
  const mark = new Map(steel.marks.flatMap((m) => m.ids.map((id) => [id, m.mark] as const))), sent = new Map(steel.assemblies.flatMap((a) => a.ids.map((id) => [id, { mark: a.mark, main: id }] as const))), kinds = new Map(steel.parts.map((p) => [p.id, p.type]));
  const drilled = new Map<string, JobHole[]>();
  for (const h of jobHoles(e)) drilled.set(h.piece, [...(drilled.get(h.piece) ?? []), h]);
  const inModel = (faces: readonly SolidFace[]): readonly SolidFace[] => (axes.turnDeg ? faces.map((f) => ({ outer: f.outer.map(axes.placeInModel), holes: f.holes.map((r) => r.map(axes.placeInModel)) })) : faces);
  const made = (id: string, shape: { readonly outline: readonly { readonly x: number; readonly y: number }[]; readonly hole: readonly { readonly x: number; readonly y: number }[] | null }, start: Vec3, way: { readonly x: Vec3; readonly u: Vec3; readonly v: Vec3 }, length: number, copes: readonly { readonly end: "start" | "end"; readonly length: number; readonly depth: number; readonly radius: number }[] = []): readonly SolidFace[] => {
    const { faces, undrawn } = pieceFaces({ outline: shape.outline, hollow: shape.hole, length, copes, holes: (drilled.get(id) ?? []).map((h) => { const d: Vec3 = [h.at[0] - start[0], h.at[1] - start[1], h.at[2] - start[2]]; return { id: h.id, at: [along(d, way.x), along(d, way.u), along(d, way.v)], way: Math.abs(along(h.axis, way.u)) > Math.abs(along(h.axis, way.v)) ? "u" : "v", diameter: h.diameter }; }) });
    if (undrawn.length) notes.push(`${id} is shown without ${undrawn.join(", ")}. Its files have them`);
    const put = ([x, u, v]: readonly [number, number, number]): Vec3 => [start[0] + way.x[0] * x + way.u[0] * u + way.v[0] * v, start[1] + way.x[1] * x + way.u[1] * u + way.v[1] * v, start[2] + way.x[2] * x + way.u[2] * u + way.v[2] * v];
    // A plate's axes can be left-handed, which turns every face inside out.
    const { x: a, u: b, v: c } = way, right = a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]) > 0, ring = (r: readonly (readonly [number, number, number])[]) => { const w = r.map(put); return right ? w : w.reverse(); };
    return inModel(faces.map((f) => ({ outer: ring(f.outer), holes: f.holes.map(ring) })));
  };
  const holeWords = (id: string): string => { const n = new Map<string, number>(); for (const h of drilled.get(id) ?? []) { const k = `Ø${size(h.diameter)}`; n.set(k, (n.get(k) ?? 0) + 1); } return [...n].map(([k, v]) => `${v} x ${k}`).join(", "); };
  const revision = last?.revisions.at(-1)?.revision, state = (ids: readonly string[]): string => (!revision ? "Not given out yet" : ids.some((id) => outdated.has(id)) ? `Changed since revision ${revision}. Its drawings and machine files of that issue are out of date` : `As given out in revision ${revision}`);
  const files = (id: string, main: string | undefined, nc: boolean) => { const m = mark.get(id), a = main === undefined ? undefined : sent.get(main)?.mark; return { title: "Drawings", rows: rows([["Piece drawing", m], ["Machine file", nc && m ? `${m}.nc1` : null], ["Assembly drawing", a], ["Files", state([main ?? id])], ["Release", FABRICATION_LABEL]]) }; };
  const from = (d: DesignSource | undefined, joint: string) => ({ title: "Connection", rows: rows([["Connection", joint], ["Design", d ? `${d.document} revision ${d.revision}` : null], ["Basis", d ? (d.basis === "synthetic_example" ? "Made-up example" : "Stated by its document") : null], ["Strength", "Not checked here"]]) });
  const design = new Map([...e.joints.map((j) => [j.key, j.spec.design] as const), ...e.bases.map((b) => [b.key, b.spec.design] as const), ...e.links.map((l) => [l.key, l.spec.design] as const)]);
  const partsOf = jobParts(e), ships = new Map(partsOf.map((p) => [p.id, p.shipsOn] as const)), joins = new Map<string, readonly string[]>([...e.joints.map((j) => [j.key, [j.beam, j.support]] as const), ...e.bases.map((b) => [b.key, [b.column]] as const), ...e.links.map((l) => [l.key, [...l.members]] as const)]);
  const members = (first: string | null, joint: string): readonly string[] => [...new Set([...(first === null ? [] : [first]), ...(joins.get(joint) ?? [])])];
  const own = (id: string): string => ships.get(id) ?? id;
  const solids: FabricationSolid[] = [];
  for (const m of e.members) {
    const { section, origin: o, axes: a } = m.member, id = m.member.id, start: Vec3 = [o[0] + a.x[0] * m.startCut, o[1] + a.x[1] * m.startCut, o[2] + a.x[2] * m.startCut];
    solids.push({ id, kind: "member", title: `${m.member.name} ${printedName(section)}`, memberIds: [id], connection: null, mark: mark.get(id) ?? null, assembly: sent.get(id) ?? null, faces: made(id, section, start, a, m.piece.lengthMm, m.piece.copes), facts: [
      { title: "Piece", rows: rows([["Piece mark", mark.get(id)], ["Assembly", sent.get(id)?.mark], ["Source element", id], ["Profile", printedName(section)], ["Material", m.piece.grade], ["Cut length", size(m.piece.lengthMm)], ["Weight", weightText(m.weightKg, units)], ["Holes", holeWords(id)], ["Copes", (m.piece.copes ?? []).map((c) => `${size(c.length)} x ${size(c.depth)}, R ${size(c.radius)}`).join("; ")]]) },
      files(id, id, true)] });
  }
  const box = (w: number, t: number) => ({ outline: [{ x: -w / 2, y: -t / 2 }, { x: w / 2, y: -t / 2 }, { x: w / 2, y: t / 2 }, { x: -w / 2, y: t / 2 }], hole: null });
  for (const p of partsOf) {
    const { x } = p.axes, long = p.piece.lengthMm, start: Vec3 = [p.at[0] - (x[0] * long) / 2, p.at[1] - (x[1] * long) / 2, p.at[2] - (x[2] * long) / 2];
    solids.push({ id: p.id, kind: "plate", title: p.role, memberIds: members(p.shipsOn, p.joint), connection: p.joint, mark: mark.get(p.id) ?? null, assembly: sent.get(p.shipsOn ?? p.id) ?? null, faces: made(p.id, p.section ?? box(p.piece.heightMm, p.piece.thicknessMm), start, p.axes, long), facts: [
      { title: "Piece", rows: rows([["Piece mark", mark.get(p.id)], ["Assembly", sent.get(p.shipsOn ?? p.id)?.mark ?? (p.shipsOn !== null && held.has(p.shipsOn) ? `None yet. ${p.shipsOn} is withheld` : null)], ["Part", p.role], ["Part ID", p.id], ["Size", p.section ? printedName(p.section) : `${size(p.piece.thicknessMm)} x ${size(p.piece.heightMm)}`], ["Length", size(long)], ["Material", p.piece.grade], ["Weight", weightText(p.weightKg, units)], ["Holes", holeWords(p.id)], ["Attached", p.shipsOn === null ? "Ships loose" : p.weldSize === null ? "Bolted in the shop" : `Welded in the shop, ${size(p.weldSize)} fillet`]]) },
      from(p.design, p.joint), files(p.id, p.shipsOn ?? p.id, kinds.has(p.id))] });
  }
  for (const b of jobBolts(e)) {
    const a = b.fastening.access ?? {}, turned = a.headSide === "beam_web", way: Vec3 = turned ? [-b.runs[0], -b.runs[1], -b.runs[2]] : b.runs, at = (by: number): Vec3 => { const o = turned ? b.grip - by : by; return [b.start[0] + b.runs[0] * o, b.start[1] + b.runs[1] * o, b.start[2] + b.runs[2] * o]; };
    const back: Vec3 = [-way[0], -way[1], -way[2]], known = a.headSide !== undefined && a.headAcross !== undefined && a.headHeight !== undefined, nuts = b.fastening.nutsPerBolt;
    const ends = [...(known ? barFaces(at(0), back, a.headHeight ?? 0, a.headAcross ?? 0, 6) : []), ...(known && nuts && a.nutAcross !== undefined && a.nutHeight !== undefined ? barFaces(at(b.grip), way, a.nutHeight * nuts, a.nutAcross, 6) : [])];
    solids.push({ id: b.id, kind: "bolt", title: `Ø${size(b.diameter)} x ${size(b.length)} bolt`, memberIds: members(b.shop ? own(b.through[0] ?? "") : null, b.joint), connection: b.joint, mark: null, assembly: b.shop ? sent.get(own(b.through[0] ?? "")) ?? null : null, faces: inModel([...barFaces(at(0), way, b.length, b.diameter), ...ends]), facts: [
      { title: "Bolt", rows: rows([["Bolt", b.id], ["Diameter", size(b.diameter)], ["Length", size(b.length)], ["Grip", size(b.grip)], ["Grade", b.grade], ["Goes through", b.through.join(", ")], ["Hole", `Ø${size(b.hole)}${b.fastening.holeType ? ` ${b.fastening.holeType}` : ""}`], ["Put in", b.shop ? "In the shop" : "In the field"], ["Installation", b.fastening.installation ?? "Not stated"], ["Shown as", known ? "Shank, head and nut at the stated outer sizes. Washers and threads are not shown" : "Shank only. The design does not state its head and nut"]]) },
      from(design.get(b.joint), b.joint)] });
  }
  for (const b of e.bases) b.rodTops.forEach((top, i) => solids.push({ id: `${b.key}/rod-${i + 1}`, kind: "anchor rod", title: `Ø${size(b.spec.rodDiameter)} x ${size(b.rodLengthMm)} anchor rod`, memberIds: [b.column], connection: b.key, mark: null, assembly: null, faces: inModel(barFaces(top, [0, 0, -1], b.rodLengthMm, b.spec.rodDiameter)), facts: [
    { title: "Anchor rod", rows: rows([["Rod", `${b.key}/rod-${i + 1}`], ["Diameter", size(b.spec.rodDiameter)], ["Length", size(b.rodLengthMm)], ["Grade", b.spec.rodGrade], ["Above the plate", size(b.spec.rodProjection)], ["Embedment", size(b.spec.rodEmbedment)], ["Grout", size(b.spec.groutThickness)], ["Put in", "In the concrete, by others"], ["Shown as", "Rod only. Nuts, threads and its end in the concrete are not shown"]]) },
    from(b.spec.design, b.key)] }));
  const lines = new Map(steel.runs.map((r) => [r.id, r.runs] as const));
  for (const w of jobWelds(e)) solids.push({ id: w.id, kind: "weld", title: `${size(w.size)} fillet weld`, memberIds: members(own(w.between[1]), w.joint), connection: w.joint, mark: null, assembly: sent.get(own(w.between[1])) ?? null, faces: inModel((lines.get(w.id) ?? []).flatMap((r) => filletFaces(r.at, r.along, r.side, r.length, r.leg))), facts: [
    { title: "Weld", rows: rows([["Weld", w.id], ["Type", w.sides === "around" ? "Fillet, all around" : "Fillet, both sides"], ["Leg", size(w.size)], ["Total length", size(w.length)], ["Joins", w.between.join(" and ")], ["Made", "In the shop"], ["Shown as", "Straight runs with a flat face"]]) },
    from(design.get(w.joint), w.joint)] });
  return { solids, notes };
}
