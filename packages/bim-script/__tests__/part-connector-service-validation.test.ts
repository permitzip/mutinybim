/**
 * @jest-environment node
 *
 * Regression tests for issue #413:
 * 1. Connector `domain` and `systemKind` are validated against the active
 *    service registry at `PartBuilder.build()`, `checkScriptOutput()` (part_types),
 *    and `firmPartChecks()` before an unplaceable part can ever be saved.
 * 2. Refusals list exact machine-readable `systemKind` IDs for that domain.
 * 3. First-party specialty process piping services (`compressed_air` / CA,
 *    `vacuum` / VAC, `process_water` / PW) build, check, save, place, and route
 *    end-to-end, and refuse cleanly with stand-in `"other"` on older peers.
 * 4. `parts.systemKinds()` and `searchReference("systemKind")` expose live IDs.
 */
import {
  CONNECTOR_END_TYPES_FEATURE,
  DEFAULT_SETTINGS,
  GEOMETRY_SOLID_PROGRAM_2_FEATURE,
  SERVICES_REGISTRY_FEATURE,
  executeCommand,
  partConnectorServiceProblems,
  serviceWriteRefusal,
  systemLineCode,
  withUpgradePolicy,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { firmPartChecks } from "../../bim-mcp-packs/src/library/firm-parts";
import {
  PartBuildError,
  checkScriptOutput,
  defineScript,
  parts,
  routes,
  runScript,
  searchReference,
  sliceModel,
  units,
} from "../src";

const ALL_FEATURES = [
  SERVICES_REGISTRY_FEATURE,
  CONNECTOR_END_TYPES_FEATURE,
  GEOMETRY_SOLID_PROGRAM_2_FEATURE,
] as const;

function baseModel(): ModelState {
  const m: ModelState = { modelId: "service-validation-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const res = executeCommand(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  if (!res.ok) throw new Error(res.error.message);
  return res.model;
}

describe("issue #413: connector systemKind pre-save validation & process piping services", () => {
  it("PartBuilder.build() rejects unregistered systemKind with exact valid IDs", () => {
    const b = parts.part("Chemical Pump", { type: "5 GPM", category: "plumbing_fixture" });
    b.box({ length: units.in(18), width: units.in(12), height: units.in(14) });
    b.connector("right", {
      id: "chem_out",
      label: "Chemical discharge",
      domain: "pipe",
      systemKind: "bogus_chemical_fluid",
      shape: "round",
      diameter: units.in(0.75),
      endType: "plumbing_gas.threaded",
    });

    expect(() => b.build()).toThrow(PartBuildError);
    expect(() => b.build()).toThrow(/systemKind "bogus_chemical_fluid"/);
    expect(() => b.build()).toThrow(/Valid systemKind ids for pipe:.*other.*compressed_air.*vacuum.*process_water/);
  });

  it("checkScriptOutput(part_types) and firmPartChecks() reject draft definitions with unregistered systemKind or domain", () => {
    const b = parts.part("Draft Tank", { type: "100 gal", category: "plumbing_fixture" });
    b.cylinder({ diameter: units.in(24), length: units.in(48), axis: "z" });
    b.connector("right", {
      id: "out",
      label: "Specialty line",
      domain: "pipe",
      systemKind: "unregistered_reclaim",
      shape: "round",
      diameter: units.in(1),
    });
    const draft = b.draft();

    // checkScriptOutput blocks before bim_save_part_type can run
    const checked = checkScriptOutput(
      baseModel(),
      { kind: "part_types", types: [{ typeId: "acme.draft_tank.100", definition: draft }] },
      { pictures: false },
    );
    expect(checked.ok).toBe(false);
    if (checked.kind !== "part_types") throw new Error("expected part_types check");
    expect(checked.types[0]?.problems.join("\n")).toMatch(/connectors\.out:.*unregistered_reclaim.*Valid systemKind ids for pipe:/);

    // firmPartChecks also refuses at the firm library storage boundary
    expect(() => firmPartChecks(draft)).toThrow(/unregistered_reclaim/);

    // Invalid connector domain is also rejected
    const badDomain = {
      ...draft,
      connectors: [{ ...draft.connectors[0]!, domain: "pneumatic_tube" }],
    };
    const domainProblems = partConnectorServiceProblems(badDomain);
    expect(domainProblems[0]?.message).toMatch(/pneumatic_tube.*Valid domains: duct, pipe, electrical/);
  });

  it("compressed_air, vacuum, and process_water build, check, save, place, and route with inline codes CA / VAC / PW", async () => {
    const partScript = defineScript({
      kind: "part",
      reads: {},
      parameters: {},
      run(ctx) {
        const b = parts.part("Ingersoll Rand 2545", { type: "10 HP", category: "mechanical_equipment" });
        b.box({ length: units.in(60), width: units.in(26), height: units.in(54) });
        b.connector("right", {
          id: "ca_out",
          label: "Compressed air outlet",
          domain: "pipe",
          systemKind: "compressed_air",
          shape: "round",
          diameter: units.in(1),
          endType: "plumbing_gas.threaded",
        });
        b.connector("left", {
          id: "vac_in",
          label: "Vacuum header",
          domain: "pipe",
          systemKind: "vacuum",
          shape: "round",
          diameter: units.in(2),
          endType: "plumbing_gas.threaded",
        });
        b.connector("back", {
          id: "pw_cool",
          label: "Process water",
          domain: "pipe",
          systemKind: "process_water",
          shape: "round",
          diameter: units.in(0.75),
          endType: "plumbing_gas.sweat",
        });
        ctx.parts.define("pz.ir_2545.10hp", b.build());
      },
    });

    const m0 = baseModel();
    const partOut = await runScript(partScript, { scriptHash: "part-test", values: {}, slice: sliceModel(m0, {}, [], ALL_FEATURES) });
    expect(partOut.kind).toBe("part_types");
    if (partOut.kind !== "part_types") throw new Error("expected part_types output");

    const partCheck = checkScriptOutput(m0, JSON.parse(JSON.stringify(partOut)), { pictures: false });
    expect(partCheck.ok).toBe(true);

    // Save part type, place it, and route compressed_air, vacuum, and process_water runs
    const saved = withUpgradePolicy(
      (f) => (ALL_FEATURES as readonly string[]).includes(f),
      () =>
        executeCommand(m0, {
          type: "save_part_types",
          types: [...partOut.types],
        }),
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error(saved.error.message);

    const routeReads = { levels: true, kinds: ["part_type", "mep_system"] };
    const routeScript = defineScript({
      kind: "route",
      reads: routeReads,
      parameters: {},
      run(ctx) {
        ctx.edit({
          type: "place_part",
          partId: "comp-1",
          typeId: "pz.ir_2545.10hp",
          levelId: "L1",
          position: { x: 2000, y: 2000 },
          mark: "AC-1",
        });
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(1), "copper"),
          system: { id: "sys-ca", kind: "compressed_air", name: "Compressed Air" },
          height: units.ft(10),
          points: [{ x: units.ft(10), y: units.ft(6) }, { x: units.ft(20), y: units.ft(6) }],
        });
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(2), "pvc"),
          system: { id: "sys-vac", kind: "vacuum", name: "Central Vacuum" },
          height: units.ft(10),
          points: [{ x: units.ft(10), y: units.ft(10) }, { x: units.ft(20), y: units.ft(10) }],
        });
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(1), "copper"),
          system: { id: "sys-pw", kind: "process_water", name: "Process Water" },
          height: units.ft(10),
          points: [{ x: units.ft(10), y: units.ft(14) }, { x: units.ft(20), y: units.ft(14) }],
        });
      },
    });

    const routeOut = await runScript(routeScript, { scriptHash: "route-test", values: {}, slice: sliceModel(saved.model, routeReads, [], ALL_FEATURES) });
    expect(routeOut.kind).toBe("edits");
    if (routeOut.kind !== "edits") throw new Error("expected edits output");

    let finalModel = saved.model;
    const routeCheck = checkScriptOutput(saved.model, JSON.parse(JSON.stringify(routeOut)), {
      features: ALL_FEATURES,
      pictures: false,
      onAfterEdits: (m) => {
        finalModel = m;
      },
    });
    expect(routeCheck.ok).toBe(true);
    expect(systemLineCode(finalModel.elements, "sys-ca")).toBe("CA");
    expect(systemLineCode(finalModel.elements, "sys-vac")).toBe("VAC");
    expect(systemLineCode(finalModel.elements, "sys-pw")).toBe("PW");
  });

  it("older peers without SERVICES_REGISTRY_FEATURE refuse compressed_air / vacuum / process_water with stand-in 'other'", () => {
    const why = withUpgradePolicy(
      () => false,
      () => serviceWriteRefusal("compressed_air", "system", "AC-1"),
    );
    expect(why).toMatch(/older version.*compressed air.*Draw it as other for now/i);
  });

  it("parts.systemKinds() and searchReference('systemKind') expose live IDs and inline codes", () => {
    const pipeKinds = parts.systemKinds("pipe");
    expect(pipeKinds.find((k) => k.id === "compressed_air")).toMatchObject({ label: "Compressed air", domain: "pipe", lineCode: "CA" });
    expect(pipeKinds.find((k) => k.id === "vacuum")).toMatchObject({ label: "Vacuum", domain: "pipe", lineCode: "VAC" });
    expect(pipeKinds.find((k) => k.id === "process_water")).toMatchObject({ label: "Process water", domain: "pipe", lineCode: "PW" });
    expect(pipeKinds.some((k) => k.id === "other")).toBe(true);

    const hits = searchReference("compressed_air");
    expect(hits.some((h) => h.kind === "recipe" && h.name === "Connector system kinds")).toBe(true);
  });
});
