/**
 * @jest-environment node
 *
 * The service bay example: each trade's answer with pump A, after the swap to pump B, and back again.
 * Statuses, and the numbers docs/review/service-bay/cases.py works by hand. Not every digit.
 */
import { DEFAULT_SETTINGS, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { serverProtocol } from "@permitzip/bim-sync";
import serviceBaySwap from "../examples/service-bay-swap";
import { building, checks, equipment, parts, runScript, sliceModel, units, type ScriptContext, type SliceModelOptions } from "../src";
import { onWorking } from "../src/working";

interface Answer { readonly status: string; readonly says: string; readonly numbers?: Readonly<Record<string, number | string>>; readonly call?: string; readonly limits?: string }
type Answers = Readonly<Record<string, Answer>>;

const empty: ModelState = { modelId: "service-bay", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const statuses = (answers: Answers) => Object.fromEntries(Object.entries(answers).map(([name, a]) => [name, a.status]));

async function run(pump: "A" | "B", script: typeof serviceBaySwap = serviceBaySwap, host: SliceModelOptions = {}) {
  const out = await withUpgradePolicy(() => true, () => runScript(script, { slice: sliceModel(empty, script.manifest.reads, [], serverProtocol().features, {}, host), values: { pump }, scriptHash: "service-bay-swap" }));
  if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
  const report = new Map(out.report?.map((r) => [r.label, r.value]));
  return { out, a: report.get("With pump A") as Answers, b: report.get("With pump B") as Answers, swap: report.get("The swap"), wholeBay: report.get("The whole bay with pump A") as readonly string[] };
}

/** The bold headings written on the bay's view. */
const headings = (out: Awaited<ReturnType<typeof run>>["out"]) => [...JSON.stringify(out.batches).matchAll(/"text":"([^"]*)","bold":true/g)].map((m) => m[1]);

/** The same script, after something else happened in the model or to its reads. */
const after = (first: (ctx: ScriptContext) => void): typeof serviceBaySwap => ({
  ...serviceBaySwap,
  runWith(ctx, values) {
    first(ctx);
    return serviceBaySwap.runWith(ctx, values);
  },
});
const ruleOff = (...rules: string[]) => after((ctx) => {
  checks.configureRules(ctx, { rules: Object.fromEntries(rules.map((rule) => [rule, { enabled: false, note: "A made-up reason" }])) });
});
/** One add-on read or calculation that answers differently. */
const answering = (method: "read" | "calc", change: (answer: any) => unknown, only?: string) => after((ctx) => {
  const real = (ctx[method] as (...args: unknown[]) => unknown).bind(ctx);
  Object.defineProperty(ctx, method, { value: (...args: unknown[]) => only && args[0] !== only ? real(...args) : change(real(...args)) });
});
/** A level at the height of the bay's floor, and a point in the bay, in mm. */
const bayLevel = (ctx: ScriptContext) => building.level(ctx, { name: "Same height", elevation: units.ft(12) });
const inBay = (x: number, y: number) => ({ x: units.mm(640_000 + x), y: units.mm(300_000 + y) });

const QUIET = { "Power: motor circuit": "reading", Structure: "reading", Loop: "not known", Energy: "not known", Commissioning: "not known", "Fire protection": "not known", Lifting: "not known" };

describe("service-bay-swap", () => {
  let bay: Awaited<ReturnType<typeof run>>;
  beforeAll(async () => {
    installFirstPartyAddOns();
    bay = await run("B");
  }, 120_000);

  it("starts clean: pump A has no finding and the whole bay has no error", () => {
    expect(statuses(bay.a)).toEqual({ "Pump access": "clear", "Door approach": "clear", Replacement: "clear", "Power: breaker": "clear", ...QUIET });
    expect(bay.wholeBay.length).toBeGreaterThan(0);
    expect(bay.wholeBay.filter((line) => line.startsWith("error"))).toEqual([]);
  });

  it("finds what pump B breaks: the seal access, the way out and the breaker", () => {
    expect(statuses(bay.b)).toEqual({ "Pump access": "finding", "Door approach": "finding", Replacement: "finding", "Power: breaker": "finding", ...QUIET });
    // By hand: 83 mm short, less the 1/2 in. the report allows, is 2.77 in. The report rounds to quarters.
    expect(bay.b["Pump access"]?.says).toContain("North wall is 0'-2 3/4\" into HWP-1's seal access");
    expect(bay.b["Door approach"]?.says).toContain("door approach");
    expect(bay.b.Replacement?.says).toBe("Blocked by South wall.");
    expect(bay.b["Power: breaker"]?.says).toContain("94 A, more than its 35 A breaker");
    expect([bay.a, bay.b].map((x) => x["Power: motor circuit"]?.numbers?.hp)).toEqual([5, 25]);
  });

  it("gives the same answers in a model with more errors than the clash report lists at once", async () => {
    let unrelated = 0;
    const busy: typeof serviceBaySwap = {
      ...serviceBaySwap,
      runWith(ctx, values) {
        const level = building.level(ctx, { name: "Somewhere else", elevation: units.ft(0) });
        for (let i = 0; i < 24; i++) {
          for (const mark of ["X", "Y"]) equipment.place(ctx, { level, type: "builtin:panelboard-225-mcb@3", at: { x: units.m(3 * i), y: units.m(0) }, mark: `${mark}${i}` });
        }
        unrelated = checks.clashReport(ctx, { detail: "summary", minSeverity: "error" }).total;
        return serviceBaySwap.runWith(ctx, values);
      },
    };
    const there = await run("B", busy);
    expect(unrelated).toBeGreaterThan(20);
    expect(there.b).toEqual(bay.b);
    expect(there.a).toEqual(bay.a);
    expect(there.wholeBay).toEqual(bay.wholeBay);
  }, 120_000);

  it("doesn't call an access answer clear when the project turned off a rule it needs", async () => {
    const all = await run("B", ruleOff("clearance-intrusion", "equipment-service-space", "architecture.door_clearance", "architecture.exterior_door_landing"));
    expect(all.b["Pump access"]).toMatchObject({ status: "not known", says: "Not fully checked: This project turned off clearance-intrusion and equipment-service-space." });
    expect(all.b["Door approach"]).toMatchObject({ status: "not known", says: "Not fully checked: This project turned off architecture.door_clearance and architecture.exterior_door_landing." });
    // One rule still finds the big pump, but can't clear the small one alone. The finding says what didn't run.
    const one = await run("B", ruleOff("equipment-service-space"));
    expect(one.a["Pump access"]).toMatchObject({ status: "not known", says: expect.stringContaining("turned off equipment-service-space") });
    expect(one.b["Pump access"]).toMatchObject({ status: "finding", says: expect.stringMatching(/North wall.*Not fully checked: This project turned off equipment-service-space\./) });
    expect(one.b["Door approach"]).toEqual(bay.b["Door approach"]);
    // A rule that has nothing to do with access changes no answer.
    expect((await run("B", ruleOff("duplicate-footprint"))).a).toEqual(bay.a);
  }, 120_000);

  it("doesn't call an access answer clear past a linked model nobody read", async () => {
    const { a, b } = await run("B", serviceBaySwap, { linkedUnread: ["Architect"] });
    for (const name of ["Pump access", "Door approach"]) {
      expect(a[name]).toMatchObject({ status: "not known", says: expect.stringContaining("Architect") });
      expect(b[name]).toMatchObject({ status: "finding", says: expect.stringMatching(/Not fully checked: .*Architect/) });
    }
  }, 120_000);

  it("doesn't call the way out clear, in words or on the picture, past a linked model nobody read", async () => {
    // With every link read, the picture gives the verdict.
    expect(headings((await run("A")).out)).toContain("Fits the door");
    expect(headings(bay.out)).toContain("Won't fit the door");
    for (const [host, why, script] of [
      [{ linkedUnread: ["Architect"] }, "Architect", serviceBaySwap],
      [{ linkedUnread: ["Architect"] }, "Architect", ruleOff("saved-operation-blocked", "clearance-intrusion", "equipment-air-clearance-missing", "equipment-service-space")],
      [{ linkedIncomplete: true }, "coverage is incomplete", serviceBaySwap],
    ] as const) {
      const small = await run("A", script, host);
      expect(small.a.Replacement).toMatchObject({ status: "not known", says: expect.stringContaining(why) });
      expect(headings(small.out)).not.toContain("Fits the door");
      expect(headings(small.out)).toContain("Not known");
    }
    // A move that is blocked stays blocked, and says what wasn't read.
    const big = await run("B", serviceBaySwap, { linkedUnread: ["Architect"] });
    expect(big.b.Replacement).toMatchObject({ status: "finding", says: expect.stringMatching(/^Blocked by South wall\. Not fully checked: .*Architect/) });
    expect(headings(big.out)).toContain("Won't fit the door");
  }, 240_000);

  it("says what the clash report left out", async () => {
    const real = checks.clashReport.bind(checks);
    const report = jest.spyOn(checks, "clashReport").mockImplementation((ctx, spec) => ({ ...real(ctx, spec), not_checked: [{ count: 1, message: "1 part has no solid to measure", elementIds: ["x"] }] }));
    try {
      expect((await run("A")).a["Pump access"]).toMatchObject({ status: "not known", says: "Not fully checked: 1 part has no solid to measure." });
    } finally {
      report.mockRestore();
    }
  }, 120_000);

  it("finds a box in front of the door with pump A, apart from the pump's own access", async () => {
    const { a, out } = await run("A", after((ctx) => {
      const b = parts.part("Box", { type: "Box", category: "mechanical_equipment" });
      b.box({ length: units.mm(500), width: units.mm(500), height: units.mm(1000) });
      ctx.edit({ type: "save_part_types", label: "Box", types: [{ typeId: "box", definition: b.build() }] });
      equipment.place(ctx, { level: bayLevel(ctx), type: "box", at: inBay(3000, 650), mark: "BOX-1" });
    }));
    expect(a["Door approach"]).toMatchObject({ status: "finding", says: expect.stringContaining("BOX-1") });
    expect(a["Pump access"]?.status).toBe("clear");
    // Pump A is narrower than the door: the box is what stops it, and the picture says so.
    expect(a.Replacement).toMatchObject({ status: "finding", says: expect.stringMatching(/^Blocked by .*BOX-1/) });
    expect(headings(out)).toContain("The way out is blocked");
    expect(headings(out)).not.toContain("Won't fit the door");
  }, 120_000);

  it("leaves a feeder type the model already has as it is", async () => {
    const { out, a } = await run("A", after((ctx) => {
      ctx.edit({ type: "save_catalog_entry", entry: {
        type: "feeder_type", mark: "F100", ratingA: 100, poles: 3, insulation: "XHHW", description: "The model's own", comments: "",
        conductors: { sets: 1, phaseSize: "1", neutralSize: "1", groundSize: "6", material: "cu", groundRole: "egc" },
        conduit: { type: "EMT", tradeSize: "2" }, conduitBelowGrade: { type: "PVC", tradeSize: "2" },
      } });
    }));
    expect(JSON.stringify(out.batches).match(/"mark":"F100"/g)).toHaveLength(1);
    expect(a["Power: breaker"]?.status).toBe("clear");
  }, 120_000);

  it("finds a soffit through the pump's service space", async () => {
    const { a } = await run("A", after((ctx) => {
      building.ceiling(ctx, { level: bayLevel(ctx), outline: [inBay(2750, 2650), inBay(3250, 2650), inBay(3250, 3450), inBay(2750, 3450)], height: units.mm(500), material: "architecture.gypsum_partition" });
    }));
    expect(a["Pump access"]).toMatchObject({ status: "finding", says: expect.stringMatching(/ceiling|soffit/i) });
    expect(a["Door approach"]?.status).toBe("clear");
  }, 120_000);

  it("says not known, and why, when a power or structure read gives no full answer", async () => {
    const empty = (run: any) => ({ ...run, run: { ...run.run, values: run.run.values.map((v: any) => ({ ...v, value: null })), issues: [{ severity: "error", message: "No wire is big enough." }] } });
    expect((await run("A", answering("calc", empty))).a["Power: motor circuit"]).toMatchObject({ status: "not known", says: "No wire is big enough." });

    const refused = await run("A", answering("read", () => ({ refused: "The panel can't be read." }), "electrical.check"));
    expect(refused.a["Power: breaker"]).toMatchObject({ status: "not known", says: "Not fully checked: The panel can't be read." });

    const structure = async (change: (path: any) => unknown) => (await run("A", answering("read", change, "struct.load_path"))).a.Structure;
    const each = (list: any[], label: string, more: object) => list.map((x) => x.label === label ? { ...x, ...more } : x);
    for (const [change, why] of [
      [(p: any) => ({ ...p, footings: each(p.footings, "F-A1", { loadCounted: false }) }), "No load was counted on F-A1."],
      [(p: any) => ({ ...p, footings: p.footings.filter((f: any) => f.label !== "F-B2") }), "No load was counted on F-B2."],
      [(p: any) => ({ ...p, beams: each(p.beams, "B-2", { deflectionInputStatus: "Live incomplete" }) }), "B-2's deflection is not complete (Live incomplete)."],
      [(p: any) => ({ ...p, beams: each(p.beams, "B-2", { loadCounted: false }) }), "No load was counted on B-2."],
      [() => ({ refused: "The frame isn't complete." }), "The frame isn't complete."],
    ] as const) {
      const answer = await structure(change);
      expect(answer).toMatchObject({ status: "not known", says: expect.stringContaining(why) });
      expect(answer?.numbers).toBeUndefined();
    }
  }, 240_000);

  it("says the loads include the pump only when the footings carry its weight", async () => {
    const LB = 4.4482216;
    const structure = async (change: (path: any) => unknown) => (await run("A", answering("read", change, "struct.load_path"))).a.Structure;
    const equipment = (path: any, change: (newtons: number) => number) => ({ ...path, footings: path.footings.map((f: any) => ({ ...f, load: { ...f.load, equipment: change(f.load.equipment) } })) });
    const left = "HWP-1 stands on no beam or deck the Structural pack reads, so its weight isn't in the load path";
    // Pump A is 400 lb, and the source and the coil are 900 lb. Every load here is counted.
    for (const [change, why] of [
      [(p: any) => ({ ...equipment(p, () => 0), problems: [left] }), /carry 0 lb of equipment and 1300 lb stands in the bay.*HWP-1 stands on no beam/],
      [(p: any) => equipment(p, (n) => n - 100 * LB), /carry 900 lb of equipment and 1300 lb/],
      [(p: any) => equipment(p, (n) => n - 0.3 * LB), /carry 1299 lb of equipment and 1300 lb/],
      [(p: any) => ({ ...p, problems: [left] }), /^HWP-1 stands on no beam/],
    ] as const) {
      const answer = await structure(change);
      expect(answer).toMatchObject({ status: "not known", says: expect.stringMatching(why) });
      expect(answer?.says).not.toContain("include the pump's weight");
      expect(answer?.numbers).toBeUndefined();
    }
    // Inside the 1 lb allowed, and with a problem about something else, the answer stands.
    for (const change of [(p: any) => equipment(p, (n) => n - 0.2 * LB), (p: any) => ({ ...p, problems: ["HWP-10 stands on no beam"] })]) {
      expect(await structure(change)).toMatchObject({ status: "reading", says: expect.stringContaining("include the pump's weight") });
    }
  }, 240_000);

  it("changes only the pump's type, nothing when refused, and ends as it started", async () => {
    // Every record in the model but for its edit count, with its connections and settings, before and after each swap.
    interface Whole { readonly elements: Record<string, unknown>; readonly connections: unknown; readonly settings: unknown }
    const swaps: { refused: boolean; before: Whole; after: Whole }[] = [];
    const whole = (ctx: ScriptContext) => onWorking(ctx, "test", (model): Whole => structuredClone({
      elements: Object.fromEntries(Object.values(model.elements).map(({ version: _version, authoredRev: _rev, ...element }) => [element.id, element])),
      connections: model.connections, settings: model.settings,
    }));
    const real = equipment.changeType.bind(equipment);
    const spy = jest.spyOn(equipment, "changeType").mockImplementation((ctx, spec) => {
      const before = whole(ctx);
      let refused = true;
      try {
        const out = real(ctx, spec);
        refused = false;
        return out;
      } finally {
        swaps.push({ refused, before, after: whole(ctx) });
      }
    });
    try {
      await run("A");
    } finally {
      spy.mockRestore();
    }
    const [moved, toB, toA] = swaps;
    if (!moved || !toB || !toA) throw new Error("Expected three swaps.");
    expect(swaps.map((s) => s.refused)).toEqual([true, false, false]);
    expect(moved.after).toEqual(moved.before);
    const [was, is] = [toB.before.elements, toB.after.elements];
    const changed = Object.keys(is).filter((id) => JSON.stringify(is[id]) !== JSON.stringify(was[id]));
    expect(changed).toHaveLength(1);
    expect(toB.after).toEqual({ ...toB.before, elements: { ...was, [changed[0]!]: { ...(was[changed[0]!] as object), typeId: "service-bay.pump-b" } } });
    expect(toA.after).toEqual(moved.before);
  }, 120_000);

  it("moves 700 lb to the footings as the hand check shares it", () => {
    const more = (corner: string) => Number(bay.b.Structure?.numbers?.[`F-${corner} equipment lb`]) - Number(bay.a.Structure?.numbers?.[`F-${corner} equipment lb`]);
    for (const [corner, pounds] of [["A1", 172.2], ["B1", 166.9], ["A2", 183.3], ["B2", 177.6]] as const) {
      expect(Math.abs(more(corner) - pounds)).toBeLessThan(1);
    }
  });

  it("refuses the pump whose connections moved, leaves the pipes alone, and brings every answer back with pump A", () => {
    expect(bay.swap).toEqual({ pipesStayed: true, movedConnections: expect.stringContaining("HWP-1 is 3.937\" away from what it connects to"), notBackAfterPumpA: [] });
  });

  it("says why an answer isn't known, and names the call and its limits for the rest", () => {
    for (const answer of Object.values(bay.b)) {
      expect(answer.says.length).toBeGreaterThan(20);
      if (answer.status !== "not known") expect([answer.call, answer.limits]).toEqual([expect.any(String), expect.any(String)]);
    }
  });

  it("leaves the chosen pump", async () => {
    const last = (out: typeof bay.out) => JSON.stringify(out.batches.flatMap((b) => b.commands).filter((c) => c.type === "set_part_type").at(-1));
    expect(last(bay.out)).toContain("service-bay.pump-b");
    expect(last((await run("A")).out)).toContain("service-bay.pump-a");
  }, 120_000);
});
