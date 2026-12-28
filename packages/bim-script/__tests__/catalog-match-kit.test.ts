// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { cost, defineScript, runScript, sliceModel, type CatalogMatchSpec, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import { searchReference } from "../src/reference";
import example from "../examples/catalog-match";

installFirstPartyAddOns();
const empty: ModelState = { modelId: "catalog-match-kit", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
async function run(script: ScriptDefinition): Promise<ScriptOutput> {
  const slice = sliceModel(empty, script.manifest.reads, [], serverProtocol().features);
  return withUpgradePolicy(() => true, () => runScript(script, { slice, values: { sheet: "A-1153" }, scriptHash: "sha256:catalog-match-kit" }));
}
const asking = (spec: unknown) => defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) { ctx.report("read", cost.catalogMatch(ctx, spec as CatalogMatchSpec)); } });
const catalog = { id: "list", revision: "1", source: "made up", records: [{ id: "P-1", fits: ["primer"] }] };

describe("cost.catalogMatch", () => {
  it.each(["map materials to products", "product catalog", "product number"])("is found by %s", (query) => {
    expect(searchReference(query, 5).map((h) => h.name)).toContain("cost.catalogMatch");
  });

  it("runs its example: to choose, chosen, then an older revision", async () => {
    const reports = ((await run(example)).report ?? []).map((r) => r.value) as { status: string; areaM2: number; record: string | null }[][];
    expect(reports.map((r) => r.map((x) => x.status))).toEqual([["to_choose", "missing"], ["chosen", "missing"], ["revision_changed", "missing"]]);
    // 5 × 3 m of board on both faces.
    expect(reports[1]?.[0]).toMatchObject({ areaM2: 30, record: "GB-16" });
  });

  it("matches a paint recipe's products, which are in no layer", async () => {
    const picks = [{ component: "primer", catalog: "list", record: "P-1", revision: "1" }];
    const out = await run(asking({ catalogs: [catalog], picks, elementIds: [], components: ["primer", "topcoat"] }));
    expect(out.report?.[0]?.value).toMatchObject({ complete: false, matches: [{ component: "primer", status: "chosen", areaM2: null }, { component: "topcoat", status: "missing" }] });
  });

  it("refuses in plain words", async () => {
    await expect(run(asking(undefined))).rejects.toThrow(/give catalogs/);
    await expect(run(asking({ catalogs: [catalog], price: 1 }))).rejects.toThrow(/price/);
    await expect(run(asking({ catalogs: [{ ...catalog, revision: undefined }] }))).rejects.toThrow(/needs an id, a revision/);
    await expect(run(asking({ catalogs: [{ ...catalog, records: [{ id: "P-1" }] }] }))).rejects.toThrow(/an id and fits/);
    await expect(run(asking({ catalogs: [catalog], picks: [{ component: "primer", catalog: "list", record: "P-1" }] }))).rejects.toThrow(/the revision it was picked from/);
    await expect(run(asking({ catalogs: [catalog, catalog] }))).rejects.toThrow(/list is given as a catalog twice/);
  });
});
