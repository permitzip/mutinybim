/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { ElementId } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { metalDeckChecks, structuralLoadPath } from "@permitzip/bim-pack-structural";
import { to } from "@permitzip/bim-units";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { METAL_DECKS, METAL_DECK_SHEET } from "../src/seed/showcase-metal-deck";

installFirstPartyAddOns();

it("shows both decks on S-658, checked and carried to footings", () => {
  const model = createShowcaseDemoModel("metal-deck");
  expect(model.elements[METAL_DECK_SHEET as ElementId]?.kind).toBe("sheet");
  withModelStatePacks(model, () => {
    expect(metalDeckChecks(model, Object.values(METAL_DECKS)).map((c) => c.status)).toEqual(["ok", "ok"]);
    const { beams, footings, problems } = structuralLoadPath(model);
    expect(problems.filter((p) => p.includes("s658") || /B-[123] /.test(p))).toEqual([]);
    // Each 16 ft B-3 carries a 5 ft strip at 20 psf live and 10 psf dead, plus its 31 lb/ft section.
    const canopy = beams.filter(b => b.id === "s658-b4" || b.id === "s658-b5");
    expect(canopy).toHaveLength(2);
    for (const beam of canopy) {
      for (const end of [beam.startReaction, beam.endReaction]) {
        expect(to(end.live, "lbf")).toBeCloseTo(800, 0);
        expect(to(end.dead, "lbf")).toBeCloseTo(648, 0);
      }
    }
    const mine = footings.filter((f) => (f.id as string).startsWith("s658-"));
    expect(mine).toHaveLength(8);
    expect(mine.every((f) => to(f.load.live, "lbf") > 0)).toBe(true);
  });
});
