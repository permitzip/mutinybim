// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * End-to-end script-kit coverage for `structural.aciAnchorBoltCheck` and
 * `structural.aciAnchorBoltBlock` (#76), including runnable example execution,
 * live calc block placement + evaluation, strict unknown-option rejection, and
 * `searchReference` discovery.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, BLOCKS_CALC_FEATURE, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { aciAnchorBoltSheetSpec } from "@permitzip/bim-pack-structural";
import { defineScript, documents, runScript, searchReference, sliceModel, structural, units } from "../src";
import aciAnchorBoltExample from "../examples/aci-anchor-bolt";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "synthetic-anchor",
  revision: asRevision(0),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const BASE_SPEC = {
  steel_grade: "F1554-36" as const,
  d_a_in: 0.75,
  nx: 2,
  ny: 2,
  sx_in: 8,
  sy_in: 8,
  h_ef_in: 10,
  h_a_in: 18,
  c_a1_in: 15,
  c_a2_in: 15,
  fc_psi: 4000,
  lambda_a: 1.0,
  cracked: true,
  condition: "B" as const,
  grout_pad: false,
  seismic: false,
  n_ua_kip: 25,
  v_ua_kip: 10,
};

const sliceWithCalcBlocks = (reads: Parameters<typeof sliceModel>[1]) => ({
  ...sliceModel(EMPTY_MODEL, reads),
  features: [BLOCKS_CALC_FEATURE],
});

describe("structural.aciAnchorBoltCheck and structural.aciAnchorBoltBlock", () => {
  it("runs the aci-anchor-bolt example end-to-end and places valid live calc sheet blocks", async () => {
    const answer = await runScript(aciAnchorBoltExample, {
      slice: sliceWithCalcBlocks(aciAnchorBoltExample.manifest.reads),
      values: { sheet: "S-795" },
      scriptHash: "sha256:aci-anchor-bolt-example",
    });
    if (answer.kind !== "edits") throw new Error(`Expected edits, got ${answer.kind}`);
    expect(answer.steps).toBeGreaterThanOrEqual(3);

    const bpReport = (answer.report ?? []).find((r) => r.label.includes("4-bolt F1554 Gr. 36"))?.value as {
      passes: boolean;
      overall_utilization: number;
      governing_tension_mode: string;
      governing_shear_mode: string;
      reference_cases: number;
    };
    expect(bpReport).toMatchObject({
      passes: true,
      governing_tension_mode: "concrete_breakout_tension",
      governing_shear_mode: "concrete_breakout_shear",
      reference_cases: 4,
    });
    expect(bpReport.overall_utilization).toBeCloseTo(0.8288, 3);

    const steps = answer.batches.flatMap((b) => b.commands);
    const blocks = steps.filter((c) => c.type === "add_field_block") as {
      type: "add_field_block";
      block?: { calc?: { template: string; options?: Record<string, string | number | boolean> } };
    }[];
    expect(blocks).toHaveLength(2);
    for (const addBlock of blocks) {
      expect(addBlock.block?.calc?.template).toBe("struct.anchor_bolt_aci318");
      const sheetSpec = aciAnchorBoltSheetSpec({ options: addBlock.block?.calc?.options });
      if ("refused" in sheetSpec) throw new Error(sheetSpec.refused);
      const ev = evaluateCalcSheet({ elements: {} }, sheetSpec, { tables: { table: () => null }, limits: {} });
      if ("refused" in ev) throw new Error(ev.refused);
      expect(renderCalcSheet(sheetSpec, ev).text).toContain("PASS");
    }
  });

  it("exposes aciAnchorBoltBlock options directly composable with documents.placeCalcBlock", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const res = structural.aciAnchorBoltCheck(ctx, {
          steel_grade: "F1554-55",
          d_a_in: 1.0,
          a_brg_in2: 1.2,
          h_ef_in: 16,
          h_a_in: 24,
          c_a1_in: 4,
          c_a2_in: 6,
          fc_psi: 5000,
          cracked: false,
          condition: "A",
          n_ua_kip: 14,
          v_ua_kip: 2.5,
        });
        ctx.report("Blowout check", {
          passes: res.passes,
          governingTensionMode: res.governingTensionMode,
          governingShearMode: res.governingShearMode,
          overallUtilization: res.overallUtilization,
        });
        const block = structural.aciAnchorBoltBlock({ ...BASE_SPEC, mark: "BP-A1", title: "BASE PLATE A1 ANCHORS" });
        const sheet = documents.sheet(ctx, { number: "S-509", name: "ANCHOR CHECK" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(25) }, { title: block.title, options: block.options });
      },
    });
    const out = await runScript(script, { slice: sliceWithCalcBlocks({}), values: {}, scriptHash: "sha256:anchor-kit" });
    if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
    const rep = (out.report ?? []).find((r) => r.label === "Blowout check")?.value as {
      passes: boolean;
      governingTensionMode: string;
      governingShearMode: string;
      overallUtilization: number;
    };
    expect(rep.passes).toBe(true);
    expect(rep.governingTensionMode).toBe("side_face_blowout");
    expect(rep.governingShearMode).toBe("concrete_breakout_shear");
    expect(rep.overallUtilization).toBeCloseTo(0.9276, 3);
  });

  it("rejects unknown options on aciAnchorBoltCheck and aciAnchorBoltBlock", async () => {
    expect(() => structural.aciAnchorBoltBlock({ ...BASE_SPEC, unknownOpt: 1 } as never)).toThrow(/unknownOpt/);
    const badCheck = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        structural.aciAnchorBoltCheck(ctx, { ...BASE_SPEC, bogusKey: 1 } as never);
      },
    });
    await expect(runScript(badCheck, { slice: sliceModel(EMPTY_MODEL, {}), values: {}, scriptHash: "sha256:bad-anchor" })).rejects.toThrow(/bogusKey/);
  });

  it("is discoverable via searchReference for ACI 318-19 concrete anchor bolt queries", () => {
    const hits = searchReference("ACI 318-19 concrete anchor bolt tension shear breakout", 5).map((h) => h.name);
    expect(hits).toContain("structural.aciAnchorBoltCheck");
  });
});
