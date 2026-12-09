/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, elementValues, type Command, type ModelState } from "@permitzip/bim-kernel";
import { InMemoryBranchHost } from "../src";
import { InMemoryLineageCheckpointStore } from "../src/lineages/checkpoints";
import { attach, avery, expectAnswer, FT, jordan, settle } from "./support/b8-branch-host";

function wallCmd(elementId: string, start: { x: number; y: number }, end: { x: number; y: number }): Command {
  return {
    type: "create_element",
    elementId,
    kind: "wall",
    levelId: "lvl-1",
    placement: { kind: "line", start, end },
    size: { thicknessMm: 150, heightMm: 3000 },
  };
}

/**
 * Regression tests for branch `rebase_from_main`:
 * 1. Hard deletions (`removedIds`) made on a branch survive rebase onto a newer Main
 *    and survive subsequent branch reopen + second rebase without resurrecting.
 * 2. When a branch with multiple commits squashes onto a Main revision such that
 *    `newBranchHead < preRebaseObservedHead`, `SyncHub` re-anchors `observedHead`
 *    so existing and newly connecting readers receive `welcome` immediately instead
 *    of stalling with `unavailable` / read timeouts.
 */
describe("branch rebase preserves deletions and post-rebase reads", () => {
  it("preserves branch deletions across rebase, reopen, and subsequent client reads when head revision decreases", async () => {
    const initial: ModelState = {
      modelId: "rebase-del-test",
      revision: asRevision(0),
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    };
    const checkpoints = new InMemoryLineageCheckpointStore();
    const host = await InMemoryBranchHost.start(initial, {}, null, { checkpoints });

    const mainConn = attach(host.main.hub, avery, "main-1");
    await settle();

    // Seed level + two walls on Main before branching so we can delete one on the branch.
    mainConn.client.submit({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    await settle();
    mainConn.client.submit(wallCmd("w-main-1", { x: 0, y: 0 }, { x: 10 * FT, y: 0 }));
    await settle();
    mainConn.client.submit(wallCmd("w-main-2", { x: 0, y: 10 * FT }, { x: 10 * FT, y: 10 * FT }));
    await settle();

    const mainSeed = mainConn.client.view()!;
    const wallsBefore = elementValues(mainSeed.elements).filter((el) => el.kind === "wall");
    expect(wallsBefore.length).toBe(2);
    const wallToDelete = wallsBefore[0]!;
    const wallToKeep = wallsBefore[1]!;

    // Create branch at Main Rev 3.
    const created = expectAnswer(
      await mainConn.client.request({ type: "branch_create", name: "delete-and-squash" }),
      "branch_saved",
    );
    const branchModelId = created.branch.modelId;
    const branchServed = (await host.open(branchModelId))!;
    const branchConn = attach(branchServed.hub, jordan, "branch-1", { modelId: branchModelId });
    await settle();

    // Make 4 commits on the branch (Rev 4..7), including deleting wallToDelete and creating + deleting a temp wall.
    branchConn.client.submit({
      type: "delete_elements",
      ids: [wallToDelete.id],
      policy: "disconnect",
    });
    await settle();

    branchConn.client.submit(wallCmd("w-branch-temp", { x: 20 * FT, y: 0 }, { x: 30 * FT, y: 0 }));
    await settle();

    const afterTemp = branchConn.client.view()!;
    const tempWall = elementValues(afterTemp.elements).find(
      (el) => el.kind === "wall" && el.id !== wallToKeep.id && el.id !== wallToDelete.id,
    )!;
    expect(tempWall).toBeDefined();

    branchConn.client.submit({
      type: "delete_elements",
      ids: [tempWall.id],
      policy: "disconnect",
    });
    await settle();

    branchConn.client.submit(wallCmd("w-branch-keep", { x: 40 * FT, y: 0 }, { x: 50 * FT, y: 0 }));
    await settle();

    const branchBeforeRebase = branchConn.client.view()!;
    const keptBranchWall = elementValues(branchBeforeRebase.elements).find(
      (el) => el.kind === "wall" && el.id !== wallToKeep.id,
    )!;
    expect(branchBeforeRebase.revision).toBe(7);
    expect(branchBeforeRebase.elements[wallToDelete.id]).toBeUndefined();
    expect(branchBeforeRebase.elements[tempWall.id]).toBeUndefined();

    // Write a pre-rebase checkpoint so we also verify rebase clears stale checkpoints.
    expect(await host.checkpoint(branchModelId)).toBe(true);

    // Advance Main by 1 disjoint commit (Rev 4 < Branch Rev 7) so rebase squashes Branch Rev 7 -> Rev 5!
    mainConn.client.submit(wallCmd("w-main-3", { x: 0, y: 20 * FT }, { x: 10 * FT, y: 20 * FT }));
    await settle();
    const mainAfter = mainConn.client.view()!;
    const mainAddedWall = elementValues(mainAfter.elements).find(
      (el) => el.kind === "wall" && el.id !== wallToDelete.id && el.id !== wallToKeep.id,
    )!;
    expect(mainAfter.revision).toBe(4);

    // Rebase branch onto Main Rev 4 -> new branch head is Rev 5 (< pre-rebase observedHead 7!).
    const rebased = expectAnswer(
      await branchConn.client.request({ type: "branch_rebase" }),
      "branch_rebase_result",
    );
    await settle();

    expect(rebased.status).toBe("rebased");
    expect(rebased.baseRevision).toBe(4);
    expect(rebased.branchHead).toBe(5);

    // Existing client received fresh welcome with deletion preserved and Main's wall pulled in.
    const viewAfterRebase = branchConn.client.view()!;
    expect(viewAfterRebase.revision).toBe(5);
    expect(viewAfterRebase.elements[wallToDelete.id]).toBeUndefined();
    expect(viewAfterRebase.elements[tempWall.id]).toBeUndefined();
    expect(viewAfterRebase.elements[wallToKeep.id]).toBeDefined();
    expect(viewAfterRebase.elements[keptBranchWall.id]).toBeDefined();
    expect(viewAfterRebase.elements[mainAddedWall.id]).toBeDefined();

    // A brand-new reader joining the branch hub right after rebase must receive welcome immediately (no timeout / unavailable).
    const freshReader = attach(branchServed.hub, avery, "branch-reader-post-rebase", {
      modelId: branchModelId,
      canWrite: false,
    });
    await settle();

    const readerView = freshReader.client.view();
    expect(readerView).not.toBeNull();
    expect(readerView!.revision).toBe(5);
    expect(readerView!.elements[wallToDelete.id]).toBeUndefined();
    expect(readerView!.elements[tempWall.id]).toBeUndefined();
    expect(readerView!.elements[keptBranchWall.id]).toBeDefined();
    expect(readerView!.elements[mainAddedWall.id]).toBeDefined();

    // Reopen the branch (simulating server restart) and verify deleted elements do not resurrect.
    const reopened = (await host.reopen(branchModelId))!;
    const reopenedHead = await reopened.store.head();
    expect(reopenedHead.revision).toBe(5);
    expect(reopenedHead.elements[wallToDelete.id]).toBeUndefined();
    expect(reopenedHead.elements[tempWall.id]).toBeUndefined();
    expect(reopenedHead.elements[keptBranchWall.id]).toBeDefined();
    expect(reopenedHead.elements[mainAddedWall.id]).toBeDefined();

    // Advance Main once more and run a second rebase: deletions must remain intact.
    mainConn.client.submit(wallCmd("w-main-4", { x: 0, y: 30 * FT }, { x: 10 * FT, y: 30 * FT }));
    await settle();

    const reopenedConn = attach(reopened.hub, jordan, "branch-reopened", { modelId: branchModelId });
    await settle();
    const rebased2 = expectAnswer(
      await reopenedConn.client.request({ type: "branch_rebase" }),
      "branch_rebase_result",
    );
    await settle();

    expect(rebased2.status).toBe("rebased");
    expect(rebased2.baseRevision).toBe(5);
    const secondView = reopenedConn.client.view()!;
    expect(secondView.elements[wallToDelete.id]).toBeUndefined();
    expect(secondView.elements[tempWall.id]).toBeUndefined();
    expect(secondView.elements[keptBranchWall.id]).toBeDefined();
    expect(secondView.elements[mainAddedWall.id]).toBeDefined();

    mainConn.client.dispose();
    branchConn.client.dispose();
    freshReader.client.dispose();
    reopenedConn.client.dispose();
  });
});
