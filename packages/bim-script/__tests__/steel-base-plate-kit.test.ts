// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * End-to-end script-kit tests for `structural.steelBasePlateCheck` and
 * `structural.steelBasePlateBlock`: concentric, ASD, small-moment, large-moment
 * regimes, live sheet block placement, and strict upfront option rejection.
 */
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import { defineScript, documents, runScript, sliceModel, structural, units, type ScriptContext } from "../src";

installFirstPartyAddOns();

const EMPTY: ModelState = { modelId: "steel-bp-kit-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

const FY36 = { value: 36, source: "ASTM A36 structural steel plate" };
const FC4 = { value: 4.0, source: "Project structural notes: 4,000 psi concrete" };

async function exec(run: (ctx: ScriptContext) => void) {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["sheet", "drawing_item"] }, parameters: {}, run });
  return runScript(script, { slice: sliceModel(EMPTY, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:steel-bp-kit" });
}

describe("structural.steelBasePlateCheck & structural.steelBasePlateBlock", () => {
  it("runs concentric LRFD, ASD catalog lookup, small-moment, and large-moment checks end-to-end", async () => {
    const out = await exec((ctx) => {
      const concentric = structural.steelBasePlateCheck(ctx, {
        basis: "lrfd",
        section: "W12X96",
        column_d_in: 12.7,
        column_bf_in: 12.2,
        plate_n_in: 20,
        plate_b_in: 20,
        plate_thickness_in: 1.75,
        plate_fy_ksi: FY36,
        concrete_fc_ksi: FC4,
        support_area_a2_in2: 1600,
        axial_kip: 700,
      });
      const asd = structural.steelBasePlateCheck(ctx, {
        basis: "asd",
        section: "W10X33",
        plate_n_in: 16,
        plate_b_in: 14,
        plate_thickness_in: 1.25,
        plate_fy_ksi: FY36,
        concrete_fc_ksi: FC4,
        axial_kip: 220,
      });
      const largeMoment = structural.steelBasePlateCheck(ctx, {
        basis: "lrfd",
        section: "W12X96",
        column_d_in: 12.7,
        column_bf_in: 12.2,
        plate_n_in: 24,
        plate_b_in: 18,
        plate_thickness_in: 3.0,
        plate_fy_ksi: FY36,
        concrete_fc_ksi: FC4,
        support_area_a2_in2: 1728,
        axial_kip: 250,
        moment_kip_ft: 250,
        anchor_edge_distance_in: 1.5,
      });
      ctx.report("checks", {
        concentric: { status: concentric.status, regime: concentric.regime, tReq: Number(concentric.detail.requiredThicknessIn.toFixed(3)) },
        asd: { status: asd.status, regime: asd.regime, tReq: Number(asd.detail.requiredThicknessIn.toFixed(3)) },
        largeMoment: { status: largeMoment.status, regime: largeMoment.regime, tension: Number(largeMoment.detail.anchorTensionKip.toFixed(3)) },
      });
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    expect(out.steps).toBe(0); // read-only checks emit zero model edits
    expect(out.batches).toHaveLength(0);
    expect(out.report?.[0]?.value).toEqual({
      concentric: { status: "pass", regime: "concentric", tReq: 1.683 },
      asd: { status: "pass", regime: "concentric", tReq: 1.152 },
      largeMoment: { status: "incomplete", regime: "large_moment", tension: 20.426 },
    });
  });

  it("places a live struct.steel_base_plate calculation block on a sheet via structural.steelBasePlateBlock", async () => {
    const out = await exec((ctx) => {
      const sheet = documents.sheet(ctx, { number: "S-501", name: "Base Plate Calculations" });
      const block = structural.steelBasePlateBlock({
        basis: "lrfd",
        section: "W12X96",
        column_d_in: 12.7,
        column_bf_in: 12.2,
        plate_n_in: 24,
        plate_b_in: 18,
        plate_thickness_in: 3.0,
        plate_fy_ksi: FY36,
        concrete_fc_ksi: FC4,
        support_area_a2_in2: 1728,
        axial_kip: 250,
        moment_kip_ft: 250,
        anchor_edge_distance_in: 1.5,
        mark: "BP-A1",
      });
      const itemId = documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(40), y: units.mm(40) }, { options: block.options });
      ctx.report("block", { sheet, itemId, template: block.template, mark: block.options.mark });
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    expect(out.report?.[0]?.value).toMatchObject({ template: "struct.steel_base_plate", mark: "BP-A1" });
    expect(out.batches.flatMap((b) => b.commands).some((c) => c.type === "add_field_block")).toBe(true);
  });

  it("rejects unknown options upfront on both steelBasePlateCheck and steelBasePlateBlock", () => {
    const fakeCtx = { calc: jest.fn() } as unknown as ScriptContext;
    const valid = {
      section: "W10X33",
      plate_n_in: 16,
      plate_b_in: 14,
      plate_thickness_in: 1.25,
      plate_fy_ksi: FY36,
      concrete_fc_ksi: FC4,
      axial_kip: 200,
    };

    expect(() => structural.steelBasePlateCheck(fakeCtx, { ...valid, bogusOption: 1 } as never)).toThrow(/bogusOption/);
    expect(() => structural.steelBasePlateCheck(fakeCtx, { ...valid, plate_fy_ksi: { ...FY36, extra: true } } as never)).toThrow(/extra/);
    expect(fakeCtx.calc).not.toHaveBeenCalled();

    expect(() => structural.steelBasePlateBlock({ ...valid, bogusOption: 1 } as never)).toThrow(/bogusOption/);
    expect(() => structural.steelBasePlateBlock({ ...valid, concrete_fc_ksi: { ...FC4, extra: 1 } } as never)).toThrow(/extra/);
    expect(() => structural.steelBasePlateBlock({ ...valid, axial_kip: 100, moment_kip_ft: 200 })).toThrow(/anchor_edge_distance_in/);
  });
});
