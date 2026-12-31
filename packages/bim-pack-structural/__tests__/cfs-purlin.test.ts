/**
 * @jest-environment node
 *
 * Z purlins and girts by themselves, with no model. Sections and buckling are compared with a separate program's
 * (docs/review/cfs-verification/z_sections.py) and published tables, lines with statics worked out here, and a lapped
 * line with the four-span example in a CCFSS bulletin. Loads and evidence are synthetic unless said.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkCfsPurlin, leastLapStiffness, type CfsPurlinResult } from "../src/cfs/cfs-purlin";
import { cfsPurlinSchema, lapLimits, throughFastenedFactor, type CfsPurlinInput } from "../src/cfs/cfs-purlin-input";
import { boltShear } from "../src/cfs/cfs-bolts";
import { zeeBending, zeeCrippling, zeeDistortional, zeeEffective, zeeGross, zeeLimit, zeeLocalBending, zeeShear, type CfsZee, type ZeeGross } from "../src/cfs/cfs-zee";

const zee = (o: Partial<CfsZee> = {}): CfsZee => ({ name: "8Z", depthIn: 8, topFlangeIn: 2.75, bottomFlangeIn: 2.75, lipIn: 0.95, lipAngleDeg: 50, thicknessIn: 0.085, radiusIn: 0.1875, source: "Synthetic", ...o });
const gross = (s: CfsZee): ZeeGross => { const g = zeeGross(s); if (typeof g === "string") throw new Error(g); return g; };
const steel = { fyKsi: 55, fuKsi: 70 };
const E = 29_500;

type Loads = CfsPurlinInput["loads"];
const none = { Lr: "Synthetic", S: "Synthetic", W: "Synthetic", Wu: "Synthetic" } as const;
const loads = (o: Partial<Loads> = {}): Loads => { const { notActing: _n, ...rest } = o; return { edition: "2022", deadPsf: 3, selfWeight: "in_dead", notActing: { ...none, ...o.notActing }, source: "Synthetic", ...rest }; };
const PANEL = { basis: "tested", source: "Synthetic panel test", sidewaysPlf: 200, anchorage: "Synthetic eave strut", holdsTwist: true } as const;
const LAP = { leftFt: 2, rightFt: 2, bolt: { type: "A307", diameterIn: 0.5, holes: "slotted_in_lap", washers: "both_sides" }, boltsEachEnd: 2, flangeBolts: 2, nested: true, source: "Synthetic lap detail" } as const;
const FAST = { panelDepthIn: 1.25, panelThicknessIn: 0.0236, panelFyKsi: 80, ribSpacingIn: 12, insulationIn: 0, fastener: "no_12_screw_or_larger", washerIn: 0.5, standoff: false, spacingIn: 12, centered: true, source: "Synthetic roof" } as const;
const line = (o: Partial<CfsPurlinInput> = {}): CfsPurlinInput => ({
  role: "purlin", ...steel, materialSource: "Synthetic steel", method: "ASD", sections: [zee()], spansFt: [20], spacingFt: 5, loadOffWebIn: 0,
  supports: { on: "flange", bearingIn: 4, fastened: true, upLb: 5000, source: "Synthetic clip", heldBy: "Synthetic antiroll clip" },
  loads: loads({ roofLivePsf: 20 }), restraint: { panel: PANEL }, service: [{ name: "live", factors: { Lr: 1 }, spanOver: 180, source: "Synthetic" }], ...o,
});
function solve(o: Partial<CfsPurlinInput> = {}): CfsPurlinResult { const r = checkCfsPurlin(cfsPurlinSchema.parse(line(o))); if ("refused" in r) throw new Error(r.refused); return r; }
const refused = (o: Partial<CfsPurlinInput>): string => { const r = checkCfsPurlin(cfsPurlinSchema.parse(line(o))); return "refused" in r ? r.refused : ""; };
const check = (r: CfsPurlinResult, key: string) => { const c = r.checks.find((x) => x.key === key); if (!c) throw new Error(`no ${key}: ${r.checks.map((x) => x.key).join(", ")}`); return c; };
const open = (r: CfsPurlinResult) => r.checks.filter((c) => c.status === "not_checked" || c.status === "unsupported").map((c) => c.key);

describe("a Z section", () => {
  const other = JSON.parse(readFileSync(join(__dirname, "../../../docs/review/cfs-verification/z-sections.json"), "utf8")) as { sections: Record<string, { dimensions: Omit<CfsZee, "name" | "source">; areaIn2: number; ixIn4: number; iyIn4: number; ixyIn4: number; top: { halfWaveIn: number; ksi: number }[]; bottom: { halfWaveIn: number; ksi: number }[] }> };
  const rows = Object.entries(other.sections);
  it("has the gross properties worked out a second way, seven sizes with equal and unequal flanges", () => {
    expect(rows).toHaveLength(7);
    for (const [name, r] of rows) {
      const g = gross({ ...r.dimensions, name, source: "Same size" });
      for (const [mine, theirs] of [[g.areaIn2, r.areaIn2], [g.ixIn4, r.ixIn4], [g.iyIn4, r.iyIn4], [Math.abs(g.ixyIn4), r.ixyIn4]] as const) expect(Math.abs(mine / theirs - 1)).toBeLessThan(0.0025);
    }
  });
  it("matches a published table for 8 x 2-3/4 x 0.059 and 0.085", () => {
    const thin = zee({ thicknessIn: 0.059, lipIn: 0.91 });
    expect(gross(thin).ixIn4).toBeCloseTo(8.69, 1); expect(gross(thin).iyIn4).toBeCloseTo(1.72, 2); expect(gross(thin).ixIn4 / 4).toBeCloseTo(2.17, 2);
    expect(zeeEffective(thin, 55, "top").sCompressionIn3).toBeCloseTo(1.82, 2);
    expect(gross(zee()).ixIn4 / 12.4).toBeCloseTo(1, 2); expect(gross(zee()).iyIn4 / 2.51).toBeCloseTo(1, 1); expect(zeeEffective(zee(), 55, "top").sCompressionIn3 / 2.84).toBeCloseTo(1, 1);
  });
  it("buckles in distortion at no more than the finite strip program finds, and not under 80% of it", () => {
    for (const [name, r] of rows) for (const flange of ["top", "bottom"] as const) {
      const theirs = r[flange].reduce((a, b) => (b.halfWaveIn > a.halfWaveIn ? b : a)).ksi;
      const ratio = zeeDistortional({ ...r.dimensions, name, source: "Same size" }, flange).fcrdKsi / theirs;
      expect(ratio).toBeLessThan(1.01); expect(ratio).toBeGreaterThan(0.8);
    }
  });
  it("is all there under little stress, and never gains by more", () => {
    const g = gross(zee());
    expect(zeeEffective(zee(), 0.01, "top").ixIn4 / g.ixIn4).toBeCloseTo(1, 2);
    const at = [5, 15, 25, 40, 55].map((f) => zeeEffective(zee(), f, "top").ixIn4);
    at.slice(1).forEach((v, k) => expect(v).toBeLessThanOrEqual((at[k] ?? 0) + 1e-9));
  });
  it("tells its two flanges apart, turned end for end", () => {
    const a = zee({ topFlangeIn: 2.6, bottomFlangeIn: 2.9 });
    const b = zee({ topFlangeIn: 2.9, bottomFlangeIn: 2.6 });
    const strength = (s: CfsZee, f: "top" | "bottom") => { const r = zeeLocalBending(s, steel, f); return r.ok ? r.nominal : NaN; };
    expect(strength(a, "top")).toBeCloseTo(strength(b, "bottom"), 6);
    expect(strength(a, "top")).not.toBeCloseTo(strength(a, "bottom"), 1);
  });
  it("loses strength with the length its flange goes unbraced", () => {
    const at = [null, 24, 60, 120, 240].map((unbracedIn) => { const r = zeeBending(zee(), steel, "top", { unbracedIn, cb: 1 }); return r.ok ? r.nominal : NaN; });
    at.slice(1).forEach((v, k) => expect(v).toBeLessThanOrEqual((at[k] ?? 0) + 1e-9));
    expect(at[4]).toBeLessThan(0.4 * (at[0] ?? 0));
  });
  it("won't take a size outside the rules", () => {
    expect(zeeLimit(zee(), steel)).toBeNull();
    expect(cfsPurlinSchema.safeParse(line({ sections: [zee({ lipAngleDeg: 30 })] })).success).toBe(false);
    expect(zeeLimit(zee({ lipIn: 2.4 }), steel)).toMatch(/lip/i);
    expect(zeeLimit(zee({ lipIn: 0.05 }), steel)).not.toBeNull();
    expect(cfsPurlinSchema.safeParse(line({ sections: [{ ...zee(), depthIn: -1 }] })).success).toBe(false);
  });
});

describe("a simple span", () => {
  it.each([["ASD", 3 + 20], ["LRFD", 1.2 * 3 + 1.6 * 20]] as const)("carries gravity by %s with the moment, shear and reactions of statics", (method, psf) => {
    const r = solve({ method });
    const w = psf * 5;
    expect(r.momentsLbFt.outer).toBeCloseTo((w * 400) / 8, 0);
    expect(r.momentsLbFt.inner).toBeCloseTo(0, 6);
    expect(r.reactions.map((x) => x.mostLb)).toEqual([expect.closeTo(w * 10, 1), expect.closeTo(w * 10, 1)]);
    expect(check(r, "shear_span 1").demand).toBeCloseTo(w * 10, 0);
    // The panel holds the top flange: what is left is distortional and local buckling.
    const strength = zeeBending(zee(), steel, "top", { unbracedIn: null, cb: 1 });
    if (!strength.ok) throw new Error("no strength");
    expect(check(r, "outer_span 1").ratio).toBeCloseTo(((w * 400) / 8) * 0.012 / (method === "ASD" ? strength.nominal / 1.67 : strength.nominal * 0.9), 4);
    expect(open(r)).toEqual([]); expect(r.passes).toBe(true); expect(r.complete).toBe(true);
  });
  it("works the deflection from service loads alone, no less than the whole section's", () => {
    const r = solve();
    const [d] = r.deflections;
    const elastic = (5 * (100 / 12000) * 240 ** 4) / (384 * E * gross(zee()).ixIn4);
    expect(d?.sagIn).toBeGreaterThan(elastic * 0.999); expect(d?.sagIn).toBeLessThan(elastic * 1.15);
    expect(d?.limitIn).toBeCloseTo(240 / 180, 6);
    // Twice the dead load changes the strength checks and not a live load deflection's load.
    expect(solve({ loads: loads({ roofLivePsf: 20, deadPsf: 6 }) }).deflections[0]?.sagIn).toBeCloseTo(d?.sagIn ?? 0, 9);
  });
  it("can be governed by its deflection", () => {
    const r = solve({ service: [{ name: "live", factors: { Lr: 1 }, spanOver: 600, source: "Synthetic" }] });
    const worst = r.checks.reduce((a, b) => ((b.ratio ?? 0) > (a.ratio ?? 0) ? b : a));
    expect(worst.key).toBe("deflection_live"); expect(worst.status).toBe("over"); expect(r.passes).toBe(false);
  });
  it("counts its own weight once, and says it is missing when it isn't added", () => {
    const g = gross(zee()).weightLbPerFt;
    const [a, b] = [solve(), solve({ loads: loads({ roofLivePsf: 20, selfWeight: "added" }) })];
    expect((b.reactions[0]?.mostLb ?? 0) - (a.reactions[0]?.mostLb ?? 0)).toBeCloseTo(g * 10, 1);
  });
  it("turns gravity onto the slope and leaves wind square to it", () => {
    const flat = solve({ loads: loads({ roofLivePsf: 20, windSuctionPsf: 30 }) });
    const steep = solve({ slopeIn12: 6, loads: loads({ roofLivePsf: 20, windSuctionPsf: 30 }) });
    const cos = 12 / Math.hypot(12, 6);
    const at = (r: CfsPurlinResult, c: "D" | "Lr" | "Wu") => r.reactions[0]?.cases[c] ?? NaN;
    expect(at(steep, "D") / at(flat, "D")).toBeCloseTo(cos, 6); expect(at(steep, "Lr") / at(flat, "Lr")).toBeCloseTo(cos * cos, 6); expect(at(steep, "Wu")).toBeCloseTo(at(flat, "Wu"), 6);
    expect(at(flat, "Wu")).toBeCloseTo(-30 * 5 * 10, 3);
  });
});

describe("wind lifting", () => {
  const wind = loads({ roofLivePsf: 20, windSuctionPsf: 40 });
  it.each([["ASD", 0.6 * 3 - 0.6 * 40], ["LRFD", 0.9 * 3 - 40]] as const)("reverses the moment by %s, and the free flange decides", (method, psf) => {
    const r = solve({ method, loads: wind, panelScrews: { elsewhere: "Synthetic" } });
    expect(r.momentsLbFt.inner).toBeCloseTo((-psf * 5 * 400) / 8, 0);
    expect(r.reactions[0]?.leastLb).toBeCloseTo(psf * 5 * 10, 1);
    expect(check(r, "up_0").demand).toBeCloseTo(-psf * 50, 0);
    // 20 ft with nothing on the inner flange is far weaker than the held flange.
    expect(check(r, "inner_span 1").capacity ?? 0).toBeLessThan(0.5 * (check(r, "outer_span 1").capacity ?? 0));
    expect(check(r, "inner_span 1").how).toMatch(/20\.00 ft unbraced/);
  });
  it("uses the through-fastened roof rule only inside its limits", () => {
    const at = { spanFt: 20, continuous: false, lapsDepths: null, unevenSpans: false, supportsHeld: true };
    expect(throughFastenedFactor(FAST, zee(), steel, at)).toMatchObject({ r: 0.65 });
    expect(throughFastenedFactor(FAST, zee(), steel, { ...at, continuous: true })).toMatchObject({ r: 0.7 });
    expect(throughFastenedFactor({ ...FAST, insulationIn: 4 }, zee(), steel, at)).toMatchObject({ r: 0.65 * 0.96 });
    for (const [t, s, a] of [[{ ...FAST, standoff: true }, zee(), at], [FAST, zee({ thicknessIn: 0.03 }), at], [FAST, zee(), { ...at, spanFt: 34 }], [FAST, zee(), { ...at, supportsHeld: false }], [{ ...FAST, spacingIn: 13 }, zee(), at]] as const) expect(throughFastenedFactor(t, s, steel, a)).toHaveProperty("outside");
    const r = solve({ loads: wind, panelScrews: { elsewhere: "Synthetic" }, restraint: { panel: PANEL, throughFastened: FAST } });
    const local = zeeLocalBending(zee(), steel, "bottom");
    expect((check(r, "inner_span 1").capacity ?? 0) * 0.012).toBeCloseTo(((local.ok ? local.nominal : NaN) * 0.65) / 1.67, 2);
    // Outside the rule it falls back to the bare flange, and says why.
    const out = solve({ loads: wind, panelScrews: { elsewhere: "Synthetic" }, restraint: { panel: PANEL, throughFastened: { ...FAST, standoff: true } } });
    expect(check(out, "inner_span 1").how).toMatch(/standoff/); expect(check(out, "inner_span 1").capacity).toBeLessThan(check(r, "inner_span 1").capacity ?? 0);
  });
  it("won't count a roof test outside what was tested", () => {
    const tested = { uplift: 0.6, gravity: 0.9, report: "Synthetic report", depthIn: [8, 10], thicknessIn: [0.06, 0.1], mostSpanFt: 25, conditions: ["Synthetic deck"] } as const;
    const o = { loads: wind, panelScrews: { elsewhere: "Synthetic" } } as const;
    expect(check(solve({ ...o, restraint: { panel: PANEL, tested: { ...tested, depthIn: [8, 10], thicknessIn: [0.06, 0.1], conditions: ["Synthetic deck"] } } }), "inner_span 1").clause).toBe("I6.2.2");
    const past = solve({ ...o, restraint: { panel: PANEL, tested: { ...tested, depthIn: [9, 10], thicknessIn: [0.06, 0.1], conditions: ["Synthetic deck"] } } });
    expect(check(past, "outer_span 1").status).toBe("unsupported"); expect(past.passes).toBe(false);
  });
});

describe("several spans", () => {
  const one = (o: Partial<CfsPurlinInput>) => solve({ joints: "through", loads: loads({ deadPsf: 20 }), service: [{ name: "dead", factors: { D: 1 }, spanOver: 120, source: "Synthetic" }], ...o });
  it("finds a two-span line's moments and reactions by the three-moment equation, equal and unequal", () => {
    for (const [a, b] of [[20, 20], [15, 24]] as const) {
      const r = one({ spansFt: [a, b] });
      const w = 100;
      const Mb = (w * (a ** 3 + b ** 3)) / (8 * (a + b));
      expect(r.momentsLbFt.inner).toBeCloseTo(Mb, 0);
      expect(r.reactions.map((x) => x.mostLb)).toEqual([expect.closeTo(w * a / 2 - Mb / a, 1), expect.closeTo((w * (a + b)) / 2 + Mb / a + Mb / b, 1), expect.closeTo((w * b) / 2 - Mb / b, 1)]);
    }
  });
  it("balances every case's reactions with its load, for strips, points and overhangs", () => {
    const r = one({
      spansFt: [18, 25, 22], leftOverhangFt: 3, restraint: { panel: PANEL, freeEnds: "Synthetic fascia" },
      loads: loads({ deadPsf: 4, snowPsf: 25, windSuctionPsf: 30, strips: [{ case: "S", fromFt: 0, toFt: 11, psf: 15 }], points: [{ case: "D", atFt: 30, loadLb: 250, what: "Synthetic unit" }] }),
    });
    const sum = (c: "D" | "S" | "Wu") => r.reactions.reduce((n, x) => n + (x.cases[c] ?? 0), 0);
    expect(sum("D")).toBeCloseTo(4 * 5 * 68 + 250, 3); expect(sum("S")).toBeCloseTo(25 * 5 * 68 + 15 * 5 * 11, 3); expect(sum("Wu")).toBeCloseTo(-30 * 5 * 68, 3);
    // And their moment about the line's start.
    const about = r.reactions.reduce((n, x) => n + (x.cases.D ?? 0) * x.atFt, 0);
    expect(about).toBeCloseTo((4 * 5 * 68 ** 2) / 2 + 250 * 30, 1);
  });
  it("puts live load on the spans that make each effect worst", () => {
    const live = loads({ deadPsf: 0, roofLivePsf: 20 });
    const r = solve({ joints: "through", spansFt: [20, 20, 20], loads: live, service: [] });
    // Uniform on three equal spans gives 0.080 wL2. The middle span empty gives 0.10125, and two next to each other 0.1167 over a support.
    expect(r.momentsLbFt.outer / (100 * 400)).toBeCloseTo(0.10125, 5); expect(r.momentsLbFt.inner / (100 * 400)).toBeCloseTo(7 / 60, 4);
    expect(r.reactions[0]?.leastLb).toBeCloseTo(-0.05 * 100 * 20, 1);
  });
  it("treats pieces that only meet as simple spans, and the support takes both", () => {
    const r = one({ joints: "meet", spansFt: [20, 20] });
    expect(r.momentsLbFt.inner).toBeCloseTo(0, 6); expect(r.reactions[1]?.mostLb).toBeCloseTo(2000, 1);
  });
  it("counts the shear at both ends of every span", () => {
    // Two spans that only meet, 20 ft and 25 ft: each end takes half of its own span's load, the far side of the middle support too.
    const r = solve({ spansFt: [20, 25], joints: "meet", loads: loads({ deadPsf: 4, selfWeight: "in_dead", roofLivePsf: 16, windSuctionPsf: 18 }) });
    expect(check(r, "shear_span 1").demand).toBeCloseTo(20 * 5 * 20 / 2, 3); expect(check(r, "shear_span 2").demand).toBeCloseTo(20 * 5 * 25 / 2, 3);
    // A load just past the middle support, so the shear that governs span 2 is at its start.
    const near = solve({ spansFt: [20, 25], joints: "meet", loads: loads({ deadPsf: 4, selfWeight: "in_dead", roofLivePsf: 16, windSuctionPsf: 18, points: [{ case: "D", atFt: 22, loadLb: 500, what: "Synthetic" }] }) });
    expect(check(near, "shear_span 2").demand).toBeCloseTo(20 * 5 * 25 / 2 + 500 * 23 / 25, 3);
  });
  it("gives mirrored spans the same strengths, and Cb by hand at the quarter points", () => {
    const bare = { ...LAP };
    for (const restraint of [{}, { panel: PANEL, inflection: { source: "Synthetic" }, bridging: { perSpan: 2, kind: "bridging", eachFlangeLb: 900, basis: "calculated", source: "Synthetic", anchorage: "Synthetic" } }] as const) {
      const r = solve({ spansFt: [25.5, 25, 25.5], joints: bare, sections: [zee({ thicknessIn: 0.06 })], loads: loads({ deadPsf: 4, roofLivePsf: 16, windSuctionPsf: 18 }), panelScrews: { elsewhere: "Synthetic" }, restraint });
      for (const key of ["outer", "inner", "shear"]) expect(check(r, `${key}_span 1`).ratio).toBeCloseTo(check(r, `${key}_span 3`).ratio ?? NaN, 9);
      for (const c of r.checks) expect(Number.isFinite(c.ratio ?? 0)).toBe(true);
    }
    // A simple span under uniform load: 12.5 / (2.5 + 3(0.75) + 4 + 3(0.75)) = 1.136, taken as 1.10 since it is rounded down to a twentieth.
    const free = zeeBending(zee(), steel, "top", { unbracedIn: 240, cb: 1.1 });
    expect((check(solve({ restraint: {} }), "outer_span 1").capacity ?? 0) * 0.012).toBeCloseTo(free.ok ? free.nominal / 1.67 : NaN, 4);
  });
  it("lets the flange change sides over the support, and leaves an overhang's end open", () => {
    const r = one({ spansFt: [20, 20] });
    expect(check(r, "inner_span 1").demand).toBeGreaterThan(check(r, "outer_span 1").demand ?? 0);
    expect(open(one({ spansFt: [20], rightOverhangFt: 4 }))).toContain("free_end");
  });
  it("refuses more than it can work out, and one piece through a change of section", () => {
    expect(refused({ joints: "through", spansFt: Array.from({ length: 9 }, () => 20) })).toMatch(/9 spans/);
    const r = solve({ joints: "through", spansFt: [20, 20], sections: [zee(), zee({ name: "8Zb", thicknessIn: 0.07 })], spanSections: [0, 1] });
    expect(check(r, "joint_2").status).toBe("unsupported"); expect(r.reactions).toEqual([]);
  });
});

describe("a lap", () => {
  const lapped = (o: Partial<CfsPurlinInput> = {}) => solve({ joints: LAP, spansFt: [20, 20], loads: loads({ deadPsf: 20 }), service: [], ...o });
  it("takes the worse of the stiffest and least stiff lap, by the integral of a beam of changing stiffness", () => {
    const r = lapped({ joints: { ...LAP, leftFt: 1, rightFt: 1 } });
    const [w, L, t] = [100, 20, 1];
    const least = leastLapStiffness(24 / 8);
    expect(least).toBeLessThan(1);
    const moment = (k: number) => {
      let [top, bottom] = [0, 0];
      const n = 20_000;
      for (let q = 0; q < n; q++) { const x = ((q + 0.5) * L) / n; const ei = x > L - t ? k : 1; top += ((w * x * (L - x)) / 2) * (x / L) / ei; bottom += (x / L) ** 2 / ei; }
      return top / bottom;
    };
    expect(r.momentsLbFt.inner).toBeCloseTo(moment(2), -1);
    const Mb = moment(least);
    expect(r.momentsLbFt.outer).toBeCloseTo((w * L / 2 - Mb / L) ** 2 / (2 * w), -1);
    expect(moment(2)).toBeGreaterThan(moment(1)); expect(Mb).toBeLessThan(moment(1));
  });
  it("shares its moment so each section, its bolts and its shear balance", () => {
    const r = lapped({ joints: { ...LAP, leftFt: 2.5, rightFt: 2 } });
    const M = r.momentsLbFt.inner;
    expect(check(r, "lap_bending_1_right").demand).toBeCloseTo(M / 2, 0);
    // The section from the left runs 2 ft past the support, and the bolts at its end hold half the moment.
    expect(check(r, "lap_bolt_1_right").demand).toBeCloseTo(M / 2 / 2 / 2, 0); expect(check(r, "lap_bolt_1_left").demand).toBeCloseTo(M / 2 / 2.5 / 2, 0);
    const bolt = boltShear({ ...LAP.bolt, threadsExcluded: false });
    expect(check(r, "lap_bolt_1_right").capacity).toBeCloseTo(((bolt.ok ? bolt.nominal : NaN) * 1000) / 2, 0);
    expect(r.lapWeightLb).toBeCloseTo(4.5 * gross(zee()).weightLbPerFt, 6);
    expect(r.weightLb).toBeCloseTo(44.5 * gross(zee()).weightLbPerFt, 6);
  });
  it("comes near the support, lap end and end span moments of a published four-span example", () => {
    // CCFSS Technical Bulletin, August 1992: 25 ft spans, 175 plf, laps of 2 and 3, 3 and 3, 3 and 2 ft. It takes the lap's two sections as fully stiff.
    const lap = (leftFt: number, rightFt: number) => ({ ...LAP, leftFt, rightFt });
    const ends = zee({ topFlangeIn: 3, bottomFlangeIn: 3, thicknessIn: 0.098 });
    const r = lapped({ sections: [ends, { ...ends, name: "in", thicknessIn: 0.084 }], spanSections: [0, 1, 1, 0], spansFt: [25, 25, 25, 25], joints: [lap(2, 3), lap(3, 3), lap(3, 2)], loads: loads({ deadPsf: 35 }) });
    expect(Math.abs(r.momentsLbFt.inner / 13_100 - 1)).toBeLessThan(0.02);
    expect(Math.abs((check(r, "inner_span 1").demand ?? 0) / 8030 - 1)).toBeLessThan(0.02);
    // Published 7,900. The least stiff lap sends more to the span, which is the safe way round.
    expect(r.momentsLbFt.outer).toBeGreaterThan(7900); expect(r.momentsLbFt.outer).toBeLessThan(1.1 * 7900);
  });
  it("gives no moments or strengths for a lap no test here stands for, and says each reason", () => {
    const wrong = [[{ ...LAP, leftFt: 0.8 }, /1\.5 depths/], [{ ...LAP, nested: false }, /nested/], [{ ...LAP, boltsEachEnd: 1 }, /two web bolts/], [{ ...LAP, flangeBolts: 0 }, /flanges/], [{ ...LAP, leftFt: 15, rightFt: 15 }, null]] as const;
    for (const [joints, words] of wrong) {
      if (!words) continue;
      const r = lapped({ joints });
      const c = check(r, "joint_2");
      expect(c.status).toBe("unsupported"); expect(c.how).toMatch(words); expect(r.passes).toBe(false); expect(r.complete).toBe(false); expect(r.reactions).toEqual([]); expect(r.worst).toBeNull();
    }
    const mixed = lapped({ sections: [zee(), zee({ name: "thin", thicknessIn: 0.06 })], spanSections: [0, 1] });
    expect(check(mixed, "joint_2").how).toMatch(/1\.42 times as thick/);
    expect(lapLimits({ ...LAP, bolt: { ...LAP.bolt, threadsExcluded: false } }, zee(), zee({ depthIn: 9 }), steel).join()).toMatch(/same depth/);
    expect(lapped().checks.some((c) => c.key === "joint_2")).toBe(false);
  });
  it("is never taken as one section twice as strong", () => {
    const local = zeeLocalBending(zee(), steel, "bottom");
    expect((check(lapped(), "lap_bending_1_right").capacity ?? 0) * 0.012).toBeCloseTo((local.ok ? local.nominal : NaN) / 1.67, 2);
  });
});

describe("what governs", () => {
  it("can be the web over a short bearing, and more bearing helps", () => {
    const o = { spansFt: [10, 10], joints: "through", loads: loads({ deadPsf: 90 }), service: [{ name: "dead", factors: { D: 1 }, spanOver: 60, source: "Synthetic" }], sections: [zee({ thicknessIn: 0.06 })] } as const;
    const at = (bearingIn: number) => solve({ ...o, spansFt: [...o.spansFt], sections: [...o.sections], service: [...o.service], supports: { on: "flange", bearingIn, fastened: false, upLb: 5000, source: "Synthetic", heldBy: "Synthetic" } });
    const r = at(2);
    const worst = r.checks.reduce((a, b) => ((b.ratio ?? 0) > (a.ratio ?? 0) ? b : a));
    expect(worst.key).toMatch(/^web/); expect(worst.status).toBe("over");
    const web = zeeCrippling(zee({ thicknessIn: 0.06 }), steel, 2, "interior-one-flange", false);
    expect(check(r, "web_1").demand).toBeCloseTo(1.25 * 450 * 10, 0);
    expect((check(r, "web_1").capacity ?? 0) / 1000).toBeCloseTo(web.ok ? web.nominal / web.safety : NaN, 3);
    expect(check(at(6), "web_1").ratio).toBeLessThan(check(r, "web_1").ratio ?? 0);
  });
  it("can be the connection, at a strength stated for it", () => {
    const r = solve({ supports: { on: "web", downLb: 600, upLb: 300, source: "Synthetic clip test", heldBy: "Synthetic" }, loads: loads({ roofLivePsf: 20, windSuctionPsf: 12 }), panelScrews: { elsewhere: "Synthetic" } });
    const worst = r.checks.reduce((a, b) => ((b.ratio ?? 0) > (a.ratio ?? 0) ? b : a));
    expect(worst.key).toMatch(/^down/); expect(worst.ratio).toBeCloseTo(1150 / 600, 3); expect(r.passes).toBe(false);
    expect(r.checks.some((c) => c.key.startsWith("web_"))).toBe(false);
  });
  it("counts bending and shear together where one section stands alone", () => {
    const r = solve({ joints: "through", spansFt: [20, 20], loads: loads({ deadPsf: 20 }) });
    const [local, web] = [zeeLocalBending(zee(), steel, "bottom"), zeeShear(zee(), steel)];
    if (!local.ok || !web.ok) throw new Error("no strength");
    expect(check(r, "bending_shear_span 1").demand).toBeCloseTo(Math.hypot((5000 * 0.012) / (local.nominal / 1.67), 1.25 / (web.nominal / web.safety)), 3);
  });
});

describe("evidence", () => {
  it("counts no panel, brace or support hold that isn't backed", () => {
    const bare = solve({ restraint: {}, supports: { on: "flange", bearingIn: 4, fastened: true } });
    expect(open(bare)).toEqual(expect.arrayContaining(["support_held", "held"])); expect(bare.passes).toBe(false);
    expect(check(bare, "outer_span 1").capacity ?? 0).toBeLessThan(0.5 * (check(solve(), "outer_span 1").capacity ?? 0));
  });
  it("asks what stops the twist where the load is off the web", () => {
    expect(open(solve({ loadOffWebIn: 0.9, restraint: { panel: { ...PANEL, holdsTwist: false } } }))).toEqual(["twist"]);
    expect(open(solve({ loadOffWebIn: 0.9 }))).toEqual([]);
  });
  it("sizes the force a brace and a panel have to take, by the section's lean and the slope", () => {
    const g = gross(zee());
    const lean = Math.abs(g.ixyIn4) / g.ixIn4;
    expect(check(solve(), "panel_sideways").demand).toBeCloseTo(lean * 115, 0);
    const r = solve({ restraint: { panel: PANEL, bridging: { perSpan: 1, kind: "bridging", eachFlangeLb: 400, basis: "calculated", source: "Synthetic", anchorage: "Synthetic" } } });
    expect(check(r, "bridging").demand).toBeCloseTo((1.5 * 1150 * lean) / 2, 0);
    // A flange turned downslope leans the same way the slope pulls.
    const side = (outerFlange: "upslope" | "downslope") => check(solve({ slopeIn12: 3, outerFlange }), "panel_sideways").demand ?? 0;
    expect(side("downslope")).toBeGreaterThan(side("upslope"));
  });
  it("shortens the free flange with bridging that has a strength", () => {
    const wind = loads({ roofLivePsf: 20, windSuctionPsf: 40 });
    const o = { loads: wind, panelScrews: { elsewhere: "Synthetic" } } as const;
    const held = solve({ ...o, restraint: { panel: PANEL, bridging: { perSpan: 3, kind: "bridging", eachFlangeLb: 1000, basis: "calculated", source: "Synthetic", anchorage: "Synthetic" } } });
    expect(check(held, "inner_span 1").capacity).toBeGreaterThan(2 * (check(solve(o), "inner_span 1").capacity ?? 0));
  });
  it("names a load nobody stated, a connection nobody gave, and screws nobody checked", () => {
    const { notActing: _n, ...l } = loads({ roofLivePsf: 20, windSuctionPsf: 40 });
    const r = solve({ loads: l, supports: { on: "flange", bearingIn: 4, heldBy: "Synthetic" } });
    expect(open(r)).toEqual(expect.arrayContaining(["load_S", "load_W", "up_0", "up_1", "panel_screws"])); expect(open(r)).not.toContain("load_Lr");
  });
});

describe("a girt", () => {
  const girt = (o: Partial<CfsPurlinInput> = {}) => solve({
    role: "girt", supports: { on: "web", downLb: 4000, upLb: 4000, source: "Synthetic clip", heldBy: "Synthetic clip" }, loads: loads({ deadPsf: 2, windPressurePsf: 25, windSuctionPsf: 30 }), panelScrews: { elsewhere: "Synthetic" },
    service: [{ name: "wind", factors: { W: 0.42 }, spanOver: 90, source: "Synthetic" }], ...o,
  });
  it("bends by wind each way, and its cladding's weight runs along the wall", () => {
    const r = girt();
    expect(r.momentsLbFt.outer).toBeCloseTo((0.6 * 25 * 5 * 400) / 8, 0); expect(r.momentsLbFt.inner).toBeCloseTo((0.6 * 30 * 5 * 400) / 8, 0);
    expect(r.reactions[0]?.cases.D ?? 0).toBeCloseTo(0, 6);
    const g = gross(zee());
    expect(r.sidewaysPlf).toBeGreaterThan((Math.abs(g.ixyIn4) / g.ixIn4) * 0.6 * 150);
  });
  it("leaves the weight between braces open with no panel shown to take it", () => {
    const r = girt({ restraint: { bridging: { perSpan: 1, kind: "sag_rod", eachFlangeLb: 2000, basis: "calculated", source: "Synthetic", anchorage: "Synthetic" } } });
    expect(open(r)).toContain("across"); expect(r.passes).toBe(false);
  });
  it("takes no snow, roof load or slope", () => {
    expect(refused({ role: "girt" })).toMatch(/act on a roof/); expect(refused({ role: "girt", slopeIn12: 2, loads: loads({ windPressurePsf: 20 }) })).toMatch(/no slope/);
  });
});
