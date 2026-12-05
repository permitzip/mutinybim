import { pinApprovedSchedule, previewScheduleRebase } from "../src/schedules/engine";

const anchor = { id: "notice-to-proceed", date: "2026-01-01" };
const band = (id: string, start: number, endExclusive: number, phase = "implementation") => ({ id, label: id, phase, start, endExclusive });
const lane = (id: string, unit: "week" | "month", offset: number, bands: ReturnType<typeof band>[], parentId?: string) => ({ id, label: id, unit, offset, bands, ...(parentId ? { parentId } : {}) });
const monthly = lane("main", "month", 1, [band("prep", -1, 0, "pre_implementation"), band("build", 0, 1)]);
const weekly = lane("supplier", "week", -1, [band("handoff", -2, -1, "pre_implementation"), band("installation", 1, 3)], "main");
const grandchild = lane("delivery", "month", 0, [band("materials", 0, 1)], "supplier");

function snapshots(lanes = [grandchild, weekly, monthly]) {
  const approved = { id: "project", revision: "r1", status: "approved", anchor, lanes: [{ ...monthly, offset: 0 }] };
  const proposed = { id: "project", revision: "r2", status: "proposed", anchor, basedOn: pinApprovedSchedule(approved), lanes };
  return { approved, proposed };
}

test("pins independent snapshots and projects nested weekly and monthly axes without moving preparatory periods", () => {
  const input = snapshots();
  const pristine = JSON.stringify(input);
  const result = previewScheduleRebase({ ...input, targetAnchor: "2026-03-01" });
  expect(result.status).toBe("preview_only");
  expect(result.approved.pin).toEqual(input.proposed.basedOn);
  expect(result.proposed.pin).not.toEqual(result.approved.pin);
  expect(result.approved.lanes).toMatchObject([{ id: "main", origin: "2026-01-01", bands: [
    { id: "prep", window: { start: "2025-12-01", endExclusive: "2026-01-01" } },
    { id: "build", window: { start: "2026-01-01", endExclusive: "2026-02-01" } },
  ] }]);
  expect(result.proposed.lanes).toMatchObject([
    { id: "delivery", parentId: "supplier", unit: "month", origin: "2026-01-25", rebasedOrigin: "2026-03-25", bands: [
      { effect: "shifted_implementation", before: { start: "2026-01-25", endExclusive: "2026-02-25" }, after: { start: "2026-03-25", endExclusive: "2026-04-25" } },
    ] },
    { id: "supplier", parentId: "main", unit: "week", offset: -1, origin: "2026-01-25", rebasedOrigin: "2026-03-25", bands: [
      { effect: "preserved_pre_implementation", before: { start: "2026-01-11", endExclusive: "2026-01-18" }, after: { start: "2026-01-11", endExclusive: "2026-01-18" } },
      { effect: "shifted_implementation", before: { start: "2026-02-01", endExclusive: "2026-02-15" }, after: { start: "2026-04-01", endExclusive: "2026-04-15" } },
    ] },
    { id: "main", unit: "month", offset: 1, origin: "2026-02-01", rebasedOrigin: "2026-04-01", bands: [
      { effect: "preserved_pre_implementation", before: { start: "2026-01-01", endExclusive: "2026-02-01" }, after: { start: "2026-01-01", endExclusive: "2026-02-01" } },
      { effect: "shifted_implementation", before: { start: "2026-02-01", endExclusive: "2026-03-01" }, after: { start: "2026-04-01", endExclusive: "2026-05-01" } },
    ] },
  ]);
  expect(JSON.stringify(input)).toBe(pristine);
  expect(previewScheduleRebase({ ...input, targetAnchor: "2026-03-01" })).toEqual(result);
});

test("never clamps to a different month day or guesses a date for a child of an unresolved origin", () => {
  const result = previewScheduleRebase({ ...snapshots(), targetAnchor: "2026-01-31" });
  expect(result.status).toBe("review_required");
  expect(result.proposed.lanes[1]).toMatchObject({ rebasedOrigin: null, bands: [
    { after: { start: "2026-01-11" }, effect: "preserved_pre_implementation" },
    { after: { kind: "unresolved", reason: "lane_anchor_outside_calendar" }, effect: "unresolved" },
  ] });
  const direct = lane("month-end", "month", 0, [band("work", 0, 1)]);
  const monthEnd = previewScheduleRebase({ ...snapshots([direct]), targetAnchor: "2026-01-31" });
  expect(monthEnd.proposed.lanes[0]).toMatchObject({ rebasedOrigin: "2026-01-31", bands: [{ after: { kind: "unresolved", reason: "end_outside_calendar" } }] });
  const leap = previewScheduleRebase({ ...snapshots([direct]), targetAnchor: "2024-01-29" });
  expect(leap.proposed.lanes[0]!.bands[0]!.after).toEqual({ kind: "dated", start: "2024-01-29", endExclusive: "2024-02-29" });
});

test("keeps prep fixed and identifies it when a shifted implementation would overlap it", () => {
  const snapshot = snapshots([lane("implementation", "week", 0, [band("review", -2, 0, "pre_implementation"), band("work", 0, 2)])]);
  const result = previewScheduleRebase({ ...snapshot, targetAnchor: "2025-12-25" });
  expect(result.status).toBe("review_required");
  expect(result.proposed.lanes[0]!.bands).toMatchObject([
    { effect: "preserved_pre_implementation", after: { start: "2025-12-18", endExclusive: "2026-01-01" } },
    { effect: "shifted_implementation", overlappingPreparationId: "review", after: { start: "2025-12-25", endExclusive: "2026-01-08" } },
  ]);
  const unchanged = previewScheduleRebase({ ...snapshot, targetAnchor: "2026-01-01" });
  expect(unchanged.status).toBe("preview_only");
  expect(unchanged.proposed.lanes[0]!.bands[1]).toMatchObject({ effect: "unchanged_implementation" });
  expect(unchanged.proposed.lanes[0]!.bands[1]!.overlappingPreparationId).toBeUndefined();
});

test("rejects stale approved content, ambiguous authority pairs and inferred-actual input", () => {
  const s = snapshots();
  const targetAnchor = "2026-03-01";
  expect(() => previewScheduleRebase({ ...s, approved: { ...s.approved, lanes: [{ ...monthly, offset: 2 }] }, targetAnchor })).toThrow("exact approved baseline");
  expect(() => previewScheduleRebase({ ...s, proposed: { ...s.proposed, anchor: { ...anchor, id: "some-other-event" } }, targetAnchor })).toThrow("same anchor");
  expect(() => previewScheduleRebase({ ...s, proposed: { ...s.proposed, revision: s.approved.revision }, targetAnchor })).toThrow("distinct revisions");
  expect(() => previewScheduleRebase({ ...s, proposed: { ...s.proposed, inferredActualFinish: "2026-01-02" }, targetAnchor })).toThrow("inferredActualFinish");
  expect(() => previewScheduleRebase({ ...s, targetAnchor: "2026-02-30" })).toThrow("real calendar date");
});

test("rejects parent cycles or missing parents and disallows repeated lane/interval identities", () => {
  const project = snapshots().approved;
  expect(() => pinApprovedSchedule({ ...project, lanes: [{ ...weekly, parentId: "main" }, { ...monthly, parentId: "supplier" }] })).toThrow("nesting cycle");
  expect(() => pinApprovedSchedule({ ...project, lanes: [weekly] })).toThrow("missing parent");
  expect(() => pinApprovedSchedule({ ...project, lanes: [monthly, monthly] })).toThrow("repeats lane");
  expect(() => pinApprovedSchedule({ ...project, lanes: [{ ...monthly, bands: [monthly.bands[0], monthly.bands[0]] }] })).toThrow("repeats an interval ID");
  expect(pinApprovedSchedule({ revision: project.revision, anchor: project.anchor, lanes: project.lanes, status: project.status, id: project.id })).toEqual(pinApprovedSchedule(project));
});
