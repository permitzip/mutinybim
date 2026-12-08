// SPDX-License-Identifier: Apache-2.0
/** Opt-in fixture check, not an EnergyPlus run or proof of arbitrary interzone geometry. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { asElementId, asRevision, DEFAULT_SETTINGS, type Level, type ModelState, type Space } from "@permitzip/bim-kernel";
import { compileModelToEpJson } from "@permitzip/bim-pack-thermal";

type Point3 = readonly [number, number, number];
type Vertex = { readonly vertex_x_coordinate: number; readonly vertex_y_coordinate: number; readonly vertex_z_coordinate: number };
interface Surface {
  readonly zone_name: string;
  readonly surface_type: string;
  readonly outside_boundary_condition: string;
  readonly outside_boundary_condition_object?: string;
  readonly vertices: readonly Vertex[];
}
interface EpJson {
  readonly Zone: Readonly<Record<string, { readonly x_origin: number; readonly y_origin: number; readonly z_origin: number; readonly direction_of_relative_north: number }>>;
  readonly "BuildingSurface:Detailed": Readonly<Record<string, Surface>>;
}

const level = (id: string, elevationMm: number): Level => ({
  id: asElementId(id), name: id, kind: "level", elevationMm, version: 1, authoredRev: {}, buildingStory: true,
});

function room(id: string, number: string, at: Level, y0: number, y1: number): Space {
  return {
    id: asElementId(id), name: id, number, kind: "space", levelId: at.id, version: 1, authoredRev: {}, origin: { kind: "drawn" },
    bounds: { kind: "outline", outline: [{ x: 1250, y: y0 }, { x: 4375, y: y0 }, { x: 4375, y: y1 }, { x: 1250, y: y1 }] },
    ceilingHeightMm: 2875, slabToSlabMm: 2875,
  };
}

function model(...records: readonly (Level | Space)[]): ModelState {
  return { modelId: "epjson-interzone-fixture", revision: asRevision(0), connections: [], settings: DEFAULT_SETTINGS,
    elements: Object.fromEntries(records.map((record) => [record.id, record])) };
}

const compiledTable = (result: ReturnType<typeof compileModelToEpJson>): EpJson => JSON.parse(result.jsonText) as EpJson;
const points = (s: Surface): Point3[] => s.vertices.map(({ vertex_x_coordinate: x, vertex_y_coordinate: y, vertex_z_coordinate: z }) => [x, y, z]);
const key = (v: Point3): string => JSON.stringify(v);
const cross = ([ax, ay, az]: Point3, [bx, by, bz]: Point3): Point3 => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
const difference = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function areaVector(v: readonly Point3[]): Point3 {
  assert.equal(v.length, 4);
  const u = cross(difference(v[1]!, v[0]!), difference(v[2]!, v[0]!));
  const w = cross(difference(v[2]!, v[0]!), difference(v[3]!, v[0]!));
  return [(u[0] + w[0]) / 2, (u[1] + w[1]) / 2, (u[2] + w[2]) / 2];
}

function assertCoincidentPair(south: Surface, north: Surface): void {
  // Direct authored dimensions converted by hand. This expectation does not use
  // any kernel geometry, units implementation, or compiler boundary report.
  const expected: Point3[] = [[1.25, 2.05, 1.25], [4.375, 2.05, 1.25], [4.375, 2.05, 4.125], [1.25, 2.05, 4.125]];
  const expectedArea = 3.125 * 2.875;
  const a = points(south), b = points(north);
  for (const got of [a, b]) assert.deepEqual(got.map(key).sort(), expected.map(key).sort(), "exact world-metre corners");
  const back = [...a].reverse().map(key);
  assert(b.some((_, i) => [...b.slice(i), ...b.slice(0, i)].map(key).join("|") === back.join("|")), "opposite vertex winding");
  assert.deepEqual(areaVector(a), [0, expectedArea, 0], "south space's wall points north");
  assert.deepEqual(areaVector(b), [0, -expectedArea, 0], "north space's wall points south");
}

test("epJSON emits coincident reciprocal wall surfaces with reversed winding and exact metre geometry (#83)", (t) => {
  const storey = level("fixture-storey", 1250);
  const south = room("south-space", "1", storey, -700, 2050);
  const north = room("north-space", "2", storey, 2050, 4800);
  const result = compileModelToEpJson(model(storey, south, north));
  const ep = compiledTable(result);
  assert.equal(Object.keys(ep.Zone).length, 2);
  const entries = Object.entries(ep["BuildingSurface:Detailed"]);
  const linked = entries.filter(([, s]) => s.outside_boundary_condition === "Surface");
  assert.equal(linked.length, 2, "exactly one reciprocal pair");
  const a = linked.find(([, s]) => s.zone_name === result.spaceToZoneName.get(south.id));
  const b = linked.find(([, s]) => s.zone_name === result.spaceToZoneName.get(north.id));
  assert(a && b, "each named room owns one side");
  assert.notEqual(a[1].zone_name, b[1].zone_name);
  assert.equal(a[1].surface_type, "Wall");
  assert.equal(b[1].surface_type, "Wall");
  assert.equal(a[1].outside_boundary_condition_object, b[0]);
  assert.equal(b[1].outside_boundary_condition_object, a[0]);
  for (const z of Object.values(ep.Zone)) assert.deepEqual([z.x_origin, z.y_origin, z.z_origin, z.direction_of_relative_north], [0, 0, 0, 0]);
  assertCoincidentPair(a[1], b[1]);
  assert(!result.warnings.some((w) => w.includes("degraded boundary condition to Adiabatic")));

  const shifted = { ...b[1], vertices: b[1].vertices.map((p) => ({ ...p, vertex_y_coordinate: p.vertex_y_coordinate + 0.1 })) };
  assert.throws(() => assertCoincidentPair(a[1], shifted), /exact world-metre corners/);
  const rewound = { ...b[1], vertices: [...b[1].vertices].reverse() };
  assert.throws(() => assertCoincidentPair(a[1], rewound), /opposite vertex winding/);
  t.diagnostic("one coincident paired wall at y=2.05 m, area 8.984375 m² on each side; offset and same-winding controls rejected");
});

test("a level-filtered export discloses its missing adjacent zone and emits no dangling interzone link (#83)", (t) => {
  const lowerLevel = level("lower-storey", 1250);
  const upperLevel = level("upper-storey", 4125);
  const lower = room("lower-space", "1", lowerLevel, -700, 2050);
  const upper = room("upper-space", "2", upperLevel, -700, 2050);
  const twoLevels = model(lowerLevel, upperLevel, lower, upper);
  const full = compileModelToEpJson(twoLevels);
  const fullSurfaces = Object.entries(compiledTable(full)["BuildingSurface:Detailed"]);
  const linked = fullSurfaces.filter(([, surface]) => surface.outside_boundary_condition === "Surface");
  assert.equal(linked.length, 2, "the included upper level really supplies a matching face");
  const retained = linked.find(([, surface]) => surface.zone_name === full.spaceToZoneName.get(lower.id));
  assert(retained);

  const scopedOutput = compileModelToEpJson(twoLevels, { levelId: lowerLevel.id });
  const scoped = compiledTable(scopedOutput);
  assert.deepEqual(Object.keys(scoped.Zone), [retained[1].zone_name]);
  const retainedScoped = scoped["BuildingSurface:Detailed"][retained[0]];
  assert(retainedScoped);
  assert.deepEqual(points(retainedScoped), points(retained[1]), "scope changes linkage, not the retained face's geometry");
  assert.equal(retainedScoped.outside_boundary_condition, "Adiabatic");
  assert.equal(retainedScoped.outside_boundary_condition_object, undefined);
  assert(Object.values(scoped["BuildingSurface:Detailed"]).every((s) => !s.outside_boundary_condition_object));
  assert.equal(scopedOutput.warnings.filter((w) => w === `Surface ${retained[0]} references adjacent space ${upper.id} with no reciprocal partner surface; degraded boundary condition to Adiabatic.`).length, 1);
  t.diagnostic("the same lower face becomes Adiabatic with one explicit warning only when the upper level is excluded");
});
