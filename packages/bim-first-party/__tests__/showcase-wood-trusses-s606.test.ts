/**
 * @jest-environment node
 *
 * Showcase S-606: prefabricated wood trusses from their shop drawings. A bay of nine fink trusses and a two-ply girder,
 * their schedule with the supplier's reactions, and one of each other named shape.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { buildSheetSceneFor, elementClass, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { readWoodTruss } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { WOOD_TRUSS_GROUP, WOOD_TRUSS_IDS, WOOD_TRUSS_SHEET } from "../src/seed/showcase-wood-trusses";

const model = createShowcaseDemoModel("showcase-s606");

describe("Showcase S-606: prefabricated wood trusses", () => {
  const svg = sceneToSvg(buildSheetSceneFor(model, WOOD_TRUSS_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");

  it("places nine T1 and one T2, each an editable truss that reads back, hidden outside its sheet", () => {
    withModelStatePacks(model, () => {
      for (const id of [...WOOD_TRUSS_IDS.common, ...WOOD_TRUSS_IDS.girder]) {
        const el = model.elements[id];
        const type = el?.kind === "part" ? model.elements[el.typeId] : undefined;
        if (!el || type?.kind !== "part_type") throw new Error(`${id} isn't a placed part`);
        expect(elementClass(model.elements, el)).toBe("struct.wood_truss");
        expect(readWoodTruss(type.definition)).toMatchObject({ ok: true, changedByHand: [], shape: { warnings: [] } });
      }
    });
    expect(model.elements[WOOD_TRUSS_GROUP]).toMatchObject({ entry: { type: "group", defaultVisibility: "hide" } });
  });

  it("schedules each mark once, with the supplier's figures and blanks where none was given", () => {
    for (const text of ["WOOD TRUSS SCHEDULE", "9 ea", "fink", "per drawing", "6/12", "1,240 lbf", "310 lbf", "4,850 lbf", "EX-1001"]) expect(svg).toContain(text);
    expect(svg).not.toContain("KING POST</");
  });

  it("prints with nothing overlapping or cut off", () => {
    const proof = sheetProof(model, WOOD_TRUSS_SHEET, { projectName: "Showcase" });
    expect(proof.counts).toMatchObject({ collision: 0, unit_leak: 0, note_overhang: 0, viewport_overlap: 0, viewport_overhang: 0 });
  });
});
