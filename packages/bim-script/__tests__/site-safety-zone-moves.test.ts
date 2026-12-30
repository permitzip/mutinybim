/** @jest-environment node */
import { DEFAULT_SETTINGS, ZONE_BOUNDS_FEATURE, asRevision, type ModelState } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { checks, civil, defineScript, dryRunScript, sliceModel, units } from "../src";
import example from "../examples/site-safety-zone-moves";

const FEATURES = [...Object.values(PROTOCOL_FEATURES), ZONE_BOUNDS_FEATURE];
const READS = { levels: true, kinds: ["zone", "space", "part", "part_type", "construction_stage"] };

function emptyModel(): ModelState {
  return { modelId: "sz-script-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

describe("site-safety-zone-moves script helpers (#1541)", () => {
  it("runs the site-safety-zone-moves example end to end and reports expected breaches, permits, and clearances", async () => {
    const model = emptyModel();
    const dry = await dryRunScript(example, {
      slice: sliceModel(model, READS, [], FEATURES),
      values: {},
      scriptHash: "site-safety-zone-moves",
    });

    const reportChecks = dry.output.report?.find((r) => r.label === "Safety zone checks")?.value as {
      case: string;
      state: string;
      witness?: string | null;
      permitted?: string[];
      breaches?: number;
      enterMm?: number | null;
    }[];
    expect(reportChecks).toHaveLength(4);
    expect(reportChecks[0]).toMatchObject({ state: "breached", witness: "zone-excavator-tail-swing" });
    expect(reportChecks[1]).toMatchObject({ state: "clear", permitted: ["zone-excavator-tail-swing"] });
    expect(reportChecks[2]).toMatchObject({ state: "clear", breaches: 0 });
    expect(reportChecks[3]).toMatchObject({ state: "breached", witness: "zone-yard-walkway" });
    expect(reportChecks[3]!.enterMm).toBeCloseTo(2800, 0);
  }, 60_000);

  it("rejects unknown options on civil.createSafetyZone and checks.safetyZones before reading or editing", async () => {
    const model = emptyModel();
    const badCreate = defineScript({
      kind: "layout",
      reads: { levels: true, kinds: ["zone"] },
      parameters: {},
      run(ctx) {
        civil.createSafetyZone(ctx, {
          name: "X",
          kind: "exclusion",
          circle: { center: { x: units.m(0), y: units.m(0) }, radius: units.m(2) },
          rules: [{ subject: "people", policy: "exclude" }],
          badOption: true,
        } as never);
      },
    });
    await expect(dryRunScript(badCreate, {
      slice: sliceModel(model, READS, [], FEATURES),
      values: {},
      scriptHash: "bad-create",
    })).rejects.toThrow(/badOption/);

    const badCheck = defineScript({
      kind: "layout",
      reads: { levels: true, kinds: ["zone"] },
      parameters: {},
      async run(ctx) {
        await checks.safetyZones(ctx, {
          subject: { category: "people" },
          motion: { kind: "standing", level: "L1", at: { x: units.m(0), y: units.m(0) } },
          typoOpt: 1,
        } as never);
      },
    });
    await expect(dryRunScript(badCheck, {
      slice: sliceModel(model, READS, [], FEATURES),
      values: {},
      scriptHash: "bad-check",
    })).rejects.toThrow(/typoOpt/);
  }, 60_000);
});
