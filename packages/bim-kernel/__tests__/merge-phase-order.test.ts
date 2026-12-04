/** @jest-environment node */
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { executeCommand, organizationOf, phaseCreatedOf, type Command, type ModelState } from "../src";
import { threeWayMerge } from "../src/branches/merge";

const merge = { type: "merge_branch_part", branchModelId: "phase-study~b1", discipline: "mechanical", label: "Merge mechanical" } as const;
const demolish: Command = { type: "demolish_elements", phaseId: "late", ids: ["seg-trunk"] };

function decide(head: ModelState, command: Command) {
  const result = executeCommand(head, command);
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

function phases() {
  const a = decide(createDemoModel("phase-study"), { type: "create_phase", phaseId: "inspection", name: "Inspection", after: "phase-new" });
  return decide(a.model, { type: "create_phase", phaseId: "late", name: "Demolition", after: "inspection" }).model;
}

function histories(moveAfter: string | null) {
  const base = phases();
  const moved = decide(base, { type: "update_phase", phaseId: "late", after: moveAfter });
  const demolished = decide(base, demolish);
  return { base, moved, demolished };
}

function land(base: ModelState, main: ReturnType<typeof decide>, branch: ReturnType<typeof decide>) {
  const read = (model: ModelState) => (id: string) => model.elements[id] ?? null;
  const input = threeWayMerge(read(base), read(main.model), read(branch.model), branch.changedIds, main.changedIds);
  expect(input.conflicts).toEqual([]);
  expect(input.writes).toHaveLength(1);
  return executeCommand(main.model, merge, { mergeLanding: { writes: input.writes, add: input.addConnections, remove: input.removeConnections } });
}

describe("phase order during merge landing", () => {
  it.each([true, false])("refuses the invalid combined phase sequence (reorder on Main: %s)", (reorderOnMain) => {
    const { base, moved, demolished } = histories(null);
    const [main, branch] = reorderOnMain ? [moved, demolished] : [demolished, moved];
    const before = JSON.stringify(main.model);

    expect(land(base, main, branch)).toMatchObject({
      ok: false,
      error: { code: "invalid_value", elementIds: ["seg-trunk"], message: expect.stringMatching(/can't be demolished in "Demolition".*created in "New construction".*comes later/) },
    });
    expect(JSON.stringify(main.model)).toBe(before);
  });

  it.each([true, false])("lands a neighboring reorder that keeps demolition after creation (reorder on Main: %s)", (reorderOnMain) => {
    const { base, moved, demolished } = histories("phase-new");
    const [main, branch] = reorderOnMain ? [moved, demolished] : [demolished, moved];

    const landed = land(base, main, branch);
    if (!landed.ok) throw new Error(landed.error.message);
    const org = organizationOf(landed.model);
    const trunk = landed.model.elements["seg-trunk"];
    expect(trunk).toMatchObject({ phaseDemolished: "late" });
    if (!trunk) throw new Error("expected a trunk");
    expect(org.phases.map(({ id }) => id)).toEqual(["phase-existing", "phase-new", "late", "inspection"]);
    expect(phaseCreatedOf(org, trunk)).toBe("phase-new");
  });

  it("does not block an unrelated new phase on a model with a saved invalid pair", () => {
    const { moved, demolished } = histories(null);
    const savedTrunk = demolished.model.elements["seg-trunk"];
    if (!savedTrunk) throw new Error("expected a saved trunk");
    const saved = { ...moved.model, elements: { ...moved.model.elements, [savedTrunk.id]: savedTrunk } };
    const branch = decide(saved, { type: "create_phase", phaseId: "closeout", name: "Closeout", after: "inspection" });
    const input = branch.changedIds.map((id) => ({ elementId: id, record: branch.model.elements[id] ?? null }));

    const landed = executeCommand(saved, merge, { mergeLanding: { writes: input, add: [], remove: [] } });
    if (!landed.ok) throw new Error(landed.error.message);
    const org = organizationOf(landed.model);
    expect(org.phases.map(({ id }) => id)).toEqual(["late", "phase-existing", "phase-new", "inspection", "closeout"]);
    expect(landed.model.elements[savedTrunk.id]).toMatchObject({ phaseDemolished: "late" });
  });
});
