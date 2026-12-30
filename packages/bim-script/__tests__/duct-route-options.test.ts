/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { defineScript, mechanical, runScript, sliceModel, units } from "@permitzip/bim-script";
import { SERVER_FEATURES } from "@permitzip/bim-sync";

installFirstPartyAddOns();

it("prices only clear detours, keeps the geometry rank and stages nothing", async () => {
  const model = createShowcaseDemoModel("duct-detours");
  const script = defineScript({
    kind: "route", reads: { all: true, linked: true }, parameters: {},
    run(ctx) {
      const spec = {
        search: { run: "s627-square-s1", clearance: units.in(1) },
        cfm: 60, equivalentLengthPerBend: units.ft(10),
        costs: { perFt: 22, perBend: 65, perHole: 30 }, rankBy: "cost" as const,
      };
      const report = mechanical.compareDuctRoutes(ctx, spec);
      expect(report.search.status).toBe("found");
      expect(report.options.length).toBeGreaterThan(0);
      let previous = 0;
      for (const o of report.options) {
        expect(o.route.rank).not.toBeNull();
        expect(o.route.reasons).toEqual([]);
        expect(o.estimatedCost).toBeGreaterThanOrEqual(previous);
        previous = o.estimatedCost;
        expect(o.estimatedCost).toBeCloseTo(o.lengthFt * 22 + o.route.bends * 65 + o.route.holes * 30);
        expect(o.estimatedLossInWc).toBeCloseTo(report.frictionInPer100Ft * (o.lengthFt + 10 * o.route.bends) / 100, 6);
      }
      expect(() => mechanical.compareDuctRoutes(ctx, { ...spec, cfm: -1 })).toThrow(/CFM/);
      expect(() => mechanical.compareDuctRoutes(ctx, { ...spec, search: { ...spec.search, run: "s627-low-s1" } })).toThrow(/duct segment/);
      ctx.report("Options", report.options.length);
    },
  });
  const result = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "duct-detours" });
  expect(result).toMatchObject({ kind: "edits", batches: [] });
}, 90000);
