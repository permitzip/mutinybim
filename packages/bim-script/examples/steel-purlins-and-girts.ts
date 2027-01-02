// SPDX-License-Identifier: Apache-2.0
/**
 * Z purlins on a roof and Z girts on a wall, checked to AISI S100-16.
 *
 * 1. structural.steelPurlins lays level lines on each roof plane, or lines along
 *    a wall, over the frames named under them. Nothing moves a frame: a line
 *    bears only on a named support that it crosses squarely and touches.
 * 2. Each line is checked where its pieces lap, and by which flange is pressed:
 *    gravity presses the top one between frames, wind lifting presses the free
 *    one below. The two sections of a lap are never one section twice as stiff.
 * 3. What holds the steel is stated with its source, or counts for nothing: the
 *    panel, the bridging, the clips at the frames. A lap the published tests
 *    don't stand for stops the line, with the reason. Any other lap is worked
 *    out twice, stiff and loose, and stays PROVISIONAL: no test shows it lies
 *    between the two, and its bolt holes are not worked out. No reason accepts it.
 *    Wind and live load are tried on every mix of joined spans.
 * 4. structural.steelPurlinOptions compares sections, spacings, laps and
 *    bridging by weight, laps counted. What was stated for the lines as they are
 *    holds for another choice only if carries says why. A lapped one is never
 *    recommended, however light.
 *
 * The frames, their columns, the footings and the roof as a diaphragm are not
 * checked here. supportLoads says what each frame gets.
 *
 * Every size, load, strength and source is a SAMPLE.
 *
 * Run it: `npm run example -- steel-purlins-and-girts`.
 */
import { building, defineScript, structural, units, type SteelPurlinInfo, type SteelPurlinsSpec } from "@permitzip/bim-script";

const { ft, in: inch } = units;
const FT = 304.8;
const X0 = 1700;
const Y0 = -60;
type Design = NonNullable<SteelPurlinsSpec["design"]>;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const SLOPE = 1 / 12;
/** The roof's underside at its low edge, and an 8 in purlin measured straight down through it. */
const EAVE_IN = 180;
const PLUMB_IN = 8 * Math.sqrt(1 + SLOPE ** 2);

const zee = (name: string, thicknessIn: number) => ({ name, depthIn: 8, topFlangeIn: 2.75, bottomFlangeIn: 2.75, lipIn: 0.95, lipAngleDeg: 50, thicknessIn, radiusIn: 0.1875, source: "SAMPLE: the roll former's section table" });
const lap = (feet: number) => ({ leftFt: feet, rightFt: feet, bolt: { type: "A307", diameterIn: 0.5, holes: "slotted_in_lap", washers: "both_sides" }, boltsEachEnd: 2, flangeBolts: 2, nested: true, source: "SAMPLE: the purlin maker's lap detail" }) as const;
const panel: NonNullable<NonNullable<Design["restraint"]>["panel"]> = { basis: "tested", source: "SAMPLE: panel test report 7", sidewaysPlf: 150, anchorage: "SAMPLE: the eave strut, calculation 4", holdsTwist: true, conditions: ["26 gauge ribbed panel, screws at 12 in"] };
const restraint: NonNullable<Design["restraint"]> = {
  panel, inflection: { source: "SAMPLE: the project's design basis" }, bridging: { perSpan: 2, kind: "bridging", eachFlangeLb: 500, basis: "calculated", source: "SAMPLE: calculation 5", anchorage: "SAMPLE: the eave strut, calculation 5", holes: "none", plf: 1.2 },
  throughFastened: { panelDepthIn: 1.25, panelThicknessIn: 0.018, panelFyKsi: 80, ribSpacingIn: 12, insulationIn: 0, fastener: "no_12_screw_or_larger", washerIn: 0.5, standoff: false, spacingIn: 12, centered: true, source: "SAMPLE: roof detail 3" },
};
const design: Design = {
  method: "ASD", fyKsi: 55, fuKsi: 70, materialSource: "SAMPLE: ASTM A653 Grade 55", loadOffWebIn: 0.9,
  support: { on: "flange", bearingIn: 5, fastened: true, upLb: 4000, source: "SAMPLE: calculation 6", heldBy: "SAMPLE: antiroll clip at every frame" },
  loads: { edition: "2022", deadPsf: 2, selfWeight: "added", roofLivePsf: 16, windSuctionPsf: 18, notActing: { S: "SAMPLE: no snow at this site", W: "SAMPLE: suction governs at this slope" }, source: "SAMPLE: sheet S-001" },
  restraint, panelScrews: { elsewhere: "SAMPLE: the panel maker's table" }, service: [{ name: "roof live", factors: { Lr: 1 }, spanOver: 150, source: "SAMPLE: design basis" }],
};

const told = (r: SteelPurlinInfo) => ({
  lines: r.lines.length, engineering: r.engineering, steel: `${Math.round(r.weight.totalLb)} lb, ${Math.round(r.weight.lapsLb)} lb of it in laps`,
  governs: r.design.map((d) => { const worst = [...d.checks].sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0))[0]; return `${d.lines.join(", ")}: ${worst?.label ?? "nothing"} at ${(worst?.ratio ?? 0).toFixed(2)}${worst?.combination ? ` under ${worst.combination}` : ""}`; }),
  open: r.unresolved.map((x) => x.slice(0, 260)),
});

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "beam", "column", "component", "determination", "architecture.roof"] },
  parameters: {},
  notes: { publicNote: "Lay Z purlins on a shed roof and Z girts on a wall over the frames named, check them to AISI S100-16 from stated SAMPLE loads and evidence, and compare lighter sections and laps." },
  run(ctx) {
    const has = ctx.model.ofKind("determination").some((d) => "determination" in d && (d.determination as { readonly key?: unknown }).key === "code_of_record.structural.aisi_s100");
    if (!has) ctx.edit({
      type: "record_determination", determinationId: "det-code-structural-aisi_s100-sample", subject: { kind: "model" }, key: "code_of_record.structural.aisi_s100", title: "Structural Code of Record: AISI S100-16 (SAMPLE)", value: "AISI S100-16",
      inputs: [{ key: "instrument", value: "AISI S100" }, { key: "edition", value: "2016" }, { key: "source_reference", value: "SAMPLE record for this example; replace with the project's adoption record" }],
      reasoning: "SAMPLE record so the example runs on a model with none. Not an adoption finding.", decidedBy: "SAMPLE, person not stated", decidedAt: "2026-01-01T00:00:00Z", edition: "2016", confidence: "low",
    } as Parameters<typeof ctx.edit>[0]);

    const level = building.level(ctx, { name: "Purlin Shed", elevation: ft(0) });
    const frames = [0, 25, 50, 75].map((x) => {
      const top = (y: number) => inch(EAVE_IN + SLOPE * y * 12 - PLUMB_IN);
      return building.beam(ctx, { level, from: at(x, 0), to: at(x, 30), section: "W12X26", startOffset: top(0), endOffset: top(30) });
    });
    const roof = building.roof(ctx, { level, points: [at(-0.5, 0), at(75.5, 0), at(75.5, 30), at(-0.5, 30)], form: "shed", slopeRise: SLOPE, slopeDirectionDeg: 90, thickness: inch(1.5), baseOffset: inch(EAVE_IN) });
    const layout = { supports: frames, sections: [zee("8Z2.75x085", 0.085)], spacingMm: 5 * FT, lowEdgeMm: 0.5 * FT, highEdgeMm: 0.5 * FT, joints: lap(2) };

    // A lap shorter than the tests had: no moment, reaction or strength is given for the line.
    const purlins = structural.steelPurlins(ctx, { on: roof, layout: { ...layout, joints: lap(0.75) }, design });
    ctx.report("1. A lap under 1.5 depths each side", told(structural.steelPurlinsOf(ctx, purlins)));

    structural.steelPurlins(ctx, { on: roof, layout, design });
    const read = structural.steelPurlinsOf(ctx, roof);
    ctx.report("2. Lapped 2 ft each side of each inner frame", told(read));
    ctx.report("3. What each frame gets, unfactored, pressing on it", read.supportLoads.map((s) => Object.fromEntries(Object.entries(s.cases).map(([c, v]) => [c, Math.round(v)]))));
    ctx.report("4. Checked elsewhere", read.checkedElsewhere);

    // The same lines with nobody standing behind the panel or the bridging.
    structural.steelPurlins(ctx, { on: roof, layout, design: { ...design, restraint: {} } });
    ctx.report("5. With no evidence that anything holds them", told(structural.steelPurlinsOf(ctx, roof)));
    structural.steelPurlins(ctx, { on: roof, layout, design });

    const search = {
      sections: [zee("8Z2.75x120", 0.12), zee("8Z2.75x105", 0.105), zee("8Z2.75x070", 0.07)], joints: ["meet" as const, lap(3)], stockMm: [30 * FT, 40 * FT],
      carries: { support: "SAMPLE: calculation 6 covers 0.070 in and thicker", panel: "SAMPLE: report 7 covers every section listed" },
    };
    const best = structural.steelPurlinOptions(ctx, roof, search);
    ctx.report("6. Compared by steel weight. The lighter ones that lap are left open, so none of them is recommended", { why: best.why, searched: best.searched.said, checked: best.candidates.map((c) => `${c.label}: ${c.standing}, ${Math.round(c.weight.totalLb)} lb${c.reasons[0] ? `. ${c.reasons[0].slice(0, 160)}` : ""}`) });
    ctx.report("7. The same with nothing carried over", structural.steelPurlinOptions(ctx, roof, { ...search, carries: {} }).why);
    if (best.recommended) structural.useSteelPurlins(ctx, roof, search, { id: best.recommended, basis: best.basis });
    structural.acceptSteelPurlins(ctx, roof);
    ctx.report("8. Accepted", structural.steelPurlinsOf(ctx, roof).acceptance);

    // Girts: wind both ways, and the cladding's weight down the wall.
    const wall = building.wall(ctx, { level, from: at(0, -12), to: at(75, -12), thickness: inch(2), height: ft(14) });
    const columns = [0, 25, 50, 75].map((x) => building.column(ctx, { level, at: { x: ft(X0 + x), y: inch((Y0 - 12) * 12 + 1 + 8 + 6) }, width: inch(8), depth: inch(12), height: ft(16) }));
    structural.steelPurlins(ctx, {
      on: wall, layout: { supports: columns, sections: [zee("8Z2.75x085", 0.085)], spacingMm: 5 * FT, lowEdgeMm: 3 * FT, highEdgeMm: 1 * FT, joints: lap(2) },
      design: { ...design, edges: { low: "SAMPLE: a base angle on the slab" }, loads: { edition: "2022", deadPsf: 2, selfWeight: "added", windPressurePsf: 16, windSuctionPsf: 18, source: "SAMPLE: sheet S-001" }, service: [{ name: "wind", factors: { W: 0.42 }, spanOver: 90, source: "SAMPLE: design basis" }] },
    });
    ctx.report("9. Girts", told(structural.steelPurlinsOf(ctx, wall)));
  },
});
