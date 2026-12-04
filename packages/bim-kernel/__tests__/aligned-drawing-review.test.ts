/** @jest-environment node */
import { DEFAULT_SETTINGS, asElementId, asRevision, siteOf } from "../src";
import { planAcceptedDrawingReplacement, reviewAlignedDrawingRevisions } from "../src/coordination/aligned-drawing-review";
import { acceptDrawingCoordinates, drawingSiteAlignment, planAlignedDrawingUnderlay, type DrawingCoordinateSetup } from "../src/coordination/coordinate-setup";
import { acceptedCoordinationOpenings, coordinationElementInput, decideCoordinationItem, trackCoordinationItem, type CoordinationInput } from "../src/coordination/coordination-register";
import { intakeDrawing, type DrawingIntakeReceipt } from "../src/coordination/drawing-intake";
import { Log } from "./a13a-fixtures";

const mm = (x: number, y: number, z: number) => ({ x, y, z });
const frame = { modelId: "cad-coordination", levelId: "L1" };
const source = { key: "structural/S101", revision: "01", name: "Framing review", discipline: "structural", status: "current", format: "dxf" } as const;

function dxf(offset: number, supported = true): Uint8Array {
  const line = (handle: string, layer: string, y: number) => [0, "LINE", 5, handle, 8, layer, 10, 10, 20, y, 30, 1, 11, 1010, 21, y, 31, 1];
  const rows = [0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES",
    ...(supported ? [...line("A8", "FRAME", 20 + offset), ...line("A9", "VERIFY", 200), ...line("A9", "VERIFY", 300 + offset)] : []),
    0, "ARC", 5, "BA", 8, "FRAME", 10, 200, 20, 200, 40, 100, 50, 0, 51, 90, 0, "ENDSEC", 0, "EOF", ""];
  return new TextEncoder().encode(rows.join("\n"));
}

test("real DXF revision review → approval plan → one native revision, without rewriting the prior references", async () => {
  const saved = new Map<string, Uint8Array>();
  const storage = { async savePinnedDrawing(receipt: DrawingIntakeReceipt, bytes: Uint8Array) { saved.set(receipt.id, new Uint8Array(bytes)); } };
  const first = await intakeDrawing({ source, bytes: dxf(0) }, storage);
  const second = await intakeDrawing({ source: { ...source, revision: "02" }, bytes: dxf(50) }, storage);

  const model = new Log({ modelId: frame.modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  model.ok({ type: "create_level", levelId: frame.levelId, name: "Level 1", elevationMm: 330 });
  model.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: frame.levelId, size: { thicknessMm: 40 }, placement: { kind: "line", start: { x: 1050, y: 2400 }, end: { x: 1050, y: 2600 } } });
  const wall = coordinationElementInput(model.head, "main", asElementId("wall"));
  if (!wall) throw new Error("missing model wall");
  const setup: DrawingCoordinateSetup = {
    frame, sourceUnit: "mm", sourceOrigin: mm(10, 20, 1), modelOriginMm: mm(1100, 2200, 330), rotationDeg: 90,
    site: drawingSiteAlignment(siteOf(model.head), "Synthetic datum"), tolerance: { value: 1, unit: "mm" },
    controlPoints: [
      { id: "A", source: mm(10, 20, 1), expectedSharedMm: { eastWest: 1100, northSouth: 2200, elevation: 330 } },
      { id: "B", source: mm(1010, 20, 1), expectedSharedMm: { eastWest: 1100, northSouth: 3200, elevation: 330 } },
      { id: "C", source: mm(10, 120, 1), expectedSharedMm: { eastWest: 1000, northSouth: 2200, elevation: 330 } },
    ],
  };
  const old = { receipt: first, coordinates: acceptDrawingCoordinates(first, setup, "reviewer") };
  const next = { receipt: second, coordinates: acceptDrawingCoordinates(second, setup, "reviewer") };
  for (const command of planAlignedDrawingUnderlay(model.head, first, old.coordinates, "underlay-before")) model.ok(command);
  const original = model.head;
  const { review, coverage } = reviewAlignedDrawingRevisions(old, next, { gridMm: 0.001, targets: [{
    frame, role: "structural", elementId: wall.elementId, elementVersion: wall.elementVersion,
    envelope: { min: mm(1030, 2400, 330), max: mm(1070, 2600, 630) },
  }] });
  expect(saved.size).toBe(2);
  expect(model.head).toBe(original);
  expect(coverage.after.warnings).toEqual(expect.arrayContaining([expect.stringContaining("ARC"), expect.stringContaining("repeated DXF handles")]));
  expect(review.after.source.digest).toBe(second.source.digest);
  expect(review.after.coordinateSetupId).toBe(next.coordinates.id);
  expect(review.changes.find((row) => row.kind === "moved")).toMatchObject({ evidence: "stable_handle", translationMm: mm(-50, 0, 0), impacts: [{ ref: { elementId: "wall", elementVersion: wall.elementVersion }, reasons: ["intersects_after"] }] });
  expect(review.changes.find((row) => row.kind === "ambiguous")).toMatchObject({ evidence: "missing_identity" });

  const oldDrawing: CoordinationInput = { kind: "drawing", pin: review.before };
  const opening = trackCoordinationItem({ kind: "opening", id: "o1", title: "Coordinated sleeve", ownerId: "coordinator", discipline: "mechanical", location: { ...frame, atMm: mm(1050, 2500, 330) }, inputs: [wall, oldDrawing],
    opening: { mark: "O-01", host: wall, profile: { kind: "circle", diameterMm: 150 } } });
  const acceptedOpening = decideCoordinationItem(opening, { kind: "accepted", expectedBasisId: opening.basisId, expectedVersion: opening.version, decidedBy: "reviewer", decidedAt: "2026-12-04T00:00:00Z", note: "Accepted on drawing 01." }, [wall, oldDrawing]);
  expect(acceptedCoordinationOpenings([acceptedOpening], [wall, oldDrawing])).toHaveLength(1);

  const state = { current: review.before, history: [] };
  const request = { reviewId: review.id, decidedBy: "reviewer", decidedAt: "2026-12-04T00:00:00Z", note: "Review complete; replace the underlay." };
  const underlays = { previousId: "underlay-before", replacementId: "underlay-after" };
  expect(() => planAcceptedDrawingReplacement(original, state, review, { ...request, reviewId: "another" }, next, underlays)).toThrow("exact drawing review");
  expect(() => planAcceptedDrawingReplacement(original, state, review, request, old, underlays)).toThrow("exact receipt and coordinates");
  const changedWall = original.elements.wall!;
  expect(() => planAcceptedDrawingReplacement({ ...original, elements: { ...original.elements, wall: { ...changedWall, version: changedWall.version + 1 } } }, state, review, request, next, underlays)).toThrow("Impacted element wall changed");
  const plan = planAcceptedDrawingReplacement(original, state, review, request, next, underlays);
  expect(model.head).toBe(original);
  expect(state.current).toEqual(review.before);
  model.ok({ type: "batch_edits", commands: plan.commands });
  expect(Number(model.head.revision)).toBe(Number(original.revision) + 1);
  expect(model.head.elements["underlay-before"]).toMatchObject({ hidden: true, source: { ref: `${first.id}/${old.coordinates.id}` } });
  expect(model.head.elements["underlay-after"]).toMatchObject({ kind: "drawing_underlay", source: { ref: `${second.id}/${next.coordinates.id}` } });
  expect(model.head.elements.wall).toEqual(original.elements.wall);
  expect(plan.stateAfterApply.current).toEqual(review.after);
  expect(plan.stateAfterApply.history).toHaveLength(1);
  expect(acceptedCoordinationOpenings([acceptedOpening], [wall, { kind: "drawing", pin: plan.stateAfterApply.current }])).toEqual([]);

  const unread = await intakeDrawing({ source: { ...source, revision: "03" }, bytes: dxf(0, false) }, storage);
  expect(() => reviewAlignedDrawingRevisions(next, { receipt: unread, coordinates: acceptDrawingCoordinates(unread, setup, "reviewer") }, { gridMm: 0.001 })).toThrow("does not have supported linework");
});
