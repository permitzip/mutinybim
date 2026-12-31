// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Script-kit tests for `structural.steelTensionGussetCheck` and
 * `structural.steelTensionGussetBlock`, runnable example execution,
 * live calc sheet block evaluation, strict option rejection, and
 * `searchReference` discovery.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, BLOCKS_CALC_FEATURE, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { steelTensionGussetSheetSpec } from "@permitzip/bim-pack-structural";
import { defineScript, documents, runScript, searchReference, sliceModel, structural, units } from "../src";
import steelTensionGussetExample from "../examples/steel-tension-gusset";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "synthetic-tension-gusset",
  revision: asRevision(0),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const sliceWithCalcBlocks = (reads: Parameters<typeof sliceModel>[1]) => ({
  ...sliceModel(EMPTY_MODEL, reads),
  features: [BLOCKS_CALC_FEATURE],
});

const BOLTED_SPEC = {
  connection_type: "bolted" as const,
  tu_kip: 110,
  ag_in2: 5.72,
  t_brace_in: 0.375,
  x_bar_in: 1.13,
  fy_brace_ksi: 36,
  fu_brace_ksi: 58,
  length_ft: 16,
  r_min_in: 1.23,
  t_gusset_in: 0.5,
  fy_gusset_ksi: 50,
  fu_gusset_ksi: 65,
  d_bolt_in: 0.75,
  bolt_grade: "A325-N" as const,
  n_shear_planes: 2 as const,
  n_rows: 4,
  n_lines: 1,
  s_in: 3.0,
  le_in: 1.5,
  lv_in: 1.5,
};

describe("structural.steelTensionGussetCheck & structural.steelTensionGussetBlock", () => {
  it("runs the steel-tension-gusset example end-to-end and evaluates its live calc sheet block", async () => {
    const answer = await runScript(steelTensionGussetExample, {
      slice: sliceWithCalcBlocks(steelTensionGussetExample.manifest.reads),
      values: { sheet: "S-794" },
      scriptHash: "sha256:steel-tension-gusset-example",
    });
    if (answer.kind !== "edits") throw new Error(`Expected edits, got ${answer.kind}`);
    expect(answer.steps).toBeGreaterThanOrEqual(2);

    const boltedRep = (answer.report ?? []).find((r) => r.label === "Bolted double-angle brace & gusset (AISC 360-22 Ch. D & J)")?.value as {
      passes: boolean;
      governing_limit_state: string;
      governing_dcr: number;
      reference_cases: number;
    };
    expect(boltedRep.passes).toBe(true);
    expect(boltedRep.governing_limit_state).toBe("bolt_group_combined");
    expect(boltedRep.governing_dcr).toBeCloseTo(0.7894, 3);
    expect(boltedRep.reference_cases).toBe(4);

    const weldedRep = (answer.report ?? []).find((r) => r.label === "Welded slotted HSS brace & gusset (AISC 360-22 Ch. D & J)")?.value as {
      passes: boolean;
      governing_limit_state: string;
      governing_dcr: number;
      whitmore_truncated: boolean;
    };
    expect(weldedRep.passes).toBe(true);
    expect(weldedRep.governing_limit_state).toBe("fillet_weld_shear");
    expect(weldedRep.governing_dcr).toBeCloseTo(0.7698, 3);
    expect(weldedRep.whitmore_truncated).toBe(true);

    const steps = answer.batches.flatMap((b) => b.commands);
    const addBlock = steps.find((c) => c.type === "add_field_block") as {
      type: "add_field_block";
      block?: { calc?: { template: string; options?: Record<string, string | number | boolean> } };
    };
    expect(addBlock?.block?.calc?.template).toBe("struct.steel_tension_gusset");
    const sheetSpec = steelTensionGussetSheetSpec({ options: addBlock.block?.calc?.options });
    if ("refused" in sheetSpec) throw new Error(sheetSpec.refused);
    const ev = evaluateCalcSheet({ elements: {} }, sheetSpec, { tables: { table: () => null }, limits: {} });
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.values.peak_dcr).toBeCloseTo(0.7894, 3);
    expect(renderCalcSheet(sheetSpec, ev).text).toContain("PASS");
  });

  it("refuses unknown top-level and nested u_override options on both check and block helpers", async () => {
    expect(() =>
      structural.steelTensionGussetBlock({
        ...BOLTED_SPEC,
        unknownOption: 1,
      } as never),
    ).toThrow(/unknownOption/);

    expect(() =>
      structural.steelTensionGussetBlock({
        ...BOLTED_SPEC,
        u_override: { value: 0.85, source: "AISC Table D3.1", badField: true } as never,
      }),
    ).toThrow(/badField/);

    const badCheck = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        structural.steelTensionGussetCheck(ctx, { ...BOLTED_SPEC, bogusKey: 1 } as never);
      },
    });
    await expect(runScript(badCheck, { slice: sliceModel(EMPTY_MODEL, {}), values: {}, scriptHash: "sha256:bad-tg" })).rejects.toThrow(/bogusKey/);

    const directBlock = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const block = structural.steelTensionGussetBlock({ ...BOLTED_SPEC, mark: "BR-2", title: "BRACE BR-2" });
        const sheet = documents.sheet(ctx, { number: "S-802", name: "BRACE CHECK" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
          title: block.title,
          options: block.options,
        });
      },
    });
    const out = await runScript(directBlock, { slice: sliceWithCalcBlocks({}), values: {}, scriptHash: "sha256:tg-direct" });
    expect(out.kind).toBe("edits");
  });

  it("is naturally discoverable in searchReference without displacing documents.underlays", () => {
    const braceHits = searchReference("steel tension brace gusset plate Whitmore", 5).map((h) => h.name);
    expect(braceHits.slice(0, 3)).toContain("structural.steelTensionGussetCheck");

    const thorntonHits = searchReference("gusset plate compression buckling Thornton AISC 360", 5).map((h) => h.name);
    expect(thorntonHits.slice(0, 3)).toContain("structural.steelTensionGussetCheck");

    const pdfHits = searchReference("which PDF pages are linked", 5).map((h) => h.name);
    expect(pdfHits.slice(0, 3)).toContain("documents.underlays");
  });
});
