/**
 * @jest-environment node
 *
 * Regression & integration tests for all 7 live MCP flex bugs (#209) and
 * script-exposed configurable plumbing code rules (#206) using self-contained
 * commercial plumbing & HVAC test fixtures matching every Showcase failure mode.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import {
  DEFAULT_SETTINGS,
  elementsOfKind,
  executeCommand,
  len3,
  levelElevationOf,
  sub3,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type ParamDef,
  type PartTypeDefinition,
  type Revision,
} from "@permitzip/bim-kernel";
import {
  defineScript,
  kitDeclarations,
  mechanical,
  plumbing,
  runScript,
  searchReference,
  sliceModel,
  units,
  type ScriptDefinition,
  type ScriptOutput,
} from "@permitzip/bim-script";

installFirstPartyAddOns();

const FT = 304.8;
const IN = 25.4;
const numParam = (name: string, label: string): ParamDef => ({ name, label, kind: "number", unit: "none" });
const textParam = (name: string, label: string): ParamDef => ({ name, label, kind: "text" });

function runCmds(model: ModelState, cmds: readonly Command[]): ModelState {
  let cur = model;
  withUpgradePolicy(
    () => true,
    () => {
      for (const cmd of cmds) {
        const res = executeCommand(cur, cmd);
        if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
        cur = res.model;
      }
    },
  );
  return cur;
}

function emptyModel(modelId = "ws5-flex-test"): ModelState {
  const base: ModelState = {
    modelId,
    revision: 0 as Revision,
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  return runCmds(base, [{ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 }]);
}

function applyOutput(model: ModelState, output: ScriptOutput): ModelState {
  if (output.kind !== "edits") return model;
  const all: Command[] = [];
  for (const batch of output.batches) all.push(...batch.commands);
  return runCmds(model, all);
}

function reportValue<T>(output: ScriptOutput, label: string): T {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}'`);
  return row.value as T;
}

async function execScript(
  model: ModelState,
  script: ScriptDefinition,
): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const output = await withUpgradePolicy(
    () => true,
    () =>
      runScript(script, {
        slice,
        values: {},
        scriptHash: "sha256:ws5-flex-test",
      }),
  );
  return { output, model: applyOutput(model, output) };
}

function buildFlexFixtureModel(): ModelState {
  let m = emptyModel("ws5-flex-commercial");

  const meterType: PartTypeDefinition = {
    familyName: "Water Meter",
    typeName: '2"',
    category: "pipe_accessory",
    typeParams: [textParam("default_connection_type", "Starter Code")],
    typeValues: { default_connection_type: "MTR" },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [
      { id: "in", label: "In", domain: "pipe", systemKind: "domestic_cold_water", position: [-150, 0, 0], direction: [-1, 0, 0], shape: "round", diameter: 2 * IN, flowDirection: "in" },
      { id: "out", label: "Out", domain: "pipe", systemKind: "domestic_cold_water", position: [150, 0, 0], direction: [1, 0, 0], shape: "round", diameter: 2 * IN, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [300, 150, 150] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [300, 150] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };

  const etType: PartTypeDefinition = {
    familyName: "Thermal Expansion Tank",
    typeName: "10 gal",
    category: "pipe_accessory",
    typeParams: [textParam("default_connection_type", "Starter Code")],
    typeValues: { default_connection_type: "ET" },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [
      { id: "in", label: "Inlet", domain: "pipe", systemKind: "domestic_cold_water", position: [0, 0, 0], direction: [0, 0, -1], shape: "round", diameter: 0.75 * IN, flowDirection: "in" },
    ],
    geometry: [{ kind: "cylinder", center: [0, 0, 300], radius: 150, height: 600, axis: "z" }],
    symbol: [{ kind: "circle", center: [0, 0], radius: 150 }],
    source: { kind: "builtin", libraryVersion: "test" },
  };

  const wcType: PartTypeDefinition = {
    familyName: "Water Closet (Flush Valve)",
    typeName: "1.28 GPF",
    category: "plumbing_fixture",
    typeParams: [numParam("wsfu_cold", "WSFU Cold"), numParam("dfu", "DFU")],
    typeValues: { wsfu_cold: 10, dfu: 25 },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [
      { id: "cw", label: "CW", domain: "pipe", systemKind: "domestic_cold_water", position: [0, 0, 400], direction: [0, 0, -1], shape: "round", diameter: 1 * IN, flowDirection: "in" },
      { id: "waste", label: "Waste", domain: "pipe", systemKind: "sanitary", position: [0, 0, 0], direction: [0, 0, -1], shape: "round", diameter: 2 * IN, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 200], size: [400, 500, 400] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [400, 500] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };

  const gasMeterType: PartTypeDefinition = {
    familyName: "Gas Meter",
    typeName: "Commercial",
    category: "pipe_accessory",
    typeParams: [textParam("plumbing_source", "Plumbing Source"), textParam("default_connection_type", "Starter Code")],
    typeValues: { plumbing_source: "gas_meter", default_connection_type: "GR" },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [
      { id: "out", label: "Gas Out", domain: "pipe", systemKind: "natural_gas", position: [150, 0, 0], direction: [1, 0, 0], shape: "round", diameter: 2 * IN, flowDirection: "out" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [300, 200, 300] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [300, 200] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };

  const gasWhType: PartTypeDefinition = {
    familyName: "Gas Water Heater",
    typeName: "199 MBH",
    category: "plumbing_fixture",
    typeParams: [numParam("gas_input_mbh", "Gas Input MBH"), textParam("heater_kind", "Heater Kind")],
    typeValues: { gas_input_mbh: 199, heater_kind: "gas_tankless" },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [
      { id: "gas", label: "Gas", domain: "pipe", systemKind: "natural_gas", position: [-150, 0, 0], direction: [-1, 0, 0], shape: "round", diameter: 0.75 * IN, flowDirection: "in" },
    ],
    geometry: [{ kind: "box", center: [0, 0, 500], size: [400, 400, 1000] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [400, 400] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };

  const cleanoutType: PartTypeDefinition = {
    familyName: "Floor Cleanout",
    typeName: '4"',
    category: "pipe_accessory",
    typeParams: [textParam("default_connection_type", "Starter Code")],
    typeValues: { default_connection_type: "FCO" },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [
      { id: "in", label: "In", domain: "pipe", systemKind: "sanitary", position: [-120, 0, 0], direction: [-1, 0, 0], shape: "round", diameter: 4 * IN, flowDirection: "in" },
      { id: "out", label: "Out", domain: "pipe", systemKind: "sanitary", position: [120, 0, 0], direction: [1, 0, 0], shape: "round", diameter: 4 * IN, flowDirection: "out" },
    ],
    geometry: [{ kind: "cylinder", center: [0, 0, 0], radius: 80, height: 200, axis: "z" }],
    symbol: [{ kind: "circle", center: [0, 0], radius: 80 }],
    source: { kind: "builtin", libraryVersion: "test" },
  };

  // 1. DCW system with MTR-1 (water meter source), ET-1 (expansion tank), and two WCs (20 WSFU)
  m = runCmds(m, [
    { type: "place_part", partId: "mtr-1", typeId: "pt-mtr", partType: meterType, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, mark: "MTR-1", values: {} },
    { type: "place_part", partId: "et-1", typeId: "pt-et", partType: etType, levelId: "lvl-1", position: { x: 10 * FT, y: 5 * FT }, offsetMm: 2 * FT, rotationDeg: 0, mark: "ET-1", values: {} },
    { type: "place_part", partId: "wc-1", typeId: "pt-wc", partType: wcType, levelId: "lvl-1", position: { x: 20 * FT, y: 4 * FT }, offsetMm: 0, rotationDeg: 0, mark: "WC-1", values: {} },
    { type: "place_part", partId: "wc-2", typeId: "pt-wc", levelId: "lvl-1", position: { x: 26 * FT, y: 0 }, offsetMm: 0, rotationDeg: 0, mark: "WC-2", values: {} },
    {
      type: "route_run",
      idPrefix: "dcw-in",
      levelId: "lvl-1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 2 * IN, material: "copper" },
      system: { id: "sys-dcw", kind: "domestic_cold_water", name: "Domestic Cold Water" },
      points: [{ x: -5 * FT, y: 0, elevationMm: 0 }],
      to: { kind: "part", partId: "mtr-1", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-main",
      levelId: "lvl-1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 1.5 * IN, material: "copper" },
      system: { id: "sys-dcw", kind: "domestic_cold_water", name: "Domestic Cold Water" },
      from: { kind: "part", partId: "mtr-1", connectorId: "out" },
      points: [{ x: 26 * FT, y: 0, elevationMm: 0 }],
      to: { kind: "part", partId: "wc-2", connectorId: "cw" },
    },
    {
      type: "set_system_design",
      systemId: "sys-dcw",
      design: { pipe: { supplyPressurePsi: 65, minFixturePressurePsi: 25, demandCurve: "ipc_e_valve" } },
    },
  ]);
  const dcwMainSeg = elementsOfKind(m.elements, "run_segment").find((s) => s.id.startsWith("dcw-main") && Math.abs(s.end.x - s.start.x) > 10 * FT)!;
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "dcw-wc1",
      levelId: "lvl-1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 1 * IN, material: "copper" },
      elevationMm: 0,
      system: { id: "sys-dcw", kind: "domestic_cold_water", name: "Domestic Cold Water" },
      from: { kind: "run_branch", segmentId: dcwMainSeg.id },
      points: [
        { x: 20 * FT, y: 0 },
        { x: 20 * FT, y: 4 * FT },
      ],
      to: { kind: "part", partId: "wc-1", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-et",
      levelId: "lvl-1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 0.75 * IN, material: "copper" },
      elevationMm: 0,
      system: { id: "sys-dcw", kind: "domestic_cold_water", name: "Domestic Cold Water" },
      from: { kind: "run_branch", segmentId: dcwMainSeg.id },
      points: [
        { x: 10 * FT, y: 0 },
        { x: 10 * FT, y: 5 * FT },
      ],
      to: { kind: "part", partId: "et-1", connectorId: "in" },
    },
  ]);

  // 2. Fuel Gas system drawn oversized at 2" -> sizing proposes downsizing (regression for Bug #3 apply=0!)
  m = runCmds(m, [
    { type: "place_part", partId: "gm-1", typeId: "pt-gm", partType: gasMeterType, levelId: "lvl-1", position: { x: 0, y: 20 * FT }, offsetMm: 0, rotationDeg: 0, mark: "GM-1", values: {} },
    { type: "place_part", partId: "wh-1", typeId: "pt-wh", partType: gasWhType, levelId: "lvl-1", position: { x: 30 * FT, y: 20 * FT }, offsetMm: 0, rotationDeg: 0, mark: "WH-1", values: {} },
    {
      type: "route_run",
      idPrefix: "gas-main",
      levelId: "lvl-1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 2 * IN, material: "black_steel" },
      system: { id: "sys-gas", kind: "natural_gas", name: "Natural Gas" },
      from: { kind: "part", partId: "gm-1", connectorId: "out" },
      points: [
        { x: 15 * FT, y: 20 * FT, elevationMm: 0 },
        { x: 15 * FT, y: 24 * FT, elevationMm: 0 },
        { x: 28 * FT, y: 24 * FT, elevationMm: 0 },
        { x: 28 * FT, y: 20 * FT, elevationMm: 0 },
      ],
      to: { kind: "part", partId: "wh-1", connectorId: "gas" },
    },
    {
      type: "set_system_design",
      systemId: "sys-gas",
      design: { pipe: { inletPressureInWc: 7, allowableDropInWc: 0.5, gasType: "natural" } },
    },
  ]);

  // 3. Sanitary system with:
  //    - a short 1.3 ft horizontal stub between two elbows (fits 2" elbows needing 1.18 ft, refuses 4" elbows when upsizing — exact Bug #4a!)
  //    - a long 40 ft + 39 ft bend with an existing cleanout 250 mm away (Bug #5 cleanout overlap!)
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "san-stub",
      levelId: "lvl-1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 2 * IN, material: "pvc" },
      elevationMm: -2 * FT,
      system: { id: "sys-san", kind: "sanitary", name: "Sanitary" },
      from: { kind: "part", partId: "wc-1", connectorId: "waste" },
      points: [
        { x: 21.3 * FT, y: 4 * FT }, // 1.3 ft short stub between elbows!
        { x: 21.3 * FT, y: 40 * FT },
        { x: 60 * FT, y: 40 * FT },
      ],
    },
    {
      type: "place_part",
      partId: "fco-1",
      typeId: "pt-fco",
      partType: cleanoutType,
      levelId: "lvl-1",
      position: { x: 21.3 * FT, y: 40 * FT - 250 },
      offsetMm: -2 * FT,
      rotationDeg: 0,
      mark: "FCO-1",
      values: {},
    },
  ]);

  // 4. Supply Air duct system with a short 1.75 ft segment between elbows (fits 10"x8", refuses 16"x12") AND a long contiguous duct stretch (Bug #4b!)
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "sa-run",
      levelId: "lvl-1",
      domain: "duct",
      size: { shape: "rect", width: 10 * IN, height: 8 * IN },
      elevationMm: 9 * FT,
      system: { id: "sys-sa", kind: "supply_air", name: "Supply Air" },
      points: [
        { x: 0, y: 50 * FT },
        { x: 15 * FT, y: 50 * FT },
        { x: 15 * FT, y: 51.75 * FT }, // 1.75 ft short stub between elbows!
        { x: 35 * FT, y: 51.75 * FT },
        { x: 35 * FT, y: 65 * FT },
      ],
    },
  ]);
  // Give the supply duct segments 1200 CFM flow so duct sizing proposes upsizing!
  const nextEls = { ...m.elements };
  for (const s of elementsOfKind(m.elements, "run_segment")) {
    if (s.systemId === "sys-sa") nextEls[s.id] = { ...s, flow: 1200 };
  }
  m = { ...m, elements: nextEls };

  return m;
}

describe("WS-5 (#209): 7 live MCP flex bugs + configurable code rules", () => {
  const model = buildFlexFixtureModel();

  test("Bugs #1 & #2: waterReport('sys-dcw') returns real non-zero totalWsfu, recognizes MTR-1 as source, and excludes MTR-1 & ET-1 from fixture-unit warnings", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["level", "room", "mep_system", "run_segment", "run_fitting", "part", "part_type", "service_catalog"] },
      run(ctx) {
        ctx.report("dcw", plumbing.waterReport(ctx, "sys-dcw"));
      },
    });
    const { output } = await execScript(model, script);
    const dcw = reportValue<ReturnType<typeof plumbing.waterReport>>(output, "dcw");

    expect(dcw.designGpm).not.toBeNull();
    expect(dcw.designGpm ?? 0).toBeGreaterThan(0);
    expect(dcw.totalWsfu).toBe(20);

    const msgs = dcw.issues.map((i) => i.message);
    expect(msgs.some((msg) => /No water source is connected/i.test(msg))).toBe(false);
    expect(msgs.some((msg) => /MTR-1.*no water supply fixture units/i.test(msg))).toBe(false);
    expect(msgs.some((msg) => /ET-1.*no water supply fixture units/i.test(msg))).toBe(false);
  });

  test("Bug #3: plumbing.sizeSystem('sys-gas', { fuelGasEdition: '2021', apply: true }) applies proposed gas pipe sizes (appliedCount > 0)", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["level", "mep_system", "run_segment", "run_fitting", "part", "part_type", "service_catalog"] },
      run(ctx) {
        const { raw: _raw, ...summary } = plumbing.sizeSystem(ctx, "sys-gas", { fuelGasEdition: "2021", apply: true });
        ctx.report("out", summary);
      },
    });
    const { output } = await execScript(model, script);
    const out = reportValue<ReturnType<typeof plumbing.sizeSystem>>(output, "out");
    expect(out.calcId).toBe("plumbing.gas_system");
    expect(out.changes.length).toBeGreaterThan(0);
    expect(out.applied).toBe(true);
    expect(out.appliedCount).toBeGreaterThan(0);
    expect(out.changes.some((c) => c.applied)).toBe(true);
    expect(
      output.kind === "edits" &&
        output.batches.some((b) => b.commands.some((c) => c.type === "set_pipe_sizes")),
    ).toBe(true);
  });

  test("Bug #4a: plumbing.sizeSystem('sys-san', { apply: true }) survives short 1 ft stubs without crashing and skips unresizable stubs cleanly", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["level", "mep_system", "run_segment", "run_fitting", "part", "part_type", "service_catalog"] },
      run(ctx) {
        const { raw: _raw, ...summary } = plumbing.sizeSystem(ctx, { system: "sys-san", plumbingEdition: "2021", apply: true });
        ctx.report("out", summary);
      },
    });
    const { output } = await execScript(model, script);
    const out = reportValue<ReturnType<typeof plumbing.sizeSystem>>(output, "out");
    expect(out.calcId).toBe("plumbing.size_system");
    expect(Array.isArray(out.skipped)).toBe(true);
    if (out.appliedCount === 0) throw new Error(`Sanitary 0 applied: ${JSON.stringify({ changes: out.changes, skipped: out.skipped, issues: out.issues, findings: out.findings })}`);
    expect(out.appliedCount).toBeGreaterThan(0);
  });

  test("Bug #4b: mechanical.sizeDucts({ system: 'sys-sa', apply: true }) groups contiguous stretches and survives short stubs without crashing", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["level", "mep_system", "run_segment", "run_fitting", "part", "part_type", "service_catalog"] },
      run(ctx) {
        ctx.report("out", mechanical.sizeDucts(ctx, { system: "sys-sa", apply: true }));
      },
    });
    const { output } = await execScript(model, script);
    const out = reportValue<ReturnType<typeof mechanical.sizeDucts>>(output, "out");
    expect(out.systemId).toBe("sys-sa");
    expect(out.segments.length).toBeGreaterThan(0);
    expect(out.appliedCount).toBeGreaterThan(0);
    expect(out.appliedCount + out.skipped.length).toBeGreaterThan(0);
  });

  test("Bug #5: plumbing.proposeCleanouts({ system: 'sys-san', apply: true }) deduplicates overlaps with existing cleanouts and between proposals", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["level", "mep_system", "run_segment", "run_fitting", "part", "part_type", "service_catalog"] },
      run(ctx) {
        ctx.report("out", plumbing.proposeCleanouts(ctx, { system: "sys-san", apply: true }));
      },
    });
    const { output, model: updated } = await execScript(model, script);
    const out = reportValue<ReturnType<typeof plumbing.proposeCleanouts>>(output, "out");
    expect(out.spots.length).toBeGreaterThanOrEqual(0);

    const cleanoutPositions: Array<{ id: string; pt: { x: number; y: number; z: number } }> = [];
    for (const p of elementsOfKind(updated.elements, "part")) {
      const pt = updated.elements[p.typeId];
      const name = pt?.kind === "part_type" ? `${pt.definition.familyName} ${pt.definition.typeName}` : "";
      if (/cleanout/i.test(name) || /cleanout/i.test(p.typeId) || /^(FCO|WCO|CO)(?:[-_\s]|\d|$)/i.test(p.mark)) {
        cleanoutPositions.push({
          id: p.id,
          pt: { x: p.position.x, y: p.position.y, z: levelElevationOf(updated.elements, p.levelId) + p.offsetMm },
        });
      }
    }
    for (const f of elementsOfKind(updated.elements, "run_fitting")) {
      if (/cleanout/i.test(f.family ?? "")) {
        cleanoutPositions.push({
          id: f.id,
          pt: { x: f.position.x, y: f.position.y, z: levelElevationOf(updated.elements, f.levelId) + f.position.z },
        });
      }
    }
    for (let i = 0; i < cleanoutPositions.length; i += 1) {
      for (let j = i + 1; j < cleanoutPositions.length; j += 1) {
        const d = len3(sub3(cleanoutPositions[i]!.pt, cleanoutPositions[j]!.pt));
        expect(d).toBeGreaterThanOrEqual(550);
      }
    }
  });

  test("Bug #6: searchReference('plumbing.') and searchReference('mechanical.') return all functions in those namespaces", () => {
    const plumbingHits = searchReference("plumbing.");
    expect(plumbingHits.length).toBeGreaterThanOrEqual(10);
    expect(plumbingHits.some((h) => h.kind === "function" && h.name === "plumbing.sizeSystem")).toBe(true);
    expect(plumbingHits.some((h) => h.kind === "function" && h.name === "plumbing.waterReport")).toBe(true);
    expect(plumbingHits.some((h) => h.kind === "function" && h.name === "plumbing.getCodeRules")).toBe(true);
    expect(plumbingHits.some((h) => h.kind === "function" && h.name === "plumbing.configureCodeRules")).toBe(true);

    const mechanicalHits = searchReference("mechanical.");
    expect(mechanicalHits.length).toBeGreaterThanOrEqual(5);
    expect(mechanicalHits.some((h) => h.kind === "function" && h.name === "mechanical.sizeDucts")).toBe(true);

    const wildcardHits = searchReference("plumbing.*");
    expect(wildcardHits.length).toBeGreaterThanOrEqual(10);
  });

  test("Bug #7a: sliceModel auto-hydrates referenced part_type elements when reads.kinds omits 'part_type'", async () => {
    const sliced = sliceModel(model, {
      kinds: ["level", "mep_system", "run_segment", "run_fitting", "part"],
    });
    const partsInSlice = elementsOfKind(sliced.elements, "part");
    expect(partsInSlice.length).toBeGreaterThan(0);
    for (const p of partsInSlice) {
      expect(sliced.elements[p.typeId]?.kind).toBe("part_type");
    }

    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["level", "mep_system", "run_segment", "run_fitting", "part", "service_catalog"] },
      run(ctx) {
        const { raw: _raw, ...summary } = plumbing.sizeSystem(ctx, { system: "sys-gas", fuelGasEdition: "2021", apply: true });
        ctx.report("out", summary);
      },
    });
    const { output } = await execScript(model, script);
    const out = reportValue<ReturnType<typeof plumbing.sizeSystem>>(output, "out");
    expect(out.applied).toBe(true);
  });

  test("Bug #7b: plumbing.setInsulationSchedule throws a crisp ScriptRunError when rows are missing or empty", async () => {
    const m = emptyModel();
    const emptyRowsScript = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["service_catalog"] },
      run(ctx) {
        plumbing.setInsulationSchedule(ctx, { rows: [] });
      },
    });
    await expect(execScript(m, emptyRowsScript)).rejects.toThrow(/non-empty `rows` array/i);

    const missingRowsScript = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["service_catalog"] },
      run(ctx) {
        plumbing.setInsulationSchedule(ctx, {} as unknown as Parameters<typeof plumbing.setInsulationSchedule>[1]);
      },
    });
    await expect(execScript(m, missingRowsScript)).rejects.toThrow(/non-empty `rows` array/i);
  });

  test("Item #8: plumbing.getCodeRules & plumbing.configureCodeRules persist jurisdiction rules and preserve existing settings", async () => {
    const m = emptyModel();
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { kinds: ["service_catalog", "mep_system", "run_segment"] },
      run(ctx) {
        const before = plumbing.getCodeRules(ctx);
        plumbing.setInsulationSchedule(ctx, {
          rows: [{ systemKinds: ["domestic_hot_water"], belowNominal: units.in(1.5), thickness: units.in(1), material: "fiberglass" }],
          source: "IECC 2021",
        });
        const after = plumbing.configureCodeRules(ctx, {
          codeBasis: "UPC 2021",
          cleanouts: { maxSpacingFt: 75, maxDirectionChangeDeg: 135 },
          venting: { circuitVentMaxFixtures: 6, wetVentMaxDfuBySizeIn: { "2": 3 } },
          water: { maxColdVelocityFps: 6, maxHotVelocityFps: 4, maxStaticPressurePsi: 75 },
          drainage: { vtrIntakeHorizClearanceFt: 12 },
        });
        const reloaded = plumbing.getCodeRules(ctx);
        ctx.report("before", before);
        ctx.report("after", after);
        ctx.report("reloaded", reloaded);
      },
    });

    const { output, model: afterModel } = await execScript(m, script);
    const before = reportValue<ReturnType<typeof plumbing.getCodeRules>>(output, "before");
    const after = reportValue<ReturnType<typeof plumbing.getCodeRules>>(output, "after");
    const reloaded = reportValue<ReturnType<typeof plumbing.getCodeRules>>(output, "reloaded");

    expect(before.configured).toBe(false);
    expect(before.codeBasis).toBe("IPC 2021");
    expect(before.cleanouts.maxSpacingFt).toBe(100);
    expect(before.cleanouts.maxDirectionChangeDeg).toBe(45);
    expect(before.venting.circuitVentMaxFixtures).toBe(8);
    expect(before.water.maxColdVelocityFps).toBe(8);

    expect(after.configured).toBe(true);
    expect(after.codeBasis).toBe("UPC 2021");
    expect(after.cleanouts.maxSpacingFt).toBe(75);
    expect(after.cleanouts.maxDirectionChangeDeg).toBe(135);
    expect(after.venting.circuitVentMaxFixtures).toBe(6);
    expect(after.venting.wetVentMaxDfuBySizeIn["2"]).toBe(3);
    expect(after.water.maxColdVelocityFps).toBe(6);
    expect(after.water.maxHotVelocityFps).toBe(4);
    expect(after.water.maxStaticPressurePsi).toBe(75);
    expect(after.drainage.vtrIntakeHorizClearanceFt).toBe(12);
    expect(reloaded).toEqual(after);

    const settingsEntry = elementsOfKind(afterModel.elements, "service_catalog").find(
      (c) => (c.entry as { type?: string }).type === "plumbing_settings",
    )?.entry as Record<string, unknown> | undefined;
    expect(Array.isArray(settingsEntry?.pipeInsulation)).toBe(true);

    const decls = kitDeclarations();
    expect(decls).toContain("getCodeRules(ctx: ScriptContext): PlumbingCodeRulesResolved");
    expect(decls).toContain("configureCodeRules(ctx: ScriptContext, spec: PlumbingCodeRulesSpec): PlumbingCodeRulesResolved");
  });
});
