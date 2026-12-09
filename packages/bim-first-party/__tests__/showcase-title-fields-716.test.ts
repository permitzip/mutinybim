/** @jest-environment node */
import { buildSheetSceneFor } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

// #716 on the Showcase: G-024 is ANSI B with six title fields and three issues, the case that used to drop STATUS.
it("Showcase G-024 prints all six title fields above its three revisions", () => {
  const model = createShowcaseDemoModel("showcase-716");
  const texts = buildSheetSceneFor(model, "sheet-g024-plot", { projectName: "Showcase" }).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
  for (const label of ["CLIENT", "PROJECT ADDRESS", "DRAWN BY", "CHECKED BY", "STATUS"]) expect([label, texts.includes(label)]).toEqual([label, true]);
  expect(texts.filter((t) => t === "DATE")).toHaveLength(2); // the field and the revision table's heading
  expect(texts.some((t) => /NOT SHOWN/.test(t))).toBe(false);
});
