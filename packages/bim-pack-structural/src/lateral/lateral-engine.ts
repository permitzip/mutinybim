// SPDX-License-Identifier: Apache-2.0
import { bandArea, extentAlong, perpOf, perpRange, shapeArea, type DiaphragmShape, type LateralDirection } from "./lateral-geometry";

/**
 * The lateral engine: statics on what it is given, nothing read from a model.
 *
 * One storey under one load case at a time. A diaphragm takes the force the
 * engineer states at its level (spread over its net plan area) and the shears
 * the lines of the storey above hand down onto it (each at its line's
 * position), and gives them to the lines that support it:
 *
 * - flexible: in each direction, a chain of simple spans between that
 *   direction's lines. A load between two lines goes to them by the lever rule;
 *   area beyond the outer line goes all to it (a cantilever, reported). A
 *   concentrated load beyond the outer line is refused: a cantilevered
 *   diaphragm carrying a line from above is not handled.
 * - rigid: the diaphragm moves as one body (two translations and a rotation)
 *   on the lines of both directions, each as a spring whose stiffness is given
 *   (the reader passes the line's counted full-height length: an assumption the
 *   engineer elects). Torsion from the load's offset from the centre of
 *   rigidity, and any accidental torsion the reader adds, is shared by every
 *   line. Fewer than three lines, or all in one direction or concurrent, cannot
 *   hold a rigid diaphragm: refused.
 *
 * In either, each direction's diaphragm is then a beam across its lines: its
 * moment from the loads and the line forces gives the chord force (moment over
 * the diaphragm's depth there), and each line's force over the diaphragm's
 * extent along it gives the diaphragm's unit shear at the line. Forces are in
 * N, lengths in mm, force signed along the direction's positive axis.
 */

export interface StoryLine {
  readonly id: string;
  readonly dir: LateralDirection;
  /** Where the line is, across its direction (y for an x line). */
  readonly position: number;
  /** Its relative stiffness for a rigid diaphragm (counted full-height length, mm); 0 carries nothing. */
  readonly stiffness: number;
}

export interface PointLoad {
  readonly dir: LateralDirection;
  /** Where it acts, across its direction. */
  readonly position: number;
  /** N, signed. */
  readonly force: number;
  /** What hands it down ("line B, storey above"). */
  readonly from: string;
}

export interface StoryCaseInput {
  readonly diaphragmId: string;
  readonly shape: DiaphragmShape;
  readonly distribution: "flexible" | "rigid";
  readonly lines: readonly StoryLine[];
  /** The force stated at this diaphragm for the case, spread over its net area. */
  readonly stated: { readonly dir: LateralDirection; readonly force: number } | null;
  /** Accidental torsion added about the vertical axis, N·mm (counter-clockwise positive): rigid only. */
  readonly accidentalMoment: number;
  readonly points: readonly PointLoad[];
}

export interface DiaphragmSpan {
  readonly dir: LateralDirection;
  /** The lines each side; null for a cantilever past the outer line. */
  readonly from: string | null;
  readonly to: string | null;
  readonly c0: number;
  readonly c1: number;
  /** The moment, N·mm, where the chord force is greatest, and where that is. */
  readonly moment: number;
  readonly at: number;
  /** The diaphragm's depth there (its extent along the lines), mm. */
  readonly depth: number;
  /** The greatest moment over depth in the span: the chord force, N. Where the depth narrows it can govern away from the peak moment. */
  readonly chord: number;
  /** The greatest moment in the span, N·mm, and where. */
  readonly peakMoment: number;
  readonly peakAt: number;
}

export interface EngineFinding {
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly ids: readonly string[];
}

export interface StoryCaseResult {
  /** Each line's force, N, signed along its direction. */
  readonly lineForces: ReadonlyMap<string, number>;
  /** The diaphragm's unit shear at each line, N/mm (force over its extent along the line). */
  readonly unitShear: ReadonlyMap<string, number>;
  /** Each line's extent of diaphragm along it, as along-intervals: one interval, or several where it crosses holes or notches. */
  readonly extents: ReadonlyMap<string, readonly (readonly [number, number])[]>;
  readonly spans: readonly DiaphragmSpan[];
  /** Load no line takes. */
  readonly unresolved: readonly { readonly dir: LateralDirection; readonly force: number; readonly why: string }[];
  readonly applied: { readonly x: number; readonly y: number; readonly moment: number };
  readonly resisted: { readonly x: number; readonly y: number; readonly moment: number };
  /** Rigid: the centre of rigidity, where the lines' stiffness can say. */
  readonly rigidity: { readonly x: number | null; readonly y: number | null } | null;
  readonly findings: readonly EngineFinding[];
}

/** A point load this close past the outer line is taken by it; farther is a cantilever, refused. */
export const OUTER_SLACK_MM = 150;
/** Lines of a direction this close across are one support (their force shared by stiffness). */
const SAME_LINE_MM = 50;
/** Slices of each span for the moment diagram, between the stations where the chord force can peak. */
const SLICES = 48;
/** A station this far either side of a kink or a change of depth reads each side of it. */
const STATION_STEP_MM = 0.5;

interface Support { readonly position: number; readonly lines: readonly StoryLine[] }

function supportsOf(lines: readonly StoryLine[], dir: LateralDirection): Support[] {
  const own = lines.filter((l) => l.dir === dir && l.stiffness > 0).sort((a, b) => a.position - b.position);
  const out: { position: number; lines: StoryLine[] }[] = [];
  for (const l of own) {
    const last = out[out.length - 1];
    if (last && l.position - last.position <= SAME_LINE_MM) last.lines.push(l);
    else out.push({ position: l.position, lines: [l] });
  }
  return out;
}

const moment0 = (dir: LateralDirection, force: number, position: number, about: number) => (dir === "x" ? -force * (position - about) : force * (position - about));

/** Solve a 3 by 3 system; null when singular. */
function solve3(a: number[][], b: number[]): number[] | null {
  const m = a.map((row, i) => [...row, b[i] as number]);
  const scale = Math.max(...m.flatMap((r) => r.slice(0, 3).map(Math.abs)), 1e-30);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs((m[r] as number[])[c] as number) > Math.abs((m[p] as number[])[c] as number)) p = r;
    if (Math.abs((m[p] as number[])[c] as number) < 1e-9 * scale) return null;
    [m[c], m[p]] = [m[p] as number[], m[c] as number[]];
    const row = m[c] as number[];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const other = m[r] as number[];
      const f = (other[c] as number) / (row[c] as number);
      for (let k = c; k < 4; k++) other[k] = (other[k] as number) - f * (row[k] as number);
    }
  }
  return [0, 1, 2].map((i) => ((m[i] as number[])[3] as number) / ((m[i] as number[])[i] as number));
}

export function solveStoryCase(input: StoryCaseInput): StoryCaseResult {
  const findings: EngineFinding[] = [];
  const unresolved: { dir: LateralDirection; force: number; why: string }[] = [];
  const forces = new Map<string, number>();
  for (const l of input.lines) forces.set(l.id, 0);
  const whole = shapeArea(input.shape);
  const q = input.stated && whole.area > 0 ? input.stated.force / whole.area : 0;
  if (input.stated && Math.abs(input.stated.force) > 0 && whole.area <= 0) unresolved.push({ dir: input.stated.dir, force: input.stated.force, why: `diaphragm ${input.diaphragmId} has no plan area to carry its force` });
  const applied = { x: 0, y: 0, moment: input.distribution === "rigid" ? input.accidentalMoment : 0 };
  if (input.stated) applied[input.stated.dir] += input.stated.force;
  for (const p of input.points) {
    applied[p.dir] += p.force;
    applied.moment += moment0(p.dir, p.force, p.position, p.dir === "x" ? whole.cy : whole.cx);
  }
  let rigidity: StoryCaseResult["rigidity"] = null;

  if (input.distribution === "flexible") {
    if (input.accidentalMoment !== 0) findings.push({ code: "torsion-flexible", severity: "info", ids: [input.diaphragmId], message: `Diaphragm ${input.diaphragmId} is flexible: accidental torsion does not apply to it and is not added.` });
    for (const dir of ["x", "y"] as const) {
      const sup = supportsOf(input.lines, dir);
      const uniform = input.stated?.dir === dir ? q : 0;
      const pts = input.points.filter((p) => p.dir === dir);
      if (!sup.length) {
        const total = (input.stated?.dir === dir ? input.stated.force : 0) + pts.reduce((s, p) => s + p.force, 0);
        if (Math.abs(total) > 1e-6) unresolved.push({ dir, force: total, why: `no shear wall line in ${dir} supports diaphragm ${input.diaphragmId}` });
        continue;
      }
      const give = (s: Support, f: number) => {
        const k = s.lines.reduce((t, l) => t + l.stiffness, 0);
        for (const l of s.lines) forces.set(l.id, (forces.get(l.id) ?? 0) + (f * l.stiffness) / k);
      };
      const [lo, hi] = perpRange(input.shape, dir);
      const first = sup[0] as Support;
      const last = sup[sup.length - 1] as Support;
      if (uniform !== 0) {
        const before = bandArea(input.shape, dir, lo - 1, first.position);
        const after = bandArea(input.shape, dir, last.position, hi + 1);
        give(first, uniform * before.area);
        give(last, uniform * after.area);
        // An edge within OUTER_SLACK_MM of its line (the wall's own half-thickness, a rim) is the line's edge, not a cantilever.
        for (const [what, a, s, reach] of [["before", before.area, first, first.position - lo], ["past", after.area, last, hi - last.position]] as const) {
          if (reach > OUTER_SLACK_MM && a > 0.005 * whole.area) findings.push({ code: "diaphragm-cantilever", severity: "warning", ids: [input.diaphragmId, ...s.lines.map((l) => l.id)], message: `Diaphragm ${input.diaphragmId} reaches ${Math.round(a / 92903)} ft² ${what} line ${s.lines.map((l) => l.id).join("/")} in ${dir}: that area's force is given to the line, as a cantilever. The cantilevered diaphragm itself is not checked.` });
        }
        for (let i = 0; i + 1 < sup.length; i++) {
          const a = sup[i] as Support;
          const b = sup[i + 1] as Support;
          const band = bandArea(input.shape, dir, a.position, b.position);
          const f = uniform * band.area;
          const w = (band.at - a.position) / (b.position - a.position);
          give(a, f * (1 - w));
          give(b, f * w);
        }
      }
      for (const p of pts) {
        if (p.position < first.position - OUTER_SLACK_MM || p.position > last.position + OUTER_SLACK_MM) {
          unresolved.push({ dir, force: p.force, why: `${p.from} lands on diaphragm ${input.diaphragmId} beyond its outer line in ${dir}: a cantilevered diaphragm carrying a line above is not handled` });
          continue;
        }
        if (p.position <= first.position) { give(first, p.force); continue; }
        if (p.position >= last.position) { give(last, p.force); continue; }
        const i = sup.findIndex((s, k) => k + 1 < sup.length && p.position >= s.position && p.position <= (sup[k + 1] as Support).position);
        const a = sup[i] as Support;
        const b = sup[i + 1] as Support;
        const w = (p.position - a.position) / (b.position - a.position);
        give(a, p.force * (1 - w));
        give(b, p.force * w);
      }
    }
  } else {
    // Rigid: about the diaphragm's centroid, for conditioning.
    const live = input.lines.filter((l) => l.stiffness > 0);
    const ox = whole.cx;
    const oy = whole.cy;
    let kxx = 0, kyy = 0, kxt = 0, kyt = 0, ktt = 0;
    for (const l of live) {
      if (l.dir === "x") {
        const r = l.position - oy;
        kxx += l.stiffness; kxt += -l.stiffness * r; ktt += l.stiffness * r * r;
      } else {
        const r = l.position - ox;
        kyy += l.stiffness; kyt += l.stiffness * r; ktt += l.stiffness * r * r;
      }
    }
    // Solve for displacement at the stiffness-weighted RMS radius. Otherwise
    // the rotational coefficient (stiffness times mm²) sets the pivot tolerance
    // for translations, so simply enlarging a stable square can reject it.
    const radius = ktt > 0 ? Math.sqrt(ktt / (kxx + kyy)) : 1;
    const tx = kxt / radius, ty = kyt / radius;
    const u = solve3([[kxx, 0, tx], [0, kyy, ty], [tx, ty, ktt / radius / radius]], [applied.x, applied.y, applied.moment / radius]);
    if (!u || live.length < 3) {
      unresolved.push(...(["x", "y"] as const).filter((d) => Math.abs(applied[d]) > 1e-6).map((dir) => ({ dir, force: applied[dir], why: `diaphragm ${input.diaphragmId} is rigid but its lines can't hold it: it needs lines in both directions, not all through one point, to resist torsion` })));
    } else {
      const [ux = 0, uy = 0, rotationAtRadius = 0] = u;
      const th = rotationAtRadius / radius;
      for (const l of live) forces.set(l.id, l.dir === "x" ? l.stiffness * (ux - th * (l.position - oy)) : l.stiffness * (uy + th * (l.position - ox)));
      const sx = live.filter((l) => l.dir === "y").reduce((s, l) => s + l.stiffness, 0);
      const sy = live.filter((l) => l.dir === "x").reduce((s, l) => s + l.stiffness, 0);
      rigidity = {
        x: sx > 0 ? live.filter((l) => l.dir === "y").reduce((s, l) => s + l.stiffness * l.position, 0) / sx : null,
        y: sy > 0 ? live.filter((l) => l.dir === "x").reduce((s, l) => s + l.stiffness * l.position, 0) / sy : null,
      };
    }
  }

  // Each direction's diaphragm as a beam across its lines: the chord force, and the unit shear at each line.
  const spans: DiaphragmSpan[] = [];
  const unitShear = new Map<string, number>();
  const extents = new Map<string, readonly (readonly [number, number])[]>();
  for (const dir of ["x", "y"] as const) {
    const own = input.lines.filter((l) => l.dir === dir);
    for (const l of own) {
      const ext = extentAlong(input.shape, dir, l.position);
      extents.set(l.id, ext);
      const depth = ext.reduce((s, [a, b]) => s + (b - a), 0);
      unitShear.set(l.id, depth > 0 ? Math.abs(forces.get(l.id) ?? 0) / depth : 0);
    }
    const sup = supportsOf(input.lines, dir);
    if (!sup.length) continue;
    const uniform = input.stated?.dir === dir ? q : 0;
    const pts = input.points.filter((p) => p.dir === dir);
    const [lo, hi] = perpRange(input.shape, dir);
    const reactions = sup.map((s) => ({ at: s.position, f: s.lines.reduce((t, l) => t + (forces.get(l.id) ?? 0), 0) }));
    // The moment at s of everything below it: loads in, reactions out.
    const momentAt = (s: number) => {
      const below = uniform !== 0 ? bandArea(input.shape, dir, lo - 1, s) : { area: 0, at: s };
      let m = uniform * below.area * (s - below.at);
      for (const p of pts) if (p.position < s) m += p.force * (s - p.position);
      for (const r of reactions) if (r.at < s) m -= r.f * (s - r.at);
      return m;
    };
    const depthAt = (s: number) => extentAlong(input.shape, dir, s).reduce((t, [a, b]) => t + (b - a), 0);
    // Where the chord force can peak: at a support or a point load (the moment's kinks), either side of a change in
    // the diaphragm's depth (an outline or hole vertex), and where the shear is zero (found by sampling, then refined).
    const kinks = [...sup.map((x) => x.position), ...pts.map((p) => p.position), ...[input.shape.outline, ...input.shape.holes].flatMap((poly) => poly.map((v) => perpOf(dir, v)))];
    const bounds = [lo, ...sup.map((x) => x.position), hi].filter((v, i, a) => i === 0 || v > (a[i - 1] as number) + 1);
    for (let i = 0; i + 1 < bounds.length; i++) {
      const c0 = bounds[i] as number;
      const c1 = bounds[i + 1] as number;
      const inside = (v: number) => Math.min(c1 - STATION_STEP_MM, Math.max(c0 + STATION_STEP_MM, v));
      const stations = new Set<number>([inside(c0), inside(c1)]);
      for (const k of kinks) if (k > c0 - STATION_STEP_MM && k < c1 + STATION_STEP_MM) { stations.add(inside(k - STATION_STEP_MM)); stations.add(inside(k)); stations.add(inside(k + STATION_STEP_MM)); }
      for (let k = 1; k < SLICES; k++) stations.add(c0 + ((c1 - c0) * k) / SLICES);
      let peak = { m: 0, at: c0 };
      let gov = { chord: 0, m: 0, at: c0, depth: 0 };
      const visit = (st: number) => {
        const m = momentAt(st);
        if (Math.abs(m) > Math.abs(peak.m)) peak = { m, at: st };
        const depth = depthAt(st);
        if (depth > 1 && Math.abs(m) / depth > gov.chord) gov = { chord: Math.abs(m) / depth, m, at: st, depth };
      };
      for (const st of stations) visit(st);
      // Refine the sampled peak: the moment between kinks is smooth, so golden-section on the bracket around it.
      const h = (c1 - c0) / SLICES;
      let a = Math.max(c0, peak.at - h);
      let b = Math.min(c1, peak.at + h);
      for (let it = 0; it < 40 && b - a > 0.01; it++) {
        const x1 = b - 0.618034 * (b - a);
        const x2 = a + 0.618034 * (b - a);
        if (Math.abs(momentAt(x1)) >= Math.abs(momentAt(x2))) b = x2;
        else a = x1;
      }
      visit((a + b) / 2);
      if (Math.abs(peak.m) < 1) continue;
      const from = sup.find((x) => Math.abs(x.position - c0) < 1)?.lines.map((l) => l.id).join("/") ?? null;
      const to = sup.find((x) => Math.abs(x.position - c1) < 1)?.lines.map((l) => l.id).join("/") ?? null;
      const depth = gov.chord > 0 ? gov.depth : depthAt(peak.at);
      spans.push({
        dir, from, to, c0, c1,
        moment: Math.abs(gov.chord > 0 ? gov.m : peak.m), at: gov.chord > 0 ? gov.at : peak.at, depth,
        chord: gov.chord > 0 ? gov.chord : Infinity,
        peakMoment: Math.abs(peak.m), peakAt: peak.at,
      });
    }
  }

  const resisted = { x: 0, y: 0, moment: 0 };
  for (const l of input.lines) {
    const f = forces.get(l.id) ?? 0;
    resisted[l.dir] += f;
    resisted.moment += moment0(l.dir, f, l.position, l.dir === "x" ? whole.cy : whole.cx);
  }
  return { lineForces: forces, unitShear, extents, spans, unresolved, applied, resisted, rigidity, findings };
}

/**
 * A collector along a line: the diaphragm hands the line's force in evenly over its extent along it, and the line's
 * segments take it out over their lengths (each by its share). The force in the collector is the difference so far;
 * its greatest magnitude, and where, is the collector's demand. Returns null where the diaphragm crosses the line in
 * more than one piece (a notch or a hole across it): the collector is not worked out.
 */
export function collectorAlong(
  lineForce: number,
  extent: readonly (readonly [number, number])[],
  segments: readonly { readonly t0: number; readonly t1: number; readonly share: number }[],
): { readonly force: number; readonly at: number } | null {
  if (extent.length !== 1) return null;
  const [e0, e1] = extent[0] as readonly [number, number];
  const len = e1 - e0;
  if (len <= 0) return null;
  const stations = [...new Set([e0, e1, ...segments.flatMap((s) => [s.t0, s.t1])])].sort((a, b) => a - b);
  let best = { force: 0, at: e0 };
  for (const t of stations) {
    const into = (lineForce * (Math.min(Math.max(t, e0), e1) - e0)) / len;
    let taken = 0;
    for (const s of segments) {
      const w = s.t1 - s.t0;
      if (w <= 0) continue;
      taken += lineForce * s.share * Math.max(0, Math.min(t, s.t1) - s.t0) / w;
    }
    const f = into - taken;
    if (Math.abs(f) > Math.abs(best.force)) best = { force: f, at: t };
  }
  return { force: Math.abs(best.force), at: best.at };
}
