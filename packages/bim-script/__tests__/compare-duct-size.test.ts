/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { defineScript, mechanical, runScript, sliceModel, type ScriptContext, routes, units } from "@permitzip/bim-script";
import { SERVER_FEATURES } from "@permitzip/bim-sync";

installFirstPartyAddOns();

it("compare-duct-size leaves the preview empty", async () => {
  const model = createShowcaseDemoModel("compare-duct-size");
  const script = defineScript({
    kind: "route", reads: { all: true }, parameters: {},
    run(ctx: ScriptContext) {
      const id = "m404-future-s1";
      const result = mechanical.compareDuctSize(ctx, id, routes.round(units.in(8)));
      expect(result.cfm).toBe(400);
      expect(result.basis.airflow).toBe("carried");
      // Circular area in ft². Reducing 10 to 8 inches increases speed by (10/8)².
      expect(result.drawn.velocityFpm).toBeCloseTo(400 / (Math.PI * (5 / 12) ** 2), 0);
      expect(result.alternative.velocityFpm / result.drawn.velocityFpm).toBeCloseTo(1.5625, 4);
      expect(result.alternative.margin.frictionInPer100Ft).toBeLessThan(0);
      expect(result.alternative.withinCriteria).toBe(false);
      const wide = mechanical.compareDuctSize(ctx, id, routes.rect(units.in(40), units.in(6)));
      expect(wide.alternative.margin.aspectRatio).toBeLessThan(0);
      expect(wide.alternative.withinCriteria).toBe(false);
      expect(() => mechanical.compareDuctSize(ctx, "m404-s-101", routes.round(units.in(8)))).toThrow();
      ctx.report("Review", "Read only");
    },
  });
  const result = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "compare-duct-size" });
  expect(result).toMatchObject({ kind: "edits", batches: [] });
}, 90000);
