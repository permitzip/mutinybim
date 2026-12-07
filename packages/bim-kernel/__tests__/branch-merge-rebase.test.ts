import {
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  buildHistoryGraph,
  executeCommand,
  rebaseCommands,
  resolveThreeWayMerge,
  threeWayMerge,
  withUpgradePolicy,
  type BimElement,
  type BranchRef,
  type Command,
  type ElementId,
  type ModelState,
} from "../src/index";

function emptyModel(id: string): ModelState {
  return {
    id,
    revision: asRevision(1),
    settings: DEFAULT_SETTINGS,
    elements: {},
    connections: [],
  } as unknown as ModelState;
}

function makePart(id: string, values: Record<string, unknown>, mark = id): BimElement {
  return {
    id: asElementId(id),
    kind: "part",
    typeId: "t-equip",
    discipline: "discipline_a",
    mark,
    values,
    version: 1,
  } as unknown as BimElement;
}

describe("field-level threeWayMerge, resolveThreeWayMerge & rebaseCommands", () => {
  test("auto-merges disjoint field edits on the same element without false conflict", () => {
    const id = asElementId("equip-1");
    const base = makePart("equip-1", { serves: "Zone A", chw_loop: "Loop 1", cfm: 300 });
    const main = makePart("equip-1", { serves: "Zone A (2N Primary)", chw_loop: "Loop 1", cfm: 300 });
    const branch = makePart("equip-1", { serves: "Zone A", chw_loop: "Loop 1 (Verified)", cfm: 300 });
    const at = (el: BimElement) => (k: ElementId) => (k === id ? el : null);

    const out = threeWayMerge(at(base), at(main), at(branch), [id], [id]);
    expect(out.conflicts).toHaveLength(0);
    expect(out.autoMerged).toEqual([id]);
    expect(out.writes).toHaveLength(1);
    const mergedVals = (out.writes[0]?.record as unknown as { values: Record<string, unknown> }).values;
    expect(mergedVals.serves).toBe("Zone A (2N Primary)");
    expect(mergedVals.chw_loop).toBe("Loop 1 (Verified)");
    expect(mergedVals.cfm).toBe(300);
  });

  test("reports structured per-field conflicts and lets an agent resolve them deterministically", () => {
    const id = asElementId("equip-1");
    const base = makePart("equip-1", { serves: "Zone A", cfm: 300 });
    const main = makePart("equip-1", { serves: "Zone A (Main)", cfm: 400 });
    const branch = makePart("equip-1", { serves: "Zone A (Branch)", cfm: 425 });
    const at = (el: BimElement) => (k: ElementId) => (k === id ? el : null);

    const initial = threeWayMerge(at(base), at(main), at(branch), [id], [id]);
    expect(initial.conflicts).toHaveLength(1);
    expect(initial.conflicts[0]?.kind).toBe("both_modified");
    expect(initial.conflicts[0]?.fields).toEqual(
      expect.arrayContaining([
        { path: "values.serves", base: "Zone A", ours: "Zone A (Main)", theirs: "Zone A (Branch)" },
        { path: "values.cfm", base: 300, ours: 400, theirs: 425 },
      ]),
    );

    const resolved = resolveThreeWayMerge(at(base), at(main), at(branch), [id], [id], [
      { elementId: id, field: "values.serves", choose: "theirs" },
      { elementId: id, field: "values.cfm", choose: "custom", value: 450 },
    ]);
    expect(resolved.conflicts).toHaveLength(0);
    expect(resolved.writes).toHaveLength(1);
    const vals = (resolved.writes[0]?.record as unknown as { values: Record<string, unknown> }).values;
    expect(vals.serves).toBe("Zone A (Branch)");
    expect(vals.cfm).toBe(450);
  });

  test("rebaseCommands preserves originalDiff on governance conflict and rebases cleanly with overrideDeterminationIds", () => {
    let base: ModelState = emptyModel("rebase-test");
    const run = (m: ModelState, cmd: Command): ModelState => {
      const r = withUpgradePolicy(() => true, () => executeCommand(m, cmd));
      if (!r.ok) throw new Error(r.error.message);
      return r.model;
    };
    base = run(base, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    base = run(base, { type: "create_sheet", sheetId: "sheet-1", number: "G-001", title: "General Notes", size: "ARCH_D" } as unknown as Command);
    base = run(base, { type: "set_strict_provenance", enabled: true });
    base = run(base, {
      type: "create_text_note",
      itemId: "note-1",
      ownerId: "sheet-1",
      at: { x: 10, y: 10 },
      width: 100,
      paragraphs: [{ runs: [{ text: "Line 1 original." }] }],
    });

    const head = run(base, {
      type: "record_determination",
      determinationId: "det-head-lock",
      subject: { kind: "element", id: "note-1" },
      key: "review_lock",
      title: "Locked Review Note",
      value: "Approved",
      reasoning: "Reviewed",
      publicNote: "Locked by reviewer",
      decidedBy: "Reviewer",
      confidence: "high",
    });

    const proposalCmds: Command[] = [
      {
        type: "edit_text_note",
        itemId: "note-1",
        expectedContent: "0000000000000000",
        replace: [{ old: "original", new: "updated" }],
      } as Command,
    ];

    const blocked = withUpgradePolicy(() => true, () => rebaseCommands(base, head, proposalCmds));
    expect(blocked.status).toBe("conflict");
    expect(blocked.conflicts).toHaveLength(1);
    expect(blocked.allBlockingDeterminationIds).toContain("det-head-lock");
    expect(blocked.canAutoRebaseWithOverrides).toBe(true);

    const rebased = withUpgradePolicy(() => true, () =>
      rebaseCommands(base, head, proposalCmds, { overrideDeterminationIds: ["det-head-lock"] }),
    );
    expect(rebased.status).toBe("rebased");
    expect(rebased.conflicts).toHaveLength(0);
    expect(rebased.rebasedDiff?.changedIds).toContain("note-1");
  });

  test("buildHistoryGraph computes deterministic swimlanes, fork edges, ahead/behind counts and saved version tags", () => {
    const branches: BranchRef[] = [
      {
        branchId: "br-mep",
        modelId: "showcase~br-mep",
        baseModelId: "showcase",
        baseRevision: 1919,
        name: "MEP option: 2N CRAH study",
        createdBy: "firm:mep-eor",
        createdAt: "2026-12-06T12:00:00.000Z",
        state: "open",
      },
      {
        branchId: "br-gc",
        modelId: "showcase~br-gc",
        baseModelId: "showcase",
        baseRevision: 1919,
        name: "GC busway coordination",
        createdBy: "firm:gc",
        createdAt: "2026-12-06T12:05:00.000Z",
        state: "open",
      },
    ];
    const graph = buildHistoryGraph({
      mainModelId: "showcase",
      mainHead: 1920,
      mainCommits: [
        {
          revision: 1920,
          lineageId: "main",
          actorName: "Reviewer",
          actorKind: "human",
          committedAt: "2026-12-06T12:15:00.000Z",
          summary: "Approved CRAH-1B standby unit",
          commandType: "batch_edits",
          elementCount: 3,
          changedIds: ["dc-crah-1", "dc-crah-1b"],
          rebased: false,
        },
      ],
      branches,
      branchCommits: {
        "br-mep": [
          {
            revision: 1920,
            lineageId: "br-mep",
            actorName: "firm:mep-eor",
            actorKind: "human",
            committedAt: "2026-12-06T12:01:00.000Z",
            summary: "Updated dc-crah-1 (serves)",
            commandType: "set_parameters",
            elementCount: 1,
            changedIds: ["dc-crah-1"],
            rebased: false,
          },
          {
            revision: 1921,
            lineageId: "br-mep",
            actorName: "firm:mep-eor",
            actorKind: "human",
            committedAt: "2026-12-06T12:02:00.000Z",
            summary: "Placed CRAH-1S",
            commandType: "place_part",
            elementCount: 1,
            changedIds: ["dc-crah-2n-opt"],
            rebased: false,
          },
        ],
        "br-gc": [],
      },
      versions: [
        {
          versionId: "v-dd",
          modelId: "showcase",
          revision: 1919,
          name: "DD Coordination Freeze",
          savedBy: "Project Lead",
          savedAt: "2026-12-06T11:59:00.000Z",
        },
      ],
    });
    expect(graph.lanes.map((l) => l.lineageId)).toEqual(["main", "br-mep", "br-gc"]);
    const mepLane = graph.lanes.find((l) => l.lineageId === "br-mep");
    expect(mepLane?.aheadCount).toBe(2);
    expect(mepLane?.behindCount).toBe(1);
    const forkEdges = graph.edges.filter((e) => e.kind === "fork");
    expect(forkEdges).toHaveLength(2);
    const baseNode = graph.nodes.find((n) => n.id === "main@1919");
    expect(baseNode?.tags.map((t) => t.name)).toEqual(["DD Coordination Freeze"]);
    expect(baseNode?.isForkPoint).toBe(true);
  });
});
