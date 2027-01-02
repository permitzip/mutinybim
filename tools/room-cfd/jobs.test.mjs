// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { createBoxQueue } from "./jobs.mjs";

const prepare = revision => ({ inputFingerprint: revision, input: { spaceId: "r", iterations: 80 }, counts: [1,1,1] });
const answer = {
  spaceId: "r", counts: [1,1,1], vectors: [[1,0,0]], warning: "Sample", iterations: 80,
  initialResiduals: { Ux: 0, Uy: 0, Uz: 0, p: 0 },
};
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

test("refuse missing cells and incomplete velocity triples", async () => {
  for (const vectors of [new Array(1), [new Array(3)]]) {
    const submit = createBoxQueue(async () => ({ ...answer, vectors }), prepare);
    assert.equal((await submit(() => "a", {}, "a").done).status, "failed");
  }
});

test("accept only matching iterations and finite, non-negative residuals", async () => {
  const submit = result => createBoxQueue(async () => result, prepare)(() => "a", {}, "a");
  const good = await submit(answer).done;
  assert.equal(good.status, "succeeded");
  assert.deepEqual(good.metrics, answer);
  const residuals = answer.initialResiduals;
  const without = key => Object.fromEntries(Object.entries(residuals).filter(([name]) => name !== key));
  for (const patch of [
    { iterations: 79 },
    { initialResiduals: undefined },
    { initialResiduals: null },
    { initialResiduals: { ...residuals, p: NaN } },
    { initialResiduals: { ...residuals, Ux: -1 } },
    { initialResiduals: { ...residuals, Uy: Infinity } },
    ...["Ux", "Uy", "Uz", "p"].map(key => ({ initialResiduals: without(key) })),
  ]) {
    const result = await submit({ ...answer, ...patch }).done;
    assert.equal(result.status, "failed", JSON.stringify(patch));
    assert.equal(result.metrics, undefined);
  }
});

test("retain only the reviewed snapshot of a returned field", async () => {
  const result = structuredClone(answer);
  const job = createBoxQueue(async () => result, prepare)(() => "a", {}, "a");
  assert.equal((await job.done).status, "succeeded");
  result.vectors[0][0] = 99;
  assert.deepEqual(job.read().metrics.vectors, [[1, 0, 0]]);
});

test("do not attach a shifted velocity field to the approved room", async () => {
  const originM = [0, 2, 1];
  const dimensionsM = [2, 3, 4];
  const plan = () => ({ ...prepare("a"), input: { spaceId: "r", originM, dimensionsM, iterations: 80 } });
  const solve = async () => ({ ...answer, originM: [2, 2, 1], dimensionsM });
  const job = createBoxQueue(solve, plan)(() => "a", {}, "a");
  assert.equal((await job.done).status, "failed");
});
