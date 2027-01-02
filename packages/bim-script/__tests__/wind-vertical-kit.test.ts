// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Script-kit tests for `structural.windVertical` and `structural.windVerticalBlock`
 * (#2318): end-to-end execution through `runScript`, live sheet block placement
 * & rendering, upfront `assertKnownOptions` refusal for top-level and nested
 * typos, and discovery ranking (including the PDF underlay regression guard).
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, buildSheetSceneFor, executeCommand, sceneToSvg, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { defineScript, documents, runScript, searchReference, sliceModel, structural, units } from "../src";

installFirstPartyAddOns();

const SRC = "synthetic script kit wind test basis";
const s = (value: number) => ({ value, source: SRC });
const BASE_SPEC = {
  vMph: s(130),
  exposure: { value: "B" as const, source: SRC },
  kd: s(0.85),
  kzt: s(1.0),
  ke: s(1.0),
  g: s(0.85),
  cpWindward: s(0.8),
  cpLeeward: s(-0.5),
  widthFt: 80,
  parapet: { heightFt: 4, gcpn: s(1.5) },
  levels: [
    { name: "Level 2", elevationFt: 12 },
    { name: "Level 3", elevationFt: 24 },
    { name: "Level 4", elevationFt: 36 },
    { name: "Roof", elevationFt: 48 },
  ],
};

describe("structural.windVertical and structural.windVerticalBlock", () => {
  it("runs struct.wind_vertical and places a live rendered sheet block via structural.windVerticalBlock", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {},
      parameters: {},
      run(ctx) {
        const res = structural.windVertical(ctx, BASE_SPEC);
        const block = structural.windVerticalBlock({ ...BASE_SPEC, mark: "EW Wind" });
        const sheet = documents.sheet(ctx, { number: "S-794", name: "WIND VERTICAL" });
        documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(20), y: units.mm(20) }, {
          title: "WIND VERTICAL DISTRIBUTION",
          options: block.options,
        });
        ctx.report("wind", {
          calc: res.calc,
          baseShearKip: Math.round(res.detail.baseShearKip * 100) / 100,
          baseMomentKipFt: Math.round(res.detail.baseOverturningMomentKipFt * 100) / 100,
          parapetForceKip: res.detail.parapet ? Math.round(res.detail.parapet.forceKip * 100) / 100 : null,
          governsMinimum: res.detail.governsMinimum,
        });
      },
    });

    let model: ModelState = { modelId: "wind-vertical-kit", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
    const out = await runScript(script, { slice, values: {}, scriptHash: "sha256:wind-vertical-kit" });
    if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
    expect(out.report).toEqual([
      {
        label: "wind",
        value: {
          calc: "struct.wind_vertical",
          baseShearKip: 111.2,
          baseMomentKipFt: 3444.26,
          parapetForceKip: 14.09,
          governsMinimum: false,
        },
      },
    ]);
    for (const batch of out.batches) {
      const applied = withUpgradePolicy(() => true, () => executeCommand(model, batch));
      if (!applied.ok) throw new Error(applied.error.message);
      model = applied.model;
    }
    const sheet = Object.values(model.elements).find((e) => e.kind === "sheet");
    expect(sheet).toBeDefined();
    const svg = sceneToSvg(buildSheetSceneFor(model, sheet!.id, { projectName: "Test" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("111.2");
    expect(svg).toContain("3,444.26");
    expect(svg).toContain("27.3-4");
  });

  it("refuses unknown top-level and nested option keys upfront via assertKnownOptions", () => {
    expect(() => structural.windVerticalBlock({ ...BASE_SPEC, bogusKey: 1 } as never)).toThrow(/bogusKey/);
    expect(() => structural.windVerticalBlock({ ...BASE_SPEC, vMph: { value: 115, source: SRC, extra: 1 } as never })).toThrow(/extra/);
    expect(() =>
      structural.windVerticalBlock({
        ...BASE_SPEC,
        levels: [{ name: "Roof", elevationFt: 14, widthTypo: 50 } as never],
      }),
    ).toThrow(/widthTypo/);
    expect(() =>
      structural.windVerticalBlock({
        ...BASE_SPEC,
        parapet: { heightFt: 4, gcpn: s(1.5), badParapetOpt: true } as never,
      }),
    ).toThrow(/badParapetOpt/);
    expect(() =>
      structural.windVerticalBlock({
        ...BASE_SPEC,
        levels: [
          { name: "Level 3", elevationFt: 24 },
          { name: "Level 2", elevationFt: 12 },
        ],
      }),
    ).toThrow(/strictly greater/);
  });

  it("ranks wind vertical distribution queries accurately without disturbing PDF underlay discovery", () => {
    const windHits = searchReference("wind vertical distribution to diaphragms", 5).map((h) => h.name);
    expect(windHits.slice(0, 3)).toContain("structural.windVertical");

    const parapetHits = searchReference("parapet wind load MWFRS", 5).map((h) => h.name);
    expect(parapetHits.slice(0, 3)).toContain("structural.windVertical");

    // Critical discovery regression guard: "which PDF pages are linked" -> documents.underlays in top 3.
    const pdfHits = searchReference("which PDF pages are linked", 5).map((h) => h.name);
    expect(pdfHits.slice(0, 3)).toContain("documents.underlays");
  });
});
