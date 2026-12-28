/** @jest-environment node */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, checkScriptOutput, cost, defineScript, runScript, sliceModel, units, type ScriptContext, type ScriptDefinition } from "../src";

/**
 * #2261 later step 2 in the kit: `cost.gates`, `cost.compareGates` and
 * `cost.gateComparisonBlock`. A room's design record frozen, a partition
 * built on site, the as-built frozen on its own copy. Spec edges: a partial
 * read refused, unknown options refused, a missing gate and the same gate
 * twice refused, and a bad price spec refused before any read.
 */
const execute = (model: ModelState, script: ScriptDefinition) =>
  runScript(script, { slice: sliceModel(model, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: "sample" });

const BY = { provider: "unsigned", subject: "reviewer", kind: "person", displayName: "R. Example" } as const;
let model: ModelState;

beforeAll(async () => {
  const empty: ModelState = { modelId: "gates", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const script = defineScript({
    kind: "layout",
    reads: { all: true },
    parameters: {},
    run(ctx) {
      const ft = units.ft;
      const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
      const level = building.level(ctx, { id: "L1", name: "L1", elevation: ft(0) });
      const outline = [at(0, 0), at(30, 0), at(30, 20), at(0, 20)];
      outline.forEach((from, i) => building.wall(ctx, { level, from, to: outline[(i + 1) % 4]!, thickness: units.in(6), height: ft(10) }));
      ctx.edit({ type: "freeze_stage", gateId: "gate-cd", stageId: "construction_documents", label: "Design record", frozenBy: BY, frozenAt: "2026-11-02T15:00:00.000Z" });
      building.wall(ctx, { level, from: at(12, 0), to: at(12, 20), thickness: units.in(4), height: ft(10) });
      ctx.edit({ type: "freeze_stage", gateId: "gate-ab", stageId: "occupancy", lineageId: "as-built", label: "As built", frozenBy: BY, frozenAt: "2026-12-01T15:00:00.000Z" });
    },
  });
  let built: ModelState | undefined;
  const checked = checkScriptOutput(empty, await execute(empty, script), { features: serverProtocol().features, pictures: false, onAfterEdits(m) { built = m; } });
  if (!checked.ok || !built) throw new Error("The gate fixture did not build.");
  model = built;
}, 120_000);

async function read<T>(body: (ctx: ScriptContext) => T, reads: ScriptDefinition["manifest"]["reads"] = { all: true }): Promise<T> {
  let out: T | undefined;
  const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) { out = body(ctx); ctx.report("done", true); } });
  await execute(model, script);
  return out as T;
}

async function refusal(body: (ctx: ScriptContext) => unknown, reads: ScriptDefinition["manifest"]["reads"] = { all: true }): Promise<string> {
  const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) { body(ctx); } });
  try {
    await execute(model, script);
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error("Expected a refusal.");
}

describe("#2261 cost.gates and cost.compareGates", () => {
  it("lists both gates, oldest first, intact", async () => {
    const gates = await read((ctx) => cost.gates(ctx));
    expect(gates.map((g) => [g.id, g.label, g.lineageId, g.frozenBy, g.intact])).toEqual([
      ["gate-cd", "Design record", "main", "R. Example", true],
      ["gate-ab", "As built", "as-built", "R. Example", true],
    ]);
  });

  it("compares the design record with the as-built: one more wall, its length and face area", async () => {
    const cmp = await read((ctx) => cost.compareGates(ctx, { from: "gate-cd", to: "gate-ab" }));
    expect(cmp.from.id).toBe("gate-cd");
    expect(cmp.to.id).toBe("gate-ab");
    expect(cmp.sameLineage).toBe(false);
    const by = (measure: string) => cmp.lines.find((l) => l.measure === measure);
    expect(by("qto.count")).toMatchObject({ before: 4, after: 5, delta: 1 });
    expect(by("qto.length")?.delta).toBeCloseTo(6.096, 6);
    expect(by("qto.area_gross")?.delta).toBeCloseTo(18.5806, 3);
    expect(cmp.cost).toEqual([]);
  });

  it("places a live block that stores only the two gate ids", () => {
    expect(cost.gateComparisonBlock({ from: "gate-cd", to: "gate-ab" })).toEqual({ template: "kernel.gate_comparison", options: { from: "gate-cd", to: "gate-ab" } });
    expect(() => cost.gateComparisonBlock({ from: "gate-cd", to: "gate-cd" })).toThrow(/two different gates/);
    expect(() => cost.gateComparisonBlock({ from: "gate-cd", to: "a,b" })).toThrow(/names one gate/);
    expect(() => cost.gateComparisonBlock({ from: "gate-cd", to: "gate-ab", added: [] } as never)).toThrow(/added/);
  });

  it("refuses a partial read, unknown options, a missing gate, the same gate twice and a bad price", async () => {
    expect(await refusal((ctx) => cost.gates(ctx), { levels: true, kinds: ["wall", "gate"] })).toMatch(/cost.gates needs (a complete working model|the whole model)/);
    expect(await refusal((ctx) => cost.compareGates(ctx, { from: "gate-cd", to: "gate-zz" }))).toBe("cost.compareGates: Not compared: there is no gate gate-zz in this model.");
    expect(await refusal((ctx) => cost.compareGates(ctx, { from: "gate-cd", to: "gate-cd" }))).toBe("cost.compareGates: Name two different gates; both are gate-cd.");
    expect(await refusal((ctx) => cost.compareGates(ctx, { form: "gate-cd" } as never))).toMatch(/form/);
    expect(await refusal((ctx) => cost.compareGates(ctx, { from: "gate-cd", to: "gate-ab", form: 1 } as never))).toMatch(/form/);
    expect(await refusal((ctx) => cost.compareGates(ctx, { from: "gate-cd" } as never))).toBe("cost.compareGates: to must be a gate's record id, as cost.gates lists it.");
    expect(await refusal((ctx) => cost.compareGates(ctx, { from: "gate-cd", to: "gate-ab", price: { sourceId: "book" } as never }))).toBe("cost.compareGates: price needs sourceId (your price list) and reader (the party reading it).");
    expect(await refusal((ctx) => cost.compareGates(ctx, { from: "gate-cd", to: "gate-ab", price: { sourceId: "book.none", reader: "owner" } }))).toMatch(/^cost.compareGates: .*book.none/);
  });
});
