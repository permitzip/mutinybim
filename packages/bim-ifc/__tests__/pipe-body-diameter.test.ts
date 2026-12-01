/**
 * @jest-environment node
 *
 * A pipe's body in the file is as thick as the pipe the 3D view draws: its outside diameter by its product standard
 * (`drawnWidth`), while its nominal size stays in its name and properties. A 3 in PVC pipe was swept at 76.2 mm, its
 * nominal size, instead of its 88.9 mm outside diameter (#258, item 4).
 */
import { asElementId, drawnWidth, pipeProductTable, straightSweep, type ModelState, type RunFitting, type RunSegment, type RunSize } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { syntheticModel, PROJECT_ID, TIME_STAMP } from "./c5i-model";

const mockBroken = new Set<string>();

jest.mock("@permitzip/bim-kernel", () => {
  const actual = jest.requireActual<typeof import("@permitzip/bim-kernel")>("@permitzip/bim-kernel");
  return {
    ...actual,
    fittingBody: (...args: Parameters<typeof actual.fittingBody>) => {
      if (mockBroken.has(args[1].id)) throw new Error("the fitting library could not build this shape");
      return actual.fittingBody(...args);
    },
  };
});

const IN = 25.4;
const PVC_3IN: Extract<RunSize, { shape: "pipe" }> = { shape: "pipe", nominalMm: 3 * IN, material: "pvc" };
const PVC_3IN_OD = 88.9;
const READ = { sourceId: "rt", label: "Round trip", disciplines: ["plumbing"] };

function pipeModel(extra: readonly RunFitting[] = []): { model: ModelState; pipe: RunSegment } {
  const pipe: RunSegment = { id: asElementId("pipe-3in"), kind: "run_segment", version: 1, authoredRev: {}, domain: "pipe", systemId: asElementId("sys-gw"), levelId: asElementId("lvl-1"),
    start: { x: 0, y: 0, z: 1000 }, end: { x: 3000, y: 0, z: 1000 }, size: PVC_3IN, flow: 0, links: {}, branches: [] };
  return { model: syntheticModel([pipe, ...extra]), pipe };
}

const exportOf = (model: ModelState) => exportIfc({ model, project: { id: PROJECT_ID, name: "Synthetic pipe" }, timeStamp: TIME_STAMP });

it("a 3 in PVC pipe's product row gives the 88.9 mm outside diameter the 3D view draws", () => {
  // Guards the fixture: the plumbing add-on's PVC table is what the view and the export both read.
  expect(drawnWidth(PVC_3IN)).toBeCloseTo(PVC_3IN_OD, 6);
});

it("sweeps a 3 in PVC pipe at its 88.9 mm outside diameter, and keeps 76.2 mm as its stated size", () => {
  const { model, pipe } = pipeModel();
  const out = exportOf(model);
  const source = readIfcSource(out.text, READ);
  const product = source.products.find((p) => p.sourceId === out.report.globalIds[pipe.id]);
  if (!product) throw new Error("the pipe is not in the file");
  expect(product.entity).toBe("IfcPipeSegment");
  const sweep = straightSweep(product.geometry);
  expect(sweep?.section.shape).toBe("round");
  expect(sweep?.section.shape === "round" ? sweep.section.diameter : null).toBeCloseTo(PVC_3IN_OD, 6);
  // The name and the run's own size stay nominal: a person still reads "76.2 mm", and an importer still finds the size.
  expect(product.name).toMatch(/^76\.2 mm /);
  expect(product.properties.MutinyBIM_Run?.diameter).toBeCloseTo(3 * IN, 6);
});

it("round trip: what the file says of a 3 in PVC pipe reads back as one 3 in PVC size, from its properties or from its body alone", () => {
  const { model, pipe } = pipeModel();
  const out = exportOf(model);
  const product = readIfcSource(out.text, READ).products.find((p) => p.sourceId === out.report.globalIds[pipe.id]);
  const sweep = product ? straightSweep(product.geometry) : null;
  if (!product || sweep?.section.shape !== "round") throw new Error("the pipe has no round body in the file");
  // The stated size: the nominal diameter, never the body's.
  expect(product.properties.MutinyBIM_Run?.diameter).toBeCloseTo(PVC_3IN.nominalMm, 6);
  // The body alone, as an importer without the property reads it: an outside diameter names exactly one listed size.
  const bodyMm = sweep.section.diameter;
  const listed = pipeProductTable().ofSize(PVC_3IN)?.sizes.filter((s) => Math.abs(s.odMm - bodyMm) < 1) ?? [];
  expect(listed.map((s) => s.nominalIn * IN)).toEqual([PVC_3IN.nominalMm]);
  // The importer never reads the body as a new size: a pipe it brings in comes back at 3 in nominal (today it leaves pipes linked).
  const plan = importIfc(out.text, { model: { ...model, elements: {} }, referenceId: "ref", sourceKey: "rt", ...READ });
  const sizes = plan.records.flatMap((r) => (r.kind === "run_segment" && r.domain === "pipe" ? [r.size] : []));
  expect(sizes.filter((s) => !(s.shape === "pipe" && Math.abs(s.nominalMm - PVC_3IN.nominalMm) < 1e-6))).toEqual([]);
});

it("draws a fitting's fallback legs at the pipe's outside diameter too", () => {
  // A cap whose library shape does not resolve: the export writes a leg to its one port, which must be as thick as the pipe it ends.
  const cap: RunFitting = { id: asElementId("cap-3in"), kind: "run_fitting", version: 1, authoredRev: {}, fittingType: "cap", label: "Cap", domain: "pipe", systemId: asElementId("sys-gw"), levelId: asElementId("lvl-1"),
    position: { x: 3100, y: 0, z: 1000 }, ports: [{ id: "a", position: { x: 3000, y: 0, z: 1000 }, direction: { x: -1, y: 0, z: 0 }, size: PVC_3IN }] };
  const { model } = pipeModel([cap]);
  mockBroken.add(cap.id);
  const out = (() => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      return exportOf(model);
    } finally {
      error.mockRestore();
      mockBroken.clear();
    }
  })();
  expect(out.report.warnings).toContain("cap-3in: its fitting shape did not resolve, so it is written as a leg to each port");
  const radii = [...out.text.matchAll(/IFCCIRCLEPROFILEDEF\(\.AREA\.,\$,#\d+,([\d.E+-]+)\)/g)].map((m) => Number(m[1]));
  expect(radii.length).toBeGreaterThan(0);
  for (const r of radii) expect(r * 2).toBeCloseTo(PVC_3IN_OD, 6);
});
