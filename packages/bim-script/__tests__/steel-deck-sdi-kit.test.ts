/**
 * @jest-environment node
 *
 * Script-kit exposure for ANSI/SDI C-2017 composite steel floor deck slab
 * design (`structural.steelDeckSdiCheck`, `structural.steelDeckSdiBlock`),
 * upfront `assertKnownOptions` refusal, discovery, and live calc sheet block
 * placement via `documents.placeCalcBlock`.
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import {
  checkScriptOutput,
  defineScript,
  documents,
  runScript,
  searchReference,
  sliceModel,
  structural,
  units,
  type ScriptContext,
  type SteelDeckSdiCheckSpec,
} from "../src";
import steelDeckSdiExample from "../examples/steel-deck-sdi";

installFirstPartyAddOns();

const EMPTY_MODEL: ModelState = {
  modelId: "steel-deck-sdi-kit-test",
  revision: 1 as Revision,
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
};

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

const OFFICE_SPEC: SteelDeckSdiCheckSpec = {
  mark: "SD-1",
  deck_profile: "2VL",
  gage: 20,
  fy_ksi: 40,
  slab_total_depth_in: 5.25,
  concrete_type: "light_weight",
  fc_psi: 3500,
  span_ft: 9,
  span_condition: "triple",
  design_method: "LRFD",
  sdl_psf: 15,
  ll_psf: 50,
};

describe("structural.steelDeckSdiCheck and structural.steelDeckSdiBlock", () => {
  it("runs structural.steelDeckSdiCheck read-only on an empty model and returns exact SDI C-2017 results", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const office = structural.steelDeckSdiCheck(ctx, OFFICE_SPEC);
        const overspan = structural.steelDeckSdiCheck(ctx, {
          mark: "SD-FAIL",
          deck_profile: "1.5VL",
          gage: 22,
          slab_total_depth_in: 4.5,
          concrete_type: "normal_weight",
          fc_psi: 3500,
          span_ft: 10,
          span_condition: "single",
          design_method: "LRFD",
        });
        ctx.report("Deck checks", {
          officeStatus: office.status,
          officeShoring: office.shoringRequired,
          officeWwr: office.detail.recommendedWwr,
          overspanStatus: overspan.status,
          overspanShoring: overspan.shoringRequired,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:steel-deck-sdi-check-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
    const report = out.report?.find((r) => r.label === "Deck checks")?.value as Record<string, unknown>;
    expect(report).toEqual({
      officeStatus: "PASS",
      officeShoring: false,
      officeWwr: "6x6-W2.1xW2.1",
      overspanStatus: "FAIL",
      overspanShoring: true,
    });
  });

  it("places a live struct.steel_deck_sdi calc block via structural.steelDeckSdiBlock + documents.placeCalcBlock", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const block = structural.steelDeckSdiBlock(OFFICE_SPEC);
        const sheet = documents.sheet(ctx, { number: "S-794", name: "COMPOSITE STEEL DECK SLAB" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
          title: block.title,
          options: block.options,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(EMPTY_MODEL, script.manifest.reads, [], FEATURES),
      values: {},
      scriptHash: "sha256:steel-deck-sdi-block-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
  });

  it("runs the steel-deck-sdi example cleanly on an empty model", async () => {
    const out = await runScript(steelDeckSdiExample, {
      slice: sliceModel(EMPTY_MODEL, steelDeckSdiExample.manifest.reads, [], FEATURES),
      values: { sheet: "S-794" },
      scriptHash: "sha256:steel-deck-sdi-example-test",
    });
    expect(out.kind).toBe("edits");
    const check = checkScriptOutput(EMPTY_MODEL, out, { features: FEATURES, pictures: false });
    expect(check.ok).toBe(true);
  });

  it("refuses misspelled top-level and nested custom_deck options upfront before calling ctx.calc", () => {
    const calc = jest.fn();
    const fakeCtx = { calc, edit: () => undefined, id: () => "x", report: () => undefined } as unknown as ScriptContext;

    expect(() =>
      structural.steelDeckSdiCheck(fakeCtx, { ...OFFICE_SPEC, deckProfile: "2VL" } as unknown as SteelDeckSdiCheckSpec),
    ).toThrow(/deckProfile/);
    expect(() =>
      structural.steelDeckSdiCheck(fakeCtx, {
        ...OFFICE_SPEC,
        custom_deck: { ip_in4_ft: 0.4, badField: 1 } as never,
      }),
    ).toThrow(/badField/);
    expect(calc).not.toHaveBeenCalled();

    expect(() =>
      structural.steelDeckSdiBlock({ ...OFFICE_SPEC, spanFt: 9 } as unknown as SteelDeckSdiCheckSpec),
    ).toThrow(/spanFt/);
    expect(() =>
      structural.steelDeckSdiBlock({ ...OFFICE_SPEC, slab_total_depth_in: 1.5 }),
    ).toThrow(/slab_total_depth_in/);
  });

  it("is discoverable via searchReference without hurting existing structural queries", () => {
    const hits = searchReference("composite steel floor deck SDI C-2017", 5).map((h) => h.name);
    expect(hits).toEqual(expect.arrayContaining(["structural.steelDeckSdiCheck"]));
    const blockHits = searchReference("steelDeckSdiBlock", 3).map((h) => h.name);
    expect(blockHits).toContain("structural.steelDeckSdiBlock");
  });
});
