/**
 * @jest-environment node
 *
 * Script-kit exposure for AISC 16th Ed. Manual Part 7 / AISC 360-22 Chapter J
 * eccentric bolt group analysis (`structural.eccentricBoltGroupCheck`,
 * `structural.eccentricBoltGroupBlock`), upfront `assertKnownOptions` refusal,
 * runnable example `eccentric-bolt-group`, and live calc sheet block placement.
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import eccentricBoltGroupExample from "../examples/eccentric-bolt-group";
import {
  checkScriptOutput,
  defineScript,
  documents,
  runScript,
  searchReference,
  sliceModel,
  structural,
  units,
  type EccentricBoltGroupCheckSpec,
  type ScriptContext,
} from "../src";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "eccentric-bolt-group-kit-test",
  revision: 1 as Revision,
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

const BASE_SPEC: EccentricBoltGroupCheckSpec = {
  mark: "BG-101",
  grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3 },
  bolt_diameter_in: 0.875,
  bolt_grade: "A490-X",
  shear_planes: 2,
  pu_kips: 140,
  load_angle_deg: 0,
  eccentricity_x_in: 10,
  design_method: "LRFD",
};

describe("structural.eccentricBoltGroupCheck and structural.eccentricBoltGroupBlock", () => {
  it("runs structural.eccentricBoltGroupCheck read-only on an empty model for grid and custom patterns", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const gridRes = structural.eccentricBoltGroupCheck(ctx, BASE_SPEC);
        const failRes = structural.eccentricBoltGroupCheck(ctx, {
          mark: "BG-FAIL",
          grid: { rows: 3, cols: 2, pitch_in: 3, gage_in: 3 },
          bolt_diameter_in: 0.75,
          bolt_grade: "A325-N",
          shear_planes: 1,
          slip_critical: { mu_class: "A", hole_type: "STD" },
          pu_kips: 18,
          eccentricity_x_in: 16,
        });
        const customRes = structural.eccentricBoltGroupCheck(ctx, {
          mark: "BG-CUSTOM",
          bolts: [
            { x_in: 0, y_in: 0 },
            { x_in: 0, y_in: 3 },
            { x_in: 0, y_in: 6 },
            { x_in: 3, y_in: 0 },
            { x_in: 6, y_in: 0 },
          ],
          bolt_diameter_in: 0.875,
          bolt_grade: "A325-N",
          pu_kips: 20,
          load_angle_deg: 15,
          eccentricity_x_in: 8,
          eccentricity_y_in: 2,
        });
        ctx.report("Bolt groups", {
          gridStatus: gridRes.status,
          gridCIcr: Math.round(gridRes.detail.cIcr * 1000) / 1000,
          gridCElastic: Math.round(gridRes.detail.cElastic * 1000) / 1000,
          failStatus: failRes.status,
          failGoverning: failRes.detail.governingLimitState,
          customBoltCount: customRes.detail.boltCount,
          customStatus: customRes.status,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:eccentric-bolt-group-check-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
    const report = out.report?.find((r) => r.label === "Bolt groups")?.value as Record<string, unknown>;
    expect(report).toEqual({
      gridStatus: "PASS",
      gridCIcr: 2.42,
      gridCElastic: 2.028,
      failStatus: "FAIL",
      failGoverning: "slip_critical",
      customBoltCount: 5,
      customStatus: "PASS",
    });
  });

  it("places a live struct.eccentric_bolt_group calc block via structural.eccentricBoltGroupBlock + documents.placeCalcBlock", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const block = structural.eccentricBoltGroupBlock(BASE_SPEC);
        const sheet = documents.sheet(ctx, { number: "S-798", name: "ECCENTRIC BOLT GROUP" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
          title: "ECCENTRIC BOLT GROUP BG-101 (AISC PART 7)",
          options: block.options,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:eccentric-bolt-group-block-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
  });

  it("runs the eccentric-bolt-group example cleanly and places sheet S-798", async () => {
    const out = await runScript(eccentricBoltGroupExample, {
      slice: sliceModel(EMPTY_MODEL, eccentricBoltGroupExample.manifest.reads, [], FEATURES),
      values: { sheet: "S-798" },
      scriptHash: "sha256:eccentric-bolt-group-example-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
  });

  it("refuses misspelled top-level and nested options upfront before calling ctx.calc", () => {
    const calc = jest.fn();
    const fakeCtx = { calc, edit: () => undefined, id: () => "x", report: () => undefined } as unknown as ScriptContext;

    expect(() =>
      structural.eccentricBoltGroupCheck(fakeCtx, { ...BASE_SPEC, puKips: 140 } as unknown as EccentricBoltGroupCheckSpec),
    ).toThrow(/puKips/);
    expect(() =>
      structural.eccentricBoltGroupCheck(fakeCtx, {
        ...BASE_SPEC,
        grid: { rows: 4, cols: 2, pitch_in: 3, gage_in: 3, spacing: 3 } as never,
      }),
    ).toThrow(/spacing/);
    expect(() =>
      structural.eccentricBoltGroupCheck(fakeCtx, {
        ...BASE_SPEC,
        grid: undefined,
        bolts: [
          { x_in: 0, y_in: 0 },
          { x_in: 3, y_in: 0, z_in: 0 } as never,
        ],
      }),
    ).toThrow(/z_in/);
    expect(() =>
      structural.eccentricBoltGroupCheck(fakeCtx, {
        ...BASE_SPEC,
        slip_critical: { mu_class: "A", hole_type: "STD", typo: 1 } as never,
      }),
    ).toThrow(/typo/);
    expect(() =>
      structural.eccentricBoltGroupCheck(fakeCtx, {
        ...BASE_SPEC,
        plate_bearing: { t_in: 0.375, fu_ksi: 58, extra_key: true } as never,
      }),
    ).toThrow(/extra_key/);
    expect(calc).not.toHaveBeenCalled();

    expect(() =>
      structural.eccentricBoltGroupBlock({ ...BASE_SPEC, badField: 1 } as unknown as EccentricBoltGroupCheckSpec),
    ).toThrow(/badField/);
  });

  it("is discoverable via searchReference for eccentric bolt group queries", () => {
    expect(searchReference("eccentric bolt group", 5).map((h) => h.name)).toEqual(
      expect.arrayContaining(["structural.eccentricBoltGroupCheck"]),
    );
    expect(searchReference("instantaneous center bolt group", 5).map((h) => h.name)).toEqual(
      expect.arrayContaining(["structural.eccentricBoltGroupCheck"]),
    );
  });
});
