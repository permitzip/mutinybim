/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDb, type WebStore } from "../src/db";
import { runWebStoreConformance } from "../src/db-conformance";
import { migratePostgres, openPostgresStore } from "../src/db-postgres";
import { openSupabaseStore } from "../src/db-supabase";
import { inNewDatabase, withPostgres } from "./postgres-database";

/** Every operation the store offers, its groups included, and the ones a run called. */
function watched<T extends object>(target: T, called: Set<string>, all: Set<string>, prefix = ""): T {
  const entries = Object.entries(target).map(([name, value]: [string, unknown]) => {
    const full = prefix + name;
    if (typeof value === "function") {
      all.add(full);
      return [name, (...args: unknown[]): unknown => { called.add(full); return Reflect.apply(value, target, args); }];
    }
    return [name, typeof value === "object" && value !== null ? watched(value, called, all, full + ".") : value];
  });
  return Object.assign(Object.create(null), Object.fromEntries(entries));
}

async function inFolder(work: (file: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), "web-store-"));
  try { await work(path.join(dir, "accounts.sqlite")); } finally { rmSync(dir, { recursive: true, force: true }); }
}
async function passesAndCallsAll(open: () => WebStore): Promise<void> {
  const called = new Set<string>(), all = new Set<string>();
  const results = await runWebStoreConformance(() => watched(open(), called, all));
  expect(results.filter(result => result.outcome !== "passed")).toEqual([]);
  expect([...all].filter(name => !called.has(name))).toEqual([]);
}

test("the SQLite store passes every check, and the checks call every operation", () => inFolder(file => passesAndCallsAll(() => openDb(file))));

withPostgres("the Postgres store passes every check, and the checks call every operation", () => inNewDatabase(async database => {
  await migratePostgres(database);
  await passesAndCallsAll(() => openPostgresStore(database));
}), 120_000);

// Opt in with a migrated disposable PostgREST stack, as in team-access.test.ts.
const supabaseUrl = process.env.MUTINYBIM_TEST_TEAM_SUPABASE_URL;
(supabaseUrl ? test : test.skip)("the Supabase store passes every check", async () => {
  const results = await runWebStoreConformance(() => openSupabaseStore({ url: supabaseUrl ?? "", secretKey: process.env.MUTINYBIM_TEST_TEAM_SUPABASE_KEY ?? "" }));
  // Supabase Auth sends its own reset emails.
  expect(results.filter(result => result.outcome !== "passed").map(result => [result.outcome, result.detail])).toEqual([["skipped", "This store has no reset emails."]]);
}, 120_000);

test("an operation a store leaves out is skipped, not passed", () => inFolder(async file => {
  const results = await runWebStoreConformance(() => {
    const { resetMail: _mail, forks: _forks, markTemplate: _template, setBranchReviewMarker: _branch, ...store } = openDb(file);
    return store;
  });
  expect(results.filter(result => result.outcome !== "passed").map(result => [result.outcome, result.detail])).toEqual([
    ["skipped", "This store has no reset emails."], ["skipped", "This store has no templates."],
    ["skipped", "This store has no review markers for branches."], ["skipped", "This store has no copies."], ["skipped", "This store has no requests for copies."],
  ]);
}));

test("a store that loses a condition is caught", () => inFolder(async file => {
  const results = await runWebStoreConformance(() => {
    const store = openDb(file);
    return { ...store, updateAssistantApproval: async row => { await store.saveAssistantApproval(row); return true; } };
  });
  expect(results.filter(result => result.outcome !== "passed").map(result => result.check)).toEqual(["an approval is answered once"]);
}));
