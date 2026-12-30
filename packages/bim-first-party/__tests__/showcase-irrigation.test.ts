// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { IRRIGATION, readShowcaseIrrigation } from "../src/seed/showcase-irrigation";

it("C-141 follows each head back to its valve and finds the one with no pipe", () => {
  const model = createShowcaseDemoModel(), plan = readShowcaseIrrigation(model);
  expect(model.elements[IRRIGATION.sheetId]).toMatchObject({ kind: "sheet", number: "C-141" });
  for (const id of [IRRIGATION.lawnId, IRRIGATION.bedId]) {
    expect(model.elements[id]).toMatchObject({ kind: "zone", purpose: "civil.irrigation_zone" });
  }
  expect(plan.zones.map((z) => [z.name, z.supply, z.demandLPerMin === null ? null : Math.round(z.demandLPerMin * 100) / 100, z.devices.map((d) => d.feed)])).toEqual([
    ["Lawn", "connected", 24, ["connected", "connected", "loose"]], ["Planting bed", "connected", 1.44, ["connected"]],
  ]);
  expect(plan.zones[0]?.overSupply).toBe(true);
  const reach = plan.zones[0]?.throw;
  expect(reach?.valveConnectedM2).toBeGreaterThan(0);
  expect(reach?.valveConnectedM2).toBeLessThan(reach?.coveredM2 ?? 0);
  const svg = sceneToSvg(buildSheetSceneFor(model, IRRIGATION.sheetId, { projectName: "Showcase" }));
  if (process.env.WRITE_SHEET) require("node:fs").writeFileSync(process.env.WRITE_SHEET, svg);
  expect(svg).toMatch(/No pipe joins it/i);
  expect(svg).toMatch(/above the stated/i);
  // A nominal pipe size keeps its trade name in both.
  for (const units of ["imperial", "metric"] as const) expect(sheetProof(showcaseInUnits(model, units), IRRIGATION.sheetId).findings.filter((f) => f.kind !== "unit_leak" || f.source !== "nominal")).toEqual([]);
});
