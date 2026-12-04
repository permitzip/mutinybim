import { freezeQuantityHandoff, measureReferencePoints, quantityHandoff, referenceMeasurementStatus, takeoffTotals, type Command, type DrawingUnderlay } from "../src";
import { commit, threeOffices, tryCommit } from "./q7-fixtures";

const digest = `sha256:${"a".repeat(64)}`;
const updated = `sha256:${"b".repeat(64)}`;
const underlayId = "ref-takeoff";
const measurementId = "r1";
const source = { format: "pdf", provider: "demo", ref: "floor-plan", page: 1, name: "Synthetic floor plan", sourceDigest: digest } as const;
const pageSize = { x: 40, y: 30 };
const calibration = { method: "two_points", a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, distanceMm: 1000 } as const;

const record = (points = [{ x: 0, y: 0 }, { x: 30, y: 0 }]): Command => ({
  type: "record_reference_measurement", underlayId, measurementId, label: "Reference pipe", expectedDigest: digest, expectedMmPerUnit: 100, kind: "length", pageSize, points,
});
const accept = (observedDigest = digest): Command => ({
  type: "review_reference_measurement", underlayId, measurementId, review: "accepted", observedDigest, note: "Compared with the dimension on page one.",
});

function calibrated() {
  const m = threeOffices();
  const level = Object.values(m.elements).find((e) => e.kind === "level")!;
  return commit(commit(m, { type: "place_underlay", underlayId, levelId: level.id, source }), { type: "calibrate_underlay", underlayId, calibration, expectedDigest: digest });
}

describe("quantity handoff", () => {
  it("measures counts, polylines, and simple areas, rejecting duplicate, crossed, touching and out-of-page traces", () => {
    const a = { x: 0, y: 0 }, b = { x: 10, y: 0 }, c = { x: 10, y: 20 }, d = { x: 0, y: 20 };
    expect(measureReferencePoints("count", [a, b], pageSize, 100)).toEqual({ kind: "count", value: 2 });
    expect(measureReferencePoints("length", [a, b, c], pageSize, 100)).toEqual({ kind: "length", value: 3 });
    expect(measureReferencePoints("area", [a, b, c, d], pageSize, 100)).toEqual({ kind: "area", value: 2 });
    expect(measureReferencePoints("area", [a, c, b, d], pageSize, 100)).toMatch(/crosses/);
    expect(measureReferencePoints("area", [a, b, c, { x: 5, y: 0 }, d], pageSize, 100)).toMatch(/touches/);
    expect(measureReferencePoints("count", [a, a], pageSize, 100)).toMatch(/once/);
    expect(measureReferencePoints("length", [a, { x: 42, y: 0 }], pageSize, 100)).toMatch(/on the calibrated page/);
  });

  it("keeps a reviewed measurement separate from model takeoff and marks it stale on source or scale changes", () => {
    const original = calibrated();
    const pending = commit(original, record());
    const wrongFile = tryCommit(pending, accept(updated));
    expect(wrongFile.ok).toBe(false);
    const accepted = commit(pending, accept());
    expect(takeoffTotals(accepted.elements)).toEqual(takeoffTotals(original.elements));
    const u = accepted.elements[underlayId] as DrawingUnderlay;
    const row = u.referenceMeasurements![0]!;
    expect(referenceMeasurementStatus(u, row)).toBe("unverified");
    expect(referenceMeasurementStatus(u, row, digest)).toBe("accepted");
    const moved = commit(accepted, { type: "edit_underlay", underlayId, rotationDeg: 90 });
    expect(referenceMeasurementStatus(moved.elements[underlayId] as DrawingUnderlay, row, digest)).toBe("accepted");
    const rescaled = commit(accepted, { type: "calibrate_underlay", underlayId, calibration: { ...calibration, distanceMm: 1200 } });
    expect(referenceMeasurementStatus(rescaled.elements[underlayId] as DrawingUnderlay, row, digest)).toBe("stale");
    const replaced = commit(accepted, { type: "replace_reference_pdf", underlayId, source: { ...source, sourceDigest: updated } });
    expect(replaced.elements[underlayId]).toMatchObject({ referenceMeasurements: [row] });
    expect(referenceMeasurementStatus(replaced.elements[underlayId] as DrawingUnderlay, row, updated)).toBe("stale");
    expect(tryCommit(replaced, record()).ok).toBe(false);
  });

  it("freezes an allowlisted snapshot, distinguishes uncovered and pending scope, and reconciles compatible quantities", () => {
    const original = calibrated();
    const native = quantityHandoff(original).modelQuantities.find((r) => r.measure === "qto.length")!;
    const matching = commit(original, { ...record(), points: [{ x: 0, y: 0 }, { x: 30, y: 0 }], pageSize: { x: 10000, y: 30 } });
    const reference = { underlayId, measurementId };
    const scope = [
      { label: "Missing work" },
      { label: "Pending reference", reference },
      { label: "Compare evidence", reference, modelKey: native.key, tolerance: Math.abs(native.value - 3) + 1e-8 },
      { label: "Read a removed row", modelKey: "not-in-the-model" },
    ];
    expect(quantityHandoff(original).scopeDeclared).toBe(false);
    const drafts = quantityHandoff(matching, { scope });
    expect(drafts.scope.map((r) => r.status)).toEqual(["uncovered", "pending", "pending", "uncovered"]);
    const accepted = commit(matching, accept());
    const report = quantityHandoff(accepted, { scope, observedDigests: new Map([[underlayId, digest]]) });
    expect(report.scope.map((r) => r.status)).toEqual(["uncovered", "covered", "reconciled", "uncovered"]);
    expect(quantityHandoff(accepted, { scope: [{ ...scope[2]!, tolerance: 0 }], observedDigests: new Map([[underlayId, digest]]) }).scope[0]?.status).toBe("different");
    expect(report.modelQuantities.find((r) => r.key === native.key)?.contributors).toEqual(native.contributors);
    const frozen = freezeQuantityHandoff(report);
    expect(JSON.parse(frozen)).toEqual(report);
    expect(frozen).not.toMatch(/"(priceBook|rate|privateNote|cost|settings)"/);
    const revised = commit(accepted, { type: "replace_reference_pdf", underlayId, source: { ...source, sourceDigest: updated } });
    expect(quantityHandoff(revised, { scope }).scope[2]?.status).toBe("stale");
    expect(freezeQuantityHandoff(report)).toBe(frozen);
  });

  it("refuses a new evidence field on an older peer", () => {
    const r = tryCommit(calibrated(), record(), () => false);
    expect(r.ok ? "" : r.message).toMatch(/does not store reference measurements/);
  });
});
