/**
 * @jest-environment node
 *
 * A discovery query shares its memory cap with the kit and the reference it
 * reads. Main once started each query with 118 of the 128 MB taken, so whether
 * a search passed came down to when V8 collected garbage. This counts what is
 * still in use after a full collection, which is the same on every run.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { DISCOVERY_CAPS } from "@permitzip/bim-script";
import { asciiSource, buildScriptRunner } from "../src/build";
import { childEnv, childNodeArgs, SCRIPT_RUNNER_CAPS } from "../src/protocol";

/** A query needs working room: the largest example or search answer, its copies, and garbage not yet collected. */
const MOST_USED_AT_START_MB = 96;

/** Reports the heap in use when the child says it is ready, before any query. */
const MEASURE = `
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (text, ...rest) => {
  if (String(text).startsWith('{"ready"')) { gc(); gc(); process.stderr.write("used " + process.memoryUsage().heapUsed); }
  return write(text, ...rest);
};
`;

it("starts a discovery query with at least a quarter of its memory free", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "discovery-headroom-")));
  try {
    const { child } = await buildScriptRunner(join(dir, "lib"), resolve(__dirname, "../../.."), { optInAddOns: [] });
    const measure = join(dir, "measure.cjs");
    writeFileSync(measure, MEASURE);
    const limits = { ...SCRIPT_RUNNER_CAPS, ...DISCOVERY_CAPS };
    const result = spawnSync(process.execPath, ["--expose-gc", `--allow-fs-read=${measure}`, "--require", measure, ...childNodeArgs(limits, child), "--discovery"], {
      env: childEnv(), encoding: "utf8", input: JSON.stringify({ discover: "k => 1", offset: 0, addOns: [] }),
    });
    expect(result.stdout).toContain('"ok":true');
    const usedMb = Number(/used (\d+)/.exec(result.stderr)?.[1]) / 1048576;
    expect(usedMb).toBeGreaterThan(0);
    if (usedMb > MOST_USED_AT_START_MB) {
      throw new Error(`Discovery starts with ${usedMb.toFixed(1)} of its ${DISCOVERY_CAPS.memoryMb} MB in use, over the ${MOST_USED_AT_START_MB} MB this test allows. Searches will soon fail at random with "Discovery hit the memory limit". Make the script child load or keep less before it is ready (bim-script-runner's child.ts and build.ts). Don't raise either number.`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

it("rewrites a program in ASCII without changing what it does", () => {
  const program = String.raw`
    // A comment — with symbols…
    const tag = (strings, ...values) => strings.join("|") + values.join();
    [
      "12 °C ½".replace(/[°½]/g, "x"), /^\°\\°$/.test("°\\°"), /[😀-😂]/u.test("😁"),
      tag${"`φ ${1} × 😀`"}, String.raw${"`®\\n\\° ${2} \\\\é`"}, ${"`—${3}`"}, "\\—",
    ]`;
  const ascii = asciiSource(program);
  expect(ascii).toMatch(/^[\0-\x7f]*$/);
  const answer = JSON.stringify(runInNewContext(program));
  expect(answer).toContain("φ | × 😀1");
  expect(JSON.stringify(runInNewContext(ascii))).toBe(answer);
});
