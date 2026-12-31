/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { InMemoryBranchHost, SyncClient } from "../src";
import { attach, avery, expectAnswer, settle, startHost } from "./support/b8-branch-host";

async function setup() {
  const host = await startHost();
  const { client } = attach(host.main.hub, avery, "main", { modelId: "site-1" });
  await settle();
  expect(client.branchParentOnlyAvailable()).toBe(true);
  const create = async (name: string, from?: string, parentOnly = false) => expectAnswer(
    await client.request({ type: "branch_create", name, ...(from ? { from } : {}), parentOnly }), "branch_saved",
  ).branch;
  const parent = await create("Set");
  const child = await create("Study", parent.branchId, true);
  expect(child).toMatchObject({ parentBranchId: parent.branchId, returnPolicy: "parent_only" });
  return { host, client, parent, child, create };
}

test("a protected copy can land on its parent but cannot send even a selection to a sibling", async () => {
  const { host, client, parent, child, create } = await setup();
  const sibling = await create("Alternate", parent.branchId);
  const served = await host.open(child.modelId);
  if (!served) throw new Error("Missing study");
  const editor = attach(served.hub, avery, "study", { modelId: child.modelId });
  await editor.admission;
  editor.client.submit({ type: "set_terminal_cfm", terminalId: "sd-1", cfm: 310 });
  await settle();
  expect(editor.outcomes[0]?.status).toBe("committed");
  const before = await host.main.store.head();
  const merge = { type: "branch_merge_into", source: child.branchId, target: parent.branchId } as const;
  const preview = expectAnswer(await client.request({ ...merge, preview: true }), "branch_merge_into_result");
  const expectHeads = { sourceHead: preview.sourceHead, targetHead: preview.targetHead };
  for (const options of [{ preview: true, includeIds: ["sd-1"] }, { expect: expectHeads, includeIds: ["sd-1"] }, { expect: expectHeads, closeSource: true }]) {
    const result = await client.request({ ...merge, ...options, target: sibling.branchId });
    expect(expectAnswer(result, "request_refused").reason).toMatch(/original parent/);
  }
  expect(expectAnswer(await client.request({ ...merge, expect: expectHeads }), "branch_merge_into_result").status).toBe("merged");
  expect((await (await host.open(parent.modelId))?.store.head())?.elements["sd-1"]).toEqual((await served.store.head()).elements["sd-1"]);
  expect(await host.main.store.head()).toEqual(before);
});

test.each(["closed", "merged"])("a %s parent cannot be skipped or replaced by name after restart", async state => {
  const { host, child, parent, create } = await setup();
  if (state === "closed") await host.registry.close(parent.modelId);
  else await host.registry.markMerged(parent.modelId);
  const other = await create(parent.name);
  const main = await host.main.store.head();
  const restored = await InMemoryBranchHost.start(main, {}, null, {}, await host.snapshot());
  const served = await restored.open(child.modelId);
  if (!served) throw new Error("Missing study");
  const editor = attach(served.hub, avery, "study", { modelId: child.modelId });
  await editor.admission;
  expect(expectAnswer(await editor.client.request({ type: "branch_rebase" }), "request_refused").reason).toMatch(/original open parent/);
  const result = await editor.client.request({ type: "branch_merge_into", source: child.branchId, target: other.branchId, preview: true });
  expect(expectAnswer(result, "request_refused").reason).toMatch(/original parent/);
  await expect(restored.registry.reparent(child.modelId, { lineageId: other.branchId, modelId: other.modelId }, 1)).rejects.toThrow(/original parent/);
  expect(await restored.registry.get(child.modelId)).toMatchObject({ state: "open", returnPolicy: "parent_only" });
  expect(await restored.main.store.head()).toEqual(main);
});

test("never degrade a protected request to an ordinary fork on Main or an older server", async () => {
  const { client } = await setup();
  const request = { type: "branch_create", name: "Protected", parentOnly: true } as const;
  expect(expectAnswer(await client.request(request), "request_refused").reason).toMatch(/other than Main/);
  const send = jest.fn();
  const legacy = new SyncClient({ send, close: jest.fn() }, avery, {});
  expect(expectAnswer(await legacy.request({ ...request, from: "set" }), "request_refused").reason).toMatch(/cannot enforce/);
  expect(send).not.toHaveBeenCalled();
});
