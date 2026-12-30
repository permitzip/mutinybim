// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { createBoxQueue } from "./jobs.mjs";

const prepare = revision => ({ inputFingerprint: revision, input: { spaceId: "r" }, counts: [1,1,1] });
const answer = { spaceId: "r", counts: [1,1,1], vectors: [[1,0,0]], warning: "Sample" };
test("admit only approved inputs and discard late or outdated results", async () => {
  let revision = "a";
  const current = () => revision;
  const submit = createBoxQueue(async () => answer,prepare);
  assert.throws(() => submit(current,{},"b"), /Review/);
  const job = submit(current,{},"a");
  assert.equal(job.read().status,"queued");
  assert.equal((await job.done).status,"succeeded");
  revision = "b";
  assert.equal(job.read().status,"stale");
  assert.equal(job.read().metrics,undefined);
  const late = createBoxQueue(async () => { revision = "c"; return answer; }, prepare)(current,{},"b");
  assert.equal((await late.done).status,"stale");
  assert.equal(late.read().metrics,undefined);
});
test("cancel queued work and refuse bad output without blocking the next case", async () => {
  const submit = createBoxQueue(async () => ({ ...answer, vectors: [] }),prepare);
  const first = submit(() => "a",{},"a");
  first.cancel();
  const second = submit(() => "a",{},"a");
  assert.equal((await first.done).error,"Cancelled");
  assert.match((await second.done).error,/mismatched/);
});
