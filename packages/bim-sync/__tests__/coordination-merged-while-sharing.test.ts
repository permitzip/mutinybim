/**
 * SPDX-License-Identifier: Apache-2.0
 * @jest-environment node
 */
import { markCoordinationShared } from "@permitzip/bim-kernel";
import { InMemoryBranchRegistry } from "../src/branches/registry";

test("a branch that merges while the coordination board is being saved stays merged (#2793)", async () => {
  let holding = false;
  let release: (() => void) | undefined;
  const registry = new InMemoryBranchRegistry(undefined, undefined, async () => {
    if (holding) await new Promise<void>((resolve) => { release = resolve; });
  });
  const branch = await registry.create({ baseModelId: "m", name: "Option", baseRevision: 0, createdBy: "sam" });
  const state = async () => (await registry.list("m")).find((ref) => ref.modelId === branch.modelId)?.state;

  // Saved edits are shared with the board in a write that began before the merge.
  holding = true;
  const sharing = registry.changeCoordination("m", (board) => markCoordinationShared(board, { main: 1 }));
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  holding = false;
  expect(registry.markMergedWithCommit(branch.modelId).state).toBe("merged");
  release();
  await sharing;
  // That write reloads what it saved, where the branch was still open.
  expect(await state()).toBe("merged");
  await registry.drain();
  expect(await state()).toBe("merged");
  expect((await registry.coordination("m")).publishedRevisions).toEqual({ main: 1 });
});
