/** @jest-environment node */
// Batch 16: lengths are read and converted by @permitzip/bim-units, not by a factor table of the add-on's own
// (review on #437). All numbers here are made up.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { convert } from "@permitzip/bim-units";
import { OCCUPANT_LOAD_KEY, RULE_IDS, exitRow } from "../src";
import { feetOf, lengthUnitOf, millimetresPer, toMillimetres } from "../src/units";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, refusal, wall } from "./helpers/model";

const set = openingsSet();
const SRC = join(__dirname, "..", "src");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));

describe("lengths through bim-units", () => {
  it("no length factor is written in the add-on's code (the library's workbook text aside)", () => {
    const found = files(SRC)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(join("library", "data.ts")))
      .filter((f) => /(?<![\d.])(?:25\.4|304\.8|0\.3048|0\.0254)(?![\d])/.test(readFileSync(f, "utf8")));
    expect(found).toStrictEqual([]);
  });

  it("a column unit is any length bim-units knows, in any of its spellings; blank is millimetres", () => {
    expect(["", "mm", "MM", "cm", "m", "in", "IN", "inches", "ft", "feet", "yd"].map(lengthUnitOf)).toStrictEqual(["mm", "mm", "mm", "cm", "m", "in", "in", "in", "ft", "ft", "yd"]);
    expect(["paces", "constructor", "min", "h"].map(lengthUnitOf)).toStrictEqual([null, null, null, null]);
  });

  it("converts as bim-units converts", () => {
    for (const [v, u] of [[36, "in"], [3, "ft"], [1, "yd"], [0.888, "m"], [88.8, "cm"]] as const) expect(toMillimetres(v, u)).toBe(convert(v, u, "mm"));
    expect(millimetresPer("in")).toBe(convert(1, "in", "mm"));
    expect(toMillimetres(1e308, "m")).toBe(Infinity);
    expect(feetOf(1234)).toBe(convert(1234, "mm", "ft"));
  });

  const table = (unit: string, width: number) => ({
    ...TEST_EXIT_TABLE,
    columns: [TEST_EXIT_TABLE.columns[0], { ...TEST_EXIT_TABLE.columns[1], unit }, TEST_EXIT_TABLE.columns[2]],
    rows: [[1, width, 0], [35, width, 1]],
  });

  it("an exit table in yards or inches reads as millimetres", () => {
    for (const [unit, width] of [["yd", 1], ["inches", 36]] as const) {
      const m = apply(set, emptyModel(`openings-b16-${unit}`), [level, wall("W-1", 0), saveExitTable(table(unit, width))]);
      withPackSet(set, () => {
        const row = exitRow(m.elements, 60);
        expect(row.s === "ok" && row.minWidthMm).toBe(convert(width, unit === "yd" ? "yd" : "in", "mm"));
      });
    }
  });

  it("a unit bim-units doesn't know as a length is still refused when the table is saved", () => {
    const base = apply(set, emptyModel("openings-b16-refuse"), [level, wall("W-1", 0)]);
    expect(refusal(set, base, saveExitTable(table("paces", 900)))).toMatch(/min_clear_width_mm is in \\?"paces\\?", which isn't a length/);
  });

  it("a finding's position is in feet, converted by bim-units", () => {
    const m = apply(set, emptyModel("openings-b16-at"), [
      level,
      wall("W-1", 0),
      door("D-1", "W-1", { [OCCUPANT_LOAD_KEY]: 60, "openings.egress_direction": "INWARD" }, 850),
      saveExitTable(table("mm", 888)),
    ]);
    const f = runPackLint(m, set).find((x) => x.rule === RULE_IDS.exitClearWidth)!;
    const d = (m.elements as unknown as Record<string, { position: { x: number; y: number } }>)["D-1"]!;
    expect([f.at?.x_ft, f.at?.y_ft]).toStrictEqual([convert(d.position.x, "mm", "ft"), convert(d.position.y, "mm", "ft")]);
  });
});
