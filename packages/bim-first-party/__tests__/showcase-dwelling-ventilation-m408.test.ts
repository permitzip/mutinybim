// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { buildSheetSceneFor, printedSheetItems, sceneToSvg, sheetProof, withUpgradePolicy } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { DWELLING_VENTILATION_SHEET, DWELLING_VENTILATION_TABLE, dwellingVentilationStudy } from "../src/seed/showcase-dwelling-ventilation";

describe("Showcase M-408 dwelling ventilation", () => {
  const model = createShowcaseDemoModel();

  it("counts the apartment's floor once and gives no airflow for what it can't answer", () => {
    // Inside faces of the rounded 12,192 × 7,925 mm rectangle, with 152 mm walls.
    const areaFt2 = (12192 - 152) * (7925 - 152) / (304.8 ** 2);
    const [home, withRooms, five, metric, studio, unsaid, credit] = withUpgradePolicy(() => true, () => dwellingVentilationStudy(model)).map((c) => c.result);
    expect(home).toMatchObject({ floorArea: expect.closeTo(areaFt2, 6), airflow: expect.closeTo(0.03 * areaFt2 + 7.5 * 3, 6) });
    expect(withRooms?.airflow).toBe(home?.airflow);
    expect(five?.airflow).toBeCloseTo((home?.airflow as number) + 15, 9);
    // 93.59 m²: 0.15 × 93.59 + 3.5 × 3
    expect(metric?.airflow).toBeCloseTo(24.5, 1);
    expect(studio).toMatchObject({ bedroomsCounted: 1, airflow: 28.5 });
    expect(unsaid).toMatchObject({ status: "incomplete", airflow: null });
    expect(credit).toMatchObject({ status: "unsupported", airflow: null });
  });

  it("prints the same numbers, saves no apartment and overlaps nothing", () => {
    const table = JSON.stringify(model.elements[DWELLING_VENTILATION_TABLE]);
    for (const text of ["U.S.: ft², cfm", "52.7", "Metric: m², L/s", "24.5", "28.5", "Not calculated", "Not supported"]) expect(table).toContain(text);
    expect(Object.keys(model.elements).filter((id) => id.startsWith("m408-"))).toEqual([]);
    expect(sheetProof(model, DWELLING_VENTILATION_SHEET).findings).toEqual([]);
  });

  it.each(["imperial", "metric"] as const)("keeps M-408 table borders clear of printed notes in %s", (units) => {
    const copy = showcaseInUnits(model, units);
    const sheet = copy.elements[DWELLING_VENTILATION_SHEET];
    if (sheet?.kind !== "sheet") throw new Error("Missing M-408");
    const scene = buildSheetSceneFor(copy, sheet.id, { projectName: "Showcase" });
    const printed = printedSheetItems(copy, sheet, scene);
    const item = (id: string) => {
      const rows = printed.filter((row) => row.item.id === id);
      expect(rows).toHaveLength(1);
      return rows[0]!.box;
    };
    const airflow = item(DWELLING_VENTILATION_TABLE);
    const basis = item("note-m408-basis");
    const explanation = item("note-m408-erv");
    const left = item("calc-m408-erv");
    const right = item("calc-m408-erv-no-drop");
    // The ruled tables have opaque backgrounds. A note must clear the whole table.
    expect(Math.max(left.max.y, right.max.y)).toBeLessThan(explanation.min.y);
    expect(airflow.max.y).toBeLessThan(basis.min.y);
    expect(basis.max.y).toBeLessThan(Math.min(left.min.y, right.min.y));
    expect(left.max.x).toBeLessThan(right.min.x);
    expect(explanation.max.y).toBeLessThan(scene.paper.y);
    expect(sheetProof(copy, sheet.id).findings).toEqual([]);
  });

  it("prints one energy recovery COP, and none without fan power", () => {
    const words = sceneToSvg(buildSheetSceneFor(model, DWELLING_VENTILATION_SHEET, { projectName: "Showcase" })).replace(/<[^>]+>/g, " ").replace(/[\u00a0\s]+/g, " ");
    // The worked line and the table of the first block. The second block has no fan power and no worked line.
    expect(words.match(/53\.06/g)).toHaveLength(2);
    expect(words.match(/THERMAL RECOVERY TO FAN PENALTY COP/g)).toHaveLength(1);
    expect(words).toMatch(/COP NOT APPLICABLE/);
  });
});
