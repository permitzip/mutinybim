// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { runDesignDay } from "./energyplus-design-day.mjs";
import { assertNativeCompletion, RELEASE, verifyReceipt } from "./energyplus-receipt.mjs";

test("native log format rejects missing completion, severe errors and wrong builds without launching a solver", () => {
  const marker = "EnergyPlus Completed Successfully-- 2 Warning; 0 Severe Errors; Elapsed Time=00hr 00min 0.1sec\n";
  const log = `Program Version,${RELEASE.versionLine}, YMD=2026.01.01\n${marker}`;
  assert.doesNotThrow(() => assertNativeCompletion(marker, log));
  assert.throws(() => assertNativeCompletion("", log), /missing native completion/);
  assert.throws(() => assertNativeCompletion(marker.replace("0 Severe", "1 Severe"), log), /zero severe errors/);
  assert.throws(() => assertNativeCompletion(marker, log.replace("6f2e40d102", "other")), /version/);
});

const archive = process.env.MUTINYBIM_EPLUS_ARCHIVE;
const outputParent = process.env.MUTINYBIM_EPLUS_OUTPUT;
test("native receipt verifies a design-day run and rejects wrong run IDs and changed files", {
  skip: !(archive && outputParent) ? "set MUTINYBIM_EPLUS_ARCHIVE and MUTINYBIM_EPLUS_OUTPUT to run the real pinned solver" : false,
}, async (t) => {
  assert(archive && outputParent);
  const { directory, anchor } = await runDesignDay(archive, outputParent);
  const receipt = await verifyReceipt(directory, anchor);
  assert.equal(receipt.weather, null);
  assert.equal(receipt.mode, "design-day");
  assert.equal(receipt.model.revision, 1);
  assert(receipt.completion.outputs.some((file) => file.path === "epluszsz.csv" && file.size > 0));
  await assert.rejects(verifyReceipt(directory, { ...anchor, runId: randomUUID() }), /run ID mismatch/);
  await assert.rejects(verifyReceipt(directory, { ...anchor, receiptSha256: "0".repeat(64) }), /receipt digest mismatch/);

  for (const [file, cause] of [
    ["model.json", /artifact mismatch: model.json/],
    ["in.epJSON", /artifact mismatch: in.epJSON/],
    ["runtime/energyplus.exe", /artifact mismatch: energyplus.exe/],
    ["output/eplustbl.csv", /artifact mismatch: eplustbl.csv/],
    ["output/eplusout.end", /artifact mismatch: eplusout.end/],
  ] as const) {
    const path = join(directory, file);
    const original = await readFile(path);
    const changed = Buffer.from(original);
    assert(changed.length);
    changed[0] = changed[0]! ^ 1;
    try {
      await writeFile(path, changed);
      await assert.rejects(verifyReceipt(directory, anchor), cause);
    } finally {
      await writeFile(path, original);
    }
  }
  const normal = join(directory, "output", "eplustbl.csv");
  const renamed = join(directory, "output", "eplustbl-unlisted.csv");
  await rename(normal, renamed);
  try {
    await assert.rejects(verifyReceipt(directory, anchor), /untracked or missing output artifact/);
  } finally {
    await rename(renamed, normal);
  }
  await verifyReceipt(directory, anchor);
  t.diagnostic(`verified ${receipt.completion.outputs.length} native files and rejected eight changes; retained at ${directory}`);
});
