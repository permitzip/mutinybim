/** @jest-environment node */
import { rgb } from "pdf-lib";
import { parsePdfColor } from "../src/pdf";

test("a color with a malformed channel prints black, never a different color", () => {
  expect(parsePdfColor("rgb(51, 255, 300)")).toEqual(rgb(0.2, 1, 1));
  for (const bad of ["rgb(1.2.3, 255, 0)", "rgb(0, ., 255)", "rgba(255, 0, 1..2, 0.5)"]) {
    expect(parsePdfColor(bad)).toEqual(rgb(0, 0, 0));
  }
});
