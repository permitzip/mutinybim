// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { EMERGENCY_SOURCE_PORTS as E162 } from "../src/seed/showcase-emergency-source-ports";

it("E-162 joins the generator, the transfer switch and the transformer", () => {
  const model = createShowcaseDemoModel();
  const joined = (id: string) => { const part = model.elements[id]; return part?.kind === "part" ? Object.keys(part.links ?? {}).sort() : null; };
  expect([joined(E162.gen), joined(E162.ats), joined(E162.xfmr)]).toEqual([["output"], ["emergency", "load"], ["primary"]]);
  const svg = sceneToSvg(buildSheetSceneFor(model, E162.sheetId, { projectName: "Showcase" }));
  if (process.env.WRITE_SHEET) require("node:fs").writeFileSync(process.env.WRITE_SHEET, svg);
  expect(svg).toMatch(/Joined/i);
  for (const units of ["imperial", "metric"] as const) expect(sheetProof(showcaseInUnits(model, units), E162.sheetId).findings.filter((f) => f.kind !== "unit_leak" || f.source !== "nominal")).toEqual([]);
});
