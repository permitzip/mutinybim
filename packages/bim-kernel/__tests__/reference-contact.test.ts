// SPDX-License-Identifier: Apache-2.0
import { referenceSurfaceContacts } from "../src/reference-contact";

const p = (x: number, y: number, z: number) => ({ x, y, z });
const bounds = { min: p(-10, -10, -10), max: p(10, 10, 10) };
const face = (y: number) => [p(-100, y, -100), p(100, y, -100), p(0, y, 100)];

test("rejects enclosing box false positives and finds a crossing without a vertex inside", () => {
  const corner = [p(8, 20, 0), p(20, 8, 0), p(20, 20, 0)];
  const result = referenceSurfaceContacts(bounds, [corner, face(0), face(10.001)]);
  expect(result).toEqual({ checked: 3, contacts: [{ triangleIndex: 1, kind: "interior", pointMm: p(0, 0, 0) }] });
});

test("face, edge and vertex contact stay on the boundary in either winding", () => {
  const edge = [p(10, 10, 0), p(10, -10, 0), p(20, 10, 0)];
  const vertex = [p(10, 10, 10), p(20, 10, 10), p(10, 20, 10)];
  const result = referenceSurfaceContacts(bounds, [face(10).reverse(), edge, vertex]);
  expect(result.contacts.map(hit => hit.kind)).toEqual(["boundary", "boundary", "boundary"]);
  expect(result.contacts[2]?.pointMm).toEqual(p(10, 10, 10));
});

test("refuses bad bounds, bad triangles and oversized or sparse inputs", () => {
  expect(() => referenceSurfaceContacts({ ...bounds, max: bounds.min }, [face(0)])).toThrow();
  for (const invalid of [[], Array(1025).fill(face(0)), Array(1), [face(NaN)], [face(0).slice(1)], [[p(1, 1, 1), p(2, 2, 2), p(3, 3, 3)]]]) {
    expect(() => referenceSurfaceContacts(bounds, invalid)).toThrow();
  }
});
