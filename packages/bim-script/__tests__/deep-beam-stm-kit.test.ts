/**
 * @jest-environment node
 *
 * Script-kit tests for `structural.deepBeamStm` and
 * `structural.deepBeamStmBlock`, the `deep-beam-stm` example (two side-by-side
 * live blocks on S-797), sheet layout inspection, and `searchReference` discovery.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, BLOCKS_CALC_FEATURE, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { deepBeamStmSheetSpec } from "@permitzip/bim-pack-structural";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import deepBeamStmExample from "../examples/deep-beam-stm";
import {
  checkScriptOutput,
  defineScript,
  documents,
  runScript,
  searchReference,
  sliceModel,
  structural,
  units,
} from "../src";

installFirstPartyAddOns();

const EMPTY: ModelState = {
  modelId: "deep-beam-stm-kit-test",
  revision: asRevision(0),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const FEATURES = [...new Set([BLOCKS_CALC_FEATURE, ...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

describe("structural.deepBeamStm and structural.deepBeamStmBlock", () => {
  it("runs deep-beam-stm example via ctx.calc and places two live blocks on S-797", async () => {
    const out = await runScript(deepBeamStmExample, {
      slice: sliceModel(EMPTY, deepBeamStmExample.manifest.reads, [], FEATURES),
      values: { sheet: "S-797" },
      scriptHash: "sha256:deep-beam-stm-example",
    });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;

    const check = checkScriptOutput(EMPTY, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);

    const summary = (out.report ?? []).find((r) => r.label === "ACI 318-19 deep beam STM summary")?.value as {
      reference_cases: number;
      tg1_transfer_girder: { status: string; theta_deg: number; beta_s: number };
      db2_short_span: { status: string; beta_s: number };
      no_grid_bottle_strut_fail: { status: string; beta_s: number; failed_checks: string[] };
      shear_cap_edge_fail: { status: string; failed_checks: string[] };
    };
    expect(summary).toBeDefined();
    expect(summary.reference_cases).toBe(4);
    expect(summary.tg1_transfer_girder.status).toBe("PASS");
    expect(summary.tg1_transfer_girder.theta_deg).toBeCloseTo(45, 2);
    expect(summary.tg1_transfer_girder.beta_s).toBe(0.75);
    expect(summary.db2_short_span.status).toBe("PASS");
    expect(summary.db2_short_span.beta_s).toBe(0.75);
    expect(summary.no_grid_bottle_strut_fail.status).toBe("FAIL");
    expect(summary.no_grid_bottle_strut_fail.beta_s).toBeCloseTo(0.4, 3);
    expect(summary.no_grid_bottle_strut_fail.failed_checks).toContain("diagonal_strut");
    expect(summary.shear_cap_edge_fail.status).toBe("FAIL");
    expect(summary.shear_cap_edge_fail.failed_checks).toContain("shear_cap");

    const steps = out.batches.flatMap((b) => b.commands);
    const addBlocks = steps.filter((c) => c.type === "add_field_block") as Array<{
      type: "add_field_block";
      block?: { calc?: { template: string; options?: Record<string, string | number | boolean> } };
    }>;
    expect(addBlocks).toHaveLength(2);
    for (const block of addBlocks) {
      expect(block.block?.calc?.template).toBe("struct.deep_beam_stm");
      const spec = deepBeamStmSheetSpec({ options: block.block?.calc?.options });
      if ("refused" in spec) throw new Error(spec.refused);
      const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
      if ("refused" in ev) throw new Error(ev.refused);
      const rendered = renderCalcSheet(spec, ev);
      expect(rendered.text).toContain("PASS");
      expect(rendered.text).not.toMatch(/\{[a-z_]+\}/);
    }
  });

  it("places TG-1 and DB-2 side by side with zero overlaps and zero out-of-bounds items", async () => {
    const layoutScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const tg1 = structural.deepBeamStmBlock({
          mark: "TG-1",
          width_in: 24,
          depth_in: 72,
          clear_span_in: 102,
          center_span_in: 120,
          shear_span_in: 60,
          load_bearing_length_in: 24,
          support_bearing_length_in: 18,
          tie_centroid_from_bottom_in: 6,
          top_node_height_in: 12,
          fc_psi: 5000,
          factored_point_load_kips: 600,
          vertical_bar_size: "#5",
          vertical_spacing_in: 10,
          horizontal_bar_size: "#5",
          horizontal_spacing_in: 10,
          provided_tie_area_in2: 12,
          support_overhang_in: 24,
        });
        const db2 = structural.deepBeamStmBlock({
          mark: "DB-2",
          width_in: 20,
          depth_in: 60,
          clear_span_in: 150,
          center_span_in: 168,
          shear_span_in: 48,
          load_configuration: "twin_symmetric",
          load_bearing_length_in: 18,
          support_bearing_length_in: 18,
          tie_centroid_from_bottom_in: 5,
          top_node_height_in: 10,
          fc_psi: 5000,
          factored_point_load_kips: 280,
          include_self_weight: true,
          vertical_bar_size: "#5",
          vertical_spacing_in: 10,
          horizontal_bar_size: "#5",
          horizontal_spacing_in: 10,
          provided_tie_area_in2: 9,
          support_overhang_in: 24,
        });
        const sheet = documents.sheet(ctx, { number: "S-797", name: "DEEP BEAM STM" });
        documents.placeCalcBlock(ctx, sheet, tg1.template, { x: units.mm(22), y: units.mm(20) }, {
          title: tg1.title,
          options: tg1.options,
          textSize: units.mm(1.8),
        });
        documents.placeCalcBlock(ctx, sheet, db2.template, { x: units.mm(440), y: units.mm(20) }, {
          title: db2.title,
          options: db2.options,
          textSize: units.mm(1.8),
        });
        const layout = documents.inspectSheetLayout(ctx, sheet);
        ctx.report("layout", {
          overlaps: layout.overlaps.length,
          outOfBounds: layout.outOfBounds.length,
          items: layout.items.length,
        });
      },
    });
    const out = await runScript(layoutScript, {
      slice: sliceModel(EMPTY, layoutScript.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:deep-beam-stm-layout",
    });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    const layout = (out.report ?? []).find((r) => r.label === "layout")?.value as {
      overlaps: number;
      outOfBounds: number;
      items: number;
    };
    expect(layout.items).toBe(2);
    expect(layout.overlaps).toBe(0);
    expect(layout.outOfBounds).toBe(0);
  });

  it("refuses misspelled options immediately via assertKnownOptions", async () => {
    const badCheck = defineScript({
      kind: "check",
      reads: {},
      parameters: {},
      run(ctx) {
        structural.deepBeamStm(ctx, {
          width_in: 24,
          depth_in: 72,
          shear_span_in: 60,
          load_bearing_length_in: 24,
          support_bearing_length_in: 18,
          tie_centroid_from_bottom_in: 6,
          fc_psi: 5000,
          factored_point_load_kips: 600,
          bogus_key: 1,
        } as never);
      },
    });
    await expect(
      runScript(badCheck, {
        slice: sliceModel(EMPTY, badCheck.manifest.reads, [], FEATURES),
        values: {},
        scriptHash: "sha256:bad-deep-beam-check",
      }),
    ).rejects.toThrow(/bogus_key/);

    expect(() =>
      structural.deepBeamStmBlock({
        width_in: 24,
        depth_in: 72,
        shear_span_in: 60,
        load_bearing_length_in: 24,
        support_bearing_length_in: 18,
        tie_centroid_from_bottom_in: 6,
        fc_psi: 5000,
        factored_point_load_kips: 600,
        unknown_flag: true,
      } as never),
    ).toThrow(/unknown_flag/);
  });

  it("surfaces structural.deepBeamStm #1 for deep beam strut-and-tie searches", () => {
    const hits = searchReference("deep beam strut and tie");
    expect(hits[0]?.name).toBe("structural.deepBeamStm");
  });
});
