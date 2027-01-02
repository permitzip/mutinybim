/** @jest-environment node */
import { asRevision, DEFAULT_SETTINGS, gatedRecordFeatures, type ModelState } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import example from "../examples/fp-wet-systems";
import { runScript, searchReference, sliceModel } from "../src";

test("a script gets a row for each wet system, the refused one included", async () => {
  for (const query of ["wet systems", "fire_protection.wet_systems"])
    expect(searchReference(query).slice(0, 5).map(r => r.name)).toContain("plumbing.wetSystems");
  const model: ModelState = { modelId: "script-systems", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const features = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
  const result = await runScript(example, { slice: sliceModel(model, example.manifest.reads, [], features), values: {}, scriptHash: "sha512:fp-wet-systems" });
  if (result.kind !== "edits") throw Error(JSON.stringify(result).slice(0, 600));
  expect(result.report).toEqual([expect.objectContaining({ label: "Wet systems", value: {
    snapshot: expect.stringMatching(/^sha512:/),
    rows: [
      { systemId: "ex-fp616-north", entryPsi: expect.any(Number), flowGpm: expect.any(Number) },
      { systemId: "ex-fp616-south", refused: "Explicit Hazen-Williams system C required" },
    ],
  } })]);
  expect(result.batches.flatMap(b => b.commands)).toContainEqual(expect.objectContaining({ type: "create_view", props: expect.objectContaining({
    formSchedule: expect.objectContaining({ kind: "fire_protection.wet_systems" }),
  }) }));
});
