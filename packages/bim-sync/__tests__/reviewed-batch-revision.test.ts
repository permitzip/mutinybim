/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, exampleFoldingLeaves, type Command } from "@permitzip/bim-kernel";
import { SyncClient, type ClientMessage } from "../src";
import { attach, avery, jordan, settle, startHost } from "./support/b8-branch-host";

function reviewedPose(revision: number, value: number): Command {
  return {
    type: "batch_edits",
    label: "Set reviewed door pose",
    expectedHeadRevision: revision,
    commands: [{ type: "set_parameters", id: "door", scope: "instance", values: { fold_q: value } }],
  };
}

it.each(["pending", "confirmed"] as const)("keeps queued work when the obstacle edit is %s at pose submission", async (obstacleState) => {
  const host = await startHost({ modelId: "reviewed-pose", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const editor = attach(host.main.hub, avery, "editor");
  const observer = attach(host.main.hub, jordan, "observer");
  try {
    await settle();
    expect(editor.client.submit({ type: "create_level", levelId: "ground", name: "Ground", elevationMm: 0 }).ok).toBe(true);
    await settle();
    expect(editor.client.submit({ type: "place_part", partId: "door", typeId: "folding", partType: exampleFoldingLeaves(),
      levelId: "ground", position: { x: 0, y: 0 }, values: { fold_q: 0 } }).ok).toBe(true);
    await settle();
    const reviewed = editor.client.confirmedRevision();
    expect(reviewed).toBe(2);
    expect(observer.client.submit({ type: "create_element", elementId: "obstacle", kind: "wall", levelId: "ground",
      placement: { kind: "line", start: { x: 500, y: 0 }, end: { x: 500, y: 2000 } }, size: { thicknessMm: 150, heightMm: 3000 } }).ok).toBe(true);
    if (obstacleState === "confirmed") await settle();
    expect(editor.client.confirmedRevision()).toBe(obstacleState === "confirmed" ? reviewed + 1 : reviewed);

    expect(editor.client.submit(reviewedPose(reviewed, 0.8)).ok).toBe(true);
    // Ordinary work from the same review can still rebase on the wall addition.
    expect(editor.client.submit({ type: "create_level", levelId: "roof", name: "Roof", elevationMm: 3000 }, { baseRevision: reviewed }).ok).toBe(true);
    await settle();
    expect(editor.outcomes.slice(-2)).toEqual([
      expect.objectContaining({ status: "rejected", error: expect.objectContaining({ code: "stale_base" }) }),
      { status: "committed", revision: reviewed + 2, rebased: true },
    ]);
    expect(editor.client.confirmedModel()?.elements).toMatchObject({ door: { values: { fold_q: 0 } }, obstacle: { kind: "wall" }, roof: { kind: "level" } });
    expect((await host.main.store.changesSince(reviewed)).map((cs) => cs.command.type)).toEqual(["create_element", "create_level"]);

    const current = editor.client.confirmedRevision();
    expect(editor.client.submit(reviewedPose(current, 0.2)).ok).toBe(true);
    await settle();
    expect((await host.main.store.changesSince(current)).map((cs) => cs.command)).toEqual([reviewedPose(current, 0.2)]);
    expect(observer.client.confirmedModel()?.elements.door).toMatchObject({ values: { fold_q: 0.2 } });
    expect(editor.client.pendingCount()).toBe(0);
  } finally {
    editor.client.dispose();
    observer.client.dispose();
  }
});

// Standalone client protocol contract. A guarded refusal can arrive before the new head.
it("checks the head immediately after a guarded refusal and requests the missing changes", () => {
  const sent: ClientMessage[] = [];
  const client = new SyncClient({ send: (raw) => sent.push(JSON.parse(raw)), close: () => {} }, avery, {}, 60_000, { meter: null });
  const level = { type: "create_level" as const, levelId: "floor", name: "Floor", elevationMm: 0 };
  try {
    client.opened();
    client.receive(JSON.stringify({ type: "welcome", model: {
      modelId: "empty", revision: 0, elements: {}, connections: [], settings: DEFAULT_SETTINGS,
    } }));
    const key = "review-at-revision-zero";
    expect(client.submit({ type: "batch_edits", label: "Reviewed floor", commands: [level], expectedHeadRevision: 0 }, { idempotencyKey: key }).ok).toBe(true);
    client.receive(JSON.stringify({ type: "outcome", idempotencyKey: key, outcome: {
      status: "rejected", error: { code: "stale_base", message: "Preview again", elementIds: [] },
    } }));
    expect(client.view()?.elements.floor).toBeUndefined();
    expect(client.pendingCount()).toBe(0);
    expect(sent.at(-1)).toMatchObject({ type: "heartbeat", lastRevision: 0 });
    client.receive(JSON.stringify({ type: "head", revision: 1 }));
    expect(sent.at(-1)).toEqual({ type: "sync", fromRevision: 0 });
  } finally {
    client.dispose();
  }
});
