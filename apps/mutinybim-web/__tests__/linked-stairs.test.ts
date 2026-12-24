/**
 * @jest-environment node
 *
 * The stair from #1933 the whole way: an 1100 mm wide IFC stair is imported,
 * converted and indexed as the app does, then read by lint and by a script.
 */
// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { landImport, withUpgradePolicy } from "@permitzip/bim-kernel";
import { LintEngine, linkedIndexesFromSources, readLintConfig } from "@permitzip/bim-lint";
import { fragmentReader, hostedSurfaces } from "@permitzip/bim-mcp/linked-ifc";
import { checks, defineScript, runScript, sliceModel, type BuildingCodeReport } from "@permitzip/bim-script";
import type { IfcReference } from "@permitzip/bim-script/model-files";
import { importIfc } from "../../../packages/bim-ifc/src";
import { hostModel } from "../../../packages/bim-ifc/__tests__/i9-fixtures";
import { F1, F2, LANDING, LEVELS, stairFile } from "../../../packages/bim-ifc/__tests__/stair-flight-fixtures";

installFirstPartyAddOns();
const SAID = `2 linked stair flights in Arch.ifc not checked ("Stair:Concrete Pan:1" and 1 more). Code checks can't measure linked stairs. Check them by hand.`;

it.each([
  { landing: 600, linked: 600, version: "v1", what: "stays linked, and is reported as not checked", ours: 0, said: [SAID], items: [["unverified", SAID]] },
  { landing: 1150, linked: 1150, version: "v1", what: "comes in as ours, and is checked with no word about its linked copy", ours: 1, said: [], items: [["pass", expect.stringContaining("landing 1")]] },
  // The link was updated after the import. Our copy still has the old landing, so its pass says nothing about the new one.
  { landing: 1150, linked: 600, version: "v2", what: "comes in as ours, and its link is reported as not checked once a new version makes the landing 600 mm", ours: 1, said: [SAID], items: [["unverified", SAID], ["pass", expect.stringContaining("landing 1")]] },
])("a stair with a $landing mm landing $what", async ({ landing, linked, version, ours, said, items }) => {
  const near = LANDING[0]![1];
  const stairWith = (depth: number) => stairFile("HALF_TURN_STAIR", [F1, F2], LANDING.map(([x, y]) => [x, y === near ? near : near + depth] as const));
  const text = stairWith(landing);
  const host = hostModel(LEVELS);
  const plan = importIfc(text, { model: host, referenceId: "arch", sourceKey: "v1", sourceId: "v1", label: "Arch.ifc", disciplines: ["architecture"] });
  const { model, dropped } = withUpgradePolicy(() => true, () => landImport(host, plan.records));
  expect([dropped.length, plan.records.filter((r) => String(r.kind) === "architecture.stair").length]).toEqual([0, ours]);

  const folder = mkdtempSync(join(tmpdir(), "linked-stair-"));
  try {
    const [ifc, frag] = [join(folder, "stair.ifc"), join(folder, "stair.frag")];
    writeFileSync(ifc, stairWith(linked));
    execFileSync(process.execPath, ["--import", "tsx", "packages/bim-devserver/src/linked-convert.ts", ifc, frag]);
    const bytes = readFileSync(frag);
    // Read as the hosted app and the local dev server do.
    const ref = { id: "arch", label: "Arch.ifc", disciplines: ["architecture"], currentVersionId: version, adjustment: { x: 0, y: 0, z: 0, rotationDeg: 0 }, versions: [{ id: version, fragBytes: bytes.length }] } as unknown as IfcReference;
    const read = fragmentReader({ open: async () => ({ body: new Response(Uint8Array.from(bytes)).body! }) });
    const { sources: linkedSources } = await hostedSurfaces(async () => [ref], read)("m", async () => true);
    // The stair has no shape of its own, so only its flights and landing are listed.
    expect(linkedSources.flatMap((source) => source.elements.map((e) => e.ifcClass)).sort()).toEqual(["IFCSLAB", "IFCSTAIRFLIGHT", "IFCSTAIRFLIGHT"]);

    const engine = new LintEngine();
    engine.build(model, linkedIndexesFromSources(linkedSources));
    expect(engine.check({ config: readLintConfig({}) }).filter((f) => f.rule === "architecture.building_code_unverified" && f.linked).map((f) => f.message)).toEqual(said);
    let report: BuildingCodeReport | undefined;
    const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
      report = checks.buildingCode(ctx, { rules: ["architecture.stair_landing"] });
      ctx.report("Landings", report.summary);
    } });
    await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [], {}, { linkedSources }), values: {}, scriptHash: "sha256:stairs" });
    expect(report?.items.map((i) => [i.status, i.message])).toEqual(items);
  } finally { rmSync(folder, { recursive: true, force: true }); }
}, 60000);
