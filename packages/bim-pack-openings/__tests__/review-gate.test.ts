/** @jest-environment node */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { runPackLint } from "@permitzip/bim-pack";
import { RULE_IDS } from "../src";
import { buildGateModel, GATE_DOORS, setOf, wallOf } from "./fixtures/made-up-openings";
import { apply, openingsSet, recordIdOf, setValues } from "./helpers/model";

it("RED on ec7950a4: the matrix must count four independently demonstrated single-field edits", () => {
  const set = openingsSet();
  const fixed = apply(set, buildGateModel(set), GATE_DOORS.flatMap((d) => d.fix ?? []));
  const findings = (m: typeof fixed) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings."));
  expect(findings(fixed)).toEqual([]);
  const witnessed: string[] = [];
  // Batch 13 merge note: the closing claim is three rules (P5 F1). D-C5's set has no closer and D-C6's no latching, so
  // rating each door raises rated_door_closer and rated_door_latching, and the finding names the set's record.
  for (const [id, closing] of [["D-C5", RULE_IDS.closer], ["D-C6", RULE_IDS.latching]] as const) {
    const wall = wallOf(id);
    for (const [rule, ids, edit] of [
      [closing, [id, recordIdOf("openings.hardware_set", setOf(id))].sort(), setValues([id], { "arch.fire_rating": "45 min" })],
      [RULE_IDS.ratingNotChecked, [id, wall], setValues([wall], { "arch.fire_rating": "test text" })],
    ] as const) {
      expect(findings(apply(set, fixed, [edit])).map((f) => [f.rule, f.elementIds])).toEqual([[rule, ids]]);
      witnessed.push(`${id} × ${rule}`);
    }
  }

  // The existing gate exposes its per-cell verdicts in its verbose Jest output.
  const result = spawnSync(process.execPath, [
    require.resolve("jest/bin/jest"), "--ci", "--runInBand", "--verbose", "--silent=false",
    "--runTestsByPath", join(__dirname, "gate.test.ts"), "--testNamePattern", "the wider matrix",
  ], { cwd: join(__dirname, "../../.."), encoding: "utf8", env: { ...process.env, FORCE_COLOR: "0" } });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  if (result.status !== 0) throw new Error(output);
  const passed = new Set(output.split("\n").map((line) => line.trim()).filter((line) => line.endsWith(": ok")));
  expect(witnessed.filter((cell) => !passed.has(`${cell}: ok`))).toEqual([]);
});
