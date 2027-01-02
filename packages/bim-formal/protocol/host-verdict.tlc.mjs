/** Explicit Java / TLC integration check of the host verdict lane, outside the portable Node test suite. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readPacket, summarize } from "../report.mjs";
import * as verdict from "./host-verdict.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));

test("TLC holds every host verdict rule, breaks every mutant and reaches every witness", async (t) => {
  const jar = process.env.TLA_TOOLS_JAR;
  assert.ok(jar, "Set TLA_TOOLS_JAR to the reviewed TLA+ tools JAR before running this integration test.");
  const parent = await mkdtemp(join(tmpdir(), "mutiny-host-verdict-tlc-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const out = join(parent, "evidence");
  const run = spawnSync(process.execPath, [join(here, "verify.mjs"), "--only", "verdict", "--tlc", jar, "--out", out], { encoding: "utf8", timeout: 600_000 });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const report = summarize(await readPacket(join(out, "evidence.json")));
  assert.equal(report.find(({ number }) => number === verdict.claimItem).status, "model-checked");
});
