/** @jest-environment node */
import { faceOpeningMesh, fittingBody, fittingMesh, ringPoint, spiralSeamValues, takeoffRimFit } from "../src";
import { extractExportScene } from "../src/export/mesh-scene";
import { element, twoLevels, type Log } from "./a13a-fixtures";

const oval = (width: number, height: number) => ({ shape: "oval", width, height } as const);
function sample(side: number, height = 200) {
  const log = twoLevels();
  const run = { type: "route_run", domain: "duct", levelId: "L2", elevationMm: 3000, system: { id: "supply", kind: "supply_air" } };
  log.ok({ ...run, idPrefix: "host", size: oval(600, 200), points: [{ x: 0, y: 0 }, { x: 5000, y: 0 }] });
  log.ok({ ...run, idPrefix: "neck", size: oval(500, height), from: { kind: "run_branch", segmentId: "host-s1" },
    points: [{ x: 2500, y: 0 }, { x: 2500, y: side * 2000 }] });
  log.ok({ type: "swap_fitting", fittingId: "neck-f1", family: "duct.tap.straight", params: { collar_mm: 75 } });
  return log;
}
function joint(log: Log) {
  const main = element(log.head, "host-s1");
  const tap = element(log.head, "neck-f1");
  if (main.kind !== "run_segment" || tap.kind !== "run_fitting") throw Error("Missing tap");
  const body = fittingBody(log.head.elements, tap);
  const rim = body.tubes[0]?.rings[0];
  if (!rim) throw Error("Missing seat");
  return { main, tap, body, rim };
}

test.each([1, -1])("oval seat follows the host flank on side %i and survives resize", side => {
  const log = sample(side);
  for (const [width, height] of [[600, 200], [700, 250]] as const) {
    if (width !== 600) log.ok({ type: "resize_stretch", idPrefix: "rs", segmentIds: ["host-s1"], size: oval(width, height) });
    const { main, body, rim, tap } = joint(log);
    const cut = faceOpeningMesh(log.head.elements, main);
    if (!cut) throw Error("No aperture after resize");
    const neck = boundary(fittingMesh(body));
    const opening = boundary(cut);
    expect(opening.size).toBe(32);
    for (const edge of opening) expect(neck.has(edge)).toBe(true);
    const r = height / 2;
    const center = width / 2 - r;
    for (let i = 0; i < 144; i++) {
      const p = ringPoint(rim, i * Math.PI / 72);
      expect(Math.hypot(side * p.y - center, p.z - 3000)).toBeCloseTo(r, 4);
    }
    expect(body.faces[tap.ports[0]!.id]!.center.y * side).toBeCloseTo(width / 2 + 75);
    expect(takeoffRimFit(log.head.elements, tap)?.marginMm).toBeCloseTo((height - 200) / 2);
  }
});

test("an oversized neck is not pulled onto the flank to hide the overhang", () => {
  expect(() => sample(1, 220)).toThrow(/taller than the side/);
});

interface Mesh { positions: ArrayLike<number>; indices: ArrayLike<number> }
/** After welding coincident vertices, only the actual open rim has unpaired edges. */
function boundary(mesh: Mesh) {
  const edges = new Set<string>();
  const point = (i: number) => [0, 1, 2].map(k => Math.round(mesh.positions[mesh.indices[i]! * 3 + k]! * 100)).join(",");
  for (let i = 0; i < mesh.indices.length; i++) {
    const both = [point(i), point(i % 3 === 2 ? i - 2 : i + 1)].sort();
    const edge = both.join(" ");
    if (!edges.delete(edge)) edges.add(edge);
  }
  return edges;
}
test.each(["coarse", "medium", "fine"] as const)("host and fitting share the open rim at %s export detail", detail => {
  const log = sample(1);
  const { main, tap, body } = joint(log);
  const cut = faceOpeningMesh(log.head.elements, main);
  if (!cut) throw Error("No opening on the host");
  const seat = boundary(cut);
  expect(seat.size).toBe(32);
  const collar = boundary(fittingMesh(body));
  for (const edge of seat) expect(collar.has(edge)).toBe(true);
  const branch = element(log.head, "neck-s1");
  const scene = extractExportScene(log.head, { kind: "elements", ids: [main.id, tap.id, branch.id] }, { detail, centerAtOrigin: false });
  const host = boundary(scene.nodes.find(n => n.id === main.id)!);
  const neck = boundary(scene.nodes.find(n => n.id === tap.id)!);
  expect(host.size).toBeGreaterThan(8);
  const outlet = boundary(scene.nodes.find(n => n.id === branch.id)!);
  expect(outlet.size).toEqual(host.size);
  expect(new Set([...host, ...outlet])).toEqual(neck);
});

test("the flat underside has vertical normals on both sides of the collar joint", () => {
  const log = sample(1);
  const { tap } = joint(log);
  const branch = element(log.head, "neck-s1");
  const scene = extractExportScene(log.head, { kind: "elements", ids: [tap.id, branch.id] }, { detail: "fine", centerAtOrigin: false });
  expect(scene.nodes).toHaveLength(2);
  for (const { positions, normals } of scene.nodes) {
    let sampled = 0;
    for (let i = 0; i < positions.length; i += 3) {
      // Keep cap normals out of this check, but include the rolled lip.
      if (Math.abs(positions[i + 2]! - 6900) > 0.01 || Math.abs(positions[i]! - 2500) > 140 || Math.abs(normals[i + 2]!) < 0.01) continue;
      expect(normals[i + 2]).toBeCloseTo(-1, 5);
      sampled++;
    }
    expect(sampled).toBeGreaterThan(2);
  }
});

test.each([1, -1])("both folded ducts stay open across the collar on side %i after resize", side => {
  const log = sample(side);
  const values = spiralSeamValues({ pitch: 112, width: 8, rise: 2, seat: 80, phase: 22 });
  log.ok({ type: "set_element_values", elementIds: ["host-s1", "neck-s1"], values });
  for (const [width, height] of [[600, 200], [700, 250]] as const) {
    if (width !== 600) log.ok({ type: "resize_stretch", idPrefix: "rs", segmentIds: ["host-s1"], size: oval(width, height) });
    const { main, tap } = joint(log);
    const branch = element(log.head, "neck-s1");
    const duct = branch.kind === "run_segment" && faceOpeningMesh(log.head.elements, branch);
    const cut = faceOpeningMesh(log.head.elements, main);
    if (!duct || !cut) throw Error("Missing folded skin");
    expect(duct.positions.some((value, i) => i % 3 === 2 && value > 3101)).toBe(true);
    let seatRise = 0, foldRise = 0;
    for (let i = 0; i < cut.positions.length; i += 3) {
      const rise = Math.abs(cut.positions[i + 2]! - 3000) - height / 2;
      if (Math.abs(cut.positions[i]! - 2500) <= 330) seatRise = Math.max(seatRise, rise);
      else foldRise = Math.max(foldRise, rise);
    }
    expect(seatRise).toBeLessThan(0.001);
    expect(foldRise).toBeGreaterThan(1);
    for (const detail of ["coarse", "medium", "fine"] as const) {
      const scene = extractExportScene(log.head, { kind: "elements", ids: [main.id, tap.id, branch.id] }, { detail, centerAtOrigin: false });
      const hostRim = boundary(scene.nodes.find(n => n.id === main.id)!);
      const branchRim = boundary(scene.nodes.find(n => n.id === branch.id)!);
      const throat = boundary(scene.nodes.find(n => n.id === tap.id)!);
      expect(hostRim.size).toBeGreaterThan(8);
      expect(branchRim.size).toEqual(hostRim.size);
      expect(new Set([...hostRim, ...branchRim])).toEqual(throat);
    }
  }
});
