// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId, DEFAULT_SETTINGS, type BimElement, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { bindModelPacks, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { qty } from "@permitzip/bim-units";
import { CREATE_FEATURE_LINE } from "../src/feature-lines";
import { gradingSurfaceRecord, type TinFace, type TinVertex } from "../src/surfaces";
import { CREATE_TERRAIN_WALL_CONTACT, type TerrainWallContact } from "../src/terrain-wall-intent";
import { evaluateTerrainWallContact, TERRAIN_WALL_CONTACT_RULE, TERRAIN_WALL_GRADE_RULE } from "../src/wall-terrain-checks";
import { CIVIL_SET, commit } from "./fixtures/synthetic-site";

const contact: TerrainWallContact = { id: "c", wallId: "wall", wallSide: "left", terrainId: "tin", fromMm: 0, toMm: 6000 };
type Strip = [from: number, to: number, faceY: number, z0: number, z1: number];
// Each strip consists of two triangles, at the selected face or set back from it.
function surface(strips: Strip[], place = (x: number, y: number): Vec2 => ({ x, y })): BimElement {
  const points: TinVertex[] = [], faces: TinFace[] = [];
  for (const [from, to, faceY, z0, z1] of strips) {
    const i = points.length;
    for (const [s, n, z] of [[from, faceY, z0], [to, faceY, z1], [to, 1000, z1], [from, 1000, z0]] as const) {
      const { x, y } = place(s, n);
      points.push({ id: String(points.length), easting: qty("length", x, "mm"), northing: qty("length", y, "mm"), elevation: qty("length", z, "mm") });
    }
    faces.push({ a: i, b: i + 1, c: i + 2 }, { a: i, b: i + 2, c: i + 3 });
  }
  return gradingSurfaceRecord(asElementId("tin"), { id: "tin", name: "Terrain", role: "proposed", linearUnit: "mm", sourceLinearUnit: "millimeter", points, faces });
}
function site(tin: BimElement, end = { x: 6000, y: 0 }): ModelState {
  const modelId = "terrain-wall-checks";
  bindModelPacks(modelId, CIVIL_SET);
  const model: ModelState = { modelId, revision: 0 as ModelState["revision"], elements: { tin }, connections: [],
    settings: { ...DEFAULT_SETTINGS, unitSystem: "metric" } };
  const level = commit(model, { type: "create_level", levelId: "L1", name: "Ground", elevationMm: 1000 });
  return commit(level, { type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end }, size: { thicknessMm: 200, heightMm: 3000 } });
}
function bind(model: ModelState, changes: Partial<TerrainWallContact> = {}): ModelState {
  return withPackSet(CIVIL_SET, () => commit(model, { type: CREATE_TERRAIN_WALL_CONTACT, ...contact, ...changes }));
}
function findings(model: ModelState, ids?: string[]) {
  return runPackLint(model, CIVIL_SET, { ids, config: { tolerance_in: 0.5 } }).filter(f => f.rule === TERRAIN_WALL_CONTACT_RULE || f.rule === TERRAIN_WALL_GRADE_RULE);
}

test("lint names and locates a 50 mm setback only in the designated stretch; a light well outside it is quiet", () => {
  const model = site(surface([[0, 2000, 100, 1100, 1100], [2000, 4000, 150, 1100, 1100], [4000, 6000, 100, 1100, 1100]]));
  expect(findings(model)).toEqual([]);
  expect(findings(bind(model, { toMm: 2000 }))).toEqual([]);
  const saved = bind(model);
  const all = findings(saved);
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ rule: TERRAIN_WALL_CONTACT_RULE, elementIds: ["c", "tin", "wall"],
    at: { level: "Ground", y_ft: expect.closeTo(100 / 304.8), z_ft: expect.closeTo(1100 / 304.8) } });
  expect(all[0]!.message).toContain("50 mm");
  const raw = withPackSet(CIVIL_SET, () => evaluateTerrainWallContact(saved, contact, 12.7));
  expect(raw[0]?.span).toMatchObject({ kind: "gap", fromMm: 2000, toMm: 4000, distanceMm: 50 });
  for (const id of ["tin", "wall", "L1"]) expect(findings(saved, [id])).toEqual(all);
});

test("a contact half-way up a wall can pass while the design grade dips; read the observed TIN independently", () => {
  const base = site(surface([[0, 6000, 100, 2200, 2200]]));
  const line = withPackSet(CIVIL_SET, () => commit(base, { type: CREATE_FEATURE_LINE, id: "grade", name: "Design", role: "breakline",
    vertices: [{ xMm: 0, yMm: 100, elevationMm: 2200 }, { xMm: 3000, yMm: 100, elevationMm: 2050 }, { xMm: 6000, yMm: 100, elevationMm: 2200 }] }));
  expect(findings(bind(line))).toEqual([]);
  const saved = bind(line, { gradeLineId: "grade" });
  const result = findings(saved, ["grade"]);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ rule: TERRAIN_WALL_GRADE_RULE, elementIds: ["c", "grade", "tin", "wall"] });
  expect(result[0]!.message).toContain("150 mm above");
  expect(result[0]!.at.z_ft).toBeCloseTo(2200 / 304.8);
  // 5 mm of plan separation is within the 0.5 in contact tolerance; the grade still has no elevation at the line.
  const offFace = { ...saved, elements: { ...saved.elements, tin: surface([[0, 6000, 105, 2200, 2200]]) } };
  const unknown = findings(offFace);
  expect(unknown).toHaveLength(1);
  expect(unknown[0]).toMatchObject({ rule: TERRAIN_WALL_GRADE_RULE, message: expect.stringContaining("No terrain elevation") });
  expect(withPackSet(CIVIL_SET, () => evaluateTerrainWallContact(offFace, { ...contact, gradeLineId: "grade" }, 12.7))[0])
    .toMatchObject({ atMm: { z: null }, span: { kind: "grade-unavailable", distanceMm: null } });
  const { grade: _removed, ...rest } = saved.elements;
  expect(findings({ ...saved, elements: rest })[0]).toMatchObject({ rule: TERRAIN_WALL_GRADE_RULE, subject: "grade-line" });
});

test("no coverage is unmeasured, the native marker uses the wall's level, and deleted references remain visible", () => {
  const saved = bind(site(surface([[0, 2000, 100, 2010, 2010]])));
  const raw = withPackSet(CIVIL_SET, () => evaluateTerrainWallContact(saved, contact, 12.7));
  expect(raw).toHaveLength(1);
  expect(raw[0]).toMatchObject({ atMm: { y: 100, z: null }, span: { kind: "uncovered", fromMm: 2000, toMm: 6000, distanceMm: null } });
  expect(findings(saved)[0]!.at.z_ft).toBeCloseTo(1000 / 304.8);
  for (const [id, subject] of [["tin", "terrain"], ["wall", "wall"], ["L1", "level"]] as const) {
    const { [id]: _removed, ...rest } = saved.elements;
    expect(findings({ ...saved, elements: rest })[0]?.subject).toBe(subject);
  }
});

test("editing a bound wall into a path does not report a measurement along its former axis", () => {
  const saved = bind(site(surface([[0, 6000, 100, 1400, 1400]])));
  const curved = commit(saved, { type: "set_element_placement", elementId: "wall", placement: { kind: "path", levelId: "L1",
    start: { x: 0, y: 0 }, segments: [{ kind: "arc", to: { x: 6000, y: 0 }, bulge: 0.2 }], offsetMm: 0, lateral: "center" } });
  expect(findings(curved, ["wall"])[0]?.subject).toBe("path");
});

test("an opening in the designated stretch makes physical contact indeterminate", () => {
  const saved = bind(site(surface([[0, 6000, 100, 1400, 1400]])));
  expect(findings(saved)).toEqual([]);
  const cut = commit(saved, { type: "create_hosted", elementId: "opening", kind: "opening", openingType: "door", hostId: "wall",
    s: 3100, side: 1, size: { widthMm: 900, heightMm: 2100 } });
  expect(findings(cut, ["opening"])[0]?.subject).toBe("opening");
});

test("a full-length oblique contact checks the fraction beyond the rounded end of its wall profile", () => {
  const end = { x: 4312.531, y: 3956.693 };
  const length = Math.hypot(end.x, end.y);
  const tangent = { x: end.x / length, y: end.y / length };
  const place = (s: number, n: number) => ({ x: tangent.x * s - tangent.y * n, y: tangent.y * s + tangent.x * n });
  const saved = site(surface([[0, length, 100, 1100, 1100]], place), end);
  const wall = saved.elements.wall!;
  if (wall.kind !== "wall") throw new Error("Missing test wall");
  const last = Math.floor(length);
  const slopingWall = { ...wall, bodyProfile: [{ atMm: 0, baseMm: 200, topMm: 3200 }, { atMm: last, baseMm: 200, topMm: 3200 }] };
  const result = withPackSet(CIVIL_SET, () => evaluateTerrainWallContact({ ...saved, elements: { ...saved.elements, wall: slopingWall } },
    { ...contact, fromMm: last, toMm: length }, 0));
  expect(result[0]?.span).toMatchObject({ kind: "below-wall", distanceMm: 100 });
  expect(result[0]?.span?.fromMm).toBeCloseTo(last, 5);
  expect(result[0]?.span?.toMm).toBeCloseTo(length, 5);
});
