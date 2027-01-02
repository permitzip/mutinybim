// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { cfsSectionProperties, type CfsSectionProperties } from "./cfs-thin-wall";
import { keptByInputs } from "./cfs-kept";
import {
  CFS_E, distortionalMoment, distortionalOf, edgeStiffened, effectiveWidth, lateralStress, shearMode, solidWebShear, webCripplingForce, webGap,
  type CfsMaterial, type CfsStrength, type DistortionalStress, type FlangeAlone,
} from "./cfs-strength";

/**
 * Strength of one Z-section with stiffened flanges, bent about the axis square
 * to its web. AISI S100-16 (2020) with S2-20, Effective Width Method. Inches,
 * kips and ksi.
 *
 * Properties come from the general section engine and plate buckling from the
 * same functions the C-section uses. What differs is stated here and not
 * borrowed: a lip that slopes, flanges of two widths, point symmetry in
 * lateral-torsional buckling, and web crippling coefficients of its own.
 *
 * Bending about that axis is only the member's true bending where something
 * holds it on that line: a Z's principal axes are turned from its web, so left
 * alone it moves sideways as it sags. cfs-purlin.ts asks what holds it.
 */

const inches = z.number().finite().positive().max(60);
export const cfsZeeSchema = z.strictObject({
  /** The maker's or the trade's name for it: "8ZS2.75x059". It is a name and is not read for sizes. */
  name: z.string().trim().min(2).max(60),
  /** Out to out, as a shop drawing gives them. */
  depthIn: inches.max(24), topFlangeIn: inches, bottomFlangeIn: inches, lipIn: inches,
  /** How far the lip turns from its flange. */
  lipAngleDeg: z.number().finite().min(40).max(90),
  /** Base steel, without its coating. */
  thicknessIn: z.number().finite().positive().max(0.25),
  radiusIn: z.number().finite().nonnegative().max(2),
  /** Where these sizes are printed: catalog, edition and page. */
  source: z.string().trim().min(3).max(300),
});
export type CfsZee = z.output<typeof cfsZeeSchema>;
export type ZeeFlange = "top" | "bottom";
const other = (f: ZeeFlange): ZeeFlange => (f === "top" ? "bottom" : "top");

interface ZeeFlats { readonly t: number; readonly c: number; readonly mid: number; readonly turn: number; readonly web: number; readonly lip: number; readonly top: number; readonly bottom: number }
/** Widths between bends. The lip's bend takes less of the flange than a square one does. */
function flatsOf(s: CfsZee): ZeeFlats {
  const [t, turn] = [s.thicknessIn, (s.lipAngleDeg * Math.PI) / 180];
  const c = s.radiusIn + t;
  const back = c * Math.tan(turn / 2);
  return { t, c, mid: s.radiusIn + t / 2, turn, web: s.depthIn - 2 * c, lip: s.lipIn - back, top: s.topFlangeIn - c - back, bottom: s.bottomFlangeIn - c - back };
}
const flangeFlat = (f: ZeeFlats, which: ZeeFlange) => (which === "top" ? f.top : f.bottom);
export const zeeFlange = (s: CfsZee, which: ZeeFlange): number => (which === "top" ? s.topFlangeIn : s.bottomFlangeIn);
export const equalFlanges = (s: CfsZee): boolean => Math.abs(s.topFlangeIn - s.bottomFlangeIn) < 1e-9;

export interface ZeeGross extends CfsSectionProperties {
  /** From the centroid to the outside of each flange. */
  readonly toTopIn: number; readonly toBottomIn: number;
  readonly sTopIn3: number; readonly sBottomIn3: number;
}
/** By its seven dimensions, so every line, lap and check of one size shares the work. */
const grossOf = keptByInputs((depthIn: number, bottomFlangeIn: number, topFlangeIn: number, lipIn: number, lipAngleDeg: number, thicknessIn: number, radiusIn: number): { readonly gross: ZeeGross | string } => {
  const r = cfsSectionProperties({ kind: "z", webIn: depthIn, flangeIn: bottomFlangeIn, topFlangeIn, lipIn, lipAngleDeg, thicknessIn, radiusIn, source: "a stated Z" });
  if ("refused" in r) return { gross: r.refused };
  const p = r.properties;
  const [down, up] = [p.centroidIn.y, depthIn - p.centroidIn.y];
  return { gross: { ...p, toTopIn: up, toBottomIn: down, sTopIn3: p.ixIn4 / up, sBottomIn3: p.ixIn4 / down } };
});
/** Gross properties, from the general section engine: with real bends. */
export const zeeGross = (s: CfsZee): ZeeGross | string => grossOf(s.depthIn, s.bottomFlangeIn, s.topFlangeIn, s.lipIn, s.lipAngleDeg, s.thicknessIn, s.radiusIn).gross;

/** What the Effective Width Method covers of a Z (Table B4.1-1, Appendix 1 Section 1.3), or why it doesn't cover this one. */
export function zeeLimit(s: CfsZee, m: CfsMaterial): string | null {
  const f = flatsOf(s);
  const { t } = f;
  if (m.fyKsi < 25 || m.fyKsi > 80) return `Fy of ${m.fyKsi} ksi is outside 25 to 80 ksi.`;
  if (m.fuKsi < m.fyKsi) return "Fu is less than Fy.";
  if (Math.min(f.web, f.top, f.bottom, f.lip) <= 0) return "A flat between bends has no width left. Check the sizes, the bend radius and the thickness.";
  if (f.web / t > 200) return `The web's h/t of ${(f.web / t).toFixed(0)} is over 200, which calls for bearing stiffeners.`;
  if (Math.max(f.top, f.bottom) / t > 60) return `The flange's w/t of ${(Math.max(f.top, f.bottom) / t).toFixed(0)} is over 60.`;
  if (f.lip / t > 60) return `The lip's d/t of ${(f.lip / t).toFixed(0)} is over 60.`;
  if (s.radiusIn / t > 10) return `The bend's R/t of ${(s.radiusIn / t).toFixed(1)} is over 10.`;
  if (s.lipIn / Math.min(s.topFlangeIn, s.bottomFlangeIn) > 0.7 || s.lipIn / Math.min(f.top, f.bottom) > 0.8) return "The lip is too deep for its flange.";
  const g = zeeGross(s);
  return typeof g === "string" ? g : null;
}
const no = (reason: string, clause: string, open?: true): CfsStrength => ({ ok: false, reason, clause, ...(open ? { open } : {}) });

export interface ZeeEffective { readonly ixIn4: number; readonly sCompressionIn3: number; readonly sTensionIn3: number; /** From the outside of the compressed flange. */ readonly neutralIn: number }
/** The section with its extreme compressed fiber at `stress`. Zero stress gives the gross section, worked out the same way. */
export function zeeEffective(s: CfsZee, stress: number, compressed: ZeeFlange): ZeeEffective {
  const f = flatsOf(s);
  const { t, c, mid, turn } = f;
  const D = s.depthIn;
  const sine = Math.sin(turn);
  const [near, far] = [flangeFlat(f, compressed), flangeFlat(f, other(compressed))];
  const flange = stress > 0 ? edgeStiffened(near, s.lipIn, f.lip, t, stress, sine) : { flange: near, lipFactor: 1 };
  // The bend between web and flange, a quarter turn, and the one between flange and lip.
  const square = { length: (mid * Math.PI) / 2, y: t / 2 + mid * (1 - 2 / Math.PI), own: mid ** 3 * (Math.PI / 4 - 2 / Math.PI) };
  const sloped = { length: mid * turn, y: t / 2 + mid * (1 - sine / turn), own: mid ** 3 * (turn / 2 + Math.sin(2 * turn) / 4 - sine ** 2 / turn) };
  const lipFrom = t / 2 + mid * (1 - Math.cos(turn));
  let neutral = D / 2;
  let out!: ZeeEffective;
  for (let round = 0; round < 60; round++) {
    const at = (y: number): number => (stress * (neutral - y)) / neutral;
    let lip = f.lip;
    let gap: [number, number] = [0, 0];
    if (stress > 0) {
      const start = at(lipFrom);
      const ratio = Math.max(0, at(lipFrom + f.lip * sine) / start);
      lip = effectiveWidth(f.lip, t, 0.578 / (ratio + 0.34), start) * flange.lipFactor;
      const f1 = at(c);
      gap = webGap(f.web, c, neutral, t, Math.abs(at(D - c) / f1), f1, D / zeeFlange(s, compressed));
    }
    const lost = gap[1] - gap[0];
    /** length, middle from the compressed face, own inertia */
    const lines: readonly (readonly [number, number, number])[] = [
      [flange.flange, t / 2, 0], [far, D - t / 2, 0],
      [square.length, square.y, square.own], [square.length, D - square.y, square.own],
      [sloped.length, sloped.y, sloped.own], [sloped.length, D - sloped.y, sloped.own],
      [lip, lipFrom + (lip * sine) / 2, (lip ** 3 * sine ** 2) / 12], [f.lip, D - lipFrom - (f.lip * sine) / 2, (f.lip ** 3 * sine ** 2) / 12],
      [f.web, D / 2, f.web ** 3 / 12], [-lost, (gap[0] + gap[1]) / 2, -(lost ** 3) / 12],
    ];
    const length = lines.reduce((sum, [l]) => sum + l, 0);
    const next = lines.reduce((sum, [l, y]) => sum + l * y, 0) / length;
    const ix = t * lines.reduce((sum, [l, y, own]) => sum + own + l * (y - next) ** 2, 0);
    out = { ixIn4: ix, sCompressionIn3: ix / next, sTensionIn3: ix / (D - next), neutralIn: next };
    if (Math.abs(next - neutral) < 1e-9) break;
    neutral = next;
  }
  return out;
}

/** The compressed flange with its sloping lip, by itself, square corners: Table 2.3.1.3-1. At 90 degrees it is a C's. */
export function zeeFlangeAlone(s: CfsZee, compressed: ZeeFlange): FlangeAlone {
  const [t, turn] = [s.thicknessIn, (s.lipAngleDeg * Math.PI) / 180];
  const back = (t / 2) * Math.tan(turn / 2);
  const b = zeeFlange(s, compressed) - t / 2 - back;
  const d = s.lipIn - back;
  const [sum, sin, cos] = [b + d, Math.sin(turn), Math.cos(turn)];
  return {
    A: sum * t, J: (sum * t ** 3) / 3,
    Ix: (t * (t ** 2 * b ** 2 + 4 * b * d ** 3 - 4 * b * d ** 3 * cos ** 2 + t ** 2 * b * d + d ** 4 - d ** 4 * cos ** 2)) / (12 * sum),
    Iy: (t * (b ** 4 + 4 * d * b ** 3 + 6 * d ** 2 * b ** 2 * cos + 4 * d ** 3 * b * cos ** 2 + d ** 4 * cos ** 2)) / (12 * sum),
    Ixy: (t * b * d ** 2 * sin * (b + d * cos)) / (4 * sum),
    xo: (b ** 2 - d ** 2 * cos) / (2 * sum), hx: -(b ** 2 + 2 * d * b + d ** 2 * cos) / (2 * sum), yo: (-(d ** 2) * sin) / (2 * sum),
  };
}
export const zeeDistortional = (s: CfsZee, compressed: ZeeFlange, braceIn?: number, kPhi = 0): DistortionalStress =>
  distortionalOf(zeeFlangeAlone(s, compressed), s.depthIn, s.thicknessIn, "bending", braceIn, kPhi);

/** Elastic lateral-torsional buckling stress of a Z with equal flanges, Eq. F2.1.3-2: the simpler of the two S100 allows, which leaves out the section's resistance to twist. */
export function zeeGlobalStress(s: CfsZee, g: ZeeGross, unbracedIn: number, cb: number): number {
  return (cb * Math.PI ** 2 * CFS_E * s.depthIn * (g.iyIn4 / 2)) / (2 * g.sTopIn3 * unbracedIn ** 2);
}

export interface ZeeBendingOptions {
  /** Between points that hold the compressed flange against moving sideways and the section against twisting, or null where it is held all along. */
  readonly unbracedIn: number | null;
  readonly cb?: number;
  /** Rotation the compressed flange's sheathing resists, kip-in per radian per inch, with its own evidence. */
  readonly kPhi?: number;
}
export interface ZeeMoments { readonly globalKsi: number; readonly local: number; readonly distortional: number }
/** The three nominal moments before the least is taken, kip-in. */
export function zeeMoments(s: CfsZee, m: CfsMaterial, compressed: ZeeFlange, o: ZeeBendingOptions): ZeeMoments | { readonly refused: string; readonly clause: string } {
  const limit = zeeLimit(s, m);
  if (limit) return { refused: limit, clause: "B4.1" };
  const g = zeeGross(s) as ZeeGross;
  let fn = m.fyKsi;
  if (o.unbracedIn !== null) {
    if (!equalFlanges(s)) return { refused: "S100 gives lateral-torsional buckling of a Z with two equal flanges (F2.1.3). With unequal ones this is covered only where the compressed flange is held all along.", clause: "F2.1.3" };
    fn = lateralStress(m.fyKsi, zeeGlobalStress(s, g, o.unbracedIn, o.cb ?? 1));
  }
  const e = zeeEffective(s, fn, compressed);
  const my = Math.min(g.sTopIn3, g.sBottomIn3) * m.fyKsi;
  const { fcrdKsi } = zeeDistortional(s, compressed, undefined, o.kPhi ?? 0);
  // F4.1 takes the yield moment and the buckling moment on the same modulus: the compressed flange's.
  const buckle = (compressed === "top" ? g.sTopIn3 : g.sBottomIn3) * fcrdKsi;
  return { globalKsi: fn, local: Math.min(e.sCompressionIn3 * fn, e.sTensionIn3 * m.fyKsi), distortional: distortionalMoment(my, Math.sqrt(my / buckle)) };
}
/** Bending about the axis square to the web: the least of F2.1.3 with F3.1, and F4. */
export function zeeBending(s: CfsZee, m: CfsMaterial, compressed: ZeeFlange, o: ZeeBendingOptions): CfsStrength {
  const r = zeeMoments(s, m, compressed, o);
  if ("refused" in r) return no(r.refused, r.clause);
  const governs = r.distortional < r.local;
  return {
    ok: true, nominal: Math.min(r.local, r.distortional), safety: 1.67, phi: 0.9, clause: governs ? "F4" : o.unbracedIn === null ? "F3.1" : "F2.1.3, F3.1",
    mode: governs ? "distortional buckling" : r.globalKsi < m.fyKsi ? "lateral-torsional buckling with local buckling" : "yielding with local buckling",
    notes: [`Fn ${r.globalKsi.toFixed(2)} ksi, Mnl ${r.local.toFixed(3)} kip-in, Mnd ${r.distortional.toFixed(3)} kip-in`],
  };
}
/** Local strength with nothing else reducing it, which H2 and H3 read and a lap adds up: kip-in. */
export function zeeLocalBending(s: CfsZee, m: CfsMaterial, compressed: ZeeFlange): CfsStrength {
  const r = zeeMoments(s, m, compressed, { unbracedIn: null });
  return "refused" in r ? no(r.refused, r.clause) : { ok: true, nominal: r.local, safety: 1.67, phi: 0.9, clause: "F3.1", mode: "yielding with local buckling", notes: [] };
}

export function zeeShear(s: CfsZee, m: CfsMaterial): CfsStrength {
  const limit = zeeLimit(s, m);
  if (limit) return no(limit, "G2.1");
  const v = solidWebShear(flatsOf(s).web, s.thicknessIn, m.fyKsi);
  return { ok: true, nominal: v.nominal, safety: 1.6, phi: 0.95, clause: "G2.1", mode: shearMode(v.slender), notes: [] };
}

export type ZeeBearing = "end-one-flange" | "interior-one-flange" | "end-two-flange" | "interior-two-flange";
type Crippling = readonly [c: number, cr: number, cn: number, ch: number, safety: number, phi: number, mostRt: number];
/** Table G5-3, a single Z web whose flanges are stiffened: fastened to the support, then not. */
const CRIPPLING: Readonly<Record<"fastened" | "loose", Readonly<Record<ZeeBearing, Crippling>>>> = {
  fastened: { "end-one-flange": [4, 0.14, 0.35, 0.02, 1.75, 0.85, 9], "interior-one-flange": [13, 0.23, 0.14, 0.01, 1.65, 0.9, 5.5], "end-two-flange": [9, 0.05, 0.16, 0.052, 1.75, 0.85, 12], "interior-two-flange": [24, 0.07, 0.07, 0.04, 1.85, 0.8, 12] },
  loose: { "end-one-flange": [5, 0.09, 0.02, 0.001, 1.8, 0.85, 5], "interior-one-flange": [13, 0.23, 0.14, 0.01, 1.65, 0.9, 5], "end-two-flange": [13, 0.32, 0.05, 0.04, 1.65, 0.9, 3], "interior-two-flange": [24, 0.52, 0.15, 0.001, 1.9, 0.8, 3] },
};
/** Web crippling of one Z over a bearing `bearingIn` long, Section G5, kips. */
export function zeeCrippling(s: CfsZee, m: CfsMaterial, bearingIn: number, at: ZeeBearing, fastened: boolean): CfsStrength {
  const limit = zeeLimit(s, m);
  if (limit) return no(limit, "G5");
  const [t, h] = [s.thicknessIn, flatsOf(s).web];
  const [c, cr, cn, ch, safety, phi, most] = CRIPPLING[fastened ? "fastened" : "loose"][at];
  if (s.radiusIn / t > most) return no(`Table G5-3 covers a bend up to R/t ${most} here, and this one is ${(s.radiusIn / t).toFixed(1)}.`, "G5");
  if (bearingIn / t > 210 || bearingIn / h > 2) return no(`Table G5-3 covers a bearing up to 210 thicknesses and twice the web's flat. This one is ${bearingIn} in.`, "G5");
  return {
    ok: true, nominal: webCripplingForce({ t, r: s.radiusIn, h }, m.fyKsi, bearingIn, c, cr, cn, ch), safety, phi, clause: "G5",
    mode: `web crippling, ${at.replaceAll("-", " ")} loading`, notes: [`Table G5-3, flange ${fastened ? "fastened to" : "not fastened to"} its support`],
  };
}

/** A web narrows and shortens a little at each bend, so its flat is what bolts and bearings meet. */
export const zeeWebFlat = (s: CfsZee): number => flatsOf(s).web;

/** Least inertia the section shows under a service moment, kip-in, either way round. */
export function zeeServiceInertia(s: CfsZee, moment: number, compressed: ZeeFlange): number {
  const g = zeeGross(s);
  if (typeof g === "string") return NaN;
  let stress = 0;
  let e = zeeEffective(s, 0, compressed);
  for (let k = 0; k < 40; k++) {
    const next = Math.abs(moment) / e.sCompressionIn3;
    e = zeeEffective(s, next, compressed);
    if (Math.abs(next - stress) < 1e-6) break;
    stress = next;
  }
  return Math.min(e.ixIn4, g.ixIn4);
}
