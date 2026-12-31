/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { serverProtocol } from "@permitzip/bim-sync";
import { defineScript, documents, runScript, sliceModel, structural, units } from "../src";

installFirstPartyAddOns();
const FEATURES = serverProtocol().features;

const W14X90 = {
  designation: "W14X90",
  source: "AISC 16th Ed., Table 1-1 (test fixture)",
  a_in2: 26.5,
  d_in: 14.0,
  bf_in: 14.5,
  tf_in: 0.71,
  tw_in: 0.44,
  bf_2tf: 10.2,
  h_tw: 25.9,
  ix_in4: 999,
  iy_in4: 362,
  rx_in: 6.14,
  ry_in: 3.7,
  sx_in3: 143,
  sy_in3: 49.9,
  zx_in3: 157,
  zy_in3: 75.6,
  j_in4: 4.06,
  cw_in6: 16000,
  rts_in: 4.11,
  ho_in: 13.3,
};

function emptyModel(): ModelState {
  return {
    modelId: "w-column-kit-test",
    revision: 0 as Revision,
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

describe("structural.steelColumnCheck and structural.steelColumnBlock script-kit end-to-end", () => {
  it("runs steelColumnCheck via ctx.calc and places a live steelColumnBlock on a sheet", async () => {
    const model = emptyModel();
    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        const spec = {
          mark: "C-1",
          design_basis: "LRFD" as const,
          section: W14X90,
          fy_ksi: 50,
          e_ksi: 29000,
          lx_ft: 14,
          ly_ft: 14,
          pr_kip: 400,
          mux_kip_ft: 200,
          muy_kip_ft: 50,
        };
        const check = structural.steelColumnCheck(ctx, spec);
        const block = structural.steelColumnBlock(spec);
        const sheet = documents.sheet(ctx, { number: "S-792", name: "STEEL COLUMN CHECK" });
        const itemId = documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(25) }, {
          title: "STEEL COLUMN C-1 (W14X90)",
          options: block.options,
        });
        ctx.report("Steel column", {
          calc: check.calc,
          pcKip: check.result.pcKip,
          equation: check.result.interactionEquation,
          dcr: check.result.interactionDcr,
          passes: check.result.passes,
          template: block.template,
          itemId,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha384:w-column-kit-test",
    });
    const report = out.report?.find((r) => r.label === "Steel column")?.value as {
      calc: string; pcKip: number; equation: string; dcr: number; passes: boolean; template: string; itemId: string;
    };
    expect(report.calc).toBe("struct.w_column_strength");
    expect(report.template).toBe("struct.w_column_strength");
    expect(report.pcKip).toBeCloseTo(1025.63, 1);
    expect(report.equation).toBe("H1-1a");
    expect(report.dcr).toBeCloseTo(0.8628, 3);
    expect(report.passes).toBe(true);
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") throw new Error("expected edits");
    expect(out.batches.flatMap((b) => b.commands).some((c) => c.type === "add_field_block")).toBe(true);
  });

  it("rejects unknown top-level and nested section options fail-closed", () => {
    expect(() =>
      structural.steelColumnBlock({
        section: W14X90,
        lx_ft: 14,
        ly_ft: 14,
        pr_kip: 400,
        ...({ unknownFlag: true } as Record<string, unknown>),
      } as never),
    ).toThrow(/unknownFlag/);

    expect(() =>
      structural.steelColumnBlock({
        section: { ...W14X90, ...({ bogusSectionProp: 1 } as Record<string, unknown>) } as never,
        lx_ft: 14,
        ly_ft: 14,
        pr_kip: 400,
      }),
    ).toThrow(/bogusSectionProp/);
  });
});
