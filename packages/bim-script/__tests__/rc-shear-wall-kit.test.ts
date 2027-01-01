// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Script-kit exposure for ACI 318-19 RC structural shear wall checks
 * (`structural.rcShearWallCheck`, `structural.rcShearWallBlock`), upfront
 * `assertKnownOptions` refusal, and live calc sheet block placement via
 * `documents.placeCalcBlock`.
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import {
  checkScriptOutput,
  defineScript,
  documents,
  runScript,
  sliceModel,
  structural,
  units,
  type RcShearWallCheckSpec,
  type ScriptContext,
} from "../src";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "rc-shear-wall-kit-test",
  revision: 1 as Revision,
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

const SPECIAL_WALL_SPEC: RcShearWallCheckSpec = {
  mark: "SW-1",
  category: "special",
  vu_amplified: true,
  lw_in: 180,
  h_in: 12,
  hw_in: 420,
  h_story_in: 144,
  fc_psi: { value: 5000, source: "Synthetic structural notes" },
  fy_psi: { value: 60000, source: "ASTM A706 Grade 60" },
  curtains: 2,
  transverse_bars: { bar_size: "#4", spacing_in: 10 },
  longitudinal_bars: { bar_size: "#4", spacing_in: 10 },
  boundary_bars: { count: 6, bar_size: "#7" },
  lbe_in: 24,
  cover_in: 2,
  pu_kip: 450,
  vu_kip: 260,
  mu_kip_ft: 3200,
  delta_u_over_hw: 0.006,
  flexure_controlled_shear: true,
  shear_cap_mode: "single_wall",
  friction_mu: 1.0,
  check_sliding: true,
};

describe("structural.rcShearWallCheck and structural.rcShearWallBlock", () => {
  it("runs structural.rcShearWallCheck read-only on an empty model and returns exact ACI 318-19 results", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const sw1 = structural.rcShearWallCheck(ctx, SPECIAL_WALL_SPEC);
        const sw4 = structural.rcShearWallCheck(ctx, {
          mark: "SW-4",
          category: "special",
          vu_amplified: true,
          lw_in: 160,
          h_in: 12,
          hw_in: 280,
          fc_psi: { value: 5000, source: "Synthetic structural notes" },
          fy_psi: { value: 60000, source: "ASTM A706 Grade 60" },
          curtains: 2,
          rho_t: 0.0035,
          s_t_in: 10,
          rho_l: 0.0035,
          s_l_in: 10,
          as_boundary_in2: 4.8,
          lbe_in: 20,
          cover_in: 2,
          pu_kip: -180,
          vu_kip: 220,
          mu_kip_ft: 1600,
          flexure_controlled_shear: true,
        });
        ctx.report("RC shear walls", {
          sw1Status: sw1.status,
          sw1PhiVn: Math.round(sw1.detail.phiVnKip * 100) / 100,
          sw1Sbe: sw1.detail.sbeStatus,
          sw4AlphaC: sw4.detail.alphaC,
          sw4PhiF: sw4.detail.phiFlexure,
          sw4Status: sw4.status,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:rc-shear-wall-check-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
    const report = out.report?.find((r) => r.label === "RC shear walls")?.value as Record<string, unknown>;
    expect(report).toEqual({
      sw1Status: "PASS",
      sw1PhiVn: 553.1,
      sw1Sbe: "not_required",
      sw4AlphaC: 1.625,
      sw4PhiF: 0.9,
      sw4Status: "PASS",
    });
  });

  it("places a live struct.rc_shear_wall calc block via structural.rcShearWallBlock + documents.placeCalcBlock", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const block = structural.rcShearWallBlock(SPECIAL_WALL_SPEC);
        const sheet = documents.sheet(ctx, { number: "S-797", name: "RC SHEAR WALL DESIGN" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
          title: "RC SHEAR WALL SW-1 (ACI 318-19)",
          options: block.options,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:rc-shear-wall-block-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
  });

  it("rejects unknown top-level and nested option keys upfront via assertKnownOptions", () => {
    const fakeCtx = {} as ScriptContext;
    expect(() =>
      structural.rcShearWallCheck(fakeCtx, { ...SPECIAL_WALL_SPEC, typo_key: 1 } as unknown as RcShearWallCheckSpec),
    ).toThrow(/Unknown .*option/i);

    expect(() =>
      structural.rcShearWallBlock({
        ...SPECIAL_WALL_SPEC,
        transverse_bars: { bar_size: "#4", spacing_in: 10, extra: true } as unknown as RcShearWallCheckSpec["transverse_bars"],
      }),
    ).toThrow(/Unknown .*option/i);

    expect(() =>
      structural.rcShearWallBlock({
        ...SPECIAL_WALL_SPEC,
        boundary_bars: { count: 6, bar_size: "#7", bad: 1 } as unknown as RcShearWallCheckSpec["boundary_bars"],
      }),
    ).toThrow(/Unknown .*option/i);
  });
});
