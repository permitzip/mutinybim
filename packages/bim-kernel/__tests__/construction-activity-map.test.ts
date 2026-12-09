import { canonicalJson, executeCommand, takeoffTotals, type ModelState } from "../src";
import { mapConstructionActivities } from "../src/schedules/engine";
import { commit, FT, threeOffices } from "./q7-fixtures";

const activities = [
  { id: "build", label: "Install partitions", kind: "work", locator: { kind: "cells", sheet: "Plan", range: "B7:F7" } },
  { id: "verify", label: "Check partitions", kind: "work", locator: { kind: "cells", sheet: "Plan", range: "B8:F8" } },
  { id: "payment", label: "Release a payment", kind: "payment", locator: { kind: "page", page: 2, section: "Milestones" } },
  { id: "shop", label: "Order materials", kind: "procurement", locator: { kind: "record", key: "order-1" } },
];
const link = (activityId: string, stageId: string, key: string, measures = ["qto.length"]) => ({ activityId, stageId, locator: { kind: "record", key }, purpose: "quantity_basis", measures });
const links = [link("build", "stage-east", "map-1"), link("build", "stage-west", "map-2"), link("verify", "stage-east", "map-3"),
  { activityId: "shop", stageId: "stage-west", locator: { kind: "record", key: "map-4" }, purpose: "context" }];
const request = {
  activitySource: { id: "programme", revision: "schedule-3", digest: `sha256:${"a".repeat(64)}` },
  mappingSource: { id: "planning-register", revision: "map-7", digest: `sha256:${"b".repeat(64)}` }, activities, links,
};

function staged(): ModelState {
  let model = threeOffices();
  model = commit(model, { type: "add_construction_stage", stageId: "stage-east", name: "East wing", plannedStart: "2027-01-04", plannedFinish: "2027-03-26" });
  model = commit(model, { type: "add_construction_stage", stageId: "stage-west", name: "West wing" });
  model = commit(model, { type: "set_construction_stage", stageId: "stage-east", elementIds: ["W-11", "W-12", "W-13"] });
  return commit(model, { type: "set_construction_stage", stageId: "stage-west", elementIds: ["W-14", "W-15"] });
}

test("maps actual staged takeoff quantities many-to-many with one native line per stage and exact cited receipts", () => {
  const model = staged();
  const before = canonicalJson(model);
  const report = mapConstructionActivities(model, request);
  expect(report).toMatchObject({ status: "review_only", plannedOnly: true, model: { modelId: model.modelId, revision: model.revision, scope: "full", basis: "model_revision" },
    sources: { activities: request.activitySource, links: request.mappingSource, mappingDigest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/) } });
  const east = report.stages.find((s) => s.stageId === "stage-east");
  const west = report.stages.find((s) => s.stageId === "stage-west");
  if (east?.status !== "found" || west?.status !== "found") throw new Error("Synthetic native stages not found");
  const first = east.quantities.find((q) => q.measure === "qto.length");
  expect(east).toMatchObject({ recordVersion: model.elements["stage-east"]!.version, recordDigest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
    visibleMemberCount: 3, plannedStart: "2027-01-04", plannedFinish: "2027-03-26" });
  expect(first).toMatchObject({ amount: { kind: "length", unit: "m" }, elementCount: 3 });
  expect(first?.amount.value).toBeCloseTo((45 * FT) / 1000, 6);
  const right = takeoffTotals(model.elements).find((q) => q.stageId === "stage-east" && q.measure.key === "qto.length");
  expect(first?.key).toBe(right?.key);
  expect(first?.amount.value).toBe(right?.value);
  expect(east.quantities.every((q) => q.measure === "qto.length")).toBe(true);
  expect(report.activities[0]!.links).toMatchObject([
    { stageId: "stage-east", quantityStatus: "measured", quantityRefs: [first?.key], locator: { kind: "record", key: "map-1" } },
    { stageId: "stage-west", quantityStatus: "measured", quantityRefs: [west.quantities.find((q) => q.measure === "qto.length")?.key] },
  ]);
  expect(report.activities[1]!.links[0]).toMatchObject({ stageId: "stage-east", quantityRefs: [first?.key] });
  expect(report.stages).toHaveLength(2);
  expect(canonicalJson(model)).toBe(before);
  expect(mapConstructionActivities(model, request)).toEqual(report);
});

test("retains non-geometric payment and procurement and never counts a context link as quantity", () => {
  const model = staged();
  const report = mapConstructionActivities(model, request);
  expect(report.activities[2]).toMatchObject({ id: "payment", kind: "payment", coverage: "without_geometry", links: [], locator: { kind: "page", page: 2 } });
  expect(report.activities[3]).toMatchObject({ id: "shop", kind: "procurement", coverage: "linked", links: [{ stageId: "stage-west", quantityStatus: "context_only", quantityRefs: [] }] });
  const withoutStage = mapConstructionActivities(model, { ...request, links: links.slice(0, -1) });
  expect(withoutStage.activities[3]).toMatchObject({ id: "shop", kind: "procurement", coverage: "without_geometry", links: [] });
  expect(report.activities[2]).not.toHaveProperty("actual");
});

test("cites the same real quantities at different milestones without duplicating quantities or implying completion", () => {
  const model = staged();
  const milestones = [
    { id: "handover", label: "Witness east and west handover", kind: "milestone", locator: { kind: "page", page: 9, section: "Handover" } },
    { id: "factory", label: "Factory milestone", kind: "milestone", locator: { kind: "record", key: "factory-date" } },
  ];
  const declared = [
    { ...links[0], attribution: "primary" }, { ...links[1], attribution: "primary" }, { ...links[2], attribution: "reference" }, links[3],
    { ...link("handover", "stage-east", "handover-east"), attribution: "reference" },
    { ...link("handover", "stage-west", "handover-west"), attribution: "reference" },
    { ...link("factory", "stage-west", "factory-context"), purpose: "context", measures: undefined },
  ];
  const report = mapConstructionActivities(model, { ...request, activities: [...activities, ...milestones], links: declared });
  const native = report.stages.flatMap((stage) => stage.status === "found" ? stage.quantities : []);
  const east = native.find((row) => row.key === report.activities[0]!.links[0]!.quantityRefs[0]);
  const west = native.find((row) => row.key === report.activities[0]!.links[1]!.quantityRefs[0]);
  expect(east?.amount.value).toBeCloseTo((45 * FT) / 1000, 6);
  expect(native).toHaveLength(2);
  expect(report).toMatchObject({ status: "review_only", plannedOnly: true });
  expect(report.quantityAttributions).toEqual([
    { quantityRef: east?.key, stageId: "stage-east", status: "attributed", primaryActivityId: "build", uses: [
      { activityId: "build", attribution: "primary", locator: { kind: "record", key: "map-1" } },
      { activityId: "handover", attribution: "reference", locator: { kind: "record", key: "handover-east" } },
      { activityId: "verify", attribution: "reference", locator: { kind: "record", key: "map-3" } },
    ] },
    { quantityRef: west?.key, stageId: "stage-west", status: "attributed", primaryActivityId: "build", uses: [
      { activityId: "build", attribution: "primary", locator: { kind: "record", key: "map-2" } },
      { activityId: "handover", attribution: "reference", locator: { kind: "record", key: "handover-west" } },
    ] },
  ]);
  expect(report.activities.slice(-2)).toMatchObject([
    { kind: "milestone", geometry: "non_geometric", links: [{ quantityRefs: [east?.key] }, { quantityRefs: [west?.key] }] },
    { kind: "milestone", geometry: "non_geometric", links: [{ quantityRefs: [] }] },
  ]);
  expect(report.activities[3]).toMatchObject({ kind: "procurement", geometry: "non_geometric" });
  expect(report.activities[4]).not.toHaveProperty("actual");
  expect(report.quantityAttributions[0]).not.toHaveProperty("amount");
  expect(() => mapConstructionActivities(model, { ...request, activities: [...activities, ...milestones],
    links: [...declared, { ...link("factory", "stage-east", "bad-factory"), attribution: "primary" }] })).toThrow("cannot be its primary work attribution");
});

test("flags duplicate primary claims, preserves legacy unspecified use, and withholds the index when the slice is incomplete", () => {
  const model = staged();
  const legacy = mapConstructionActivities(model, request);
  expect(legacy.quantityAttributions.every((row) => row.status === "undeclared" && !row.primaryActivityId)).toBe(true);
  const mixed = mapConstructionActivities(model, { ...request, links: [{ ...links[0], attribution: "primary" }, ...links.slice(1)] });
  expect(mixed).toMatchObject({ status: "review_required" });
  expect(mixed.quantityAttributions.find((row) => row.stageId === "stage-east")).toMatchObject({ status: "partially_declared" });
  const explicit = [{ ...links[0], attribution: "primary" }, links[1], { ...links[2], attribution: "primary" }, links[3]];
  const conflict = mapConstructionActivities(model, { ...request, links: explicit });
  const disputed = conflict.quantityAttributions.find((row) => row.stageId === "stage-east");
  expect(conflict).toMatchObject({ status: "review_required" });
  expect(disputed).toMatchObject({ status: "conflicting_primary" });
  expect(disputed).not.toHaveProperty("primaryActivityId");
  expect(mapConstructionActivities(model, { ...request, links: explicit },
    { scope: "limited_slice", basis: "model_revision" }).quantityAttributions).toEqual([]);
});
test("withholds quantities on partial slices even when the stage and a measured member are visible", () => {
  const model = staged();
  const partial = { ...model, elements: { "stage-east": model.elements["stage-east"]!, "W-11": model.elements["W-11"]! } };
  const report = mapConstructionActivities(partial, request, { scope: "limited_slice", basis: "model_revision" });
  expect(report.status).toBe("review_required");
  expect(report.stages).toMatchObject([{ stageId: "stage-east", status: "found", visibleMemberCount: 1, quantities: [] }, { stageId: "stage-west", status: "stage_not_in_slice" }]);
  expect(report.activities[0]!.links).toMatchObject([
    { quantityStatus: "withheld_incomplete_slice", quantityRefs: [], missingMeasures: [] },
    { quantityStatus: "stage_unavailable", quantityRefs: [] },
  ]);
});

test("keeps missing stage/quantity evidence explicit rather than assigning a zero quantity or completed work", () => {
  const model = staged();
  const report = mapConstructionActivities(model, { ...request, links: [
    link("build", "stage-east", "partial-m", ["qto.length", "qto.unknown"]),
    link("build", "stage-missing", "missing-stage"), link("verify", "stage-west", "no-m", ["qto.unknown"]),
  ] });
  expect(report.status).toBe("review_required");
  expect(report.stages).toContainEqual({ stageId: "stage-missing", status: "stage_not_in_model" });
  expect(report.activities[0]!.links).toMatchObject([
    { quantityStatus: "some_measures_unavailable", missingMeasures: ["qto.unknown"] },
    { quantityStatus: "stage_unavailable", quantityRefs: [] },
  ]);
  expect(report.activities[1]!.links[0]).toMatchObject({ quantityStatus: "unmeasured", quantityRefs: [], missingMeasures: ["qto.unknown"] });
});

test("pins the source mapping and refuses stale model pins, duplicate links and unrecognized progress claims", () => {
  const model = staged();
  const expectedModel = { modelId: model.modelId, revision: Number(model.revision) };
  const before = mapConstructionActivities(model, { ...request, expectedModel });
  const updated = mapConstructionActivities(model, { ...request, expectedModel, links: [link("build", "stage-east", "map-changed"), ...links.slice(1)] });
  expect(updated.sources.mappingDigest).not.toBe(before.sources.mappingDigest);
  const edited = commit(model, { type: "edit_construction_stage", stageId: "stage-east", name: "East wing revised" });
  expect(() => mapConstructionActivities(edited, { ...request, expectedModel })).toThrow("different committed model revision");
  expect(() => mapConstructionActivities(model, { ...request, expectedModel }, { scope: "full", basis: "working_preview" })).toThrow("different committed model revision");
  expect(() => mapConstructionActivities(model, { ...request, links: [links[0], links[0]] })).toThrow("repeats its link");
  expect(() => mapConstructionActivities(model, { ...request, links: [link("bad-act", "stage-east", "bad")] })).toThrow("cited activity source does not contain");
  expect(() => mapConstructionActivities(model, { ...request, activities: [{ ...activities[0], inferredCompleted: true }, ...activities.slice(1)] })).toThrow("inferredCompleted");
});

test("optionally links construction stages to a design phaseId, validates existence, and supports unlinking", () => {
  const base = threeOffices();
  const withPhase = commit(base, { type: "create_phase", phaseId: "phase-2", name: "Phase 2 Expansion", after: "phase-new" });
  const bad = executeCommand(withPhase, { type: "add_construction_stage", stageId: "st-bad", name: "Bad", phaseId: "phase-missing" });
  expect(bad.ok).toBe(false);
  const linked = commit(withPhase, { type: "add_construction_stage", stageId: "st-p2", name: "Phase 2 Shell", phaseId: "phase-2" });
  expect(linked.elements["st-p2"]).toMatchObject({ kind: "construction_stage", stage: { phaseId: "phase-2" } });
  const unlinked = commit(linked, { type: "edit_construction_stage", stageId: "st-p2", phaseId: null });
  expect(unlinked.elements["st-p2"]).toMatchObject({ kind: "construction_stage" });
  expect((unlinked.elements["st-p2"] as { stage?: { phaseId?: string } }).stage?.phaseId).toBeUndefined();
});
