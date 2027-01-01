/**
 * @jest-environment node
 *
 * Script-kit tests for `structural.slabOnGradeDesign` and
 * `structural.slabOnGradeDesignBlock`, the `slab-on-grade-design` runnable
 * example (side-by-side PASS/FAIL live blocks on S-777), live calc sheet
 * evaluation, pack decoupling, and `searchReference` discovery.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, BLOCKS_CALC_FEATURE, DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import { slabOnGradeDesignSheetSpec } from "@permitzip/bim-pack-structural";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import slabOnGradeExample from "../examples/slab-on-grade-design";
import { checkScriptOutput, defineScript, documents, runScript, searchReference, sliceModel, structural, units } from "../src";

installFirstPartyAddOns();

const EMPTY: ModelState = {
  modelId: "slab-on-grade-design-kit-test",
  revision: asRevision(0),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const FEATURES = [...new Set([BLOCKS_CALC_FEATURE, ...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

describe("structural.slabOnGradeDesign and structural.slabOnGradeDesignBlock", () => {
  it("stays strictly pack-decoupled with zero direct @permitzip/bim-pack-structural imports", () => {
    const source = readFileSync(join(__dirname, "../src/kit-slab-on-grade.ts"), "utf8");
    expect(source).not.toContain("@permitzip/bim-pack-structural");
  });

  it("runs the slab-on-grade-design example placing side-by-side PASS & FAIL live blocks on S-777 with zero overlaps", async () => {
    const out = await runScript(slabOnGradeExample, {
      slice: sliceModel(EMPTY, slabOnGradeExample.manifest.reads, [], FEATURES),
      values: { sheet: "S-777" },
      scriptHash: "sha256:slab-on-grade-design-example",
    });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;

    const check = checkScriptOutput(EMPTY, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);

    const summary = (out.report ?? []).find((r) => r.label === "Industrial slab-on-grade design (ACI 360R-10)")?.value as Record<string, unknown>;
    expect(summary).toBeDefined();
    expect(summary.sheetNumber).toBe("S-777");
    expect(summary.referenceCases).toBe(4);
    expect(summary.initialForklift).toMatchObject({ thicknessIn: 8, status: "fail" });
    expect(summary.sog1).toMatchObject({ thicknessIn: 11.5, status: "pass", recommendedThicknessIn: 11.5 });
    expect(summary.sog2).toMatchObject({ status: "fail", recommendedThicknessIn: 17.5 });
    expect(summary.layout).toMatchObject({ overlaps: 0, outOfBounds: 0, items: 2 });

    const steps = out.batches.flatMap((b) => b.commands);
    const blockCommands = steps.filter((c) => c.type === "add_field_block") as Array<{
      type: "add_field_block";
      block?: { calc?: { template: string; options?: Record<string, string | number> } };
    }>;
    expect(blockCommands).toHaveLength(2);
    expect(blockCommands[0]?.block?.calc?.options).toMatchObject({
      thickness_in: 11.5,
      wheel_interaction_factor: 2,
      wheel_interaction_source: expect.stringContaining("two equal wheel peaks"),
    });
    for (const cmd of blockCommands) {
      expect(cmd.block?.calc?.template).toBe("struct.slab_on_grade_design");
      const spec = slabOnGradeDesignSheetSpec({ options: cmd.block?.calc?.options });
      if ("refused" in spec) throw new Error(spec.refused);
      const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
      if ("refused" in ev) throw new Error(ev.refused);
      const rendered = renderCalcSheet(spec, ev).text;
      expect(rendered).not.toMatch(/\{[a-z_]+\}/);
    }
  });

  it("refuses misspelled options immediately via assertKnownOptions", async () => {
    const badCheck = defineScript({
      kind: "check",
      reads: {},
      parameters: {},
      run(ctx) {
        structural.slabOnGradeDesign(ctx, {
          thickness_in: 8,
          fc_psi: 4000,
          subgrade_modulus_pci: 150,
          wheel_load_lb: 8500,
          contact_area_in2: 36,
          unknownField: 1,
        } as never);
      },
    });
    await expect(
      runScript(badCheck, {
        slice: sliceModel(EMPTY, badCheck.manifest.reads, [], FEATURES),
        values: {},
        scriptHash: "sha256:bad-sog-check",
      }),
    ).rejects.toThrow(/unknownField/);

    expect(() =>
      structural.slabOnGradeDesignBlock({
        thickness_in: 8,
        fc_psi: 4000,
        subgrade_modulus_pci: 150,
        wheel_load_lb: 8500,
        contact_area_in2: 36,
        badOption: true,
      } as never),
    ).toThrow(/badOption/);
    expect(() =>
      structural.slabOnGradeDesignBlock({
        thickness_in: 8,
        fc_psi: 4000,
        subgrade_modulus_pci: 150,
        wheel_load_lb: 8500,
        contact_area_in2: 36,
        joint_spacing_ft: { value: 12 },
      } as never),
    ).toThrow(/joint_spacing_ft/);
  });

  it("supports custom rectangular baseplate interior check with tested rupture and explicit sheet block title", async () => {
    const customScript = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const res = structural.slabOnGradeDesign(ctx, {
          mark: "RACK-9",
          thickness_in: 9.0,
          fc_psi: 4500,
          subgrade_modulus_pci: 200,
          safety_factor: 1.7,
          modulus_of_rupture_psi: 600,
          wheel_spacing_in: 120,
          wheel_interaction_factor: 1,
          wheel_interaction_source: "Synthetic independent foundation panels",
          wheel_load_lb: 18000,
          plate_length_in: 8,
          plate_width_in: 6,
          load_position: "interior",
          joint_spacing_ft: 18,
        });
        const block = structural.slabOnGradeDesignBlock({
          mark: "RACK-9",
          title: "CUSTOM RACK SLAB CHECK",
          thickness_in: 9.0,
          fc_psi: 4500,
          subgrade_modulus_pci: 200,
          safety_factor: 1.7,
          modulus_of_rupture_psi: 600,
          wheel_spacing_in: 120,
          wheel_interaction_factor: 1,
          wheel_interaction_source: "Synthetic independent foundation panels",
          wheel_load_lb: 18000,
          plate_length_in: 8,
          plate_width_in: 6,
          load_position: "interior",
          joint_spacing_ft: 18,
        });
        const sheet = documents.sheet(ctx, { number: "S-778", name: "RACK SLAB CHECK" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(25) }, { title: block.title, options: block.options });
        ctx.report("rack", { status: res.status, title: block.title, bo: res.detail.punchingPerimeterIn });
      },
    });
    const out = await runScript(customScript, {
      slice: sliceModel(EMPTY, customScript.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:custom-rack-sog",
    });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    expect((out.report ?? [])[0]?.value).toEqual({ status: "pass", title: "CUSTOM RACK SLAB CHECK", bo: 55 });
  });

  it("discovers structural.slabOnGradeDesign and slab-on-grade-design via searchReference", () => {
    for (const q of [
      "ACI 360R slab on grade forklift thickness Westergaard",
      "industrial slab on grade rack post punching shear",
      "subgrade drag reinforcement joint spacing slab on grade",
      "slabOnGradeDesign",
    ]) {
      const hits = searchReference(q);
      const top = hits.slice(0, 3).map((h) => h.name);
      expect(
        top.some((n) => n === "structural.slabOnGradeDesign" || n === "structural.slabOnGradeDesignBlock" || n === "slab-on-grade-design"),
      ).toBe(true);
    }
  });
});
