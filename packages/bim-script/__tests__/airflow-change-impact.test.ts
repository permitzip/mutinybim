/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { defineScript, mechanical, runScript, sliceModel, type ScriptContext } from "@permitzip/bim-script";
import { SERVER_FEATURES } from "@permitzip/bim-sync";

installFirstPartyAddOns();

it("airflow-change-impact leaves the preview empty", async () => {
  const model = createShowcaseDemoModel("airflow-change-impact");
  const script = defineScript({
    kind: "route", reads: { all: true, calc: ["mech.pressurization", "mech.duct_system_pressure"] }, parameters: {},
    run(ctx: ScriptContext) {
      const change = { system: "sys-m404-sa", terminals: [{ id: "m404-s-101", cfm: 750 }] };
      ctx.history.begin();
      const impact = mechanical.previewAirflowChange(ctx, change);
      expect(impact.changed).toContainEqual(expect.objectContaining({ beforeCfm: 800, afterCfm: 950 }));
      expect(impact.changed.every((row) => row.afterCfm - row.beforeCfm === 150)).toBe(true);
      expect(impact.after.requiredEspInWc).toBeGreaterThan(impact.before.requiredEspInWc ?? 0);
      expect(() => mechanical.previewAirflowChange(ctx, { ...change, system: "sys-m404-future" })).toThrow(/must be connected/);
      expect(mechanical.airBalance(ctx, { system: change.system }).pressure).toEqual(impact.before);
      ctx.history.undo();
      ctx.report("Review", "Read only");
    },
  });
  const result = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "airflow-change-impact" });
  expect(result).toMatchObject({ kind: "edits", batches: [] });
}, 90000);
