// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { canonicalJson, hostVoidsOf, measuredValue, validateModel, withUpgradePolicy } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { serverProtocol } from "@permitzip/bim-sync";
import { twoLevels, type Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import example from "../examples/combine-openings";
import { building, defineScript, runScript, sliceModel, units, type ScriptContext, type ScriptDefinition, type ScriptOutput } from "../src";
import { searchReference } from "../src/reference";

beforeAll(() => installFirstPartyAddOns());

const { mm } = units;
const save = (log: Log, out: ScriptOutput) => { if (out.kind !== "edits") throw new Error(JSON.stringify(out).slice(0, 300)); for (const b of out.batches) log.ok(b); };
const run = async (script: ScriptDefinition, log: Log): Promise<ScriptOutput> =>
  withUpgradePolicy(() => true, () => runScript(script, { slice: sliceModel(log.head, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: "sha256:combine" }));
const script = (body: (ctx: ScriptContext) => void) => defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: body });
const attempt = (f: () => unknown): string => { try { f(); return "ran"; } catch (e) { return e instanceof Error ? e.message : String(e); } };
const cut = (id: string, along: number, width: number, height: number, sill: number) =>
  ({ id, mark: id.toUpperCase(), wall: "w", along: mm(along), width: mm(width), height: mm(height), sill: mm(sill) });

const wall = (log: Log, elementId: string, y: number) =>
  log.ok({ type: "create_element", elementId, kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y }, end: { x: 6000, y } }, size: { thicknessMm: 200, heightMm: 2800 } });

/** A 6 m x 2.8 m wall with opening A at its head, an unrelated opening Z and a door, then raised to 3.6 m. */
async function raised(more: (ctx: ScriptContext) => void = () => undefined): Promise<Log> {
  const log = twoLevels("combine-openings");
  wall(log, "w", 0);
  save(log, await run(script((ctx) => {
    building.door(ctx, { id: "d", wall: "w", along: mm(800), width: mm(900), height: mm(2100) });
    building.wallOpening(ctx, cut("a", 2000, 400, 400, 2400));
    building.wallOpening(ctx, cut("z", 5000, 400, 400, 1000));
    more(ctx);
  }), log));
  const was = canonicalJson(["a", "z", "d"].map((id) => log.head.elements[id]));
  save(log, await run(script((ctx) => { building.setWallTop(ctx, "w", { level: "L1", offset: mm(3600) }); }), log));
  // Raising the wall is not what refuses anything: no opening's record changes.
  expect(canonicalJson(["a", "z", "d"].map((id) => log.head.elements[id]))).toBe(was);
  return log;
}
const engineOf = (log: Log): LintEngine => { const engine = new LintEngine(); engine.build(log.head); return engine; };
const net = (log: Log) => Math.round((measuredValue(log.head.elements, "w", "qto.area_net") as number) * 1e4) / 1e4;
const words = async (log: Log, f: (ctx: ScriptContext) => void): Promise<string> => {
  const head = canonicalJson(log.head);
  let why = "";
  const out = await run(script((ctx) => { why = attempt(() => f(ctx)); ctx.report("why", why); }), log);
  // Nothing was left staged, not even the name.
  expect(out.kind === "edits" ? out.batches.flat() : []).toEqual([]);
  expect(canonicalJson(log.head)).toBe(head);
  return why;
};

describe("openings that overlap after a wall is raised (#492)", () => {
  it("still refuses an overlap nobody asked for, and now says how to ask", async () => {
    const log = await raised();
    expect(await words(log, (ctx) => { building.wallOpening(ctx, cut("b", 2200, 400, 400, 2600)); }))
      .toMatch(/would overlap opening A in this wall; move it along the wall\. If they are meant to run into each other, pass combineWith: "a" to building\.wallOpening/);
    expect(await words(log, (ctx) => { building.wallOpening(ctx, cut("b", 5000, 400, 1600, 1200)); })).toMatch(/combineWith: "z"/);
    // A door is never offered.
    expect(await words(log, (ctx) => { building.wallOpening(ctx, cut("b", 1200, 400, 400, 1900)); })).not.toMatch(/combineWith/);
  });

  it("cuts the wall once round both, leaves every other record alone, and undoes in one step", async () => {
    const log = await raised(), before = log.head, was = net(log);
    save(log, await run(script((ctx) => { building.wallOpening(ctx, { ...cut("b", 2200, 400, 400, 2600), combineWith: "a" }); }), log));
    // Two 400 mm squares less the 200 mm square they share.
    expect(net(log)).toBeCloseTo(was - 0.12, 4);
    expect(hostVoidsOf(log.head.elements, "w").map((v) => v.elementId).sort()).toEqual(["a", "b", "d", "z"]);
    const a = log.head.elements.a, b = log.head.elements.b;
    expect(a).toMatchObject({ mark: "A", hostId: "w", offset: 2000, width: 400, height: 400, values: { "opening.sill_mm": 2400, "opening.combine": "with a" } });
    expect(b).toMatchObject({ mark: "B", hostId: "w", values: { "opening.combine": "with a" } });
    for (const id of ["z", "d"]) expect(canonicalJson(log.head.elements[id])).toBe(canonicalJson(before.elements[id]));
    expect(validateModel(log.head)).toEqual(validateModel(before));

    const reopened = JSON.parse(canonicalJson(log.head)) as typeof log.head;
    expect(canonicalJson(reopened)).toBe(canonicalJson(log.head));
    expect(measuredValue(reopened.elements, "w", "qto.area_net")).toBe(measuredValue(log.head.elements, "w", "qto.area_net"));
    log.ok({ type: "undo", revision: log.head.revision });
    expect(log.head.elements.b).toBeUndefined();
    const { version: _v, authoredRev: _r, ...back } = log.head.elements.a as unknown as Record<string, unknown>;
    expect(before.elements.a).toMatchObject(back);
    expect(back).not.toHaveProperty(["values", "opening.combine"]);
    expect(net(log)).toBe(was);
  });

  it("passes the model check, before and after the wall is raised again", async () => {
    const log = await raised();
    const overlaps = () => engineOf(log).check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.rule === "envelope-opening-geometry").length;
    save(log, await run(script((ctx) => { building.wallOpening(ctx, { ...cut("b", 2200, 400, 400, 2600), combineWith: ["a"] }); }), log));
    expect(overlaps()).toBe(0);
    const cutArea = net(log);
    save(log, await run(script((ctx) => { building.setWallTop(ctx, "w", { level: "L1", offset: mm(4000) }); }), log));
    expect(net(log)).toBeCloseTo(cutArea + 6 * 0.4, 4);
    expect(overlaps()).toBe(0);
  });

  it("widens one opening into another, and joins a group that already has a name", async () => {
    const log = await raised((ctx) => {
      building.wallOpening(ctx, { ...cut("b", 2500, 400, 400, 2400) });
      building.wallOpening(ctx, { ...cut("c", 2900, 400, 400, 2300), combine: "bank" });
    });
    expect(await words(log, (ctx) => { building.resizeOpening(ctx, "a", { width: mm(800) }); })).toMatch(/would overlap the opening B beside it.*combineWith: "b" to building\.resizeOpening/);
    const was = net(log);
    save(log, await run(script((ctx) => { building.resizeOpening(ctx, "a", { width: mm(800), combineWith: "b" }); }), log));
    // 400 mm wider, of which 100 mm is already B's.
    expect(net(log)).toBeCloseTo(was - 0.4 * 0.3, 4);
    // B now carries "with b"; C carries "bank". Neither is renamed behind the script's back.
    expect(await words(log, (ctx) => { building.resizeOpening(ctx, "b", { width: mm(700), combineWith: "c" }); })).toMatch(/already combine under different names \("with b", "bank"\)/);
    save(log, await run(script((ctx) => { building.wallOpening(ctx, { ...cut("e", 3200, 400, 400, 2400), combineWith: "c" }); }), log));
    expect(log.head.elements.e).toMatchObject({ values: { "opening.combine": "bank" } });
  });

  it("refuses what can't be combined, with a reason and nothing changed", async () => {
    const log = await raised();
    wall(log, "w2", 5000);
    save(log, await run(script((ctx) => { building.wallOpening(ctx, { ...cut("far", 2000, 400, 400, 1000), wall: "w2" }); }), log));
    const place = (spec: Partial<ReturnType<typeof cut>>, combineWith: string | string[]) => words(log, (ctx) => { building.wallOpening(ctx, { ...cut("b", 2200, 400, 400, 2600), ...spec, combineWith }); });
    expect(await place({}, "d")).toMatch(/names "d", a door\. Only a plain opening/);
    expect(await place({}, "w")).toMatch(/names "w", a wall/);
    expect(await place({}, "nope")).toMatch(/isn't in what this script read/);
    expect(await place({}, "far")).toMatch(/is in wall "w2", not in "w"/);
    expect(await place({}, [])).toMatch(/is the id, or ids/);
    expect(await place({}, ["a", "z"])).toMatch(/opening B \(b\) doesn't reach opening Z \(z\)/);
    // Naming A doesn't let it run into Z too.
    expect(await place({ along: mm(3500), width: mm(3400), height: mm(1700), sill: mm(1200) }, "a")).toMatch(/would overlap opening Z/);
    // Contained, either way round.
    expect(await place({ along: mm(2000), width: mm(200), height: mm(200), sill: mm(2500) }, "a")).toMatch(/wholly inside opening A/);
    expect(await place({ along: mm(2000), width: mm(900), height: mm(900), sill: mm(2200) }, "a")).toMatch(/take in the whole of opening A/);
    expect(await words(log, (ctx) => { building.resizeOpening(ctx, "a", { width: mm(6000), combineWith: "z" }); })).toMatch(/past the end of Wall w/);
    save(log, await run(script((ctx) => { building.wallOpening(ctx, cut("s", 2500, 200, 200, 2500)); }), log));
    expect(await words(log, (ctx) => { building.resizeOpening(ctx, "a", { width: mm(1400), combineWith: "s" }); })).toMatch(/takes in the whole of opening S \(s\)/);
    expect(await words(log, (ctx) => { building.resizeOpening(ctx, "d", { width: mm(2600), combineWith: "a" }); })).toMatch(/Only a plain wall opening/);
  });

  it("does not reuse a generated name already taken on the same wall", async () => {
    const log = await raised((ctx) => {
      building.wallOpening(ctx, { ...cut("other", 2400, 200, 400, 2400), combine: "with a" });
    });
    expect(await words(log, (ctx) => {
      building.wallOpening(ctx, { ...cut("b", 2200, 400, 400, 2600), combineWith: "a" });
    })).toMatch(/overlap opening OTHER/i);
  });

  it("uses the actual circular cut when two bounding boxes overlap near their corners", async () => {
    const bore = (id: string, along: number, sill: number) =>
      ({ id, wall: "w", along: mm(along), diameter: mm(400), sill: mm(sill) });
    const log = await raised((ctx) => { building.wallOpening(ctx, bore("round", 3000, 1000)); });
    const apart = bore("apart", 3350, 1350);
    expect(await words(log, (ctx) => { building.wallOpening(ctx, { ...apart, combineWith: "round" }); })).toMatch(/doesn't reach/);
    save(log, await run(script((ctx) => { building.wallOpening(ctx, apart); }), log));
    expect(await words(log, (ctx) => { building.wallOpening(ctx, bore("hit", 2700, 1200)); })).toMatch(/overlap/);
    save(log, await run(script((ctx) => { building.wallOpening(ctx, { ...bore("hit", 2700, 1200), combineWith: "round" }); }), log));
  });

  it("leaves an opening of another phase out of it", async () => {
    const log = await raised();
    // A is demolished in the phase the new one is built in, so the two never stand together.
    log.ok({ type: "set_element_phases", ids: ["w", "a", "z", "d"], phaseCreated: "phase-existing" });
    log.ok({ type: "set_element_phases", ids: ["a"], phaseDemolished: "phase-new" });
    expect(await words(log, (ctx) => { building.wallOpening(ctx, { ...cut("b", 2200, 400, 400, 2600), combineWith: "a" }); })).toMatch(/opening B \(b\) and opening A \(a\) never stand at the same time/);
    save(log, await run(script((ctx) => { building.wallOpening(ctx, cut("b", 2200, 400, 400, 2600)); }), log));
    expect(log.head.elements.a).not.toHaveProperty(["values", "opening.combine"]);
  });

  it("runs the example, and is found by the words people use", async () => {
    const out = await run(example, twoLevels("combine-openings-example"));
    const report = (out.report ?? [])[0]?.value as { refused: string; cutSqFt: number[] };
    expect(report.refused).toMatch(/combineWith/);
    expect(report.cutSqFt[1]! - report.cutSqFt[0]!).toBeCloseTo(2.5, 1);
    for (const q of ["overlapping openings after raising a wall", "merge overlapping wall openings"])
      expect(searchReference(q).map((e) => e.name)).toContain("building.wallOpening");
  });
});
