// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A VRF branch selector box whose stored type came with power and no refrigerant ports (#575): what each way of joining
 * it says, and its ports added to the type, on boxes already placed and turned. The ports here are made up for the test.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, executeCommand, planCommit, validateModel, withUpgradePolicy, type Changeset, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { defineScript, parts, routes, runScript, sliceModel, units, type ScriptContext } from "../src";
import { searchReference } from "../src/reference";

installFirstPartyAddOns();

const { mm, in: inch } = units;
const TYPE = "sg:vrf-bs-box@1";
const LIQUID = "mechanical.refrigerant_liquid";
const SUCTION = "mechanical.refrigerant_suction";
const current = <T>(work: () => T): T => withUpgradePolicy(() => true, work);

/** As the report has it: power only. */
const box: PartTypeDefinition = {
  familyName: "VRF branch selector", typeName: "Sample", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [], tagFields: ["mark"],
  connectors: [{ id: "p", label: "Power", domain: "electrical", systemKind: "power", position: [0, 200, 150], direction: [0, 1, 0], shape: "round", diameter: 21, voltage: 208, poles: 2, flow: 200 }],
  geometry: [{ kind: "box", center: [0, 0, 150], size: [600, 400, 300] }], symbol: [{ kind: "rect", center: [0, 0], size: [600, 400] }], source: { kind: "script", key: "test.vrf" },
};
function apply(m: ModelState, commands: readonly Command[]): ModelState {
  return current(() => commands.reduce((at, c) => {
    const r = executeCommand(at, c);
    if (!r.ok) throw new Error(`${c.type}: ${r.error.message}`);
    return r.model;
  }, m));
}
const start = () => apply({ modelId: "m575", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "place_part", partId: "a", typeId: TYPE, partType: box, levelId: "L1", position: { x: 5000, y: 5000 }, rotationDeg: 0, mark: "BS-1" },
  { type: "place_part", partId: "b", typeId: TYPE, levelId: "L1", position: { x: 15000, y: 5000 }, rotationDeg: 37, mark: "BS-2" },
] as Command[]);

let n = 0;
async function run(m: ModelState, body: (ctx: ScriptContext) => void): Promise<ModelState> {
  const script = defineScript({ kind: "route", reads: { all: true }, parameters: {}, run(ctx) { body(ctx); ctx.report("done", true); } });
  const before = JSON.stringify(m);
  const out = await runScript(script, { slice: sliceModel(m, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: `vrf-${n += 1}` });
  expect(JSON.stringify(m)).toBe(before);
  return out.kind === "edits" ? apply(m, out.batches.flatMap((b) => b.commands)) : m;
}
const PORTS = [
  { id: "main_liquid", label: "Main liquid", domain: "pipe", systemKind: LIQUID, shape: "round", diameter: inch(0.5), at: [mm(-300), mm(-80), mm(150)], facing: [-1, 0, 0], flowDirection: "in" },
  { id: "main_suction", label: "Main suction", domain: "pipe", systemKind: SUCTION, shape: "round", diameter: inch(0.875), at: [mm(-300), mm(80), mm(150)], facing: [-1, 0, 0], flowDirection: "out" },
  { id: "branch_liquid", label: "Branch liquid", domain: "pipe", systemKind: LIQUID, shape: "round", diameter: inch(0.375), at: [mm(300), mm(-80), mm(150)], facing: [1, 0, 0], flowDirection: "out" },
] as const;
const withPorts = () => run(start(), (ctx) => { parts.addConnectors(ctx, TYPE, PORTS); });
const pipe = (part: string, port: string, kind: string, size: number) => (ctx: ScriptContext) => {
  const from = parts.connectorAt(ctx, part, port);
  routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(inch(size), "copper"), system: { id: `${kind}-${port}`, kind, name: "Line" }, from: { kind: "part", partId: part, connectorId: port }, points: [from.ahead(mm(1500))] });
};
const linkOf = (m: ModelState, id: string, port: string) => {
  const p = m.elements[id];
  const to = p?.kind === "part" ? p.links?.[port] : undefined;
  return to ? m.elements[to.elementId] : undefined;
};

describe("a type with no refrigerant port says so", () => {
  const says = /has no pipe connector at all.*parts\.addConnectors.*already placed/;
  const line = { type: "route_run", idPrefix: "r", levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 12.7, material: "copper" }, system: { id: "liq", kind: LIQUID, name: "Liquid" } } as const;

  it("when a route names a port it lacks", () => {
    const r = current(() => executeCommand(start(), { ...line, from: { kind: "part", partId: "a", connectorId: "main_liquid" }, points: [{ x: 2000, y: 5000 }] } as Command));
    if (r.ok) throw new Error("joined nothing");
    expect(r.error.message).toMatch(/^BS-1 has no connector main_liquid; its connectors are p \(power\)/);
    expect(r.error.message).toMatch(says);
  });

  it("when connect_into names one", () => {
    const m = apply(start(), [{ ...line, elevationMm: 150, points: [{ x: 2000, y: 0 }, { x: 2000, y: 9000 }] } as Command]);
    const r = current(() => executeCommand(m, { type: "connect_into", from: [{ elementId: "a", port: "main_liquid" }], into: "r-s1", idPrefix: "c" }));
    if (r.ok) throw new Error("joined nothing");
    expect(r.error.message).toMatch(says);
  });

  it("when a script reads one, and only when the type really lacks pipe ports", async () => {
    await expect(run(start(), (ctx) => { parts.connectorAt(ctx, "a", "main_liquid"); })).rejects.toThrow(/its connectors are "p"\. .*sg:vrf-bs-box@1.*no pipe or duct connector at all.*parts\.addConnectors/);
    const m = await withPorts();
    await expect(run(m, (ctx) => { parts.connectorAt(ctx, "a", "liquid"); })).rejects.toThrow(/its connectors are "p", "main_liquid", "main_suction", "branch_liquid"\.$/);
  });

  it("is found by the words a person has for it", () => {
    for (const words of ["VRF branch selector ports", "BS box refrigerant connection"]) expect(searchReference(words, 5).map((h) => h.name)).toEqual(expect.arrayContaining([expect.stringMatching(/^(parts\.addConnectors|vrf-branch-box-ports)$/)]));
  });
});

describe("the ports, once added to the type", () => {
  it.each([["a", 0], ["b", 37]] as const)("join their own lines on box %s, placed earlier and turned %s°", async (id, deg) => {
    let m = await withPorts();
    for (const p of PORTS) m = await run(m, pipe(id, p.id, p.systemKind, p.diameter.value / 0.0254));
    for (const p of PORTS) {
      const seg = linkOf(m, id, p.id);
      if (seg?.kind !== "run_segment") throw new Error(`${p.id} isn't joined`);
      const [x, y] = [p.at[0].value * 1000, p.at[1].value * 1000];
      const t = (deg * Math.PI) / 180;
      const where = { x: (id === "a" ? 5000 : 15000) + x * Math.cos(t) - y * Math.sin(t), y: 5000 + x * Math.sin(t) + y * Math.cos(t) };
      expect(Math.min(...[seg.start, seg.end].map((e) => Math.hypot(e.x - where.x, e.y - where.y, e.z - 150)))).toBeLessThan(0.5);
    }
    expect(current(() => validateModel(m))).toEqual([]);
    // Opened again, every join is still there.
    const again = JSON.parse(JSON.stringify(m)) as ModelState;
    expect(PORTS.map((p) => linkOf(again, id, p.id)?.kind)).toEqual(["run_segment", "run_segment", "run_segment"]);
  });

  it("keep the power connector, the shape and the other box as they were", async () => {
    const before = start();
    const after = await withPorts();
    const t = after.elements[TYPE];
    if (t?.kind !== "part_type") throw new Error("no type");
    expect(t.definition.connectors[0]).toEqual(box.connectors[0]);
    expect({ ...t.definition, connectors: [] }).toEqual({ ...(before.elements[TYPE] as typeof t).definition, connectors: [] });
    for (const id of ["a", "b"]) expect(after.elements[id]).toMatchObject({ id, typeId: TYPE, mark: (before.elements[id] as { mark: string }).mark });
  });

  it("keep what is already joined when another port is added later", async () => {
    const m = await run(await withPorts(), pipe("a", "main_liquid", LIQUID, 0.5));
    const more = await run(m, (ctx) => { parts.addConnectors(ctx, "BS-1", [{ ...PORTS[2], id: "branch_liquid_2", at: [mm(300), mm(0), mm(150)] }]); });
    expect(linkOf(more, "a", "main_liquid")).toEqual(linkOf(m, "a", "main_liquid"));
    expect(current(() => validateModel(more))).toEqual([]);
  });

  it.each([["the other refrigerant line", "main_liquid", SUCTION], ["unnamed refrigerant", "main_liquid", "refrigerant"], ["chilled water", "main_suction", "chilled_water_supply"]])("refuse %s, and change nothing", async (_what, port, kind) => {
    await expect(run(await withPorts(), pipe("a", port, kind, 0.5))).rejects.toThrow(/refrigerant (liquid|suction); this run is Line/);
  });

  it("go in and come out in one undo", () => {
    const m = start();
    const type = m.elements[TYPE];
    if (type?.kind !== "part_type") throw new Error("no type");
    const log: Changeset[] = [];
    const save = (at: ModelState, command: Command) => {
      const d = current(() => planCommit(at, [], { idempotencyKey: `k${log.length}`, baseRevision: at.revision, actor: { id: "agent:test", name: "Test", kind: "agent" }, command }, () => "2027-01-01T00:00:00.000Z", log));
      if (!d.ok) throw new Error(d.error.message);
      log.push(d.changeset);
      return d.model;
    };
    const port = { id: "main_liquid", label: "Main liquid", domain: "pipe", systemKind: LIQUID, position: [-300, 0, 150], direction: [-1, 0, 0], shape: "round", diameter: 12.7 } as const;
    const saved = save(m, { type: "save_part_types", label: "Ports", preserveInstanceParams: true, types: [{ typeId: TYPE, definition: { ...type.definition, connectors: [...type.definition.connectors, port] } }] } as unknown as Command);
    const undone = save(saved, { type: "undo", revision: saved.revision }).elements[TYPE];
    expect(undone?.kind === "part_type" && undone.definition.connectors.map((c) => c.id)).toEqual(["p"]);
  });
});
