/**
 * @jest-environment node
 *
 * A merge can land while a saved version, a deleted version or a rebase waits
 * for its write. Whatever was answered as saved is in the file written before
 * the answer, and the merged branch never looks open again.
 *
 * Without the fix, the merge dropped the records waiting for their write, and
 * the finished save then loaded records read before the merge. Two tests guard
 * what already worked: a failed save, and an edit after a rebase.
 */
import type { BranchRef, Changeset } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { InMemoryBranchHost, InMemoryBranchRegistry, type InMemoryHostSnapshot, type InMemoryRegistrySnapshot, type Sequencer } from "../src";
import { attach, avery, expectAnswer } from "./support/b8-branch-host";

const MODEL = "site-1";

/** What JSON keeps, as the saved file does. */
const copyOf = (snapshot: InMemoryHostSnapshot): InMemoryHostSnapshot => JSON.parse(JSON.stringify(snapshot));

/** One file, written one save at a time as the hosted app does: saves asked for during a write share the next. Each write waits for the test. */
function heldDisk() {
  let host: InMemoryBranchHost | null = null;
  let writing: Promise<void> = Promise.resolve();
  let next: Promise<void> | null = null;
  let held = false;
  let calls = 0;
  const gates: PromiseWithResolvers<void>[] = [];
  const watchers = new Set<() => void>();
  const notify = () => { for (const check of [...watchers]) check(); };
  const until = (ready: () => boolean) => new Promise<void>(resolve => {
    const check = () => { if (ready()) { watchers.delete(check); resolve(); } };
    watchers.add(check);
    check();
  });
  const gate = (n: number) => {
    const found = gates[n - 1];
    if (!found) throw new Error(`Write ${n} has not started.`);
    return found;
  };
  const disk = {
    file: null as InMemoryHostSnapshot | null,
    save(): Promise<void> {
      calls++;
      notify();
      if (next) return next;
      const mine = writing.then(async () => {
        next = null;
        if (!host) throw new Error("The host has not started.");
        const written = copyOf(await host.snapshot());
        if (held) {
          const turn = Promise.withResolvers<void>();
          gates.push(turn);
          notify();
          await turn.promise;
        }
        disk.file = written;
      });
      next = mine;
      writing = mine.catch(() => {});
      return mine;
    },
    serve: (served: InMemoryBranchHost) => { host = served; },
    /** From here every write reads the model, then waits for `land` or `fail`. */
    hold: () => { held = true; calls = 0; },
    /** `n` saves were asked for since `hold`. */
    asked: (n: number) => until(() => calls >= n),
    /** Write `n` since `hold` has read the model. */
    captured: (n: number) => until(() => gates.length >= n),
    land: (n: number) => gate(n).resolve(),
    fail: (n: number) => gate(n).reject(new Error("storage offline")),
    release: () => { held = false; for (const turn of gates) turn.resolve(); },
  };
  return disk;
}

let keys = 0;
async function edit(sequencer: Sequencer, terminalId: string, cfm: number, idempotencyKey = `records-edit-${++keys}`) {
  return sequencer.submit({ idempotencyKey, baseRevision: (await sequencer.head()).revision, actor: avery, command: { type: "set_terminal_cfm", terminalId, cfm } });
}

/** An edit on Main that no branch touches. */
async function addLevel(main: Sequencer) {
  const n = ++keys;
  return main.submit({ idempotencyKey: `records-level-${n}`, baseRevision: (await main.head()).revision, actor: avery, command: { type: "create_level", levelId: `level-${n}`, name: `Level ${n}`, elevationMm: 10_000 * n } });
}

async function setup() {
  const disk = heldDisk();
  const host = await InMemoryBranchHost.start(createDemoModel(MODEL), {}, null, {}, undefined, { save: disk.save });
  disk.serve(host);
  const main = host.main.sequencer;
  const baseRevision = (await main.head()).revision;
  const branch = async (name: string, terminalId: string) => {
    const ref = await host.registry.create({ baseModelId: MODEL, name, baseRevision, createdBy: avery.id });
    const served = await host.open(ref.modelId);
    if (!served) throw new Error(`Branch ${name} did not open.`);
    expect(await edit(served.sequencer, terminalId, 410)).toMatchObject({ status: "committed" });
    return { ref, served };
  };
  const a = await branch("A", "sd-1");
  const b = await branch("B", "sd-2");
  expect(await addLevel(main)).toMatchObject({ status: "committed" });
  /** Every state the registry holds or announces after the merge landed. */
  const seen: string[] = [];
  /** Lands a branch on Main as the hosted merge does: marked merged inside the commit that carries it. */
  const merge = (ref: BranchRef, terminalId: string) => {
    const marked = Promise.withResolvers<void>();
    const key = `records-merge-${++keys}`;
    const stop = main.onCommit(change => {
      if (change.idempotencyKey !== key) return;
      stop();
      host.registry.markMergedWithCommit(ref.modelId);
      host.registry.onChange(changed => { if (changed.modelId === ref.modelId) seen.push(changed.state); });
      host.registry.onStored(() => seen.push(String(host.registry.stateOf(ref.modelId))));
      marked.resolve();
    });
    return { marked: marked.promise, answer: edit(main, terminalId, 410, key) };
  };
  const finish = async () => {
    disk.release();
    await host.drain();
  };
  return { disk, host, main, baseRevision, a, b, merge, seen, finish };
}

/** What the file says now, read back as a restarted server would. */
async function restart(file: InMemoryHostSnapshot | null) {
  if (!file) throw new Error("Nothing was written.");
  return InMemoryBranchHost.start(createDemoModel(MODEL), {}, null, {}, copyOf(file));
}

describe("a merge lands while other records wait for their write", () => {
  it("keeps a saved version in the file written before its answer", async () => {
    const t = await setup();
    t.disk.hold();
    const first = addLevel(t.main);
    await t.disk.captured(1);
    const version = t.host.registry.saveVersion({ modelId: MODEL, revision: t.baseRevision, name: "Issued", savedBy: avery.id })
      .then(saved => ({ saved, file: t.disk.file }));
    await t.disk.asked(2);
    const merging = t.merge(t.a.ref, "sd-1");
    await merging.marked;
    t.disk.land(1);
    await t.disk.captured(2);
    t.disk.land(2);

    const { saved, file } = await version;
    const after = await restart(file);
    expect(await after.registry.versions(MODEL)).toEqual([saved]);
    expect(after.registry.pinnedRevisions(MODEL)).toEqual([t.baseRevision, t.baseRevision]); // B's fork and the version
    expect(after.registry.stateOf(t.a.ref.modelId)).toBe("merged");
    expect(t.host.registry.stateOf(t.a.ref.modelId)).toBe("merged");

    await t.finish();
    expect(await first).toMatchObject({ status: "committed" });
    expect(await merging.answer).toMatchObject({ status: "committed" });
    expect(new Set(t.seen)).toEqual(new Set(["merged"]));
  });

  it("keeps a version deleted", async () => {
    const t = await setup();
    const saved = await t.host.registry.saveVersion({ modelId: MODEL, revision: t.baseRevision, name: "Old", savedBy: avery.id });
    t.disk.hold();
    const first = addLevel(t.main);
    await t.disk.captured(1);
    const deleted = t.host.registry.deleteVersion(MODEL, saved.versionId).then(() => t.disk.file);
    await t.disk.asked(2);
    const merging = t.merge(t.a.ref, "sd-1");
    await merging.marked;
    t.disk.land(1);
    await t.disk.captured(2);
    t.disk.land(2);

    const after = await restart(await deleted);
    expect(await after.registry.versions(MODEL)).toEqual([]);
    expect(after.registry.stateOf(t.a.ref.modelId)).toBe("merged");
    await t.finish();
    await Promise.all([first, merging.answer]);
  });

  it("keeps a rebase with its replacement history", async () => {
    const t = await setup();
    const page = attach(t.b.served.hub, avery, "b-page", { modelId: t.b.ref.modelId });
    expect(await page.admission).toBe("live");
    t.disk.hold();
    const first = addLevel(t.main);
    await t.disk.captured(1);
    const rebased = page.client.request({ type: "branch_rebase" }).then(answer => ({ answer: expectAnswer(answer, "branch_rebase_result"), file: t.disk.file }));
    await t.disk.asked(2);
    const merging = t.merge(t.a.ref, "sd-1");
    await merging.marked;
    t.disk.land(1);
    await t.disk.captured(2);
    t.disk.land(2);

    const { answer, file } = await rebased;
    expect(answer.status).toBe("rebased");
    expect(answer.baseRevision).toBeGreaterThan(t.baseRevision);
    const after = await restart(file);
    expect(after.registry.baseRevisionOf(t.b.ref.modelId)).toBe(answer.baseRevision);
    expect(after.registry.stateOf(t.a.ref.modelId)).toBe("merged");
    const reopened = await after.open(t.b.ref.modelId);
    expect((await reopened?.sequencer.head())?.elements).toEqual((await t.b.served.sequencer.head()).elements);
    expect((await reopened?.sequencer.head())?.revision).toBe(answer.branchHead);

    await t.finish();
    await Promise.all([first, merging.answer]);
    expect(new Set(t.seen)).toEqual(new Set(["merged"]));
    // The replacement is no longer staged: a later edit on the rebased branch reaches the file.
    const later = await edit(t.b.served.sequencer, "sd-2", 440);
    expect(t.disk.file?.copies[t.b.ref.modelId]?.at(-1)).toMatchObject({ revision: later.status === "committed" ? later.revision : null });
    page.client.dispose();
  });

  it("marks two merges that land during one save", async () => {
    const t = await setup();
    t.disk.hold();
    const first = addLevel(t.main);
    await t.disk.captured(1);
    const version = t.host.registry.saveVersion({ modelId: MODEL, revision: t.baseRevision, name: "Issued", savedBy: avery.id }).then(() => t.disk.file);
    await t.disk.asked(2);
    const one = t.merge(t.a.ref, "sd-1");
    await one.marked;
    const two = t.merge(t.b.ref, "sd-2");
    await two.marked;
    t.disk.land(1);
    await t.disk.captured(2);
    t.disk.land(2);

    const after = await restart(await version);
    expect(await after.registry.versions(MODEL)).toHaveLength(1);
    for (const ref of [t.a.ref, t.b.ref]) {
      expect(after.registry.stateOf(ref.modelId)).toBe("merged");
      expect(t.host.registry.stateOf(ref.modelId)).toBe("merged");
    }
    await t.finish();
    await Promise.all([first, one.answer, two.answer]);
    expect(new Set(t.seen)).toEqual(new Set(["merged"]));
  });
});

it("refuses an edit on a branch that merged while an older write was under way", async () => {
  const t = await setup();
  t.disk.hold();
  const version = t.host.registry.saveVersion({ modelId: MODEL, revision: t.baseRevision, name: "Issued", savedBy: avery.id });
  await t.disk.captured(1); // This write read the model before the merge.
  const merging = t.merge(t.a.ref, "sd-1");
  await merging.marked;
  t.disk.land(1);
  await version;
  expect(t.host.registry.stateOf(t.a.ref.modelId)).toBe("merged");
  expect(await edit(t.a.served.sequencer, "sd-1", 999)).toMatchObject({ status: "rejected" });

  await t.finish();
  expect(await merging.answer).toMatchObject({ status: "committed" });
  expect(new Set(t.seen)).toEqual(new Set(["merged"]));
  const after = await restart(t.disk.file);
  expect(await after.registry.versions(MODEL)).toHaveLength(1);
  expect(after.registry.stateOf(t.a.ref.modelId)).toBe("merged");
});

it("keeps the merge and drops the version when the version's save fails", async () => {
  const t = await setup();
  t.disk.hold();
  const version = t.host.registry.saveVersion({ modelId: MODEL, revision: t.baseRevision, name: "Issued", savedBy: avery.id });
  const refused = expect(version).rejects.toThrow("storage offline");
  await t.disk.captured(1);
  const merging = t.merge(t.a.ref, "sd-1");
  await merging.marked;
  t.disk.fail(1);
  await refused;
  await t.finish();
  expect(await merging.answer).toMatchObject({ status: "committed" });
  expect(await t.host.registry.versions(MODEL)).toEqual([]);
  const after = await restart(t.disk.file);
  expect(await after.registry.versions(MODEL)).toEqual([]);
  expect(after.registry.stateOf(t.a.ref.modelId)).toBe("merged");
});

it("saves an edit made after a rebase with no merge", async () => {
  const t = await setup();
  const page = attach(t.b.served.hub, avery, "b-page", { modelId: t.b.ref.modelId });
  expect(await page.admission).toBe("live");
  expect(expectAnswer(await page.client.request({ type: "branch_rebase" }), "branch_rebase_result").status).toBe("rebased");
  const later = await edit(t.b.served.sequencer, "sd-2", 440);
  // A rebase still staged would be written in place of the edit.
  expect(t.disk.file?.copies[t.b.ref.modelId]?.at(-1)).toMatchObject({ revision: later.status === "committed" ? later.revision : null });
  page.client.dispose();
});

describe("a branch merges while its own record is being saved", () => {
  const start = async () => {
    const setup = new InMemoryBranchRegistry();
    const ref = await setup.create({ baseModelId: MODEL, name: "A", baseRevision: 1, createdBy: avery.id });
    const began = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const registry = new InMemoryBranchRegistry(undefined, setup.snapshot(), async (_next: InMemoryRegistrySnapshot) => {
      began.resolve();
      await gate.promise;
    });
    const told: string[] = [];
    registry.onChange(changed => told.push(changed.state));
    return { registry, ref, began: began.promise, land: () => gate.resolve(), told };
  };

  it("stays merged after the branch's own close is saved", async () => {
    const t = await start();
    const closing = t.registry.close(t.ref.modelId);
    await t.began;
    t.registry.markMergedWithCommit(t.ref.modelId);
    t.land();
    await closing;
    expect(t.registry.stateOf(t.ref.modelId)).toBe("merged");
    await t.registry.drain();
    expect(new Set(t.told)).toEqual(new Set(["merged"]));
  });

  it("marks it between the write and the installed rebase", async () => {
    const t = await start();
    t.land();
    const history: readonly Changeset[] = [];
    await t.registry.rebase(t.ref.modelId, 2, { history, install: async () => { t.registry.markMergedWithCommit(t.ref.modelId); } });
    expect(await t.registry.get(t.ref.modelId)).toMatchObject({ state: "merged", baseRevision: 2 });
    expect(t.registry.pinnedRevisions(MODEL)).toEqual([]);
    await t.registry.drain();
    expect(new Set(t.told)).toEqual(new Set(["merged"]));
  });
});
