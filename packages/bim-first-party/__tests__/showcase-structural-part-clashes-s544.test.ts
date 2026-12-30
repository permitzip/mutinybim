/** @jest-environment node */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { evaluateClashReport } from "@permitzip/bim-script";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { STRUCTURAL_PART_CLASH_IDS as IDS, STRUCTURAL_PART_CLASH_SHEET } from "../src/seed/showcase-structural-part-clashes";

const model = createShowcaseDemoModel("showcase-s544");
const ids = Object.values(IDS);

it("finds the tendon through the tie rod on S-544, and nothing else there", () => {
  const asked = evaluateClashReport(model, { types: ["structural_parts"], ids, involving: true, detail: "full" });
  expect(asked.findings).toMatchObject([{ rule: "structural-part-clash", severity: "error", elementIds: [IDS.through, IDS.tendon] }]);
  expect(evaluateClashReport(model, { ids, involving: true, types: ["hard", "self", "structure"] }).total).toBe(0);
});

it("prints the sheet cleanly", () => {
  const page = sceneToSvg(buildSheetSceneFor(model, STRUCTURAL_PART_CLASH_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
  for (const text of ["PT-1", "TR-1", "TR-2", "PR-2", "STRUCTURAL PART CHECK"]) expect(page).toContain(text);
  expect(sheetProof(model, STRUCTURAL_PART_CLASH_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
});
