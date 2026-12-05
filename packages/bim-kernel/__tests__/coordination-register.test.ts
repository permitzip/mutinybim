/** @jest-environment node */
import { DEFAULT_SETTINGS, asElementId, asRevision, type ModelState, type Wall } from "../src";
import { acceptedCoordinationOpenings, coordinationElementInput, coordinationFindings, coordinationStanding, decideCoordinationItem, reopenCoordinationItem, trackCoordinationItem,
  type CoordinationAction, type CoordinationInput, type CoordinationItemDraft, type CoordinationRegisterItem } from "../src/coordination/coordination-register";

const frame = { modelId: "model", levelId: "L1" };
const location = { ...frame, atMm: { x: 1200, y: 4400, z: 2300 } };
const host = { modelId: "model", lineageId: "main", elementId: asElementId("wall") };
const wall: Wall = { id: host.elementId, kind: "wall", version: 3, authoredRev: {}, partition: { level: "L1", zone: "Z1", discipline: "architecture" }, start: { x: 0, y: 4400 }, end: { x: 8000, y: 4400 }, thickness: 200, height: 3000, wallType: "Synthetic" };
const model: ModelState = { modelId: "model", revision: asRevision(12), settings: DEFAULT_SETTINGS, connections: [], elements: { wall } };
function native(head = model) {
  const pinned = coordinationElementInput(head, "main", host.elementId);
  if (!pinned) throw new Error("working fixture missing a host");
  return pinned;
}
const drawing = (revision: string): CoordinationInput => ({ kind: "drawing", pin: { source: { key: "incoming", revision, digest: `sha256:fixture-${revision}` }, receiptId: `r-${revision}`, coordinateSetupId: `s-${revision}`, frame } });
const source = drawing("A");
const inputs = [native(), source];
function opening(id: string, mark = id, evidence: readonly CoordinationInput[] = inputs): CoordinationItemDraft & { kind: "opening" } {
  return { id, kind: "opening", title: `Opening ${mark}`, ownerId: "coordinator", discipline: "pipes", location, inputs: evidence, origin: { reviewId: "drawing-review", changeId: "drawing-change" }, opening: { mark, host, profile: { kind: "rectangle", widthMm: 400, heightMm: 300 } } };
}
const action = (item: CoordinationRegisterItem, note = "Reviewed the opening layout."): CoordinationAction => ({ expectedBasisId: item.basisId, expectedVersion: item.version, decidedBy: "reviewer", decidedAt: "2026-12-04T00:00:00Z", note });

describe("coordination register and common openings schedule", () => {
  it("keeps pinned evidence and decision history, and publishes only current accepted openings", () => {
    const planned = trackCoordinationItem(opening("o-2", "O-02"));
    const pending = trackCoordinationItem(opening("o-1", "O-01"));
    const rejected = decideCoordinationItem(pending, { ...action(pending), kind: "rejected" }, inputs);
    const accepted = decideCoordinationItem(planned, { ...action(planned), kind: "accepted" }, inputs);
    const other = trackCoordinationItem(opening("o-3", "O-03"));
    const finding = trackCoordinationItem({ kind: "finding", id: "investigate", title: "Check clearance", ownerId: "reviewer", discipline: "architecture", location, inputs });
    const acceptedFinding = decideCoordinationItem(finding, { ...action(finding), kind: "accepted" }, inputs);
    const rows = acceptedCoordinationOpenings([acceptedFinding, rejected, other, accepted], inputs);
    expect(rows).toEqual([{ id: "o-2", mark: "O-02", location, ownerId: "coordinator", discipline: "pipes", host,
      profile: { kind: "rectangle", widthMm: 400, heightMm: 300 }, basisId: planned.basisId, acceptedBy: "reviewer", acceptedAt: "2026-12-04T00:00:00Z", inputs: planned.basis.inputs }]);
    expect(accepted.decisions[0]?.basis).toEqual(planned.basis);
    expect(accepted.decisions[0]?.basis).not.toBe(planned.basis);
    expect(planned.decisions).toEqual([]);
    expect(coordinationFindings([rejected, other, accepted, acceptedFinding, finding], inputs, { lineageId: "main", revision: 12 })).toMatchObject([
      { id: "coordination.drawing:investigate", subjects: ["wall"], source: { kind: "coordination.drawing" } },
      { id: "coordination.drawing:o-3", subjects: ["wall"], source: { id: "drawing-change" } },
    ]);
  });

  it("stales on a changed relevant record, not another model revision, and reopens against an updated basis", () => {
    const proposed = trackCoordinationItem(opening("o-1"));
    const accepted = decideCoordinationItem(proposed, { ...action(proposed), kind: "accepted" }, inputs);
    const unrelated = [native({ ...model, revision: asRevision(13) }), source];
    expect(coordinationStanding(accepted, unrelated).status).toBe("accepted");
    const updated = [native({ ...model, revision: asRevision(14), elements: { wall: { ...wall, version: 4, thickness: 250 } } }), drawing("B")];
    expect(coordinationStanding(accepted, updated)).toMatchObject({ status: "stale", problems: [{ reason: "changed" }, { reason: "changed" }] });
    expect(acceptedCoordinationOpenings([accepted], updated)).toEqual([]);
    const stale = coordinationFindings([accepted], updated, { lineageId: "main", revision: 14 })[0];
    expect(stale?.words).toContain("pinned inputs changed");
    expect(stale?.source.version).not.toBe(coordinationFindings([proposed], inputs, { lineageId: "main", revision: 12 })[0]?.source.version);
    expect(() => decideCoordinationItem(proposed, { ...action(proposed), kind: "accepted" }, updated)).toThrow("pinned coordination input has changed");

    const draft = opening("o-1", "o-1", updated);
    const reopened = reopenCoordinationItem(accepted, { ...draft, opening: { ...draft.opening, profile: { kind: "circle", diameterMm: 250 } } }, action(accepted, "Rechecked against the new wall."), updated);
    expect(reopened.basisId).not.toBe(accepted.basisId);
    expect(reopened.decisions.map((d) => [d.kind, d.basis.kind === "opening" ? d.basis.opening.profile.kind : null])).toEqual([["accepted", "rectangle"], ["reopened", "circle"]]);
    expect(coordinationStanding(reopened, updated).status).toBe("open");
    expect(acceptedCoordinationOpenings([reopened], updated)).toEqual([]);
    expect(() => decideCoordinationItem(reopened, { ...action(accepted), kind: "accepted" }, updated)).toThrow("coordination item changed");
    const again = decideCoordinationItem(reopened, { ...action(reopened), kind: "accepted" }, updated);
    expect(acceptedCoordinationOpenings([again], updated)[0]).toMatchObject({ profile: { kind: "circle", diameterMm: 250 }, inputs: reopened.basis.inputs });
  });

  it("does not accept missing or ambiguous pins, incomplete openings or edited review records", () => {
    const proposed = trackCoordinationItem(opening("o-1"));
    expect(coordinationStanding(proposed, [source])).toMatchObject({ status: "stale", problems: [{ reason: "missing" }] });
    expect(coordinationStanding(proposed, [...inputs, source])).toMatchObject({ status: "stale", problems: [{ reason: "ambiguous" }] });
    expect(() => trackCoordinationItem(opening("o-1", "O-01", [source]))).toThrow("pinned host");
    const accepted = decideCoordinationItem(proposed, { ...action(proposed), kind: "accepted" }, inputs);
    expect(acceptedCoordinationOpenings([{ ...accepted, basis: { ...accepted.basis, title: "Edited" } }], inputs)).toEqual([]);
    expect(() => decideCoordinationItem(accepted, { ...action(accepted), kind: "rejected" }, inputs)).toThrow("already has a decision");
  });
});
