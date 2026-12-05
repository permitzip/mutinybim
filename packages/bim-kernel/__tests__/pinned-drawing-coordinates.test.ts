/** @jest-environment node */
import { createHash } from "node:crypto";
import { DEFAULT_SETTINGS, asRevision, siteOf } from "../src";
import { acceptDrawingCoordinates, drawingSiteAlignment, normalizeDrawingFeatures, planAlignedDrawingUnderlay, restoreDrawingCoordinates, reviewDrawingCoordinates, type DrawingCoordinateSetup } from "../src/coordination/coordinate-setup";
import { drawingBytesMatch, drawingReceiptMatches, intakeDrawing, type DrawingIntakeReceipt, type DrawingSourceInput, type PinnedDrawingReferenceArtifact } from "../src/coordination/drawing-intake";
import { sourceToModel } from "../src/spaces/space-geometry";
import { Log } from "./a13a-fixtures";

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const sha = (bytes: Uint8Array) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const src: DrawingSourceInput = { key: "structural/S101", revision: "01", name: "Framing sketch", discipline: "structural", status: "current", format: "dxf" };

function dxf() {
  return text([
    0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 4, 0, "ENDSEC",
    0, "SECTION", 2, "TABLES", 0, "TABLE", 2, "LAYER", 0, "LAYER", 2, "EMPTY", 0, "ENDTAB", 0, "ENDSEC",
    0, "SECTION", 2, "BLOCKS", 0, "BLOCK", 2, "SURVEY", 70, 4, 1, "links\\survey.dxf", 0, "ENDBLK",
    0, "BLOCK", 2, "DETAIL", 70, 8, 1, "links/detail.dxf", 0, "ENDBLK", 0, "ENDSEC",
    0, "SECTION", 2, "ENTITIES",
    0, "LINE", 5, "a8", 8, "FRAMING", 10, 10, 20, 20, 30, 1, 11, 1010, 21, 20, 31, 1,
    0, "LWPOLYLINE", 5, "A9", 8, "OUTLINE", 90, 3, 70, 1, 10, 0, 20, 0, 10, 200, 20, 0, 10, 200, 20, 200,
    0, "LINE", 5, "a9", 8, "FRAMING", 10, 100, 20, 50, 11, 180, 21, 75,
    0, "INSERT", 5, "AB", 8, "XREF", 2, "SURVEY", 10, 0, 20, 0,
    0, "ENDSEC", 0, "EOF", "",
  ].join("\r\n"));
}

/** Durable-in-shape fixture: receipt is serialized, binary is copied separately. */
function store() {
  const rows = new Map<string, { receiptJson: string; bytes: Uint8Array; references: readonly PinnedDrawingReferenceArtifact[] }>();
  return { rows, async savePinnedDrawing(receipt: DrawingIntakeReceipt, bytes: Uint8Array, refs: readonly PinnedDrawingReferenceArtifact[]) {
    rows.set(receipt.id, { receiptJson: JSON.stringify(receipt), bytes: new Uint8Array(bytes), references: refs.map((r) => ({ ...r, original: new Uint8Array(r.original) })) });
  } };
}

test("pins exact original DXF bytes and stable entity handles with visible unresolved references", async () => {
  const bytes = dxf(), storage = store(), survey = text("Supplied synthetic reference bytes");
  const input = { source: src, bytes, references: [{ path: "links/survey.dxf", bytes: survey }] };
  const received = await intakeDrawing(input, storage);
  const again = await intakeDrawing(input, storage);
  expect(received).toEqual(again);
  expect(storage.rows).toHaveProperty("size", 1);
  const saved = storage.rows.get(received.id)!;
  expect(saved.bytes).toEqual(bytes);
  expect(saved.references).toEqual([{ path: "links/survey.dxf", digest: sha(survey), original: survey }]);
  expect(JSON.parse(saved.receiptJson)).toEqual(received);
  expect(drawingReceiptMatches(JSON.parse(saved.receiptJson))).toBe(true);
  expect(drawingBytesMatch(received, saved.bytes)).toBe(true);
  expect(drawingBytesMatch(received, bytes.slice(0, -1))).toBe(false);
  expect(received.source).toMatchObject({ ...src, units: "mm", digest: sha(bytes), byteLength: bytes.byteLength, ref: received.id });
  expect(received.layers).toEqual(["EMPTY", "FRAMING", "OUTLINE", "XREF"]);
  expect(received.references.map(({ name, state, digest }) => [name, state, digest])).toEqual([["DETAIL", "missing", null], ["SURVEY", "pinned", sha(survey)]]);
  expect(received.warnings).toEqual(expect.arrayContaining([expect.stringContaining("DETAIL"), expect.stringContaining("repeated DXF handles"), expect.stringContaining("INSERT")]));
  expect(received.features.map((f) => [f.localKey, f.handle, f.kind, f.closed])).toEqual([["handle:A8", "A8", "line", false], ["entity:2", undefined, "polyline", true], ["entity:3", undefined, "line", false]]);
  expect(new Set(received.features.map((f) => f.id)).size).toBe(3);
  const later = await intakeDrawing({ ...input, source: { ...src, revision: "02" } }, storage);
  expect(later.source.digest).toBe(received.source.digest);
  expect(later.id).not.toBe(received.id);
  expect(later.features.map((f) => f.localKey)).toEqual(received.features.map((f) => f.localKey));
  expect(later.features[0]?.id).not.toBe(received.features[0]?.id);
});

test("PDF receipt pins the selected page and exposes explicitly unavailable vectors without inventing features", async () => {
  const bytes = text("%PDF-1.4\n% synthetic signature fixture for the host port\n%%EOF\n"), storage = store();
  const input = { source: { ...src, format: "pdf" as const }, page: 2, bytes };
  const pinned = await intakeDrawing(input, storage);
  expect(pinned.source).toMatchObject({ page: 2, units: "pdf-point", digest: sha(bytes) });
  expect(pinned).toMatchObject({ geometry: "not_read", features: [] });
  const readPdfPage = jest.fn(async () => [[1, 2, 3, 4]] as const);
  const withVectors = await intakeDrawing({ ...input, readPdfPage }, storage);
  expect(readPdfPage).toHaveBeenCalledWith(bytes, 2);
  expect(withVectors).toMatchObject({ geometry: "linework", features: [{ localKey: "pdf:2:1", layer: null, points: [{ x: 1, y: 2, z: 0 }, { x: 3, y: 4, z: 0 }] }] });
  expect(withVectors.id).not.toBe(pinned.id);
  await expect(intakeDrawing({ ...input, bytes: text("not a PDF") }, storage)).rejects.toThrow("not a supported PDF");
  await expect(intakeDrawing({ source: src, bytes: text("0\nEOF\n") }, storage)).rejects.toThrow("incomplete");
});

test("accepted coordinates survive JSON restore and drive the existing committed underlay", async () => {
  const receipt = await intakeDrawing({ source: src, bytes: dxf() }, store());
  const model = new Log({ modelId: "cad-study", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  model.ok({ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 330 });
  model.ok({ type: "set_project_origin", mode: "relocate_project", shared: { eastWest: 100000, northSouth: 500000, elevation: 1500 } });
  model.ok({ type: "set_true_north", angleDeg: 90 });
  const setup: DrawingCoordinateSetup = {
    frame: { modelId: model.head.modelId, levelId: "L2" }, sourceUnit: "mm", sourceOrigin: { x: 10, y: 20, z: 1 },
    modelOriginMm: { x: 1100, y: 2200, z: 330 }, rotationDeg: 90, site: drawingSiteAlignment(siteOf(model.head), "Project datum A"), tolerance: { value: 0.1, unit: "cm" },
    controlPoints: [
      { id: "A", source: { x: 10, y: 20, z: 1 }, expectedSharedMm: { eastWest: 97800, northSouth: 501100, elevation: 1830 } },
      { id: "B", source: { x: 1010, y: 20, z: 1 }, expectedSharedMm: { eastWest: 96800, northSouth: 501100, elevation: 1830 } },
      { id: "C", source: { x: 10, y: 30, z: 3 }, expectedSharedMm: { eastWest: 97800, northSouth: 501090, elevation: 1832 } },
    ],
  };
  expect(reviewDrawingCoordinates(receipt, setup)).toMatchObject({ ok: true, toleranceMm: 1, controls: [{ distanceMm: 0 }, { distanceMm: 0 }, { distanceMm: 0 }] });
  expect(() => restoreDrawingCoordinates(receipt, { setup, status: "staged" })).toThrow("Accept the alignment");
  const off = { ...setup, modelOriginMm: { ...setup.modelOriginMm, z: 335 } };
  expect(reviewDrawingCoordinates(receipt, off)).toMatchObject({ ok: false, controls: [{ verticalMm: 5 }, { verticalMm: 5 }, { verticalMm: 5 }] });
  expect(() => acceptDrawingCoordinates(receipt, off, "reviewer")).toThrow("A, B, C");
  const accepted = acceptDrawingCoordinates(receipt, setup, "reviewer");
  const restored = restoreDrawingCoordinates(receipt, JSON.parse(JSON.stringify(accepted)));
  expect(restored).toEqual(accepted);
  const normalized = normalizeDrawingFeatures(receipt, restored);
  expect(normalized).toMatchObject({ receiptId: receipt.id, coordinateSetupId: accepted.id, frame: setup.frame });
  expect(normalized.features[0]).toMatchObject({ id: receipt.features[0]?.id, handle: "A8", points: [{ x: 1100, y: 2200, z: 330 }, { x: 1100, y: 3200, z: 330 }] });
  const next = await intakeDrawing({ source: { ...src, revision: "02" }, bytes: dxf() }, store());
  expect(() => restoreDrawingCoordinates(next, restored)).toThrow("exact drawing revision");
  const commands = planAlignedDrawingUnderlay(model.head, receipt, restored, "underlay-S101");
  for (const command of commands) model.ok(command);
  const saved = JSON.parse(JSON.stringify(model.head.elements["underlay-S101"]));
  expect(saved).toMatchObject({ kind: "drawing_underlay", levelId: "L2", source: { ref: `${receipt.id}/${accepted.id}` } });
  expect(sourceToModel(saved.calibration, { x: 1010, y: 20 })).toEqual({ x: 1100, y: 3200 });
  expect(model.refused({ type: "calibrate_underlay", underlayId: "underlay-S101", calibration: { method: "stated_scale", scale: "1:20" } })).toContain("Review a new alignment");
  expect(model.refused({ type: "edit_underlay", underlayId: "underlay-S101", modelAt: { x: 4000, y: 5000 }, locked: false })).toContain("Review a new alignment");
  expect(model.refused({ type: "edit_underlay", underlayId: "underlay-S101", rotationDeg: 15 })).toContain("Review a new alignment");
  model.ok({ type: "edit_underlay", underlayId: "underlay-S101", hidden: true, opacityPct: 35, locked: true });
  expect(model.head.elements["underlay-S101"]).toMatchObject({ hidden: true, opacityPct: 35, locked: true, calibration: saved.calibration, source: saved.source });
  model.ok({ type: "set_true_north", angleDeg: 0 });
  expect(() => planAlignedDrawingUnderlay(model.head, receipt, restored, "new-underlay")).toThrow("shared site frame changed");
});
