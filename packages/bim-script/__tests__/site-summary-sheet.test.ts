/** @jest-environment node */
import { serverProtocol } from "@permitzip/bim-sync";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { bindModelPacks, PackSet } from "@permitzip/bim-pack";
import { CIVIL_PACK, SITE_LAYOUT_CLASS } from "@permitzip/bim-pack-civil";
import { SITE_SUMMARY_CONTROLS } from "@permitzip/bim-pack-development";
import { building, defineScript, documents, runScript, sliceModel, units } from "../src";

it("refuses a site summary that runs off the page before adding the sheet, then prints a shorter retry", async () => {
  const packs = PackSet.create([CIVIL_PACK]);
  const model: ModelState = { modelId: "site-summary-layout", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  bindModelPacks(model.modelId, packs);
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      const levelId = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.mm(0) });
      ctx.edit({
        type: "create_zone", zoneId: "lot", name: "Lot 1", purpose: SITE_LAYOUT_CLASS.parcel,
        outline: { levelId, outline: [{ x: 0, y: 0 }, { x: 30000, y: 0 }, { x: 30000, y: 30000 }, { x: 0, y: 30000 }] },
      });
      const render = (source: string) => documents.siteSummarySheet(ctx, {
        id: "summary", number: "G-011", parcelId: "lot",
        sources: Object.fromEntries(SITE_SUMMARY_CONTROLS.map((key) => [key, { source }])),
      });
      // These rows satisfy the individual note limits but cannot fit together on one page.
      try {
        render(("W".repeat(150) + " ").repeat(17));
      } catch (error) {
        ctx.report("refusal", error instanceof Error ? error.message : String(error));
      }
      const page = render("Table 4.2 ".repeat(25));
      ctx.report("proof", documents.proofSheet(ctx, page.sheetId).counts);
    },
  });
  const result = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], serverProtocol().features), scriptHash: "sha256:site-summary-layout", values: {}, packs });
  if (result.kind !== "edits") throw new Error(`Expected the shorter summary to fit, got ${result.kind}`);
  expect(result.report?.find((r) => r.label === "refusal")?.value).toContain("does not fit on one sheet");
  expect(result.report?.find((r) => r.label === "proof")?.value).toMatchObject({ collision: 0, note_overhang: 0 });
});
