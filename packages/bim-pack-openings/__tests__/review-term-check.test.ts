/** @jest-environment node */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

it("RED on ec7950a4: the term check must report compact and separator variants at the public fixture locations", () => {
  const dir = mkdtempSync(join(tmpdir(), "openings-public-decoys-"));
  try {
    const path = join(dir, "terms.txt");
    const long = ["test", "only", "second"];
    const short = ["D", "F8"];
    const terms = [long.join("-"), short.join("-"), long.join("/"), short.join("")];
    writeFileSync(path, terms.join("\n") + "\n");
    const result = spawnSync(process.execPath, [
      require.resolve("jest/bin/jest"), "--ci", "--runInBand", "--silent=false",
      "--runTestsByPath", join(__dirname, "clean-room.test.ts"), "--testNamePattern", "no file holds a private term",
    ], { cwd: join(__dirname, "../../.."), encoding: "utf8", env: { ...process.env, OPENINGS_CLEAN_ROOM_TERMS: path, FORCE_COLOR: "0" } });
    if (result.error) throw result.error;
    expect(result.status).toBe(1);
    const hits = (result.stdout + result.stderr).split("\n").filter((line) => line.includes(" matches term on list line "));
    const linesIn = (file: string) => hits.filter((line) => line.includes(file + ":"))
      .flatMap((line) => line.match(/matches term on list line (\d+)/)?.[1] ?? []);
    const longHits = linesIn("__tests__/rating-rule.test.ts");
    const shortHits = linesIn("__tests__/fixtures/made-up-openings.ts");
    expect(longHits).toContain("1");
    expect(shortHits).toContain("2");
    expect([longHits.includes("3"), shortHits.includes("4")]).toEqual([true, true]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
