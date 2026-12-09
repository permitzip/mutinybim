/** @jest-environment node */
import { PackSet, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LINT_BUDGET_MS, LintEngine, lintEdit } from "@permitzip/bim-lint";
import { createFullBimModel, FULL_BIM_TIERS } from "@permitzip/bim-first-party/seed";
import { readFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { join } from "node:path";
import { HARDWARE_SET_KEY } from "../src";
import { buildGateModel, GATE_DOORS, setOf, wallOf } from "./fixtures/made-up-openings";
import { saveTable } from "./fixtures/rating-table";
import { apply, openingsSet, saveSet, setValues } from "./helpers/model";

const WARMUP = 3;
const TIMED = 21;
const set = openingsSet();

interface Edit {
  readonly before: ModelState;
  readonly after: ModelState;
  readonly changedIds: readonly string[];
}

interface Target {
  readonly door: string;
  readonly wall: string;
  readonly set: string;
}

/** The edit cycle, run once under the openings set: a door's rating, its set's closing device, its host wall's rating. */
function editsFor(model: ModelState, targets: readonly Target[]): Edit[] {
  const out: Edit[] = [];
  withPackSet(set, () =>
    withUpgradePolicy(() => true, () => {
      let m = model;
      for (let k = 0; k < WARMUP + TIMED; k++) {
        const t = targets[Math.floor(k / 3) % targets.length]!;
        const flip = Math.floor(k / (3 * targets.length)) % 2 === 0;
        const raw =
          k % 3 === 0
            ? setValues([t.door], { "arch.fire_rating": flip ? "1 hr" : "45 min" })
            : k % 3 === 1
              ? saveSet(t.set, { closingDevice: flip ? "spring_hinge" : "closer" }, t.set)
              : setValues([t.wall], { "arch.fire_resistance": flip ? 2 : 1 });
        const res = executeCommand(m, commandSchema.parse(raw));
        if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
        const after = { ...res.model, revision: (m.revision + 1) as Revision };
        out.push({ before: m, after, changedIds: [...res.changedIds, ...res.removedIds].map(String) });
        m = after;
      }
    }),
  );
  return out;
}

interface Stats {
  readonly min: number;
  readonly median: number;
  readonly p95: number;
  readonly max: number;
}

function stats(ms: readonly number[]): Stats {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
  return { min: s[0]!, median: at(0.5), p95: at(0.95), max: s[s.length - 1]! };
}

/** Lint the edits per edit on one warm engine inside `lintSet`; time each lintEdit call. */
function timeEdits(lintSet: PackSet, edits: readonly Edit[]): { stats: Stats; statuses: string[]; openingsBlocks: number } {
  const engine = new LintEngine();
  const ms: number[] = [];
  const statuses: string[] = [];
  let openingsBlocks = 0;
  withPackSet(lintSet, () => {
    engine.build(edits[0]!.before);
    edits.forEach((e, k) => {
      const t0 = performance.now();
      const block = lintEdit(engine, { before: e.before, after: e.after, changedIds: e.changedIds, options: { config: DEFAULT_LINT_CONFIG }, budgetMs: 10_000 });
      const dt = performance.now() - t0;
      if (k >= WARMUP) {
        ms.push(dt);
        statuses.push(block.status);
        if (block.new.some((f) => f.rule.startsWith("openings.")) || block.resolved.some((id) => id.startsWith("openings."))) openingsBlocks++;
      }
    });
  });
  return { stats: stats(ms), statuses, openingsBlocks };
}

const fmt = (s: Stats) => `min ${s.min.toFixed(2)} / median ${s.median.toFixed(2)} / p95 ${s.p95.toFixed(2)} / max ${s.max.toFixed(2)} ms`;

/** The repo's per-edit lint target (docs/perf/mutinybim-budgets.json, `lint.advance.50`). */
function repoBudget(): { readonly p50: number; readonly p95: number } {
  const file = join(__dirname, "..", "..", "..", "docs", "perf", "mutinybim-budgets.json");
  const json = JSON.parse(readFileSync(file, "utf8")) as { metrics: Record<string, { p50: number; p95: number }> };
  const b = json.metrics["lint.advance.50"];
  if (!b) throw new Error("lint.advance.50 is missing from docs/perf/mutinybim-budgets.json");
  return b;
}

// Millisecond ceilings are asserted only on request (OPENINGS_PERF=1), like bim-pack's k9 perf rows: a plain
// `npm test` on a loaded machine or a shared runner logs the timings and checks the edits, never the clock.
const RUN_BUDGETS = process.env.OPENINGS_PERF === "1";
const enforce = process.env.MUTINYBIM_PERF_BUDGETS !== "relative";
const machine = `${platform()} ${arch()}, Node ${process.version}`;

/**
 * Every run checks the timed edits succeed and reach the openings rules, and prints the timings.
 * With `OPENINGS_PERF=1` the budgets are asserted too:
 * - on a calibrated machine: the median and p95 meet the repo's per-edit target, and no edit reaches the hard stop;
 * - with `MUTINYBIM_PERF_BUDGETS=relative` as well: the pack's own p95 cost, over the same edits without it, stays
 *   under the hard stop.
 */
function report(label: string, edits: readonly Edit[]): Stats {
  const pack = timeEdits(set, edits);
  const baseline = timeEdits(PackSet.create([]), edits);
  const target = repoBudget();
  expect(pack.statuses.every((s) => s === "ok")).toBe(true);
  // The timed edits really reach the openings rules: some raise or resolve an openings finding.
  expect(pack.openingsBlocks).toBeGreaterThan(0);
  expect(baseline.openingsBlocks).toBe(0);
  console.log(
    [
      `lint per edit, ${label}: ${TIMED} timed edits after ${WARMUP} warm-ups, one warm engine (${machine})`,
      `  with openings:    ${fmt(pack.stats)}`,
      `  without openings: ${fmt(baseline.stats)}`,
      `  timed edits that raised or resolved an openings finding: ${pack.openingsBlocks} of ${TIMED}`,
      `  pack's own cost (median difference): ${(pack.stats.median - baseline.stats.median).toFixed(2)} ms`,
      `  budgets: LINT_BUDGET_MS = ${LINT_BUDGET_MS} (per-edit hard stop); lint.advance.50: p50 ${target.p50} ms, p95 ${target.p95} ms (${!RUN_BUDGETS ? "logged; OPENINGS_PERF=1 asserts them" : enforce ? "asserted" : "relative mode: pack's own p95 cost under the hard stop"})`,
    ].join("\n"),
  );
  if (!RUN_BUDGETS) return pack.stats;
  if (enforce) {
    expect([label, "median", pack.stats.median <= target.p50]).toEqual([label, "median", true]);
    expect([label, "p95", pack.stats.p95 <= target.p95]).toEqual([label, "p95", true]);
    expect([label, "max", pack.stats.max < LINT_BUDGET_MS]).toEqual([label, "max", true]);
  } else {
    expect([label, "pack p95 cost", pack.stats.p95 - baseline.stats.p95 < LINT_BUDGET_MS]).toEqual([label, "pack p95 cost", true]);
  }
  return pack.stats;
}

describe("openings lint cost per edit", () => {
  it(`the gate facility (${GATE_DOORS.length} doors)`, () => {
    const model = buildGateModel(set, "openings-lint-budget-gate");
    const targets = GATE_DOORS.filter((d) => d.set && d.expect !== "openings.hardware_set_missing").map((d) => ({ door: d.id, wall: wallOf(d.id), set: setOf(d.id) }));
    report(`gate facility (${GATE_DOORS.length} doors)`, editsFor(model, targets));
  });

  it("the XS full model with a set per door and rated host walls", () => {
    const seeded = withPackSet(set, () => createFullBimModel(FULL_BIM_TIERS.XS));
    const doors = Object.values(seeded.elements).filter((e) => e.kind === "opening" && e.openingType === "door");
    expect(doors.length).toBeGreaterThan(0);
    const raws: unknown[] = [saveTable()];
    const targets: Target[] = [];
    doors.forEach((d, i) => {
      if (d.kind !== "opening") return;
      const id = `HW-${i + 1}`;
      raws.push(saveSet(id), setValues([d.id], { [HARDWARE_SET_KEY]: id }));
      targets.push({ door: d.id, wall: d.hostId, set: id });
    });
    raws.push(setValues([...new Set(targets.map((t) => t.wall))], { "arch.fire_resistance": 1 }));
    const model = apply(set, seeded, raws);
    report(`XS full model (${Object.keys(model.elements).length} elements, ${doors.length} doors)`, editsFor(model, targets));
  });
});
