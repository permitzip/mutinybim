// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { withUpgradePolicy } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import example from "../examples/plant-list";
import { civil, defineScript, runScript, sliceModel, type CivilPlantListSpec, type ScriptDefinition, type ScriptOutput } from "../src";
import { searchReference } from "../src/reference";

beforeAll(() => installFirstPartyAddOns());
async function run(script: ScriptDefinition): Promise<ScriptOutput> {
  const slice = sliceModel(twoLevels("plant-list-kit").head, script.manifest.reads, [], serverProtocol().features);
  return withUpgradePolicy(() => true, () => runScript(script, { slice, values: { sheet: "C-125" }, scriptHash: "sha256:plant-list-kit" }));
}

describe("civil.plantList", () => {
  it.each(["count plants", "plant list", "duplicate plants"])("is found by %s", (query) => {
    expect(searchReference(query, 5).map((h) => h.name)).toContain("civil.plantList");
  });

  it("runs its example: the blanks are listed, then filled in", async () => {
    const [before, after] = ((await run(example)).report ?? []).map((r) => r.value);
    expect(before).toMatchObject({ plants: expect.arrayContaining(["FP: 1 (no botanical name)"]) });
    expect(JSON.stringify(before)).toContain("has no botanical name");
    expect(after).toEqual({ plants: ["FP: 1 Wodyetia bifurcata", expect.stringMatching(/^MC: 18 /)], toSortOut: [] });
  });

  it("refuses an option it doesn't read, and reads that miss the plants", async () => {
    const asking = (spec: unknown, reads: Parameters<typeof defineScript>[0]["reads"] = { all: true }) => defineScript({ kind: "layout", reads, parameters: {}, run(ctx) { ctx.report("x", civil.plantList(ctx, spec as CivilPlantListSpec)); } });
    await expect(run(asking({ bed: "x" }))).rejects.toThrow(/bed/);
    await expect(run(asking({ expected: { MC: 1.5 } }))).rejects.toThrow(/whole count/);
    await expect(run(asking({ expected: { MC: 1, " MC ": 2 } }))).rejects.toThrow(/each plant key once/);
    const oddKey = await run(asking({ expected: { ["__proto__"]: 2 } }));
    expect(oddKey.report?.[0]?.value).toMatchObject({ problems: [{ problem: "not_placed", message: expect.stringContaining("__proto__") }] });
    await expect(run(asking({}, { kinds: ["zone"] }))).rejects.toThrow(/part/);
  });
});
