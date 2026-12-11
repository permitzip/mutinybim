/**
 * @jest-environment node
 *
 * Regression coverage for #844 & #846 in the script kit and sync read surface:
 * - `checks.openEnds(ctx)` reports both open run ends and unconnected part connectors,
 *   respecting `parts.setConnectorDisposition` and `openAsDesigned` / `intake` hoods.
 * - `parts.part(...).connector(..., { role, openAsDesigned })` emits per-connector role & openAsDesigned.
 * - `validationIssues(model)` honestly scopes itself to `model_invariants` with a pointer to `checks.openEnds`.
 */
import { DEFAULT_SETTINGS, builtinPartType, executeCommand, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, validationIssues } from "@permitzip/bim-sync";
import {
  checks,
  defineScript,
  parts,
  routes,
  runScript,
  sliceModel,
  units,
  type OpenEndsReport,
} from "../src";

const FEATURES = Object.values(PROTOCOL_FEATURES);

function baseModel(): ModelState {
  const level = { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 } as unknown as BimElement;
  return {
    modelId: "open-ends-kit",
    revision: 1 as Revision,
    elements: { L1: level },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

describe("#844 checks.openEnds, parts.setConnectorDisposition & honest validationIssues", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("detects open run ends and unconnected RTU ports, and honors setConnectorDisposition + RTU outdoor air hood", async () => {
    const rtuV2 = builtinPartType("builtin:rtu-5-ton@2");
    if (!rtuV2) throw new Error("missing builtin:rtu-5-ton@2");
    const placed = executeCommand(baseModel(), {
      type: "place_part",
      partId: "rtu-1",
      typeId: rtuV2.id,
      partType: rtuV2.definition,
      levelId: "L1",
      position: { x: 0, y: 0 },
      mark: "RTU-1",
    });
    if (!placed.ok) throw new Error("place_part failed");
    const model = placed.model;

    // validationIssues honestly declares scope="model_invariants" even when total === 0
    const issues = validationIssues(model);
    expect(issues.total).toBe(0);
    expect(issues.scope).toBe("model_invariants");
    expect(issues.note).toContain("checks.openEnds");

    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        routes.along(ctx, {
          level: "L1",
          domain: "duct",
          size: routes.rect(units.in(20), units.in(12)),
          system: { id: "sa-1", kind: "supply_air" },
          height: units.ft(10),
          points: [
            { x: units.ft(10), y: units.ft(0) },
            { x: units.ft(30), y: units.ft(0) },
          ],
          capEnd: true,
        });

        const before = checks.openEnds(ctx);
        ctx.report("before", before);

        parts.setConnectorDisposition(ctx, "rtu-1", "supply", { status: "future", reason: "phase 2" });
        parts.setConnectorDisposition(ctx, "rtu-1", "return", { status: "open_as_designed", reason: "plenum" });
        parts.setConnectorDisposition(ctx, "rtu-1", "power", { status: "future", reason: "by electrical" });

        const after = checks.openEnds(ctx);
        ctx.report("after", after);

        const withIntentional = checks.openEnds(ctx, { includeIntentional: true });
        ctx.report("withIntentional", withIntentional);
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, { all: true }, [], FEATURES),
      values: {},
      scriptHash: "sha256:open-ends-kit",
    });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;

    const before = out.report?.find((r) => r.label === "before")?.value as OpenEndsReport;
    const after = out.report?.find((r) => r.label === "after")?.value as OpenEndsReport;
    const withIntentional = out.report?.find((r) => r.label === "withIntentional")?.value as OpenEndsReport;

    // 1 open run end (start; end was capped via capEnd: true) + 3 RTU ports (supply, return, power; outdoor_air has hood intake)
    expect(before.runEnds).toHaveLength(1);
    expect(before.partConnectors.map((c) => c.port).sort()).toEqual(["power", "return", "supply"]);
    expect(before.intentionalCount).toBe(1); // outdoor_air weather hood

    // After marking all 3 RTU ports intentionally open, only the 1 uncapped run end remains
    expect(after.partConnectors).toHaveLength(0);
    expect(after.runEnds).toHaveLength(1);
    expect(after.intentionalCount).toBe(4);

    // includeIntentional: true shows all 4 intentionally open ports
    expect(withIntentional.partConnectors.filter((c) => c.disposition !== null)).toHaveLength(4);
  });

  it("PartBuilder.connector passes explicit role and openAsDesigned through to PartTypeDefinition", async () => {
    const script = defineScript({
      kind: "part",
      reads: {},
      parameters: {},
      run(ctx) {
        const p = parts.part("Relief Hood", { type: "12in", category: "mechanical_equipment" });
        p.box({ length: units.in(24), width: units.in(24), height: units.in(18) });
        p.connector("bottom", {
          id: "inlet",
          label: "Inlet",
          domain: "duct",
          systemKind: "exhaust_air",
          shape: "round",
          diameter: units.in(12),
          flowDirection: "in",
          role: "load",
        });
        p.connector("front", {
          id: "discharge",
          label: "Atmosphere",
          domain: "duct",
          systemKind: "exhaust_air",
          shape: "rect",
          width: units.in(16),
          height: units.in(12),
          flowDirection: "out",
          role: "passthrough",
          openAsDesigned: true,
        });
        ctx.parts.define("custom:relief-hood", p.build());
      },
    });
    const out = await runScript(script, {
      slice: sliceModel(baseModel(), {}, [], FEATURES),
      values: {},
      scriptHash: "sha256:part-role-open",
    });
    expect(out.kind).toBe("part_types");
    if (out.kind !== "part_types") return;
    const def = out.types[0]?.definition;
    expect(def?.connectors.find((c) => c.id === "inlet")).toMatchObject({ role: "load" });
    expect(def?.connectors.find((c) => c.id === "discharge")).toMatchObject({ role: "passthrough", openAsDesigned: true });
  });
});
