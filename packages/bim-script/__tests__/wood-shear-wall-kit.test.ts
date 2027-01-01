// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * End-to-end script-kit coverage for `structural.woodShearWallCheck` and
 * `structural.woodShearWallBlock` (AWC SDPWS-2021 Ch. 4, #76), including
 * runnable example execution, live calc block placement + evaluation, strict
 * unknown-option rejection, and `searchReference` discovery.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, BLOCKS_CALC_FEATURE, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { woodShearWallSheetSpec } from "@permitzip/bim-pack-structural";
import { defineScript, documents, runScript, searchReference, sliceModel, structural, units } from "../src";
import woodShearWallExample from "../examples/wood-shear-wall";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "synthetic-wood-shear-wall",
  revision: asRevision(0),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const BASE_SPEC = {
  basis: "ASD" as const,
  load_type: "seismic" as const,
  panel_grade: "structural_i" as const,
  panel_thickness_in: 0.46875,
  nail_size: "8d_common" as const,
  edge_nail_spacing_in: 4,
  field_nail_spacing_in: 12,
  stud_spacing_in: 16,
  blocked: true,
  sheathing_sides: 1 as const,
  specific_gravity: { value: 0.5, source: "NDS Table 12.3.3A, DF-L" },
  nominal_unit_shear_plf: { value: 1205, source: "AWC SDPWS-2021 Table 4.3A (test)" },
  apparent_shear_stiffness_kips_in: { value: 22, source: "AWC SDPWS-2021 Table 4.3A (test)" },
  v_demand_kip: 2.8,
  sds: { value: 1, source: "Illustrative site spectrum" },
  cd: { value: 6.5, source: "Illustrative wood system" },
  drift_shear_kip: { value: 4, source: "Illustrative strength-level seismic shear" },
  hold_down_capacity_kip: { value: 4.5, source: "Test hold-down capacity" },
  anchor_bolt_capacity_kip: { value: 1.2, source: "Test sill anchor bolt capacity" },
  chord_area_in2: 16.5,
  chord_e_psi: 1_600_000,
  delta_a_in: 0.08,
  allowable_drift_ratio: { value: 0.02, source: "ASCE 7-22 Table 12.12-1" },
  segments: [{ id: "SW-1", length_ft: 8, height_ft: 10, hold_down_arm_ft: 7.5, dead_load_plf: 400 }],
};

const sliceWithCalcBlocks = (reads: Parameters<typeof sliceModel>[1]) => ({
  ...sliceModel(EMPTY_MODEL, reads),
  features: [BLOCKS_CALC_FEATURE],
});

describe("structural.woodShearWallCheck and structural.woodShearWallBlock", () => {
  it("runs the wood-shear-wall example end-to-end and places valid live calc sheet blocks", async () => {
    const answer = await runScript(woodShearWallExample, {
      slice: sliceWithCalcBlocks(woodShearWallExample.manifest.reads),
      values: { sheet: "S-794" },
      scriptHash: "sha256:wood-shear-wall-example",
    });
    if (answer.kind !== "edits") throw new Error(`Expected edits, got ${answer.kind}`);
    expect(answer.steps).toBeGreaterThanOrEqual(3);

    const asdReport = (answer.report ?? []).find((r) => r.label === "Wood shear wall — Seismic ASD (15/32 in Structural I, 8d@4 in DF-L)")?.value as {
      passes: boolean;
      base_design_capacity_plf: number;
      max_shear_utilization: number;
      reference_cases: number;
    };
    expect(asdReport.passes).toBe(true);
    expect(asdReport.base_design_capacity_plf).toBeCloseTo(1205 / 2.8, 2);
    expect(asdReport.max_shear_utilization).toBeCloseTo(350 / (1205 / 2.8), 3);
    expect(asdReport.reference_cases).toBe(5);

    const multiReport = (answer.report ?? []).find((r) => r.label === "Wood shear wall — Multi-segment Seismic LRFD (h/b = 3.0 & 1.5, SPF)")?.value as {
      passes: boolean;
      cg_factor: number;
      max_shear_utilization: number;
    };
    expect(multiReport.passes).toBe(true);
    expect(multiReport.cg_factor).toBeCloseTo(0.92, 4);
    expect(multiReport.max_shear_utilization).toBeCloseTo(0.7438, 3);

    const blocks = answer.batches
      .flatMap((b) => b.commands)
      .filter((c) => c.type === "add_field_block") as {
      type: "add_field_block";
      block?: { calc?: { template: string; options?: Record<string, string | number | boolean> } };
    }[];
    expect(blocks.length).toBe(2);
    for (const blk of blocks) {
      expect(blk.block?.calc?.template).toBe("struct.wood_shear_wall");
      const spec = woodShearWallSheetSpec({ options: blk.block?.calc?.options });
      if ("refused" in spec) throw new Error(spec.refused);
      const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
      if ("refused" in ev) throw new Error(ev.refused);
      expect(renderCalcSheet(spec, ev).text).toContain("PASS");
    }
  });

  it("composes woodShearWallCheck and woodShearWallBlock with documents.placeCalcBlock", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const res = structural.woodShearWallCheck(ctx, BASE_SPEC);
        ctx.report("Check", { passes: res.passes, shearPasses: res.shearPasses, driftPasses: res.driftPasses });
        const block = structural.woodShearWallBlock({ ...BASE_SPEC, mark: "West Line", title: "WEST LINE SHEAR WALL" });
        const sheet = documents.sheet(ctx, { number: "S-507", name: "WEST LINE" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(25) }, { title: block.title, options: block.options });
      },
    });
    const out = await runScript(script, { slice: sliceWithCalcBlocks({}), values: {}, scriptHash: "sha256:wsw-kit" });
    if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
    const rep = (out.report ?? []).find((r) => r.label === "Check")?.value as { passes: boolean; shearPasses: boolean; driftPasses: boolean };
    expect(rep).toEqual({ passes: true, shearPasses: true, driftPasses: true });
  });

  it("rejects unknown options on woodShearWallCheck and woodShearWallBlock (top-level and nested)", async () => {
    expect(() => structural.woodShearWallBlock({ ...BASE_SPEC, unknownOpt: 1 } as never)).toThrow(/unknownOpt/);
    expect(() =>
      structural.woodShearWallBlock({
        ...BASE_SPEC,
        specific_gravity: { value: 0.5, source: "NDS", extra: true },
      } as never),
    ).toThrow(/extra/);
    expect(() =>
      structural.woodShearWallBlock({
        ...BASE_SPEC,
        segments: [{ id: "SW-1", length_ft: 8, height_ft: 10, bogusSegKey: 1 }],
      } as never),
    ).toThrow(/bogusSegKey/);

    const badCheck = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        structural.woodShearWallCheck(ctx, { ...BASE_SPEC, bogusKey: 1 } as never);
      },
    });
    await expect(runScript(badCheck, { slice: sliceModel(EMPTY_MODEL, {}), values: {}, scriptHash: "sha256:bad-wsw" })).rejects.toThrow(/bogusKey/);
  });

  it("is discoverable via searchReference for AWC SDPWS-2021 wood shear wall queries", () => {
    const hits = searchReference("AWC SDPWS wood structural panel shear wall design", 5).map((h) => h.name);
    expect(hits).toContain("structural.woodShearWallCheck");
  });
});
