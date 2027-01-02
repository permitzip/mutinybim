// SPDX-License-Identifier: Apache-2.0
import * as THREE from "three";
import { DerivedLayer, derivedShape, type DerivedPart } from "../src/derived-layer";

type P = readonly [number, number, number];
/** A plate 200 by 100 by 10 lying flat with a square hole 40 wide through its middle, in kernel millimeters far from the origin. */
const FAR: P = [881_000, -312_000, 3_000];
function plate(id: string, at: P, kind: DerivedPart["kind"] = "plate"): DerivedPart {
  const ring = (w: number, h: number, z: number): P[] => [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x = 0, y = 0]) => [at[0] + x, at[1] + y, at[2] + z] as const);
  const wall = (w: number, h: number, out: boolean): { outer: P[]; holes: P[][] }[] => { const [low, high] = [ring(w, h, 0), ring(w, h, 10)]; return low.map((a, i) => { const j = (i + 1) % 4, f = [a, low[j] ?? a, high[j] ?? a, high[i] ?? a]; return { outer: out ? f : [...f].reverse(), holes: [] }; }); };
  return { id, kind, elementId: "beam", faces: [{ outer: ring(100, 50, 10), holes: [[...ring(20, 20, 10)].reverse()] }, { outer: [...ring(100, 50, 0)].reverse(), holes: [ring(20, 20, 0)] }, ...wall(100, 50, true), ...wall(20, 20, false)] };
}
const layer = (parts: readonly DerivedPart[]): DerivedLayer => { const l = new DerivedLayer(new THREE.LineBasicMaterial(), (g) => new THREE.Mesh(g)); l.set(parts); return l; };
/** Straight down on a kernel point. */
const down = (x: number, y: number): THREE.Raycaster => new THREE.Raycaster(new THREE.Vector3(x / 1000, 100, -y / 1000), new THREE.Vector3(0, -1, 0));

it("splits every face into triangles with the hole left open and the outside out", () => {
  const { triangles: t, edges } = derivedShape(plate("a", FAR), FAR);
  let six = 0;
  for (let i = 0; i < t.length; i += 9) { const [a, b, c] = [0, 3, 6].map((k) => new THREE.Vector3(t[i + k], t[i + k + 1], t[i + k + 2])); if (a && b && c) six += a.dot(b.cross(c)); }
  expect((six / 6) * 1e9).toBeCloseTo((200 * 100 - 40 * 40) * 10, 0);
  // Twelve edges of the plate and twelve of the hole.
  expect(edges.length / 6).toBe(24);
});

it("picks the part under the pointer, through its hole what is behind it, and nothing a section cuts away", () => {
  const l = layer([plate("top", FAR), plate("below", [FAR[0], FAR[1], FAR[2] - 500], "weld")]);
  expect(l.pick(down(FAR[0] + 60, FAR[1]), [])?.partId).toBe("top");
  expect(l.pick(down(FAR[0], FAR[1]), [])).toBeNull();
  const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.9);
  expect(l.pick(down(FAR[0] + 60, FAR[1]), [cut])?.partId).toBe("below");
  l.hide(new Set(["plate"]));
  expect(l.pick(down(FAR[0] + 60, FAR[1]), [])?.partId).toBe("below");
});

it("measures a part where the model has it, and takes everything away when cleared", () => {
  const l = layer([plate("a", FAR), plate("b", [0, 0, 0])]), box = l.boxMm(["a"]);
  expect(box?.min.x).toBeCloseTo(FAR[0] - 100, 1);
  expect(box?.max.y).toBeCloseTo(FAR[1] + 50, 1);
  expect(box?.max.z).toBeCloseTo(FAR[2] + 10, 1);
  l.select(new Set(["a", "nobody"]));
  l.clear();
  expect([l.size, l.boxMm(["a"]), l.pick(down(...([FAR[0] + 60, FAR[1]] as const)), [])]).toEqual([0, null, null]);
  l.set([]);
  expect(l.root.children).toHaveLength(1);
});
