// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * End-to-end script-kit coverage for `structural.steelShearTabCheck` and
 * `structural.steelShearTabBlock`, strict option rejection, live calc block
 * placement on a sheet, and `searchReference` discovery.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  executeCommand,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { calcSheetTemplate, evaluateCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { defineScript, documents, runScript, searchReference, sliceModel, structural, units } from "../src";

installFirstPartyAddOns();

const FEATURES = Object.values(PROTOCOL_FEATURES);

function emptyModel(): ModelState {
  return { modelId: "shear-tab-kit-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function applyOutput(base: ModelState, output: Awaited<ReturnType<typeof runScript>>): ModelState {
  if (output.kind !== "edits") throw new Error("Expected edits output");
  const features = new Set<string>(FEATURES);
  let cur = base;
  for (const batch of output.batches) {
    const r = withUpgradePolicy((f) => features.has(f), () => executeCommand(cur, batch as Command));
    if (!r.ok) throw new Error(`Batch failed: ${r.error.message}`);
    cur = r.model;
  }
  return cur;
}

const VALID_SPEC = {
  basis: "lrfd" as const,
  shear_kip: 40,
  bolt_count: 3,
  bolt_diameter_in: 0.75,
  bolt_fnv_ksi: { value: 54, source: "AISC 360-22 Table J3.2 Group A-N (synthetic)" },
  bolt_spacing_in: 3.0,
  edge_vertical_in: 1.5,
  edge_horizontal_in: 1.5,
  eccentricity_in: 3.0,
  plate_thickness_in: 0.375,
  plate_length_in: 9.0,
  plate_fy_ksi: { value: 36, source: "ASTM A36 (synthetic)" },
  plate_fu_ksi: { value: 58, source: "ASTM A36 (synthetic)" },
  weld_size_in: 0.25,
  weld_fexx_ksi: { value: 70, source: "AWS E70XX (synthetic)" },
};

describe("structural.steelShearTabCheck and structural.steelShearTabBlock", () => {
  it("runs steelShearTabCheck and places a live steelShearTabBlock on a sheet through runScript", async () => {
    const model = emptyModel();
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const res = structural.steelShearTabCheck(ctx, VALID_SPEC);
        ctx.report("check", {
          calc: res.calc,
          basis: res.basis,
          governing: res.governingLimitState,
          available: Number(res.governingAvailableKip.toFixed(2)),
          utilization: Number(res.utilization.toFixed(4)),
          passes: res.passes,
          ductilityOk: res.plateDuctilityOk,
          warnings: res.warnings,
        });
        const sheet = documents.sheet(ctx, { number: "S-501", name: "STEEL SHEAR TAB", discipline: "structure" });
        const block = structural.steelShearTabBlock({ ...VALID_SPEC, mark: "ST-1" });
        const itemId = documents.placeCalcBlock(
          ctx,
          sheet,
          block.template,
          { x: units.mm(25), y: units.mm(30) },
          { title: "SHEAR TAB CALC", options: block.options },
        );
        ctx.report("block", { sheet, itemId, template: block.template });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:steel-shear-tab-kit",
    });

    const checkReport = out.report?.find((r) => r.label === "check")?.value as Record<string, unknown>;
    expect(checkReport).toMatchObject({
      calc: "struct.steel_shear_tab",
      basis: "lrfd",
      governing: "bolt_shear",
      available: 44.39,
      utilization: 0.9010,
      passes: true,
      ductilityOk: true,
    });

    const blockReport = out.report?.find((r) => r.label === "block")?.value as { itemId: string; template: string };
    expect(blockReport.template).toBe("struct.steel_shear_tab");

    const after = applyOutput(model, out);
    const placed = after.elements[blockReport.itemId];
    expect(placed?.kind).toBe("drawing_item");
    if (placed?.kind === "drawing_item" && placed.shape === "field_block" && placed.block?.calc) {
      const tmpl = calcSheetTemplate(placed.block.calc.template);
      expect(tmpl).not.toBeNull();
      const spec = tmpl!.build(after, { options: placed.block.calc.options });
      if ("refused" in spec) throw new Error(spec.refused);
      const evaluated = evaluateCalcSheet(after, spec, { tables: { table: () => null }, limits: {} });
      if ("refused" in evaluated) throw new Error(evaluated.refused);
      expect(evaluated.values.governing_available).toBeCloseTo(44.39, 1);
      expect(evaluated.values.utilization).toBeCloseTo(0.9010, 3);
    } else {
      throw new Error("Placed calc block was not a field_block with calc payload");
    }
  });

  it("rejects unknown options upfront on both steelShearTabCheck and steelShearTabBlock", () => {
    const fakeCtx = { calc: jest.fn() } as unknown as Parameters<typeof structural.steelShearTabCheck>[0];
    expect(() =>
      structural.steelShearTabCheck(fakeCtx, { ...VALID_SPEC, typoOption: 1 } as never),
    ).toThrow(/typoOption/);
    expect((fakeCtx.calc as jest.Mock).mock.calls).toHaveLength(0);

    expect(() =>
      structural.steelShearTabBlock({ ...VALID_SPEC, badKey: true } as never),
    ).toThrow(/badKey/);

    expect(() =>
      structural.steelShearTabBlock({ ...VALID_SPEC, bolt_spacing_in: 1.5 }),
    ).toThrow(/§J3\.4 minimum/);
  });

  it("is discoverable via searchReference and preserves existing PDF underlay discovery", () => {
    const shearSearch = searchReference("steel shear tab bolt block shear AISC");
    const shearNames = shearSearch.map((m) => m.name);
    expect(shearNames.slice(0, 3)).toContain("structural.steelShearTabCheck");

    const pdfSearch = searchReference("which PDF pages are linked");
    const pdfNames = pdfSearch.map((m) => m.name);
    expect(pdfNames.slice(0, 3)).toContain("documents.underlays");
  });
});
