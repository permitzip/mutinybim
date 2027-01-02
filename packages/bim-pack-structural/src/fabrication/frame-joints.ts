// SPDX-License-Identifier: Apache-2.0
import { gridArcOf } from "@permitzip/bim-kernel";
import type { ModelState, Vec2 } from "@permitzip/bim-kernel/types";
import type { PackReadScope } from "@permitzip/bim-pack/runtime";
import { frameOf, type FrameBeam, type FrameColumn } from "../frame";
import { beamEndSupports } from "../load-path";
import { MEMBER_KINDS, offLine, readBeamTop, readColumnTurn, readCommon, type MemberSectionMm } from "./members";
import { beamInJob, columnInJob, jobAxes, type JobAxes } from "./job-axes";
import { baseKey, jointKey, type BeamEnd, type FrameJob, type JointPosition } from "./frame-request";
import { spliceEnds, spliceKey, type SpliceState } from "./frame-splice";
import { SAME_MM } from "./request";
import { sameSection, sectionOn, SHAPE_WORDS } from "./section-profile";

/**
 * The members of a job and every beam end that meets one of them, each with what it still needs. The model decides what
 * a beam rests on. A meeting the model does not state is reported as a question, never assumed.
 */
/** `blocked` is a joint with all its geometry whose bolts have no room to be put in or tightened as stated. */
export type Readiness = "ready" | "missing_input" | "unsupported" | "blocked";
export type Vec3 = readonly [number, number, number];
export interface JobMember {
  readonly id: string; readonly name: string; readonly kind: "beam" | "column"; readonly section: MemberSectionMm; readonly grade: string;
  /** The middle of its section's box at its start: a beam's start, a column's foot. At its other end where the piece runs against the model's line. */
  readonly origin: Vec3;
  /** Along the piece, and its section's own width and depth. An angle turned over runs against the model's line. */
  readonly axes: { readonly x: Vec3; readonly u: Vec3; readonly v: Vec3 };
  /** Between its points in the model, before any end is cut back. */
  readonly modelLength: number;
}
export interface MemberState { readonly id: string; readonly name: string; readonly status: Readiness; readonly reasons: readonly string[]; readonly member: JobMember | null }
export interface JointState {
  readonly key: string; readonly beam: string; readonly end: BeamEnd;
  readonly support: string | null; readonly position: JointPosition | "splice" | null; readonly specification: string | null;
  readonly status: Readiness; readonly reasons: readonly string[];
  /** Where the beam's line meets its support, at the top of the beam, and the way the beam leaves it. */
  readonly at: Vec3; readonly away: Vec3;
  /** The two ends of a splice, once it is known which they are. */
  readonly splice?: SpliceState;
  /** Members of the job whose steel this joint would change. */
  readonly touches: readonly string[];
}

/** How high a member's steel is at its start, above its own middle line, and the way its lower end is. */
export const upOf = (m: JobMember): number => (m.axes.x[2] ? 0 : (Math.abs(m.axes.v[2]) * m.section.depth + Math.abs(m.axes.u[2]) * m.section.flangeWidth) / 2);
export const topOf = (m: JobMember): number => m.origin[2] + upOf(m);
/** A column's own lower end. */
export const footOf = (m: JobMember): Vec3 => [m.origin[0], m.origin[1], Math.min(m.origin[2], m.origin[2] + m.axes.x[2] * m.modelLength)];
/** Members a single plate can join: a wide flange that stands or lies upright. */
export const plain = (m: JobMember): boolean => m.section.kind === "I" && (m.kind === "column" || m.axes.v[2] > 0.5);

/** The foot of one column, with the base plate stated for it. */
export interface FootState { readonly key: string; readonly column: string; readonly specification: string | null; readonly status: Readiness; readonly reasons: readonly string[]; readonly touches: readonly string[] }
export interface FrameGrid { readonly label: string; readonly at: number }
export interface FrameRead { readonly members: readonly MemberState[]; readonly joints: readonly JointState[]; readonly feet: readonly FootState[]; readonly grids: { readonly x: readonly FrameGrid[]; readonly y: readonly FrameGrid[] }; readonly notes: readonly string[]; /** Every place here is along these axes, not the model's own. */ readonly axes: JobAxes }

/** The worse of two: what cannot be done outranks what is not known yet. */
export const worse = (a: Readiness, b: Readiness): Readiness => (a === "unsupported" || b === "unsupported" ? "unsupported" : a === "blocked" || b === "blocked" ? "blocked" : a === "missing_input" || b === "missing_input" ? "missing_input" : "ready");
const near = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= SAME_MM && Math.abs(a.y - b.y) <= SAME_MM;
const ENDS = ["start", "end"] as const;

export function readFrame(model: ModelState, job: FrameJob, scope?: PackReadScope): FrameRead | { readonly problems: readonly string[] } {
  const missing = scope ? MEMBER_KINDS.filter((k) => !scope.holdsAll(k)) : [];
  if (missing.length) return { problems: [`this looks for every beam that meets the job's members, so it needs every ${missing.join(", ")}. Add ${missing.map((k) => `"${k}"`).join(", ")} to the script's reads.kinds`] };
  const elements = model.elements, inModel = frameOf(model), asked = new Set(job.members), axes = jobAxes(inModel.beams.filter((b) => asked.has(b.id)), inModel.columns.filter((c) => asked.has(c.id))), frame = { beams: inModel.beams.map((b) => beamInJob(b, axes)), columns: inModel.columns.map((c) => columnInJob(c, axes)) }, beams = new Map(frame.beams.map((b) => [b.id, b])), columns = new Map(frame.columns.map((c) => [c.id, c]));
  const wrong = job.members.filter((id) => { const kind = Object.hasOwn(elements, id) ? elements[id]?.kind : undefined; return kind !== "beam" && kind !== "column"; });
  if (wrong.length) return { problems: wrong.map((id) => `${id} is not a beam or column in the model`) };

  for (const id of job.plainEnds) if (elements[id]?.kind !== "beam") return { problems: [`plainEnds names ${id}, which is not a beam`] };
  const notes: string[] = axes.turnDeg ? [`This steel runs ${Number(Math.abs(axes.turnDeg).toFixed(3))} degrees ${axes.turnDeg > 0 ? "counterclockwise" : "clockwise"} of the model's x. The sheets are drawn along the steel. Places in the 3D model file and the manifest are the model's own`] : [], inJob = new Set(job.members);
  const members = new Map(job.members.map((id): [string, MemberState] => {
    const kind = elements[id]?.kind === "column" ? "column" : "beam", reasons: string[] = [];
    const lacks: string[] = [], m = readCommon(elements, id, kind, kind === "beam" ? job.beamGrade : job.columnGrade, reasons, notes, { job: job.shapes, missing: lacks }), ungraded = reasons.length > 0 && reasons.every((r) => lacks.includes(r) || r.includes("has no grade in the model"));
    const beam = beams.get(id), column = columns.get(id), el = elements[id];
    let member: JobMember | null = null;
    if (m && kind === "beam" && el) {
      const s = m.section, high = s.lie.quarters % 2 ? s.flangeWidth : s.depth, top = readBeamTop(elements, el, beam, reasons, beam?.verticalDepthMm ?? high), length = beam ? Math.hypot(beam.end.x - beam.start.x, beam.end.y - beam.start.y) : 0;
      if (beam && top !== null && length < 1) reasons.push(`${id} has no length`);
      else if (beam && top !== null) {
        const x: Vec3 = [(beam.end.x - beam.start.x) / length, (beam.end.y - beam.start.y) / length, 0];
        // An outline's height in the model is measured down from the beam's top line.
        member = { id, name: m.name, kind, grade: m.grade, modelLength: length, ...sectionOn(s, { x, u: [-x[1], x[0], 0], v: [0, 0, 1] }, [beam.start.x, beam.start.y, top - high / 2], [s.middle.x, 0], length) };
      }
    } else if (m && el) {
      const inPlan = readColumnTurn(elements, el, column, reasons), degrees = inPlan === null ? null : axes.turnDeg ? Math.round((inPlan - axes.turnDeg) * 1e7) / 1e7 : inPlan;
      if (column && degrees !== null) {
        // At 0 degrees a column's depth runs along y.
        const turn = (degrees * Math.PI) / 180, v: Vec3 = [-Math.sin(turn), Math.cos(turn), 0];
        const modelLength = column.topZMm - column.baseZMm;
        member = { id, name: m.name, kind: "column", grade: m.grade, modelLength, ...sectionOn(m.section, { x: [0, 0, 1], u: [Math.cos(turn), Math.sin(turn), 0], v }, [column.position.x, column.position.y, column.baseZMm], [m.section.middle.x, m.section.middle.y], modelLength) };
      }
    }
    return [id, { id, name: m?.name ?? id, status: reasons.length === 0 ? "ready" : ungraded ? "missing_input" : "unsupported", reasons, member: reasons.length ? null : member }];
  }));
  // One name is one shape in a job. The first member with it gives the shape, and a rounding apart is the same steel.
  const named = new Map<string, { readonly id: string; readonly section: MemberSectionMm }>(), odd: (readonly [string, string])[] = [];
  for (const [id, s] of members) {
    if (!s.member) continue;
    const { section } = s.member, key = section.name.toUpperCase(), first = named.get(key);
    if (!first) { named.set(key, { id, section }); continue; }
    const same = sameSection(first.section, section);
    if (same) members.set(id, { ...s, member: { ...s.member, section: same } }); else odd.push([id, `${id} and ${first.id} are both ${section.name} and have two different shapes or sources. Give each shape a name of its own`]);
  }
  const together = new Set(job.splices.map((s) => [...s.members].sort().join("|")));
  const refuse = (id: string, why: string) => { const m = members.get(id); if (m) members.set(id, { ...m, status: "unsupported", reasons: [...m.reasons, why], member: null }); };
  for (const [id, why] of odd) refuse(id, why);
  for (const c of frame.columns) {
    if (elements[c.id]?.phaseDemolished !== undefined) continue;
    for (const id of job.members) {
      const under = columns.get(id), beam = beams.get(id), section = members.get(id)?.member?.section, top = members.get(id)?.member;
      if (under && c.id !== id && Math.abs(c.baseZMm - under.topZMm) <= 50 && Math.hypot(c.position.x - under.position.x, c.position.y - under.position.y) <= under.radiusMm) { if (!together.has([c.id, id].sort().join("|"))) for (const one of [id, ...(inJob.has(c.id) ? [c.id] : [])]) refuse(one, `${c.id} stands on ${id}, and no splice is given for them. It needs a splice_plates specification in splices`); }
      if (beam && section && top && Math.abs(c.baseZMm - topOf(top)) <= 50 && offLine(beam, c.position).off <= Math.max(section.flangeWidth, section.depth) / 2 + c.radiusMm) refuse(id, `${c.id} stands on ${id}. Its connection is not covered`);
    }
  }

  const joints: JointState[] = job.splices.map(spliceAt), spliced = new Set(joints.flatMap(({ splice: s }) => (s ? [`${s.a}:${s.aEnd}`, `${s.b}:${s.bEnd}`] : [])));
  for (const beam of frame.beams) {
    if (elements[beam.id]?.phaseDemolished !== undefined) continue;
    if (job.plainEnds.has(beam.id)) { notes.push(`${beam.id} is made with plain ends at the ends of its line, as the request asks. How it is joined is not in this job`); continue; }
    for (const end of ENDS) {
      if (spliced.has(jointKey(beam.id, end))) continue;
      const touching = inJob.has(beam.id) ? null : job.members.filter((id) => meets(beam, end, id, beams, columns));
      if (touching && !touching.length) continue;
      // The load path wants level tops. A beam the model hangs lower on a girder, by name, is still joined to it.
      const taken = beamEndSupports(model, beam.id, end), named = end === "start" ? beam.startSupportId : beam.endSupportId, supports = taken.length || named === null || !beams.has(named) || !meets(beam, end, named, beams, columns) || !sits(beam, end, beams.get(named)) ? taken : [named];
      // A beam outside the job matters only where it rests on the job's own steel.
      if (touching && supports.length === 1 && !inJob.has(supports[0] ?? "")) continue;
      joints.push(jointAt(beam, end, supports, touching));
    }
  }
  const feet = [...members.values()].flatMap((c): FootState[] => {
    if (!job.bases || (c.member?.kind ?? elements[c.id]?.kind) !== "column" || (c.member && spliced.has(`${c.id}:${c.member.axes.x[2] > 0 ? "start" : "end"}`))) return [];
    const name = job.bases.get(c.id), spec = name === undefined ? undefined : job.baseSpecifications.get(name), own = c.status === "ready" ? [] : [`${c.id} is not ready: ${c.reasons.join(". ")}`];
    const [status, reasons]: readonly [Readiness, readonly string[]] = !spec ? ["missing_input", ["no base plate is given for this column. It needs a base_plate specification in bases"]]
      : spec.status === "missing_input" ? ["missing_input", [`${spec.name} does not state ${spec.missing.join(", ")}`]] : spec.status === "unsupported" ? ["unsupported", [spec.reason]] : ["ready", []];
    return [{ key: baseKey(c.id), column: c.id, specification: name ?? null, status: worse(status, c.status), reasons: [...own, ...reasons], touches: [c.id] }];
  });
  for (const id of job.bases?.keys() ?? []) if (elements[id]?.kind !== "column") return { problems: [`bases names ${id}, which is not a column`] }; else if (!feet.some((f) => f.column === id)) return { problems: [`bases gives ${id} a base plate, and splices joins its foot to another column`] };
  return { members: [...members.values()], joints, feet, grids: gridsOf(), notes, axes };

  /** The grid lines the job's columns stand on, where they run along the job's own axes as the sheets need. */
  function gridsOf(): FrameRead["grids"] {
    const stands = [...members.values()].flatMap((m) => (m.member?.kind === "column" ? [m.member.origin] : [])), x: FrameGrid[] = [], y: FrameGrid[] = [];
    if (scope && !scope.holdsAll("grid")) { notes.push("The model's grid lines were not read, so no sheet shows one. Add \"grid\" to the script's reads.kinds"); return { x, y }; }
    let turned = 0;
    for (const line of Object.values(elements)) {
      if (line?.kind !== "grid" || line.phaseDemolished !== undefined) continue;
      const g = { label: line.label, start: axes.toJob(line.start), end: axes.toJob(line.end) };
      const up = Math.abs(g.start.x - g.end.x) <= SAME_MM, across = Math.abs(g.start.y - g.end.y) <= SAME_MM, length = Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y) || 1;
      const off = (p: Vec3) => Math.abs((p[0] - g.start.x) * (g.end.y - g.start.y) - (p[1] - g.start.y) * (g.end.x - g.start.x)) / length, along = (p: Vec3) => ((p[0] - g.start.x) * (g.end.x - g.start.x) + (p[1] - g.start.y) * (g.end.y - g.start.y)) / length;
      if (!stands.some((p) => off(p) <= 1 && along(p) >= -3000 && along(p) <= length + 3000)) continue;
      const list = up ? x : across ? y : null, at = up ? g.start.x : g.start.y;
      if (!list || gridArcOf(line)) turned += 1; else if (!list.some((k) => k.label === g.label || Math.abs(k.at - at) <= SAME_MM)) list.push({ label: g.label, at });
    }
    if (turned) notes.push(`${turned} grid line${turned > 1 ? "s" : ""} here ${turned > 1 ? "are" : "is"} curved or not along ${axes.turnDeg ? "the steel's own two directions" : "the model's x or y"}, so no sheet shows ${turned > 1 ? "them" : "it"}`);
    if (stands.length && !turned && !x.length && !y.length) notes.push("No grid line runs through the job's columns, so no sheet shows one");
    return { x: x.sort((a, b) => a.at - b.at), y: y.sort((a, b) => a.at - b.at) };
  }

  /** Two members a request joins end to end, and which of their ends meet. */
  function spliceAt({ members: pair, specification }: FrameJob["splices"][number]): JointState {
    const [one, two] = [members.get(pair[0]), members.get(pair[1])], reasons: string[] = [], given = job.links.get(specification), found = one?.member && two?.member ? spliceEnds(one.member, two.member) : null;
    let status: Readiness = "ready";
    const say = (how: Exclude<Readiness, "ready">, words: string) => { status = worse(status, how); reasons.push(words); };
    for (const m of [one, two]) if (m && m.status !== "ready") say(m.status, `${m.id} is not ready: ${m.reasons.join(". ")}`);
    if (found && "problem" in found) say("unsupported", found.problem);
    if (given?.status === "missing_input") say("missing_input", `${given.name} does not state ${given.missing.join(", ")}`);
    const ends = found && !("problem" in found) ? found : null, a = one?.member, tip = a && ends ? (ends.aEnd === "start" ? 0 : a.modelLength) : 0, [x, y, z] = a ? [0, 1, 2].map((i) => (a.origin[i] ?? 0) + (a.axes.x[i] ?? 0) * tip) : [0, 0, 0];
    return { key: ends ? spliceKey(ends) : `${pair.join("+")}:splice`, beam: pair[0], end: ends?.aEnd ?? "end", support: pair[1], position: "splice", specification, status, reasons, at: [x ?? 0, y ?? 0, z ?? 0], away: a?.axes.x ?? [1, 0, 0], ...(ends ? { splice: ends } : {}), touches: pair };
  }

  function jointAt(beam: FrameBeam, end: BeamEnd, supports: readonly string[], touching: readonly string[] | null): JointState {
    const key = jointKey(beam.id, end), reasons: string[] = [], own = members.get(beam.id), tip = beam[end], far = beam[end === "start" ? "end" : "start"], length = Math.hypot(far.x - tip.x, far.y - tip.y) || 1;
    let status: Readiness = "ready", position: JointPosition | null = null, seen: readonly string[] = [];
    const say = (how: Exclude<Readiness, "ready">, words: string) => { status = worse(status, how); reasons.push(words); };
    const away: Vec3 = [(far.x - tip.x) / length, (far.y - tip.y) / length, 0], top = own?.member ? topOf(own.member) : beam[end === "start" ? "startZMm" : "endZMm"];
    const support = supports.length === 1 ? supports[0] ?? null : null, spec = job.assigned.get(key), held = support === null ? undefined : members.get(support);
    if (touching) say("missing_input", `${beam.id} meets ${touching.join(" and ")} but is not in members, so its connection would be left off ${touching.length > 1 ? "them" : "it"}. Add it`);
    else if (supports.length > 1) say("unsupported", `the model gives ${supports.join(" and ")} as supports here. Only one support is covered`);
    else if (support === null) {
      seen = [...beams.keys(), ...columns.keys()].filter((id) => id !== beam.id && elements[id]?.phaseDemolished === undefined && meets(beam, end, id, beams, columns));
      say("missing_input", seen.length ? `it looks as if ${beam.id} meets ${seen.join(" and ")} here, but the model does not say so. Set struct.${end}_support on ${beam.id}, with its line ending on ${seen.length > 1 ? "that member's" : `${seen[0]}'s`} line` : `the model shows nothing holding ${beam.id} here`);
    } else if (!held) say("missing_input", `it rests on ${support}, which is not in members. Add it`);
    else if (held.member && own?.member) {
      const s = held.member, b = own.member, across = Math.abs(away[0] * s.axes.u[0] + away[1] * s.axes.u[1]), through = Math.abs(away[0] * s.axes.v[0] + away[1] * s.axes.v[1]);
      const tube = s.kind === "column" && s.section.kind === "RHS";
      for (const m of tube ? [b] : [b, s]) if (!plain(m)) say("unsupported", `${m.id} is ${m.section.kind === "I" ? "a wide flange lying on its side" : SHAPE_WORDS[m.section.kind]}, ${m.section.name}. A connection here joins only an upright wide flange to a wide flange or to a rectangular tube column`);
      if (s.kind === "beam") position = across >= 0.999999 ? "girder_web" : null; else if (tube) position = Math.max(across, through) >= 0.999999 ? "column_wall" : null; else position = through >= 0.999999 ? "column_flange" : across >= 0.999999 ? "column_web" : null;
      if (!position) say("unsupported", `${beam.id} does not meet ${support} squarely. Only a square connection is covered`);
      if (s.kind === "column" && !near(tip, { x: s.origin[0], y: s.origin[1] })) say("unsupported", `${beam.id}'s line does not run to ${support}'s center`);
      if (s.kind === "column" && (footOf(s)[2] > b.origin[2] - upOf(b) || footOf(s)[2] + s.modelLength < top)) say("unsupported", `${support} does not reach the full depth of ${beam.id}`);
      if (s.kind === "beam" && spec !== undefined && job.specifications.has(spec) && Math.abs(topOf(s) - top) > SAME_MM) say("unsupported", `${beam.id}'s top is ${top < topOf(s) ? "under" : "over"} ${support}'s. A single plate at a girder is covered only with their tops level`);
      const girder = beams.get(support), on = girder && offLine(girder, tip);
      if (on && (on.off > SAME_MM || on.along <= SAME_MM || on.along >= on.length - SAME_MM)) say("unsupported", `${beam.id}'s line does not end on ${support}'s line`);
    }
    for (const m of touching ? [] : [own, held]) if (m && m.status !== "ready") say(m.status, `${m.id} is not ready: ${m.reasons.join(". ")}`);
    const given = spec === undefined ? undefined : job.specifications.get(spec) ?? job.links.get(spec), web = given?.status === "ready" && "kind" in given && given.value.kind === "moment_plates" ? job.specifications.get(given.value.webSpecification) : undefined;
    if (!touching && support !== null) {
      if (!given) say("missing_input", `no connection design is assigned here${position ? `. It needs a single_plate specification for a ${position}` : ""}`);
      else if (given.status === "unsupported") say("unsupported", given.reason);
      else if (given.status === "missing_input") say("missing_input", `${given.name} does not state ${given.missing.join(", ")}`);
    }
    if (web?.status === "unsupported") say("unsupported", web.reason); else if (web?.status === "missing_input") say("missing_input", `${web.name} does not state ${web.missing.join(", ")}`);
    return { key, beam: beam.id, end, support, position, specification: spec ?? null, status, reasons, at: [tip.x, tip.y, top], away, touches: [...new Set([beam.id, ...supports, ...seen, ...(touching ?? [])])].filter((id) => inJob.has(id)) };
  }
}

/** Whether a beam's line ends on this girder's own line, whatever their heights. */
function sits(beam: FrameBeam, end: BeamEnd, girder: FrameBeam | undefined): boolean { const at = girder && offLine(girder, beam[end]); return at !== undefined && at.off <= SAME_MM && at.along > SAME_MM && at.along < at.length - SAME_MM; }

/** True when the end of a beam comes within reach of a member: near a column's line, or between a girder's ends and within its depth. */
function meets(beam: FrameBeam, end: BeamEnd, id: string, beams: ReadonlyMap<string, FrameBeam>, columns: ReadonlyMap<string, FrameColumn>): boolean {
  if (id === beam.id) return false;
  if ((end === "start" ? beam.startSupportId : beam.endSupportId) === id) return true;
  const tip = beam[end], under = (end === "start" ? beam.startZMm : beam.endZMm) - (beam.dropMm ?? 0), over = under + (beam.verticalDepthMm ?? 0), column = columns.get(id), girder = beams.get(id);
  if (column) return Math.hypot(tip.x - column.position.x, tip.y - column.position.y) <= column.radiusMm + 25.4 && over >= column.baseZMm - 25.4 && under <= column.topZMm + 25.4;
  if (!girder) return false;
  const at = offLine(girder, tip), low = Math.min(girder.startZMm, girder.endZMm) - (girder.dropMm ?? 0), high = Math.max(girder.startZMm, girder.endZMm) - (girder.dropMm ?? 0) + (girder.verticalDepthMm ?? 0);
  return at.off <= (girder.widthMm ?? 0) / 2 + 25.4 && at.along > SAME_MM && at.along < at.length - SAME_MM && over >= low - 25.4 && under <= high + 25.4;
}
