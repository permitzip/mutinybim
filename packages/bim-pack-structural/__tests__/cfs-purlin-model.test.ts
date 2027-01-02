/**
 * @jest-environment node
 *
 * Z purlins and girts read against a model, built with the script kit: a 76 ft x 30 ft shed roof on four frames and a
 * 60 ft wall on four columns. Loads, sizes, evidence and strengths are synthetic.
 */
import { playCopy, type ModelState } from "@permitzip/bim-kernel";
import { building, structural, type SteelPurlinsSpec } from "@permitzip/bim-script";
import { gravityTransferOf } from "../src";
import { checkCfsPurlin } from "../src/cfs/cfs-purlin";
import { cfsPurlinCutList, purlinInput } from "../src/cfs/cfs-purlin-from-model";
import { cfsPurlinDesignValues } from "../src/cfs/cfs-purlin-settings";
import { pieceLofts, purlinStations, zeePlates } from "../src/cfs/cfs-purlin-layout";
import { CFS_PURLIN_BODY, CFS_PURLIN_PLAN_GRAPHICS, cfsPurlinSheet } from "../src/cfs/cfs-purlin-views";
import { zeeGross } from "../src/cfs/cfs-zee";
import { edit, failure, FT, ft, IN, inch, run } from "./fixtures/steel-deck";
import { codes, DESIGN, frame, GIRT_DESIGN, girtWall, LAP, LIGHT, PLUMB, purlinRoof, read, SIMPLE, ZEE } from "./fixtures/purlins";

const messages = (m: ModelState, id = "ZP") => read(m, id).findings.map((f) => f.message).join("\n");
const info = async (m: ModelState, id: string) => { let out: ReturnType<typeof structural.steelPurlinsOf> | undefined; await run(m, (ctx) => { out = structural.steelPurlinsOf(ctx, id); ctx.report("read", 1); }); if (!out) throw new Error("not read"); return out; };

describe("purlins laid on a roof", () => {
  it("runs level lines up the slope, each bearing on every frame it crosses and lapped over the inner two", async () => {
    const r = read(await purlinRoof());
    expect(r.complete).toBe(true); expect(codes(r)).toEqual(["design-open", "design-open"]);
    expect(r.lines.map((x) => x.key)).toEqual(["f0-P1", "f0-P2", "f0-P3", "f0-P4", "f0-P5", "f0-P6", "f0-P7"]);
    const [x] = r.lines;
    expect(x?.spansMm.map((v) => v / FT)).toEqual([expect.closeTo(25.5, 6), expect.closeTo(25, 6), expect.closeTo(25.5, 6)]);
    expect(x?.supports.map((s) => s.id)).toEqual(["F1", "F2", "F3", "F4"]);
    expect(x?.pieces.map((p) => [p.fromMm / FT, p.toMm / FT])).toEqual([[0, expect.closeTo(27.5, 6)], [expect.closeTo(23.5, 6), expect.closeTo(52.5, 6)], [expect.closeTo(48.5, 6), expect.closeTo(76, 6)]]);
    // Their widths cover the slope once, eave to ridge.
    expect(r.lines.reduce((sum, l) => sum + l.tributaryMm, 0) / FT).toBeCloseTo(30 * Math.sqrt(1 + 1 / 144), 4);
    expect(Math.max(...r.lines.slice(1).map((l, k) => l.upMm - (r.lines[k]?.upMm ?? 0)))).toBeLessThanOrEqual(5 * FT + 1e-6);
  });
  it("draws each line on the roof's underside and its lower flange on the frames", async () => {
    const m = await purlinRoof();
    const el = m.elements.ZP;
    if (!el) throw new Error("no set");
    const parts = CFS_PURLIN_BODY.solids(el, { elements: m.elements } as Parameters<typeof CFS_PURLIN_BODY.solids>[1]) ?? [];
    expect(parts).toHaveLength(21);
    const r = read(m);
    const line = r.lines[2]!;
    for (const [k, p] of line.pieces.entries()) {
      const pts = pieceLofts(line, p, ZEE, "upslope", k === 1).flatMap((f) => [...f.r0, ...f.r1]);
      const roofZ = (y: number) => 150 * IN + y / 12;
      const normal = pts.map((q) => (q.z - roofZ(q.y)) * Math.cos(Math.atan(1 / 12)));
      expect(Math.max(...normal)).toBeCloseTo(0, 2); expect(Math.min(...normal)).toBeCloseTo(-8 * IN, 2);
    }
    const volume = parts.reduce((sum, p) => { if (p.shape.form !== "mesh") return sum; const { positionsMm: v, indices: t } = p.shape; let six = 0; for (let k = 0; k < t.length; k += 3) { const [a, b, c] = [t[k]! * 3, t[k + 1]! * 3, t[k + 2]! * 3]; six += v[a]! * (v[b + 1]! * v[c + 2]! - v[b + 2]! * v[c + 1]!) - v[a + 1]! * (v[b]! * v[c + 2]! - v[b + 2]! * v[c]!) + v[a + 2]! * (v[b]! * v[c + 1]! - v[b + 1]! * v[c]!); } return sum + six / 6; }, 0);
    const g = zeeGross(ZEE);
    // Drawn with square bends: a little more steel than there is, and none of it inside out.
    const steel = typeof g === "string" ? NaN : g.areaIn2 * IN * IN * r.weight.lengthMm;
    expect(volume / steel).toBeGreaterThan(1); expect(volume / steel).toBeLessThan(1.08);
    expect(CFS_PURLIN_PLAN_GRAPHICS.planGraphics(el, { elements: m.elements } as Parameters<typeof CFS_PURLIN_PLAN_GRAPHICS.planGraphics>[1])).toHaveLength(42);
  });
  it("points its outer flange the other way when turned, the same steel", () => {
    const [up, down] = [zeePlates(ZEE, 1), zeePlates(ZEE, -1)];
    up.forEach((ring, k) => ring.forEach((p, q) => { expect(down[k]![q]!.u).toBeCloseTo(-p.u, 9); expect(down[k]![q]!.n).toBeCloseTo(p.n, 9); }));
  });
  it("weighs and cuts what it draws", async () => {
    const r = read(await purlinRoof());
    const g = zeeGross(ZEE);
    const plf = typeof g === "string" ? NaN : g.weightLbPerFt;
    expect(r.weight.steelLb).toBeCloseTo(7 * 84 * plf, 3); expect(r.weight.lapsLb).toBeCloseTo(7 * 8 * plf, 3);
    const cuts = cfsPurlinCutList(r);
    expect(cuts.map((c) => [Math.round(c.lengthMm / FT * 10) / 10, c.count])).toEqual([[29, 7], [27.5, 14]]);
    expect(cuts.reduce((sum, c) => sum + c.weightLb, 0)).toBeCloseTo(r.weight.steelLb, 3);
    expect(purlinStations({ spacingMm: 1000, lowEdgeMm: 100, highEdgeMm: 100 }, 150)).toEqual([]);
  });
  it("checks each distinct line by the one engine, and hands its reactions to the frames with their signs", async () => {
    const r = read(await purlinRoof());
    expect(r.rows.map((x) => x.lines.length)).toEqual([2, 5]);
    // Every number passes, and a lap still leaves the line open.
    for (const x of r.rows) { expect(x.status).toBe("not_checked"); expect(x.why).toMatch(/^PROVISIONAL: how stiff the laps are.*Bolt holes at the laps/); expect(x.result?.worst).toBeLessThan(1); expect(x.result?.checks.filter((c) => c.ratio === null).map((c) => c.key)).toEqual(["lap_stiffness", "lap_holes"]); }
    expect(r.engineering).toBe("open");
    const simple = read(await purlinRoof({ layout: SIMPLE }));
    expect(simple.rows.map((x) => [x.status, x.why])).toEqual(simple.rows.map(() => ["ok", ""])); expect(simple.engineering).toBe("complete"); expect(codes(simple)).toEqual([]);
    const input = purlinInput(r.settings, r.settings.design!, "purlin", r.lines[2]!);
    expect(r.rows[1]?.result).toEqual(checkCfsPurlin(input));
    const total = (c: "D" | "Lr" | "Wu") => r.supportLoads.reduce((sum, s) => sum + (s.cases[c] ?? 0), 0);
    const long = 30 * Math.sqrt(1 + 1 / 144);
    const cos = 1 / Math.sqrt(1 + 1 / 144);
    expect(total("Wu") / (-18 * 76 * long)).toBeCloseTo(1, 4); expect(total("Lr") / (12 * 76 * 30 * cos)).toBeCloseTo(1, 4);
    expect(total("D") / ((2 * 76 * long + r.weight.steelLb) * cos)).toBeCloseTo(1, 4);
    expect(r.supportLoads.map((s) => s.id)).toEqual(["F1", "F2", "F3", "F4"]);
  });
  it("frames only the planes named, both sides of a gable, numbered from the same end", async () => {
    const m = await purlinRoof({ bare: true });
    const gable = await edit(m, (ctx) => {
      building.roof(ctx, { id: "RG", level: "L1", points: [[-0.5, 0], [75.5, 0], [75.5, 60], [-0.5, 60]].map(([x, y]) => ({ x: ft(x!), y: ft(y!) })), form: "gable", slopeRise: 1 / 12, slopeDirectionDeg: 90, thickness: inch(1.5), baseOffset: inch(150) });
      for (const [k, x] of [0, 25, 50, 75].entries()) building.beam(ctx, { id: `B${k + 1}`, level: "L1", from: { x: ft(x), y: ft(60) }, to: { x: ft(x), y: ft(30) }, section: "W12X26", startOffset: inch(150 - PLUMB), endOffset: inch(150 + 30 - PLUMB) });
      structural.steelPurlins(ctx, { on: "RG", id: "ZP", layout: { supports: ["F1", "F2", "F3", "F4", "B1", "B2", "B3", "B4"], sections: [ZEE, LIGHT], spanSections: [0, 1, 0], spacingMm: 5 * FT, joints: LAP } });
    });
    const r = read(gable);
    expect(codes(r)).toEqual(["no-loads"]); expect(r.lines).toHaveLength(14);
    for (const x of r.lines) { expect(x.supports.map((s) => s.id.slice(1))).toEqual(["1", "2", "3", "4"]); expect(new Set(x.supports.map((s) => s.id[0])).size).toBe(1); }
    const one = await edit(gable, (ctx) => { structural.steelPurlins(ctx, { on: "RG", layout: { supports: ["F1", "F2", "F3", "F4"], sections: [ZEE], spacingMm: 5 * FT, planes: ["f0"] } }); });
    expect(new Set(read(one).lines.map((x) => x.plane)).size).toBe(1);
  });
});

describe("what it won't frame", () => {
  it("says which plane isn't a rectangle and lays nothing on it", async () => {
    const r = read(await purlinRoof({ outline: [[-0.5, 0], [75.5, 0], [60, 30], [-0.5, 30]] }));
    expect(r.lines).toEqual([]); expect(codes(r)).toContain("unsupported-roof"); expect(r.complete).toBe(false); expect(r.engineering).not.toBe("complete");
  });
  it("does not draw or order one continuous piece through different sections, even before loads are entered", async () => {
    const layout = { ...SIMPLE, sections: [ZEE, LIGHT], spanSections: [0, 1, 0], joints: "through" as const };
    const m = await purlinRoof({ layout, design: null });
    expect(messages(m)).toMatch(/Support 2: One piece can't run through/);
    expect(read(m).complete).toBe(false);
    expect(read(m).lines).toEqual([]);
    expect(cfsPurlinCutList(read(m))).toEqual([]);
  });
  it("never moves a frame it doesn't meet", async () => {
    const m = await purlinRoof({ dropIn: 2 });
    expect(messages(m)).toMatch(/2" below the underside|2 in below|below the underside/); expect(read(m).lines).toEqual([]);
    expect(read(await purlinRoof({ dropIn: 0.25 })).complete).toBe(true);
  });
  it("refuses a frame that crosses at an angle, and one that isn't there", async () => {
    const skew = await purlinRoof({ more: (ctx) => void building.beam(ctx, { id: "SK", level: "L1", from: { x: ft(30), y: ft(0) }, to: { x: ft(45), y: ft(30) }, section: "W12X26", startOffset: inch(150 - PLUMB), endOffset: inch(180 - PLUMB) }), layout: { supports: ["F1", "F2", "F3", "F4", "SK", "NOPE"] } });
    expect(messages(skew)).toMatch(/SK crosses the purlins of plane f0 at an angle/); expect(messages(skew)).toMatch(/NOPE is not in the model/); expect(read(skew).complete).toBe(false);
  });
  it("leaves out the span an opening is in and keeps the others", async () => {
    const r = read(await purlinRoof({ holes: [[[30, 9], [36, 9], [36, 13], [30, 13]]], frames: [0, 15, 25, 50, 62, 75] }));
    expect(codes(r)).toContain("opening-not-framed"); expect(r.complete).toBe(false);
    const cut = r.lines.filter((x) => /[ab]$/.test(x.key));
    expect(new Set(cut.map((x) => x.key.replace(/[ab]$/, ""))).size).toBe(r.findings.filter((f) => f.code === "opening-not-framed").length);
    for (const x of cut) expect(x.supports.map((s) => s.id)).toEqual(x.key.endsWith("a") ? ["F1", "F2", "F3"] : ["F4", "F5", "F6"]);
  });
  it("won't bear more flange on a frame than the frame is wide", async () => {
    expect(codes(read(await purlinRoof({ design: { ...DESIGN, support: { ...DESIGN.support, bearingIn: 7 } } })))).toContain("bearing-too-long");
  });
  it("checks nothing until its loads are stated, and stops at an unsupported lap", async () => {
    const bare = read(await purlinRoof({ design: null }));
    expect(bare.engineering).toBe("none"); expect(bare.lines).toHaveLength(7); expect(bare.unresolved).toEqual(["no loads are stated"]);
    const lap = read(await purlinRoof({ layout: { joints: { ...LAP, nested: false } } }));
    expect(lap.engineering).toBe("open"); expect(lap.rows.every((x) => x.status === "not_checked")).toBe(true); expect(lap.supportLoads).toEqual([]);
  });
  it("needs AISI S100 on record and nothing else", async () => {
    const m = await purlinRoof();
    const none = { ...m, elements: Object.fromEntries(Object.entries(m.elements).filter(([id]) => id !== "det-aisi_s100")) };
    expect(Object.keys(m.elements).some((id) => id.includes("s240"))).toBe(false); expect(read(m).code.ok).toBe(true);
    expect(read(none).engineering).toBe("open"); expect(read(none).rows[0]?.why).toMatch(/AISI S100/); expect(read(none).lines).toHaveLength(7);
  });
  it("keeps each line open where the panel's evidence is taken away", async () => {
    const { panel: _p, throughFastened: _t, bridging: _b, ...restraint } = DESIGN.restraint;
    const r = read(await purlinRoof({ design: { ...DESIGN, restraint } }));
    expect(r.engineering).toBe("over"); expect(r.rows[0]?.result?.checks.find((c) => c.key === "held")?.status).toBe("unsupported");
  });
});

describe("girts on a wall", () => {
  it("runs them on the wall's face to each column, with wind each way and weight down the wall", async () => {
    const r = read(await girtWall(), "ZG");
    expect(new Set(codes(r))).toEqual(new Set(["design-open"])); expect(r.role).toBe("girt"); expect(r.engineering).toBe("open"); expect(r.worst).toBeLessThan(1);
    expect(read(await girtWall({ layout: { joints: "meet" }, design: { ...GIRT_DESIGN, loads: { ...GIRT_DESIGN.loads, windPressurePsf: 15, windSuctionPsf: 15 } } }), "ZG").engineering).toBe("complete");
    expect(r.lines.map((x) => Math.round(x.upMm / FT * 100) / 100)).toEqual([3.5, 9.25, 15]);
    expect(r.lines.reduce((sum, x) => sum + x.tributaryMm, 0) / FT).toBeCloseTo(16, 6);
    const w = (c: "W" | "Wu" | "D") => r.supportLoads.reduce((sum, s) => sum + (s.cases[c] ?? 0), 0);
    expect(w("W")).toBeCloseTo(22 * 16 * 60, 0); expect(w("Wu")).toBeCloseTo(-24 * 16 * 60, 0); expect(w("D")).toBeCloseTo(0, 6);
  });
  it("leaves out a door's span and keeps those beside it, and refuses columns that don't meet it", async () => {
    const door = read(await girtWall({ openings: (ctx) => void building.opening(ctx, { id: "DR", wall: "GW-1", along: ft(29), width: ft(6), height: ft(7) }) }), "ZG");
    expect(codes(door)).toContain("opening-not-framed");
    expect(door.lines.map((x) => x.key)).toEqual(["G1a", "G1b", "G2", "G3"]);
    expect(messages(await girtWall({ offIn: 3 }), "ZG")).toMatch(/away from the girts/);
  });
  it("takes a base angle's half of the lowest gap only when one is stated", async () => {
    const [plain, based] = [read(await girtWall(), "ZG"), read(await girtWall({ design: { ...GIRT_DESIGN, edges: { low: "Synthetic base angle" } } }), "ZG")];
    expect((plain.lines[0]!.tributaryMm - based.lines[0]!.tributaryMm) / FT).toBeCloseTo(1.75, 6);
  });
});

describe("acceptance", () => {
  const accepted = async () => edit(await purlinRoof({ layout: SIMPLE }), (ctx) => structural.acceptSteelPurlins(ctx, "RF"));
  it("stands for the loads and geometry it was given for, and no others", async () => {
    const m = await accepted();
    expect(read(m).choice).toBe("current");
    const lower = await edit(m, (ctx) => { ctx.edit({ type: "delete_elements", ids: ["F2"], policy: "disconnect" }); frame(ctx, "F2", 24); });
    expect(read(lower).choice).toBe("stale"); expect(read(lower).lines[0]?.key).toBe("f0-P1"); expect(read(lower).lines[0]?.pieces[0]?.id).toBe(read(m).lines[0]?.pieces[0]?.id);
    const windier = await edit(m, (ctx) => { structural.steelPurlins(ctx, { on: "RF", layout: layoutOf(m), design: { ...DESIGN, loads: { ...DESIGN.loads, windSuctionPsf: 19 } } }); });
    expect(read(windier).choice).toBe("stale"); expect(codes(read(windier))).toContain("choice-stale");
    const same = await edit(m, (ctx) => { structural.steelPurlins(ctx, { on: "RF", layout: layoutOf(m), design: DESIGN }); });
    expect(read(same).choice).toBe("current");
    const elsewhere = await edit(m, (ctx) => { building.beam(ctx, { id: "Z9", level: "L1", from: { x: ft(100), y: ft(0) }, to: { x: ft(100), y: ft(30) }, section: "W12X26" }); });
    expect(read(elsewhere)).toEqual(read(m));
  });
  it("is refused while anything is open, unless a reason is given", async () => {
    const { source: _s, upLb: _u, ...support } = DESIGN.support;
    const m = await purlinRoof({ layout: SIMPLE, design: { ...DESIGN, support } });
    expect(await failure(m, (ctx) => structural.acceptSteelPurlins(ctx, "ZP"))).toMatch(/Pull off the support/);
    const forced = await edit(m, (ctx) => structural.acceptSteelPurlins(ctx, "ZP", { despite: "Synthetic reason, stated here" }));
    expect(codes(read(forced))).toContain("accepted-open"); expect(read(forced).engineering).toBe("open");
  });
  it("can't be had for a lap by any reason, or by a record written past the kit", async () => {
    const why = { despite: "The engineer has looked at these laps and is satisfied" };
    const short = { ...LAP, leftFt: 0.75 };
    // A lap that is worked out, one that is refused, and a girt's.
    for (const m of [await purlinRoof(), await purlinRoof({ layout: { joints: ["meet", short] } })]) for (const o of [undefined, why]) expect(await failure(m, (ctx) => structural.acceptSteelPurlins(ctx, "ZP", o))).toMatch(/provisional and can't be accepted, with a reason or without/);
    expect(await failure(await girtWall(), (ctx) => structural.acceptSteelPurlins(ctx, "ZG", why))).toMatch(/provisional/);
    // With no record of S100 there are no checks at all, and it is no more acceptable.
    const m = await purlinRoof();
    const uncoded = { ...m, elements: Object.fromEntries(Object.entries(m.elements).filter(([, e]) => e.kind !== "determination")) };
    expect(read(uncoded).rows[0]?.result).toBeNull(); expect(await failure(uncoded, (ctx) => structural.acceptSteelPurlins(ctx, "ZP", why))).toMatch(/provisional/);
    // The same record the kit would write for simple spans, written straight onto the laps.
    const design = read(m).settings.design;
    if (!design) throw new Error("no design");
    const out = cfsPurlinDesignValues({ ...design, acceptedFor: read(m).digest, acceptedDespite: why.despite });
    if ("refused" in out) throw new Error(out.refused);
    const written = read(await edit(m, (ctx) => ctx.edit({ type: "set_element_values", elementIds: ["ZP"], values: out.values })));
    expect(written.digest).toBe(read(m).digest); expect(written.choice).toBe("none"); expect(written.engineering).toBe("open"); expect(written.provisional).toBe(true);
    expect(codes(written)).toContain("accepted-provisional"); expect(codes(written)).not.toContain("accepted-open");
  });
});
const layoutOf = (m: ModelState): SteelPurlinsSpec["layout"] => { const l = read(m).settings.layout; if (!l) throw new Error("no layout"); return l; };

describe("the lightest that passes", () => {
  const compare = async (m: ModelState, choices: Parameters<typeof structural.steelPurlinOptions>[2]) => { let out: ReturnType<typeof structural.steelPurlinOptions> | undefined; await run(m, (ctx) => { out = structural.steelPurlinOptions(ctx, "ZP", choices); ctx.report("read", 1); }); if (!out) throw new Error("not compared"); return out; };
  const carries = { support: "Synthetic: one clip for both", panel: "Synthetic: one panel", panelScrews: "Synthetic: one maker" };
  it("won't recommend a lighter one whose evidence was given for another", async () => {
    const m = await purlinRoof({ layout: SIMPLE });
    const bare = await compare(m, { sections: [LIGHT] });
    expect(bare.recommended).toBeNull(); expect(bare.candidates[0]?.standing).toBe("incomplete"); expect(bare.candidates[0]?.reasons.join()).toMatch(/carries\.support/);
    const backed = await compare(m, { sections: [LIGHT], carries });
    expect(backed.outcome).toBe("change"); expect(backed.candidates[0]?.weight.totalLb).toBeLessThan(backed.current.weight.totalLb);
  });
  it("does not reuse a load position from the first span when the middle flange changes", async () => {
    const wide = { ...ZEE, name: "8Z3x085", topFlangeIn: 3, bottomFlangeIn: 3 };
    const m = await purlinRoof({ layout: { ...SIMPLE, sections: [ZEE, wide], spanSections: [0, 1, 0] } });
    const choices = { sections: [LIGHT], carries };
    const bare = await compare(m, choices);
    const picked = bare.candidates[0]!;
    expect(picked.standing).toBe("incomplete");
    expect(picked.reasons.join()).toMatch(/carries\.load/);
    expect(bare.recommended).toBeNull();
    expect(await failure(m, (ctx) => void structural.useSteelPurlins(ctx, "ZP", choices, { id: picked.id, basis: bare.basis }))).toMatch(/carries\.load/);
    const proven = await compare(m, { ...choices, carries: { ...carries, load: "Synthetic: same load distance at all three spans" } });
    expect(proven.recommended).toBe(picked.id);
  });
  it("never recommends one that passes only with the wind on every span, or puts it on", async () => {
    // One piece over all four frames, and no bridging to hold the bottom flange where suction on the next span presses it.
    const { bridging: _b, inflection: _i, ...restraint } = DESIGN.restraint;
    const design = { ...DESIGN, support: { ...DESIGN.support, holes: "none" }, restraint, loads: { ...DESIGN.loads, roofLivePsf: 2, windSuctionPsf: 30 } } as const;
    const m = await purlinRoof({ layout: { ...SIMPLE, sections: [{ ...ZEE, name: "8Z2.75x105", thicknessIn: 0.105 }] }, design });
    const through = await purlinRoof({ layout: { ...SIMPLE, joints: "through" }, design });
    expect(read(through).engineering).toBe("open"); expect(read(through).provisional).toBe(false); expect(read(through).unresolved.join()).toMatch(/INCOMPLETE: wind on some spans and not others/);
    const choices = { sections: [ZEE], joints: ["through" as const], carries };
    const r = await compare(m, choices);
    const c = r.candidates.find((x) => x.label === `${ZEE.name}, one piece through`);
    expect(c?.standing).toBe("incomplete"); expect(c!.weight.totalLb).toBeLessThan(r.current.weight.totalLb); expect(r.recommended).not.toBe(c!.id);
    expect(await failure(m, (ctx) => void structural.useSteelPurlins(ctx, "ZP", choices, { id: c!.id, basis: r.basis }))).toMatch(/incomplete.*wind on some spans/);
  });
  it("never recommends a lapped one, however light, and says why", async () => {
    const m = await purlinRoof({ layout: SIMPLE });
    const lap = { ...LAP, leftFt: 1.5, rightFt: 1.5 };
    const r = await compare(m, { sections: [LIGHT], joints: [lap], spacingsMm: [5 * FT], carries });
    const lapped = r.candidates.filter((c) => /lapped/.test(c.label));
    expect(lapped.length).toBeGreaterThan(1); expect(lapped.some((c) => (c.worst ?? 9) < 1 && c.weight.totalLb < r.current.weight.totalLb)).toBe(true);
    for (const c of lapped) { expect(["incomplete", "failed"]).toContain(c.standing); if (c.standing === "incomplete") expect(c.reasons.join()).toMatch(/PROVISIONAL.*Bolt holes at the laps/); }
    expect(r.candidates.find((c) => c.id === r.recommended)?.label ?? "").not.toMatch(/lapped/);
    const open = lapped.find((c) => c.standing === "incomplete")!;
    expect(await failure(m, (ctx) => void structural.useSteelPurlins(ctx, "ZP", { sections: [LIGHT], joints: [lap], spacingsMm: [5 * FT], carries }, { id: open.id, basis: r.basis }))).toMatch(/incomplete/);
    // Lapped as they are, nothing about them passes or fails.
    expect((await compare(await purlinRoof(), { sections: [LIGHT], carries })).recommended).toBeNull();
    expect((await compare(await purlinRoof(), { joints: ["meet"], spacingsMm: [3 * FT], carries })).why).toMatch(/isn't fully checked/);
  });
  it("counts what laps weigh, fails what is over, and leaves an unsupported lap out", async () => {
    const m = await purlinRoof({ design: { ...DESIGN, loads: { ...DESIGN.loads, roofLivePsf: 16 } } });
    expect(read(m).engineering).toBe("open");
    const r = await compare(m, { joints: ["meet", { ...LAP, leftFt: 3, rightFt: 3 }, { ...LAP, nested: false }], carries, stockMm: [30 * FT] });
    const by = (label: RegExp) => r.candidates.find((c) => label.test(c.label));
    const meet = by(/simple/);
    expect(meet?.weight.lapsLb).toBeCloseTo(0, 6); expect(meet?.standing).toBe("failed"); expect(r.recommended).toBeNull();
    expect(r.candidates.filter((c) => c.standing === "feasible").every((c) => c.weight.totalLb >= r.current.weight.totalLb)).toBe(true);
    expect(r.candidates.some((c) => c.standing === "incomplete" || c.standing === "unsupported")).toBe(true);
    expect(meet?.waste).not.toBeNull();
  });
  it("says when it stopped short, uses only a choice that passes, and refuses one compared before a change", async () => {
    const m = await purlinRoof({ layout: SIMPLE });
    const thin = { ...LIGHT, name: "8Z2.75x060", thicknessIn: 0.06 };
    const choices = { sections: [thin, LIGHT], spacingsMm: [3.5 * FT, 4 * FT], carries, most: 1 };
    const short = await compare(m, choices);
    expect(short.searched.exhaustive).toBe(false); expect(short.why).toMatch(/^Partial search.*not checked/);
    expect(short.why).not.toMatch(/Nothing listed/);
    const all = { sections: [LIGHT], carries };
    const r = await compare(m, all);
    const next = await edit(m, (ctx) => { structural.useSteelPurlins(ctx, "ZP", all, { id: r.recommended ?? "", basis: r.basis }); });
    expect(read(next).settings.layout?.sections[0]?.name).toBe(LIGHT.name); expect(read(next).engineering).toBe("complete"); expect(read(next).choice).toBe("none");
    expect(await failure(next, (ctx) => void structural.useSteelPurlins(ctx, "ZP", all, { id: r.recommended ?? "", basis: r.basis }))).toMatch(/have changed/);
    const bare = await compare(m, { sections: [LIGHT] });
    expect(await failure(m, (ctx) => void structural.useSteelPurlins(ctx, "ZP", { sections: [LIGHT] }, { id: bare.candidates[0]?.id ?? "", basis: bare.basis }))).toMatch(/incomplete/);
  });
});

describe("where it shows", () => {
  it("prints a schedule with what is open, and a guest's copy that keeps the drawing alone", async () => {
    const m = await purlinRoof();
    const sheet = cfsPurlinSheet(m, { subjectId: "ZP" } as Parameters<typeof cfsPurlinSheet>[1]);
    if ("refused" in sheet) throw new Error(sheet.refused);
    const words = JSON.stringify(sheet);
    expect(sheet.title).toMatch(/PROVISIONAL, laps not proven$/); expect(words).toMatch(/PROVISIONAL: how stiff the laps are/);
    for (const w of ["Lapped", "Load brought to each support", "Cut list", "Of that, in laps", "Checked elsewhere", "Wind lifting"]) expect(words).toContain(w);
    const guest = playCopy(m).model;
    expect(JSON.stringify(guest.elements)).not.toMatch(/Synthetic|fyKsi|deadPsf|windSuction|A307|upLb|sidewaysPlf/);
    const theirs = read(guest);
    expect(theirs.lines).toEqual(read(m).lines); expect(theirs.rows).toEqual([]); expect(theirs.settings.drawingOnly).toBe(true);
    const el = guest.elements.ZP!;
    expect(CFS_PURLIN_BODY.solids(el, { elements: guest.elements } as Parameters<typeof CFS_PURLIN_BODY.solids>[1])).toEqual(CFS_PURLIN_BODY.solids(m.elements.ZP!, { elements: m.elements } as Parameters<typeof CFS_PURLIN_BODY.solids>[1]));
    const theirSheet = cfsPurlinSheet(guest, { subjectId: "ZP" } as Parameters<typeof cfsPurlinSheet>[1]);
    expect(JSON.stringify(theirSheet)).toMatch(/NOT SHARED/);
  });
  it("gives a script the same read", async () => {
    const i = await info(await purlinRoof(), "RF");
    expect(i.engineering).toBe("open"); expect(i.unresolved.join()).toMatch(/PROVISIONAL/); expect(i.lines[0]?.from.x).toBeCloseTo(-0.5 * FT, 3); expect(i.lines[0]?.to.x).toBeCloseTo(75.5 * FT, 3); expect(i.supportLoads).toHaveLength(4); expect(i.checkedElsewhere.length).toBeGreaterThan(2);
    expect(await failure(await purlinRoof(), (ctx) => void structural.steelPurlins(ctx, { on: "F1", layout: layoutSpec }))).toMatch(/not a roof or a wall/);
  });
  it("carries its roof's plan once on the gravity path, by the frames named", async () => {
    const m = await edit(await purlinRoof(), (ctx) => { structural.gravityTransfer(ctx, { id: "GT", framing: ["ZP"], roofLoads: { dead: { psf: 10, source: "Synthetic" }, snow: { psf: 25, source: "Synthetic" } } }); });
    const r = gravityTransferOf(m.elements, m.elements.GT!)!;
    const lb = (n: number) => n / 4.4482216152605;
    expect(lb(r.result.equilibrium.applied.dead)).toBeCloseTo(76 * 30 * 10, -1); expect(lb(r.result.equilibrium.applied.snow)).toBeCloseTo(76 * 30 * 25, -1);
    expect(Math.abs(r.result.equilibrium.residual.dead) + Math.abs(r.result.equilibrium.residual.snow)).toBeLessThan(1);
  });
});
const layoutSpec: SteelPurlinsSpec["layout"] = { supports: ["F1"], sections: [ZEE], spacingMm: 1500 };
