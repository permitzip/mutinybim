/**
 * @jest-environment node
 *
 * Script-kit exposure for AISC 360-22 / Manual 16th Ed. Part 8 eccentric fillet
 * weld group checks (`structural.eccentricWeldGroupCheck`,
 * `structural.eccentricWeldGroupBlock`), upfront `assertKnownOptions` refusal,
 * live sheet block placement via `documents.placeCalcBlock`, and runnable example.
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import eccentricWeldExample from "../examples/eccentric-weld-group";
import {
  checkScriptOutput,
  defineScript,
  documents,
  runScript,
  sliceModel,
  structural,
  units,
  type EccentricWeldGroupCheckSpec,
  type ScriptContext,
} from "../src";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "eccentric-weld-kit-test",
  revision: 1 as Revision,
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

const C_BRACKET_SPEC: EccentricWeldGroupCheckSpec = {
  mark: "BRK-W1",
  shape: "c_shape",
  l_in: 12,
  kl_in: 6,
  weld_size_sixteenths: 5,
  electrode: "E70XX",
  base_metal: {
    t_min_in: 0.5,
    fu_ksi: 65,
    fy_ksi: 50,
    double_sided: false,
  },
  pu_kips: 75,
  load_angle_deg: 0,
  eccentricity_x_in: 10,
  eccentricity_y_in: 0,
  design_method: "LRFD",
};

describe("structural.eccentricWeldGroupCheck and structural.eccentricWeldGroupBlock", () => {
  it("runs structural.eccentricWeldGroupCheck read-only on preset and custom segments", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const cShape = structural.eccentricWeldGroupCheck(ctx, C_BRACKET_SPEC);
        const custom = structural.eccentricWeldGroupCheck(ctx, {
          mark: "CUST-1",
          segments: [
            { x1_in: 0, y1_in: 0, x2_in: 0, y2_in: 12 },
            { x1_in: 0, y1_in: 0, x2_in: 6, y2_in: 0 },
            { x1_in: 0, y1_in: 12, x2_in: 6, y2_in: 12 },
          ],
          weld_size_sixteenths: 5,
          electrode: "E70XX",
          pu_kips: 75,
          eccentricity_x_in: 10,
        });
        ctx.report("Weld checks", {
          cStatus: cShape.status,
          cIcr: Math.round(cShape.detail.cIcr * 1000) / 1000,
          phiRnIcr: Math.round(cShape.detail.phiRnIcrKips * 100) / 100,
          phiRnElastic: Math.round(cShape.detail.phiRnElasticKips * 100) / 100,
          customPhiRnIcr: Math.round(custom.detail.phiRnIcrKips * 100) / 100,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:eccentric-weld-check-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
    const report = out.report?.find((r) => r.label === "Weld checks")?.value as Record<string, unknown>;
    expect(report).toEqual({
      cStatus: "pass",
      cIcr: 1.951,
      phiRnIcr: 87.81,
      phiRnElastic: 49.16,
      customPhiRnIcr: 87.81,
    });
  });

  it("places a live struct.eccentric_weld_group calc block via structural.eccentricWeldGroupBlock + documents.placeCalcBlock", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const block = structural.eccentricWeldGroupBlock(C_BRACKET_SPEC);
        const sheet = documents.sheet(ctx, { number: "S-799", name: "ECCENTRIC WELD GROUP" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(25) }, {
          title: "ECCENTRIC WELD BRK-W1 (AISC 360-22)",
          options: block.options,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:eccentric-weld-block-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
  });

  it("runs the runnable example script cleanly on sheet S-799", async () => {
    const out = await runScript(eccentricWeldExample, {
      slice: sliceModel(EMPTY_MODEL, eccentricWeldExample.manifest.reads, [], FEATURES),
      values: { sheet: "S-799" },
      scriptHash: "sha256:eccentric-weld-example",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
  });

  it("refuses misspelled top-level and nested options upfront before calling ctx.calc", () => {
    const calc = jest.fn();
    const fakeCtx = { calc, edit: () => undefined, id: () => "x", report: () => undefined } as unknown as ScriptContext;

    expect(() =>
      structural.eccentricWeldGroupCheck(fakeCtx, { ...C_BRACKET_SPEC, puKips: 75 } as unknown as EccentricWeldGroupCheckSpec),
    ).toThrow(/puKips/);
    expect(() =>
      structural.eccentricWeldGroupCheck(fakeCtx, {
        ...C_BRACKET_SPEC,
        base_metal: { t_min_in: 0.5, fu_ksi: 65, fy_ksi: 50, extra: true } as never,
      }),
    ).toThrow(/extra/);
    expect(() =>
      structural.eccentricWeldGroupCheck(fakeCtx, {
        segments: [{ x1_in: 0, y1_in: 0, x2_in: 0, y2_in: 12, typo: 1 }] as never,
        weld_size_sixteenths: 4,
        electrode: "E70XX",
        pu_kips: 20,
        eccentricity_x_in: 6,
      }),
    ).toThrow(/typo/);
    expect(calc).not.toHaveBeenCalled();

    expect(() =>
      structural.eccentricWeldGroupBlock({ ...C_BRACKET_SPEC, ex_in: 10 } as unknown as EccentricWeldGroupCheckSpec),
    ).toThrow(/ex_in/);
    expect(() =>
      structural.eccentricWeldGroupBlock({ ...C_BRACKET_SPEC, weld_size_sixteenths: 2 }),
    ).toThrow(/weld_size_sixteenths/);
  });
});
