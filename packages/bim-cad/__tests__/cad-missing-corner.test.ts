/** @jest-environment node */
import { CadDocument, DxfReader, LwPolyline, LwPolylineVertex, XY } from "@node-projects/acad-ts";
import { parseCadFile } from "../src";

afterEach(() => jest.restoreAllMocks());

function read(corners: readonly unknown[]) {
  const line = new LwPolyline();
  Object.assign(line, { vertices: corners });
  const doc = new CadDocument();
  doc.entities?.add(line);
  // The reader library hands over the drawing. This stands in for one it decoded with a gap.
  jest.spyOn(DxfReader, "readFromStreamWithConfig").mockReturnValue(doc);
  return parseCadFile(new Uint8Array([48]));
}

const corner = (x: number, y: number) => new LwPolylineVertex(new XY(x, y));

test("a polyline with a missing corner is refused in plain words, not drawn short", () => {
  expect(read([corner(0, 0), corner(10, 0), corner(10, 10)]).vectors.segments).toEqual([[0, 0, 10, 0, 0], [10, 0, 10, 10, 0]]);
  expect(() => read([corner(0, 0), undefined, corner(10, 10)])).toThrow(/polyline in this CAD file has a missing corner/);
});
