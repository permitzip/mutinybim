/** @jest-environment node */
import { buildSheetSceneFor, buildViewScene, sceneToSvg, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

const cases = [
  ["sheet-s201", "view-struct-sec-ew", `EL. 9'-0"`, /EL\. 2[ \u00a0\u202f]?743 mm/],
  ["sheet-s101", "view-struct-fnd", `F1A (5'-0"×5'-0")`, /F1A \(1[ \u00a0\u202f]?524 mm × 1[ \u00a0\u202f]?524 mm\)/],
] as const;

describe("Showcase level markers and footing tags", () => {
  const model = createShowcaseDemoModel("structural-drawing-units");
  const imperial: ModelState = { ...model, settings: { ...model.settings, unitSystem: "imperial" } };
  const metric: ModelState = { ...model, settings: { ...model.settings, unitSystem: "metric" } };
  const labelText = (m: ModelState, view: string) => buildViewScene(m, view).scene.primitives
    .flatMap((p) => p.kind === "text" ? [p.text] : []);

  it.each(cases)("%s follows model units without moving linework", (sheet, view, imperialLabel, metricLabel) => {
    expect(labelText(model, view)).toContain(imperialLabel);
    expect(labelText(imperial, view)).toContain(imperialLabel);
    expect(labelText(metric, view)).toEqual(expect.arrayContaining([expect.stringMatching(metricLabel)]));
    expect(labelText(metric, view)).not.toContain(imperialLabel);
    const svg = sceneToSvg(buildSheetSceneFor(metric, sheet, { projectName: "Showcase" }));
    expect(svg).toMatch(metricLabel);
    const lines = (m: ModelState) => buildViewScene(m, view).scene.primitives.filter((p) => p.kind === "line");
    expect(lines(metric)).toEqual(lines(imperial));
  });
});
