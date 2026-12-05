/** @jest-environment node */
import { asElementId } from "../src/types";
import { acceptDrawingReplacement, reviewDrawingRevision, type DrawingImpactTarget, type DrawingRevisionForReview, type DrawingReviewFeature } from "../src/coordination/drawing-diff";

const frame = { modelId: "model", levelId: "level-1" };
const mm = (x: number, y: number, z = 0) => ({ x, y, z });
const feature = (id: string, points: DrawingReviewFeature["points"], handle?: string, layer = "plan"): DrawingReviewFeature => ({
  id, localKey: `local-${id}`, points, handle, layer, kind: "line", closed: false,
});
const revision = (rev: string, features: readonly DrawingReviewFeature[]): DrawingRevisionForReview => ({
  source: { key: "incoming-plan", revision: rev, digest: `sha256:fixture-${rev}` }, receiptId: `receipt-${rev}`, coordinateSetupId: `setup-${rev}`, frame, features,
});
const simple = { gridMm: 0.001 };

describe("pinned drawing revision review", () => {
  it("classifies stable handles, preserves exact receipts and is independent of input order", () => {
    const first = revision("A", [
      feature("move-old", [mm(0, 0), mm(100, 0)], "a"),
      feature("resize-old", [mm(0, 50), mm(100, 50)], "B"),
      feature("removed", [mm(0, 100), mm(100, 100)], "C"),
      feature("layer-old", [mm(0, 150), mm(100, 150)], "D"),
      { ...feature("loop-old", [mm(0, 200), mm(100, 200), mm(100, 250), mm(0, 250), mm(0, 200)], "E"), kind: "polyline", closed: true },
    ]);
    const second = revision("B", [
      feature("move-new", [mm(110, 30, 2), mm(10, 30, 2)], "A"),
      feature("resize-new", [mm(0, 50), mm(140, 50)], "B"),
      feature("layer-new", [mm(0, 150), mm(100, 150)], "D", "another"),
      feature("added", [mm(0, 300), mm(100, 300)], "F"),
      { ...feature("loop-new", [mm(100, 250), mm(100, 200), mm(0, 200), mm(0, 250)], "E"), kind: "polyline", closed: true },
    ]);
    const review = reviewDrawingRevision(first, second, simple);
    expect(review).toEqual(reviewDrawingRevision({ ...first, features: [...first.features].reverse() }, { ...second, features: [...second.features].reverse() }, simple));
    expect(review).toMatchObject({ before: { source: first.source, receiptId: "receipt-A", coordinateSetupId: "setup-A" }, after: { source: second.source, receiptId: "receipt-B", coordinateSetupId: "setup-B" }, unchanged: 1 });
    const changes = Object.fromEntries(review.changes.map((c) => [c.kind, c]));
    expect(Object.keys(changes).sort()).toEqual(["added", "geometry_changed", "layer_changed", "moved", "removed"]);
    expect(changes.moved).toMatchObject({ before: [{ featureId: "move-old", handle: "A" }], after: [{ featureId: "move-new", handle: "A" }], evidence: "stable_handle", translationMm: mm(10, 30, 2) });
    expect(changes.geometry_changed).toMatchObject({ before: [{ featureId: "resize-old" }], after: [{ featureId: "resize-new" }] });
  });

  it("does not infer identities from parser order, duplicate handles or unavailable shape", () => {
    const first = revision("A", [feature("first", [mm(0, 0), mm(100, 0)]), feature("two", [mm(0, 50), mm(10, 50)]),
      feature("dupe-a", [mm(0, 0), mm(100, 0)], "FACE"), feature("dupe-b", [mm(0, 50), mm(10, 50)], "face"), feature("shape-a", [mm(1, 0), mm(2, 0)], "XX")]);
    const second = revision("B", [feature("different-ordinal", [mm(100, 0), mm(0, 0)]), feature("two", [mm(0, 60), mm(10, 60)]),
      feature("dupe-next", [mm(0, 0), mm(100, 0)], "FACE"), { ...feature("shape-b", [], "XX"), kind: "unavailable" }]);
    const review = reviewDrawingRevision(first, second, simple);
    expect(review.unchanged).toBe(1);
    expect(review.changes.map(({ kind, evidence }) => [kind, evidence]).sort()).toEqual([
      ["ambiguous", "duplicate_handle"], ["ambiguous", "missing_identity"], ["ambiguous", "unavailable_geometry"],
    ]);
    expect(review.changes.find((row) => row.evidence === "missing_identity")?.before[0]?.receiptId).toBe("receipt-A");
  });

  it("distinguishes actual envelope intersections from bounding-box false hits and keeps pinned dependencies", () => {
    const first = revision("A", [feature("old", [mm(0, 0), mm(100, 100)], "A")]);
    const second = revision("B", [feature("new", [mm(0, 10), mm(100, 110)], "A")]);
    const target = (id: string, min: ReturnType<typeof mm>, max: ReturnType<typeof mm>, extras: Partial<DrawingImpactTarget> = {}): DrawingImpactTarget => ({ frame, elementId: asElementId(id), elementVersion: 3, role: "structural", envelope: { min, max }, ...extras });
    const targets = [
      target("wrong-floor", mm(40, 39, -1), mm(50, 41, 1), { frame: { ...frame, levelId: "L2" } }),
      target("box-only", mm(0, 85, -1), mm(5, 95, 1)),
      target("above", mm(40, 40, 1), mm(42, 42, 3)),
      target("both", mm(40, 40, -1), mm(44, 54, 1)),
      target("before", mm(40, 40, -1), mm(42, 42, 1)),
      target("after", mm(40, 50, -1), mm(42, 52, 1), { role: "installation" }),
      target("linked", mm(500, 300), mm(550, 350), { role: "installation", drawingInputs: [{ receiptId: "receipt-A", featureId: "old", localKey: "local-old" }] }),
      target("unrelated-receipt", mm(500, 300), mm(550, 350), { drawingInputs: [{ receiptId: "receipt-Z", featureId: "old", localKey: "local-old" }] }),
    ];
    const review = reviewDrawingRevision(first, second, { ...simple, targets });
    expect(review.changes[0]?.impacts.map(({ ref, reasons }) => [ref.elementId, ref.elementVersion, reasons])).toEqual([
      ["after", 3, ["intersects_after"]], ["before", 3, ["intersects_before"]], ["both", 3, ["intersects_before", "intersects_after"]], ["linked", 3, ["pinned_input"]],
    ]);
  });

  it("accepts only the exact pending replacement against the current pointer and retains its review", () => {
    const first = revision("A", []);
    const review = reviewDrawingRevision(first, revision("B", [feature("new", [mm(0, 0), mm(2, 0)], "C")]), simple);
    const state = { current: review.before, history: [] };
    const decision = { reviewId: review.id, decidedBy: "reviewer", decidedAt: "2026-12-04T00:00:00Z", note: "Reviewed the new level plan." };
    expect(() => acceptDrawingReplacement(state, { ...review, unchanged: 99 }, decision)).toThrow("exact drawing review");
    expect(() => acceptDrawingReplacement(state, review, { ...decision, note: "" })).toThrow("when and why");
    const accepted = acceptDrawingReplacement(state, review, decision);
    expect(accepted.current).toEqual(review.after);
    expect(accepted.history).toEqual([{ decision, review }]);
    expect(accepted.history[0]?.review).not.toBe(review);
    expect(state.current).toEqual(review.before);
    expect(state.history).toEqual([]);
    expect(() => acceptDrawingReplacement(accepted, review, decision)).toThrow("drawing changed");
    expect(() => reviewDrawingRevision(first, { ...revision("B", []), frame: { ...frame, levelId: "different-level" } }, simple)).toThrow("one model and level");
    expect(() => reviewDrawingRevision(first, revision("A", []), simple)).toThrow("distinct source revisions");
  });
});
