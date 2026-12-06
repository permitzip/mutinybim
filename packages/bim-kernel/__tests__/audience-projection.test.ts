import {
  audienceWithheld,
  independentFork,
  mayCarryPrivateNotes,
  privateNoteFieldReplacer,
  projectModelForAudience,
} from "../src";
import { createShowcaseDemoModel } from "../../bim-first-party/src/seed";

/**
 * One audience projection for shares, wire frames, issued snapshots, exports
 * and forks. The Showcase Campus already carries party-scoped notes from two
 * firms (MEP engineer of record and general contractor) on several record kinds.
 */
describe("audience projection (kernel)", () => {
  const model = createShowcaseDemoModel("audience-projection-test");
  const text = (m: unknown) => JSON.stringify(m);

  test("an outside audience gets no private notes on any record kind, and nothing else changes", () => {
    expect(mayCarryPrivateNotes(text(model))).toBe(true);
    const outside = projectModelForAudience(model);
    expect(mayCarryPrivateNotes(text(outside))).toBe(false);
    expect(outside.revision).toBe(model.revision);
    expect(Object.keys(outside.elements).sort()).toEqual(Object.keys(model.elements).sort());
    // Geometry and public notes are untouched.
    const slab = Object.values(model.elements).find((el) => el.kind === "slab")!;
    expect(outside.elements[slab.id]).toBe(slab);
    expect(text(outside)).toContain("publicNote");
  });

  test("a named firm keeps only its own notes; the host override keeps everything", () => {
    const gc = text(projectModelForAudience(model, { readerPartyId: "firm:gc" }));
    expect(gc).toContain("firm:gc");
    expect(gc).not.toContain("firm:mep-eor");
    const eor = text(projectModelForAudience(model, { readerPartyId: "firm:mep-eor" }));
    expect(eor).toContain("firm:mep-eor");
    expect(eor).not.toContain("firm:gc\"");
    expect(projectModelForAudience(model, { readerPartyId: "*" })).toBe(model);
  });

  test("withheld counts match the projection and never carry text", () => {
    const outside = audienceWithheld(model);
    const gc = audienceWithheld(model, { readerPartyId: "firm:gc" });
    expect(outside.records).toBeGreaterThan(0);
    expect(outside.notes).toBeGreaterThanOrEqual(outside.records);
    expect(gc.notes).toBeLessThan(outside.notes);
    expect(audienceWithheld(model, { readerPartyId: "*" })).toEqual({ records: 0, notes: 0 });
    expect(Object.keys(outside).sort()).toEqual(["notes", "records"]);
  });

  test("an independent fork starts at revision 0 with no history and no private notes", () => {
    const fork = independentFork(model, "fork-of-showcase");
    expect(fork.modelId).toBe("fork-of-showcase");
    expect(fork.revision).toBe(0);
    expect(Object.keys(fork.elements).length).toBe(Object.keys(model.elements).length);
    expect(Object.values(fork.elements).every((el) => el.version === 0 && Object.keys(el.authoredRev ?? {}).length === 0)).toBe(true);
    expect(mayCarryPrivateNotes(text(fork))).toBe(false);
  });

  test("the serialized replacer applies the same rule at any depth (wire frames, changesets)", () => {
    const frame = text({ type: "state", model: { elements: model.elements } });
    const outside = JSON.stringify(JSON.parse(frame), privateNoteFieldReplacer());
    expect(mayCarryPrivateNotes(outside)).toBe(false);
    const gc = JSON.stringify(JSON.parse(frame), privateNoteFieldReplacer({ readerPartyId: "firm:gc" }));
    expect(gc).toContain("firm:gc");
    expect(gc).not.toContain("firm:mep-eor");
    expect(gc).not.toContain("\"privateNote\":");
  });
});
