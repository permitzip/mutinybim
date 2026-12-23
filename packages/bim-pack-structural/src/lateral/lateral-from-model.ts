// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, hostedIds, lengthText, levelOf, planHostHoles, surfaceFaceRow, wallBodyProfile, type BimElement, type UnitSystem, type Vec2 } from "@permitzip/bim-kernel";
import { resolveStructuralEdition } from "@permitzip/bim-pack/runtime";
import { frameSupportsOf } from "../frame";
import { structuralLoadingStandardOfRecord, type StructuralLoadingStandardRead } from "../governing-loading-standard";
import { gravityTransferOf } from "../gravity-transfer/transfer-from-model";
import { isGravityTransfer } from "../gravity-transfer/transfer-settings";
import { foundationsUnder } from "../load-path";
import { openingsOf } from "../wood-framing/wall-framing-from-model";
import { LB_N, PLF_N_PER_MM, PSF_N_PER_MM2, segmentOverturning } from "./lateral-demand";
import { collectorAlong, OUTER_SLACK_MM, solveStoryCase, type DiaphragmSpan, type PointLoad, type StoryLine } from "./lateral-engine";
import { alongOf, extentAlong, fullHeightPieces, perpOf, perpRange, type DiaphragmShape, type LateralDirection } from "./lateral-geometry";
import { isLateralSystem, LATERAL_SYSTEM_CLASS, readLateralSettings, type LateralSettings, type LateralWallType } from "./lateral-settings";

/**
 * A lateral system read from the model: the diaphragms, lines and segments
 * found from the elements it names, each load case worked down the building,
 * and the demands, capacity checks and findings.
 *
 * Geometry (what is where), demand (statics on the stated forces) and capacity
 * (stated allowables compared with the demands) are worked out in that order
 * and kept apart in the read.
 *
 * Rules, each a documented assumption:
 *
 * - A segment is a full-height piece of a listed wall between its openings
 *   (the segmented method). Perforated walls and force transfer around
 *   openings are not handled: only full-height pieces resist. A segment
 *   steeper than its type's stated greatest aspect ratio (height over length)
 *   is not counted; with no ratio stated every piece counts, and that is
 *   reported.
 * - A line's walls must run in its direction (within 5°). The line is where
 *   its walls are, weighted by length; a wall off it is treated as on it.
 * - A line's force is shared by its counted segments by length (the same
 *   construction is assumed along a line; a line mixing types is reported).
 * - A rigid diaphragm's lines are springs as stiff as their counted length:
 *   an assumption the engineer elects with `rigid`.
 * - A line stands on the listed diaphragm whose level is at its walls' base
 *   (within the floor zone): its shear is a load on that diaphragm, where the
 *   line is. A line standing on no listed diaphragm hands its shear to the
 *   footings under its segments; with no footing under a segment, that shear
 *   reaches nothing.
 * - Each segment end's chord force goes down: to the end of a segment of the
 *   storey below within 150 mm (added to its own), else through a wall below
 *   (a post and a tie are needed in it; reported), else to the footing under
 *   it, else to nothing (a discontinuity).
 * - Force cases are each direction's wind and seismic as stated; a rigid
 *   diaphragm with a stated eccentricity adds accidental torsion both ways,
 *   as two cases. No case is combined with another, and nothing is factored
 *   but the resisting dead load, by the factor the engineer states.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** A line's base or top this far from a diaphragm's level is on it. */
export const LATERAL_FLOOR_ZONE_MM = 600;
/** A chord this close in plan to a segment end below lands on it. */
export const CHORD_ALIGN_MM = 150;
const PLAN_SLACK_MM = 25;
const PARALLEL_COS = Math.cos((5 * Math.PI) / 180);

export type ForceKind = "wind" | "seismic";

export interface LateralCase {
  /** "x-wind", "y-seismic+e", "y-seismic-e". */
  readonly id: string;
  readonly dir: LateralDirection;
  readonly kind: ForceKind;
  /** +1 or -1 for accidental torsion; 0 for none. */
  readonly torsion: -1 | 0 | 1;
}

export interface LateralSegment {
  readonly id: string;
  readonly lineId: string;
  readonly wallId: string;
  readonly typeId: string;
  readonly a: Vec2;
  readonly b: Vec2;
  /** Along the line's direction. */
  readonly t0: number;
  readonly t1: number;
  readonly lengthMm: number;
  readonly heightMm: number;
  readonly baseZ: number;
  readonly topZ: number;
  readonly aspect: number;
  readonly counted: boolean;
  readonly why: string | null;
  /** Dead line load on it, N/mm, unfactored: from the gravity transfer and the type's wall dead load. */
  readonly deadLine: number;
}

export interface LateralLine {
  readonly id: string;
  readonly dir: LateralDirection;
  readonly diaphragmId: string;
  readonly position: number;
  readonly walls: readonly string[];
  readonly segments: readonly LateralSegment[];
  readonly countedLengthMm: number;
  readonly baseZ: number;
  readonly topZ: number;
  /** What it stands on: a diaphragm, the footings, or why nothing. */
  readonly standsOn: { readonly kind: "diaphragm"; readonly id: string } | { readonly kind: "foundation" } | { readonly kind: "nothing"; readonly why: string };
}

export interface LateralDiaphragm {
  readonly id: string;
  readonly kind: "floor" | "roof";
  readonly levelId: string | null;
  readonly z: number;
  readonly distribution: "flexible" | "rigid";
  readonly shape: DiaphragmShape;
  readonly areaMm2: number;
}

export interface SegmentDemand {
  readonly segmentId: string;
  readonly caseId: string;
  /** N, magnitude. */
  readonly shear: number;
  /** N/mm. */
  readonly unitShear: number;
  readonly tension: number;
  readonly compression: number;
  /** Chord forces arriving from the storey above at each end, already in `tension`/`compression` totals. */
  readonly fromAbove: { readonly tension: number; readonly compression: number };
  readonly overturning: number;
  readonly resisting: number;
}

/**
 * A vertical force at a chord or footing in one load case, N, compression positive and uplift negative: as the case is
 * stated (`asStated`) and with the case reversed (`reversed`). Each is simultaneous: every chord's force in it acts at
 * once, so forces landing on one footing add with their signs. The case's envelope is the worse of the two.
 */
export interface SignedVertical { readonly asStated: number; readonly reversed: number }

export interface ChordPath {
  readonly from: string;
  readonly caseId: string;
  readonly at: Vec2;
  readonly z: number;
  /** Envelope over the case both ways: the greatest uplift and compression at this chord, N, magnitudes. */
  readonly tension: number;
  readonly compression: number;
  readonly vertical: SignedVertical;
  /** Where it went. */
  readonly to: { readonly kind: "segment"; readonly id: string } | { readonly kind: "through_wall"; readonly id: string } | { readonly kind: "foundation"; readonly id: string } | { readonly kind: "missing"; readonly why: string };
}

export interface FoundationReaction {
  readonly id: string;
  readonly caseId: string;
  /** N, signed in each direction, as the case is stated: reversed, both change sign. Simultaneous with `vertical`. */
  readonly shearX: number;
  readonly shearY: number;
  /** The net vertical force from every chord landing on it at once, each way. */
  readonly vertical: SignedVertical;
  /** Envelope over the case both ways, N, magnitudes: max(0, -vertical) and max(0, vertical). */
  readonly uplift: number;
  readonly compression: number;
  readonly from: readonly string[];
}

export interface LineCaseResult {
  readonly lineId: string;
  readonly caseId: string;
  /** N, signed along the line. */
  readonly force: number;
  /** Diaphragm unit shear at the line, N/mm. */
  readonly diaphragmShear: number;
  /** Collector force, N, factored by the stated collector factor; null where not worked out. */
  readonly collector: { readonly force: number; readonly at: number } | null;
}

export interface CaseEquilibrium {
  readonly caseId: string;
  /** Total stated force in the case's direction, N. */
  readonly applied: number;
  /** Base shear reaching footings, in the case's direction. */
  readonly atFoundations: number;
  /** Shear that reaches nothing. */
  readonly unresolved: number;
  readonly residual: number;
  /** Net shear across, at the footings (torsion's couples cancel): should be 0. */
  readonly across: number;
}

export interface CapacityCheck {
  readonly what: "unit_shear" | "hold_down" | "sill_anchorage" | "diaphragm" | "aspect";
  readonly subject: string;
  readonly kind: ForceKind | "any";
  readonly demand: number;
  /** The stated allowable in the same units, or null when not stated. */
  readonly capacity: number | null;
  readonly unit: "plf" | "lb" | "ratio";
  readonly ratio: number | null;
  readonly status: "ok" | "over" | "not_stated" | "refused";
  readonly source: string | null;
}

export interface LateralFinding {
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly ids: readonly string[];
  readonly at?: Vec2;
  readonly z?: number;
}

export interface LateralSystemRead {
  readonly id: string;
  readonly settings: LateralSettings;
  readonly codeOfRecord: { readonly ok: boolean; readonly text: string };
  readonly cases: readonly LateralCase[];
  readonly diaphragms: readonly LateralDiaphragm[];
  readonly lines: readonly LateralLine[];
  readonly segments: readonly LateralSegment[];
  readonly demands: readonly SegmentDemand[];
  readonly lineResults: readonly LineCaseResult[];
  readonly spans: readonly (DiaphragmSpan & { readonly diaphragmId: string; readonly caseId: string })[];
  readonly chords: readonly ChordPath[];
  readonly foundations: readonly FoundationReaction[];
  readonly equilibrium: readonly CaseEquilibrium[];
  readonly torsion: readonly { readonly diaphragmId: string; readonly caseId: string; readonly rigidity: { readonly x: number | null; readonly y: number | null } | null; readonly moment: number }[];
  readonly capacity: readonly CapacityCheck[];
  readonly findings: readonly LateralFinding[];
  readonly signatures: { readonly geometry: string; readonly forces: string; readonly capacities: string };
  readonly review: { readonly state: "none" | "current" | "stale"; readonly changed: readonly ("geometry" | "forces" | "capacities")[]; readonly by: string | null; readonly date: string | null; readonly source: string | null };
  /** No error: every force reaches a footing, nothing unreadable, the code of record confirmed. */
  readonly complete: boolean;
  readonly dependsOn: readonly string[];
}

function digest(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
const r1 = (v: number) => Math.round(v * 10) / 10;

export function lateralReviewSignatures(
  { settings, diaphragms, lines, segments, chords }: Pick<LateralSystemRead, "settings" | "diaphragms" | "lines" | "segments" | "chords">,
  standard: Pick<StructuralLoadingStandardRead, "status" | "edition" | "sourceReference" | "adoptedAs">,
): LateralSystemRead["signatures"] {
  const geometry = digest(JSON.stringify([
    diaphragms.map((d) => [d.id, d.distribution, d.shape.outline.map((p) => [r1(p.x), r1(p.y)]), d.shape.holes.map((hole) => hole.map((p) => [r1(p.x), r1(p.y)])), r1(d.z)]),
    lines.map((l) => [l.id, l.dir, l.diaphragmId, r1(l.position), l.standsOn.kind, l.standsOn.kind === "diaphragm" ? l.standsOn.id : null, l.segments.map((s) => [s.id, r1(s.t0), r1(s.t1), r1(s.baseZ), r1(s.topZ), s.counted])]),
    // A reversal swaps start and end connections without changing sorted extents.
    segments.map((s) => [s.id, r1(s.a.x), r1(s.a.y), r1(s.b.x), r1(s.b.y)]),
    chords.map((c) => [c.from, c.to.kind, "id" in c.to ? c.to.id : ""]).filter((_, i, a) => a.findIndex((x) => x[0] === _[0] && x[1] === _[1]) === i),
  ]));
  const forcesSig = digest(JSON.stringify([standard.status, standard.edition, standard.sourceReference, standard.adoptedAs, settings.basis, settings.diaphragms.map((d) => [d.id, d.forces, d.eccentricity ?? null]), settings.options, segments.map((s) => r1(s.deadLine * 1000))]));
  const capSig = digest(JSON.stringify([settings.wallTypes, segments.map((s) => [s.id, s.typeId]), settings.diaphragms.map((d) => d.allowable ?? null)]));
  return { geometry, forces: forcesSig, capacities: capSig };
}

const readCache = new WeakMap<Elements, Map<string, LateralSystemRead | null>>();

export function lateralSystemOf(elements: Elements, el: BimElement, units: UnitSystem = "imperial"): LateralSystemRead | null {
  if (!isLateralSystem(el)) return null;
  let byEl = readCache.get(elements);
  if (!byEl) readCache.set(elements, (byEl = new Map<string, LateralSystemRead | null>()));
  const key = `${el.id}|${units}`;
  if (byEl.has(key)) return byEl.get(key) ?? null;
  const read = readSystem(elements, el, units);
  byEl.set(key, read);
  return read;
}

/** Every lateral system in the model, by id. */
export function lateralSystems(elements: Elements): BimElement[] {
  return elementsOfKind(elements, "component").filter((c) => c.kind === "component" && c.classId === LATERAL_SYSTEM_CLASS).sort((a, b) => a.id.localeCompare(b.id));
}

function diaphragmOf(elements: Elements, id: string, distribution: "flexible" | "rigid"): LateralDiaphragm | string {
  const el = elements[id];
  if (!el) return `diaphragm ${id} is not in the model`;
  const level = levelOf(elements, el);
  const z0 = level?.elevationMm ?? 0;
  if (el.kind === "slab") {
    // Its own holes and the voids hosted in it (an add-on's shaft or slab opening), as its plan reads them.
    const shape = { outline: el.outline, holes: planHostHoles(elements, el) };
    return { id, kind: "floor", levelId: level?.id ?? null, z: z0, distribution, shape, areaMm2: 0 };
  }
  const face = surfaceFaceRow(el.kind);
  if (face?.role === "roof") {
    const outline = face.footprint(el, elements) ?? [];
    if (outline.length < 3) return `roof ${id} has no plan outline to read`;
    const raw = "values" in el ? (el as { values?: Record<string, unknown> }).values?.["architecture.base_offset_mm"] : undefined;
    const base = typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
    return { id, kind: "roof", levelId: level?.id ?? null, z: z0 + base, distribution, shape: { outline, holes: planHostHoles(elements, el) }, areaMm2: 0 };
  }
  return `${id} is a ${el.kind}, not a floor slab or a roof: it can't be a diaphragm`;
}

function wallGeom(elements: Elements, w: BimElement & { kind: "wall" }) {
  const level = levelOf(elements, w);
  const z0 = level?.elevationMm ?? 0;
  const profile = wallBodyProfile(w);
  const base = profile ? Math.max(...profile.map((p) => p.baseMm)) : 0;
  const top = profile ? Math.min(...profile.map((p) => p.topMm)) : w.height;
  return { baseZ: z0 + base, topZ: z0 + top, length: Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) };
}

interface WallHit { readonly id: string; readonly a: Vec2; readonly b: Vec2; readonly baseZ: number; readonly topZ: number; readonly half: number }

function readSystem(elements: Elements, el: BimElement, units: UnitSystem): LateralSystemRead {
  const { settings, problems } = readLateralSettings(el);
  const findings: LateralFinding[] = [];
  const dependsOn = new Set<string>();
  for (const p of problems) findings.push({ code: "unreadable", severity: "error", ids: [el.id], message: `${el.id}: ${p}. Restate it.` });
  if (!settings.basis) findings.push({ code: "no-basis", severity: "error", ids: [el.id], message: "No force basis is stated (ASD or strength): forces and capacities can't be compared. State the basis with its source." });

  // The code of record: the forces are stated under it, never computed here.
  const std = structuralLoadingStandardOfRecord({ elements });
  // The record it reads, so editing or withdrawing it reruns the checks and the sheet.
  for (const r of elementsOfKind(elements, "determination")) if (r.kind === "determination" && r.determination.key === std.determinationKey) dependsOn.add(r.id);
  const resolved = std.status === "recorded" ? resolveStructuralEdition("asce7", { instrument: "ASCE 7", edition: std.edition ?? "", confirmed: true, ...(std.sourceReference ? { sourceReference: std.sourceReference } : {}) }) : null;
  const codeOk = resolved?.ok === true;
  const codeText = resolved?.ok ? `ASCE 7-${resolved.edition.slice(2)} recorded (${resolved.source}); the forces are as the engineer states them under it` : (resolved && !resolved.ok ? resolved.reason : std.message);
  if (!codeOk) findings.push({ code: "code-of-record", severity: "error", ids: [el.id], message: `${codeText} Capacities are not compared until the ASCE 7 Code of Record is confirmed.` });

  // Geometry: diaphragms.
  const diaphragms: LateralDiaphragm[] = [];
  for (const d of settings.diaphragms) {
    const read = diaphragmOf(elements, d.id, d.distribution);
    dependsOn.add(d.id);
    for (const h of hostedIds(elements, d.id)) dependsOn.add(h);
    if (typeof read === "string") {
      findings.push({ code: "diaphragm-unread", severity: "error", ids: [el.id, d.id], message: `${read}: its force reaches nothing.` });
      continue;
    }
    diaphragms.push(read);
  }
  const byDiaphragm = new Map(diaphragms.map((d) => [d.id, d]));

  // Geometry: lines and segments.
  const gravity = settings.options.gravityTransfer ? elements[settings.options.gravityTransfer] : undefined;
  const deadFromGravity = new Map<string, number>();
  if (settings.options.gravityTransfer) {
    dependsOn.add(settings.options.gravityTransfer);
    if (!gravity || !isGravityTransfer(gravity)) findings.push({ code: "gravity-unread", severity: "warning", ids: [el.id, settings.options.gravityTransfer], message: `${settings.options.gravityTransfer} is not a gravity transfer set: no framing dead load resists overturning.` });
    else {
      const g = gravityTransferOf(elements, gravity);
      for (const dep of g?.dependsOn ?? []) dependsOn.add(dep);
      for (const w of g?.result.walls ?? []) {
        const wall = elements[w.id];
        if (wall?.kind !== "wall") continue;
        const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
        if (len > 0) deadFromGravity.set(w.id, w.received.dead / len);
      }
    }
  }
  const wallUsed = new Map<string, string>();
  const lines: LateralLine[] = [];
  const segments: LateralSegment[] = [];
  const typeOf = (id: string): LateralWallType | undefined => settings.wallTypes[id];
  for (const spec of settings.lines) {
    const dir = spec.direction;
    const segs: LateralSegment[] = [];
    let wsum = 0;
    let psum = 0;
    let base = Infinity;
    let top = -Infinity;
    const walls: string[] = [];
    const types = new Set<string>();
    for (const { wall: wid, type } of spec.walls) {
      dependsOn.add(wid);
      const w = elements[wid];
      if (w?.kind !== "wall" || (w.placement && w.placement.kind !== "line")) {
        findings.push({ code: "wall-unread", severity: "error", ids: [el.id, wid], message: `Line ${spec.id} lists ${wid}, which is not a straight wall: it resists nothing.` });
        continue;
      }
      if (wallUsed.has(wid)) {
        findings.push({ code: "wall-twice", severity: "error", ids: [el.id, wid], message: `Wall ${wid} is in line ${wallUsed.get(wid)} and line ${spec.id}: its resistance would be counted twice. List it in one line.` });
        continue;
      }
      wallUsed.set(wid, spec.id);
      const g = wallGeom(elements, w);
      const d = { x: (w.end.x - w.start.x) / (g.length || 1), y: (w.end.y - w.start.y) / (g.length || 1) };
      const cos = Math.abs(dir === "x" ? d.x : d.y);
      if (cos < PARALLEL_COS) {
        findings.push({ code: "not-parallel", severity: "error", ids: [el.id, wid], message: `Wall ${wid} in line ${spec.id} does not run in ${dir} (it is ${Math.round((Math.acos(Math.min(1, cos)) * 180) / Math.PI)}° off): skewed shear walls are not handled. Take it out of the line.` });
        continue;
      }
      const t = typeOf(type);
      types.add(type);
      walls.push(wid);
      const mid = { x: (w.start.x + w.end.x) / 2, y: (w.start.y + w.end.y) / 2 };
      wsum += g.length;
      psum += g.length * perpOf(dir, mid);
      base = Math.min(base, g.baseZ);
      top = Math.max(top, g.topZ);
      const openings = openingsOf(elements, w);
      for (const o of openings) dependsOn.add(o.id);
      const height = g.topZ - g.baseZ;
      const deadLine = (deadFromGravity.get(wid) ?? 0) + (t?.wallDead ? t.wallDead.psf * PSF_N_PER_MM2 * height : 0);
      fullHeightPieces(g.length, openings.map((o) => ({ u0: o.centerMm - o.widthMm / 2, u1: o.centerMm + o.widthMm / 2 }))).forEach((p, k) => {
        const a = { x: w.start.x + d.x * p.s0, y: w.start.y + d.y * p.s0 };
        const b = { x: w.start.x + d.x * p.s1, y: w.start.y + d.y * p.s1 };
        const len = p.s1 - p.s0;
        const aspect = height / len;
        const limit = t?.maxAspect?.ratio;
        const counted = limit === undefined || aspect <= limit + 1e-9;
        const ta = alongOf(dir, a);
        const tb = alongOf(dir, b);
        segs.push({
          id: `${spec.id}-${wid}-${k + 1}`, lineId: spec.id, wallId: wid, typeId: type, a, b, t0: Math.min(ta, tb), t1: Math.max(ta, tb),
          lengthMm: len, heightMm: height, baseZ: g.baseZ, topZ: g.topZ, aspect, counted,
          why: counted ? null : `its aspect ratio ${aspect.toFixed(2)} exceeds the ${limit} stated for type ${type} (${t?.maxAspect?.source})`,
          deadLine,
        });
      });
    }
    if (types.size > 1) findings.push({ code: "mixed-types", severity: "warning", ids: [el.id, ...walls], message: `Line ${spec.id} mixes shear wall types ${[...types].join(", ")}: its force is shared by length, which assumes one construction. Check the distribution by stiffness.` });
    const position = wsum > 0 ? psum / wsum : 0;
    for (const wid of walls) {
      const w = elements[wid] as BimElement & { kind: "wall" };
      const off = Math.abs(perpOf(dir, { x: (w.start.x + w.end.x) / 2, y: (w.start.y + w.end.y) / 2 }) - position);
      if (off > w.thickness) findings.push({ code: "line-offset", severity: "warning", ids: [el.id, wid], message: `Wall ${wid} is ${lengthText(off, units)} off line ${spec.id}: it is treated as on the line. Check the offset (and any limit the code of record puts on it).` });
    }
    const counted = segs.filter((s) => s.counted).reduce((t, s) => t + s.lengthMm, 0);
    for (const s of segs) if (!s.counted) findings.push({ code: "segment-not-counted", severity: "warning", ids: [el.id, s.wallId], message: `Segment ${s.id} is not counted: ${s.why}.` });
    const unlimited = [...types].filter((ty) => !typeOf(ty)?.maxAspect);
    if (unlimited.length) findings.push({ code: "aspect-unstated", severity: "info", ids: [el.id], message: `No greatest aspect ratio is stated for type ${unlimited.join(", ")}: every full-height piece of line ${spec.id} is counted, however narrow.` });
    if (walls.length && counted <= 0) findings.push({ code: "line-no-segments", severity: "error", ids: [el.id, ...walls], message: `Line ${spec.id} has no counted full-height segment: it resists nothing, so its share reaches nothing.` });
    if (!byDiaphragm.has(spec.supports)) findings.push({ code: "line-supports-unread", severity: "error", ids: [el.id], message: `Line ${spec.id} supports ${spec.supports}, which is not a readable listed diaphragm.` });
    lines.push({ id: spec.id, dir, diaphragmId: spec.supports, position, walls, segments: segs, countedLengthMm: counted, baseZ: Number.isFinite(base) ? base : 0, topZ: Number.isFinite(top) ? top : 0, standsOn: { kind: "nothing", why: "not read" } });
    segments.push(...segs);
  }

  // What each line stands on, and whether its top meets what it supports: in elevation, and in plan.
  const supports = frameSupportsOf({ elements });
  const footingAt = (p: Vec2, z: number) => foundationsUnder(supports.footings, p, z);
  const detached = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] as LateralLine;
    const up = byDiaphragm.get(l.diaphragmId);
    if (up && l.segments.some((x) => x.counted) && lineUnder(l, up) <= 0) {
      detached.add(l.id);
      findings.push({ code: "line-off-diaphragm", severity: "error", ids: [el.id, ...l.walls], message: `Line ${l.id} is listed as holding up diaphragm ${l.diaphragmId}, but none of its counted segments is under it in plan (it is outside the diaphragm's outline, or under a hole in it): it takes none of ${l.diaphragmId}'s force. Put the line under the diaphragm, or list it with the one it is under.` });
    }
    if (up && up.kind === "floor" && Math.abs(l.topZ - up.z) > LATERAL_FLOOR_ZONE_MM) findings.push({ code: "line-top", severity: "warning", ids: [el.id, ...l.walls], message: `Line ${l.id}'s walls top out ${lengthText(Math.abs(l.topZ - up.z), units)} from diaphragm ${l.diaphragmId}: check that they reach it.` });
    const on = diaphragms.filter((d) => d.id !== l.diaphragmId && d.z <= l.baseZ + PLAN_SLACK_MM && l.baseZ - d.z <= LATERAL_FLOOR_ZONE_MM && (!up || d.z < up.z) && lineUnder(l, d) > 0);
    let standsOn: LateralLine["standsOn"];
    if (on.length) standsOn = { kind: "diaphragm", id: (on.sort((a, b) => b.z - a.z)[0] as LateralDiaphragm).id };
    else if (l.segments.some((s) => s.counted && footingAt({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }, s.baseZ).length)) standsOn = { kind: "foundation" };
    else standsOn = { kind: "nothing", why: `line ${l.id} stands on no listed diaphragm and no footing` };
    if (standsOn.kind === "nothing" && l.walls.length) findings.push({ code: "line-on-nothing", severity: "error", ids: [el.id, ...l.walls], message: `${standsOn.why}: its shear reaches nothing. List the floor it stands on, or put it on footings.` });
    lines[i] = { ...l, standsOn };
  }

  // Demand: the cases.
  const cases: LateralCase[] = [];
  for (const dir of ["x", "y"] as const) {
    for (const kind of ["wind", "seismic"] as const) {
      if (!settings.diaphragms.some((d) => d.forces[dir]?.[kind])) continue;
      const torsional = settings.diaphragms.some((d) => d.distribution === "rigid" && d.eccentricity && d.forces[dir]?.[kind]);
      if (torsional) cases.push({ id: `${dir}-${kind}+e`, dir, kind, torsion: 1 }, { id: `${dir}-${kind}-e`, dir, kind, torsion: -1 });
      else cases.push({ id: `${dir}-${kind}`, dir, kind, torsion: 0 });
    }
  }
  if (!cases.length && settings.diaphragms.length) findings.push({ code: "no-forces", severity: "error", ids: [el.id], message: "No story force is stated at any diaphragm: nothing is carried. State each diaphragm's wind and seismic force in each direction, with its source." });
  for (const d of settings.diaphragms) {
    for (const dir of ["x", "y"] as const) for (const kind of ["wind", "seismic"] as const) {
      if (cases.some((c) => c.dir === dir && c.kind === kind) && !d.forces[dir]?.[kind]) findings.push({ code: "force-unset", severity: "info", ids: [el.id, d.id], message: `${kind} in ${dir} at ${d.id} is not stated, so it is carried as nothing (not as zero by default). State it, even as 0 lb, to say so.` });
    }
    if (d.eccentricity && d.distribution === "flexible") findings.push({ code: "torsion-flexible", severity: "info", ids: [el.id, d.id], message: `Diaphragm ${d.id} is flexible: its stated eccentricity is not used.` });
  }

  const offsetMm = (settings.options.holdDownOffsetIn?.in ?? 0) * 25.4;
  if (!settings.options.holdDownOffsetIn) findings.push({ code: "offset-unset", severity: "info", ids: [el.id], message: "No hold-down offset is stated: each chord is taken at its segment's end (the longest arm, the least tension). State the offset to the hold-down's centroid." });
  const deadFactor = settings.options.deadFactor?.factor ?? 0;
  if (!settings.options.deadFactor) findings.push({ code: "dead-unset", severity: "info", ids: [el.id], message: "No dead load factor is stated: no dead load resists overturning (the hold-downs take it all)." });
  const collectorFactor = settings.options.collectorFactor?.factor ?? 1;
  const ordered = [...diaphragms].sort((a, b) => b.z - a.z);

  const demands: SegmentDemand[] = [];
  const lineResults: LineCaseResult[] = [];
  const spans: (DiaphragmSpan & { diaphragmId: string; caseId: string })[] = [];
  const chords: ChordPath[] = [];
  const foundationsMap = new Map<string, { id: string; caseId: string; shearX: number; shearY: number; asStated: number; reversed: number; from: Set<string> }>();
  const equilibrium: CaseEquilibrium[] = [];
  const torsion: { diaphragmId: string; caseId: string; rigidity: { x: number | null; y: number | null } | null; moment: number }[] = [];
  const reported = new Set<string>();
  const once = (f: LateralFinding) => {
    const k = `${f.code}|${f.message}`;
    if (reported.has(k)) return;
    reported.add(k);
    findings.push(f);
  };
  const toN = (v: { lb: number } | undefined) => (v ? v.lb * LB_N : 0);
  const foundation = (id: string, caseId: string) => {
    const k = `${id}|${caseId}`;
    let f = foundationsMap.get(k);
    if (!f) foundationsMap.set(k, (f = { id, caseId, shearX: 0, shearY: 0, asStated: 0, reversed: 0, from: new Set() }));
    return f;
  };
  // Every segment end, for chords landing from above.
  const ends = segments.flatMap((s) => [{ s, end: 0 as const, at: s.a }, { s, end: 1 as const, at: s.b }]);
  const wallHits: WallHit[] = elementsOfKind(elements, "wall").flatMap((w) => (w.kind === "wall" && (!w.placement || w.placement.kind === "line") ? [{ id: w.id, a: w.start, b: w.end, ...wallGeom(elements, w), half: w.thickness / 2 }] : []));

  for (const c of cases) {
    let applied = 0;
    let unresolved = 0;
    const lineForce = new Map<string, number>();
    // Chord forces arriving at each segment end from above, this case.
    const arriving = new Map<string, SignedVertical>();
    for (const d of ordered) {
      const spec = settings.diaphragms.find((x) => x.id === d.id);
      const stated = spec?.forces[c.dir]?.[c.kind];
      const force = toN(stated);
      applied += force;
      const own = lines.filter((l) => l.diaphragmId === d.id && !detached.has(l.id));
      const storyLines: StoryLine[] = own.map((l) => ({ id: l.id, dir: l.dir, position: l.position, stiffness: l.countedLengthMm }));
      const points: PointLoad[] = lines.filter((l) => l.standsOn.kind === "diaphragm" && l.standsOn.id === d.id).map((l) => ({ dir: l.dir, position: l.position, force: lineForce.get(l.id) ?? 0, from: `line ${l.id} above` })).filter((p) => p.force !== 0);
      const [lo, hi] = perpRange(d.shape, c.dir);
      const accidental = d.distribution === "rigid" && spec?.eccentricity && c.torsion !== 0 ? c.torsion * spec.eccentricity.ratio * (hi - lo) * force * (c.dir === "x" ? -1 : 1) : 0;
      const r = solveStoryCase({ diaphragmId: d.id, shape: d.shape, distribution: d.distribution, lines: storyLines, stated: force ? { dir: c.dir, force } : null, accidentalMoment: accidental, points });
      for (const f of r.findings) once({ ...f, ids: [el.id, ...f.ids] });
      for (const u of r.unresolved) {
        if (u.dir === c.dir) unresolved += Math.abs(u.force);
        once({ code: "force-unresolved", severity: "error", ids: [el.id, d.id], message: `${u.why}: ${Math.round(Math.abs(u.force) / LB_N)} lb reaches nothing (${c.id}).` });
      }
      if (d.distribution === "rigid") torsion.push({ diaphragmId: d.id, caseId: c.id, rigidity: r.rigidity, moment: r.applied.moment });
      for (const s of r.spans) spans.push({ ...s, diaphragmId: d.id, caseId: c.id });
      for (const l of own) {
        const f = r.lineForces.get(l.id) ?? 0;
        lineForce.set(l.id, f);
        const ext = r.extents.get(l.id) ?? [];
        const col = collectorAlong(Math.abs(f), ext, l.segments.filter((s) => s.counted).map((s) => ({ t0: s.t0, t1: s.t1, share: s.lengthMm / (l.countedLengthMm || 1) })));
        if (!col && Math.abs(f) > 0) once({ code: "collector-unread", severity: "warning", ids: [el.id, ...l.walls], message: `Diaphragm ${d.id} crosses line ${l.id} in ${ext.length || "no"} piece${ext.length === 1 ? "" : "s"}: its collector is not worked out. Check the drag struts by hand.` });
        lineResults.push({ lineId: l.id, caseId: c.id, force: f, diaphragmShear: r.unitShear.get(l.id) ?? 0, collector: col ? { force: col.force * collectorFactor, at: col.at } : null });
        // Segments: shear by length, overturning, chords down.
        for (const s of l.segments) {
          if (!s.counted) continue;
          const v = (Math.abs(f) * s.lengthMm) / (l.countedLengthMm || 1);
          const ot = segmentOverturning({ shear: v, heightMm: s.heightMm, lengthMm: s.lengthMm, offsetMm, deadLine: s.deadLine, deadFactor });
          if (!ot.ok) {
            once({ code: "overturning-refused", severity: "error", ids: [el.id, s.wallId], message: `Segment ${s.id}: ${ot.why}. Its overturning is not worked out.` });
            continue;
          }
          // Which end lifts: the shear at the top pushes the wall along sign(f), each way, so it rocks onto its far end.
          const lowEnd = alongOf(l.dir, s.a) <= alongOf(l.dir, s.b) ? 0 : 1;
          const ownAt = (end: 0 | 1, sense: 1 | -1) => ((f >= 0 ? 1 : -1) * sense > 0) === (end === lowEnd) ? -ot.tension : ot.compression;
          const above = [arriving.get(`${s.id}:0`) ?? NO_VERTICAL, arriving.get(`${s.id}:1`) ?? NO_VERTICAL] as const;
          const net = ([0, 1] as const).map((end) => ({ asStated: ownAt(end, 1) + above[end].asStated, reversed: ownAt(end, -1) + above[end].reversed }));
          const lift = (v: SignedVertical) => Math.max(0, -v.asStated, -v.reversed);
          const push = (v: SignedVertical) => Math.max(0, v.asStated, v.reversed);
          const fromAbove = { tension: Math.max(lift(above[0]), lift(above[1])), compression: Math.max(push(above[0]), push(above[1])) };
          demands.push({ segmentId: s.id, caseId: c.id, shear: v, unitShear: v / s.lengthMm, tension: Math.max(...net.map(lift)), compression: Math.max(...net.map(push)), fromAbove, overturning: ot.moment, resisting: ot.resisting });
          // Each end's net force goes down, both ways at once.
          for (const end of [0, 1] as const) {
            const at = end === 0 ? s.a : s.b;
            const vertical = net[end] as SignedVertical;
            const tension = lift(vertical);
            const compression = push(vertical);
            let z = s.baseZ;
            let p = at;
            const from = `${s.id}:${end === 0 ? "start" : "end"}`;
            for (let hop = 0; hop < 6; hop++) {
              const below = ends.find((e) => e.s.id !== s.id && e.s.counted && Math.hypot(e.at.x - p.x, e.at.y - p.y) <= CHORD_ALIGN_MM && z - e.s.topZ >= -PLAN_SLACK_MM && z - e.s.topZ <= LATERAL_FLOOR_ZONE_MM);
              if (below) {
                const k = `${below.s.id}:${below.end}`;
                const had = arriving.get(k) ?? NO_VERTICAL;
                arriving.set(k, { asStated: had.asStated + vertical.asStated, reversed: had.reversed + vertical.reversed });
                chords.push({ from, caseId: c.id, at: p, z, tension, compression, vertical, to: { kind: "segment", id: below.s.id } });
                break;
              }
              const wall = wallHits.find((w) => {
                if (w.id === s.wallId) return false;
                const dx = w.b.x - w.a.x;
                const dy = w.b.y - w.a.y;
                const len = Math.hypot(dx, dy) || 1;
                const u = ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / len;
                const off = Math.abs(((p.x - w.a.x) * dy - (p.y - w.a.y) * dx) / len);
                return off <= w.half + PLAN_SLACK_MM && u >= -PLAN_SLACK_MM && u <= len + PLAN_SLACK_MM && z - w.topZ >= -PLAN_SLACK_MM && z - w.topZ <= LATERAL_FLOOR_ZONE_MM;
              });
              if (wall && hop < 5) {
                chords.push({ from, caseId: c.id, at: p, z, tension, compression, vertical, to: { kind: "through_wall", id: wall.id } });
                dependsOn.add(wall.id);
                once({ code: "chord-through-wall", severity: "warning", ids: [el.id, s.wallId, wall.id], message: `The chord at ${from} lands on wall ${wall.id} below, not on a shear wall segment's end: a post and a continuous tie are needed down through ${wall.id} (not designed).`, at: p, z });
                z = wall.baseZ;
                continue;
              }
              const pads = footingAt(p, z);
              if (pads.length) {
                for (const pad of pads) {
                  const fr = foundation(pad.id, c.id);
                  fr.asStated += vertical.asStated / pads.length;
                  fr.reversed += vertical.reversed / pads.length;
                  fr.from.add(from);
                  dependsOn.add(pad.id);
                }
                chords.push({ from, caseId: c.id, at: p, z, tension, compression, vertical, to: { kind: "foundation", id: pads.map((x) => x.id).join("/") } });
                break;
              }
              chords.push({ from, caseId: c.id, at: p, z, tension, compression, vertical, to: { kind: "missing", why: "nothing under the chord" } });
              if (tension > 0 || compression > 0) once({ code: "chord-discontinuous", severity: "error", ids: [el.id, s.wallId], message: `The chord at ${from} lands on nothing below (no segment end, wall or footing): its overturning force reaches nothing. Stack the shear walls, or add a post and a beam to carry it.`, at: p, z });
              break;
            }
          }
          // The base: shear to the footings under it, when the line stands on footings.
          if (l.standsOn.kind === "foundation") {
            const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
            const pads = footingAt(mid, s.baseZ);
            const signed = (f >= 0 ? 1 : -1) * v;
            if (!pads.length) {
              unresolved += l.dir === c.dir ? v : 0;
              once({ code: "base-unsupported", severity: "error", ids: [el.id, s.wallId], message: `Segment ${s.id} has no footing under it: its base shear reaches nothing.`, at: mid, z: s.baseZ });
            }
            for (const pad of pads) {
              const fr = foundation(pad.id, c.id);
              if (l.dir === "x") fr.shearX += signed / pads.length;
              else fr.shearY += signed / pads.length;
              fr.from.add(s.id);
              dependsOn.add(pad.id);
            }
          }
        }
        if (l.standsOn.kind === "nothing" && l.dir === c.dir) unresolved += Math.abs(f);
      }
    }
    const fs = [...foundationsMap.values()].filter((f) => f.caseId === c.id);
    const at = fs.reduce((s, f) => s + (c.dir === "x" ? f.shearX : f.shearY), 0);
    const across = fs.reduce((s, f) => s + (c.dir === "x" ? f.shearY : f.shearX), 0);
    equilibrium.push({ caseId: c.id, applied, atFoundations: at, unresolved, residual: applied - at - unresolved, across });
  }

  // Capacity: the stated allowables against the demands. Refused without a basis or a confirmed code of record.
  const capacity: CapacityCheck[] = [];
  const refused = !codeOk || !settings.basis;
  const check = (what: CapacityCheck["what"], subject: string, kind: CapacityCheck["kind"], demand: number, stated: { value: number; source: string } | undefined, unit: CapacityCheck["unit"]) => {
    const status = refused ? "refused" : !stated ? "not_stated" : demand <= stated.value * (1 + 1e-9) ? "ok" : "over";
    capacity.push({ what, subject, kind, demand, capacity: stated?.value ?? null, unit, ratio: stated && stated.value > 0 ? demand / stated.value : null, status, source: stated?.source ?? null });
  };
  for (const s of segments) {
    const t = typeOf(s.typeId);
    if (!s.counted) continue;
    for (const kind of ["wind", "seismic"] as const) {
      const ds = demands.filter((d) => d.segmentId === s.id && cases.find((c) => c.id === d.caseId)?.kind === kind);
      if (!ds.length) continue;
      const v = Math.max(...ds.map((d) => d.unitShear)) / PLF_N_PER_MM;
      const us = t?.unitShear?.[kind];
      check("unit_shear", s.id, kind, v, us ? { value: us.plf, source: us.source } : undefined, "plf");
      const line = lines.find((x) => x.id === s.lineId);
      if (line?.standsOn.kind === "foundation") check("sill_anchorage", s.id, kind, v, t?.sillAnchorage ? { value: t.sillAnchorage.plf, source: t.sillAnchorage.source } : undefined, "plf");
    }
    const ts = demands.filter((d) => d.segmentId === s.id);
    const tension = ts.length ? Math.max(...ts.map((d) => d.tension)) / LB_N : 0;
    if (tension > 0) {
      check("hold_down", s.id, "any", tension, t?.holdDown ? { value: t.holdDown.lb, source: t.holdDown.source } : undefined, "lb");
      if (!t?.holdDown) once({ code: "hold-down-missing", severity: "warning", ids: [el.id, s.wallId], message: `Segment ${s.id} needs a hold-down for ${Math.round(tension)} lb of uplift, and type ${s.typeId} states none: the connection is missing.` });
    }
  }
  for (const d of settings.diaphragms) {
    for (const kind of ["wind", "seismic"] as const) {
      const rs = lineResults.filter((r) => lines.find((l) => l.id === r.lineId)?.diaphragmId === d.id && cases.find((c) => c.id === r.caseId)?.kind === kind);
      if (!rs.length) continue;
      const v = Math.max(...rs.map((r) => r.diaphragmShear)) / PLF_N_PER_MM;
      const a = d.allowable?.[kind];
      check("diaphragm", d.id, kind, v, a ? { value: a.plf, source: a.source } : undefined, "plf");
    }
  }
  for (const c of capacity) {
    if (c.status === "over") findings.push({ code: "over-capacity", severity: "error", ids: [el.id, c.subject], message: `${c.what.replace("_", " ")} at ${c.subject}${c.kind === "any" ? "" : ` (${c.kind})`}: ${Math.round(c.demand)} ${c.unit} exceeds the stated ${c.capacity} ${c.unit} (${c.source}).` });
  }
  if (!refused && capacity.some((c) => c.status === "not_stated")) findings.push({ code: "capacity-unstated", severity: "warning", ids: [el.id], message: `${capacity.filter((c) => c.status === "not_stated").length} demands have no stated capacity to compare: they are not checked.` });

  // Review.
  const { geometry, forces: forcesSig, capacities: capSig } = lateralReviewSignatures({ settings, diaphragms, lines, segments, chords }, std);
  const rv = settings.review;
  const changed = rv ? ([["geometry", rv.geometry !== geometry], ["forces", rv.forces !== forcesSig], ["capacities", rv.capacities !== capSig]] as const).filter(([, x]) => x).map(([k]) => k) : [];
  const state = !rv ? "none" : changed.length ? "stale" : "current";
  if (state === "stale") findings.push({ code: "review-stale", severity: "warning", ids: [el.id], message: `The engineer's review (${rv?.by}, ${rv?.date}) is stale: the ${changed.join(", ")} changed since. Its verified connections read as unverified until it is reviewed again.` });

  const rank = (s: LateralFinding["severity"]) => (s === "error" ? 0 : s === "warning" ? 1 : 2);
  findings.sort((a, b) => rank(a.severity) - rank(b.severity));
  return {
    id: el.id, settings, codeOfRecord: { ok: codeOk, text: codeText }, cases,
    diaphragms: diaphragms.map((d) => ({ ...d, areaMm2: Math.round(solveArea(d.shape)) })),
    lines, segments, demands, lineResults, spans, chords,
    foundations: [...foundationsMap.values()].map(({ asStated, reversed, from, ...f }) => ({ ...f, vertical: { asStated, reversed }, uplift: Math.max(0, -asStated, -reversed), compression: Math.max(0, asStated, reversed), from: [...from].sort() })).sort((a, b) => a.id.localeCompare(b.id) || a.caseId.localeCompare(b.caseId)),
    equilibrium, torsion, capacity, findings,
    signatures: { geometry, forces: forcesSig, capacities: capSig },
    review: { state, changed, by: rv?.by ?? null, date: rv?.date ?? null, source: rv?.source ?? null },
    complete: !findings.some((f) => f.severity === "error"),
    dependsOn: [...dependsOn].filter((id) => id !== el.id && elements[id]).sort(),
  };
}

const NO_VERTICAL: SignedVertical = { asStated: 0, reversed: 0 };

/**
 * How much of a line's counted length is under a diaphragm in plan, mm: its segments against the diaphragm's extent
 * along the line (its outline less its holes), read at the line and OUTER_SLACK_MM each side of it, so a wall whose
 * centreline is just past the slab's edge still holds it. Zero when the line is clear of the diaphragm or under a hole.
 */
export function lineUnder(line: Pick<LateralLine, "dir" | "position" | "segments">, d: Pick<LateralDiaphragm, "shape">): number {
  const reads = [0, -OUTER_SLACK_MM, OUTER_SLACK_MM].map((dc) => extentAlong(d.shape, line.dir, line.position + dc));
  let total = 0;
  for (const s of line.segments) {
    if (!s.counted) continue;
    total += Math.max(0, ...reads.map((ext) => ext.reduce((t, [e0, e1]) => t + Math.max(0, Math.min(s.t1, e1 + PLAN_SLACK_MM) - Math.max(s.t0, e0 - PLAN_SLACK_MM)), 0)));
  }
  return total;
}

function solveArea(shape: DiaphragmShape): number {
  let a = 0;
  for (const [poly, sign] of [[shape.outline, 1], ...shape.holes.map((h) => [h, -1] as const)] as const) {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i] as Vec2;
      const q = poly[(i + 1) % poly.length] as Vec2;
      s += p.x * q.y - q.x * p.y;
    }
    a += sign * Math.abs(s) / 2;
  }
  return a;
}

/**
 * Where a new lateral system goes: on the lowest level of its lines' walls (the plan that draws the base shears and
 * hold-downs), at the first diaphragm's centroid. Null when no listed element has a level.
 */
export function lateralSystemPlacement(elements: Elements, wallIds: readonly string[]): { readonly levelId: string } | null {
  let lowest: { readonly id: string; readonly elevationMm: number } | null = null;
  for (const id of wallIds) {
    const el = elements[id];
    const level = el ? levelOf(elements, el) : null;
    if (level && (!lowest || level.elevationMm < lowest.elevationMm)) lowest = level;
  }
  return lowest ? { levelId: lowest.id } : null;
}
