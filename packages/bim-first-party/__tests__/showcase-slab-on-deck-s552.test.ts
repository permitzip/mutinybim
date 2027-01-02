/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { buildSheetSceneFor, sceneToSvg } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { structuralLoadPath } from "@permitzip/bim-pack-structural";
import { showcaseInUnits } from "../src/seed/showcase";
import { copyOfShowcase } from "../src/seed/showcase-copy";
import { SLAB_ON_DECK_SHEET } from "../src/seed/showcase-slab-on-deck";
import { S552_WEIGHT_WARNINGS } from "./showcase-precast-weights";

installFirstPartyAddOns();

it("prints a slab note, a slab-on-deck note and a bare deck note on S-552", () => {
  const model = copyOfShowcase();
  const printed = withModelStatePacks(model, () => sceneToSvg(buildSheetSceneFor(model, SLAB_ON_DECK_SHEET, { projectName: "Showcase" })).replace(/<[^>]+>/g, " ").replace(/&quot;/g, `"`).replace(/\s+/g, " "));
  expect(model.elements["s552-slab-B"]!).not.toHaveProperty("classId", "struct.floor_deck");
  expect(printed).toMatch(/5" CONC SLAB REINF WITH #4 AT 12" OC EW TOP/);
  expect(printed).toMatch(/ON 1\.5VL 20 GA MTL DECK REF GENERAL NOTES ON SHT S0\.02 \(TOTAL SLAB THICKNESS = 5"\)/);
  expect(printed).toMatch(/1\.5B 22 GA MTL DECK/);
  // The schedule reads each bay's stated loads from the model.
  expect(printed).toMatch(/S552 A 60\.0 psf S552 B YES 68\.0 psf S552 C S552 D 1\.9 psf 15\.0 psf/i);
});

it("keeps S-552 load notes and schedule in metric units after switching", () => {
  const model = showcaseInUnits(copyOfShowcase(), "metric");
  const printed = withModelStatePacks(model, () => sceneToSvg(buildSheetSceneFor(model, SLAB_ON_DECK_SHEET, { projectName: "Showcase" })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
  expect(printed).not.toMatch(/\bpsf\b/i);
  // 60, 68, 1.9 and 15 psf, converted at 47.8803 Pa per psf.
  expect(printed).toMatch(/S552 A 2\.87 kPa S552 B YES 3\.26 kPa S552 C S552 D 0\.09 kPa 0\.72 kPa/i);
});

it("says in the load path which S-552 weights go nowhere, and nothing about the slab stated on deck", () => {
  const model = copyOfShowcase();
  const said = withModelStatePacks(model, () => structuralLoadPath(model).problems.filter((p) => p.includes("S552")));
  expect(said.filter((p) => !p.startsWith("S552 C")).sort()).toEqual([...S552_WEIGHT_WARNINGS]);
});
