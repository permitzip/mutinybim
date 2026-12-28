// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, defineScript, runScript, sliceModel, type RatedOpeningsSpec, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import { searchReference } from "../src/reference";
import example from "../examples/rated-openings";

installFirstPartyAddOns();
const empty: ModelState = { modelId: "rated-openings-kit", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
async function run(script: ScriptDefinition): Promise<ScriptOutput> {
  const slice = sliceModel(empty, script.manifest.reads, [], serverProtocol().features);
  return withUpgradePolicy(() => true, () => runScript(script, { slice, values: { sheet: "A-1137" }, scriptHash: "sha256:rated-openings-kit" }));
}

describe("building.ratedOpenings", () => {
  it.each(["window fire rating", "openings in fire rated walls", "fire window in rated wall"])("is found by %s", (query) => {
    expect(searchReference(query, 5).map((h) => h.name)).toContain("building.ratedOpenings");
  });

  it("runs its example", async () => {
    const [first] = ((await run(example)).report ?? []).map((r) => r.value as { openings: string[]; problems: string[] });
    expect(first?.openings).toEqual(["RW-A short", "CO-1 not_known", "RD-1 enough"]);
    expect(first?.problems).toHaveLength(2);
  });

  it("refuses in plain words", async () => {
    const asking = (spec: unknown) => defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) { building.ratedOpenings(ctx, spec as RatedOpeningsSpec); } });
    await expect(run(asking({ level: "gone", source: "x", rows: [{ wall: "1 hr", door: "45 min" }] }))).rejects.toThrow(/gone is not a level/);
    await expect(run(asking({ level: "gone", source: "x", table: [] }))).rejects.toThrow(/table/);
  });
});
