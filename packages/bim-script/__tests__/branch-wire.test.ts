// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { electricalLinkDesign } from "@permitzip/bim-pack-electrical";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import example from "../examples/branch-wire";
import { defineScript, electrical, runScript, sliceModel } from "../src";

installFirstPartyAddOns();

test("the branch-wire example applies and a later script cannot save an undersized phase", async () => {
  let model: ModelState = { modelId: "branch-wire", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const output = await runScript(example, {
    slice: sliceModel(model, example.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:branch-wire",
  });
  if (output.kind !== "edits") throw new Error("Expected a branch circuit edit");
  withUpgradePolicy(() => true, () => {
    for (const batch of output.batches) for (const cmd of batch.commands) {
      const result = executeCommand(model, cmd);
      if (!result.ok) throw new Error(result.error.message);
      model = result.model;
    }
  });
  const branch = Object.values(model.elements).find(el => el.kind === "service_link" && el.role === "branch");
  if (branch?.kind !== "service_link") throw new Error("Missing branch");
  expect(electricalLinkDesign(branch)).toMatchObject({ ratingA: 20, conductors: { material: "cu", phaseSize: "10", groundSize: "10" } });
  const edit = defineScript({
    kind: "layout", reads: { kinds: ["part", "part_type", "service_link"] }, parameters: {},
    run(ctx) { electrical.setBranchWire(ctx, { linkId: branch.id, phaseSize: "14", necEdition: "2020" }); },
  });
  await expect(runScript(edit, {
    slice: sliceModel(model, edit.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:branch-undersize",
  })).rejects.toThrow(/smaller than the breaker minimum/);
});
