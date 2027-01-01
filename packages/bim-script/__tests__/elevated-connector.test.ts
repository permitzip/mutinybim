// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A box below a pipe, connected sideways at the pipe's height from a nozzle drawn on its top (#581). A port up there
 * with nothing drawn to hold it is still refused, and one on the nozzle pointing into it is still reported.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, executeCommand, partConnectorWarnings, placedConnectorProblems, planCommit, validateModel, withUpgradePolicy, type Changeset, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { loadSolidEngine } from "../../bim-mcp/src/render/solid-engine";
import { defineScript, parts, routes, runScript, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();
beforeAll(() => loadSolidEngine());

const { mm } = units;
const TYPE = "project:tank";
const CHW = "chilled_water_supply";
const current = <T>(work: () => T): T => withUpgradePolicy(() => true, work);

interface Shape {
  /** Where the nozzle stands along the body, mm; null draws none. */
  readonly nozzle?: number | null;
  readonly at?: readonly [number, number, number];
  readonly facing?: readonly [number, number, number];
  /** A thin rod at a far corner, as tall as the nozzle. */
  readonly rod?: boolean;
}
/** A 600 x 400 x 500 mm box, a 100 mm nozzle 500 mm up from its top, and an 80 mm port at 900 mm on the nozzle's side. */
function tank({ nozzle = 0, at = [50, 0, 900], facing = [1, 0, 0], rod = false }: Shape = {}): PartTypeDefinition {
  const b = parts.part("Tank", { category: "mechanical_equipment", type: "Sample" });
  b.box({ length: mm(600), width: mm(400), height: mm(500) });
  if (nozzle !== null) b.cylinder({ diameter: mm(100), height: mm(500) }, { x: mm(nozzle), base: mm(500) });
  if (rod) b.cylinder({ diameter: mm(30), height: mm(500) }, { x: mm(-280), y: mm(180), base: mm(500) });
  b.connectorAt({ id: "out", label: "Out", domain: "pipe", systemKind: CHW, shape: "round", diameter: mm(80), at: [mm(at[0]), mm(at[1]), mm(at[2])], facing: [...facing] });
  return b.build();
}
function apply(m: ModelState, commands: readonly Command[]): ModelState {
  return current(() => commands.reduce((a, c) => {
    const r = executeCommand(a, c);
    if (!r.ok) throw new Error(`${c.type}: ${r.error.message}`);
    return r.model;
  }, m));
}
const placed = (definition: PartTypeDefinition, rotationDeg = 0) => apply({ modelId: "m581", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "place_part", partId: "t1", typeId: TYPE, partType: definition, levelId: "L1", position: { x: 5000, y: 5000 }, rotationDeg, mark: "T-1" },
] as Command[]);

let n = 0;
async function run(m: ModelState, body: (ctx: ScriptContext) => void): Promise<readonly Command[]> {
  const script = defineScript({ kind: "route", reads: { all: true }, parameters: {}, run(ctx) { body(ctx); ctx.report("done", true); } });
  const before = JSON.stringify(m);
  const out = await runScript(script, { slice: sliceModel(m, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: `t581-${n += 1}` });
  expect(JSON.stringify(m)).toBe(before);
  return out.kind === "edits" ? out.batches.flatMap((b) => b.commands) : [];
}
const pipeFrom = (ctx: ScriptContext) => {
  const end = parts.connectorAt(ctx, "t1", "out");
  routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(mm(80), "steel"), system: { id: "chw", kind: CHW, name: "Chilled water" }, from: { kind: "part", partId: "t1", connectorId: "out" }, points: [end.ahead(mm(2000))] });
};
const linked = (m: ModelState) => {
  const p = m.elements["t1"];
  const to = p?.kind === "part" ? p.links?.["out"] : undefined;
  return to ? m.elements[to.elementId] : undefined;
};
const problems = (d: PartTypeDefinition) => placedConnectorProblems(d).map((p) => p.message);

describe("a side port raised above the body on a drawn nozzle", () => {
  it.each([0, -200, 200])("reads clean with the nozzle %s mm along the body", (x) => {
    const d = tank({ nozzle: x, at: [x + 50, 0, 900] });
    expect([partConnectorWarnings(d), problems(d)]).toEqual([[], []]);
  });

  it("reads clean on a stored type drawn as a plain box and cylinder, and one pointing back is still reported", () => {
    const stored = (x: number): PartTypeDefinition => ({
      familyName: "Tank", typeName: "Stored", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [], tagFields: ["mark"],
      connectors: [{ id: "out", label: "Out", domain: "pipe", systemKind: CHW, position: [x, 0, 900], direction: [1, 0, 0], shape: "round", diameter: 80 }],
      geometry: [{ kind: "box", center: [0, 0, 250], size: [600, 400, 500] }, { kind: "cylinder", center: [-200, 0, 750], axis: "z", radius: 50, height: 500 }],
      symbol: [{ kind: "rect", center: [0, 0], size: [600, 400] }], source: { kind: "script", key: "test.tank" },
    }) as PartTypeDefinition;
    expect([partConnectorWarnings(stored(-150)), problems(stored(-150))]).toEqual([[], []]);
    expect(problems(stored(-250))).toEqual([expect.stringMatching(/^faces into the part/)]);
  });

  it.each([0, 90, 37])("takes a pipe at its own height with the tank turned %s°", async (deg) => {
    const m = placed(tank({ nozzle: -200, at: [-150, 0, 900] }), deg);
    const after = apply(m, await run(m, pipeFrom));
    const seg = linked(after);
    if (seg?.kind !== "run_segment") throw new Error("not joined");
    const t = (deg * Math.PI) / 180;
    const where = { x: 5000 - 150 * Math.cos(t), y: 5000 - 150 * Math.sin(t) };
    expect(Math.min(...[seg.start, seg.end].map((e) => Math.hypot(e.x - where.x, e.y - where.y, e.z - 900)))).toBeLessThan(0.5);
    expect(Math.atan2(seg.end.y - seg.start.y, seg.end.x - seg.start.x)).toBeCloseTo(t, 6);
    expect(current(() => validateModel(after))).toEqual([]);
    const again = JSON.parse(JSON.stringify(after)) as ModelState;
    expect(linked(again)?.kind).toBe("run_segment");
  });

  it("is undone with its pipe in one step", async () => {
    const m = placed(tank());
    const [command] = await run(m, pipeFrom);
    const log: Changeset[] = [];
    const save = (at: ModelState, c: Command) => {
      const d = current(() => planCommit(at, [], { idempotencyKey: `k${log.length}`, baseRevision: at.revision, actor: { id: "agent:test", name: "Test", kind: "agent" }, command: c }, () => "2027-01-01T00:00:00.000Z", log));
      if (!d.ok) throw new Error(d.error.message);
      log.push(d.changeset);
      return d.model;
    };
    if (!command) throw new Error("no command");
    const saved = save(m, command);
    expect(linked(saved)?.kind).toBe("run_segment");
    expect(linked(save(saved, { type: "undo", revision: saved.revision } as Command))).toBeUndefined();
  });
});

describe("what is still refused", () => {
  const off = /off the part's own body, so a run joined there would end in the air/;

  it.each([
    ["with nothing drawn up there", { nozzle: null, at: [300, 0, 900] as const }],
    ["on the face of the box around a far rod", { nozzle: null, at: [300, 0, 900] as const, rod: true }],
    ["in open air beside a far rod", { nozzle: null, at: [0, 0, 900] as const, rod: true }],
  ])("a port %s", async (_what, shape) => {
    const d = tank(shape);
    expect(partConnectorWarnings(d)).toHaveLength(1);
    expect(problems(d)).toEqual([expect.stringMatching(/outside the part's own body.*draw the stub it stands on/)]);
    const m = placed(d);
    await expect(run(m, pipeFrom)).rejects.toThrow(off);
  });

  it("a port on the nozzle pointing back into it", () => {
    expect(problems(tank({ nozzle: 200, at: [150, 0, 900] }))).toEqual([expect.stringMatching(/^faces into the part/)]);
  });

  it("a pipe of a service the port doesn't carry", async () => {
    const m = placed(tank());
    await expect(run(m, (ctx) => {
      routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(mm(80), "steel"), system: { id: "gas", kind: "natural_gas", name: "Gas" }, from: { kind: "part", partId: "t1", connectorId: "out" }, points: [parts.connectorAt(ctx, "t1", "out").ahead(mm(2000))] });
    })).rejects.toThrow(/chilled water/i);
  });

  it("leaves a port set low beside a part as it was", () => {
    // Open space inside the box around a part's shapes still counts as the part, up to the body's top.
    const d = tank({ nozzle: 0, at: [0, 150, 300], facing: [0, 1, 0] });
    expect(problems(d).join(" ")).not.toMatch(/outside the part/);
  });
});
