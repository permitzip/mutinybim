// SPDX-License-Identifier: Apache-2.0
import { loadCombinations, type LoadCombination } from "../wood-member/load-combinations";
import { boltBearing, boltShear, lapHoles } from "./cfs-bolts";
import { availableStrength, CheckList, type CfsCheck } from "./cfs-check";
import { keptByInputs } from "./cfs-kept";
import { CFS_E, screwTension, type CfsMaterial, type CfsStrength } from "./cfs-strength";
import { lapLimits, throughSectionProblem, throughFastenedFactor, type CfsLap, type CfsPurlinCase, type CfsPurlinParsed } from "./cfs-purlin-input";
import { pick, solveBeams, type BeamCase, type BeamResult } from "./plane-frame";
import { zeeBending, zeeCrippling, zeeGross, zeeLimit, zeeLocalBending, zeeServiceInertia, zeeShear, zeeWebFlat, type CfsZee, type ZeeFlange, type ZeeGross } from "./cfs-zee";

/**
 * One line of Z purlins or girts, checked by AISI S100-16 (2020) with S2-20.
 *
 * The line is a beam on rigid supports, bent about the axis square to its web.
 * That is only true of a Z that something holds on that line, so what holds it
 * is asked for and its force is worked out. Roof live load, and half the snow,
 * are placed on every combination of spans.
 *
 * Two Zs in a lap don't act as one solid section, and tests disagree on how
 * stiff the lap is. So the line is solved twice: once with the lap as stiff as
 * both sections together, which puts the most moment over the supports, and
 * once with it under every test found of that kind of hole, which puts the most
 * in the spans. Every check takes the worse. That is still not a lap shown to
 * be this stiff, so a lapped line always leaves its laps open. Inside the lap
 * each section carries its own share and is checked by itself.
 *
 * Loads are positive toward the frames. A moment that compresses the outer
 * flange is positive. Kips and inches inside; lb and ft where a name says so.
 */

/** Lap lengths over depth, and depths in inches, that the bolted Z laps with each kind of hole were tested at. */
const LAPS_TESTED = {
  standard: { by: "Chung and Ho 2004", lengths: [1.2, 6], depths: [5.9, 9.8] },
  slotted_in_lap: { by: "Liu, Xu and Fox 2014", lengths: [2.67, 7.25], depths: [8, 12] },
} as const;
/**
 * The least a lap is taken to stiffen the line, as a share of the lighter
 * section, by its whole length between end bolts over the depth. Standard holes
 * take the lower of the two lines Chung and Ho (2004) fit under their tests, the
 * one for six bolts. Slotted holes slip, and their line is drawn here under all
 * 42 results of Liu, Xu and Fox (2014). Neither is an S100 rule.
 */
export const leastLapStiffness = (lengthOverDepth: number, holes: keyof typeof LAPS_TESTED): number => {
  const round = 0.23 * lengthOverDepth - 0.33;
  return Math.min(1, Math.max(0.1, holes === "standard" ? round : Math.min(round, 0.11 * lengthOverDepth - 0.17)));
};
/** Steps each length between breakpoints is read in: at least this many. */
const STEPS = 12;
const MOST_RUN = 8;
/** Mixes of loaded spans tried for one combination at most: 8 joined spans with wind alone, 5 with live load or snow as well, an overhang counted as a span. */
const MOST_MIXES = 1024;
const CASE_WORDS: Readonly<Record<CfsPurlinCase, string>> = { D: "dead load", Lr: "roof live load", S: "snow", W: "wind pressing", Wu: "wind suction" };

export interface CfsPurlinCheck extends CfsCheck { /** The combination that governs. */ readonly combination?: string }
export interface CfsPurlinReaction { readonly atFt: number; /** Toward the frames, each case unfactored with all of its load on, lb. They add up to the load. */ readonly cases: Readonly<Partial<Record<CfsPurlinCase, number>>>; /** Most and least over every combination and placing. */ readonly mostLb: number; readonly leastLb: number; }
export interface CfsPurlinPiece { readonly section: string; readonly fromFt: number; readonly toFt: number; readonly weightLb: number }
export interface CfsPurlinResult {
  readonly checks: readonly CfsPurlinCheck[];
  readonly passes: boolean;
  readonly complete: boolean;
  readonly worst: number | null;
  readonly reactions: readonly CfsPurlinReaction[];
  /** Largest moments, lb-ft: that compress the outer flange and the inner one. */
  readonly momentsLbFt: { readonly outer: number; readonly inner: number };
  readonly deflections: readonly { readonly name: string; readonly spanFt: number; readonly sagIn: number; readonly limitIn: number }[];
  /** Steel as cut, with each lap's extra length. */
  readonly pieces: readonly CfsPurlinPiece[];
  readonly weightLb: number; readonly lapWeightLb: number;
  readonly combinations: readonly { readonly clause: string; readonly name: string }[];
  /** What the panel or its braces have to take sideways, lb per ft, the most of any combination. */
  readonly sidewaysPlf: number;
  /** What this leans on and doesn't work out. */
  readonly external: readonly string[];
  readonly placings: number;
}

/** Load square to the surface and along it, down the slope, per foot of line. A girt's weight all runs along its wall. */
interface Along { readonly normal: number; readonly down: number }

interface Bay { readonly from: number; readonly to: number; readonly section: number; readonly overhang: boolean }
/** Spans joined into one beam: what "meet" breaks, runs apart. */
interface Run { readonly bays: readonly Bay[]; readonly supports: readonly number[]; /** Support numbers of the whole line. */ readonly at: readonly number[]; readonly laps: ReadonlyMap<number, CfsLap> }

/** A governing value of each check: the worst over every combination, placing and stiffness. */
class Governing {
  private readonly by = new Map<string, { ratio: number; put: (list: CheckList) => void; combination: string }>();
  constructor(readonly combination = { name: "" }) {}
  take(key: string, ratio: number, put: (list: CheckList) => void): void {
    const was = this.by.get(key);
    if (!was || ratio > was.ratio) this.by.set(key, { ratio, put, combination: this.combination.name });
  }
  /**
   * Puts each check on the list. `uneven` holds the same checks with the wind off some spans. Where one is worse and still
   * passes, it is the one shown. Where only it fails, it is shown and left open: nothing here says that it has to be carried.
   */
  into(list: CheckList, uneven: Governing): { readonly said: Map<string, string>; readonly open: string[] } {
    const said = new Map<string, string>();
    const open: string[] = [];
    for (const key of new Set([...this.by.keys(), ...uneven.by.keys()])) {
      const [even, other] = [this.by.get(key), uneven.by.get(key)];
      const worse = other && other.ratio > (even?.ratio ?? 0) * (1 + 1e-9) ? other : undefined;
      const g = worse && (even?.ratio ?? 0) <= 1 ? worse : even;
      if (!g) continue;
      const at = list.checks.length;
      g.put(list);
      said.set(key, [g.combination, g === worse ? "wind off some spans" : ""].filter(Boolean).join(", "));
      if (g !== worse || g.ratio <= 1) continue;
      const c = pick(list.checks, at);
      list.checks[at] = { ...c, status: c.status === "over" ? "not_checked" : c.status, how: `${even ? `At ${even.ratio.toFixed(2)} with the wind on every span` : "None with the wind on every span"}, and not settled with it off some, as here. ${c.how}` };
      open.push(key);
    }
    return { said, open };
  }
}

const listed = <T>(v: T | readonly T[], n: number): readonly T[] | null => (Array.isArray(v) ? (v.length === n ? (v as readonly T[]) : null) : Array.from({ length: n }, () => v as T));

export const checkCfsPurlin = (i: CfsPurlinParsed): CfsPurlinResult | { readonly refused: string } => keptPurlin(i);
const keptPurlin = keptByInputs(purlinOf);

function purlinOf(i: CfsPurlinParsed): CfsPurlinResult | { readonly refused: string } {
  const m: CfsMaterial = { fyKsi: i.fyKsi, fuKsi: i.fuKsi };
  const n = i.spansFt.length;
  const inner = n - 1;
  const which = i.spanSections ?? i.spansFt.map(() => 0);
  if (which.length !== n) return { refused: `There are ${n} spans. State a section for each, or leave spanSections out.` };
  if (which.some((k) => !i.sections[k])) return { refused: "A span names a section that isn't listed." };
  for (const s of i.sections) { const limit = zeeLimit(s, m); if (limit) return { refused: `${s.name}: ${limit}` }; }
  const supportsOf = listed(i.supports, n + 1);
  if (!supportsOf) return { refused: `There are ${n + 1} supports. State each, or one for all.` };
  const joints = listed(i.joints, inner);
  if (!joints) return { refused: `There are ${inner} supports between the ends. State a joint for each, or one for all.` };
  const section = (k: number): CfsZee => pick(i.sections, k);
  const gross = (k: number): ZeeGross => zeeGross(section(k)) as ZeeGross;

  const [left, right] = [(i.leftOverhangFt ?? 0) * 12, (i.rightOverhangFt ?? 0) * 12];
  const marks = i.spansFt.reduce<number[]>((at, l) => [...at, (at[at.length - 1] ?? 0) + l * 12], [left]);
  const end = (marks[n] ?? 0) + right;
  const spans: Bay[] = i.spansFt.map((_, k) => ({ from: pick(marks, k), to: pick(marks, k + 1), section: pick(which, k), overhang: false }));
  const list = new CheckList(i.method);

  // A lap nothing here stands for stops the line: its moments all depend on what the lap carries.
  let invalidPiece = false;
  joints.forEach((j, k) => {
    const problem = throughSectionProblem(j, which, k);
    if (problem) {
      invalidPiece = true;
      list.open(`joint_${k + 2}`, `Joint, support ${k + 2}`, problem, "A1", null, "1", "unsupported");
    }
    if (typeof j !== "object") return;
    const wrong = [...lapLimits(j, section(pick(which, k)), section(pick(which, k + 1)), m)];
    if (j.leftFt * 12 >= (marks[k + 1] ?? 0) - (marks[k] ?? 0) || j.rightFt * 12 >= (marks[k + 2] ?? 0) - (marks[k + 1] ?? 0)) wrong.push("The lap is longer than its span.");
    for (const s of [section(pick(which, k)), section(pick(which, k + 1))]) { const holes = lapHoles(j.bolt, { thicknessIn: s.thicknessIn, fyKsi: m.fyKsi }); if (holes && !wrong.includes(holes)) wrong.push(holes); }
    if (wrong.length) list.open(`joint_${k + 2}`, `Lap, support ${k + 2}`, `${wrong.join(" ")} No tested method here gives this lap's strength or how much moment it passes.`, "H3, J3", null, "1", "unsupported");
  });
  const nothing = { reactions: [], momentsLbFt: { outer: 0, inner: 0 }, deflections: [], combinations: [], sidewaysPlf: 0, external: [], placings: 0 };
  const pieces = invalidPiece ? [] : piecesOf(i, spans, joints, left, right, (k) => gross(k).weightLbPerFt);
  const steel = { pieces, weightLb: pieces.reduce((sum, p) => sum + p.weightLb, 0), lapWeightLb: invalidPiece ? 0 : joints.reduce((sum, j, k) => sum + (typeof j === "object" ? j.leftFt * gross(pick(which, k + 1)).weightLbPerFt + j.rightFt * gross(pick(which, k)).weightLbPerFt : 0), 0) };
  if (list.checks.length) {
    list.open("line", "Everything after the joints", "Moments, reactions and strengths all depend on the joint above, so none is given.", "A1", null, "1", "unsupported");
    return { checks: list.checks, passes: false, complete: false, worst: null, ...nothing, ...steel };
  }

  // Runs: what one beam reaches over.
  const runs: Run[] = [];
  let first = 0;
  for (let k = 0; k < n; k++) {
    if (k < inner && joints[k] !== "meet") continue;
    const bays: Bay[] = spans.slice(first, k + 1);
    if (first === 0 && left) bays.unshift({ from: 0, to: left, section: pick(which, 0), overhang: true });
    if (k === n - 1 && right) bays.push({ from: end - right, to: end, section: pick(which, n - 1), overhang: true });
    const at = Array.from({ length: k - first + 2 }, (_, q) => first + q);
    const laps = new Map(at.flatMap((s) => { const j = joints[s - 1]; return s > first && s <= k && typeof j === "object" ? [[s, j] as const] : []; }));
    runs.push({ bays, supports: at.map((s) => pick(marks, s)), at, laps });
    first = k + 1;
  }
  const long = runs.find((r) => r.supports.length - 1 > MOST_RUN);
  if (long) return { refused: `One beam over ${long.supports.length - 1} spans is over the ${MOST_RUN} worked out here. Every combination of loaded spans is tried, which doubles with each.` };

  // Loads, by case. A roof's are turned onto its slope.
  const slope = Math.atan2(i.slopeIn12, 12);
  const girt = i.role === "girt";
  const [cos, sin] = [Math.cos(slope), Math.sin(slope)];
  const l = i.loads;
  const surface = (c: CfsPurlinCase, psf: number): Along => {
    const plf = psf * i.spacingFt;
    if (c === "W") return { normal: plf, down: 0 };
    if (c === "Wu") return { normal: -plf, down: 0 };
    if (c === "D") return girt ? { normal: 0, down: plf } : { normal: plf * cos, down: plf * sin };
    return { normal: plf * cos * cos, down: plf * cos * sin };
  };
  const psfOf: Readonly<Record<CfsPurlinCase, number | undefined>> = { D: l.deadPsf, Lr: l.roofLivePsf, S: l.snowPsf, W: l.windPressurePsf, Wu: l.windSuctionPsf };
  if (girt && (l.roofLivePsf || l.snowPsf)) return { refused: "A girt takes wind and its wall's weight. Roof live load and snow act on a roof." };
  if (girt && i.slopeIn12) return { refused: "A girt stands in an upright wall, so it has no slope." };
  for (const x of [...l.strips.map((s) => ({ c: s.case, to: s.toFt })), ...l.points.map((p) => ({ c: p.case, to: p.atFt }))]) if (x.to * 12 > end + 1e-6) return { refused: "A load is past the line's end." };
  if (l.strips.some((s) => s.toFt <= s.fromFt)) return { refused: "A load along part of the line ends before it starts." };
  const present = (["D", "Lr", "S", "W", "Wu"] as const).filter((c) => (psfOf[c] ?? 0) > 0 || (c === "D" && l.selfWeight === "added") || l.strips.some((s) => s.case === c) || l.points.some((p) => p.case === c));
  for (const c of (girt ? ["W", "Wu"] : ["Lr", "S", "W", "Wu"]) as readonly ("Lr" | "S" | "W" | "Wu")[]) {
    if (psfOf[c] === undefined && !present.includes(c) && !l.notActing[c]) list.open(`load_${c}`, `Load not stated: ${CASE_WORDS[c]}`, `State it, or say why it doesn't act here (loads.notActing.${c}).`, "A4");
  }
  if (!present.length) return { refused: "There is no load to check." };
  const combos = loadCombinations({ method: i.method, edition: l.edition, present });

  const held = supportsOf.every((s) => s.heldBy);
  if (!held) list.open("support_held", "Supports held sideways", "State what keeps both flanges from moving sideways, and the section from rolling, at each support (heldBy).", "C2.2");
  const restraint = i.restraint;
  const governing = new Governing();
  /** The same with the wind on some spans and not on others, which is kept apart: ASCE 7 has rules like it for live load and snow, and none was found for wind. */
  const partial = new Governing();
  let into = governing;
  const windy = present.some((c) => c === "W" || c === "Wu");
  /** Supports of joined spans too many for every mix of wind and live load. */
  const untried: string[] = [];
  const pulls = Array.from({ length: n + 1 }, () => ({ most: 0, least: 0 }));
  const ends = Array.from({ length: n + 1 }, () => ({ most: 0, least: 0, cases: {} as Partial<Record<CfsPurlinCase, number>> }));
  const peak = { outer: 0, inner: 0 };
  /** The largest moments of the lapped beams, first with the laps at their stiffest and then at their least. */
  const lapPeaks = [{ outer: 0, inner: 0 }, { outer: 0, inner: 0 }];
  const lapLength = (support: number, j: CfsLap): number => ((j.leftFt + j.rightFt) * 12) / section(pick(which, support)).depthIn;
  const leastOf = (support: number, j: CfsLap): number => leastLapStiffness(lapLength(support, j), j.bolt.holes);
  let placings = 0;
  const deflect = new Map<string, { name: string; spanFt: number; sagIn: number; limitIn: number; ratio: number }>();

  // The sideways force of a held Z: its own lean toward its strong axis, less what the slope pulls down.
  const lean = i.outerFlange === "upslope" ? 1 : -1;
  const kick = Math.max(...i.sections.map((_, k) => Math.abs(gross(k).ixyIn4) / gross(k).ixIn4));
  const least = Math.min(...i.sections.map((_, k) => Math.abs(gross(k).ixyIn4) / gross(k).ixIn4));
  const weights = i.sections.map((_, k) => gross(k).weightLbPerFt);
  /** The line's load with `own` for its weight, and with the strips' extra all along or left out. */
  const total = (combo: LoadCombination, own: number, strips: boolean): Along => {
    const add = (of: (c: CfsPurlinCase) => Along) => present.reduce((sum, c) => { const a = of(c); const f = combo.factors[c] ?? 0; return { normal: sum.normal + f * a.normal, down: sum.down + f * a.down }; }, { normal: 0, down: 0 });
    return add((c) => {
      const extra = strips ? Math.max(0, ...l.strips.filter((s) => s.case === c).map((s) => s.psf)) : 0;
      const a = surface(c, (psfOf[c] ?? 0) + extra);
      const w = c === "D" && l.selfWeight === "added" ? own : 0;
      return girt ? { normal: a.normal, down: a.down + w } : { normal: a.normal + w * cos, down: a.down + w * sin };
    });
  };
  const totals = combos.flatMap((combo) => [Math.max(...weights), Math.min(...weights)].flatMap((own) => [true, false].map((strips) => ({ combo, ...total(combo, own, strips) }))));
  const push = (a: Along): number => Math.max(...[kick, least].map((k) => Math.abs(lean * k * a.normal - a.down)));
  const sideways = totals.map((t) => ({ name: t.combo.name, plf: push(t) })).reduce((a, b) => (b.plf > a.plf ? b : a));
  const downhill = Math.max(...totals.map((t) => Math.abs(t.down)));

  for (const run of runs) checkRun(run);

  function checkRun(run: Run): void {
    const [from, to] = [pick(run.bays, 0).from, pick(run.bays, run.bays.length - 1).to];
    const lapEnds = [...run.laps].flatMap(([s, j]) => { const x = pick(marks, s); return [x - j.leftFt * 12, x + j.rightFt * 12]; });
    const lines = restraint.bridging ? run.bays.filter((b) => !b.overhang).flatMap((b) => Array.from({ length: restraint.bridging?.perSpan ?? 0 }, (_, q) => b.from + ((b.to - b.from) * (q + 1)) / ((restraint.bridging?.perSpan ?? 0) + 1))) : [];
    const cuts = l.strips.flatMap((s) => [s.fromFt * 12, s.toFt * 12]).filter((x) => x > from && x < to);
    const breaks = [from, ...run.bays.map((b) => b.to), ...lapEnds, ...lines, ...cuts].sort((a, b) => a - b).filter((x, k, all) => k === 0 || x - pick(all, k - 1) > 1e-3);
    const lapAt = (x: number) => { for (const [s, j] of run.laps) { const c = pick(marks, s); if (x > c - j.leftFt * 12 - 1e-6 && x < c + j.rightFt * 12 + 1e-6) return { support: s, lap: j, center: c }; } return null; };
    const bayAt = (x: number) => run.bays.findIndex((b) => x < b.to - 1e-6) < 0 ? run.bays.length - 1 : run.bays.findIndex((b) => x < b.to - 1e-6);
    const middles = breaks.slice(1).map((b, k) => (b + pick(breaks, k)) / 2);
    /** Both sections in a lap, else the bay's own. */
    const sectionsAt = (x: number): readonly number[] => { const lap = lapAt(x); return lap ? [pick(which, lap.support - 1), pick(which, lap.support)] : [pick(run.bays, bayAt(x)).section]; };
    const own = (x: number) => sectionsAt(x).reduce((sum, k) => sum + gross(k).weightLbPerFt, 0);

    /* One case for each load that is always on, and one for each span of those that may not be. */
    const wOf = (c: CfsPurlinCase, x: number): number => {
      const u = surface(c, psfOf[c] ?? 0).normal + l.strips.filter((s) => s.case === c && x > s.fromFt * 12 && x < s.toFt * 12).reduce((sum, s) => sum + surface(c, s.psf).normal, 0);
      return (u + (c === "D" && l.selfWeight === "added" && !girt ? own(x) * cos : 0)) / 12000;
    };
    const pointsOf = (c: CfsPurlinCase) => l.points.filter((p) => p.case === c && p.atFt * 12 >= from - 1e-6 && p.atFt * 12 <= to + 1e-6 && !(p.atFt * 12 > to - 1e-6 && to < end - 1e-6)).map((p) => ({ at: breaks.find((b) => Math.abs(b - p.atFt * 12) < 0.01) ?? p.atFt * 12, load: p.loadLb / 1000 }));
    const cases: { c: CfsPurlinCase; bay: number | null; load: BeamCase }[] = [];
    for (const c of present) {
      const points = gathered(pointsOf(c));
      const w = middles.map((x) => wOf(c, x));
      if (c === "D") cases.push({ c, bay: null, load: { w, points } });
      else run.bays.forEach((_, k) => cases.push({ c, bay: k, load: { w: w.map((v, q) => (bayAt(pick(middles, q)) === k ? v : 0)), points: points.filter((p) => bayAt(p.at) === k) } }));
    }
    const stiffness = (x: number, most: boolean): number => {
      const lap = lapAt(x);
      const each = sectionsAt(x).map((k) => gross(k).ixIn4);
      if (!lap) return pick(each, 0);
      return most ? each.reduce((sum, v) => sum + v, 0) : Math.min(...each) * leastOf(lap.support, lap.lap);
    };
    const models = (run.laps.size ? [true, false] : [true]).map((most) => solveBeams(breaks, run.supports, cases.map((q) => q.load), middles.map((x) => CFS_E * stiffness(x, most)), STEPS));
    if (models.some((r) => !r)) { list.open("line", "The line's support", "The line can move freely as described.", "C1", null, "1", "unsupported"); return; }

    const read = models as BeamResult[][];
    const stations = pick(pick(read, 0), 0).stations;
    const X = Float64Array.from(stations, (s) => s.x);
    const size = X.length;
    const asArrays = read.map((model) => model.map((r) => ({ m: Float64Array.from(r.stations, (s) => s.moment), v: Float64Array.from(r.stations, (s) => s.shear), y: Float64Array.from(r.stations, (s) => s.sag), r: Float64Array.from(r.reactions) })));

    // The steel's own strengths, each once.
    const strengths = new Map<string, CfsStrength>();
    const once = (key: string, work: () => CfsStrength): CfsStrength => { const had = strengths.get(key); if (had) return had; const made = work(); strengths.set(key, made); return made; };
    const localOf = (k: number, f: ZeeFlange) => once(`local|${k}|${f}`, () => zeeLocalBending(section(k), m, f));
    const shearOf = (k: number) => once(`shear|${k}`, () => zeeShear(section(k), m));
    const able = (s: CfsStrength): number => (s.ok ? availableStrength(s, i.method) : NaN);
    const flangeOf = (moment: number): ZeeFlange => (moment >= 0 ? "top" : "bottom");
    /** A Cb rounded down to a twentieth keeps the strengths few and never raises one. */
    const bendOf = (k: number, f: ZeeFlange, unbraced: number | null, cb: number): CfsStrength => {
      const c = Math.floor(cb * 20 + 1e-9) / 20;
      const u = unbraced === null ? null : Math.ceil(unbraced * 10 - 1e-6) / 10;
      return once(`bend|${k}|${f}|${u}|${u === null ? 1 : c}`, () => zeeBending(section(k), m, f, { unbracedIn: u, cb: c }));
    };

    /* Fixed points that hold the flanges: supports, bridging, free ends (as ends of a length only). */
    const holdPoints = [...new Set([from, to, ...run.supports, ...(restraint.bridging ? lines : [])])].sort((a, b) => a - b);
    const indexAt = (x: number): number => { let [lo, hi] = [0, size - 1]; while (lo < hi) { const mid = (lo + hi) >> 1; if (pick(X, mid) < x - 1e-6) lo = mid + 1; else hi = mid; } return lo; };
    const segments = holdPoints.slice(1).map((b, k) => { const a = pick(holdPoints, k); const bay = bayAt((a + b) / 2); return { a, b, from: indexAt(a), to: indexAt(b), bay, one: pick(run.bays, bay) }; });
    // The first station at a place belongs to the length before it, so start from the last one there.
    for (const s of segments) while (s.from < size - 1 && Math.abs(pick(X, s.from + 1) - s.a) < 1e-6) s.from++;
    const inLap = Uint8Array.from(X, (x) => { const at = lapAt(x); return at && x > at.center - at.lap.leftFt * 12 + 1e-6 && x < at.center + at.lap.rightFt * 12 - 1e-6 ? 1 : 0; });

    const uneven = (bay: number): boolean => { const len = (k: number) => { const b = run.bays[k]; return b && !b.overhang ? b.to - b.from : null; }; const me = len(bay); return me !== null && [len(bay - 1), len(bay + 1)].some((o) => o !== null && Math.abs(o - me) / Math.max(o, me) > 0.2); };
    const factored = (s: CfsStrength, r: number, note: string, clause: string): CfsStrength => (s.ok ? { ...s, nominal: s.nominal * r, clause, mode: "one flange fastened to the panel", notes: [note, `Mnl ${s.nominal.toFixed(1)} kip-in`] } : s);
    const testedAt = (b: Bay): { readonly why: string } | { readonly report: string } => {
      const t = restraint.tested;
      if (!t) return { why: "No test of the roof is stated." };
      const [d, th, span] = [section(b.section).depthIn, section(b.section).thicknessIn, (b.to - b.from) / 12];
      const inside = d >= t.depthIn[0] - 1e-9 && d <= t.depthIn[1] + 1e-9 && th >= t.thicknessIn[0] - 1e-9 && th <= t.thicknessIn[1] + 1e-9 && span <= t.mostSpanFt + 1e-9;
      return inside ? { report: t.report } : { why: `${t.report} was for depths ${t.depthIn.join(" to ")} in, thicknesses ${t.thicknessIn.join(" to ")} in and spans to ${t.mostSpanFt} ft. This one is outside them.` };
    };
    const spansHere = run.bays.filter((b) => !b.overhang).length;
    /** Suction with the inner flange free: S100 I6.2.1, or a test of the roof itself. */
    const suction = run.bays.map((b, k): { readonly r: number; readonly note: string; readonly clause: string } | { readonly why: string } => {
      if (b.overhang) return { why: "S100 I6.2.1 leaves out a length past the last support." };
      const s = section(b.section);
      const span = (b.to - b.from) / 12;
      if (restraint.tested) {
        const t = restraint.tested;
        const fits = testedAt(b);
        if ("why" in fits) return fits;
        return t.uplift === undefined ? { why: `${t.report} gives no factor for uplift.` } : { r: t.uplift, note: `R ${t.uplift} by ${t.report}`, clause: "I6.2.2" };
      }
      if (!restraint.throughFastened) return { why: "Nothing states how the panel is fastened (restraint.throughFastened), so S100 I6.2.1 can't be used." };
      const depths = [...run.laps].filter(([sup]) => sup === pick(run.at, 0) + k - (run.bays[0]?.overhang ? 1 : 0) || sup === pick(run.at, 0) + k + 1 - (run.bays[0]?.overhang ? 1 : 0)).flatMap(([, j]) => [j.leftFt, j.rightFt]).map((ft) => (ft * 12) / s.depthIn);
      const f = throughFastenedFactor(restraint.throughFastened, s, m, { spanFt: span, continuous: spansHere > 1, lapsDepths: depths.length ? Math.min(...depths) : null, unevenSpans: uneven(k), supportsHeld: held });
      return "outside" in f ? { why: `S100 I6.2.1 doesn't cover it: ${f.outside.join("; ")}.` } : { r: f.r, note: f.note, clause: "I6.2.1" };
    });

    const M = new Float64Array(size);
    const V = new Float64Array(size);
    const R = new Float64Array(run.supports.length);
    /** The load each span has at its heaviest place, inward. Under zero, suction wins all along it, as S100 I6.2.1 supposes. */
    const net = new Float64Array(run.bays.length);
    const heaviest = cases.map((q) => run.bays.map((_, k) => Math.max(...q.load.w.filter((_w, z) => bayAt(pick(middles, z)) === k))));
    const name = (k: number) => { const b = pick(run.bays, k); return b.overhang ? (k === 0 ? "left overhang" : "right overhang") : `span ${pick(run.at, 0) + k + 1 - (run.bays[0]?.overhang ? 1 : 0)}`; };
    /** The moment's size at any place, on the parabola through the stations either side of it. */
    const absAt = (x: number): number => {
      const k = indexAt(x);
      const back = pick(X, k) - x;
      if (k === 0 || back < 1e-6) return Math.abs(pick(M, k));
      const [v0, v1] = [pick(V, k - 1), pick(V, k)];
      return Math.abs(pick(M, k) - v1 * back + ((v1 - v0) / (pick(X, k) - pick(X, k - 1))) * (back * back) / 2);
    };
    /** The moment's crest between this station and the next, where the shear passes through zero. Stations alone would miss it by up to 1%. */
    const crest = (q: number): number => {
      const m0 = M[q] ?? NaN, v0 = V[q] ?? NaN;
      if (q + 1 >= size) return m0;
      const v1 = V[q + 1] ?? NaN;
      if (!(v0 * v1 < 0)) return m0;
      const h = pick(X, q + 1) - pick(X, q);
      return h > 1e-6 ? m0 + (v0 * v0 * h) / (2 * (v0 - v1)) : m0;
    };

    const noted = (s: CfsStrength, ...notes: readonly string[]): CfsStrength => (s.ok ? { ...s, notes: [...s.notes, ...notes] } : s);
    const bending = (moment: number, s: CfsStrength, key: string, label: string) => into.take(key, s.ok ? Math.abs(moment) / able(s) : Infinity, (out) => out.strength(key, label, "lbf.ft", Math.abs(moment), s));

    const evaluate = (): void => {
      for (const seg of segments) {
        const { bay, one } = seg;
        const away = pick(net, bay) < 0;
        const k = one.section;
        const word = name(bay);
        let [outerMost, innerMost] = [0, 0];
        let whole = 0;
        for (let q = seg.from; q <= seg.to; q++) {
          const v = q < seg.to ? crest(q) : pick(M, q);
          if (Math.abs(v) > whole) whole = Math.abs(v);
          if (inLap[q]) continue;
          if (v > outerMost) outerMost = v; else if (-v > innerMost) innerMost = -v;
        }
        const cbOf = (a: number, b: number, big: number): number => {
          if (one.overhang || big === 0) return 1;
          const [qa, qb, qc] = [absAt(a + (b - a) / 4), absAt((a + b) / 2), absAt(a + (3 * (b - a)) / 4)] as const;
          const max = Math.max(big, qa, qb, qc);
          return (12.5 * max) / (2.5 * max + 3 * qa + 4 * qb + 3 * qc);
        };
        /** How far the compressed flange goes unbraced where the moment is this way round. With the stated method, sign changes and laps count. */
        const stretch = (sign: 1 | -1): readonly { readonly a: number; readonly b: number; readonly big: number }[] => {
          if (!restraint.inflection || one.overhang) return [{ a: seg.a, b: seg.b, big: whole }];
          const out: { a: number; b: number; big: number }[] = [];
          let open: { a: number; b: number; big: number } | null = null;
          for (let q = seg.from; q <= seg.to; q++) {
            const v = (q < seg.to ? crest(q) : pick(M, q)) * sign;
            if (v > 0 && !inLap[q]) { if (!open) out.push(open = { a: pick(X, Math.max(seg.from, q - 1)), b: pick(X, q), big: v }); open.b = pick(X, Math.min(seg.to, q + 1)); open.big = Math.max(open.big, v); } else open = null;
          }
          return out;
        };
        /** Where a length ends at a change of sign or a lap and not at something that holds the flange, whose word that is. */
        const braceNote = (s: { readonly a: number; readonly b: number }): readonly string[] => (restraint.inflection && (s.a > seg.a + 1e-6 || s.b < seg.b - 1e-6) ? [`ended where the moment changes sign or at a lap, on ${restraint.inflection.source}, not an S100 rule`] : []);
        if (outerMost > 1e-9) {
          const tested = restraint.tested?.gravity !== undefined ? testedAt(pick(run.bays, bay)) : null;
          if (tested && "why" in tested) bending(outerMost, { ok: false, clause: "I6.2.2", reason: tested.why }, `outer_${word}`, `Bending that compresses the outer flange, ${word}`);
          else if (tested && restraint.tested?.gravity !== undefined) bending(outerMost, factored(localOf(k, "top"), restraint.tested.gravity, `R ${restraint.tested.gravity} by ${restraint.tested.report}`, "I6.2.2"), `outer_${word}`, `Bending that compresses the outer flange, ${word}`);
          else if (restraint.panel) bending(outerMost, noted(bendOf(k, "top", null, 1), `flange held all along by the panel, on ${restraint.panel.source}`), `outer_${word}`, `Bending that compresses the outer flange, ${word}`);
          else for (const s of stretch(1)) bending(s.big > outerMost ? outerMost : s.big, noted(bendOf(k, "top", s.b - s.a, cbOf(s.a, s.b, s.big)), ...braceNote(s)), `outer_${word}`, `Bending that compresses the outer flange, ${word}`);
        }
        if (innerMost > 1e-9) {
          const rule = pick(suction, bay);
          const key = `inner_${word}`;
          const label = `Bending that compresses the inner flange, ${word}`;
          const local = localOf(k, "bottom");
          if (away && restraint.panel && !("why" in rule) && local.ok) bending(innerMost, factored(local, rule.r, rule.note, rule.clause), key, label);
          else for (const s of stretch(-1)) {
            const strength = bendOf(k, "bottom", s.b - s.a, cbOf(s.a, s.b, s.big));
            const note = away && restraint.panel && "why" in rule ? [rule.why] : [];
            bending(Math.min(s.big, innerMost), noted(strength, `${((s.b - s.a) / 12).toFixed(2)} ft unbraced`, ...braceNote(s), ...note), key, label);
          }
        }
        // Shear, and shear with bending, wherever one section stands alone.
        const va = able(shearOf(k));
        const [ma, mb] = [able(localOf(k, "top")), able(localOf(k, "bottom"))];
        let [shear, both] = [0, 0];
        for (let q = seg.from; q <= seg.to; q++) {
          if (inLap[q]) continue;
          const mq = M[q] ?? NaN, vq = Math.abs(V[q] ?? NaN);
          if (vq > shear) shear = vq;
          const h = Math.hypot(mq / (mq >= 0 ? ma : mb), vq / va);
          if (h > both) both = h;
        }
        into.take(`shear_${word}`, shear / va, (out) => out.strength(`shear_${word}`, `Shear, ${word}`, "lbf", shear, shearOf(k)));
        into.take(`bending_shear_${word}`, both, (out) => out.sum(`bending_shear_${word}`, `Bending with shear, ${word}`, both, 1, "H2", "the worst place where one section stands alone, a lap's end among them"));
      }
      run.supports.forEach((x, q) => {
        const no = pick(run.at, q);
        const label = `support ${no + 1}`;
        const support = pick(supportsOf ?? [], no);
        const lap = run.laps.get(no);
        const here = pick(M, indexAt(x));
        const P = pick(R, q);
        const [before, after] = [pick(which, Math.max(0, no - 1)), pick(which, Math.min(n - 1, no))];
        const outer = (q === 0 && !(no === 0 && left)) || (q === run.supports.length - 1 && !(no === n && right));
        const f = flangeOf(here);
        if (lap) lapChecks(lap, no, x, here, before, after, label);
        if (P > 1e-9 && support.on === "flange" && support.bearingIn !== undefined) {
          const each = lap ? [before, after] : [q === 0 ? after : before];
          const N = support.bearingIn;
          const past = q === 0 ? x - from : to - x;
          const at = outer || past < 1.5 * zeeWebFlat(section(pick(each, 0))) ? "end-one-flange" : "interior-one-flange";
          const webs = each.map((k) => once(`web|${k}|${N}|${at}|${support.fastened}`, () => zeeCrippling(section(k), m, N, at, support.fastened)));
          const bad = webs.find((w) => !w.ok);
          const [w0] = webs;
          if (bad || !w0?.ok) { into.take(`web_${no}`, Infinity, (out) => out.strength(`web_${no}`, `Reaction on the web, ${label}`, "lbf", P, bad ?? pick(webs, 0))); return; }
          const nominal = webs.reduce((sum, w) => sum + (w.ok ? w.nominal : 0), 0);
          const web: CfsStrength = { ...w0, nominal, notes: [...w0.notes, ...(lap ? ["both webs in the lap"] : [])] };
          into.take(`web_${no}`, P / able(web), (out) => out.strength(`web_${no}`, `Reaction on the web, ${label}`, "lbf", P, web));
          const locals = each.map((k) => localOf(k, f));
          if (Math.abs(here) < 1e-6 || locals.some((s) => !s.ok)) return;
          const strong = locals.reduce((sum, s) => sum + (s.ok ? s.nominal : 0), 0);
          const nested = lap !== undefined && N / Math.min(...each.map((k) => section(k).thicknessIn)) <= 140;
          const [share, limit] = nested ? [0.86, 1.65] : [0.91, 1.33];
          const sum = (share * P) / nominal + Math.abs(here) / strong;
          const cap = i.method === "ASD" ? limit / 1.7 : limit * 0.9;
          into.take(`web_bending_${no}`, sum / cap, (out) => out.sum(`web_bending_${no}`, `Bending with web crippling, ${label}`, sum, cap, "H3", nested ? "two nested Zs, H3(c)" : "one web, H3(a)"));
        }
      });
    };

    /** Two sections share the moment over the support by their stiffness. Each one's far end is held by the bolts there, so statics gives the bolts their force and each web its shear. */
    function lapChecks(lap: CfsLap, no: number, x: number, here: number, before: number, after: number, label: string): void {
      const [ib, ia] = [gross(before).ixIn4, gross(after).ixIn4];
      const parts = [
        // The left span's section runs on to the lap's right end, and the right span's to its left end.
        { k: before, share: ib / (ib + ia), tail: lap.rightFt * 12, side: "right" as const },
        { k: after, share: ia / (ib + ia), tail: lap.leftFt * 12, side: "left" as const },
      ];
      const near = indexAt(x);
      const [vl, vr] = [Math.abs(pick(V, near)), Math.abs(pick(V, Math.min(size - 1, near + 1)))];
      const f = flangeOf(here);
      for (const [n0, p] of parts.entries()) {
        const mine = Math.abs(here) * p.share;
        const pull = mine / p.tail;
        const other = pick(parts, 1 - n0);
        // On its own side a section carries the line's shear and what the other one's tail gives back.
        const theirs = (Math.abs(here) * other.share) / other.tail;
        const line = p.side === "right" ? vl : vr;
        const shear = Math.max(pull, line, Math.abs(line - theirs));
        const word = section(p.k).name;
        const [local, web] = [localOf(p.k, f), shearOf(p.k)];
        const key = `${no}_${p.side}`;
        into.take(`lap_bending_${key}`, mine / able(local), (out) => out.strength(`lap_bending_${key}`, `Bending in the lap, ${label}, ${word} from the ${p.side === "right" ? "left" : "right"}`, "lbf.ft", mine, local.ok ? { ...local, notes: [`${Math.round(p.share * 100)}% of the moment, by stiffness`] } : local));
        const h = Math.hypot(mine / able(local), shear / able(web));
        into.take(`lap_shear_${key}`, h, (out) => out.sum(`lap_shear_${key}`, `Bending with shear in the lap, ${label}, ${word} from the ${p.side === "right" ? "left" : "right"}`, h, 1, "H2", `one section by itself, ${Math.round(shear * 1000)} lb of shear`));
        const per = pull / lap.boltsEachEnd;
        into.take(`lap_bolt_${key}`, per / able(boltShear(lap.bolt)), (out) => out.strength(`lap_bolt_${key}`, `Bolt shear at the lap's ${p.side} end, ${label}`, "lbf", per, boltShear(lap.bolt)));
        const bears = boltBearing(lap.bolt, { thicknessIn: Math.min(section(before).thicknessIn, section(after).thicknessIn), fuKsi: m.fuKsi });
        into.take(`lap_bearing_${key}`, bears.ok ? per / able(bears) : Infinity, (out) => out.strength(`lap_bearing_${key}`, `Bolt bearing at the lap's ${p.side} end, ${label}`, "lbf", per, bears));
      }
    }

    /** The most and least at each support: with the wind on every span, and with it anywhere. */
    const reach = [0, 1].map(() => ({ most: new Float64Array(run.supports.length).fill(-Infinity), least: new Float64Array(run.supports.length).fill(Infinity) }));
    const all = 2 ** run.bays.length - 1;
    const isWind = (c: CfsPurlinCase) => c === "W" || c === "Wu";
    /** Every mix of spans with and without wind, by every mix for live load and snow. Past MOST_MIXES of them the wind stays on every span. */
    const mixes = (windOn: boolean, liveOn: boolean): readonly { readonly live: number; readonly wind: number }[] => {
      const lives = liveOn ? all + 1 : 1;
      const tried = windOn && run.bays.length > 1 && lives * (all + 1) <= MOST_MIXES;
      if (windOn && run.bays.length > 1 && !tried) { const name = `supports ${pick(run.at, 0) + 1} to ${pick(run.at, run.at.length - 1) + 1}`; if (!untried.includes(name)) untried.push(name); }
      return Array.from({ length: lives }, (_, live) => (tried ? Array.from({ length: all + 1 }, (_w, wind) => ({ live, wind })) : [{ live, wind: all }])).flat();
    };
    /** How much of a case is on with one mix. ASCE 7 7.5 leaves half of the snow on the spans that don't have it all. */
    const share = (q: { readonly c: CfsPurlinCase; readonly bay: number | null }, mix: { readonly live: number; readonly wind: number }): number =>
      q.bay === null || ((isWind(q.c) ? mix.wind : mix.live) >> q.bay) & 1 ? 1 : q.c === "S" ? 0.5 : 0;
    asArrays.forEach((parts, model) => {
      const mine = run.laps.size ? pick(lapPeaks, model) : null;
      for (const combo of combos) {
        const factor = (c: CfsPurlinCase): number => combo.factors[c] ?? 0;
        governing.combination.name = partial.combination.name = combo.name;
        for (const mix of mixes(!!(factor("W") || factor("Wu")), !!(factor("Lr") || factor("S")))) {
          into = mix.wind === all ? governing : partial;
          M.fill(0); V.fill(0); R.fill(0); net.fill(0);
          cases.forEach((q, k) => {
            const part = factor(q.c) * share(q, mix);
            if (!part) return;
            const p = pick(parts, k);
            pick(heaviest, k).forEach((v, b) => { net[b] = pick(net, b) + part * v; });
            const [pm, pv] = [p.m, p.v];
            for (let z = 0; z < size; z++) { M[z] = (M[z] ?? NaN) + part * (pm[z] ?? NaN); V[z] = (V[z] ?? NaN) + part * (pv[z] ?? NaN); }
            for (let z = 0; z < R.length; z++) R[z] = pick(R, z) + part * pick(p.r, z);
          });
          placings++;
          for (let z = 0; z < size; z++) { const v = crest(z); if (v > peak.outer) peak.outer = v; else if (-v > peak.inner) peak.inner = -v; if (mine) { if (v > mine.outer) mine.outer = v; else if (-v > mine.inner) mine.inner = -v; } }
          for (const r of mix.wind === all ? reach : reach.slice(1)) R.forEach((v, z) => { if (v > pick(r.most, z)) r.most[z] = v; if (v < pick(r.least, z)) r.least[z] = v; });
          evaluate();
        }
      }
      // One case at a time, all of its load on, with the lap at its stiffest: what a support gets handed on.
      if (model === 0) cases.forEach((q, k) => pick(parts, k).r.forEach((v, z) => { const e = pick(ends, pick(run.at, z)); e.cases[q.c] = (e.cases[q.c] ?? 0) + v * 1000; }));
      for (const s of i.service) {
        const y = new Float64Array(size);
        const mo = new Float64Array(size);
        for (const mix of mixes(!!(s.factors.W || s.factors.Wu), !!(s.factors.Lr || s.factors.S))) {
          y.fill(0); mo.fill(0);
          cases.forEach((q, k) => { const part = (s.factors[q.c] ?? 0) * share(q, mix); if (part) { const p = pick(parts, k); for (let z = 0; z < size; z++) { y[z] = (y[z] ?? NaN) + part * (p.y[z] ?? NaN); mo[z] = (mo[z] ?? NaN) + part * (p.m[z] ?? NaN); } } });
          run.bays.forEach((b, k) => {
            let [sag, big] = [0, 0];
            for (let z = 0; z < size; z++) if (pick(X, z) >= b.from - 1e-6 && pick(X, z) <= b.to + 1e-6) { sag = Math.max(sag, Math.abs(pick(y, z))); big = Math.max(big, Math.abs(pick(mo, z))); }
            const spanFt = (b.to - b.from) / 12;
            // The least effective section anywhere in the span serves for all of it, which overstates the movement.
            const grown = gross(b.section).ixIn4 / Math.min(zeeServiceInertia(section(b.section), big, "top"), zeeServiceInertia(section(b.section), big, "bottom"));
            const limitIn = ((b.overhang ? 2 : 1) * (b.to - b.from)) / s.spanOver;
            // Between two stations the curve rises over the higher one by no more than its curvature allows.
            const step = Math.max(...breaks.slice(1).map((x, q) => (x > b.from + 1e-6 && x <= b.to + 1e-6 ? x - pick(breaks, q) : 0))) / STEPS;
            const sagIn = (sag + (step * step * big) / (8 * CFS_E * gross(b.section).ixIn4)) * grown;
            into = mix.wind === all ? governing : partial;
            into.combination.name = "";
            const how = `length over ${s.spanOver}, ${s.source}, ${name(k)}`;
            into.take(`deflection_${s.name}`, sagIn / limitIn, (out) => out.sum(`deflection_${s.name}`, `Deflection, ${s.name}`, sagIn, limitIn, "L2", how, "in"));
            const was = deflect.get(s.name);
            if (!was || sagIn / limitIn > was.ratio) deflect.set(s.name, { name: s.name, spanFt, sagIn, limitIn, ratio: sagIn / limitIn });
          });
        }
      }
    });
    // Where two runs meet, the support takes both.
    [pulls, ends].forEach((to, k) => run.at.forEach((no, z) => { const e = pick(to, no); const r = pick(reach, k); e.most += pick(r.most, z) * 1000; e.least += pick(r.least, z) * 1000; }));
  }

  // What holds the line on its axis, and the force that takes.
  const external: string[] = [];
  const { panel, bridging } = restraint;
  let braced: string | undefined;
  const e = i.loadOffWebIn;
  if (!panel && !bridging) list.open("held", "What holds the line between its supports", "Nothing stated here holds it. A Z left alone moves sideways and turns as it sags, and these strengths are for one held on its axis. State the panel's evidence (restraint.panel) or the bridging's (restraint.bridging).", "C2.2, F2.1.3", null, "1", "unsupported");
  if (panel) {
    list.sum("panel_sideways", "Sideways force in the panel, per foot", sideways.plf, panel.sidewaysPlf, "C2.2.2", `from the Z's lean of Ixy/Ix ${kick.toFixed(3)} and the load down the ${girt ? "wall" : "slope"}. Strength as ${panel.basis} in ${panel.source}`, "lbf");
    external.push(`The panel's anchorage, its stiffness and the force every line adds to it (S100 I6.4.1): ${panel.anchorage}.`, ...panel.conditions.map((x) => `The panel's evidence is for: ${x}.`));
  }
  if (bridging) {
    const spans12 = i.spansFt.map((ft) => (ft * 12) / (bridging.perSpan + 1));
    const reach = Math.max(...spans12) / 12;
    // S100 C2.2.1, with the panel counted for nothing. Loads at a place come through the web, and all of each lands on one line of braces.
    const flanges = totals.map((t) => {
      const at = Math.max(0, ...marks.slice(0, n).flatMap((x, k) => Array.from({ length: bridging.perSpan }, (_, q) => x + pick(spans12, k) * (q + 1)).map((x0) => l.points.filter((p) => Math.abs(p.atFt * 12 - x0) <= pick(spans12, k)).reduce((sum, p) => sum + Math.abs(p.loadLb * (t.combo.factors[p.case] ?? 0)), 0))));
      const [W, D] = [t.normal * reach, t.down * reach];
      const deep = Math.min(...i.sections.map((s) => s.depthIn));
      return { name: t.combo.name, lb: Math.max(...[kick, least].flatMap((k) => [1, -1].map((side) => 1.5 * Math.abs(lean * W * (k / 2) - D / 2 + (side * W * e) / deep) + at * (k / 2)))) };
    }).reduce((a, b) => (b.lb > a.lb ? b : a));
    braced = flanges.name;
    list.sum("bridging", "Force on one brace at one flange", flanges.lb, bridging.eachFlangeLb, "C2.2.1", `braces ${reach.toFixed(2)} ft apart. Strength as ${bridging.basis} in ${bridging.source}`, "lbf");
    external.push(`Where the braces' forces go, and what they add up to over the lines between anchors: ${bridging.anchorage}.`);
    if (!panel && downhill > 0.5) list.open("across", `Load down the ${girt ? "wall" : "slope"} between braces`, `The member carries ${downhill.toFixed(1)} plf across its web from one brace to the next. S100 has no strength used here for a Z bent that way with its other axis. State what panel takes it.`, "H1.2", null, "1", "unsupported");
  }
  if (e > 0 && !panel?.holdsTwist) {
    if (restraint.twist) external.push(`Twist from a load ${e} in off the web: ${restraint.twist}.`);
    else list.open("twist", "Twist from the load's place on the flange", `The load comes on ${e} in from the web, where a Z's shear center is, and turns it. S100 H4 gives no reduction for a Z. Show that the panel's fastening keeps it from twisting (restraint.panel.holdsTwist), or state what does (restraint.twist).`, "C2.2, H4", null, "1", "unsupported");
  }
  if ((left || right) && !restraint.freeEnds) list.open("free_end", "Free end of the overhang", "State what holds the free end against moving sideways and twisting (restraint.freeEnds). S100 gives no buckling length for one that is loose.", "F2", null, "1", "unsupported");

  // Each support's connection.
  ends.forEach((r, no) => {
    const s = pick(supportsOf, no);
    const label = `support ${no + 1}`;
    if (s.on === "flange" && s.bearingIn === undefined && r.most > 0.5) list.open(`web_${no}`, `Reaction on the web, ${label}`, "State how long the flange bears on the support (bearingIn).", "G5", r.most);
    const even = pick(pulls, no);
    if (s.on === "web" && r.most > 0.5) stated(`down_${no}`, `Connection to the web, ${label}`, even.most, r.most, s.downLb, "downLb", s.source);
    if (r.least < -0.5) stated(`up_${no}`, `Pull off the support, ${label}`, -even.least, -r.least, s.upLb, "upLb", s.source);
  });
  function stated(key: string, label: string, even: number, demand: number, strength: number | undefined, field: string, source: string | undefined): void {
    if (strength !== undefined && source) {
      for (const [g, lb] of [[governing, even], [partial, demand]] as const) if (lb > 0.5) { g.combination.name = ""; g.take(key, lb / strength, (out) => out.sum(key, label, lb, strength, "J3, J4", `strength as stated in ${source}`, "lbf")); }
    } else list.open(key, label, `State the connection's strength and where it is given (supports ${field} and source).`, "J3, J4", demand);
  }

  // The panel's own screws, against suction.
  const suck = present.includes("Wu") ? (i.method === "ASD" ? 0.6 : 1) * ((l.windSuctionPsf ?? 0) + Math.max(0, ...l.strips.filter((s) => s.case === "Wu").map((s) => s.psf))) : 0;
  const screws = i.panelScrews;
  if (suck > 0 && screws && "elsewhere" in screws) external.push(`The panel's fastening against suction: ${screws.elsewhere}.`);
  else if (suck > 0 && screws && "diameterIn" in screws) {
    const pull = (suck * i.spacingFt * screws.spacingIn) / 12 / 1000;
    const thin = Math.min(...i.sections.map((s) => s.thicknessIn));
    const by = screwTension({ thicknessIn: screws.panelThicknessIn, fuKsi: screws.panelFuKsi }, { thicknessIn: thin, fuKsi: m.fuKsi }, { diameterIn: screws.diameterIn, headIn: screws.headIn, nominalTensionKip: screws.nominalTensionLb / 1000 });
    const worst = Object.values(by).reduce((a, b) => (!a.ok ? a : !b.ok ? b : b.nominal < a.nominal ? b : a));
    list.strength("panel_screws", "A panel screw, pulled by suction", "lbf", pull, worst);
  } else if (suck > 0) list.open("panel_screws", "The panel's screws, pulled by suction", "State the screws and the panel (panelScrews), or where they are checked (panelScrews.elsewhere).", "J4.4", null, "lbf");

  if (!i.service.length) list.open("deflection", "Deflection", "State a service load and its limit.", "L2", null, "in");
  const laps = joints.flatMap((j, k) => (typeof j === "object" ? [{ j, no: k + 1 }] : []));
  if (laps.length) {
    // Two bounds are not evidence that this lap lies between them, so nothing stated here closes these.
    const lengths = laps.map((x) => lapLength(x.no, x.j));
    const slotted = laps.some((x) => x.j.bolt.holes === "slotted_in_lap");
    const outside = laps.some((x, k) => { const t = LAPS_TESTED[x.j.bolt.holes]; const [d, z] = [section(pick(which, x.no)).depthIn, pick(lengths, k)]; return z < t.lengths[0] - 1e-6 || z > t.lengths[1] + 1e-6 || d < t.depths[0] - 1e-6 || d > t.depths[1] + 1e-6; });
    const least = Math.min(...laps.map((x) => leastOf(x.no, x.j)));
    const lbFt = (kipIn: number) => Math.round((kipIn * 1000) / 12).toLocaleString("en-US");
    const [stiff, soft] = [pick(lapPeaks, 0), pick(lapPeaks, 1)];
    const by = [...new Set(laps.map((x) => LAPS_TESTED[x.j.bolt.holes].by))].join("; ");
    list.open("lap_stiffness", "PROVISIONAL: how stiff the laps are", `Solved with each lap as stiff as both sections and at ${least.toFixed(2)} of one: up to ${lbFt(stiff.inner)} or ${lbFt(soft.inner)} lb-ft pressing the inner flange, ${lbFt(stiff.outer)} or ${lbFt(soft.outer)} the outer. The worse counts. No test shows this lap is between them (${by}${outside ? ", and it is outside the sizes tested" : ""}).`, "C1", null, "1");
    list.open("lap_holes", "Bolt holes at the laps", `Not worked out: bending on the net section at the web and flange bolts, rupture in shear, tension and block shear at the end bolts (J6), effective widths with holes${slotted ? ", and slotted webs. Most tested slotted laps failed just past the lap, under the bending and shear curve used here" : ""}.`, "J6", null, "1");
    external.push(`The laps' own basis: ${[...new Set(laps.map((x) => x.j.source))].join("; ")}.`);
  }
  // A bolt through the section where it bends takes steel out of it. At the end of a simple span there is no moment.
  const bent = Array.from({ length: n + 1 }, (_, no) => no).filter((no) => (no > 0 && no < n ? joints[no - 1] === "through" : no === 0 ? left > 0 : right > 0));
  const bored = bent.filter((no) => { const s = pick(supportsOf, no); return s.holes !== "none" && (s.on === "web" || s.fastened); });
  if (bored.length) list.open("support_holes", `Bolt holes at ${bored.length > 1 ? "supports" : "support"} ${bored.map((no) => no + 1).join(", ")}`, "The section bends here, and its net section, rupture (J6) and effective widths with holes are not worked out. State supports.holes as none if it is welded or clamped.", "J6", null, "1");
  if (bridging && bridging.holes !== "none") list.open("bridging_holes", "Holes for the bridging", "Bending, shear and effective widths of a section with holes for its braces are not worked out. State bridging.holes as none if they are clamped, welded or clipped to it.", "J6", null, "1");
  if (restraint.inflection) external.push(`Assumed: the compressed flange is braced where the moment changes sign, and all along a lap. That is a customary method, not an S100 rule, and nothing here shows it holds: ${restraint.inflection.source}.`);
  if (windy && runs.some((r) => r.bays.length > 1)) external.push(`Wind is put on joined spans at the pressures stated, all of it or none on each${untried.length ? ", but not for the spans left open here" : ", in every mix"}. No ASCE 7 rule was found that asks for this or excuses it. A share between all and none is not tried. A zone with its own pressure goes in loads.strips.`);
  external.push("The frames, walls or beams this line bears on, and the roof or wall as a diaphragm.");

  const rows = new CheckList(i.method);
  const { said, open: unsettled } = governing.into(rows, partial);
  if (unsettled.length || untried.length) {
    const worst = unsettled.flatMap((key) => rows.checks.filter((c) => c.key === key)).reduce<CfsCheck | null>((a, b) => ((b.ratio ?? Infinity) > (a?.ratio ?? 0) ? b : a), null);
    list.open("wind_spans", "INCOMPLETE: wind on some spans and not others", [
      ...(worst ? [`${unsettled.length} check${unsettled.length > 1 ? "s pass" : " passes"} only with the wind on every span. The worst without: ${worst.label}${worst.ratio === null ? "" : ` at ${worst.ratio.toFixed(2)}`}.`] : []),
      ...(untried.length ? [`Not tried from ${untried.join(", ")}: over ${MOST_MIXES.toLocaleString("en-US")} mixes of loaded spans.`] : []),
    ].join(" "), "A4", null, "1");
  }
  list.checks.push(...rows.checks);
  const checks = list.checks.map((c): CfsPurlinCheck => { const by = said.get(c.key) ?? (c.key === "panel_sideways" ? sideways.name : c.key === "bridging" ? braced : undefined); return by ? { ...c, combination: by } : c; });
  return {
    checks, passes: list.passes, complete: list.complete, worst: list.worst,
    reactions: ends.map((r, k) => ({ atFt: pick(marks, k) / 12, cases: r.cases, mostLb: r.most, leastLb: r.least })),
    momentsLbFt: { outer: (peak.outer * 1000) / 12, inner: (peak.inner * 1000) / 12 },
    deflections: [...deflect.values()].map(({ name, spanFt, sagIn, limitIn }) => ({ name, spanFt, sagIn, limitIn })),
    ...steel, combinations: combos.map((c) => ({ clause: c.clause, name: c.name })), sidewaysPlf: sideways.plf, external, placings,
  };
}

/** One load at each place, which is what the solver takes. */
function gathered(points: readonly { readonly at: number; readonly load: number }[]): { at: number; load: number }[] {
  const by = new Map<number, number>();
  for (const p of points) by.set(p.at, (by.get(p.at) ?? 0) + p.load);
  return [...by].map(([at, load]) => ({ at, load }));
}

/** Each length of steel as it is cut: a lapped one runs past its supports, and one that runs through covers all its spans. */
function piecesOf(i: CfsPurlinParsed, spans: readonly Bay[], joints: readonly (CfsLap | "through" | "meet")[], left: number, right: number, plf: (section: number) => number): CfsPurlinPiece[] {
  const out: { section: number; from: number; to: number }[] = [];
  spans.forEach((b, k) => {
    const [before, after] = [joints[k - 1], joints[k]];
    const from = k === 0 ? b.from - left : typeof before === "object" ? b.from - before.leftFt * 12 : b.from;
    const to = k === spans.length - 1 ? b.to + right : typeof after === "object" ? b.to + after.rightFt * 12 : b.to;
    const last = out[out.length - 1];
    if (before === "through" && last) last.to = to; else out.push({ section: b.section, from, to });
  });
  return out.map((p) => ({ section: pick(i.sections, p.section).name, fromFt: p.from / 12, toFt: p.to / 12, weightLb: ((p.to - p.from) / 12) * plf(p.section) }));
}
