/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, executeCommand, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { defineScript, runScript, sliceModel, thermal } from "../src";

it("points a partial meter read at the supported ids key", async () => {
  const model: ModelState = { modelId: "meter", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = executeCommand(model, { type: "create_level", levelId: "m-1", name: "Level 1", elevationMm: 0 });
  if (!level.ok) throw new Error(level.error.message);
  const script = defineScript({
    kind: "layout", reads: { kinds: ["opening"] }, parameters: {},
    run(ctx) {
      thermal.compareMeasured(ctx, {
        predicted: { run: "annual", weatherFile: "sample.epw", weatherYear: 2026, fuels: [{ fuel: "electricity", unit: "kWh", months: Array.from({ length: 12 }, () => 10) }] },
        measured: [{ meter: { element: "m-1" }, fuel: "electricity", unit: "kWh", months: { "2026-01": 12 }, source: "sample" }],
      });
    },
  });
  const slice = sliceModel(level.model, script.manifest.reads, [], SERVER_FEATURES);
  await expect(runScript(script, { slice, values: {}, scriptHash: "sample" })).rejects.toThrow("to reads.ids");
});
