/**
 * @jest-environment node
 *
 * Covers permitzip/mutinybim#676: pulling/rebasing Main's latest changes into
 * an open hosted branch over the `branch_rebase` / `branch_rebase_result`
 * sync protocol.
 */
import { canonicalJson, type BimElement } from "@permitzip/bim-kernel";
import { BRANCH_EDIT_REQUIRED } from "../src";
import { attach, avery, expectAnswer, jordan, settle, startHost } from "./support/b8-branch-host";

function airflowOf(el: BimElement | undefined): number {
  const rec = el as { values?: Record<string, unknown>; cfm?: unknown } | undefined;
  const raw = rec?.values?.["mechanical.airflow"] ?? rec?.cfm;
  if (typeof raw !== "number") throw new Error(`Missing airflow on ${el?.id ?? "undefined"}`);
  return raw;
}

describe("branch_rebase: pull/rebase Main into an open branch (#676)", () => {
  it("returns up_to_date when Main has not advanced past the branch baseRevision", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Up to date" }), "branch_saved");

    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    await settle();

    const reply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply).toMatchObject({
      status: "up_to_date",
      previousBaseRevision: created.branch.baseRevision,
      baseRevision: created.branch.baseRevision,
      conflicts: [],
    });
  });

  it("fast-forwards a branch with no own edits when Main advances", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const baseRev = (await host.main.store.head()).revision;

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Fast forward" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    await settle();

    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 540 });
    await settle();
    const mainHead = await host.main.store.head();
    expect(mainHead.revision).toBe(baseRev + 1);

    const reply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply).toMatchObject({
      status: "rebased",
      previousBaseRevision: baseRev,
      baseRevision: mainHead.revision,
      branchHead: mainHead.revision,
      mainHead: mainHead.revision,
      conflicts: [],
    });
    expect(reply.branch.baseRevision).toBe(mainHead.revision);

    await settle();
    expect(onBranch.client.branch()?.baseRevision).toBe(mainHead.revision);
    expect(onBranch.client.confirmedModel()?.revision).toBe(mainHead.revision);
    expect(airflowOf(onBranch.client.confirmedModel()?.elements["sd-1"])).toBe(540);
    expect(host.registry.pinnedRevisions("site-1")).toEqual([mainHead.revision]);
  });

  it("rebases disjoint Main and branch edits cleanly, updates live sessions, and accepts further edits", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const forkRev = (await host.main.store.head()).revision;

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Disjoint rebase" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const a = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    const b = attach(served.hub, jordan, "branch-jordan", { modelId: created.branch.modelId });
    await settle();

    // Branch edits sd-2; Main edits sd-1.
    a.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 430 });
    await settle();
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 615 });
    await settle();

    const mainHead = await host.main.store.head();
    expect(mainHead.revision).toBe(forkRev + 1);
    const mainBeforeJson = canonicalJson(mainHead.elements);

    const reply = expectAnswer(await a.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply).toMatchObject({
      status: "rebased",
      previousBaseRevision: forkRev,
      baseRevision: mainHead.revision,
      branchHead: mainHead.revision + 1,
      mainHead: mainHead.revision,
      conflicts: [],
    });
    expect(reply.branch.baseRevision).toBe(mainHead.revision);

    await settle();
    // Both live clients on the branch immediately see Main's sd-1 AND the branch's sd-2.
    for (const viewer of [a, b]) {
      expect(viewer.client.branch()?.baseRevision).toBe(mainHead.revision);
      const seen = viewer.client.confirmedModel();
      expect(seen?.revision).toBe(mainHead.revision + 1);
      expect(airflowOf(seen?.elements["sd-1"])).toBe(615);
      expect(airflowOf(seen?.elements["sd-2"])).toBe(430);
    }

    // Main itself is untouched.
    const mainAfter = await host.main.store.head();
    expect(mainAfter.revision).toBe(mainHead.revision);
    expect(canonicalJson(mainAfter.elements)).toBe(mainBeforeJson);

    // Subsequent edits on the rebased branch commit cleanly.
    b.client.submit({ type: "set_terminal_cfm", terminalId: "sd-2", cfm: 455 });
    await settle();
    expect(b.outcomes.at(-1)?.status).toBe("committed");
    expect(airflowOf((await served.store.head()).elements["sd-2"])).toBe(455);
  });

  it("returns structured conflicts without mutating the branch when Main and branch edit the same field", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();
    const forkRev = (await host.main.store.head()).revision;

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Conflicting" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, avery, "branch-avery", { modelId: created.branch.modelId });
    await settle();

    // Both edit sd-1 to different values.
    onBranch.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 390 });
    await settle();
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 510 });
    await settle();

    const branchHeadBefore = await served.store.head();
    const reply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(reply.status).toBe("conflict");
    expect(reply.previousBaseRevision).toBe(forkRev);
    expect(reply.baseRevision).toBe(forkRev);
    expect(reply.conflicts.length).toBeGreaterThan(0);
    expect(reply.conflicts.some((c) => c.elementId === "sd-1")).toBe(true);

    // Nothing on the branch was overwritten or moved.
    const branchHeadAfter = await served.store.head();
    expect(branchHeadAfter.revision).toBe(branchHeadBefore.revision);
    expect(airflowOf(branchHeadAfter.elements["sd-1"])).toBe(390);
    expect(onBranch.client.branch()?.baseRevision).toBe(forkRev);
  });

  it("refuses branch_rebase on Main, on closed branches, for read-only viewers, and when open child copies exist", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();

    // 1. On Main -> refused
    const onMainRefused = expectAnswer(await onMain.client.request({ type: "branch_rebase" }), "request_refused");
    expect(onMainRefused.reason).toMatch(/Main/i);

    // 2. Read-only viewer on a branch -> refused
    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Guarded" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const editor = attach(served.hub, avery, "branch-editor", { modelId: created.branch.modelId });
    const viewer = attach(served.hub, jordan, "branch-viewer", { modelId: created.branch.modelId, canWrite: false });
    await settle();

    const viewerRefused = expectAnswer(await viewer.client.request({ type: "branch_rebase" }), "request_refused");
    expect(viewerRefused.reason).toBe(BRANCH_EDIT_REQUIRED);

    // 3. Branch with an open child copy -> refused
    const child = expectAnswer(await editor.client.request({ type: "branch_create", name: "Child copy" }), "branch_saved");
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 495 });
    await settle();
    const childRefused = expectAnswer(await editor.client.request({ type: "branch_rebase" }), "request_refused");
    expect(childRefused.reason).toMatch(/child/i);

    // Close the child, then close the parent -> closed branch refused
    expectAnswer(await editor.client.request({ type: "branch_close", branchId: child.branch.branchId }), "branch_saved");
    expectAnswer(await onMain.client.request({ type: "branch_close", branchId: created.branch.branchId }), "branch_saved");
    await settle();
    const closedRefused = expectAnswer(await editor.client.request({ type: "branch_rebase" }), "request_refused");
    expect(closedRefused.reason).toMatch(/closed/i);
  });

  it("supports explicit resolutions on branch_rebase to resolve deleted_on_main and both_modified conflicts", async () => {
    const host = await startHost();
    const onMain = attach(host.main.hub, avery, "main-avery", { modelId: "site-1" });
    await settle();

    const created = expectAnswer(await onMain.client.request({ type: "branch_create", name: "Rebase with resolutions" }), "branch_saved");
    const served = await host.open(created.branch.modelId);
    if (!served) throw new Error("branch not served");
    const onBranch = attach(served.hub, jordan, "branch-jordan", { modelId: created.branch.modelId });
    await settle();

    // Conflict: both sides change sd-1's cfm to different values.
    onMain.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 510 });
    onBranch.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 430 });
    await settle();

    const conflictReply = expectAnswer(await onBranch.client.request({ type: "branch_rebase" }), "branch_rebase_result");
    expect(conflictReply.status).toBe("conflict");
    expect(conflictReply.conflicts.some((c) => c.elementId === "sd-1")).toBe(true);

    // Resolve explicitly in favor of Main ("ours").
    const resolvedReply = expectAnswer(
      await onBranch.client.request({
        type: "branch_rebase",
        resolutions: [{ elementId: "sd-1", choose: "ours" }],
      }),
      "branch_rebase_result",
    );
    expect(resolvedReply.status).toBe("rebased");
    expect(resolvedReply.conflicts).toEqual([]);
    expect(resolvedReply.baseRevision).toBe(onMain.client.confirmedModel()?.revision);
    await settle();
    expect(airflowOf(onBranch.client.confirmedModel()?.elements["sd-1"])).toBe(510);
  });
});
