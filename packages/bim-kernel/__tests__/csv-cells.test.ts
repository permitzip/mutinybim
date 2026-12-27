// SPDX-License-Identifier: Apache-2.0
import { csvCells, csvLine, csvList, csvListItems, csvPlain } from "../src/csv-cells";

it("guards formula prefixes even after whitespace and retains literal apostrophes", () => {
  const values = ["\t=1", "\n+1", "  -1", "@A", "'=1", "''=1", "Nominal 2\""];
  for (const quoteAll of [true, false]) {
    const parsed = csvCells(csvLine(values, { quoteAll }));
    if (typeof parsed === "number") throw new Error("unterminated field");
    const first = parsed[0]!;
    expect(first.slice(0, 6).every((cell) => cell.startsWith("'"))).toBe(true);
    expect(first.map(csvPlain)).toEqual(values.map((v) => v.trim()));
  }
});

it("preserves embedded commas, doubled quotes and line breaks in quoted cells", () => {
  expect(csvCells('\uFEFFmodel,notes\r\nA,"Rated 2"" wide,\r\nuse indoors"\r\n')).toEqual([["model", "notes"], ["A", 'Rated 2" wide,\nuse indoors']]);
  expect(csvCells('model,notes\nA,"open')).toBe(2);
});

it("keeps embedded separators and literal list prefixes without changing ordinary lists", () => {
  expect(csvList(["dry", "interior"])).toBe("dry; interior");
  for (const list of [["dry; interior"], ["dry", "interior"], ["json-list:", "a;b"], ["json-list:[]"]]) {
    expect(csvListItems(csvList(list)!)).toEqual(list);
  }
  expect(csvListItems("json-list:[1]")).toBeNull();
  expect(csvListItems("json-list:[")).toBeNull();
});
