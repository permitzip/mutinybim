import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import type { ModelState } from "@permitzip/bim-kernel";
import { compileModelToEpJson } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";

/** Opt-in test of the public, pinned fixture. No EnergyPlus run or authoritative engineering claim. */
const station = new URL("../../../benchmarks/station-9/", import.meta.url);
interface DoorRow { readonly mark: string; readonly widthMm: number; readonly heightMm: number }
interface AnswerKey {
  readonly export: { readonly file: string; readonly sha256: string };
  readonly answers: { readonly "bay.doors": { readonly count: number; readonly basis: string; readonly value: readonly DoorRow[] };
    readonly "bay.space": { readonly value: { readonly number: string } } };
}
const answers = JSON.parse(readFileSync(new URL("answers.json", station), "utf8")) as AnswerKey;
const bytes = readFileSync(new URL(answers.export.file, station));
assert.equal(createHash("sha256").update(bytes).digest("hex"), answers.export.sha256);
const model = JSON.parse(gunzipSync(bytes).toString("utf8")) as ModelState;
const compiled = compileModelToEpJson(model);
type Vertex = [x: number, y: number, z: number];
type Row = Record<string, unknown>;
type Tables = Record<string, Record<string, Row>>;
const doc = compiled.epJson as Tables;
const sections = {
  zones: "Zone", surfaces: "BuildingSurface:Detailed", openings: "FenestrationSurface:Detailed", rules: "GlobalGeometryRules",
};
const coordinateToleranceM = 0.0001;

function rows(report: Tables, table: string): Record<string, Row> {
  const found = report[table];
  assert(found && Object.keys(found).length > 0, `epJSON missing ${table}`);
  return found;
}

function unique<T>(values: readonly T[], label: string): T {
  assert.equal(values.length, 1, `${label}: expected exactly one, found ${values.length}`);
  return values[0] as T;
}

function readVertex(row: Row, stem: string, label: string): Vertex {
  const n = ["x", "y", "z"].map((axis) => row[`${stem}_${axis}_coordinate`]);
  assert(n.every((v) => typeof v === "number" && Number.isFinite(v)), `${label}: non-finite vertex`);
  return n as Vertex;
}

function rectOnXz(vertices: readonly Vertex[], label: string) {
  assert.equal(vertices.length, 4, `${label}: expected four corners`);
  const xs = vertices.map((v) => v[0]);
  const zs = vertices.map((v) => v[2]);
  const fixedY = vertices[0]![1];
  assert(vertices.every((v) => Math.abs(v[1] - fixedY) <= coordinateToleranceM), `${label}: not in one XZ plane`);
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const near = (a: number, b: number) => Math.abs(a - b) <= coordinateToleranceM;
  assert(maxX - minX > coordinateToleranceM && maxZ - minZ > coordinateToleranceM, `${label}: collapsed rectangle`);
  for (const x of [minX, maxX]) for (const z of [minZ, maxZ]) {
    assert.equal(vertices.filter((v) => near(v[0], x) && near(v[2], z)).length, 1, `${label}: missing or duplicate corner`);
  }
  vertices.forEach((v, i) => {
    const next = vertices[(i + 1) % vertices.length]!;
    assert(near(v[0], next[0]) !== near(v[2], next[2]), `${label}: crossed rectangle edges`);
  });
  return { minX, maxX, minZ, maxZ, fixedY };
}

function zoneBySpace(report: Tables): Map<string, string> {
  const spaces = Object.values(model.elements).filter((record) => record.kind === "space");
  const zones = Object.keys(rows(report, sections.zones));
  assert.equal(zones.length, spaces.length);
  assert(spaces.length > 1, "no multi-zone witness");
  const found = new Map(spaces.map((s) => [s.id, unique(zones.filter((name) => name.endsWith(`_${s.id}`)), `zone for ${s.id}`)]));
  assert.equal(new Set(found.values()).size, zones.length, "one zone was reused for two spaces");
  return found;
}

function bayDoorGeometry(report: Tables): { parentNames: string[]; totalAreaM2: number } {
  const answer = answers.answers["bay.doors"];
  assert.equal(answer.basis, "read", "use the cited printed sizes, not an engine-derived area anchor");
  assert.equal(answer.count, 5);
  assert.equal(answer.value.length, answer.count);
  assert.equal(new Set(answer.value.map((row) => row.mark)).size, answer.count);
  const bay = unique(Object.values(model.elements).filter((e) => e.kind === "space" && e.number === answers.answers["bay.space"].value.number), "apparatus bay space");
  const zone = zoneBySpace(report).get(bay.id);
  assert(zone);
  const surfaces = rows(report, sections.surfaces);
  const openings = Object.entries(rows(report, sections.openings));
  const parentNames: string[] = [];
  let totalAreaM2 = 0;
  let scheduleAreaM2 = 0;
  for (const door of answer.value) {
    const authored = unique(Object.values(model.elements).filter((e) => e.kind === "opening" && e.mark === door.mark), `${door.mark} source`);
    const [, e] = unique(openings.filter(([key]) => key.endsWith(`_${authored.id}`)), `${door.mark} exported opening`);
    assert.equal(e.surface_type, "Door", `${door.mark} type`);
    assert.equal(typeof e.building_surface_name, "string", `${door.mark} missing parent name`);
    const parentName = e.building_surface_name as string;
    const parent = surfaces[parentName];
    assert(parent && parent.zone_name === zone && parent.surface_type === "Wall" && parent.outside_boundary_condition === "Outdoors", `${door.mark} must be on an exterior wall in the bay`);
    assert(Array.isArray(parent.vertices), `${door.mark} wall vertices missing`);
    const wall = rectOnXz((parent.vertices as Row[]).map((vertex) => readVertex(vertex, "vertex", `${door.mark} wall`)), `${door.mark} wall`);
    const aperture = rectOnXz([1, 2, 3, 4].map((index) => readVertex(e, `vertex_${index}`, door.mark)), door.mark);
    const widthM = aperture.maxX - aperture.minX;
    const heightM = aperture.maxZ - aperture.minZ;
    assert(Number.isFinite(door.widthMm) && Number.isFinite(door.heightMm) && door.widthMm > 0 && door.heightMm > 0);
    const widthExpectedM = convert(door.widthMm, "mm", "m");
    const heightExpectedM = convert(door.heightMm, "mm", "m");
    assert(Math.abs(widthM - widthExpectedM) <= coordinateToleranceM, `${door.mark} width differs from the schedule`);
    assert(Math.abs(heightM - heightExpectedM) <= coordinateToleranceM, `${door.mark} height differs from the schedule`);
    assert(Math.abs(wall.fixedY - aperture.fixedY) <= coordinateToleranceM, `${door.mark} off the parent plane`);
    assert(aperture.minX >= wall.minX - coordinateToleranceM && aperture.maxX <= wall.maxX + coordinateToleranceM
      && aperture.minZ >= wall.minZ - coordinateToleranceM && aperture.maxZ <= wall.maxZ + coordinateToleranceM,
      `${door.mark} outside the parent wall`);
    totalAreaM2 += widthM * heightM;
    scheduleAreaM2 += widthExpectedM * heightExpectedM;
    parentNames.push(parentName);
  }
  assert.equal(new Set(parentNames).size, answer.count, "two bay doors use the same parent segment");
  assert(Math.abs(totalAreaM2 - scheduleAreaM2) <= 0.005, "door geometry total differs from printed sizes");
  return { parentNames, totalAreaM2 };
}

function translationGraph(report: Tables, warnings: readonly string[]) {
  const zones = zoneBySpace(report);
  const geometryRules = unique(Object.values(rows(report, sections.rules)), "geometry rules");
  assert.equal(geometryRules.coordinate_system, "Relative");
  for (const [name, ze] of Object.entries(rows(report, sections.zones))) {
    assert.deepEqual([ze.x_origin, ze.y_origin, ze.z_origin, ze.direction_of_relative_north], [0, 0, 0, 0], `${name} must not offset the reported fixture geometry`);
  }
  const surfaces = rows(report, sections.surfaces);
  const zoneNames = new Set(zones.values());
  const pairs = new Set<string>();
  const coveredZones = new Set<unknown>();
  const adiabatic = new Set<string>();
  for (const [name, s] of Object.entries(surfaces)) {
    assert(typeof s.zone_name === "string" && zoneNames.has(s.zone_name), `${name}: unknown zone`);
    coveredZones.add(s.zone_name);
    if (s.outside_boundary_condition !== "Surface") {
      assert.equal(s.outside_boundary_condition_object, undefined, `${name}: unexpected partner for non-Surface boundary`);
      if (s.outside_boundary_condition === "Adiabatic") adiabatic.add(name);
      continue;
    }
    const partnerName = s.outside_boundary_condition_object;
    assert(typeof partnerName === "string" && partnerName !== name, `${name}: missing or self partner`);
    const partner = surfaces[partnerName];
    assert(partner?.outside_boundary_condition === "Surface" && partner.outside_boundary_condition_object === name, `${name}: partner is not reciprocal`);
    assert.notEqual(s.zone_name, partner.zone_name, `${name}: partner is in its own zone`);
    pairs.add(JSON.stringify([name, partnerName].sort()));
  }
  assert.equal(coveredZones.size, zones.size, "a source zone has no emitted surface");
  assert(pairs.size > 0, "no interzone pairing was exercised");
  const fallback = new Set<string>();
  for (const warning of warnings) {
    const match = warning.match(/^Surface (\S+) references adjacent space (\S+) with no reciprocal partner surface; degraded boundary condition to Adiabatic\.$/);
    if (!match) continue;
    const [, name, target] = match;
    assert(name && target && zones.has(target), "fallback warning names a missing target space");
    assert.equal(surfaces[name]?.outside_boundary_condition, "Adiabatic", `${name}: warning was not backed by output`);
    assert(!fallback.has(name), `${name}: duplicate fallback warning`);
    fallback.add(name);
  }
  // For this pinned fixture every adiabatic surface has an unmatched-neighbour disclosure.
  // This is not a general rule: intentionally adiabatic surfaces on other input need no warning.
  const notDisclosed = [...adiabatic].filter((name) => !fallback.has(name));
  assert.equal(notDisclosed.length, 0, `adiabatic surface not explicitly reported as fallback: ${notDisclosed.join(", ")}`);
  return { zones: zones.size, reciprocalPairs: pairs.size, disclosedFallbacks: fallback.size };
}

test("Station 9 bay openings match independently cited printed sizes and their actual exported walls (#108)", (t) => {
  const checked = bayDoorGeometry(doc);
  assert.equal(checked.parentNames.length, 5);
  assert(Math.abs(checked.totalAreaM2 - 91.036445) < 1e-8);
  t.diagnostic(`five 4.267 m × 4.267 m doors, ${checked.totalAreaM2.toFixed(5)} m² from emitted vertices`);
});

test("wrong aperture size, same size off its wall, and wrong existing host fail independent verification (#108)", () => {
  const opening = (report: Tables) => {
    const id = unique(Object.values(model.elements).filter((e) => e.kind === "opening" && e.mark === "D1117-A"), "first bay door").id;
    return unique(Object.entries(rows(report, sections.openings)).filter(([name]) => name.endsWith(`_${id}`)), "first epJSON door")[1];
  };
  const wrongSize = structuredClone(doc);
  for (const i of [2, 3]) opening(wrongSize)[`vertex_${i}_x_coordinate`] = Number(opening(wrongSize)[`vertex_${i}_x_coordinate`]) - 0.1;
  assert.throws(() => bayDoorGeometry(wrongSize), /width differs from the schedule/);
  const offPlane = structuredClone(doc);
  for (const i of [1, 2, 3, 4]) opening(offPlane)[`vertex_${i}_y_coordinate`] = Number(opening(offPlane)[`vertex_${i}_y_coordinate`]) + 0.1;
  assert.throws(() => bayDoorGeometry(offPlane), /off the parent plane/);
  const wrongHost = structuredClone(doc);
  opening(wrongHost).building_surface_name = bayDoorGeometry(doc).parentNames[1];
  assert.throws(() => bayDoorGeometry(wrongHost), /outside the parent wall/);
});

test("every source space has a zone, all named interzone links reciprocate and a real fallback is disclosed (#83)", (t) => {
  const evidence = translationGraph(doc, compiled.warnings);
  assert(evidence.disclosedFallbacks > 0, "the pinned fixture did not exercise a fallback");
  t.diagnostic(JSON.stringify(evidence));
  const unpaired = structuredClone(doc);
  const peer = Object.values(rows(unpaired, sections.surfaces)).find((r) => r.outside_boundary_condition === "Surface");
  assert(peer);
  peer.outside_boundary_condition_object = "Missing partner";
  assert.throws(() => translationGraph(unpaired, compiled.warnings), /partner is not reciprocal/);
  const silent = compiled.warnings.filter((w) => !w.startsWith("Surface Zone_100_s9ac-space-L1-100_s9ac-space-L1-100:ceiling "));
  assert.throws(() => translationGraph(doc, silent), /adiabatic surface not explicitly reported as fallback/);
});
