// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Referring to a previewed route again (#583): generated ids follow the script, values and revision; the caller's
 * `id` does not, is never overwritten, and a stale generated id says why it isn't found.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, executeCommand, planCommit, withUpgradePolicy, type Changeset, type Command, type ModelState, type RunSegment } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { defineScript, routes, runScript, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();

const current = <T>(work: () => T): T => withUpgradePolicy(() => true, work);
const start = (): ModelState => current(() => {
  const r = executeCommand({ modelId: "m583", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as Command);
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
});
const along = (ctx: ScriptContext, y: number, id?: string) => routes.along(ctx, {
  ...(id ? { id } : {}), level: "L1", domain: "pipe", size: routes.pipe(units.in(1), "copper"), system: { id: "s", kind: "domestic_cold_water", name: "Study" },
  height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(y) }, { x: units.ft(20), y: units.ft(y) }],
});
async function preview(m: ModelState, work: (ctx: ScriptContext) => void, scriptHash = "first") {
  const script = defineScript({ kind: "route", reads: { all: true }, parameters: {}, run: work });
  const out = await current(() => runScript(script, { slice: sliceModel(m, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash }));
  return out.kind === "edits" ? out.batches.flatMap((b) => b.commands) : [];
}
const prefixes = (commands: readonly unknown[]) => commands.map((c) => (c as { idPrefix?: string }).idPrefix);
const log: Changeset[] = [];
function save(m: ModelState, commands: readonly unknown[]): ModelState {
  return commands.reduce<ModelState>((at, command) => {
    const d = current(() => planCommit(at, [], { idempotencyKey: `k${log.length}`, baseRevision: at.revision, actor: { id: "agent:test", name: "Test", kind: "agent" }, command: command as Command }, () => "2027-01-01T00:00:00.000Z", log));
    if (!d.ok) throw new Error(d.error.message);
    log.push(d.changeset);
    return d.model;
  }, m);
}
const piece = (m: ModelState, id: string) => m.elements[id] as RunSegment | undefined;
beforeEach(() => { log.length = 0; });

it("gives the same generated ids to identical previews, and new ones to an edited script or a new revision", async () => {
  const m = start();
  const two = (ctx: ScriptContext) => { along(ctx, 0); along(ctx, 4); };
  const first = prefixes(await preview(m, two));
  expect(new Set(first).size).toBe(2);
  expect(prefixes(await preview(m, two))).toEqual(first);
  expect(prefixes(await preview(m, two, "edited"))).not.toEqual(first);
  expect(prefixes(await preview({ ...m, revision: asRevision(m.revision + 1) }, two))).not.toEqual(first);
});

it("keeps the caller's ids across an edited script and a new revision, and saves what was previewed", async () => {
  const m = start();
  const work = (ctx: ScriptContext) => { along(ctx, 0, "supply"); along(ctx, 4, "spare"); };
  const commands = await preview(m, work);
  expect(prefixes(commands)).toEqual(["supply", "spare"]);
  expect(prefixes(await preview({ ...m, revision: asRevision(9) }, work, "edited"))).toEqual(["supply", "spare"]);
  expect(m.elements["supply-s1"]).toBeUndefined();
  const saved = save(m, commands);
  expect(piece(saved, "supply-s1")?.start.y).toBeCloseTo(0);
  expect(piece(saved, "spare-s1")?.start.y).toBeCloseTo(4 * 304.8);
  // A later, different script reaches the first route by that id, and only that one changes.
  const later = await preview(saved, (ctx) => routes.resize(ctx, { segments: ["supply-s1"], size: routes.pipe(units.in(2), "copper") }), "later");
  const resized = save(saved, later);
  expect(piece(resized, "supply-s1")?.size).toMatchObject({ nominalMm: 50.8 });
  expect(piece(resized, "spare-s1")?.size).toMatchObject({ nominalMm: 25.4 });
  const undone = save(resized, [{ type: "undo", revision: resized.revision }]);
  expect(piece(undone, "supply-s1")?.size).toMatchObject({ nominalMm: 25.4 });
});

it("refuses an id already taken, in the model or twice in one script", async () => {
  const saved = save(start(), await preview(start(), (ctx) => { along(ctx, 0, "supply"); }));
  const before = JSON.stringify(saved);
  await expect(preview(saved, (ctx) => { along(ctx, 8, "supply"); }, "again")).rejects.toThrow(/supply-\S+ already exists; choose a new id prefix/);
  await expect(preview(start(), (ctx) => { along(ctx, 0, "supply"); along(ctx, 4, "supply"); })).rejects.toThrow(/already exists/);
  expect(JSON.stringify(saved)).toBe(before);
});

it("says why a generated id from another preview isn't found", async () => {
  const m = start();
  const [stale] = prefixes(await preview(m, (ctx) => { along(ctx, 0); }));
  const size = routes.pipe(units.in(2), "copper");
  await expect(preview(m, (ctx) => routes.resize(ctx, { segments: [`${stale}-s1`], size }), "later")).rejects.toThrow(new RegExp(`${stale} is a generated id this run didn't make or read.*routes\\.along with id`));
  await expect(preview(m, (ctx) => { ctx.edit({ type: "connect_into", from: [{ elementId: `${stale}-s1`, port: "end" }], into: `${stale}-s1`, idPrefix: "j" }); }, "later")).rejects.toThrow(/is a generated id/);
});

it("adds nothing when the id is the caller's own", async () => {
  await expect(preview(start(), (ctx) => routes.resize(ctx, { segments: ["supply-s1"], size: routes.pipe(units.in(2), "copper") }))).rejects.toThrow(/^(?!.*generated id).*supply-s1 does not exist/s);
});
