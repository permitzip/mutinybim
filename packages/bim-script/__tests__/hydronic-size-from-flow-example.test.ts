/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "@permitzip/bim-kernel";
import { PackSet } from "@permitzip/bim-kernel/packs";
import { installedFirstPartyPacks } from "@permitzip/bim-pack";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import example from "../examples/hydronic-size-from-flow";
import { runScript, sliceModel } from "../src";

const packs = PackSet.create([...installedFirstPartyPacks()]);
const empty: ModelState = { modelId: "hydronic-size", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };

it("sizes the heating water supply by Darcy-Weisbach and the return by Hazen-Williams from each coil's flow", async () => {
  const result = await runScript(example, { slice: sliceModel(empty, example.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "hydronic-size-test", packs });
  if (result.kind !== "edits") throw new Error(`${result.kind}: ${JSON.stringify(result).slice(0, 800)}`);
  const systems = result.report?.[0]?.value as { system: string; method: string; gpmAtSource: number; pipes: { carries: string; drawn: string; needed: string }[] }[];
  const needed = (i: number) => Object.fromEntries((systems[i]?.pipes ?? []).map((p) => [p.carries, p.needed]));
  expect(systems.map((s) => [s.method, s.gpmAtSource])).toEqual([["darcy", 50], ["hazen_williams", 50]]);
  expect(needed(0)).toEqual({ "5 gpm": "1", "15 gpm": "1-1/4", "50 gpm": "2-1/2" });
  expect(needed(1)).toEqual({ "5 gpm": "1", "15 gpm": "1-1/2", "50 gpm": "2-1/2" });
  expect(systems.flatMap((s) => s.pipes.map((p) => p.drawn))).toEqual(Array(6).fill("2"));
  const settings = result.batches.flatMap((b) => b.commands).find((c) => c.type === "save_catalog_entry");
  expect(settings).toMatchObject({ entry: { type: "plumbing_settings", hydronicSizing: { maxFrictionFtPer100Ft: 4 } } });
});
